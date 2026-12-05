"""관련 구간 선정·현재 권한·판·인용 스냅샷을 실제 합성 SQL로 확인한다. 외부 AI 호출 없음."""
from pathlib import Path
import base64,hashlib,json,re,sys,uuid

SIGNATURE='workhub_private.p6_sources(workhub_private.actor_context,workhub.assistant_requests)'


def configure(integration):
 global I,H,q,ROOT,HERE
 I=integration;H=I.H;q=I.run;ROOT=I.ROOT;HERE=Path(__file__).resolve().parents[1]


def checked(raw):
 if not isinstance(raw,dict) or 'error' in raw:raise AssertionError(raw)
 return raw.get('data',raw)


def key():return 'kr1-'+uuid.uuid4().hex


def svc(name,*args):return I.rpc(name,*args,role='service_role')


def human(name,*args):return I.rpc(name,ADMIN,*args)


def create_source(body,title='출장 규정',published=True):
 result=checked(human('workhub_knowledge_mutate',dict(kind='create',input=dict(title=title,kind='regulation',body=body,locator='교무 규정',effectiveFrom='2026-03-01',effectiveThrough='')),key()))
 source=result['id'];version=1
 if published:
  checked(human('workhub_knowledge_mutate',dict(kind='publish',id=source,expectedVersion=1,reason='KR1 합성 게시'),key()));version=2
 return dict(kind='knowledge',id=source,version=version)


def prepare(prompt='출장 여비 지급 기준',references=None,intent='school_advice',mode='school'):
 value=dict(mode=mode,intent=intent,prompt=prompt,threadId=None,expectedVersion=0,references=references or [],studentContext=None)
 token=key();raw=svc('workhub_ai_gateway_prepare',H.ADMIN,'assistant',ADMIN,token,hashlib.sha256(json.dumps(value,sort_keys=True).encode()).hexdigest(),'quick',value,None)
 return token,raw


def sources(raw):return checked(raw)['assistant']['sources']


def before():
 global ADMIN,SCHOOL,SOURCE,LONG_BODY,OLD_DEFINITION
 SCHOOL,ADMIN=q('SELECT m.school_id,m.id FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id WHERE a.auth_user_id=%s ORDER BY m.id LIMIT 1',(H.ADMIN,))[0]
 for module in ('knowledge','assistant'):
  q("INSERT INTO workhub.module_activations(school_id,module,state,approved_by_membership_id,approval_ref) VALUES(%s,%s,'active',%s,'KR1 합성 시험') ON CONFLICT(school_id,module) DO NOTHING",(SCHOOL,module,ADMIN))
 checked(svc('workhub_ai_school_policy_register',H.ADMIN,ADMIN,'KR1 격리 합성 정책'))
 envelope=dict(keyId='kr1-synthetic',iv=base64.b64encode(b'i'*12).decode(),ciphertext=base64.b64encode(b'c'*80).decode(),tag=base64.b64encode(b't'*16).decode())
 checked(svc('workhub_ai_school_key_save',H.ADMIN,ADMIN,key(),0,envelope,'fake'))
 q('UPDATE workhub.ai_school_controls SET enabled=true WHERE school_id=%s',(SCHOOL,))
 LONG_BODY='일반 학교 안내입니다.\n'*2000+'\n제42조 출장 여비 지급 기준\n출장 여비는 증빙을 확인한 뒤 지급합니다. KR1-TAIL-EVIDENCE\n'+'별도 안내\n'*300
 SOURCE=create_source(LONG_BODY)
 _,raw=prepare(references=[SOURCE]);sent=next(s for s in sources(raw) if s['reference']['id']==SOURCE['id'])
 H.check('KR1 수정 전 뒤쪽 근거 누락 실제 재현','KR1-TAIL-EVIDENCE' not in sent['body'] and len(sent['body'])==16000)
 OLD_DEFINITION=q('SELECT pg_get_functiondef(%s::regprocedure)',(SIGNATURE,))[0][0]


