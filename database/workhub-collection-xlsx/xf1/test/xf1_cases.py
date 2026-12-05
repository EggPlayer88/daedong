"""새 격리 DB 전용. 설치·형식 공존·서비스 임대·역할 경계를 실제 SQL로 검증한다."""
from pathlib import Path
import json,sys,datetime,hashlib,importlib.util,subprocess
HERE=Path(__file__).resolve().parents[1]
def configure(integration):
 global I,H,q
 I=integration;H=I.H;q=I.run
def install_and_check():
 import notification_cases as N
 R=N.R
 install=(HERE/'XF1-01_엑셀검사_비활성설치.sql').read_text('utf-8')
 pre=(HERE/'XF1-00_전후점검.sql').read_text('utf-8')
 post=(HERE/'XF1-02_사후점검.sql').read_text('utf-8')
 before=q(pre)
 # 설치 가드 실패는 새 프로필·함수·기록을 하나도 남기지 않는다.
 for label,mutation in [('함수 본문',"SELECT pg_get_functiondef('workhub_private.c_require(workhub_private.actor_context,text)'::regprocedure)"),('제약',None)]:
  with H.connect(db=I.DB) as c:
   with c.cursor() as cur:
    cur.execute('BEGIN')
    if mutation:
     cur.execute(mutation);cur.execute(cur.fetchone()[0].replace('BEGIN','BEGIN\n -- XF1 회귀 변조',1))
    else:
     cur.execute("ALTER TABLE workhub.file_check_profiles DROP CONSTRAINT file_check_profiles_checks_check; ALTER TABLE workhub.file_check_profiles ADD CONSTRAINT file_check_profiles_checks_check CHECK(cardinality(checks)>0)")
    cur.execute('SAVEPOINT guard')
    try:cur.execute(install);raise AssertionError('변조 설치 허용')
    except H.psycopg2.Error as e:H.check(label+' 변조 설치 차단','불일치' in str(e))
    cur.execute('ROLLBACK TO guard');cur.execute("SELECT to_regclass('workhub_private.xf1_installs'),to_regprocedure('public.workhub_collection_document_readiness(text)')");H.check(label+' 실패는 새 객체 0',cur.fetchone()==(None,None));cur.execute('ROLLBACK')
 q(install)
 H.check('XF1 비활성 설치',q("SELECT count(*) FROM workhub_private.xf1_installs")[0][0]==1)
 H.check('XF1 기존 회원·권한·파일·임대·정책·HWPX 함수 보존',[r for r in before if r[0].startswith('F')]==[r for r in q(pre) if r[0].startswith('F')])
 H.check('XF1-02 8행 FAIL 0',len(q(post))==8 and all(r[2]!='FAIL' for r in q(post)))
 print('XF1_CONSTRAINTS',q("SELECT conname,md5(pg_get_constraintdef(oid)) FROM pg_constraint WHERE conname IN('file_check_profiles_checks_check','file_basic_checks_reject_code_check')"),flush=True)
 school,admin=N.SCHOOL,N.ADMIN
 def checked(env):
  if not isinstance(env,dict) or 'error' in env:raise AssertionError(env)
  return env['data']
 def code(fn,*args,**kw):
  try:
   result=I.rpc(fn,*args,**kw)
   return result.get('error',{}).get('code','OK')
  except H.psycopg2.Error as e:return str(e).split('\n')[0]
 def svc(fn,*args):return I.rpc(fn,*args,role='service_role',uid=None)
 adm=R.Who(H.ADMIN,admin);teacher=R.Who(R.T[21],R.M[21])
 old=checked(adm.rpc('workhub_collection_basic_readiness'))
 H.check('미활성 capability는 기존 HWPX와 같음',checked(adm.rpc('workhub_collection_document_readiness'))==old and old['policy']['extensions']==['hwpx'])
 for role in ['anon','authenticated']:
  H.check(role+' XLSX 검사 직접 호출 차단','permission denied' in code('workhub_file_xlsx_claim',H.ADMIN,admin,'missing','xf1-denied',role=role))
 today=q("SELECT workhub_private.today_in('Asia/Seoul')")[0][0]
 params=dict(school_id=school,approver_user_id=H.ADMIN,approval_ref='XF1 격리 합성 승인',deployment_ref='격리 API 배포',deployment_checked_on=today.isoformat())
 activate=R.fill_json(str(HERE/'XF1-03_학교활성화_양식.sql'),params)
 try:q(activate);raise AssertionError('공통 정책 없이 허용')
 except H.psycopg2.Error as e:H.check('공통 XLSX 미허용은 학교 활성화 차단','공통 파일 정책에 XLSX가 없습니다' in str(e))
 common=R.fill_json(str(HERE/'XF1-04_공통정책확장_검토양식.sql'),{k:params[k] for k in ['school_id','approver_user_id','approval_ref']})
 try:q(common);raise AssertionError('다른 학교 영향 검토 누락')
 except H.psycopg2.Error as e:H.check('다른 활성 학교가 있으면 공통 정책 확장 차단','다른 활성 학교' in str(e))
 # 다른 학교는 격리 DB에서만 잠시 suspended로 두어 한 학교용 양식 자체를 검증한다.
 q("BEGIN;UPDATE workhub.schools SET status='suspended' WHERE id='school-2';"+common+"UPDATE workhub.schools SET status='active' WHERE id='school-2';COMMIT;")
 q(activate)
 ready=checked(adm.rpc('workhub_collection_document_readiness'))
 H.check('별도 승인 후 HWPX·XLSX 공존',ready['policy']['extensions']==['hwpx','xlsx'])
 H.check('기존 HWPX readiness 계약 불변',checked(adm.rpc('workhub_collection_basic_readiness'))==old)
 H.check('서비스 주체 추가와 전역 teacher 역할 변경 없음',q("SELECT count(*) FROM workhub.service_principals WHERE id LIKE 'svc%xlsx%'")[0][0]==0 and q('SELECT role FROM public.users WHERE id=%s',(R.T[21],))[0][0]=='teacher')
 inp=R.coll_input(title='XF1 엑셀 양식 수합',reviewMode='none',reviewerMemberId='',units=[dict(label='시험 제출',responsibleMemberId=R.M[21],contributorMemberIds=[])],fileCollection=dict(policy=dict(extensions=['hwpx','xlsx'],maxFileBytes=20971520,maxFiles=5),required=True,templates=[]))
 rid=checked(adm.mutate(dict(kind='create',input=inp)))['requestId']
 def upload(who,parent,extension='xlsx',raw=None):
  meta=R.blob('XF1-'+R.key(),2048) if raw is None else dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
  up,status=R.upload_file(who,parent,'한글 시험.'+extension,meta,verify=False)
  q("UPDATE storage.objects SET metadata=jsonb_build_object('size',%s::bigint) WHERE bucket_id='workhub-collection-files' AND name=%s",(meta['bytes'],up['path']),user='supabase_admin')
  return up,meta
 parent=dict(kind='template',requestId=rid,version=1)
 x,meta=upload(adm,parent)
 h,hmeta=upload(adm,parent,'hwpx')
 H.check('XLSX·HWPX 파일은 별도 프로필로 예약',q('SELECT profile FROM workhub.file_basic_checks WHERE file_id=%s',(x['fileId'],))[0][0]=='xlsx_structure_v1' and q('SELECT profile FROM workhub.file_basic_checks WHERE file_id=%s',(h['fileId'],))[0][0]=='hwpx_basic_v1')
 H.check('XLSX는 기존 HWPX 검사로 확정 불가',code('workhub_file_basic_claim',H.ADMIN,admin,x['fileId'],'xf1-old-api',role='service_role')=='NOT_READY')
 H.check('HWPX는 XLSX 검사로 확정 불가',code('workhub_file_xlsx_claim',H.ADMIN,admin,h['fileId'],'xf1-wrong-profile',role='service_role')=='NOT_FOUND')
 H.check('남의 계정은 파일 검사 불가',code('workhub_file_xlsx_claim',R.T[21],R.M[21],x['fileId'],'xf1-wrong-owner',role='service_role')=='NOT_FOUND')
 def claim(who,up):return checked(svc('workhub_file_xlsx_claim',who.uid,who.member,up['fileId'],R.key()))
 def result(meta,**kw):return dict(profile='xlsx_structure_v1',outcome='ready',sizeBytes=meta['bytes'],sha256=meta['sha256'],rejectReason=None,checks=dict(size=True,sha256=True,xlsx=True),**kw)
 def finish(who,up,c,res,key=None):return svc('workhub_file_xlsx_finish',who.uid,who.member,up['fileId'],key or R.key(),c['leaseToken'],c['storageObjectId'],res)
 c=claim(adm,x)
 H.check('XLSX claim은 프로필·임대·원본 식별자 제공',c['profile']=='xlsx_structure_v1' and c['maxFileBytes']==20971520 and len(c['leaseToken'])==64)
 H.check('동일 파일의 다른 인수 요청은 새 임대 발급 없음',claim(adm,x)['leaseToken'] is None)
 H.check('남의 소속 번호를 제출한 서버 요청 거부',code('workhub_file_xlsx_claim',H.ADMIN,R.M[21],x['fileId'],R.key(),role='service_role')!='OK')
 H.check('잘못된 임대 토큰으로 확정 불가',(finish(adm,x,{**c,'leaseToken':'0'*64},result(meta)).get('error') or {}).get('code')=='CONFLICT')
 H.check('다른 Storage 원본으로 확정 불가',(finish(adm,x,{**c,'storageObjectId':'00000000-0000-0000-0000-000000000000'},result(meta)).get('error') or {}).get('code')=='CONFLICT')
 bad=result(meta);bad['checks']=dict(size=True,sha256=True,hwpx=True)
 H.check('HWPX 체크 결과 혼입 거부',(finish(adm,x,c,bad).get('error') or {}).get('code')=='INVALID_INPUT')
 bad=result(meta);bad['profile']='hwpx_basic_v1'
 H.check('다른 프로필 결과 거부',(finish(adm,x,c,bad).get('error') or {}).get('code')=='INVALID_INPUT')
 key=R.key();finished=checked(finish(adm,x,c,result(meta),key))
 H.check('XLSX ready와 서버 확인 FileReference',finished['state']=='ready' and finished['file']['extension']=='xlsx')
 H.check('응답 유실 재전송 동일 결과',checked(finish(adm,x,c,result(meta),key))==finished)
 H.check('ready 이후 임의 결과 교체 거부',(finish(adm,x,c,{**result(meta),'sha256':'a'*64}).get('error') or {}).get('code')=='CONFLICT')
 H.check('악성코드 검사했다고 기록하지 않음',q('SELECT scan_state,detected_mime FROM workhub.file_objects WHERE id=%s',(x['fileId'],))[0]==('not_scanned','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))
 # 기존 HWPX API도 같은 학교에서 진행 중이던 파일을 그대로 마친다.
 hc=checked(svc('workhub_file_basic_claim',H.ADMIN,admin,h['fileId'],R.key()))
 hr={**result(hmeta),'profile':'hwpx_basic_v1','checks':dict(size=True,sha256=True,hwpx=True)}
 hf=checked(svc('workhub_file_basic_finish',H.ADMIN,admin,h['fileId'],R.key(),hc['leaseToken'],hc['storageObjectId'],hr))
 H.check('XLSX 설치 후 기존 HWPX 완료 성공',hf['state']=='ready')
 inp['fileCollection']['templates']=[finished['file']]
 checked(adm.mutate(dict(kind='update',requestId=rid,expectedVersion=1,input=inp)))
 checked(adm.mutate(dict(kind='publish',requestId=rid,expectedVersion=2)))
 access=checked(teacher.rpc('workhub_file_access',dict(kind='template',requestId=rid,version=3),x['fileId']))
 H.check('일반 교사는 공개 대상 XLSX 양식 접근 가능',bool(access) and R.can_read_object(R.T[21],x['path']))
 uid=q('SELECT id FROM workhub.collection_units WHERE collection_id=%s',(rid,))[0][0]
 submission,sm=upload(teacher,dict(kind='draft',requestId=rid,unitId=uid,version=0))
 sc=claim(teacher,submission);sf=checked(finish(teacher,submission,sc,result(sm)))
 draft=checked(teacher.mutate(dict(kind='save_draft',requestId=rid,unitId=uid,expectedVersion=0,input=dict(text='엑셀 제출',number=None,files=[sf['file']]))))
 receipt=checked(teacher.mutate(dict(kind='submit',requestId=rid,unitId=uid,draftId=draft['resourceId'],expectedDraftVersion=1,expectedVersion=1,reason='')))
 H.check('일반 교사 XLSX 초안 저장→최종 제출',receipt['resourceVersion']==1)
 access=checked(adm.rpc('workhub_file_access',dict(kind='submission',requestId=rid,unitId=uid,submissionId=receipt['resourceId']),submission['fileId']))
 H.check('담당자 제출 XLSX 다운로드 권한',bool(access) and R.can_read_object(H.ADMIN,submission['path']))
 H.check('다른 교사는 제출 원본 접근 거부',not R.can_read_object(R.T[23],submission['path']))
 capture=dict(scope=dict(schoolId=school,memberId=admin,userId=H.ADMIN),today=today.isoformat(),old=old,ready=ready,statuses=[finished,sf],access=access)
 captured=H.WORK/'xf1-app-contract.json';captured.write_text(json.dumps(capture,ensure_ascii=False),encoding='utf-8')
 subprocess.run(['node',str(HERE/'test/app_contract.mjs'),str(captured)],cwd=I.ROOT,check=True)
 H.check('실제 SQL 응답 5건은 현재 앱 어댑터·parser와 일치',True)
 # 실제 서버 검사 코드와 SQL RPC를 함께 실행한다. Storage HTTP만 메모리 원본으로 대체한다.
 spec=importlib.util.spec_from_file_location('xf1_api_fixtures',I.ROOT/'tests/test_workhub_xlsx_structure_server.py')
 F=importlib.util.module_from_spec(spec);spec.loader.exec_module(F)
 newinp={**inp,'title':'XF1 실제 XLSX 검사 왕복','fileCollection':{**inp['fileCollection'],'templates':[]}}
 fresh=checked(adm.mutate(dict(kind='create',input=newinp)))['requestId'];freshparent=dict(kind='template',requestId=fresh,version=1)
 # claim 응답 자체를 잃어 토큰을 저장하지 못한 상황. 같은 요청 번호를 유지한다.
 lost,lost_meta=upload(adm,freshparent);lost_key=R.key()
 first_lease=checked(svc('workhub_file_xlsx_claim',H.ADMIN,admin,lost['fileId'],lost_key))
 waiting=checked(svc('workhub_file_xlsx_claim',H.ADMIN,admin,lost['fileId'],lost_key))
 H.check('claim 응답 유실 후 활성 임대 기간에는 새 토큰 없음',waiting['leaseToken'] is None and q("SELECT count(*) FROM workhub.file_basic_leases WHERE file_id=%s",(lost['fileId'],))[0][0]==1)
 # 실제 대기 대신 격리 fixture의 시각만 옮긴다. 보호 트리거는 같은 트랜잭션에서 복구한다.
 q("BEGIN;ALTER TABLE workhub.file_basic_leases DISABLE TRIGGER file_basic_leases_guard;UPDATE workhub.file_basic_leases SET issued_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 minute' WHERE file_id=%s AND state='issued';ALTER TABLE workhub.file_basic_leases ENABLE TRIGGER file_basic_leases_guard;COMMIT;",(lost['fileId'],))
 renewed=checked(svc('workhub_file_xlsx_claim',H.ADMIN,admin,lost['fileId'],lost_key))
 H.check('만료 뒤 같은 요청 번호로 새 임대 재인수',renewed['leaseToken']!=first_lease['leaseToken'] and sorted(r[0] for r in q('SELECT state FROM workhub.file_basic_leases WHERE file_id=%s',(lost['fileId'],)))==['expired','issued'])
 H.check('만료된 옛 토큰의 늦은 완료 거절',(finish(adm,lost,first_lease,result(lost_meta),lost_key).get('error') or {}).get('code')=='CONFLICT')
 recovered=checked(finish(adm,lost,renewed,result(lost_meta),lost_key))
 H.check('재인수한 토큰으로만 원래 요청 완료',recovered['state']=='ready' and q("SELECT count(*) FROM workhub.file_basic_checks WHERE file_id=%s AND outcome='ready'",(lost['fileId'],))[0][0]==1)
 class LiveClient:
  def __init__(self,up,raw):self.up,self.raw,self.downloads=up,raw,0
  def user(self,token):return H.ADMIN
  def rpc(self,name,args):return svc(name,*args.values())
  def download(self,bucket,path,maximum):
   assert bucket=='workhub-collection-files' and path==self.up['path'] and len(self.raw)<=maximum
   self.downloads+=1;return self.raw
 for label,raw,outcome,reject in [('정상 XLSX',F.RAW,'ready',None),('실행 콘텐츠 XLSX',F.package({**F.parts(),'xl/vbaProject.bin':b'not-executed'}),'rejected','FILE_ACTIVE_CONTENT')]:
  uploaded,actual=upload(adm,freshparent,raw=raw);client=LiveClient(uploaded,raw);payload=dict(memberId=admin,fileId=uploaded['fileId'],requestKey=R.key())
  verified=F.xlsx.check_file(payload,F.TOKEN,client)
  H.check(label+' 실제 서버→SQL 검사 왕복',verified['data']['state']==outcome and q('SELECT reject_code FROM workhub.file_basic_checks WHERE file_id=%s',(uploaded['fileId'],))[0][0]==reject)
  H.check(label+' 재확인은 원본 재다운로드 없음',F.xlsx.check_file(payload,F.TOKEN,client)==verified and client.downloads==1)
  if outcome=='ready':H.check('검사 전후 원본 bytes·SHA256 보존',verified['data']['file']['sha256']==hashlib.sha256(raw).hexdigest() and verified['data']['file']['bytes']==len(raw))
 with H.connect(db=I.DB) as conn:
  with conn.cursor() as cur:
   cur.execute('BEGIN')
   # 한도 차이를 검증하는 격리 fixture이며 실제 정책 이력을 바꾸는 실행문으로 제공하지 않는다.
   cur.execute('ALTER TABLE workhub.policy_versions DISABLE TRIGGER policy_versions_guard')
   cur.execute("UPDATE workhub.policy_versions SET value=value||'{\"maxFileBytes\":31457280}'::jsonb WHERE policy_key IN('file.safety','collection.file_upload')")
   cur.execute('SELECT workhub_private.xf1_effective(%s,%s),workhub_private.xf1_file_effective(%s,%s)',(school,today,school,today));e,xeff=cur.fetchone()
   H.check('기존 HWPX 30MiB 한도와 XLSX 20MiB 한도 분리',e['file']['maxFileBytes']==31457280 and xeff['file']['maxFileBytes']==20971520)
   cur.execute('ROLLBACK')
 pending,pm=upload(adm,freshparent);pending_claim=claim(adm,pending)
 stop=R.fill_json(str(HERE/'XF1-80_학교중지_양식.sql'),dict(school_id=school,approver_user_id=H.ADMIN,reason='XF1 격리 중지 회귀'))
 q(stop)
 H.check('XLSX만 중지하면 HWPX는 계속 ready',checked(adm.rpc('workhub_collection_document_readiness'))==old)
 H.check('중지 후 진행 중 XLSX 검사 완료는 차단',(finish(adm,pending,pending_claim,result(pm)).get('error') or {}).get('code')=='NOT_READY')
 H.check('중지 후 이미 완료된 요청 재확인은 보존',checked(finish(adm,x,c,result(meta),key))==finished)
 H.check('중지 후 새 XLSX 업로드 거부',code('workhub_file_prepare',admin,freshparent,dict(name='새 파일.xlsx',extension='xlsx',claimedBytes=10,claimedSha256='0'*64),R.key())!='OK')
 checked(teacher.rpc('workhub_file_access',dict(kind='submission',requestId=rid,unitId=uid,submissionId=receipt['resourceId']),submission['fileId']))
 H.check('XLSX 중지 후 기존 제출 원본은 보존·조회',R.can_read_object(H.ADMIN,submission['path']) and R.can_read_object(R.T[21],submission['path']))
 H.check('최종 XF1-02 FAIL 0',all(r[2]!='FAIL' for r in q(post)))
 for mutation,label in [("GRANT EXECUTE ON FUNCTION public.workhub_file_xlsx_claim(uuid,text,text,text) TO authenticated",'서버 권한 확대'),("ALTER TABLE workhub_private.xf1_installs DISABLE ROW LEVEL SECURITY",'설치 RLS 중지'),("ALTER TABLE workhub.file_check_profiles DROP CONSTRAINT file_check_profiles_checks_check;ALTER TABLE workhub.file_check_profiles ADD CONSTRAINT file_check_profiles_checks_check CHECK('xlsx'=ANY(checks) OR cardinality(checks)>0)",'검사 제약 약화')]:
  with H.connect(db=I.DB) as conn:
   with conn.cursor() as cur:
    cur.execute('BEGIN');cur.execute(mutation);cur.execute(post);H.check(label+' 사후 점검 훼손 검출',any(r[2]=='FAIL' for r in cur.fetchall()));cur.execute('ROLLBACK')
