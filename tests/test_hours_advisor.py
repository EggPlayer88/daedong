"""가짜 P10 원장과 공급자로 전용 분석 호출·응답·예산 가드를 검사한다."""
import sys
import time
import json
import base64
import copy
from collections import Counter
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'apps/main/api/workhub-ai'))
import _school_policy as p
import _hours_advisor as hours
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'apps/main/api/neis'))
from _class_hours import profile, read_curriculum, read_hours

SCHOOL,MEMBER,ACTOR='school-id','admin-id','actor-id'
AUTH='Bearer '+'synthetic-auth-'*4
KEY='hours-v1-00000000-0000-4000-8000-000000000001'
ENV={'WORKHUB_AI_ACTIVE_KEY_ID':'one','WORKHUB_AI_KEY_ENCRYPTION_KEYS':json.dumps({'one':base64.b64encode(bytes(range(32))).decode()})}
BUDGET={'schoolId':SCHOOL,'memberId':MEMBER,'month':'2026-12','usedMicroUsd':1000,'reservedMicroUsd':0,'limitMicroUsd':5000000}
REQ={'action':'hoursAsk','memberId':MEMBER,'requestKey':KEY,'question':'금요일 빼고 보강안이 필요해',
     'snapshot':{'today':'2026-12-16','cutoff':'2026-12-15','coverageEnd':'2027-01-06','custom':False,
      'rows':[['1-1','수학',105,117,119,117],['1-1','과학',95,104,102,104]],
      'preview':{'ready':True,'added':1,'remaining':1,'slots':[['1-1','2026-12-17',2,'과학','수학']],'weeklySamples':[]},'previous':[]}}
ANSWER={'answer':'수학은 2시간 부족합니다.','propose':True,'className':'1-1','grade':0,'subject':'수학',
        'fromDate':'','untilDate':'','limit':2,'excludeDates':[],'excludePeriods':[1],'excludeWeekdays':[5]}
def wrap(data):
    return {'contract':'ai-gateway.v1','schoolId':SCHOOL,'actorUserId':ACTOR,'feature':'assistant','requestKey':KEY,'data':data}

class Stub:
    def __init__(self, *, delegated=False):
        self.delegated=delegated
        self.calls=[]; self.deadline=time.monotonic()+45; self.final=None; self.generated=[]; self.counted=[]
        self.budget=copy.deepcopy(BUDGET); self.deny=False; self.expire=False; self.answer=ANSWER; self.lost=False
    def user(self,token):
        assert token
        return ACTOR
    def rpc(self,rpc,args):
        self.calls.append(rpc)
        assert args['p_actor_user_id']==ACTOR and args['p_member_id']==MEMBER
        if rpc=='workhub_ai_hours_budget':
            return {'error':{'code':'FORBIDDEN'}} if self.expire and self.counted else self.budget
        if rpc=='workhub_ai_hours_prepare':
            if self.deny=='inactive':
                return {**{k:v for k,v in wrap(None).items() if k!='data'},'schoolId':None,'error':{'code':'FORBIDDEN'}}
            if self.deny:
                return {**{k:v for k,v in wrap(None).items() if k!='data'},'error':{'code':'BUDGET_EXCEEDED'}}
            assert args['p_request_key']==KEY and args['p_quality']=='review' and args['p_review_of'] is None
            self.sha=args['p_payload_sha256']
            self.request=args['p_input']
            assert self.request['prompt'].startswith('[시수 도우미] ') and self.request['expectedVersion']==0
            assert self.request['references']==[] and self.request['threadId'] is None and self.request['studentContext'] is None
            assert 'slots' not in self.request['prompt']
            execution={'quality':'review','model':p.ROUTING['models']['review']['id'],'reviewOf':None}
            self.execution=execution
            model={'model':execution['model'],'maxInputTokens':80000,'maxOutputTokens':8000,'version':1,'reservedMicroUsd':280000}
            src={'key':'source-1','reference':{'kind':'knowledge','id':'doc','version':1},'title':'자동 검색','locator':'1절','classification':'school_public','body':'외부전달금지'}
            claim={'state':'claimed','requestKey':KEY,'leaseToken':'lease','input':self.request,'sources':[] if self.delegated else [src],'history':[],
                   'policy':{'approved':True,'configVersion':1,'model':model['model'],'maxTokens':8000,
                   'budget':{'reservationId':'reserve','policyVersion':1,'currency':'USD','reservedMicroUsd':280000,'dailyLimitMicroUsd':100000000,'monthlyLimitMicroUsd':100000000}}}
            return wrap({'state':'claimed','assistant':claim,'policy':model,'leaseToken':'token','execution':execution,
                         'credential':{'version':1,**p.encrypt_key(SCHOOL,1,'synthetic-test-only-not-a-real-key',ENV)}})
        if rpc=='workhub_ai_gateway_release':
            return wrap({'state':'failed'})
        if rpc=='workhub_ai_gateway_start':
            assert args['p_counted_input_tokens']==500 and args['p_provider_body_sha256']==p.digest(self.counted[0])
            return wrap({'started':True})
        if rpc=='workhub_ai_gateway_recover':
            assert self.sha==args['p_payload_sha256']
            return wrap(self.final)
        assert rpc=='workhub_ai_gateway_finish',rpc
        r=args['p_result']
        if r['state']=='completed':
            assert r['usage']=={'inputTokens':505,'outputTokens':90}
            row={'id':'exchange-1','requestKey':KEY,'intent':'school_advice','prompt':self.request['prompt'],'proposal':None,
                 'studentContext':None,'execution':self.execution,'segments':r['response']['segments'],'createdAt':'2026-12-16T00:00:00Z'}
            self.final={'state':'completed','requestKey':KEY,'thread':{'id':'thread-1','mode':'school','version':1,
                        'title':'시수 상담','nextCursor':None,'exchanges':[row]}}
        else: self.final=r
        if self.lost:raise p.CheckError('RESULT_UNKNOWN')
        return wrap(self.final)
    def generate(self,body,*_args):
        self.generated.append(body)
        return {'response':{'type':'message','role':'assistant','id':'msg1','model':body['model'],'stop_reason':'end_turn',
              'usage':{'input_tokens':505,'output_tokens':90},'content':[{'type':'text','text':json.dumps(self.answer)}]}}
    def run(self,data=REQ):
        return p.execute(data,AUTH,ENV,self,self.generate,lambda body,*_: self.counted.append(copy.deepcopy(body)) or 500)['data']