def guard_tests(install):
 for label,mutation in [
  ('원문',None),('소유자','ALTER FUNCTION '+SIGNATURE+' OWNER TO supabase_admin'),
  ('실행 안정성','ALTER FUNCTION '+SIGNATURE+' IMMUTABLE'),
  ('검색 경로','ALTER FUNCTION '+SIGNATURE+' SET search_path=public'),
  ('API 권한','GRANT EXECUTE ON FUNCTION '+SIGNATURE+' TO authenticated')]:
  with H.connect(user='supabase_admin',db=I.DB) as connection:
   with connection.cursor() as cur:
    cur.execute('BEGIN')
    if mutation:cur.execute(mutation)
    else:
     cur.execute('SELECT pg_get_functiondef(%s::regprocedure)',(SIGNATURE,));cur.execute(cur.fetchone()[0].replace('BEGIN','BEGIN\n -- KR1 훼손 주입',1))
    cur.execute('SET LOCAL ROLE postgres');cur.execute('SAVEPOINT guard')
    try:cur.execute(install);raise AssertionError('훼손 선행 함수 설치 허용')
    except H.psycopg2.Error as error:H.check('KR1 '+label+' 설치 가드','KR1: 선행' in str(error))
    cur.execute('ROLLBACK TO guard');cur.execute("SELECT to_regclass('workhub_private.kr1_installs'),to_regprocedure('workhub_private.kr1_knowledge_excerpt(text,text,text,text)')")
    H.check('KR1 '+label+' 거절 후 새 객체 없음',cur.fetchone()==(None,None));cur.execute('ROLLBACK')
 # SQL Editor가 보존한 CRLF는 정규화하되 다른 본문 변경은 위 가드가 거부한다.
 transactional=re.sub(r'^BEGIN;\n','',install,count=1,flags=re.M)
 transactional=re.sub(r'^COMMIT;\n','',transactional,count=1,flags=re.M)
 with H.connect(db=I.DB) as connection:
  with connection.cursor() as cur:
   cur.execute('BEGIN');cur.execute('SELECT pg_get_functiondef(%s::regprocedure)',(SIGNATURE,));original=cur.fetchone()[0]
   cur.execute(original.replace('\n','\r\n'));cur.execute(transactional)
   cur.execute("SELECT to_regprocedure('workhub_private.kr1_knowledge_excerpt(text,text,text,text)') IS NOT NULL")
   H.check('KR1 CRLF 선행 원문도 동일 가드로 설치',cur.fetchone()[0]);cur.execute('ROLLBACK')
 H.check('KR1 CRLF 시험 뒤 기존 원문 복구',q('SELECT pg_get_functiondef(%s::regprocedure)',(SIGNATURE,))[0][0]==original)
 windows_installer_tests(install)


