"""확정 INT19 전체 체인 위 TR3를 검증한다. 새 localhost PG만 사용하며 운영 DSN은 없다."""
from pathlib import Path
import hashlib,importlib.util,json,os,sys
ROOT=Path(__file__).resolve().parents[3];HERE=Path(__file__).resolve().parent
WRITE=sys.argv[1:]==['--write']
if sys.argv[1:] and not WRITE:raise SystemExit('지원 인자: --write 또는 생략')
sys.argv=[sys.argv[0]]
os.environ.setdefault('WORKHUB_DEPLOYMENT_TEST_PORT','55853')
spec=importlib.util.spec_from_file_location('tr3_int19',ROOT/'database/workhub-current/int19/build_checks.py')
P=importlib.util.module_from_spec(spec);spec.loader.exec_module(P)
I,H,B,q=P.I,P.H,P.B,P.q
TARGET=HERE/'INT-20_기본표적용일전환포함_통합점검.sql'
sys.path.insert(0,str(HERE));import build_sql

def scoped(source):
 return source.replace("'teacher_pilot','timetable_roster_bridge')","'teacher_pilot','timetable_roster_bridge','teacher_roster_transition')")

def assemble(base,delta):
 packed=json.loads(base.split('$int19data$')[1]);attrs=[None if ids is None else dict(packed['p'][i] for i in ids) for ids in packed['a']]
 rows=[[packed['s'][s],packed['t'][t],packed['k'][k],attrs[a]] for s,t,k,a in packed['r']]+delta
 payload=json.dumps(B.B.B.B.MP.S3.S2.S1.encode(rows),ensure_ascii=False,separators=(',',':'))
 tail=scoped(base.split('$int19data$')[2]).replace('INT-19-','INT-20-').replace('58단계','59단계')
 tail=B.replace_once(tail,"('KX1-01',57,'XF1-01')","('KX1-01',57,'XF1-01'),\n ('TR3-01',58,'KX1-01')")
 tail=B.replace_once(tail,"WHEN s.stage = 'KX1-01' THEN","WHEN s.stage = 'TR3-01' THEN (to_regclass('teacher_roster_transition.installs') IS NOT NULL)::int + (to_regprocedure('teacher_roster_transition.evaluate(workhub_private.actor_context,jsonb)') IS NOT NULL)::int\n              WHEN s.stage = 'KX1-01' THEN")
 tail=B.replace_once(tail,"'KR1-01','XF1-01','KX1-01')","'KR1-01','XF1-01','KX1-01','TR3-01')")
 return '-- INT-20: INT-19 + 원문 보존 기본표 적용일 전환 TR3. 읽기 전용 18행, 12·13 info.\nWITH packed(v) AS (VALUES ($int20data$'+payload+'$int20data$'+tail

