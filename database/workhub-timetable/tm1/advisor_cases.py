"""합성 PG에서만 시수 전용 요청을 예약·정산한다. 외부 모델은 호출하지 않는다."""
import hashlib
import json
import uuid


def tests(I, school, mid, uid, other, admin):
    check = I.H.check
    other_uid = I.run("""SELECT a.auth_user_id::text FROM workhub.memberships m
                          JOIN workhub.accounts a ON a.id=m.account_id WHERE m.id=%s""", (other,))[0][0]

    def error(r):
        return r.get('error', {}).get('code')

    def budget(user, member):
        return I.rpc('workhub_ai_hours_budget', user, member, role='service_role')

    def key():
        return 'hours-v1-'+str(uuid.uuid4())

    before = budget(uid, mid)
    check('TM1 전담 시수 AI 학교 공유 한도 5달러', before.get('schoolId') == school
          and before['memberId'] == mid and before['limitMicroUsd'] == 5000000
          and budget(I.H.ADMIN, admin) == {**before, 'memberId': admin})
    check('TM1 미지정·타인 소속·학교 관리자 사칭 차단', all(error(r) in ('FORBIDDEN', 'INACTIVE_MEMBERSHIP') for r in (
        budget(other_uid, other), budget(other_uid, mid), budget(uid, other), budget(uid, admin))))
    check('TM1 시수 위임으로 일반 AI 관리·예산 조회 불가',
          error(I.rpc('workhub_ai_school_status', uid, mid, role='service_role')) == 'FORBIDDEN')
    check('TM1 전용 예약은 HA1 RPC만 경유', I.run("""
        SELECT count(*), bool_and(p.prosecdef AND NOT has_function_privilege('anon',p.oid,'EXECUTE')
                  AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
                  AND NOT has_function_privilege('service_role',p.oid,'EXECUTE'))
        FROM pg_proc p WHERE p.pronamespace='workhub_private'::regnamespace AND p.proname IN (
          'tm1_hours_actor','tm1_hours_claim','tm1_hours_prepare','tm1_gateway_actor')""") == [(4, True)])

    value = dict(mode='school', intent='school_advice', prompt='[시수 도우미] 부족 시수 분석',
                 threadId=None, expectedVersion=0, references=[], studentContext=None)
    digest = hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()
    with I.H.connect(db=I.DB) as conn, conn.cursor() as cur:
        cur.execute('BEGIN')
        cur.execute('SET LOCAL ROLE service_role')

        def svc(name, *args):
            cur.execute('SELECT public.workhub_ai_'+name+'('+','.join(['%s']*len(args))+')',
                        tuple(json.dumps(v, ensure_ascii=False) if isinstance(v, dict) else v for v in args))
            return cur.fetchone()[0]

        def prepare(token, name='hours_prepare', body=value, quality='review', user=uid, member=mid):
            return svc(name, user, 'assistant', member, token, digest, quality, body, None)

        def gateway(op, token, *args):
            return svc('gateway_'+op, uid, 'assistant', mid, token, *args)

        def current():
            return svc('hours_budget', uid, mid)

        check('TM1 일반 AI로 시수 키를 보내도 위임 불가', all(error(r) == 'FORBIDDEN' for r in (
            prepare('normal-'+str(uuid.uuid4()), 'gateway_prepare'), prepare(key(), 'gateway_prepare'),
            gateway('recover', 'normal-'+str(uuid.uuid4()), digest))))
        check('TM1 정밀 전용·본문 표지·새 대화·자료 미참조 검사', current() == before and all(
            error(r) in ('FORBIDDEN', 'INVALID_INPUT') for r in (
                prepare(key(), quality='quick'), prepare(key(), body={**value, 'prompt': '일반 질문'}),
                prepare(key(), body={**value, 'threadId': 'unrelated'}),
                prepare(key(), body={**value, 'references': [{}]}),
                prepare(key(), body={**value, 'studentContext': {}}))))
        token = key()
        check('TM1 전담 미도착 요청 복구', gateway('recover', token, digest)['data']['state'] == 'missing')
        claim = prepare(token)['data']
        lease = claim['leaseToken']
        reserve = claim['policy']['reservedMicroUsd']
        held = {**before, 'reservedMicroUsd': before['reservedMicroUsd']+reserve}
        check('TM1 Sonnet 시수 전용 예약과 같은 번호 중복 방지', claim['state'] == 'claimed'
              and claim['execution'] == dict(quality='review', model='claude-sonnet-5-5', reviewOf=None)
              and reserve == 280000 and claim['assistant']['sources'] == []
              and prepare(token)['data']['state'] == 'pending' and current() == held)
        check('TM1 다른 교사의 전담 예약 복구 금지',
              error(svc('gateway_recover', other_uid, 'assistant', other, token, digest)) == 'FORBIDDEN')
        check('TM1 전담 요청 1회만 시작', gateway('start', token, lease, 120, digest)['data']['started']
              and not gateway('start', token, lease, 120, digest)['data']['started'])
        usage = dict(inputTokens=120, outputTokens=30)
        msg = 'msg_'+uuid.uuid4().hex
        response = dict(state='completed', usage=usage, providerMessageId=msg,
                        segments=[dict(text='합성 보강안', citations=[])], taskDraft=None)
        result = dict(state='completed', response=response, usage=usage, providerMessageId=msg)

        for reason, sql, args in (
            ('위임 해제', 'UPDATE workhub.timetable_manager_grants SET active=false WHERE school_id=%s AND membership_id=%s', (school, mid)),
            ('시간표 중지', "UPDATE workhub.module_activations SET state='stopped' WHERE school_id=%s AND module='timetable'", (school,)),
        ):
            cur.execute('SAVEPOINT suspended')
            cur.execute('RESET ROLE')
            cur.execute(sql, args)
            cur.execute('SET LOCAL ROLE service_role')
            check('TM1 '+reason+' 후 예산 조회와 결과 조회 차단', error(current()) in ('FORBIDDEN', 'NOT_READY')
                  and error(gateway('recover', token, digest)) in ('FORBIDDEN', 'NOT_READY'))
            hidden = gateway('finish', token, lease, result)['data']
            cur.execute('RESET ROLE')
            cur.execute("SELECT actual_micro_usd FROM workhub.ai_gateway_requests WHERE request_key=%s", (token,))
            check('TM1 호출 중 '+reason+' 시 결과 숨김·정산 유지',
                  hidden == dict(state='failed', code='FORBIDDEN') and cur.fetchone() == (540,))
            cur.execute('ROLLBACK TO suspended')
            cur.execute('RELEASE SAVEPOINT suspended')
        cur.execute('SET LOCAL ROLE service_role')
        done = gateway('finish', token, lease, result)['data']
        paid = {**before, 'usedMicroUsd': before['usedMicroUsd']+540}
        check('TM1 전담 정산과 복구·학교 전체 한도 유지', done['state'] == 'completed'
              and gateway('recover', token, digest)['data'] == done and current() == paid
              and svc('hours_budget', I.H.ADMIN, admin) == {**paid, 'memberId': admin}
              and svc('school_status', I.H.ADMIN, admin)['budget']['limitMicroUsd'] == 100000000)
        retry = key()
        claim = prepare(retry)['data']
        check('TM1 호출 전 오류 시 예약 반환', claim['state'] == 'claimed'
              and gateway('release', retry, claim['leaseToken'], 'COUNT_FAILED')['data']['state'] == 'failed'
              and current() == paid)
        remaining = (paid['limitMicroUsd']-paid['usedMicroUsd']-paid['reservedMicroUsd'])//reserve
        check('TM1 학교 관리자 선행 예약', remaining > 0 and all(
            prepare(key(), user=I.H.ADMIN, member=admin)['data']['state'] == 'claimed' for _ in range(remaining)))
        lost = key()
        check('TM1 학교 합산 시수 한도 초과 시 전담 교사도 차단·예약 전체 취소',
              error(prepare(lost)) == 'BUDGET_EXCEEDED' and gateway('recover', lost, digest)['data']['state'] == 'missing')
        cur.execute('RESET ROLE')
        cur.execute('SELECT count(*) FROM workhub.assistant_requests WHERE request_key=%s', (lost,))
        check('TM1 차단 요청의 비서 원장도 비어 있음', cur.fetchone() == (0,))
        cur.execute('ROLLBACK')
    check('TM1 합성 검증 후 양쪽 예산 유지', budget(uid, mid) == before)
