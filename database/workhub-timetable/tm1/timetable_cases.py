"""TR2·TR3 합성 시간표로 전담자와 일반 교사의 경계, 별도 승인, 원상 보존을 검증한다."""
import datetime
import json
import uuid


def tests(I, school, mid, uid, other, admin):
    q, check = I.run, I.H.check
    school_date = q("SELECT workhub_private.today_in('Asia/Seoul')")[0][0]
    start = school_date.isoformat()
    end = (school_date + datetime.timedelta(days=1)).isoformat()

    def data(result):
        if 'data' not in result:
            raise AssertionError(result)
        return result['data']

    def get(operation, *args):
        return data(I.rpc('workhub_' + operation, mid, *args, uid=uid))

    def forbidden(operation):
        try:
            return operation().get('error', {}).get('code') == 'FORBIDDEN'
        except I.H.psycopg2.Error as exc:
            return exc.diag.message_primary == 'FORBIDDEN'

    def protected():
        return I.preserve(['workhub.membership_roles', 'workhub.participant_grants',
                           'workhub.timetable_intervention_policies', 'teacher_roster.links',
                           'teacher_roster.plans', 'workhub.timetable_lessons',
                           'workhub.timetable_interventions', 'workhub.timetable_exchange_requests'])

    before = protected()
    check('TM1 전담자 T1 대상 학기 조회', len(get('timetable_target_get')['terms']) > 0)
    check('TM1 전담자 T2 공개 권한', get('timetable_operations_get', start, end)['canPublish'])
    check('TM1 전담자 AF1 휴업·보강 검토', 'makeup' in get('annual_operations', 'review', {'from': start, 'until': end}))
    check('TM1 전담자 학교 연간 관리자 명부 차단',
          forbidden(lambda: I.rpc('workhub_annual_readiness', mid, start, end, uid=uid)))
    check('TM1 전담자 참여 관리 차단',
          forbidden(lambda: I.rpc('workhub_participant_administration', mid, uid=uid)))
    approver_count = q('SELECT count(DISTINCT account_id) FROM workhub_private.t2_approvers(%s,%s)',
                       (school, school_date))[0][0]
    check('TM1 관리자의 승인자 수 표시에 전담자 포함',
          I.rpc('workhub_participant_administration', admin)['timetableApprovers'] == approver_count)
    roster = get('teacher_roster_get')
    check('TM1 전담자 TR1~3 기본표·교사 배정·공개 목록',
          len(roster['teachers']) >= 22 and any(p['weeklyLessons'] == 288 for p in get('timetable_roster_bridge_get')['plans']))
    link = dict(kind='link', teacherId=roster['teachers'][0]['id'], memberId=other,
                expectedRevision=roster['revision'], **{'from': start, 'until': end})
    cmd = dict(intent=link, previewId='tm1-no-link', hash='a' * 64)
    check('TM1 전담자 가입 계정 연결 미리보기 차단',
          forbidden(lambda: I.rpc('workhub_teacher_roster_preview', mid, link, uid=uid)))
    for name in ('commit', 'close'):
        check('TM1 전담자 가입 계정 연결 차단 ' + name,
              forbidden(lambda: I.rpc('workhub_teacher_roster_' + name, mid, cmd, 'tm1-no-link', uid=uid)))

    # 운영 적용 없이, 단일 트랜잭션에서 시범 명단·역할·요청 상태를 바꿔 가며 RPC 경계를 확인한다.
    with I.H.connect(db=I.DB) as db, db.cursor() as cur:
        cur.execute('BEGIN')
        try:
            def row(sql, params=()):
                cur.execute(sql, params)
                return cur.fetchone()

            ids = dict(q("""SELECT m.id,a.auth_user_id::text FROM workhub.memberships m
                            JOIN workhub.accounts a ON a.id=m.account_id WHERE m.school_id=%s""", (school,)))

            def call(actor, op, *args):
                cur.execute('SET LOCAL ROLE authenticated')
                cur.execute("SELECT set_config('request.jwt.claim.sub',%s,true)", (ids[actor],))
                params = (actor,) + tuple(json.dumps(x) if isinstance(x, dict) else x for x in args)
                value = row('SELECT public.workhub_' + op + '(' + ','.join(['%s'] * len(params)) + ')', params)[0]
                cur.execute('RESET ROLE')
                return value

            # 기존 OP1 시범 교사만 명단에 둔다. 시간표 전담자에게는 OP1·학교 관리자 역할이 없다.
            cur.execute("""INSERT INTO workhub.participant_grants
                (school_id,membership_id,auth_user_id,scopes,active,expires_at,approved_by_membership_id,approval_ref,app_deploy_ref)
                VALUES(%s,%s,%s,ARRAY['calendar','messages','teaching','timetable'],true,now()+interval '1 day',%s,
                       'TM1 합성 참여','TM1 합성 시험')""", (school, other, ids[other], admin))
            cur.execute("""INSERT INTO workhub.timetable_intervention_policies
                (school_id,active,allowed_member_ids,approved_by_membership_id,approval_ref)
                VALUES(%s,true,%s,%s,'TM1 합성 시험')
                ON CONFLICT(school_id) DO UPDATE SET active=true,allowed_member_ids=EXCLUDED.allowed_member_ids""",
                        (school, [admin, other], admin))
            check('TM1 일반 OP1 교사는 T2 공개·T4 편성 권한 없음',
                  not data(call(other, 'timetable_operations_get', start, end))['canPublish']
                  and forbidden(lambda: call(other, 'timetable_import_get')))
            check('TM1 전담자 T4 일괄 편성 원본 조회', bool(data(call(mid, 'timetable_import_get'))))
            check('TM1 기존 관리자와 전담자만 승인자 2명',
                  set(row('SELECT array_agg(membership_id) FROM workhub_private.t3_approvers(%s,%s)',
                          (school, school_date))[0]) == {admin, mid})
            check('TM1 전담자 T3 참여 및 TA1 연간 시수 조회',
                  data(call(mid, 'timetable_interventions_readiness'))['available']
                  and 'rows' in data(call(mid, 'timetable_course_hours', school_date.year))
                  and forbidden(lambda: call(other, 'timetable_course_hours', school_date.year)))

            # 같은 학급·교사의 두 수업을 서로 바꾸는 T2 요청은 별도 승인만 필요하다.
            # 같은 주라도 편성 조건이나 학사 변경에 따라 교환할 수 없는 교시가 있다.
            pair = row("""SELECT a.id,a.version,b.id,b.version
                FROM workhub.timetable_lessons a JOIN workhub.timetable_lessons b
                ON a.school_id=b.school_id AND a.publication_id=b.publication_id
                AND a.groups=b.groups AND a.teacher_ids=b.teacher_ids AND a.starts_at<b.starts_at
                AND date_trunc('week',a.occurrence_date::timestamp)=date_trunc('week',b.occurrence_date::timestamp)
                WHERE a.school_id=%s AND a.teacher_ids=ARRAY[%s] AND a.starts_at>now()
                  AND a.state='scheduled' AND b.state='scheduled' AND NOT a.pinned AND NOT b.pinned
                  AND a.changed_by <> 'school_day' AND b.changed_by <> 'school_day'
                  AND workhub_private.t2_targets(a,'Asia/Seoul')
                      @> jsonb_build_array(workhub_private.t2_time(b.starts_at,b.ends_at))
                  AND workhub_private.t2_targets(b,'Asia/Seoul')
                      @> jsonb_build_array(workhub_private.t2_time(a.starts_at,a.ends_at))
                ORDER BY a.starts_at,b.starts_at,a.id,b.id LIMIT 1""", (school, mid))
            if pair is None:
                raise AssertionError('TM1 합성 시간표에 양쪽 모두 교환할 수 있는 수업 쌍이 없습니다.')
            left, lv, right, rv = pair
            swap = dict(kind='swap', lessonId=left, expectedVersion=lv, otherLessonId=right,
                        otherExpectedVersion=rv, reason='전담 교사의 합성 교환')
            view = data(call(mid, 'timetable_operations_exchange_preview', swap))
            check('TM1 전담자도 교사로서 교환 요청 가능', not view['blockers'])

            def execute(actor, command):
                return call(actor, 'timetable_operations_execute', command, str(uuid.uuid4()), False)

            request = data(execute(mid, dict(kind='submit', preview={k: view[k] for k in
                                          ('previewId', 'previewHash', 'expiresAt', 'input')})))
            digest = row('SELECT proposal_hash FROM workhub.timetable_exchange_requests WHERE id=%s',
                         (request['entityId'],))[0]
            approve = dict(kind='action', requestId=request['entityId'], action='approve',
                           proposalHash=digest, expectedVersion=request['version'])
            check('TM1 교환 요청 본인 승인 금지', forbidden(lambda: execute(mid, approve)))
            check('TM1 교환 요청 별도 관리자 승인', data(execute(admin, approve))['status'] == 'applied')

            # 같은 반영 요청을 전담자가 올리는 경우와 승인하는 경우를 모두 검증한다.
            def submit(actor):
                lesson, version = row("""SELECT id,version FROM workhub.timetable_lessons
                    WHERE school_id=%s AND teacher_ids=ARRAY[%s] AND state='scheduled'
                      AND starts_at>now() AND NOT pinned ORDER BY starts_at,id LIMIT 1""", (school, other))
                intent = dict(kind='cancel', lessonId=lesson, expectedVersion=version, reason='합성 시간표 변경')
                preview = data(call(actor, 'timetable_interventions_preview', intent))
                if preview['blockers']:
                    raise AssertionError(preview['blockers'])
                command = dict(kind='submit', preview={k: preview[k] for k in ('previewId', 'previewHash', 'expiresAt', 'input')})
                return data(call(actor, 'timetable_interventions_execute', command, str(uuid.uuid4()), False))['entityId']

            def action(actor, request, verb):
                version, digest = row("SELECT version,proposal_hash FROM workhub.timetable_interventions WHERE id=%s", (request,))
                command = dict(kind='action', requestId=request, expectedVersion=version, proposalHash=digest, action=verb)
                return call(actor, 'timetable_interventions_execute', command, str(uuid.uuid4()), False)

            first = submit(mid)
            check('TM1 전담자 요청도 수업 담당자 동의 전 승인 불가',
                  forbidden(lambda: action(admin, first, 'approve')))
            data(action(other, first, 'accept'))
            check('TM1 전담자 본인 요청의 승인·반려 금지',
                  all(forbidden(lambda: action(mid, first, verb)) for verb in ('approve', 'rejectApproval')))
            check('TM1 별도 관리자가 전담자 요청을 원 요청자 자격으로 재검증해 승인',
                  data(action(admin, first, 'approve'))['status'] == 'applied')
            second = submit(admin)
            data(action(other, second, 'accept'))
            check('TM1 전담자가 다른 관리자의 요청을 승인', data(action(mid, second, 'approve'))['status'] == 'applied')
        finally:
            cur.execute('ROLLBACK')
    check('TM1 시간표 통합 시험 후 역할·소속 연결·수업·요청 원상 보존', protected() == before)