def postcheck():
 signatures=[r[0] for r in build_sql.expected()]
 functions=q("SELECT n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')',md5(replace(p.prosrc,E'\\r\\n',E'\\n')),p.prosecdef,p.provolatile FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.pronamespace='teacher_roster_transition'::regnamespace OR p.oid=ANY(SELECT x::regprocedure FROM unnest(%s::text[]) x) ORDER BY 1",(signatures,))
 f=',\n'.join("('%s','%s',%s,'%s')"%(s,h,str(d).lower(),v) for s,h,d,v in functions)
 triggers=q("SELECT t.tgname,md5(pg_get_triggerdef(t.oid)),t.tgrelid::regclass::text FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname LIKE 'tr3_%%' ORDER BY 1")
 tr=',\n'.join("('%s','%s','%s')"%x for x in triggers)
 constraints=q("SELECT c.conname,md5(pg_get_constraintdef(c.oid)),c.conrelid::regclass::text FROM pg_constraint c WHERE c.connamespace='teacher_roster_transition'::regnamespace ORDER BY 1")
 co=',\n'.join("('%s','%s','%s')"%x for x in constraints)
 return """-- 읽기 전용. 원문·기간 경계·내부 권한·전환 불변 원장을 검사한다.
WITH expected(signature,hash,secdef,volatility) AS (VALUES __F__),trigger_expected(name,hash,relation) AS (VALUES __T__),constraint_expected(name,hash,relation) AS (VALUES __C__),checks(no,item,ok,value) AS (
 SELECT 'TR3-02-01','적용일 전환 설치',EXISTS(SELECT 1 FROM teacher_roster_transition.installs WHERE batch='TR3-01'),'TR3-01'
 UNION ALL SELECT 'TR3-02-02','함수 원문·소유자·검색경로·안정성',bool_and(p.oid IS NOT NULL AND md5(replace(p.prosrc,E'\\r\\n',E'\\n'))=e.hash AND p.proowner='postgres'::regrole AND p.prosecdef=e.secdef AND p.provolatile::text=e.volatility AND p.proconfig=ARRAY['search_path=""']::text[]),count(p.oid)::text FROM expected e LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.signature)
 UNION ALL SELECT 'TR3-02-03','신규 내부 API 실행·스키마 접근 차단',NOT EXISTS(SELECT 1 FROM expected e CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE e.signature LIKE 'teacher_roster_transition.%' AND has_function_privilege(r.name,to_regprocedure(e.signature),'EXECUTE')) AND NOT EXISTS(SELECT 1 FROM (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE has_schema_privilege(r.name,'teacher_roster_transition','USAGE,CREATE')),'기존 공개 RPC만 이용'
 UNION ALL SELECT 'TR3-02-04','신규 표 RLS·직접 접근 차단',(SELECT count(*)=2 AND bool_and(relrowsecurity AND relowner='postgres'::regrole) FROM pg_class WHERE relnamespace='teacher_roster_transition'::regnamespace AND relkind='r') AND NOT EXISTS(SELECT 1 FROM pg_class c CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(name) WHERE c.relnamespace='teacher_roster_transition'::regnamespace AND c.relkind='r' AND has_table_privilege(r.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),'2개 표'
 UNION ALL SELECT 'TR3-02-05','원장·기본표 불변 및 날짜 이동 경계 트리거',bool_and(t.oid IS NOT NULL AND t.tgenabled='O' AND md5(pg_get_triggerdef(t.oid))=e.hash),count(t.oid)::text FROM trigger_expected e LEFT JOIN pg_trigger t ON t.tgrelid=to_regclass(e.relation) AND t.tgname=e.name
 UNION ALL SELECT 'TR3-02-06','전환 계보·학교 소속·유일성 제약',bool_and(c.oid IS NOT NULL AND c.convalidated AND md5(pg_get_constraintdef(c.oid))=e.hash),count(c.oid)::text FROM constraint_expected e LEFT JOIN pg_constraint c ON c.conrelid=to_regclass(e.relation) AND c.conname=e.name
 UNION ALL SELECT 'TR3-02-07','전환 기간과 원본 일치',NOT EXISTS(SELECT 1 FROM teacher_roster_transition.transitions x JOIN teacher_roster.plans a ON a.school_id=x.school_id AND a.id=x.previous_plan_id JOIN teacher_roster.plans b ON b.school_id=x.school_id AND b.id=x.plan_id WHERE a.state<>'published' OR b.state<>'published' OR a.term_id<>b.term_id OR a.version<>x.previous_version OR b.version<>x.plan_version OR x.effective_from<=(a.body->>'from')::date OR x.effective_from>=(a.body->>'until')::date OR x.effective_from<>(b.body->>'from')::date OR a.body->>'until'<>b.body->>'until'),'기본표 원문은 그대로 보존'
 UNION ALL SELECT 'TR3-02-08','기존 공개 RPC 실행 범위',bool_and(has_function_privilege('authenticated',to_regprocedure(e.signature),'EXECUTE') AND NOT has_function_privilege('anon',to_regprocedure(e.signature),'EXECUTE') AND NOT has_function_privilege('service_role',to_regprocedure(e.signature),'EXECUTE')),'학교·담당 권한 유지' FROM expected e WHERE e.signature LIKE 'public.%'
) SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END status,value FROM checks ORDER BY no;
""".replace('__F__',f).replace('__T__',tr).replace('__C__',co)

def tests():
 P.tests()
 tr3_tests()

