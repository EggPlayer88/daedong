"""TD1 설치와 날짜별 수업 일괄 승인. TR3에서 만든 합성 학교·계정만 사용한다."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import date, timedelta
from pathlib import Path
import uuid

HERE = Path(__file__).resolve().parents[1]
API = 'workhub_timetable_dated_'
PROTECTED = [
    'auth.users', 'public.users', 'workhub.accounts', 'workhub.memberships', 'workhub.membership_roles',
    'workhub.timetable_manager_grants', 'workhub.assistant_policies', 'workhub.ai_school_policies',
    'workhub.ai_gateway_requests', 'teacher_roster.teachers', 'teacher_roster.links',
    'teacher_roster.plans', 'workhub.courses', 'workhub.course_assignments', 'workhub.year_classes',
    'workhub.timetable_exchange_requests', 'workhub.timetable_school_day_changes',
]
PUBLISHED = [
    'workhub.timetable_lessons', 'workhub.timetable_lesson_versions', 'workhub.timetable_publications',
    'timetable_roster_bridge.sources', 'workhub.timetable_basis_revisions', 'workhub.timetable_drafts',
]


def key():
    return uuid.uuid4().hex + uuid.uuid4().hex


def sample(q, school):
    """전환된 기본표에서 운영 수업이 없는 같은 달 평일 2개를 골라 1·2교시를 교차한다."""
    plan, version, revision = q("""
        SELECT p.body,p.version,s.revision FROM teacher_roster.plans p
        JOIN teacher_roster.schools s ON s.school_id=p.school_id
        WHERE p.school_id=%s AND p.id='tr3_successor_two' AND p.state='published'""", (school,))[0]
    members = dict(q('SELECT teacher_id,member_id FROM teacher_roster.links WHERE school_id=%s', (school,)))
    start = date.fromisoformat(plan['from'])
    end = date.fromisoformat(plan['until'])
    used = {d for (d,) in q('SELECT DISTINCT occurrence_date FROM workhub.timetable_lessons WHERE school_id=%s', (school,))}
    for a, b in q('SELECT from_date,until_date FROM workhub.timetable_publications WHERE school_id=%s', (school,)):
        used.update(a + timedelta(days=i) for i in range((b-a).days))
    by_month = {}
    for i in range((end-start).days):
        day = start + timedelta(days=i)
        if day.weekday() < 5 and day not in used:
            days = by_month.setdefault(day.replace(day=1), [])
            days.append(day)
            if len(days) == 2:
                break
    else:
        raise AssertionError('합성 학기에서 평일 두 날짜를 찾지 못했습니다.')
    slots = {s['id']: s for s in plan['slots']}
    courses = {c['id']: c for c in plan['courses']}
    minutes = {(s['day'], s['period']): s['start'] for s in slots.values()}
    payload = dict(rosterRevision=revision, days=[])
    expected = set()
    for day in days:
        lessons = []
        for row in plan['lessons']:
            slot = slots[row['slotId']]
            if slot['day'] != day.isoweekday():
                continue
            period = {1: 2, 2: 1}.get(slot['period'], slot['period'])
            c = courses[row['courseId']]
            lessons.append([c['classId'], period, c['id'], c['teacherId']])
            expected.add((day, minutes[slot['day'], period], c['id'], members[c['teacherId']]))
        payload['days'].append(dict(date=day.isoformat(), planId=plan['id'], planVersion=version, lessons=lessons))
    return payload, expected


def manager_recovery(I, school, admin, teacher, uid, k, receipt):
    """다른 관리자는 이미 완료된 결과만 확인할 수 있다. 합성 위임도 남기지 않는다."""
    with I.H.connect(user='supabase_admin', db=I.DB) as conn, conn.cursor() as cur:
        cur.execute('BEGIN')
        try:
            cur.execute('SET LOCAL ROLE postgres')
            cur.execute("""SELECT workhub_private.tm1_set(%s,%s,%s,%s,0,true,'합성 권한 확인')""",
                        (school, teacher, uid, admin))
            cur.execute('SET LOCAL ROLE authenticated')
            cur.execute("SELECT set_config('request.jwt.claim.sub',%s,true)", (uid,))
            for recover in (True, False):
                cur.execute("SELECT public.workhub_timetable_dated_commit(%s,%s,%s)", (teacher, k, recover))
                result, = cur.fetchone()
                if recover:
                    I.H.check('TD1 같은 학교 시간표 관리자에게 완료 영수증 조회 허용',
                              result.get('data') == receipt and result.get('memberId') == teacher)
                else:
                    I.H.check('TD1 다른 관리자도 타인 명의로 대신 확정 불가',
                              result.get('error', {}).get('code') == 'FORBIDDEN')
        finally:
            cur.execute('ROLLBACK')


def expired_assignment(I, admin, k, payload, stage):
    """확인 후 둘째 날에 소속이 만료된 경우도 원장과 첫날 수업이 남지 않아야 한다."""
    last = payload['days'][-1]['date']
    full_day = payload['days'][-1]
    absent = full_day['lessons'][0][3]
    teacher, = I.run('SELECT member_id FROM teacher_roster.links WHERE teacher_id=%s', (absent,))[0]
    allowed = [row for row in full_day['lessons'] if row[3] != absent]
    partial = key()
    stage(partial, dict(payload, days=[dict(full_day, lessons=allowed)]))
    with I.H.connect(db=I.DB) as conn, conn.cursor() as cur:
        cur.execute('BEGIN')
        try:
            cur.execute('UPDATE workhub.memberships SET valid_to=%s WHERE id=%s', (last, teacher))
            cur.execute('SET LOCAL ROLE authenticated')
            cur.execute("SELECT set_config('request.jwt.claim.sub',%s,true)", (I.H.ADMIN,))
            cur.execute("SELECT public.workhub_timetable_dated_commit(%s,%s,false)", (admin, k))
            result, = cur.fetchone()
            cur.execute('RESET ROLE')
            cur.execute("""SELECT receipt IS NULL AND NOT EXISTS (
                SELECT FROM workhub.timetable_publications WHERE request_key=%s)
                FROM timetable_dated.requests WHERE request_key=%s""", (k, k))
            I.H.check('TD1 소속 만료일에는 반영 불가·전체 승인 취소',
                      result.get('error', {}).get('code') == 'CONFLICT' and cur.fetchone() == (True,))
            cur.execute('SET LOCAL ROLE authenticated')
            cur.execute("SELECT public.workhub_timetable_dated_commit(%s,%s,false)", (admin, partial))
            result, = cur.fetchone()
            I.H.check('TD1 승인 대상 밖 미연결 교사는 실제 담당 수업만의 반영에 영향 없음',
                      result.get('data', {}).get('lessons') == len(allowed))
        finally:
            cur.execute('ROLLBACK')


def tests(I, integrated):
    q, H, check = I.run, I.H, I.H.check
    before = H.PASS
    school, admin = q("""SELECT m.school_id,m.id FROM workhub.memberships m
        JOIN workhub.accounts a ON a.id=m.account_id WHERE a.auth_user_id=%s ORDER BY m.id LIMIT 1""", (H.ADMIN,))[0]
    teacher = 'tr2-member-0'
    teacher_uid, = q("""SELECT a.auth_user_id FROM workhub.memberships m
        JOIN workhub.accounts a ON a.id=m.account_id WHERE m.id=%s AND m.school_id=%s""", (teacher, school))[0]
    payload, expected = sample(q, school)
    protected = I.preserve(PROTECTED)
    existing = I.preserve(PUBLISHED)
    install = next(HERE.glob('TD1-01_*.sql')).read_text('utf-8')
    postcheck = next(HERE.glob('TD1-02_*.sql')).read_text('utf-8')
    check('TD1 설치', q(install) == [('TD1-01', 'ok')])
    check('TD1 설치 전후 원본·권한·AI·발행 이력 불변', I.preserve(PROTECTED) == protected and I.preserve(PUBLISHED) == existing)

    def verify():
        rows = q(postcheck)
        if len(rows) != 6 or any(r[2] != 'ok' for r in rows):
            raise AssertionError(rows)
        check('TD1-02 여섯 항목 통과', True)

    def stage(k, body=payload, mid=admin):
        return I.rpc(API+'stage', mid, school, k, body, role='service_role')

    def commit(k, recover=False, uid=H.ADMIN, mid=admin):
        return I.rpc(API+'commit', mid, k, recover, uid=uid)

    def rejected(operation, *codes):
        try:
            result = operation()
        except H.psycopg2.Error as error:
            if error.pgcode in codes or error.diag.message_primary in codes:
                return True
            raise
        if isinstance(result, dict) and result.get('error', {}).get('code') in codes:
            return True
        raise AssertionError(result)

    verify()
    integrated()
    check('TD1 서비스 준비 확인', I.rpc(API+'ready', role='service_role') == dict(ready=True))
    check('TD1 브라우저는 발행 불가, 서버는 최종 확정 불가',
          all(rejected(lambda: I.rpc(API+'stage', admin, school, key(), payload, role=role), '42501')
              for role in ('anon', 'authenticated'))
          and all(rejected(lambda: I.rpc(API+'commit', admin, key(), False, role=role), '42501')
                  for role in ('anon', 'service_role')))
    invalid = []
    for change in ('date', 'month', 'duplicate', 'teacher', 'empty'):
        body = deepcopy(payload)
        first, second = body['days']
        lesson = first['lessons'][0]
        if change == 'date':
            second['date'] = first['date']
        elif change == 'month':
            second['date'] = (date.fromisoformat(first['date']) + timedelta(days=32)).isoformat()
        elif change == 'duplicate':
            first['lessons'].append(lesson)
        elif change == 'teacher':
            first['lessons'].append(['another_class', *lesson[1:]])
        else:
            first['lessons'] = []
        invalid.append(body)
    check('TD1 중복 날짜·다른 달·학급/교사 중복·빈 날 거절',
          all(rejected(lambda: stage(key(), body), 'INVALID_INPUT') for body in invalid))
    k = key()
    check('TD1 미발행 요청은 실행·복구 모두 불가',
          rejected(lambda: commit(k), 'NOT_FOUND') and rejected(lambda: commit(k, True), 'NOT_FOUND'))
    check('TD1 발행 재시도는 멱등, 발행 후 복구 조회만으로 실행되지 않음',
          stage(k) == stage(k) == dict(key=k, ready=True) and rejected(lambda: commit(k, True), 'NOT_FOUND'))
    stale = dict(payload, rosterRevision=payload['rosterRevision']+1)
    check('TD1 발행자·본문 변경 거부', rejected(lambda: stage(k, stale), 'IDEMPOTENCY_CONFLICT')
          and rejected(lambda: stage(k, mid=teacher), 'IDEMPOTENCY_CONFLICT'))
    check('TD1 일반 교사와 관리자 사칭 거부',
          all(rejected(lambda: commit(k, uid=teacher_uid, mid=mid), 'FORBIDDEN') for mid in (admin, teacher)))
    q("UPDATE timetable_dated.requests SET expires_at=clock_timestamp()-interval '1 second' WHERE request_key=%s", (k,))
    check('TD1 만료된 확인 거부', rejected(lambda: commit(k), 'CONFLICT'))
    for fault in ('명부 판', '계획 판', '담당 불일치', '교시 없음', '종료된 기본표', '이미 발행한 날'):
        body = deepcopy(payload)
        last = body['days'][-1]
        if fault == '명부 판':
            body = stale
        elif fault == '계획 판':
            last['planVersion'] += 1
        elif fault == '담당 불일치':
            last['lessons'][0][3] = 'not_assigned'
        elif fault == '교시 없음':
            last['lessons'][0][1] = 20
        elif fault == '종료된 기본표':
            last['planId'] = 'tr2_full_plan'
        else:
            published, = q("""SELECT min(occurrence_date) FROM workhub.timetable_lessons
                WHERE publication_id=(SELECT id FROM workhub.timetable_publications WHERE request_key='tr2-publish-one')""")[0]
            body['days'] = [dict(last, planId='tr2_full_plan', date=published.isoformat())]
        bad_key = key()
        stage(bad_key, body)
        check('TD1 '+fault+' 차단', rejected(lambda: commit(bad_key), 'CONFLICT')
              and rejected(lambda: commit(bad_key, True), 'NOT_FOUND'))
    check('TD1 둘째 날 오류도 첫날 수업·발행·편성까지 전체 롤백', I.preserve(PUBLISHED) == existing)

    old_lessons = q('SELECT to_jsonb(l) FROM workhub.timetable_lessons l ORDER BY l.id')
    stage(k)
    expired_assignment(I, admin, k, payload, stage)
    # 동시 확정이 들어와도 같은 승인 번호는 한 번만 기록한다.
    stage(k)
    with ThreadPoolExecutor(max_workers=2) as pool:
        a, b = list(pool.map(commit, (k, k)))
    if 'data' not in a:
        raise AssertionError(a)
    receipt = a['data']
    check('TD1 같은 요청 동시 확정과 응답 유실 복구', a == b == commit(k, True) == commit(k)
          and a['contract'] == 'timetable-dated.v1' and a['memberId'] == admin and a['schoolId'] == school
          and receipt['key'] == k and receipt['days'] == 2 and receipt['lessons'] == len(expected)
          and bool(receipt['recordedAt']))
    rows = q("""SELECT l.occurrence_date,
        (extract(hour FROM l.starts_at AT TIME ZONE 'Asia/Seoul')*60+
         extract(minute FROM l.starts_at AT TIME ZONE 'Asia/Seoul'))::integer,
         l.course_id,l.teacher_ids[1] FROM workhub.timetable_lessons l
         JOIN workhub.timetable_publications p ON p.id=l.publication_id AND p.school_id=l.school_id
         WHERE p.request_key=%s AND l.school_id=%s AND l.state='scheduled' AND cardinality(l.teacher_ids)=1""", (k, school))
    check('TD1 주간표와 다른 1·2교시 포함 이틀의 일시·담당·수업 정확', len(rows) == len(expected) and set(rows) == expected)
    check('TD1 과거·기존·취소·교환·고정 수업 원문 그대로 보존', old_lessons == q("""
        SELECT to_jsonb(l) FROM workhub.timetable_lessons l WHERE NOT EXISTS (
          SELECT FROM workhub.timetable_publications p WHERE p.id=l.publication_id AND p.request_key=%s)
        ORDER BY l.id""", (k,)))
    manager_recovery(I, school, admin, teacher, teacher_uid, k, receipt)
    duplicate = key()
    stage(duplicate)
    saved = I.preserve(PUBLISHED)
    check('TD1 다른 요청 번호로 이미 반영한 두 날짜 덮어쓰기 차단',
          rejected(lambda: commit(duplicate), 'CONFLICT') and saved == I.preserve(PUBLISHED))
    check('TD1 계정·권한·담당·기본표·AI 예산 불변', I.preserve(PROTECTED) == protected)
    verify()
    print('TD1 PASS', H.PASS-before, 'FAIL 0', flush=True)