def windows_installer_tests(install):
 # SQL Editor가 실행문 전체를 CRLF로 바꾸는 경우는 선행 함수의 줄바꿈과 별개다.
 compatible=(HERE/'KR1-01L_windows_호환설치.sql').read_text('utf-8')
 def transaction_body(sql):
  sql=re.sub(r'^BEGIN;\n','',sql,count=1,flags=re.M)
  return re.sub(r'^COMMIT;\n','',sql,count=1,flags=re.M)
 original_body=transaction_body(install)
 compatible_body=transaction_body(compatible)
 signatures=[SIGNATURE,'workhub_private.kr1_knowledge_excerpt(text,text,text,text)',
  'workhub_private.p6_clean(text)','workhub_private.p6_body(text,text)','workhub_private.p6_label(text,integer,text)']
 catalog="""SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid),p.proowner::regrole::text,
 p.proacl::text,p.proconfig,p.prosecdef,p.provolatile,
 ARRAY(SELECT has_function_privilege(r,p.oid,'EXECUTE') FROM unnest(ARRAY['anon','authenticated','service_role']) r)
 FROM pg_proc p WHERE p.oid=ANY(SELECT to_regprocedure(s) FROM unnest(%s::text[]) s)
 ORDER BY 1"""
 with H.connect(db=I.DB) as connection:
  with connection.cursor() as cur:
   cur.execute('BEGIN');cur.execute('SELECT pg_get_functiondef(%s::regprocedure)',(SIGNATURE,));original=cur.fetchone()[0]
   cur.execute('SAVEPOINT old_installer')
   try:
    cur.execute(original_body.replace('\n','\r\n'));raise AssertionError('원본 CRLF 설치 오류 미재현')
   except H.psycopg2.Error as error:
    H.check('KR1 원본 실행문 전체 CRLF 치환 위치 오류 재현','KR1: 지정 자료 교체 위치 불일치' in str(error))
   cur.execute('ROLLBACK TO old_installer')
   cur.execute("SELECT to_regclass('workhub_private.kr1_installs'),to_regprocedure('workhub_private.kr1_knowledge_excerpt(text,text,text,text)')")
   H.check('KR1 원본 CRLF 실패는 새 객체 전체 롤백',cur.fetchone()==(None,None))
   cur.execute('SELECT pg_get_functiondef(%s::regprocedure)',(SIGNATURE,))
   H.check('KR1 원본 CRLF 실패는 기존 함수 원문 보존',cur.fetchone()[0]==original)
   cur.execute(original_body);cur.execute(catalog,(signatures,));expected=cur.fetchall()
   H.check('KR1 LF 기준 설치 내부 API 실행 차단',len(expected)==5 and all(row[-1]==[False,False,False] for row in expected))
   cur.execute('ROLLBACK')
   for previous_label,previous_crlf in [('LF',False),('CRLF',True)]:
    for installer_label,installer_crlf in [('LF',False),('CRLF',True)]:
     label=previous_label+' 선행·'+installer_label+' 실행문'
     cur.execute('BEGIN')
     if previous_crlf:cur.execute(original.replace('\n','\r\n'))
     cur.execute(compatible_body.replace('\n','\r\n') if installer_crlf else compatible_body)
     cur.execute(catalog,(signatures,))
     H.check('KR1 Windows 호환 '+label+' 원문·권한 동일',cur.fetchall()==expected)
     cur.execute("SELECT batch FROM workhub_private.kr1_installs")
     H.check('KR1 Windows 호환 '+label+' 기존 설치 단계 유지',cur.fetchall()==[('KR1-01',)])
     cur.execute('ROLLBACK')
   # 호환 실행문도 원문 보호 가드를 완화하지 않는다.
   cur.execute('BEGIN');cur.execute(original.replace('BEGIN','BEGIN\n -- KR1 호환 가드 훼손 주입',1));cur.execute('SAVEPOINT compat_guard')
   try:
    cur.execute(compatible_body.replace('\n','\r\n'));raise AssertionError('호환 설치가 훼손 원문을 허용함')
   except H.psycopg2.Error as error:
    H.check('KR1 Windows 호환 원문 훼손 설치 거절','KR1: 선행 함수 원문/소유자/검색 경로 불일치' in str(error))
   cur.execute('ROLLBACK TO compat_guard')
   cur.execute("SELECT to_regclass('workhub_private.kr1_installs'),to_regprocedure('workhub_private.kr1_knowledge_excerpt(text,text,text,text)')")
   H.check('KR1 Windows 호환 가드 거절 후 새 객체 없음',cur.fetchone()==(None,None));cur.execute('ROLLBACK')
 H.check('KR1 Windows 호환 시험 뒤 기존 원문 복구',q('SELECT pg_get_functiondef(%s::regprocedure)',(SIGNATURE,))[0][0]==original)


