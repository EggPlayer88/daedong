"""현재 INT-17 위의 KR1·XF1을 새 localhost PG17에서 검증하고 INT-18을 만든다."""
from pathlib import Path
import os,sys,json,importlib.util,hashlib

ROOT=Path(__file__).resolve().parents[3];HERE=Path(__file__).resolve().parent
WRITE=sys.argv[1:]==['--write']
if sys.argv[1:] and not WRITE:raise SystemExit('지원 인자: --write 또는 생략')
sys.argv=[sys.argv[0]]
os.environ.setdefault('WORKHUB_DEPLOYMENT_TEST_PORT','55851')
spec=importlib.util.spec_from_file_location('kr1_int17',ROOT/'database/workhub-timetable/tr2/build_checks.py')
T=importlib.util.module_from_spec(spec);spec.loader.exec_module(T)
I=T.I;H=T.H;B=T.B;q=I.run
TARGET=HERE/'INT-18_자료발췌_엑셀수합포함_통합점검.sql'
XF=ROOT/'database/workhub-collection-xlsx/xf1'


def assemble(base,delta):
 packed=json.loads(base.split('$int17data$')[1])
 attrs=[None if ids is None else dict(packed['p'][i] for i in ids) for ids in packed['a']]
 rows=[[packed['s'][s],packed['t'][t],packed['k'][k],attrs[a]] for s,t,k,a in packed['r']]+delta
 payload=json.dumps(B.B.B.B.MP.S3.S2.S1.encode(rows),ensure_ascii=False,separators=(',',':'))
 tail=base.split('$int17data$')[2].replace('INT-17-','INT-18-').replace('55단계','57단계')
 tail=B.replace_once(tail,"('TR2-01',54,'CL1-01')","('TR2-01',54,'CL1-01'),\n ('KR1-01',55,'TR2-01'),\n ('XF1-01',56,'KR1-01')")
 tail=B.replace_once(tail,"WHEN s.stage = 'TR2-01' THEN","WHEN s.stage = 'KR1-01' THEN (to_regclass('workhub_private.kr1_installs') IS NOT NULL)::int + (to_regprocedure('workhub_private.kr1_knowledge_excerpt(text,text,text,text)') IS NOT NULL)::int\n              WHEN s.stage = 'XF1-01' THEN (to_regclass('workhub_private.xf1_installs') IS NOT NULL)::int + (to_regprocedure('public.workhub_collection_document_readiness(text)') IS NOT NULL)::int\n              WHEN s.stage = 'TR2-01' THEN")
 tail=B.replace_once(tail,"'NT1-01','CL1-01','TR2-01')","'NT1-01','CL1-01','TR2-01','KR1-01','XF1-01')")
 return '-- INT-18: 기존 INT-17 + 학교 자료 관련구간 KR1 + 엑셀 수합 검사 XF1. 읽기 전용 18행, 12·13 info.\nWITH packed(v) AS (VALUES ($int18data$'+payload+'$int18data$'+tail


def tests():
 T.tests()
 sys.path.insert(0,str(HERE/'test'))
 import retrieval_cases as K
 from kr1_checks import postcheck
 K.configure(I);K.before()
 import gen_int_05 as G
 catalog=T.scoped(B.scoped(B.B.scoped(B.B.B.scoped(B.B.B.B.scoped(G.g.gm.CATALOG_SQL)))))
 snapshot=lambda:{(kind,key):attrs for kind,key,attrs,_ in q(catalog)}
 original=snapshot()
 pre=q((HERE/'KR1-00_전후점검.sql').read_text('utf-8'))
 install=(HERE/'KR1-01_학교자료_관련구간.sql').read_text('utf-8')
 K.guard_tests(install);q(install)
 after=snapshot()
 delta=[['KR1-01',kind,key,after.get((kind,key))] for kind,key in sorted(set(original)|set(after)) if original.get((kind,key))!=after.get((kind,key))]
 H.check('KR1 구조 변화는 근거 수집 한 함수·새 내부 발췌·설치 기록만',all('kr1_' in key or key.startswith('workhub_private.p6_sources(') for _,_,key,_ in delta))
 post=q((HERE/'KR1-00_전후점검.sql').read_text('utf-8'))
 H.check('KR1 현재 전체 설치 위에서도 기존 자료·권한·비용 지문 동일',[r for r in pre if r[0].startswith('F')]==[r for r in post if r[0].startswith('F')])
 check=postcheck(q)
 if WRITE:(HERE/'KR1-02_사후점검.sql').write_text(check,encoding='utf-8',newline='\n')
 else:H.check('KR1-02 전체 기준 재생성 일치',(HERE/'KR1-02_사후점검.sql').read_text('utf-8')==check)
 H.check('KR1-02 전체 기준 FAIL 0',len(q(check))==6 and all(r[2]=='ok' for r in q(check)))
 K.after()
 # XF1 담당 실행기는 기존 파일 정책·원문 가드와 합성 수합 왕복을 함께 확인한다.
 sys.path.insert(0,str(XF/'test'));import xf1_cases as X
 X.configure(I)
 previous=snapshot();X.install_and_check();current=snapshot()
 delta += [['XF1-01',kind,key,current.get((kind,key))] for kind,key in sorted(set(previous)|set(current)) if previous.get((kind,key))!=current.get((kind,key))]
 candidate=assemble(B.read(T.TARGET),delta)
 rows=q(candidate);H.check('INT-18 KR1·XF1 포함 18행 FAIL 0',len(rows)==18 and all(r[2]!='FAIL' for r in rows))
 for label,mutation in [
  ('발췌 내부 함수 권한 누출','GRANT EXECUTE ON FUNCTION workhub_private.kr1_knowledge_excerpt(text,text,text,text) TO authenticated'),
  ('설치 기록 불변 해제','ALTER TABLE workhub_private.kr1_installs DISABLE TRIGGER kr1_install_immutable')]:
  with H.connect(db=I.DB) as connection:
   with connection.cursor() as cur:
    cur.execute('BEGIN');cur.execute(mutation);cur.execute(check)
    H.check('KR1 '+label+' 자체 점검 검출',any(r[2]=='FAIL' for r in cur.fetchall()))
    cur.execute(candidate);H.check('KR1 '+label+' 통합 점검 검출',any(r[2]=='FAIL' for r in cur.fetchall()));cur.execute('ROLLBACK')
 if WRITE:TARGET.write_text(candidate,encoding='utf-8',newline='\n')
 else:H.check('INT-18 재생성 일치',B.read(TARGET)==candidate)
 manifest={'postcheck':'INT-18','baseline':'INT-17 + KR1-01 + XF1-01','rows':18,'source':TARGET.relative_to(ROOT).as_posix(),'bytes':len(candidate.encode()),'sha256':hashlib.sha256(candidate.encode()).hexdigest(),'deltaObjects':len(delta)}
 if WRITE:(HERE/'checks.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
 else:H.check('INT-18 해시 일치',json.loads(B.read(HERE/'checks.json'))==manifest)
 print('KR1·XF1 전체 기준 PASS',H.PASS,'FAIL 0',flush=True)


I.H.tests=tests
if __name__=='__main__':I.H.main()
