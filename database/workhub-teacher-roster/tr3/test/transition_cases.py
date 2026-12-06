"""INT19의 합성 22명·9학급·288교시로 기본표 전환과 과거 보존을 검증한다."""
from pathlib import Path
import concurrent.futures
import copy
import datetime
import json
import os
import time


def configure(integration):
    global I, H, q, CAPTURES, BRIDGE_CAPTURES
    I = integration
    H = I.H
    q = I.run
    CAPTURES = []
    BRIDGE_CAPTURES = []


def rpc(name, *args, uid=None):
    result = I.rpc(name, *args, uid=uid or H.ADMIN)
    if 'data' in result:
        is_bridge = name.startswith('workhub_timetable_roster_bridge_')
        target = BRIDGE_CAPTURES if is_bridge else CAPTURES
        target.append(dict(name=name.removeprefix('workhub_timetable_roster_bridge_') if is_bridge else name, args=args, data=result['data']))
    return result


def checked(result):
    if 'error' in result:
        raise AssertionError(result)
    return result['data']


def rejected(operation, codes=('CONFLICT', 'INVALID_INPUT', 'NOT_FOUND', 'FORBIDDEN')):
    try:
        result = operation()
        return result.get('error', {}).get('code') in codes
    except H.psycopg2.Error as error:
        return error.diag.message_primary in codes


