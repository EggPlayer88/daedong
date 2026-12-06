"""이 실행기가 만든 정지된 localhost 합성 클러스터만 복사하여 TR3 진단한다. 최종 검증은 전체 체인이다."""
from pathlib import Path
import datetime,importlib.util,os,re,subprocess,sys

HERE=Path(__file__).resolve().parents[1]
inspect=len(sys.argv)==3 and sys.argv[2]=='--inspect-last'
if len(sys.argv)!=2 and not inspect:raise SystemExit('인자: 이전 전체 시험의 workhub-p9-pg17-* 임시 경로 하나 [--inspect-last]')
original=Path(sys.argv[1]).resolve();allowed=Path(os.environ['TEMP']).resolve()
if original.parent!=allowed or not re.fullmatch(r'workhub-p9-pg17-[A-Za-z0-9_-]+',original.name) or not(original/'data/PG_VERSION').is_file() or (original/'data/PG_VERSION').read_text().strip()!='17':raise RuntimeError('이전 합성 시험의 PG17 임시 경로만 허용합니다.')
if not(original/'run.log').is_file() or not(original/'server.log').is_file():raise RuntimeError('합성 실행 로그가 없습니다.')
sys.argv=[sys.argv[0],'--write']
os.environ.setdefault('WORKHUB_DEPLOYMENT_TEST_PORT','55853')
spec=importlib.util.spec_from_file_location('tr3_diagnostic',HERE/'build_checks.py');M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
H,I=M.H,M.I;exe='.exe' if os.name=='nt' else ''
flags={'creationflags':subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0}
ctl=H.PG/('pg_ctl'+exe);data=original/'data'
status=subprocess.run([str(ctl),'-D',str(data),'status'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,**flags)
if status.returncode!=3:raise RuntimeError('정지된 합성 클러스터만 진단합니다. 실행 중인 서버에는 접근하지 않습니다.')
started=False
try:
 subprocess.run([str(ctl),'-D',str(data),'-l',str(original/'tr3-diagnostic-server.log'),'-o',f'-h 127.0.0.1 -p {H.PORT}','-w','start'],check=True,**flags);started=True
 actual=Path(H.q('SHOW data_directory',user='supabase_admin',db='postgres')[0][0]).resolve()
 if actual!=data:raise RuntimeError('서버 데이터 경로 불일치')
 if H.q("SELECT count(*) FROM auth.users WHERE id=%s",(H.ADMIN,),db=I.DB)[0][0]!=1 or H.q("SELECT count(*) FROM teacher_roster.plans WHERE id='tr2_full_plan'",db=I.DB)[0][0]!=1 or H.q("SELECT to_regnamespace('teacher_roster_transition')",db=I.DB)[0][0] is not None:raise RuntimeError('INT19 합성 기본표 상태가 아닙니다.')
 rows=H.q(M.P.TARGET.read_text('utf-8'),db=I.DB)
 if len(rows)!=18 or any(r[2]=='FAIL' for r in rows):raise RuntimeError('INT19 기준선이 다릅니다.')
 if inspect:
  clone=H.q("SELECT datname FROM pg_database WHERE datname ~ '^tr3_diagnostic_[0-9]{20}$' ORDER BY datname DESC LIMIT 1",db='postgres')[0][0]
 else:
  clone='tr3_diagnostic_'+datetime.datetime.now().strftime('%Y%m%d%H%M%S%f')
  H.q('CREATE DATABASE '+clone+' OWNER postgres TEMPLATE '+I.DB,user='supabase_admin',db='postgres')
 I.DB=clone
 # 본 시험 원본 DB는 남겨두고 이 실행에서 만든 합성 복사본만 변경한다.
 if inspect:
  import json
  print(json.dumps(M.q(M.postcheck()),ensure_ascii=False,default=str),flush=True)
 else:
  M.tr3_tests()
  print('TR3_DIAGNOSTIC_PASS',H.PASS,'CLONE',clone,flush=True)
finally:
 if started:subprocess.run([str(ctl),'-D',str(data),'-m','fast','-w','stop'],check=True,**flags)