def helper_tests():
 def excerpt(body,prompt='출장 여비 지급 기준',locator='교무 규정'):
  return q('SELECT workhub_private.kr1_knowledge_excerpt(%s,%s,%s,%s)',(body,prompt,'제목',locator))[0][0]
 original='짧은 원문\n줄바꿈 그대로'
 H.check('KR1 짧은 원문·위치 그대로',excerpt(original)==dict(body=original,locator='교무 규정'))
 H.check('KR1 빈 본문 제목 대체 유지',excerpt('')['body']=='제목')
 H.check('KR1 정확히 16,000자는 발췌하지 않음',excerpt('가'*16000)==dict(body='가'*16000,locator='교무 규정'))
 out=excerpt(LONG_BODY)
 H.check('KR1 긴 문서 뒤쪽 관련 문단 포함','KR1-TAIL-EVIDENCE' in out['body'] and len(out['body'])<=16000 and '질문 관련 구간' in out['locator'])
 H.check('KR1 발췌는 연속 원문 그대로',out['body'] in LONG_BODY)
 no_match=excerpt(LONG_BODY,'없는키워드')
 H.check('KR1 일치 없으면 기존 앞부분·위치 유지',no_match==dict(body=LONG_BODY[:16000],locator='교무 규정 (앞 16,000자)'))
 one_line='가'*75000+' 출장 여비 지급 KR1-LONG-LINE '+'나'*1000
 H.check('KR1 개행 없는 긴 문단 뒤쪽도 포함','KR1-LONG-LINE' in excerpt(one_line)['body'])
 unicode='😀\r\n가\x01나\n'*3000+'출장 여비 지급 KR1-UNICODE'
 actual=excerpt(unicode)
 clean=unicode.replace('\x01',' ')
 H.check('KR1 유니코드·CRLF·제어문자 위치 길이 보존','KR1-UNICODE' in actual['body'] and actual['body'] in clean and len(actual['body'])<=16000)
 H.check('KR1 긴 원본 위치에도 발췌 범위 표시',len(excerpt(LONG_BODY,locator='위'*500)['locator'])<=500 and '질문 관련 구간' in excerpt(LONG_BODY,locator='위'*500)['locator'])
 H.check('KR1 낱말 없는 질문은 앞부분 유지',excerpt(LONG_BODY,'! 가')==no_match)


