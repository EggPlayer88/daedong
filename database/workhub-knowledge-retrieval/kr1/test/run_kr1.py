"""새 localhost 임시 DB에서 KR1 단독 회귀. 운영 접속·키·유료 모델 호출을 받지 않는다."""
from pathlib import Path
import os,sys,subprocess,types
from kr1_checks import postcheck

ROOT=Path(__file__).resolve().parents[4];HERE=Path(__file__).resolve().parents[1]
WRITE=sys.argv[1:]==['--write']
if sys.argv[1:] and not WRITE:raise RuntimeError('지원 인자: --write 또는 생략')
external={'DATABASE_URL','WORKHUB_TEST_DATABASE_URL','SUPABASE_URL','VITE_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','ANTHROPIC_API_KEY'}
if any(value and (name.upper().startswith('PG') or name.upper() in external) for name,value in os.environ.items()):
 raise RuntimeError('외부 접속 정보나 자격증명 환경변수는 받지 않습니다.')
os.environ['P9_PG_BIN']=os.environ['WORKHUB_DEPLOYMENT_PG_BIN']
os.environ['P9_TEST_PORT']=os.environ.get('WORKHUB_DEPLOYMENT_TEST_PORT','55851')
sys.path.insert(0,str(ROOT/'database/workhub-school-data/p9/test'))
import run_p9 as H
q=H.q


def rpc(name,*args,uid=H.ADMIN,role='authenticated'):
 import json
 with H.connect() as connection:
  with connection.cursor() as cur:
   cur.execute('SET ROLE '+role)
   if role=='authenticated':cur.execute("SELECT set_config('request.jwt.claim.sub',%s,false)",(uid,))
   cur.execute('SELECT public.'+name+'('+','.join('%s' for _ in args)+')',tuple(json.dumps(a,ensure_ascii=False) if isinstance(a,(dict,list)) else a for a in args))
   return cur.fetchone()[0]


def tests():
 for path in sorted((ROOT/'database/workhub/p6').glob('P6-0[12]_*.sql')):H.file(path)
 for number in ('01','02','03','09','10'):H.file(next((ROOT/'database/workhub-ai-policy/p10').glob('P10-'+number+'_*.sql')))
 H.file(ROOT/'database/workhub-knowledge-history/k1/K1-01_학교자료_판별조회.sql')
 import retrieval_cases as C
 C.configure(types.SimpleNamespace(H=H,ROOT=ROOT,DB='r0',run=q,rpc=rpc));C.before()
 pre=H.file(HERE/'KR1-00_전후점검.sql')
 before=q("SELECT oid,md5(pg_get_functiondef(oid)),proacl::text FROM pg_proc WHERE pronamespace IN('workhub_private'::regnamespace,'public'::regnamespace) ORDER BY oid")
 install=(HERE/'KR1-01_학교자료_관련구간.sql').read_text('utf-8');C.guard_tests(install);q(install)
 after={row[0]:row[1:] for row in q("SELECT oid,md5(pg_get_functiondef(oid)),proacl::text FROM pg_proc WHERE pronamespace IN('workhub_private'::regnamespace,'public'::regnamespace) ORDER BY oid")}
 target=q('SELECT %s::regprocedure::oid',(C.SIGNATURE,))[0][0]
 H.check('KR1 기존 함수는 근거 수집 한 개만 변경',all(after[oid]==(body,acl) for oid,body,acl in before if oid!=target) and len(after)==len(before)+1)
 H.check('KR1 기존 근거 수집 실행 권한 보존',next(acl for oid,_,acl in before if oid==target)==after[target][1])
 post=H.file(HERE/'KR1-00_전후점검.sql');H.check('KR1 기존 자료·판·요청·권한·비용 지문 보존',[r for r in pre if r[0].startswith('F')]==[r for r in post if r[0].startswith('F')])
 candidate=postcheck(q)
 if WRITE:(HERE/'KR1-02_사후점검.sql').write_text(candidate,encoding='utf-8',newline='\n')
 else:H.check('KR1 사후 점검 재생성 일치',(HERE/'KR1-02_사후점검.sql').read_text('utf-8')==candidate)
 H.check('KR1 사후 점검 6행 FAIL 0',len(q(candidate))==6 and all(r[2]=='ok' for r in q(candidate)))
 try:q(install)
 except H.psycopg2.Error as error:H.check('KR1 재설치 거절','이미 설치' in str(error))
 else:raise AssertionError('KR1 재설치 허용')
 C.after()
 print('KR1 PASS',H.PASS,'FAIL 0',flush=True)


def main():
 exe='.exe' if os.name=='nt' else '';started=False
 if ' 17.' not in subprocess.check_output([str(H.PG/('postgres'+exe)),'--version'],text=True):raise RuntimeError('PostgreSQL 17만 허용합니다.')
 log=(H.WORK/'run.log').open('w',encoding='utf-8')
 try:
  H.run(H.PG/('initdb'+exe),'-D',H.DATA,'-U','supabase_admin','--encoding=UTF8','--no-locale','-A','trust',stdout=log,stderr=log)
  H.run(H.PG/('pg_ctl'+exe),'-D',H.DATA,'-l',H.WORK/'server.log','-o',f'-h 127.0.0.1 -p {H.PORT}','-w','start',stdout=log,stderr=log);started=True
  H.check('KR1 서버는 새 합성 자료 경로',Path(q('SHOW data_directory',user='supabase_admin',db='postgres')[0][0]).resolve()==H.DATA)
  H.setup();tests()
 finally:
  if started:H.run(H.PG/('pg_ctl'+exe),'-D',H.DATA,'-m','fast','-w','stop',stdout=log,stderr=log)
  log.close();print('격리 시험 파일',H.WORK,flush=True)


if __name__=='__main__':main()
