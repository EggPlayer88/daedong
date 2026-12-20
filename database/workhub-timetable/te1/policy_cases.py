"""TR2·TR3의 합성 학교에서만 TE1 권한과 실제 교환 RPC를 검증하고 전부 되돌린다."""
from contextlib import contextmanager
from datetime import timedelta
from pathlib import Path
import json
import subprocess
import uuid


def tests(I):
    # 직전에 실행한 TC1의 실제 공강 탐색을 재사용한다.
    from chain_cases import paths

    check = I.H.check
    tm = 'tr2-member-0'
    captures = []
    denied = ('FORBIDDEN', 'INACTIVE_MEMBERSHIP', 'NOT_FOUND', 'NOT_READY')
    with I.H.connect(user='supabase_admin', db=I.DB) as conn, conn.cursor() as cur:
        def row(sql, params=()):
            cur.execute(sql, params)
            return cur.fetchone()

        @contextmanager
        def trial():
            cur.execute('SAVEPOINT scenario')
            try:
                yield
            finally:
                cur.execute('ROLLBACK TO scenario')
                cur.execute('RELEASE scenario')

        def rpc(actor, method, *args):
            # 공개 함수가 거부 예외를 던져도 다음 시험에는 DB 역할과 JWT를 남기지 않는다.
            cur.execute('SAVEPOINT api')
            try:
                cur.execute('SET LOCAL ROLE authenticated')
                cur.execute("SELECT set_config('request.jwt.claim.sub',%s,true)", (uids[actor],))
                params = [json.dumps(x) if isinstance(x, dict) else x for x in args]
                result, = row('SELECT public.workhub_' + method + '(' + ','.join(['%s'] * len(params)) + ')', params)
                cur.execute('SET LOCAL ROLE postgres')
                cur.execute("SELECT set_config('request.jwt.claim.sub','',true)")
            except I.H.psycopg2.Error as error:
                cur.execute('ROLLBACK TO api')
                if error.diag.message_primary not in denied:
                    raise
                return error.diag.message_primary
            finally:
                cur.execute('RELEASE api')
            if isinstance(result, dict) and 'error' in result:
                return result['error']['code']
            return result.get('data', result) if isinstance(result, dict) else result

        def operations(actor, method, *args):
            return rpc(actor, 'timetable_operations_' + method, actor, *args)

        def execute(actor, command, key=None, recover=False):
            return operations(actor, 'execute', command, key or str(uuid.uuid4()), recover)

        def submit(actor, intent):
            preview = operations(actor, 'exchange_preview', intent)
            if not isinstance(preview, dict) or preview['blockers']:
                raise AssertionError(preview)
            command = dict(kind='submit', preview={k: preview[k] for k in
                           ('previewId', 'previewHash', 'expiresAt', 'input')})
            result = execute(actor, command)
            if not isinstance(result, dict):
                raise AssertionError(result)
            return result['entityId']

        def action(request, verb):
            ver, digest = row('SELECT version,proposal_hash FROM workhub.timetable_exchange_requests WHERE id=%s',
                              (request,))
            return dict(kind='action', requestId=request, expectedVersion=ver, proposalHash=digest, action=verb)

        def view(actor, request, week):
            data = operations(actor, 'get', *week)
            captures.append(dict(actor=actor, data=data))
            return next(r for r in data['requests'] if r['id'] == request)

        def recipients(request):
            ids, = row("""SELECT workhub_private.t2_approver_ids(r,workhub_private.today_in('Asia/Seoul'))
                FROM workhub.timetable_exchange_requests r WHERE id=%s""", (request,))
            return set(ids)

        def grant(member):
            rev, = row("""SELECT coalesce(max(revision),0) FROM workhub.timetable_manager_grants
                WHERE school_id=%s AND membership_id=%s""", (school, member))
            row("SELECT workhub_private.tm1_set(%s,%s,%s,%s,%s,true,'교환 권한 합성 시험')",
                (school, member, uids[member], admin, rev))

        def status(member):
            return row('SELECT workhub_private.te1_member(%s,%s),workhub_private.te1_approver(%s,%s)',
                       (school, member, school, member))

        def expire(member):
            cur.execute("""UPDATE workhub.memberships SET
                valid_from=least(valid_from,workhub_private.today_in('Asia/Seoul')-1),
                valid_to=workhub_private.today_in('Asia/Seoul') WHERE id=%s""", (member,))

        def week_of(lesson):
            start = lesson[7].date()
            return start.isoformat(), (start + timedelta(days=7)).isoformat()

        cur.execute('BEGIN')
        try:
            school, = row('SELECT school_id FROM workhub.memberships WHERE id=%s', (tm,))
            cur.execute("""SELECT m.id,a.auth_user_id::text,a.id FROM workhub.memberships m
                JOIN workhub.accounts a ON a.id=m.account_id WHERE m.school_id=%s""", (school,))
            members = cur.fetchall()
            uids = {m: uid for m, uid, _ in members}
            accounts = {m: account for m, _, account in members}
            admin = next(m for m in uids if uids[m] == str(I.H.ADMIN))
            rings = paths(cur, school, tm)
            participants = {r[2] for ring in rings.values() for r in ring}
            teacher = rings[3][0][2]
            outsider = next(m for m in sorted(uids) if m.startswith('tr2-member-') and m not in participants)
            week = week_of(rings[3][0])

            # 모의 Auth의 예시 주소와 실제 가입 역할의 합성 주소를 구분한다.
            people = [uids[m] for m in uids if m.startswith('tr2-member-') or m == admin]
            cur.execute("UPDATE auth.users SET email=id::text||'@fixture.test' WHERE id::text=ANY(%s)", (people,))
            cur.execute('SET LOCAL ROLE postgres')
            cur.execute("UPDATE public.users SET email=id||'@fixture.test' WHERE id=ANY(%s)", (people,))
            cur.execute("""UPDATE workhub.accounts SET email=auth_user_id::text||'@fixture.test'
                WHERE auth_user_id::text=ANY(%s)""", (people,))
            grant(tm)
            cur.execute("""INSERT INTO workhub.timetable_intervention_policies
                (school_id,active,allowed_member_ids,approved_by_membership_id,approval_ref)
                VALUES(%s,true,%s,%s,'교환 권한 합성 시험')
                ON CONFLICT(school_id) DO UPDATE SET active=true,allowed_member_ids=EXCLUDED.allowed_member_ids""",
                        (school, [admin, tm], admin))
            check('TE1 학교 정책 등록 전 일반 교사 자동 허용 없음',
                  rpc(teacher, 'timetable_exchange_access')['allowed'] is False
                  and operations(teacher, 'get', *week) in denied)
            activation = next(Path(__file__).parent.glob('TE1-03*.sql')).read_text('utf8')
            # 운영 템플릿과 동일한 본문을 외부 롤백으로 감싸 실행한다.
            body = activation.split('BEGIN;', 1)[1].split('COMMIT;', 1)[0]
            cur.execute(body.replace('__SCHOOL__', school).replace('__ADMIN__', admin).replace('__MANAGER__', tm))
            cur.execute("SET LOCAL search_path=public")
            grant(outsider)
            check('TE1 기존 두 승인자 고정, 추후 위임은 교환 승인 제외',
                  status(admin) == status(tm) == (True, True) and status(outsider) == (True, False))
            with trial():
                cur.execute('UPDATE public.users SET is_active=false WHERE id=ANY(%s)', ([uids[admin], uids[tm]],))
                paused = operations(teacher, 'get', *week)
                check('TE1 지정 승인자 모두 부재 시 공유 시간표만 조회',
                      not paused['canRequest'] and paused['lessons'] and not any(l['canRequest'] for l in paused['lessons']))
            with trial():
                cur.execute('UPDATE workhub.timetable_intervention_policies SET active=false WHERE school_id=%s', (school,))
                check('TE1 운영 정지 후 신규 참여자의 직접 조회도 거부',
                      rpc(teacher, 'timetable_exchange_access')['allowed'] is False and operations(teacher, 'get', *week) in denied)
            with trial():
                # 승인된 가입자에게 학교 소속을 한 건만 연결한다. OP1·교사 명부·담당 배정은 없다.
                new = 'te1-new-member'
                uids[new] = str(uuid.uuid4())
                cur.execute('SET LOCAL ROLE supabase_admin')
                cur.execute("""INSERT INTO auth.users(id,email,raw_user_meta_data)
                    VALUES(%s,'new@fixture.test','{"full_name":"신규 교사"}')""", (uids[new],))
                cur.execute('SET LOCAL ROLE postgres')
                cur.execute("UPDATE public.users SET is_active=true WHERE id=%s", (uids[new],))
                account, = row("""INSERT INTO workhub.accounts
                    (auth_user_id,legacy_user_id,legacy_link_method,legacy_linked_at,display_name,email,legacy_approval_state)
                    VALUES(%s,%s,'same_auth_user',now(),'신규 교사','new@fixture.test','approved') RETURNING id""",
                               (uids[new], uids[new]))
                check('TE1 기존 가입 승인만으로 교환 허용 안 됨',
                      rpc(new, 'timetable_exchange_access')['allowed'] is False)
                cur.execute("""INSERT INTO workhub.memberships
                    (id,school_id,account_id,status,employment_type,valid_from,decided_by_membership_id,decided_at)
                    VALUES(%s,%s,%s,'active','teacher',workhub_private.today_in('Asia/Seoul'),%s,now())""",
                            (new, school, account, admin))
                fresh = operations(new, 'get', *week)
                check('TE1 신규 소속 자동 조회, 미배정 교사의 타인 수업 신청 불가',
                      rpc(new, 'timetable_exchange_access')['memberId'] == new and fresh['lessons']
                      and not any(l['canRequest'] for l in fresh['lessons']))
            access = rpc(teacher, 'timetable_exchange_access')
            context = rpc(teacher, 'timetable_exchange_context')
            check('TE1 OP1 부여 없이 본인의 현재 학교 소속만 반환',
                  status(teacher) == (True, False) and access['allowed'] is True
                  and (access['userId'], access['schoolId'], access['memberId']) == (uids[teacher], school, teacher)
                  and [m['id'] for m in context['memberships']] == [teacher]
                  and rpc(teacher, 'participant_access')['allowed'] is False
                  and rpc(teacher, 'timetable_manager_access')['allowed'] is False)
            data = operations(teacher, 'get', *week)
            check('TE1 공개 수업 조회·교환 신청과 편성 초안 분리',
                  operations(teacher, 'readiness')['available'] and data['canRequest']
                  and not data['canPublish'] and not data['drafts']
                  and any(l['id'] == rings[3][0][0] and l['canRequest'] for l in data['lessons']))
            check('TE1 본인 JWT로 관리자 소속 사칭 거부',
                  rpc(teacher, 'timetable_operations_get', admin, *week) in denied)
            publish = {'draftId': 'te1-draft', 'draftVersion': 1, 'from': week[0], 'until': week[1]}
            check('TE1 일반 교사 공개·운영 원장 타 업무 닫기 차단',
                  operations(teacher, 'publish_preview', publish) == 'FORBIDDEN'
                  and operations(teacher, 'abandon', 'publication', dict(kind='publish'), str(uuid.uuid4())) in denied)
            for name, args in [('calendar_list', ()), ('task_list', ()), ('teaching_catalog', ()),
                               ('inbox_list', (False, None)), ('timetable_import_get', ()),
                               ('timetable_interventions_get', week), ('teacher_roster_get', ())]:
                check('TE1 자동 참여로 별도 업무 권한 없음 ' + name, rpc(teacher, name, teacher, *args) in denied)

            for label, sql, args in [
                ('계정 정지', "UPDATE public.users SET is_active=false WHERE id=%s", (uids[teacher],)),
                ('예시 계정', "UPDATE public.users SET email='trial@example.com' WHERE id=%s", (uids[teacher],)),
                ('교사 외 직종', "UPDATE workhub.memberships SET employment_type='staff' WHERE id=%s", (teacher,)),
                ('승인 보류', "UPDATE workhub.accounts SET legacy_approval_state='hold' WHERE id=%s", (accounts[teacher],)),
                ('소속 중지', "UPDATE workhub.memberships SET status='suspended' WHERE id=%s", (teacher,)),
                ('소속 종료', None, ()),
            ]:
                with trial():
                    if sql:
                        cur.execute(sql, args)
                    else:
                        expire(teacher)
                    check('TE1 ' + label + ' 즉시 자동 참여 차단', status(teacher) == (False, False)
                          and rpc(teacher, 'timetable_exchange_access')['allowed'] is False
                          and operations(teacher, 'get', *week) in denied)

            with trial():
                # 시험이 끝난 뒤 동일 계정에 활성 소속만 남아도 실교사 자격은 생기지 않는다.
                cur.execute("""INSERT INTO teacher_pilot.batches
                    (id,school_id,admin_member_id,starts_at,expires_at,state,manifest_hash,approval_ref)
                    VALUES('te1-pilot',%s,%s,now()-interval '2 days',now()-interval '1 day',
                           'stopped',repeat('a',64),'시험 계정 구분')""", (school, admin))
                cur.execute("""INSERT INTO teacher_pilot.members
                    (batch_id,slot,school_id,teacher_id,auth_user_id,account_id,member_id,email,display_name)
                    SELECT 'te1-pilot','T01',school_id,teacher_id,%s,%s,member_id,'test@fixture.test','시험 교사'
                    FROM teacher_roster.links WHERE school_id=%s AND member_id=%s LIMIT 1""",
                            (uids[teacher], accounts[teacher], school, teacher))
                check('TE1 종료된 시험 계정 자동 참여 차단', cur.rowcount == 1 and status(teacher) == (False, False)
                      and rpc(teacher, 'timetable_exchange_access')['allowed'] is False
                      and operations(teacher, 'get', *week) in denied)

            for size, ring in rings.items():
                with trial():
                    # 세 교시는 전담자가 응답자, 네 교시는 전담자 본인이 신청자다.
                    if size == 4:
                        ring = ring[-1:] + ring[:-1]
                    label = f'TE1 {size}교시 '
                    actors = [r[2] for r in ring]
                    refs = [dict(lessonId=r[0], expectedVersion=r[1]) for r in ring]
                    week = week_of(ring[0])
                    intent = dict(kind='chain', **refs[0], others=refs[1:], reason='소속 교사 연쇄 교환')
                    check(label + '타인이 신청한 순서 도용 차단',
                          operations(actors[1], 'exchange_preview', intent) == 'FORBIDDEN')
                    req = submit(actors[0], intent)
                    check(label + '전원 동의 전 당사자 최종 승인 불가',
                          execute(tm, action(req, 'approve')) == 'FORBIDDEN'
                          and 'canSelfApprove' not in view(tm, req, week))
                    for i, actor in enumerate(actors[1:], 1):
                        expected = 'awaiting_approval' if i == size - 1 else 'awaiting_consent'
                        check(label + f'{i+1}명 동의', execute(actor, action(req, 'accept'))['status'] == expected)
                    own = view(tm, req, week)
                    check(label + '당사자 승인·반려 표시와 본인 신청 알림 제외',
                          own.get('canSelfApprove') is True and {'approve', 'rejectApproval'} <= set(own['actions'])
                          and recipients(req) == {admin, tm} - {actors[0]})
                    check(label + '일반 참여자·지정 외 관리자 승인 및 반려 차단',
                          all(execute(actor, action(req, verb)) in denied for actor in (actors[1], outsider)
                              for verb in ('approve', 'rejectApproval')))
                    approve = action(req, 'approve')
                    with trial():
                        check(label + '당사자 반려 시 수업 이력 불변',
                              execute(tm, action(req, 'rejectApproval'))['status'] == 'rejected'
                              and row('SELECT count(*) FROM workhub.timetable_lesson_versions WHERE source_id=%s',
                                      (req,)) == (0,))
                    with trial():
                        expire(actors[1])
                        check(label + '동의한 교사 전출 후 반영 차단',
                              execute(tm, approve) in ('CONFLICT', 'NOT_READY')
                              and execute(admin, action(req, 'rejectApproval'))['status'] == 'rejected')
                    with trial():
                        cur.execute("UPDATE workhub.timetable_manager_grants SET active=false WHERE membership_id=%s", (tm,))
                        check(label + '위임 회수 후 남은 지정 승인자만 처리',
                              status(tm) == (True, False) and execute(tm, approve) in denied
                              and execute(outsider, approve) in denied and execute(admin, approve)['status'] == 'applied')
                    for policy in ('timetable_exchange_policies', 'timetable_intervention_policies'):
                        with trial():
                            cur.execute('UPDATE workhub.' + policy + ' SET active=false WHERE school_id=%s', (school,))
                            check(label + '정책 중지 시 기존 승인 경로로 우회 불가 ' + policy,
                                  execute(admin, approve) in denied and execute(tm, approve) in denied)
                    key = str(uuid.uuid4())
                    result = execute(tm, approve, key)
                    check(label + '본인 승인·동일 번호 복구·중복 반영 차단',
                          result['status'] == 'applied' and len(result['changedLessons']) == size
                          and execute(tm, approve, key, True) == result and execute(admin, approve) == 'CONFLICT'
                          and row('SELECT decided_by_membership_id FROM workhub.timetable_exchange_requests WHERE id=%s',
                                  (req,)) == (tm,) and 'canSelfApprove' not in view(tm, req, week))

            # 같은 학급의 순환 수업 두 개를 이용해 관리자 본인 이동과 전담자와의 맞교환을 각각 확인한다.
            for kind in ('move', 'swap'):
                with trial():
                    target, source = rings[3][0], rings[3][-1]
                    cur.execute("""UPDATE workhub.timetable_lessons l SET teacher_ids=ARRAY[%s],
                        uses=(SELECT jsonb_agg(CASE WHEN u->>'kind'='teacher'
                          THEN u||jsonb_build_object('id',%s::text) ELSE u END ORDER BY i)
                          FROM jsonb_array_elements(l.uses) WITH ORDINALITY z(u,i)) WHERE id=%s""",
                                (admin, admin, target[0]))
                    if kind == 'move':
                        cur.execute("UPDATE workhub.timetable_lessons SET state='cancelled' WHERE id=%s", (source[0],))
                        slot, = row('SELECT workhub_private.t2_time(%s,%s)', (source[3], source[4]))
                        extra = dict(target=slot)
                    else:
                        extra = dict(otherLessonId=source[0], otherExpectedVersion=source[1])
                    req = submit(admin, dict(kind=kind, lessonId=target[0], expectedVersion=target[1],
                                             reason='관리자 본인 수업 변경', **extra))
                    if kind == 'swap':
                        check('TE1 두 승인자 사이 맞교환도 상대 동의 필수',
                              execute(admin, action(req, 'approve')) == 'FORBIDDEN'
                              and execute(tm, action(req, 'accept'))['status'] == 'awaiting_approval')
                    check('TE1 관리자 본인 신청 승인 ' + kind,
                          view(admin, req, week_of(target)).get('canSelfApprove') is True
                          and recipients(req) == {tm} and execute(admin, action(req, 'approve'))['status'] == 'applied')
        finally:
            cur.execute('ROLLBACK')

    # 기존 응답과 자기 승인 표시가 있는 응답을 앱의 실제 판독기로 대조한다.
    script = """
        import { readFileSync } from 'node:fs'
        import { loadBrowserModule } from './tests/helpers/load-browser-module.mjs'
        const app = await loadBrowserModule("export * from '../apps/workhub/src/timetable/operations-server'")
        for (const { actor, data } of JSON.parse(readFileSync(0, 'utf8')))
            app.parseOperationsView(data, actor, data.from, data.until, Date.parse(data.asOf))
    """
    subprocess.run(['node', '--input-type=module', '--eval', script], cwd=Path(__file__).resolve().parents[3],
                   input=json.dumps(captures).encode(), check=True)
    check('TE1 실제 교환 응답과 앱 판독기 일치', bool(captures))
