"""INT-20 합성 PG 17의 실제 P6/P10 계약으로 시수 별도 예산을 검증한다. 외부·유료 호출 없음."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import uuid


def key():
    return 'hours-v1-'+str(uuid.uuid4())


def tests(I):
    H, q = I.H, I.run
    school, mid = q("""SELECT m.school_id,m.id FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id
                       WHERE a.auth_user_id=%s ORDER BY m.id LIMIT 1""",(H.ADMIN,))[0]
    teacher, tid = q("""SELECT a.auth_user_id,m.id FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id
                        WHERE m.id='tr2-member-0'""")[0]
    value = dict(mode='school',intent='school_advice',prompt='전체 학급 시수 부족과 보강 검토',
                 threadId=None,expectedVersion=0,references=[],studentContext=None)
    digest = hashlib.sha256(json.dumps(value,sort_keys=True).encode()).hexdigest()
    cost = 280000

    def svc(name,*args):
        return I.rpc('workhub_ai_'+name,*args,role='service_role')

    def prepare(token, uid=H.ADMIN, caller=mid, quality='review', body=value, hash_value=digest):
        return svc('hours_prepare',uid,'assistant',caller,token,hash_value,quality,body,None)

    def budget():
        return svc('hours_budget',H.ADMIN,mid)

    def gateway(op,k,*args):
        return svc('gateway_'+op,H.ADMIN,'assistant',mid,k,*args)['data']

    def error(result):
        return result.get('error',{}).get('code')

    def before_start(token):
        a=prepare(token)['data']
        H.check('HA1 독립 Sonnet 정밀 요청 예약',a['state']=='claimed' and a['policy']['reservedMicroUsd']==cost and
                a['execution']==dict(quality='review',model='claude-sonnet-5-5',reviewOf=None))
        return a['leaseToken']

    def start(token,lease):
        return gateway('start',token,lease,120,digest)['started']

    expected=dict(schoolId=school,memberId=mid,month=q("SELECT to_char((workhub_private.p6_window(%s))[2],'YYYY-MM')",(school,))[0][0],
                  limitMicroUsd=5000000,usedMicroUsd=0,reservedMicroUsd=0)
    H.check('HA1 일반 비서·기존 미정산과 구분',budget()==expected)
    invalid=[
        prepare('no-prefix-test'),prepare('hours-v1-123456'),prepare(key(),quality='quick'),
        prepare(key(),body={**value,'threadId':'test'}),prepare(key(),body={**value,'studentContext':{}}),
        prepare(key(),body={**value,'references':[{}]}),prepare(key(),body={**value,'intent':'student_record_draft'}),
    ]
    H.check('HA1 전용 키 형식·정밀·새 대화·학교 업무 범위 고정',all(error(r)=='INVALID_INPUT' for r in invalid))
    H.check('HA1 일반 교사 예산 및 예약 차단',all(error(r) in ('FORBIDDEN','INACTIVE_MEMBERSHIP') for r in
        [svc('hours_budget',teacher,tid),prepare(key(),teacher,tid),prepare(key(),teacher,mid)]))
    H.check('HA1 권한 거부 후 비용 없음',budget()==expected)

    token = key()
    lease = before_start(token)
    H.check('HA1 같은 요청 재시도 예약 중복 없음',prepare(token)['data']['state']=='pending' and
            error(prepare(token,hash_value='f'*64))=='IDEMPOTENCY_CONFLICT' and budget()['reservedMicroUsd']==cost)
    H.check('HA1 같은 요청 시작 한 번',start(token,lease) and not start(token,lease))
    usage=dict(inputTokens=120,outputTokens=30)
    msg='msg_'+uuid.uuid4().hex
    response=dict(state='completed',usage=usage,providerMessageId=msg,segments=[dict(text='합성 보강 검토 결과',citations=[])],taskDraft=None)
    done=gateway('finish',token,lease,dict(state='completed',response=response,usage=usage,providerMessageId=msg))
    completion=done['response']['thread']
    H.check('HA1 완료 응답 복구·예약을 실비로 정산',done['state']=='completed' and gateway('recover',token,digest)==done and
            budget()=={**expected,'usedMicroUsd':540})
    listed=I.rpc('workhub_ai_policy_threads_list',mid,'school',None)['data']['items']
    history=I.rpc('workhub_ai_policy_thread_get',mid,completion['id'],None)['data']['exchanges']
    H.check('HA1 신규 정밀 대화 목록과 원문 재조회 및 reviewOf 없음',
        any(t['id']==completion['id'] for t in listed) and len(history)==1 and history[0]['requestKey']==token and
        history[0]['segments']==response['segments'] and
        history[0]['execution']==dict(quality='review',model='claude-sonnet-5-5',reviewOf=None))

    unknown=key()
    lease=before_start(unknown)
    H.check('HA1 미상 응답 시작',start(unknown,lease))
    gone=gateway('finish',unknown,lease,dict(state='provider_unknown'))
    H.check('HA1 공급자 결과 미상은 닫아도 예약 유지',gone['reason']=='provider_unknown' and
            gateway('release',unknown,None,'CANCELLED')['reason']=='provider_unknown' and budget()['reservedMicroUsd']==cost)
    # 16회 예약 + 실비 540 이후 2개의 새 요청이 학교 잔여 1회분을 두고 경쟁한다.
    queued=[key() for _ in range(15)]
    H.check('HA1 같은 학교의 16건 미정산 예약 누계',all(prepare(k)['data']['state']=='claimed' for k in queued)
            and budget()['reservedMicroUsd']==16*cost)
    tokens=[key(),key()]
    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes=list(pool.map(prepare,tokens))
    winners=[j for j,r in enumerate(outcomes) if r.get('data',{}).get('state')=='claimed']
    H.check('HA1 잔여 1회 동시 경합 하나만 허용',len(winners)==1 and
            sum(error(r)=='BUDGET_EXCEEDED' for r in outcomes)==1 and budget()['reservedMicroUsd']==17*cost)
    lost=tokens[1-winners[0]]
    H.check('HA1 예산 거절 두 원장 롤백·호출 권한 없음',
        q("""SELECT (SELECT count(*) FROM workhub.ai_gateway_requests WHERE request_key=%s),
                    (SELECT count(*) FROM workhub.assistant_requests WHERE request_key=%s)""",(lost,lost))==[(0,0)] and
        gateway('recover',lost,digest)['state']=='missing')
    standard='normal-'+str(uuid.uuid4())
    standard_claim=gateway('prepare',standard,digest,'review',value,None)
    H.check('HA1 한도 도달 뒤에도 기존 학교 정밀 질문 및 전체 정책 유지',standard_claim['state']=='claimed' and
            budget()['reservedMicroUsd']==17*cost and svc('school_status',H.ADMIN,mid)['budget']['limitMicroUsd']==100000000)
    gateway('release',standard,None,'CANCELLED')
    gateway('release',queued[0],None,'CANCELLED')
    H.check('HA1 시작 전 해제한 한도에서 거절됐던 원번호 재요청 허용',
            prepare(lost)['data']['state']=='claimed' and budget()['reservedMicroUsd']==17*cost)
    for k in queued[1:]+tokens:
        gateway('release',k,None,'CANCELLED')
    H.check('HA1 미상 비용만 예약 유지',budget()=={**expected,'usedMicroUsd':540,'reservedMicroUsd':cost})
    with H.connect(db=I.DB) as conn, conn.cursor() as cur:
        cur.execute('BEGIN')
        cur.execute("UPDATE workhub.module_activations SET state='stopped' WHERE school_id=%s AND module='timetable'",(school,))
        cur.execute('SET LOCAL ROLE service_role')
        cur.execute('SELECT public.workhub_ai_hours_budget(%s,%s)',(H.ADMIN,mid))
        H.check('HA1 시간표 중지 시 예산 조회 중지',error(cur.fetchone()[0])=='NOT_READY')
        cur.execute('ROLLBACK')