def after():
 helper_tests()
 token,raw=prepare(references=[SOURCE]);sent=next(s for s in sources(raw) if s['reference']['id']==SOURCE['id'])
 H.check('KR1 지정한 현재판 자료의 뒤쪽 근거 전달','KR1-TAIL-EVIDENCE' in sent['body'] and sent['reference']==SOURCE)
 snapshot=q('SELECT s.source_key,s.reference,s.title,s.locator,s.classification FROM workhub.assistant_request_sources s JOIN workhub.assistant_requests r ON r.id=s.request_id WHERE r.request_key=%s AND s.reference->>\'id\'=%s',(token,SOURCE['id']))[0]
 H.check('KR1 실제 인용 스냅샷은 전달 정보와 동일',snapshot==(sent['key'],sent['reference'],sent['title'],sent['locator'],sent['classification']))
 sys.path.insert(0,str(ROOT/'apps/main/api/workhub-ai'))
 import _school_policy as P
 claim=P.checked_claim(checked(raw)['assistant'],checked(raw)['assistant']['input'],token)
 payload=P.provider_body(claim,checked(raw)['policy'])
 evidence=json.loads(payload['messages'][-1]['content'])['authorizedEvidence']
 H.check('KR1 실제 서버 검증·모델 입력에 발췌와 판 전달',any(s['reference']==SOURCE and 'KR1-TAIL-EVIDENCE' in s['body'] and s['locator']==sent['locator'] for s in evidence))
 fake=dict(response=dict(id='kr1_fake_response',type='message',role='assistant',usage=dict(input_tokens=10,output_tokens=10),stop_reason='tool_use',content=[dict(type='tool_use',name='deliver_workhub_answer',input=dict(segments=[dict(text='합성 근거 답변',sourceKeys=[sent['key']])],taskDraft=None))]))
 answer=P.legacy.checked_output(fake,claim)
 H.check('KR1 합성 모델 응답의 인용은 원판·발췌 위치 유지',answer['state']=='completed' and answer['segments'][0]['citations']==[dict(reference=sent['reference'],title=sent['title'],locator=sent['locator'])])
 H.check('KR1 지정 자료와 자동 자료 중복 없음',sum(s['reference']['id']==SOURCE['id'] for s in sources(raw))==1)
 _,automatic=prepare();auto=next(s for s in sources(automatic) if s['reference']['id']==SOURCE['id'])
 H.check('KR1 기존 자동 선택도 뒤쪽 관련 근거 포함','KR1-TAIL-EVIDENCE' in auto['body'] and len(sources(automatic))<=5)
 for n in range(7):create_source('출장 여비 지급 기준 '+str(n),'출장 규정 '+str(n))
 _,many=prepare();H.check('KR1 자동 자료 최대 5개 유지',len(sources(many))==5)
 draft=create_source('출장 여비 지급 KR1-PRIVATE','비공개 초안',False)
 _,hidden=prepare(references=[draft]);H.check('KR1 게시하지 않은 명시 자료 거절',hidden.get('error',{}).get('code')=='NOT_FOUND')
 _,stale=prepare(references=[dict(SOURCE,version=1)]);H.check('KR1 오래된 판 거절',stale.get('error',{}).get('code')=='CONFLICT')
 _,student=prepare(intent='student_record_draft');H.check('KR1 학생 근거 없는 학생 기록 초안 거절',student.get('error',{}).get('code') in ('INVALID_INPUT','NOT_FOUND'))
 body=q('SELECT prosrc FROM pg_proc WHERE oid=%s::regprocedure',(SIGNATURE,))[0][0]
 old_body=OLD_DEFINITION.split('AS $function$')[1].split('$function$')[0]
 marker='  -- (2) 학생 근거:'
 H.check('KR1 학생 근거 분기 원문 전체 보존',body.split(marker)[1].split('  -- (3)')[0]==old_body.split(marker)[1].split('  -- (3)')[0])
 marker='      FOR ks IN SELECT s.*'
 H.check('KR1 자동 문서 선택·순위·5건 상한 원문 보존',body.split(marker)[1].split('        v_n :=')[0]==old_body.split(marker)[1].split('        v_n :=')[0] and 'v_need := LEAST(5, 30 - v_n);' in body)
 # 기존 API의 현재판 원문 확인은 발췌로 덮어쓰지 않는다.
 original=checked(human('workhub_knowledge_get',SOURCE['id'],SOURCE['version']))
 H.check('KR1 원문 확인은 전체 본문·현재판 유지',original['source']['body']==LONG_BODY and original['source']['version']==SOURCE['version'])
 H.check('KR1 모델·상한은 기존 정책 그대로',checked(raw)['policy']['maxInputTokens']==80000 and checked(raw)['policy']['maxOutputTokens']==8000)
 H.check('KR1 실제 유료 호출·확정 사용액 없음',q("SELECT count(*) FROM workhub.ai_gateway_requests WHERE request_key LIKE 'kr1-%' AND (started_at IS NOT NULL OR actual_micro_usd IS NOT NULL)")[0][0]==0)
 q("UPDATE workhub.module_activations SET state='stopped' WHERE school_id=%s AND module='knowledge'",(SCHOOL,))
 _,stopped=prepare(references=[SOURCE]);H.check('KR1 자료 모듈 중지 뒤 지정 원문 차단',stopped.get('error',{}).get('code')=='NOT_FOUND')
 q("UPDATE workhub.module_activations SET state='active' WHERE school_id=%s AND module='knowledge'",(SCHOOL,))