def tr3_tests():
 import gen_int_05 as G
 catalog=scoped(P.K.T.scoped(B.scoped(B.B.scoped(B.B.B.scoped(B.B.B.B.scoped(G.g.gm.CATALOG_SQL))))))
 snapshot=lambda:{(kind,key):attrs for kind,key,attrs,_ in q(catalog)}
 before=snapshot()
 tables=[r[0] for r in q("SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='r' AND n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%%' ORDER BY 1")]
 original=I.preserve(tables);precheck=(HERE/'TR3-00_전후점검.sql').read_text('utf-8');pre=q(precheck)
 H.check('TR3-00 설치 전 6행 FAIL 0',len(pre)==6 and all(r[2]!='FAIL' for r in pre))
 install=(HERE/'TR3-01_기본표_적용일전환.sql').read_text('utf-8');H.check('TR3 신규 설치문 재생성 일치',install==build_sql.build())
 for signature,_,_,changes,*_ in build_sql.expected():
  definition=q('SELECT replace(pg_get_functiondef(%s::regprocedure),chr(13),\'\')',(signature,))[0][0]
  for needle,replacement,count in changes:
   if definition.count(needle)!=count:raise AssertionError('TR3 patch 위치 '+signature+' '+repr(needle[:160]))
   definition=definition.replace(needle,replacement)
 for label,mutation in [
  ('전신 원문',"CREATE OR REPLACE FUNCTION teacher_roster.apply(ctx workhub_private.actor_context,i jsonb) RETURNS text LANGUAGE plpgsql SET search_path='' AS $$ BEGIN RETURN 'wrong';END $$"),
  ('전신 소유자','ALTER FUNCTION teacher_roster.apply(workhub_private.actor_context,jsonb) OWNER TO supabase_admin'),
  ('전신 API 권한','GRANT EXECUTE ON FUNCTION teacher_roster.apply(workhub_private.actor_context,jsonb) TO authenticated'),
  ('기존 계획 RLS','ALTER TABLE teacher_roster.plans DISABLE ROW LEVEL SECURITY')]:
  with H.connect(db=I.DB,user='supabase_admin') as connection:
   with connection.cursor() as cur:
    cur.execute('BEGIN');cur.execute(mutation);cur.execute('SET LOCAL ROLE postgres');cur.execute('SAVEPOINT guard')
    try:cur.execute(install);raise AssertionError('훼손한 전신 위 설치 허용')
    except H.psycopg2.Error as e:H.check('TR3 '+label+' 설치 가드','TR3 predecessor' in str(e))
    cur.execute('ROLLBACK TO guard');cur.execute("SELECT to_regnamespace('teacher_roster_transition')");H.check('TR3 '+label+' 거절은 부분 설치 없음',cur.fetchone()[0] is None);cur.execute('ROLLBACK')
 q(install.replace('\n','\r\n'))
 H.check('TR3 SQL Editor CRLF 원문 전달도 설치 가능',q("SELECT bool_or(position(chr(13)||chr(10) IN prosrc)>0) FROM pg_proc WHERE pronamespace='teacher_roster_transition'::regnamespace")[0][0])
 H.check('TR3 설치는 기존 모든 표 자료·권한·비용 값 보존',I.preserve(tables)==original)
 H.check('TR3-00 F1~F4 설치 전후 동일',[r for r in pre if r[0].startswith('F')]==[r for r in q(precheck) if r[0].startswith('F')])
 after=snapshot();delta=[['TR3-01',kind,key,after.get((kind,key))] for kind,key in sorted(set(before)|set(after)) if before.get((kind,key))!=after.get((kind,key))]
 H.check('TR3 기존 함수 실행 권한·보안속성·응답계약 보존',all({k:v for k,v in value.items() if k!='body'}=={k:v for k,v in after[(kind,key)].items() if k!='body'} for (kind,key),value in before.items() if kind=='function'))
 checks=postcheck();candidate=assemble(P.TARGET.read_text('utf-8'),delta)
 for label,sql,total in [('TR3-02',checks,8),('INT-20',candidate,18)]:
  rows=q(sql)
  if len(rows)!=total or any(r[2]=='FAIL' for r in rows):print('TR3_CHECK_FAILURE',label,json.dumps(rows,ensure_ascii=False,default=str),flush=True)
  H.check(label+' 전체 기준 FAIL 0',len(rows)==total and all(r[2]!='FAIL' for r in rows))
 for label,mutation in [('날짜 이동 경계 중지','ALTER TABLE workhub.timetable_lessons DISABLE TRIGGER tr3_lesson_boundary'),('전환 원장 RLS 중지','ALTER TABLE teacher_roster_transition.transitions DISABLE ROW LEVEL SECURITY'),('내부 함수 권한 누출','GRANT EXECUTE ON FUNCTION teacher_roster_transition.evaluate(workhub_private.actor_context,jsonb) TO authenticated')]:
  with H.connect(db=I.DB) as connection:
   with connection.cursor() as cur:
    cur.execute('BEGIN');cur.execute(mutation)
    for name,sql in [('TR3-02',checks),('INT-20',candidate)]:cur.execute(sql);H.check(name+' '+label+' 훼손 검출',any(r[2]=='FAIL' for r in cur.fetchall()))
    cur.execute('ROLLBACK')
 if WRITE:
  TARGET.write_text(candidate,encoding='utf-8',newline='\n');(HERE/'TR3-02_사후점검.sql').write_text(checks,encoding='utf-8',newline='\n')
 else:
  H.check('INT-20 재생성 일치',TARGET.read_text('utf-8')==candidate);H.check('TR3-02 재생성 일치',(HERE/'TR3-02_사후점검.sql').read_text('utf-8')==checks)
 manifest={'postcheck':'INT-20','baseline':'INT-19 + TR3-01','rows':18,'source':TARGET.relative_to(ROOT).as_posix(),'bytes':len(candidate.encode()),'sha256':hashlib.sha256(candidate.encode()).hexdigest(),'deltaObjects':len(delta)}
 if WRITE:(HERE/'checks.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
 else:H.check('INT-20 해시 일치',json.loads((HERE/'checks.json').read_text('utf-8'))==manifest)
 sys.path.insert(0,str(HERE/'test'));import transition_cases as T
 T.configure(I);T.tests()
 import subprocess
 capture=Path(os.environ.get('TR3_CAPTURE',str(H.WORK/'tr3-app-captures.json')))
 subprocess.run(['node',str(ROOT/'database/workhub-teacher-roster/tr1/test/validate_responses.mjs'),str(capture)],cwd=ROOT,check=True)
 subprocess.run(['node',str(ROOT/'database/workhub-timetable/tr2/test/app_contract.mjs'),str(capture.with_name('tr3-bridge-app-captures.json'))],cwd=ROOT,check=True)
 H.check('TR3 실제 SQL 응답과 기존 명부·TR2 앱 파서 대조',True)
 H.check('TR3 회귀 후 구조·경계 사후점검 유지',all(r[2]=='ok' for r in q(checks)))
 print('TR3 전체 기준 PASS',H.PASS,'FAIL 0',flush=True)

I.H.tests=tests
if __name__=='__main__':I.H.main()