def blocked(client,data,code):
    try:client.run(data)
    except p.CheckError as e:assert e.code==code,(e.code,code)
    else:raise AssertionError('거부 누락')
    assert not client.generated

s=Stub()
v=s.run({'action':'hoursBudget','memberId':MEMBER})
assert v['limitMicroUsd']==5000000 and not s.generated
print('  ✓ 예산은 닫힌 응답 형식으로 조회하며 유료 호출이 없다')
weekly=copy.deepcopy(REQ)
preview=weekly['snapshot']['preview']
preview.update(weeklySamples=preview['slots'],slots=[],remaining=2,added=0)
assert hours.normalize(weekly)[1]['preview']['weeklySamples'][0][2]==2
for bad in ({'added':1},{'ready':False},{'weeklySamples':[['1-1','2026-12-16',2,'과학','수학']]}):
    blocked(Stub(),{**weekly,'snapshot':{**weekly['snapshot'],'preview':{**preview,**bad}}},'INVALID_INPUT')
print('  ✓ 운영 수업이 없는 날의 기본표 참고 예시는 내일부터만 허용하고 실제 배정과 섞지 않는다')
s.lost=True
assert s.run()['state']=='pending'
v=s.run({**REQ,'action':'hoursRecover'})
assert len(s.generated)==1 and s.generated==s.counted
b=s.generated[0]
assert b['model']==p.ROUTING['models']['review']['id'] and 'tools' not in b and '외부전달금지' not in json.dumps(b,ensure_ascii=False)
assert json.loads(b['messages'][0]['content'])['register']['deficit']==2
assert '제외 요일 · 5' in v['thread']['exchanges'][0]['segments'][1]['text']
print('  ✓ 정밀 모델 단독 실행, 근거 최소화, 답변 유실 후 중복 과금 없는 결과 조회')

# TM1은 일반 AI 설정이나 학교 자료를 읽지 않고 시수 전용 RPC만 거친다.
s=Stub(delegated=True)
assert s.run()['state']=='completed' and len(s.generated)==1
assert s.calls==['workhub_ai_hours_budget','workhub_ai_hours_prepare','workhub_ai_hours_budget',
                 'workhub_ai_gateway_start','workhub_ai_gateway_finish']
print('  ✓ 전담교사는 일반 AI 조회와 자동 검색 없이 시수 요청만으로 정산 가능')

# 원본과 학교 목표로 12월 16일 화면의 학급·교과 집계를 재현한다. 시험은 집계 과목에 한 번만 포함한다.
config=profile()
archive=read_hours(config)
targets={(r['grade'],r['subject']):r['annual'] for r in read_curriculum(config)['rows']}
projected=Counter((r[2],r[5]) for r in archive if r[5])
completed=Counter((r[2],r[5]) for r in archive if r[5] and r[0]<=REQ['snapshot']['cutoff'])
rows=[[g,s,completed[g,s],n,targets.get((int(g.split('-')[0]),s)),n] for (g,s),n in sorted(projected.items())]
expected=[['1-1','진로탐색',1],['1-2','한문',1],['1-3','진로탐색',1],['2-1','역사',1],
          ['2-2','국어',1],['2-3','국어',1],['2-3','체육',1]]
