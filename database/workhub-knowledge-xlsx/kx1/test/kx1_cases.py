"""KX1 실제 SQL과 추출 서버를 localhost 합성 자료로 왕복한다."""
import hashlib
import json
from pathlib import Path
import sys
import uuid

HERE=Path(__file__).resolve().parents[1]
ROOT=HERE.parents[2]


def configure(integration):
    global I,H,q
    I=integration;H=I.H;q=I.run


def install_and_check():
    import notification_cases as N
    R=N.R
    sys.path.insert(0,str(ROOT/'tests'))
    from test_knowledge_xlsx import sample
    from _knowledge_import import run as extract, basic
    school,member=q('SELECT m.school_id,m.id FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id WHERE a.auth_user_id=%s ORDER BY m.id LIMIT 1',(H.ADMIN,))[0]
    def key():return 'kx1-'+uuid.uuid4().hex
    def checked(value):
        if not isinstance(value,dict) or 'error' in value:raise AssertionError(value)
        return value['data']
    def rpc(name,*args,uid=H.ADMIN):return I.rpc(name,member,*args,uid=uid)
    install=(HERE/'KX1-01_학교자료_엑셀_비활성설치.sql').read_text('utf-8')
    pre=(HERE/'KX1-00_전후점검.sql').read_text('utf-8')
    post=(HERE/'KX1-02_사후점검.sql').read_text('utf-8')
    before=q(pre)
    # 승인된 원본과 다른 함수·제약은 교체를 시도하지 않는다.
    for mutation in ('function','constraint'):
        with H.connect(db=I.DB) as connection:
            with connection.cursor() as cur:
                cur.execute('BEGIN')
                if mutation=='function':
                    cur.execute("SELECT pg_get_functiondef('workhub_private.p4_kprepare(workhub_private.actor_context,jsonb,text,boolean)'::regprocedure)")
                    cur.execute(cur.fetchone()[0].replace('BEGIN','BEGIN\n -- KX1 변조',1))
                else:
                    cur.execute("ALTER TABLE workhub.knowledge_files DROP CONSTRAINT knowledge_files_name_check; ALTER TABLE workhub.knowledge_files ADD CONSTRAINT knowledge_files_name_check CHECK(length(name)>0)")
                cur.execute('SAVEPOINT guard')
                try:cur.execute(install);raise AssertionError('변조 설치 허용')
                except H.psycopg2.Error as error:H.check('KX1 '+mutation+' 변조 설치 차단','불일치' in str(error))
                cur.execute('ROLLBACK TO guard')
                cur.execute("SELECT to_regclass('workhub_private.kx1_installs')")
                H.check('KX1 '+mutation+' 실패는 설치 기록 없음',cur.fetchone()[0] is None)
                cur.execute('ROLLBACK')
    q(install)
    print('KX1_CONSTRAINTS',q("SELECT conname,md5(pg_get_constraintdef(oid)) FROM pg_constraint WHERE (conrelid='workhub.knowledge_files'::regclass AND conname IN('knowledge_files_name_check','knowledge_files_path_check')) OR (conrelid='workhub.knowledge_extractions'::regclass AND conname='knowledge_extractions_profile_check') ORDER BY conname"),flush=True)
    H.check('KX1 기존 회원·원본·판·정책·RLS 보존',[r for r in q(pre) if r[0].startswith('F')]==[r for r in before if r[0].startswith('F')])
    H.check('KX1 비활성 설치 사후 점검 8행 FAIL 0',len(q(post))==8 and all(r[2]!='FAIL' for r in q(post)))
    for no,mutation in [('06',"ALTER TABLE workhub.knowledge_files DROP CONSTRAINT knowledge_files_name_check; ALTER TABLE workhub.knowledge_files ADD CONSTRAINT knowledge_files_name_check CHECK(true)"),('07',"ALTER TABLE workhub_private.kx1_installs DISABLE TRIGGER kx1_install_immutable"),('02',"ALTER FUNCTION workhub_private.kx1_ready(text) SECURITY INVOKER")]:
        with H.connect(db=I.DB) as connection:
            with connection.cursor() as cur:
                cur.execute('BEGIN');cur.execute(mutation);cur.execute(post)
                H.check('KX1 사후점검 '+no+' 훼손 검출',next(row for row in cur.fetchall() if row[0]==no)[2]=='FAIL');cur.execute('ROLLBACK')
    H.check('KX1 설치만으로 켜진 학교 없음',q('SELECT count(*) FROM workhub_private.kx1_school_activations')[0][0]==0)
    for module in ('knowledge','knowledge_import'):
        q("INSERT INTO workhub.module_activations(school_id,module,state,approved_by_membership_id,approval_ref) VALUES(%s,%s,'active',%s,'KX1 합성 시험') ON CONFLICT(school_id,module) DO UPDATE SET state='active'",(school,module,member))
    q("INSERT INTO workhub.knowledge_import_policies(school_id,max_file_bytes,verification_ref,approved_by_membership_id,approval_ref) VALUES(%s,20971520,'KX1 합성 배포',%s,'합성 승인') ON CONFLICT(school_id) DO NOTHING",(school,member))
    old=checked(rpc('workhub_knowledge_import_readiness'))
    H.check('KX1 미활성은 HWPX만 노출',checked(rpc('workhub_knowledge_document_readiness'))=={**old,'extensions':['hwpx']})
    raw=sample(); metadata=dict(name='학교 매뉴얼.xlsx',bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
    H.check('KX1 비활성 XLSX 예약 거부',rpc('workhub_knowledge_file_prepare',metadata,key()).get('error',{}).get('code')=='NOT_READY')
    activation=R.fill_json(str(HERE/'KX1-03_학교활성화_양식.sql'),dict(school_id=school,approver_user_id=H.ADMIN,approval_ref='KX1 격리 합성 승인',deployment_ref='합성 추출 API'))
    q(activation)
    H.check('KX1 활성화 후 HWPX·XLSX만 준비',checked(rpc('workhub_knowledge_document_readiness'))=={**old,'extensions':['hwpx','xlsx']})
    H.check('KX1 기존 readiness 응답 보존',checked(rpc('workhub_knowledge_import_readiness'))==old)
    H.check('KX1 질문형 양식 공통 helper는 XLSX 거부',q('SELECT workhub_private.p4_file_claim_ok(%s::jsonb)',(json.dumps(metadata),))[0][0] is False)
    # 앱의 prepare → JWT Storage upload → 실제 Python 추출 → service finish 경로.
    request=key(); prepared=checked(rpc('workhub_knowledge_file_prepare',metadata,request))
    H.check('KX1 XLSX 원본 전용 경로',prepared['path']==school+'/'+member+'/'+prepared['fileId']+'/original.xlsx')
    c=R.storage_conn(H.ADMIN,R.UP)
    status=R.err(c,"INSERT INTO storage.objects(bucket_id,name,owner,owner_id,metadata) VALUES('workhub-knowledge-files',%s,%s::uuid,%s,%s::jsonb)",(prepared['path'],H.ADMIN,H.ADMIN,json.dumps({'size':len(raw)})))
    c.close();H.check('KX1 기존 Storage 업로드 RLS로 XLSX 업로드',status=='OK')
    class Client:
        def __init__(self):self.calls=[];self.lose=False
        def user(self,token):return H.ADMIN
        def rpc(self,name,args):
            self.calls.append((name,args))
            out=I.rpc(name,*args.values(),role='service_role',uid=None)
            if self.lose and name.endswith('_finish'):raise basic.CheckError('RESULT_UNKNOWN')
            return out
        def download(self,bucket,path,maximum):
            assert bucket=='workhub-knowledge-files' and path==prepared['path'] and maximum==len(raw)
            return raw
    client=Client();payload=dict(memberId=member,fileId=prepared['fileId'],requestKey=key())
    client.lose=True
    try:extract(payload,'Bearer '+'a'*30,client);raise AssertionError('유실 응답 성공 처리')
    except basic.CheckError as error:H.check('KX1 finish 응답 유실은 RESULT_UNKNOWN',error.code=='RESULT_UNKNOWN')
    client.lose=False;result=checked(extract(payload,'Bearer '+'a'*30,client))
    H.check('KX1 실제 서버 XLSX 프로필·값·누락 확정',result['extraction']['profile']=='xlsx_text_v1' and '학교 규정\n원문' in result['extraction']['blocks'][0]['text'] and result['extraction']['omissions']['uncachedFormulas']==1)
    H.check('KX1 재시도는 완료 결과 한 건 유지',q('SELECT count(*) FROM workhub.knowledge_extractions WHERE file_id=%s',(prepared['fileId'],))[0][0]==1 and client.calls[-1][0].endswith('_claim'))
    bad=json.loads(json.dumps(result));bad['extraction']['omittedObjects']=0
    H.check('KX1 누락 개수 혼입 거부',not q('SELECT workhub_private.p4_kresult_ok(%s::jsonb,f) FROM workhub.knowledge_files f WHERE id=%s',(json.dumps(bad,ensure_ascii=False),prepared['fileId']))[0][0])
    bad=json.loads(json.dumps(result));bad['extraction']['profile']='hwpx_text_v1'
    H.check('KX1 HWPX 프로필 혼입 거부',not q('SELECT workhub_private.p4_kresult_ok(%s::jsonb,f) FROM workhub.knowledge_files f WHERE id=%s',(json.dumps(bad),prepared['fileId']))[0][0])
    input=dict(title='KX1 매뉴얼 합성',kind='school_guide',body='\n\n'.join(b['text'] for b in result['extraction']['blocks']),locator='학교 매뉴얼.xlsx / 시험 A1:C1',effectiveFrom=q("SELECT workhub_private.today_in('Asia/Seoul')")[0][0].isoformat(),effectiveThrough='')
    command=dict(fileId=prepared['fileId'],fileVersion=1,extractionSha256=result['extraction']['extractionSha256'],input=input)
    receipt=checked(rpc('workhub_knowledge_import_commit',command,key()))
    H.check('KX1 자료는 게시하지 않고 초안으로 생성',q('SELECT status,body FROM workhub.knowledge_sources WHERE id=%s',(receipt['id'],))[0]==('draft',input['body']))
    access=checked(rpc('workhub_knowledge_original_access',receipt['id'],1))
    H.check('KX1 기존 판 원본 조회로 XLSX 경로·해시 반환',access['path']==prepared['path'] and access['sha256']==metadata['sha256'])
    c=R.storage_conn(H.ADMIN,R.GET); visible=R.call(c,"SELECT count(*) FROM storage.objects WHERE bucket_id='workhub-knowledge-files' AND name=%s",(prepared['path'],));c.close()
    H.check('KX1 원본 소유자 다운로드 RLS 허용',visible==1)
    c=R.storage_conn(R.T[21],R.GET); visible=R.call(c,"SELECT count(*) FROM storage.objects WHERE bucket_id='workhub-knowledge-files' AND name=%s",(prepared['path'],));c.close()
    H.check('KX1 다른 교사에게 미게시 원본 비공개',visible==0)
    try:
        stranger=I.rpc('workhub_knowledge_file_extract_claim',R.T[21],R.M[21],prepared['fileId'],key(),role='service_role',uid=None)
        denied=stranger.get('error',{}).get('code') in ('FORBIDDEN','NOT_FOUND')
    except H.psycopg2.Error as error:denied='FORBIDDEN' in str(error) or 'NOT_FOUND' in str(error)
    H.check('KX1 남의 원본 서버 추출 거부',denied)
    # 기존 HWPX 결과는 동일 validator로 계속 통과한다.
    hmeta={**metadata,'name':'기존 규정.hwpx'}
    hf=checked(rpc('workhub_knowledge_file_prepare',hmeta,key()))
    H.check('KX1 뒤에도 HWPX 경로 보존',hf['path'].endswith('/original.hwpx'))
    stop=R.fill_json(str(HERE/'KX1-80_엑셀가져오기_중지양식.sql'),dict(school_id=school,approver_user_id=H.ADMIN,stop_ref='격리 시험 종료'))
    q(stop)
    H.check('KX1 중지 후 새 XLSX 차단',rpc('workhub_knowledge_file_prepare',metadata,key()).get('error',{}).get('code')=='NOT_READY')
    H.check('KX1 중지 뒤 기존 원본 접근·완료 결과·HWPX 보존',checked(rpc('workhub_knowledge_original_access',receipt['id'],1))==access and checked(extract(payload,'Bearer '+'a'*30,client))==result and checked(rpc('workhub_knowledge_import_readiness'))==old)
    H.check('KX1 활성화 뒤 사후점검 FAIL 0',all(r[2]!='FAIL' for r in q(post)))
    print('KX1 핵심 왕복 완료',flush=True)