def tests():
    initial_pass = H.PASS
    school, mid = q("SELECT m.school_id,m.id FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id WHERE a.auth_user_id=%s ORDER BY m.id LIMIT 1", (H.ADMIN,))[0]
    original_plan, original_version = q("SELECT body,version FROM teacher_roster.plans WHERE school_id=%s AND id='tr2_full_plan'", (school,))[0]
    today = q("SELECT workhub_private.today_in('Asia/Seoul')")[0][0]
    first_day = q("SELECT min(occurrence_date) FROM workhub.timetable_lessons WHERE publication_id=(SELECT id FROM workhub.timetable_publications WHERE request_key='tr2-publish-one')")[0][0]
    effective = first_day + datetime.timedelta(days=7)
    next_boundary = effective + datetime.timedelta(days=7)
    if next_boundary >= datetime.date.fromisoformat(original_plan['until']):
        raise AssertionError('TR3 합성 학기에 전환 전후 2주가 필요합니다.')

    def roster(name, *args, uid=None):
        return checked(rpc('workhub_teacher_roster_' + name, mid, *args, uid=uid))

    def bridge(name, *args):
        return checked(rpc('workhub_timetable_roster_bridge_' + name, mid, *args))

    def revision():
        return q('SELECT revision FROM teacher_roster.schools WHERE school_id=%s', (school,))[0][0]

    def command(preview):
        return dict(previewId=preview['id'], hash=preview['hash'], intent=preview['intent'])

    def bridge_command(preview):
        return dict(previewId=preview['id'], hash=preview['hash'], input=preview['input'])

    def save(plan, key):
        preview = roster('preview', dict(kind='save', expectedRevision=revision(), plan=plan))
        if preview['findings']:
            raise AssertionError(preview['findings'])
        return roster('commit', command(preview), key)

    def successor(plan, identifier, day, shift=10):
        result = copy.deepcopy(plan)
        result.update(id=identifier, title='합성 기본표 전환 시험 ' + identifier, **{'from': day.isoformat()})
        for slot in result['slots']:
            slot['start'] += shift
            slot['end'] += shift
        return result

    def transition(previous, current, day, previous_version=2, version=1):
        return dict(kind='transition', expectedRevision=revision(), previousPlanId=previous,
                    previousVersion=previous_version, planId=current, version=version,
                    effectiveFrom=day.isoformat())

    def blocked_intent(intent):
        result = rpc('workhub_teacher_roster_preview', mid, intent)
        return result.get('error', {}).get('code') in ('CONFLICT', 'INVALID_INPUT', 'NOT_FOUND') or bool(result.get('data', {}).get('findings'))

    def sql_attempt(sql, args=()):
        # 보호 트리거 검사도 항상 롤백하여 다음 합성 시나리오를 바꾸지 않는다.
        with H.connect(db=I.DB) as connection:
            with connection.cursor() as cursor:
                cursor.execute('BEGIN')
                try:
                    cursor.execute(sql, args)
                    return None
                except H.psycopg2.Error as error:
                    return error.diag.message_primary
                finally:
                    cursor.execute('ROLLBACK')

    original_row = q("SELECT to_jsonb(p) FROM teacher_roster.plans p WHERE school_id=%s AND id=%s", (school, original_plan['id']))
    protected_tables = ['auth.users', 'public.users', 'workhub.accounts', 'workhub.memberships',
                        'workhub.membership_roles', 'teacher_roster.teachers', 'teacher_roster.links',
                        'workhub.courses', 'workhub.course_assignments', 'workhub.staff_assignments',
                        'workhub.year_classes', 'workhub.year_subjects', 'workhub.terms',
                        'workhub.timetable_course_links', 'workhub.timetable_course_link_classes']
    protected = I.preserve(protected_tables)
    operational_tables = ['workhub.timetable_lessons', 'workhub.timetable_lesson_versions',
                          'workhub.timetable_publications', 'workhub.timetable_exchange_requests',
                          'workhub.timetable_school_day_changes', 'workhub.timetable_execution_records',
                          'workhub.timetable_execution_record_versions']
    operational = I.preserve(operational_tables)
    immutable_sources = q('SELECT to_jsonb(s) FROM timetable_roster_bridge.sources s ORDER BY id')

    new_plan = successor(original_plan, 'tr3_successor_one', effective)
    for key in ['teachers', 'classes', 'courses', 'homerooms']:
        new_plan[key].reverse()
    save(new_plan, 'tr3-save-successor-one')
    intent = transition(original_plan['id'], new_plan['id'], effective)
    preview = roster('preview', intent)
    H.check('TR3 정렬만 다른 동일 배정·시수의 미래 기본표 전환 허용', not preview['findings'])
    H.check('TR3 미리보기는 확정 원문·계정·담당·날짜별 수업 불변', original_row == q("SELECT to_jsonb(p) FROM teacher_roster.plans p WHERE school_id=%s AND id=%s", (school, original_plan['id'])) and protected == I.preserve(protected_tables) and operational == I.preserve(operational_tables))

    invalids = [dict(intent, extra=True), dict(intent, previousVersion=original_version + 1),
                dict(intent, version=2), dict(intent, previousPlanId='absent-plan'),
                dict(intent, effectiveFrom=today.isoformat()), dict(intent, effectiveFrom=original_plan['from']),
                dict(intent, effectiveFrom=original_plan['until']), dict(intent, effectiveFrom=(effective + datetime.timedelta(days=1)).isoformat())]
    H.check('TR3 지난 날짜·다른 시작일·종료 경계·다른 판·추가 입력 거절', all(blocked_intent(value) for value in invalids))

    changed_course = successor(original_plan, 'tr3_changed_course', effective)
    changed_course['courses'][0]['name'] += ' 변경'
    save(changed_course, 'tr3-save-changed-course')
    H.check('TR3 수업 내용 변경은 배치 전환으로 우회하지 못함', blocked_intent(transition(original_plan['id'], changed_course['id'], effective)))
    changed_homeroom = successor(original_plan, 'tr3_changed_homeroom', effective)
    changed_homeroom['homerooms'] = [dict(classId=original_plan['classes'][0]['id'], teacherId=original_plan['teachers'][0]['id'])]
    save(changed_homeroom, 'tr3-save-changed-homeroom')
    H.check('TR3 담임 추가는 기본표 전환으로 우회하지 못함', blocked_intent(transition(original_plan['id'], changed_homeroom['id'], effective)))
    H.check('TR3 중간 초안 저장 뒤 오래된 미리보기 확정 거절', rejected(lambda: rpc('workhub_teacher_roster_commit', mid, command(preview), 'tr3-stale-first-preview')))

    intent = transition(original_plan['id'], new_plan['id'], effective)
    closed = command(roster('preview', intent))
    closed_result = roster('close', closed, 'tr3-explicit-close')
    H.check('TR3 닫기 원번호 반복은 같은 결과', closed_result == dict(outcome='closed', receipt=None) and roster('close', closed, 'tr3-explicit-close') == closed_result)
    H.check('TR3 닫힌 원번호의 늦은 전환 거절', rejected(lambda: rpc('workhub_teacher_roster_commit', mid, closed, 'tr3-explicit-close')))
    expired = roster('preview', intent)
    q("UPDATE teacher_roster.previews SET expires_at=clock_timestamp()-interval '1 second' WHERE id=%s", (expired['id'],))
    H.check('TR3 만료 미리보기는 전환하지 않음', rejected(lambda: rpc('workhub_teacher_roster_commit', mid, command(expired), 'tr3-expired-preview')))
    teacher_uid, teacher_mid = q("SELECT a.auth_user_id,m.id FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id WHERE m.id='tr2-member-0'")[0]
    H.check('TR3 일반 교사 전환·관리자 소속 사칭 거절', rejected(lambda: rpc('workhub_teacher_roster_preview', teacher_mid, intent, uid=teacher_uid), ('FORBIDDEN',)) and rejected(lambda: rpc('workhub_teacher_roster_preview', mid, intent, uid=teacher_uid), ('FORBIDDEN',)))

    old_input = dict(planId=original_plan['id'], planVersion=original_version, **{'from': effective.isoformat(), 'until': next_boundary.isoformat()})
    old_preview = bridge('preview', old_input)
    current_preview = roster('preview', intent)
    if current_preview['findings']:
        raise AssertionError(current_preview['findings'])
    commit = command(current_preview)
    # T2/T3가 사용하는 학교 잠금을 먼저 보유하여, 전환이 그 잠금 앞에서 대기하는지 확인한다.
    # 실서비스에 동시 요청하지 않고 격리 DB의 pg_locks로 대기를 관찰한다.
    with H.connect(db=I.DB) as holder:
        holder.autocommit = False
        with holder.cursor() as cursor:
            cursor.execute('SELECT pg_backend_pid()')
            holder_pid = cursor.fetchone()[0]
            cursor.execute('SELECT workhub_private.t2_lock(%s)', (school,))
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(roster, 'commit', commit, 'tr3-transition-parallel') for _ in range(2)]
                waiting = False
                deadline = time.monotonic() + 5
                try:
                    while time.monotonic() < deadline:
                        waiting = q("SELECT EXISTS(SELECT 1 FROM pg_locks blocked JOIN pg_locks held USING(locktype,database,classid,objid,objsubid) WHERE held.pid=%s AND held.granted AND NOT blocked.granted)", (holder_pid,))[0][0]
                        if waiting or all(f.done() for f in futures):
                            break
                        time.sleep(0.025)
                finally:
                    holder.commit()
                receipts = [future.result() for future in futures]
    H.check('TR3 전환은 날짜별 공개·교환과 같은 T2 학교 잠금으로 직렬화', waiting)
    receipt = receipts[0]
    H.check('TR3 동시 동일 원번호는 전환 한 번·접수증 동일', receipts[0] == receipts[1] and q("SELECT count(*) FROM teacher_roster.requests WHERE request_key='tr3-transition-parallel'")[0][0] == 1)
    H.check('TR3 기존 확정표 원문·버전·수정시각 보존', original_row == q("SELECT to_jsonb(p) FROM teacher_roster.plans p WHERE school_id=%s AND id=%s", (school, original_plan['id'])))
    H.check('TR3 확정 기본표 직접 수정은 보호 트리거로 거절', sql_attempt("UPDATE teacher_roster.plans SET body=jsonb_set(body,'{title}','\"훼손 시험\"') WHERE school_id=%s AND id=%s", (school, original_plan['id'])) is not None)
    H.check('TR3 전환 원장의 적용일 직접 변경 거절', sql_attempt('UPDATE teacher_roster_transition.transitions SET effective_from=effective_from+1 WHERE school_id=%s AND previous_plan_id=%s', (school, original_plan['id'])) is not None)
    H.check('TR3 계정·권한·과목·담당·담임·공식학급 불변', protected == I.preserve(protected_tables))
    H.check('TR3 기본표 전환만으로 날짜별 공개·실시·교환·휴업 불변', operational == I.preserve(operational_tables) and immutable_sources == q('SELECT to_jsonb(s) FROM timetable_roster_bridge.sources s ORDER BY id'))
    H.check('TR3 새 기본표는 실제 수업 추가 없이 기존 공식 매핑 재사용', q("SELECT course_id,teacher_id,class_id FROM teacher_roster.course_maps WHERE school_id=%s AND plan_id=%s ORDER BY course_id", (school, original_plan['id'])) == q("SELECT course_id,teacher_id,class_id FROM teacher_roster.course_maps WHERE school_id=%s AND plan_id=%s ORDER BY course_id", (school, new_plan['id'])) and q("SELECT local_id,official_id FROM teacher_roster.class_maps WHERE school_id=%s AND plan_id=%s ORDER BY local_id", (school, original_plan['id'])) == q("SELECT local_id,official_id FROM teacher_roster.class_maps WHERE school_id=%s AND plan_id=%s ORDER BY local_id", (school, new_plan['id'])))
    before = roster('published', (effective - datetime.timedelta(days=1)).isoformat())
    after = roster('published', effective.isoformat())
    H.check('TR3 적용 전날은 이전표·당일부터 새표를 정확히 하나 조회', [p['id'] for p in before['plans']] == [original_plan['id']] and [p['id'] for p in after['plans']] == [new_plan['id']] and before['plans'][0]['until'] == effective.isoformat())
    snapshot = roster('get')
    H.check('TR3 관리자 목록도 유효 종료일 일치·원본은 미변경', next(p for p in snapshot['plans'] if p['plan']['id'] == original_plan['id'])['plan']['until'] == effective.isoformat())
    choices = bridge('get')['plans']
    H.check('TR3 날짜별 공개 후보의 구표 종료 경계 일치', next(p for p in choices if p['id'] == original_plan['id'])['until'] == effective.isoformat())
    H.check('TR3 전환 전 미리보기로 종료된 구표를 공개하지 못함', rejected(lambda: rpc('workhub_timetable_roster_bridge_commit', mid, bridge_command(old_preview), 'tr3-old-preview-after-cut', False)))
    H.check('TR3 종료된 구표의 새 운영 미리보기 차단', rejected(lambda: rpc('workhub_timetable_roster_bridge_preview', mid, old_input)))
    old_draft = q("SELECT 'tr2d_'||fingerprint FROM timetable_roster_bridge.sources WHERE school_id=%s AND plan_id=%s AND from_date=%s ORDER BY id LIMIT 1", (school, original_plan['id'], effective))[0][0]
    generic_input = dict(draftId=old_draft, draftVersion=1, **{'from': effective.isoformat(), 'until': next_boundary.isoformat()})
    H.check('TR3 일반 T2 공개 RPC도 종료된 TR2 기준판의 재공개를 차단', rejected(lambda: I.rpc('workhub_timetable_operations_publish_preview', mid, generic_input)))
    old_lesson = q("SELECT l.id FROM workhub.timetable_lessons l JOIN workhub.timetable_basis_revisions b ON b.id=l.basis_id JOIN timetable_roster_bridge.sources s ON s.id=b.roster_source_id WHERE l.school_id=%s AND s.plan_id=%s AND l.occurrence_date<%s ORDER BY l.id LIMIT 1", (school, original_plan['id'], effective))[0][0]
    H.check('TR3 구표 수업을 적용일 이후로 옮기는 직접 쓰기 차단', sql_attempt("UPDATE workhub.timetable_lessons SET occurrence_date=occurrence_date+14,starts_at=starts_at+interval '14 days',ends_at=ends_at+interval '14 days' WHERE id=%s", (old_lesson,)) == 'CONFLICT')
    H.check('TR3 기존 날짜·시각을 유지하는 상태 변경은 경계 트리거가 막지 않음', sql_attempt("UPDATE workhub.timetable_lessons SET pinned=NOT pinned WHERE id=%s", (old_lesson,)) is None)
    new_version = q('SELECT version FROM teacher_roster.plans WHERE school_id=%s AND id=%s', (school, new_plan['id']))[0][0]
    new_input = dict(planId=new_plan['id'], planVersion=new_version, **{'from': effective.isoformat(), 'until': next_boundary.isoformat()})
    H.check('TR3 새표로 적용일 이전을 덮어쓸 수 없음', rejected(lambda: rpc('workhub_timetable_roster_bridge_preview', mid, dict(new_input, **{'from': (effective - datetime.timedelta(days=1)).isoformat()}))))
    H.check('TR3 처리된 전환 원번호는 이후에도 같은 결과', roster('commit', commit, 'tr3-transition-parallel') == receipt and roster('close', commit, 'tr3-transition-parallel') == dict(outcome='applied', receipt=receipt))

    future = q("SELECT id,state,pinned,changed_by FROM workhub.timetable_lessons WHERE publication_id=(SELECT id FROM workhub.timetable_publications WHERE request_key='tr2-parallel-one') AND state='scheduled' ORDER BY id LIMIT 1")[0]
    for state, changed_by in [('scheduled', 'exchange'), ('cancelled', 'school_day'), ('performed', 'publish')]:
        q('UPDATE workhub.timetable_lessons SET state=%s,pinned=%s,changed_by=%s WHERE id=%s', (state, state != 'performed', changed_by, future[0]))
        saved_row = q('SELECT to_jsonb(l) FROM workhub.timetable_lessons l WHERE id=%s', (future[0],))
        blocked = bridge('preview', new_input)
        H.check('TR3 ' + state + '/' + changed_by + ' 전신 수업은 변경 후보 없이 공개 차단', bool(blocked['blockers']) and blocked['changes'] == [] and rejected(lambda: rpc('workhub_timetable_roster_bridge_commit', mid, bridge_command(blocked), 'tr3-protected-' + state, False)) and saved_row == q('SELECT to_jsonb(l) FROM workhub.timetable_lessons l WHERE id=%s', (future[0],)))
        q('UPDATE workhub.timetable_lessons SET state=%s,pinned=%s,changed_by=%s WHERE id=%s', (future[1], future[2], future[3], future[0]))

    past_rows = q('SELECT to_jsonb(l) FROM workhub.timetable_lessons l WHERE occurrence_date<%s ORDER BY id', (effective,))
    unrelated = q("SELECT to_jsonb(l) FROM workhub.timetable_lessons l WHERE id LIKE 'tr2-legacy-%%' ORDER BY id")
    ready = bridge('preview', new_input)
    if ready['blockers']:
        raise AssertionError(ready['blockers'])
    H.check('TR3 적용일 이후 선조 수업만 취소·새표 공개 후보로 계산', len(ready['changes']) == 576 and sum(x['after']['state'] == 'cancelled' for x in ready['changes']) == 288 and not any(x['after']['id'].startswith('tr2-legacy-') for x in ready['changes']))
    operating_receipt = bridge('commit', bridge_command(ready), 'tr3-successor-publish', False)
    H.check('TR3 새표 날짜별 공개는 선조 288개 보존취소·새 288개 생성', operating_receipt['changedLessons'] == 576 and q('SELECT count(*) FROM workhub.timetable_lessons WHERE publication_id=%s AND state=%s', (operating_receipt['publicationId'], 'scheduled'))[0][0] == 288)
    H.check('TR3 공개 후 이전 기간·다른 T1 자료 원문 보존', past_rows == q('SELECT to_jsonb(l) FROM workhub.timetable_lessons l WHERE occurrence_date<%s ORDER BY id', (effective,)) and unrelated == q("SELECT to_jsonb(l) FROM workhub.timetable_lessons l WHERE id LIKE 'tr2-legacy-%%' ORDER BY id"))
    H.check('TR3 공개 후 실제 권한·담당·기존 원본 스냅샷 보존', protected == I.preserve(protected_tables) and immutable_sources == q('SELECT to_jsonb(s) FROM timetable_roster_bridge.sources s WHERE id=ANY(%s) ORDER BY id', ([r[0]['id'] for r in immutable_sources],)))
    new_lesson = q('SELECT id FROM workhub.timetable_lessons WHERE publication_id=%s AND state=%s ORDER BY id LIMIT 1', (operating_receipt['publicationId'], 'scheduled'))[0][0]
    H.check('TR3 새표 수업을 적용일 이전으로 옮기는 직접 쓰기 차단', sql_attempt("UPDATE workhub.timetable_lessons SET occurrence_date=occurrence_date-14,starts_at=starts_at-interval '14 days',ends_at=ends_at-interval '14 days' WHERE id=%s", (new_lesson,)) == 'CONFLICT')
    H.check('TR3 같은 후속표 재공개는 변경 없음', bridge('preview', new_input)['changes'] == [])
    q("INSERT INTO workhub.timetable_drafts SELECT (jsonb_populate_record(NULL::workhub.timetable_drafts,to_jsonb(d)||jsonb_build_object('id','tr3-foreign-t1-draft','basis_id','tr2-legacy-basis','basis_revision',999,'request_key','tr3-foreign-t1-draft'))).* FROM workhub.timetable_drafts d WHERE id=%s", (old_draft,))
    published_rows = I.preserve(operational_tables)
    foreign_input = dict(draftId='tr3-foreign-t1-draft', draftVersion=1, **{'from': effective.isoformat(), 'until': next_boundary.isoformat()})
    foreign = checked(I.rpc('workhub_timetable_operations_publish_preview', mid, foreign_input))
    H.check('TR3 다른 T1 기준판의 일반 공개는 전환 수업 취소·수정 차단', any(b['code'] == 'ROSTER_TRANSITION_PROTECTED' for b in foreign['blockers']) and published_rows == I.preserve(operational_tables))

    third = successor(new_plan, 'tr3_successor_two', next_boundary, shift=10)
    save(third, 'tr3-save-successor-two')
    second_intent = transition(new_plan['id'], third['id'], next_boundary, previous_version=new_version)
    second_preview = roster('preview', second_intent)
    if second_preview['findings']:
        raise AssertionError(second_preview['findings'])
    other_preview = roster('preview', second_intent)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        competing = [pool.submit(rpc, 'workhub_teacher_roster_commit', mid, command(value), key)
                     for value, key in [(second_preview, 'tr3-transition-second-a'), (other_preview, 'tr3-transition-second-b')]]
        competing_results = [future.result() for future in competing]
    H.check('TR3 다른 미리보기·원번호의 동시 후속 전환은 한 건만 반영', sum('data' in result for result in competing_results) == 1 and sum(result.get('error', {}).get('code') == 'CONFLICT' for result in competing_results) == 1)
    H.check('TR3 연속 전환도 날짜별로 하나의 계보만 조회', [p['id'] for p in roster('published', (effective - datetime.timedelta(days=1)).isoformat())['plans']] == [original_plan['id']] and [p['id'] for p in roster('published', effective.isoformat())['plans']] == [new_plan['id']] and [p['id'] for p in roster('published', next_boundary.isoformat())['plans']] == [third['id']])
    fork = successor(original_plan, 'tr3_illegal_fork', effective + datetime.timedelta(days=1))
    save(fork, 'tr3-save-illegal-fork')
    H.check('TR3 종료된 선조에서 다른 후속표 분기 차단', blocked_intent(transition(original_plan['id'], fork['id'], effective + datetime.timedelta(days=1))))
    H.check('TR3 연속 전환 뒤 최초 원번호 복구 유지', roster('commit', commit, 'tr3-transition-parallel') == receipt)
    H.check('TR3 모든 전환 이후 기존 계정·권한·담당 자료 불변', protected == I.preserve(protected_tables))

    # 나중 계정 연결의 bridge만 검증한다. 기존 합성 링크를 이용하며 새 계정/권한은 만들지 않는다.
    # successor를 먼저 INSERT하여 물리적 조회 순서가 부분기간→전체기간이어도 담임은 한 건이어야 한다.
    homeroom_teacher = original_plan['teachers'][0]['id']
    homeroom_class = original_plan['classes'][0]['id']
    official_class = q('SELECT official_id FROM teacher_roster.class_maps WHERE school_id=%s AND plan_id=%s AND local_id=%s', (school, original_plan['id'], homeroom_class))[0][0]
    homeroom_member = q('SELECT member_id FROM teacher_roster.links WHERE school_id=%s AND teacher_id=%s ORDER BY from_date LIMIT 1', (school, homeroom_teacher))[0][0]
    with H.connect(db=I.DB) as connection:
        with connection.cursor() as cursor:
            cursor.execute('BEGIN')
            try:
                cursor.execute("SELECT set_config('request.jwt.claim.sub',%s,true)", (H.ADMIN,))
                fixture_plans = [('tr3_hr_successor_a', effective), ('tr3_hr_successor_b', next_boundary),
                                 ('tr3_hr_root', datetime.date.fromisoformat(original_plan['from']))]
                for plan_id, starts in fixture_plans:
                    fixture = copy.deepcopy(original_plan)
                    fixture.update(id=plan_id, **{'from': starts.isoformat()})
                    fixture['homerooms'] = [dict(classId=homeroom_class, teacherId=homeroom_teacher)]
                    cursor.execute("INSERT INTO teacher_roster.plans(school_id,id,term_id,version,state,body,created_by) VALUES(%s,%s,%s,2,'published',%s::jsonb,%s)", (school, plan_id, original_plan['termId'], json.dumps(fixture), mid))
                    cursor.execute('INSERT INTO teacher_roster.class_maps SELECT school_id,%s,local_id,official_id FROM teacher_roster.class_maps WHERE school_id=%s AND plan_id=%s', (plan_id, school, original_plan['id']))
                    cursor.execute('INSERT INTO teacher_roster.course_maps SELECT school_id,%s,course_id,teacher_id,class_id FROM teacher_roster.course_maps WHERE school_id=%s AND plan_id=%s', (plan_id, school, original_plan['id']))
                for previous, following, starts in [('tr3_hr_root', 'tr3_hr_successor_a', effective), ('tr3_hr_successor_a', 'tr3_hr_successor_b', next_boundary)]:
                    cursor.execute('INSERT INTO teacher_roster_transition.transitions(school_id,previous_plan_id,plan_id,effective_from,previous_version,plan_version,created_by) VALUES(%s,%s,%s,%s,2,2,%s)', (school, previous, following, starts, mid))
                cursor.execute("SELECT count(*) FROM workhub.staff_assignments WHERE school_id=%s AND kind='homeroom' AND class_id=%s", (school, official_class))
                H.check('TR3 담임 후연결 합성 fixture는 담임 배정이 없는 상태', cursor.fetchone()[0] == 0)
                cursor.execute('SELECT teacher_roster.bridge(teacher_roster.actor(%s,false),%s)', (mid, homeroom_teacher))
                cursor.execute("SELECT membership_id,valid_from,valid_to FROM workhub.staff_assignments WHERE school_id=%s AND kind='homeroom' AND class_id=%s ORDER BY id", (school, official_class))
                H.check('TR3 여러 후속표 이후 연결해도 원본 전체기간 담임 배정 한 건', cursor.fetchall() == [(homeroom_member, datetime.date.fromisoformat(original_plan['from']), datetime.date.fromisoformat(original_plan['until']))])
                cursor.execute('SELECT to_jsonb(a) FROM workhub.staff_assignments a WHERE school_id=%s ORDER BY id', (school,))
                assigned = cursor.fetchall()
                cursor.execute('SELECT teacher_roster.bridge(teacher_roster.actor(%s,false),%s)', (mid, homeroom_teacher))
                cursor.execute('SELECT to_jsonb(a) FROM workhub.staff_assignments a WHERE school_id=%s ORDER BY id', (school,))
                H.check('TR3 같은 담임 bridge 반복 시 교과·담임 중복 또는 기간 변경 없음', cursor.fetchall() == assigned)
            finally:
                cursor.execute('ROLLBACK')
    H.check('TR3 담임 후연결 시험 롤백 후 기존 계정·담당·계획 보존', protected == I.preserve(protected_tables) and q("SELECT count(*) FROM teacher_roster.plans WHERE id LIKE 'tr3_hr_%%'")[0][0] == 0)

    target = Path(os.environ.get('TR3_CAPTURE', str(H.WORK / 'tr3-app-captures.json')))
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(CAPTURES, ensure_ascii=False), encoding='utf-8')
    bridge_target = target.with_name('tr3-bridge-app-captures.json')
    bridge_target.write_text(json.dumps(BRIDGE_CAPTURES, ensure_ascii=False), encoding='utf-8')
    print('TR3_CAPTURE', target, flush=True)
    print('TR3_BRIDGE_CAPTURE', bridge_target, flush=True)
    print('TR3_TRANSITION_CASES_DONE', 'PASS', H.PASS - initial_pass, 'FAIL 0', flush=True)