def sent_register(rows,deficit,remaining):
    request=copy.deepcopy(REQ)
    request['question']='전체 부족 시수를 알려 줘'
    request['snapshot'].update(rows=rows,preview={'ready':False,'added':0,'remaining':remaining,'slots':[],'weeklySamples':[]})
    client=Stub()
    client.answer={**ANSWER,'propose':False}
    assert client.run(request)['state']=='completed'
    assert client.sha==p.digest([hours.normalize(request)[0]['input'],
                                 {**request['snapshot'],'deficit':deficit,'remainingAfterSelections':remaining}])
    assert client.generated==client.counted and len(client.generated)==1
    body=client.generated[0]
    assert '자기주도학습은 제외' in body['system']
    return json.loads(body['messages'][0]['content'])['register']
register=sent_register(rows,7,7)
assert register['rows']==rows and register['shortages']==expected
assert register['shortCount']==register['deficit']==register['remainingAfterSelections']==7
large=[['1-'+str(i),'국어',14,15,17,16] for i in range(1,12)]
register=sent_register(large,22,11)
assert 'shortages' not in register and register['rows']==large
assert register['shortCount']==register['remainingAfterSelections']==11 and register['deficit']==22
print('  ✓ 시험 반영 후 7개 학급·교과가 각 1시간 부족하며 큰 목록은 일부만 추려 보내지 않는다')

s=Stub();s.deny=True;blocked(s,REQ,'BUDGET_EXCEEDED')
assert 'workhub_ai_gateway_start' not in s.calls
s=Stub();s.deny='inactive';blocked(s,REQ,'FORBIDDEN')
assert hours.MAX_MICRO_USD==BUDGET['limitMicroUsd']
s=Stub();s.expire=True;blocked(s,REQ,'FORBIDDEN')
assert s.calls[-1]=='workhub_ai_gateway_release'
print('  ✓ 예약 차단과 계수 중 권한 철회 시 생성 금지')
for bad in ({'requestKey':'normal-request'},{'input':{}},{'snapshot':{**REQ['snapshot'],'teacherName':'임의'}},
            {'snapshot':{**REQ['snapshot'],'shortages':[]}},
            {'snapshot':{**REQ['snapshot'],'rows':REQ['snapshot']['rows']*2}},{'snapshot':{**REQ['snapshot'],'cutoff':'2026-12-16'}}):
    blocked(Stub(),{**REQ,**bad},'INVALID_INPUT')
regular,_=hours.normalize(REQ)
blocked(Stub(),regular,'INVALID_INPUT')
print('  ✓ 일반 요청 우회와 명단·교사명·중복 시수·잘못된 기준일 거부')
for bad in ({'grade':2},{'className':'3-2'},{'excludeWeekdays':[0]},{'excludePeriods':[21]},
            {'subject':'독일어'},{'fromDate':'2026-01-01'},{'limit':-1}):
    s=Stub();s.answer={**ANSWER,**bad}
    seg=s.run()['thread']['exchanges'][0]['segments']
    assert len(seg)==2 and '변경안을 만들지' in seg[-1]['text']
s=Stub();s.answer={**ANSWER,'apply':True}
assert s.run()['code']=='OUTPUT_INVALID'
print('  ✓ 잘못된 제약은 전체 학급으로 확대하지 않고 AI가 만든 실행 지시는 거부')

# 자유 답변이나 모델이 정한 권한은 사용하지 않는다. 모델에는 교사 명부와 운영 수업을 보내지 않는다.
def proposed(positions, **extra):
    client=Stub(delegated=True)
    client.answer={**ANSWER,'propose':False,'className':'','subject':'','limit':0,
                   'excludeWeekdays':[],'excludePeriods':[],'lessonDraft':positions,**extra}
    result=client.run({**REQ,'question':'1-1 내일 2교시와 3교시 교환 검토'})
    assert len(client.generated)==1 and client.generated==client.counted
    schema=client.generated[0]['output_config']['format']['schema']
    assert 'lessonDraft' in schema['required']
    return result['thread']['exchanges'][0]['segments'][1]['text']


a=dict(kind='swap',className='1-1',date='2026-12-17',period=2,subject='')
b={**a,'period':3}
assert proposed([a,b])=='시간표 초안\n교환 · 1-1 · 2026-12-17 · 2교시\n교환 · 1-1 · 2026-12-17 · 3교시'
assert '후보 · 1-1' in proposed([{**a,'kind':'find'}])
for kind,label in [('change','변경'),('makeup','보강')]:
    assert label+' · 1-1 · 2026-12-17 · 2교시 · 수학' in proposed([{**a,'kind':kind,'subject':'수학'}])
for patch in ({'kind':'apply'},{'kind':'find'},{'teacher':'unknown'},{'period':0},{'period':True},
              {'period':2},{'subject':'수학'},{'date':'2026-12-14'},{'date':'2027-02-30'},{'className':'2-2'}):
    assert '교시 조건을 확인하지' in proposed([a,{**b,**patch}])
assert '교시 조건을 확인하지' in proposed([a,b],propose=True)
assert '교시 조건을 확인하지' in proposed([a,b],excludeWeekdays=[5])
print('  ✓ Sonnet 편집·교환·보강 위치만 해석하며 초안 혼합·중복·교사 지정·실행 지시는 차단')
