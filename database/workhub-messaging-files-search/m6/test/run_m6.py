"""격리 PostgreSQL 17과 합성 소속만 사용한다. 외부 DSN과 운영 키를 받지 않는다."""
from pathlib import Path
import hashlib, json, os, re, sys

ROOT = Path(__file__).resolve().parents[4]
HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'database/workhub-deployment/integration/test'))
import run_integrated as baseline
pg = baseline.H


def sql(step):
    return next(HERE.glob(f'M6-{step}_*.sql')).read_text(encoding='utf8')


def integrated_check(previous, changes):
    # 검증된 MR1-02c 원문의 66개 단계를 보존한다. M6 단계에서 바뀐 정의와 추가분만 더한다.
    def once(text, old, new):
        if text.count(old) != 1:
            raise ValueError('MR1-02c 형식 변경 확인 필요 ' + old)
        return text.replace(old, new)

    payload = json.dumps(changes, ensure_ascii=False, separators=(',', ':'))
    body = previous.split('\n', 1)[1]
    anchor = 'AS mr(kind text,key text,attrs jsonb)),'
    body = once(body, anchor, anchor[:-2] + """
    UNION ALL SELECT 'M6-01', kind, key, attrs::text FROM jsonb_to_recordset($m6$""" + payload + """$m6$::jsonb)
         AS m6(kind text,key text,attrs jsonb)),""")
    last = "('MR1-01',65,'TD1-01 P3')"
    body = once(body, last, last + ",\n ('M6-01',66,'MR1-01 P3')")
    anchor = "WHEN s.stage = 'MR1-01' THEN"
    body = once(body, anchor, """WHEN s.stage = 'M6-01' THEN (to_regclass('workhub_private.m6_schools') IS NOT NULL)::int
                 + (to_regprocedure('public.workhub_message_search(text,jsonb,text)') IS NOT NULL)::int
              """ + anchor)
    body = once(body, "'TD1-01','MR1-01')", "'TD1-01','MR1-01','M6-01')")
    body = once(body, '66단계', '67단계').replace("'MR1-INT26-", "'M6-INT26-")
    return "-- M6-02c. MR1-02c 및 M6-01 포함. 읽기 전용 18행, 12·13 info. 실시간 정책은 MR1-02 별도 확인.\n" + body


def transfer_check(previous, changes):
    # 검증된 M6-02c 원문의 67개 단계를 보존한다. M6F 단계에서 바뀐 정의와 추가분만 더한다.
    def once(text, old, new):
        if text.count(old) != 1:
            raise ValueError('M6-02c 형식 변경 확인 필요 ' + old)
        return text.replace(old, new)

    payload = json.dumps(changes, ensure_ascii=False, separators=(',', ':'))
    body = previous.split('\n', 1)[1]
    anchor = 'AS m6(kind text,key text,attrs jsonb)),'
    body = once(body, anchor, anchor[:-2] + """
    UNION ALL SELECT 'M6F-01', kind, key, attrs::text FROM jsonb_to_recordset($m6f$""" + payload + """$m6f$::jsonb)
         AS m6f(kind text,key text,attrs jsonb)),""")
    last = "('M6-01',66,'MR1-01 P3')"
    body = once(body, last, last + ",\n ('M6F-01',67,'M6-01')")
    anchor = "WHEN s.stage = 'M6-01' THEN"
    body = once(body, anchor, """WHEN s.stage = 'M6F-01' THEN (to_regprocedure('workhub_private.m6f_active(text)') IS NOT NULL)::int
                 + (EXISTS (SELECT FROM pg_constraint WHERE conname='m6_schools_extensions_check' AND position('zip' in pg_get_constraintdef(oid))>0
                          AND conrelid=to_regclass('workhub_private.m6_schools')))::int
              """ + anchor)
    body = once(body, "'MR1-01','M6-01')", "'MR1-01','M6-01','M6F-01')")
    body = once(body, '67단계', '68단계').replace("'M6-INT26-", "'M6F-INT26-")
    return "-- M6F-02c. M6-02c 및 M6F-01 포함. 읽기 전용 18행, 12·13 info. 실시간 정책은 MR1-02 별도 확인.\n" + body


def run():
    import gen_int_05 as plan
    q, check = baseline.run, pg.check
    pg.q('create database '+baseline.DB+' owner postgres template p9_manifest', user='supabase_admin', db='postgres')
    for _, files, _ in plan.g.gm.STAGES[1:]:
        for name in files:
            baseline.apply(Path(plan.g.gm.WH)/name, name.endswith('P7-05_R1_P2_보강_별도승인.sql'))
    for _, files, _ in plan.g.T1_STAGES:
        for name in files:
            baseline.apply(Path(plan.g.T1)/name)
    for folder, prefix in [('workhub-storage-download/s1','S1-01'),('workhub-storage-download/s2','S2-01'),
                           ('workhub-storage-download/s3','S3-01'),('workhub-messaging-pilot/mp1','MP1-01'),
                           ('workhub-participation/op1','OP1-01')]:
        baseline.apply(baseline.stage_file('database/'+folder,prefix))
    def audit():
        rows=q(baseline.read(baseline.stage_file('database/workhub-participation/op1','INT-10')))
        return len(rows)==18 and all(row[2]!='FAIL' for row in rows)
    check('OP1 포함 INT-10 설치 원본 18행 정상',audit())
    # 시간표 승인까지 포함한 INT-22 체인을 원문 순서대로 설치한다.
    for stage in ('AF1-01','AF1-02','AF1-03','AF1-04','AF2-01','SP1-01','N1-01','TR1-01','TR1-02','TP1-01','TP1-02',
                  'NT1-01','CL1-01','TR2-01','KR1-01','XF1-01','KX1-01','TR3-01','HA1-01','TA1-01'):
        install, = (ROOT/'database').glob('*/*/'+stage+'_*.sql')
        baseline.apply(install)
    previous = baseline.read(baseline.stage_file('database/workhub-current/int22','INT-22'))
    def verify(full):
        rows=q(full)
        errors=[row for row in rows if row[2]!=('info' if row[0][-2:] in ('12','13') else 'ok')]
        if errors: print(errors,flush=True)
        return len(rows)==18 and not errors
    check('시간표 TA1 포함 INT-22 원본 18행 정상',verify(previous))
    for stage in ('TM1','TC1','TE1','TD1'):
        baseline.apply(baseline.stage_file('database/workhub-timetable/'+stage.lower(),stage+'-01'))
    current = baseline.read(baseline.stage_file('database/workhub-timetable/td1','INT-26'))
    check('날짜별 수업 TD1 포함 INT-26 원본 18행 정상',verify(current))
    # TW1이 포함된 통합본에서만 선택한 순서를 추가 검증한다. 원본 18행 검증도 유지한다.
    import tw1_checks
    order = os.environ.get('M6F_TEST_TW1', '')
    if order not in ('', 'before', 'after'):
        raise ValueError('TW1 검증 순서는 before 또는 after만 지정하세요.')
    active = False

    def apply_tw1(source):
        nonlocal active
        check('TW1 설치 전 전용 점검표의 오용 거부',
              any(row[2] == 'FAIL' for row in q(tw1_checks.render(source))))
        check('TW1 설치 전 함수와 권한', [row[2] for row in q(tw1_checks.timetable('00'))] == ['ok'])
        q(tw1_checks.timetable('01'))
        check('TW1 설치 후 함수와 권한', [row[2] for row in q(tw1_checks.timetable('02'))] == ['ok', 'ok'])
        check('TW1 설치 후 기존 대조표의 원문 불일치 재현',
              any(row[2] == 'FAIL' for row in q(source)))
        active = True
        check('TW1 병행 점검표 18행 일치', verify(tw1_checks.render(source)))

    def compatible(source):
        return tw1_checks.render(source) if active else source

    if order == 'before':
        apply_tw1(current)
    school, admin = q("select school_id,m.id from workhub.memberships m join workhub.accounts a on m.account_id=a.id where auth_user_id=%s", (pg.ADMIN,))[0]
    users = [f'00000000-0000-0000-0000-{9000+i:012d}' for i in range(30)]
    members = ['mr-'+uid[-4:] for uid in users]
    q("""insert into auth.users(id,email,raw_user_meta_data)
        select u::uuid,u||'@example.invalid',jsonb_build_object('full_name','합성교사'||right(u,4))
        from unnest(%s::text[]) u""", (users,), user='supabase_admin')
    q("update public.users set role='teacher',is_active=true where id=any(%s)", (users,))
    q("""insert into workhub.accounts(id,auth_user_id,legacy_user_id,legacy_link_method,legacy_linked_at,display_name,email,legacy_approval_state)
         select 'acc-'||right(id,4), id::uuid,id,'same_auth_user',now(),name,email,'approved' from public.users where id=any(%s)""", (users,))
    q("""insert into workhub.memberships(id,school_id,account_id,status,employment_type,valid_from,decided_at)
         select 'mr-'||right(u,4),%s,'acc-'||right(u,4),'active','teacher',current_date-1,now() from unnest(%s::text[]) u""", (school,users))
    q("""insert into workhub.participant_grants(school_id,membership_id,auth_user_id,scopes,active,expires_at,
         approved_by_membership_id,approval_ref,app_deploy_ref)
         select %s,'mr-'||right(u,4),u::uuid,ARRAY['messages'],true,now()+interval '1 day',%s,'격리 시험','시험 앱'
         from unnest(%s::text[]) u""",(school,admin,users))
    def rpc(name,args,uid=users[0]):
        return baseline.rpc(name,*args,uid=uid)
    config = dict(approver_user_id=pg.ADMIN,approval_ref='격리 시험',body_characters=2000,title_characters=100,recipients=60)
    enable=next((pg.W/'p3').glob('P3-04*.sql')).read_text(encoding='utf8')
    q(re.sub(r'\$json\$\n\{.*?\n\}\n\$json\$',lambda _: '$json$'+json.dumps(config)+'$json$',enable,flags=re.S))
    config = dict(approver_user_id=pg.ADMIN, approval_ref='합성 승인', max_file_bytes=31457280, max_files=15, verification_ref='합성 확인')
    enable = next((pg.W/'p3').glob('P3-05*.sql')).read_text(encoding='utf8')
    q(re.sub(r'\$json\$\n\{.*?\n\}\n\$json\$',lambda _: '$json$'+json.dumps(config)+'$json$',enable,flags=re.S))
    def configure(step, extended=False):
        script = sql(step).replace('target_school text := NULL', f"target_school text := '{school}'")
        script = script.replace('approval text := NULL', "approval text := '격리 승인'")
        script = script.replace('enable_search boolean := false','enable_search boolean := true')
        if extended:
            script = script.replace("ARRAY['hwpx'];", "ARRAY['hwpx','pdf','xlsx','png','jpg','jpeg'];")
            script = script.replace('parser_verification text := NULL', "parser_verification text := '합성 확인'")
        q(script)

    def search(query='', who=1, cursor=None, **fields):
        filters = {'text':query, 'file':'', 'sender':'', 'from':'', 'to':'', **fields}
        return rpc('workhub_message_search',[members[who],filters,cursor],users[who])

    def prepare(name, size=50, digest='1'*64, key='m6-reserve'):
        meta = dict(name=name, claimedBytes=size, claimedSha256=digest)
        return rpc('workhub_message_file_prepare',[members[0],meta,key,False])

    def readiness():
        return tuple(rpc('workhub_'+fn+'_readiness',[members[0]])['data'] for fn in ['messaging','message_file'])

    q("""
      create schema realtime authorization postgres;
      grant usage on schema realtime to authenticated,anon;
      create table realtime.messages(topic text,extension text,payload jsonb,event text,private boolean);
      alter table realtime.messages enable row level security;
      grant select,insert on realtime.messages to authenticated,anon;
      create policy fixture_select on realtime.messages for select to authenticated,anon using(true);
      create policy fixture_insert on realtime.messages for insert to authenticated,anon with check(true);
      create function realtime.topic() returns text language sql as $$select current_setting('realtime.topic',true)$$;
      create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$
        insert into realtime.messages values ($3,'broadcast',$1,$2,$4)
      $$;
      revoke all on function realtime.send(jsonb,text,text,boolean) from public;
    """)
    mr1 = ROOT/'database/workhub-messaging-realtime/mr1'
    baseline.apply(next(mr1.glob('MR1-01_*.sql')))
    source = baseline.read(mr1/'MR1-02c_integrated.sql')
    check('기존 메신저 실시간 수신과 시간표 포함 통합 점검', verify(compatible(source)))

    def capture():
        return {(kind, key):value for kind, key, value, _ in q(plan.g.gm.CATALOG_SQL)}

    original=readiness()
    legacy=prepare('원래.hwpx',key='m6-legacy')
    check('기존 첨부 예약',legacy['ok'])
    before = capture()
    q(sql('00'))
    q(sql('01'))
    after = capture()
    check('기존 객체 누락 없음', before.keys() <= after.keys())
    changed = sorted(k for k in after if k not in before or before[k] != after[k])
    check('메신저 외 객체·권한 변경 없음', all(key.startswith((
        'workhub_private.m6_', 'workhub_private.p3_', 'public.workhub_message_search(',
        'workhub.message_files.', 'workhub.messages.messages_m6_', 'workhub.messages_m6_'))
        for _, key in changed))
    delta = [dict(kind=k,key=name,attrs=after[(k,name)]) for k,name in changed]
    integrated = integrated_check(source, delta)
    check('M6 통합 점검 18행 정상', verify(compatible(integrated)) and 'M6-01' in q(compatible(integrated))[0][3])
    target=HERE/'M6-02c_integrated.sql'
    if os.environ.get('M6_CREATE_CHECK')=='1' and not target.exists():
        with target.open('x',encoding='utf8',newline='\n') as output:
            output.write(integrated)
    check('M6 통합 점검 원문과 격리 DB 재생성 일치', target.read_text(encoding='utf8')==integrated)
    check('설치 직후 비활성·기존 응답 동일',q(sql('02'))==[(0,0)] and readiness()==original)
    check('이전 예약 동일 복구',prepare('원래.hwpx',key='m6-legacy')==legacy)
    check('승인 전 검색·추가 첨부 차단',search('시험')['error']['code']=='NOT_READY' and not prepare('가.pdf')['ok'])
    for step in ('00','01','03','80'):
        try:
            q(sql(step))
        except pg.psycopg2.Error:
            check('중복 설치 또는 빈 승인 양식 거부 '+step,True)
        else:
            raise AssertionError(step)
    configure('03')
    check('검색 단독 승인',readiness()[0]['search']=='message_search_v1' and readiness()[1]==original[1])
    targets=rpc('workhub_message_recipients',[members[0],'',None])['data']['items']
    recipient=next(r for r in targets if r['memberId']==members[1])

    def send(body,key,files=()):
        cmd=dict(kind='start',mode='direct',recipients=[dict(memberId=recipient['memberId'],expectedVersion=recipient['version'])],
                 title='',body=body,attachmentIds=list(files))
        return rpc('workhub_message_mutate',[members[0],cmd,key,False])

    for i in range(55):
        result=send('회의   자료 '+('최초%_기록' if i==0 else str(i)),f'm6-direct-{i}')
        assert result['ok'],result
    first=search('회의 자료')['data']
    page=search('회의 자료',cursor=first['nextCursor'])['data']
    check('최근순 두 쪽 24개, 중복 없음',[h['message']['sequence'] for h in first['items']+page['items']]==list(range(55,31,-1)))
    check('다른 조건의 커서 거부',search('다른말',cursor=first['nextCursor'])['error']['code']=='INVALID_INPUT')
    check('참여하지 않은 교사의 결과 없음',search('회의',who=2)['data']==dict(items=[],nextCursor=None))
    try:
        spoof=rpc('workhub_message_search',[members[1],{},None],users[2])
    except pg.psycopg2.Error as exc:
        assert 'FORBIDDEN' in str(exc),exc
        spoof=None
    check('남의 소속 사용 차단',spoof is None)
    check('조건·날짜 오류 차단',all(r['error']['code']=='INVALID_INPUT' for r in
          [search(),search(file='exe'),search(to='2026-02-30'),search(**{'from':'2026-12-02','to':'2026-12-01'})]))
    day=q("select (created_at at time zone 'Asia/Seoul')::date::text from workhub.messages where sequence=1")[0][0]
    old=search('%_',sender='9000',**{'from':day,'to':day})['data']['items']
    check('한국 날짜·보낸 사람·특수문자 그대로 검색',len(old)==1 and old[0]['message']['sequence']==1)
    tid=old[0]['thread']['id']
    detail=rpc('workhub_message_get',[members[1],tid,old[0]['before']],users[1])['data']
    check('50개 이전 원문 바로 열기·미읽음 유지',detail['items']==[old[0]['message']] and detail['thread']['unreadCount']==55)
    # 합성 대화에만 한국 자정 직전·직후를 고정한다. 같은 시각 13건은 ID 순서로 두 쪽에 걸친다.
    q("""insert into workhub.messages(id,school_id,thread_id,sequence,sender_membership_id,sender_account_id,
                               sender_name,body,request_key,created_at)
         select 'm6-day-'||n,school_id,thread_id,55+n,sender_membership_id,sender_account_id,sender_name,
                '경계 시각','m6-day-'||n,case when n=1 then timestamptz '2026-01-31 14:59:59+00'
                                        else timestamptz '2026-01-31 15:00:00+00' end
         from workhub.messages cross join generate_series(1,14) n where thread_id=%s and sequence=1""",(tid,))
    q('update workhub.message_threads set latest_sequence=69, version=version+1 where id=%s',(tid,))
    dates={'from':'2026-02-01','to':'2026-02-01'}
    today=search('경계',**dates)['data']
    earlier=search('경계',to='2026-01-31')['data']
    following=search('경계',cursor=today['nextCursor'],**dates)['data']
    check('한국 자정 전후 분리',len(earlier['items'])==1 and earlier['items'][0]['message']['sequence']==56)
    check('같은 시각 13건도 페이지 중복·누락 없음',following['nextCursor'] is None and
          sorted(r['message']['sequence'] for r in today['items']+following['items'])==list(range(57,70)))
    check('같은 대화 참여자끼리도 검색 커서 공유 불가',
          search('경계',who=0,cursor=today['nextCursor'],**dates)['error']['code']=='INVALID_INPUT')
    configure('03',True)
    check('추가 형식 승인',q(sql('02'))==[(1,1)] and readiness()[1]['formats']=='message_files_v2')
    check('미지원·경로·초과 차단',not prepare('가.exe')['ok'] and not prepare('../가.png')['ok']
          and not prepare('가.pdf',20971521)['ok'])
    for ext in ['pdf','xlsx','jpg','jpeg']:
        item=prepare('가.'+ext.upper(),key='m6-format-'+ext)['data']
        check('확장자별 경로 '+ext,item['path'].endswith('/original.'+ext))
    # 저장소는 합성 객체 메타데이터만 다룬다. 검사기의 실제 파일 판독은 서버 단위 검사에서 검증한다.
    from io import BytesIO
    from PIL import Image
    from contextlib import closing
    buf=BytesIO()
    Image.new('RGB',(2,2)).save(buf,'PNG')
    size=buf.tell()
    digest=hashlib.sha256(buf.getvalue()).hexdigest()
    item=prepare('현장학습.PNG',size,digest)['data']
    with closing(pg.connect(db=baseline.DB)) as conn, conn.cursor() as cur:
        cur.execute('set role authenticated')
        cur.execute("select set_config('request.jwt.claim.sub',%s,false),set_config('storage.operation','storage.object.upload',false)",(users[0],))
        cur.execute("""insert into storage.objects(bucket_id,name,owner,owner_id,metadata)
                       values (%s,%s,%s::uuid,%s,%s::jsonb)""",
                    (item['bucket'],item['path'],users[0],users[0],json.dumps(dict(size=size))))
        conn.commit()
    key='m6-file-complete'
    fid=item['fileId']
    check('기존 저장소 경로·정책으로 업로드 완료',rpc('workhub_message_file_complete',[members[0],fid,key])['data']['state']=='pending_basic')
    args=(users[0],members[0],fid,key)
    lease=baseline.rpc('workhub_message_file_basic_claim',*args,role='service_role')['data']

    def finish(profile):
        payload=dict(profile=profile,accepted=True,actualBytes=size,actualSha256=digest,reasonCode=None)
        return baseline.rpc('workhub_message_file_basic_finish',*args,lease['leaseToken'],lease['storageObjectId'],payload,role='service_role')

    check('다른 검사 형식으로 확정 불가',finish('hwpx_basic_v1')['error']['code']=='INVALID_INPUT')
    verified=finish('image_structure_v1')
    check('이미지 검사 완료와 동일 요청 복구',verified['data']['state']=='ready' and finish('image_structure_v1')==verified)
    configure('80')
    check('해제 직후 미발송 파일 보내기 차단',not send('안내','m6-stop',[fid])['ok'])
    configure('03',True)
    check('첨부 발송',send('안내','m6-photo',[fid])['ok'])
    hits=search('현장학습',file='image')['data']['items']
    check('첨부 파일명·유형 일치',len(hits)==1 and hits[0]['message']['attachments']==[verified['data']['file']]
          and not search('현장학습',file='pdf')['data']['items'])
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=len(users)) as pool:
        counts=list(pool.map(lambda i: len(search('현장학습',who=i)['data']['items']),range(len(users))))
    check('교사 30명 별도 세션 동시 검색·참여한 두 명만 결과 수신',counts==[1,1]+[0]*28)
    mid=hits[0]['message']['id']

    def access(i):
        return rpc('workhub_message_file_access',[members[i],tid,mid,fid],users[i])

    check('참여자만 첨부 접근',access(1)['ok'] and not access(2)['ok'])
    # M6 설치 후의 원장과 정책을 유지한 채 범용 첨부만 추가한다.
    def transfer(step):
        return next(HERE.glob(f'M6F-{step}_*.sql')).read_text(encoding='utf8')

    def approval(step, extensions=()):
        script=transfer(step).replace('target_school text := NULL',f"target_school text := '{school}'")
        script=script.replace('approval text := NULL',"approval text := '분리 승인'").replace(
            'parser_verification text := NULL',"parser_verification text := '형식 검증'")
        script=script.replace('enable_search boolean := false','enable_search boolean := true')
        script=script.replace("formats text[] := ARRAY['hwpx'];","formats text[] := ARRAY["+','.join(map(repr,extensions))+"];")
        q(script)

    before=capture()
    old_state=readiness()
    q(transfer('00'))
    q(transfer('01'))
    check('범용 설치 직후 승인 전 응답 유지',q(transfer('02'))==[(0,)] and readiness()==old_state)
    check('승인 전 새 형식 거부',not prepare('사진.gif',key='photo')['ok'])
    after=capture()
    delta=[dict(kind=k,key=name,attrs=after[(k,name)]) for k,name in sorted(after) if before.get((k,name))!=after[(k,name)]]
    check('기존 권한과 메신저 외 정의 보존',before.keys()<=after.keys() and all(
        r['key'].startswith(('workhub_private.m6','workhub_private.p3_','public.workhub_message_search(')) for r in delta))
    integrated=transfer_check(integrated,delta)
    check('M6F 포함 통합 점검',verify(compatible(integrated)) and 'M6F-01' in q(compatible(integrated))[0][3])
    target=HERE/'M6F-02c_integrated.sql'
    if os.environ.get('M6F_CREATE_CHECK')=='1' and not target.exists():
        with target.open('x',encoding='utf8',newline='\n') as output:
            output.write(integrated)
    check('범용 통합 점검 원문과 재생성 일치',target.read_text(encoding='utf8')==integrated)
    for step in ('00','01','03','80'):
        try:
            q(transfer(step))
        except pg.psycopg2.Error:
            check('범용 중복 또는 빈 승인 거부 '+step,True)
        else:
            raise AssertionError(step)
    for invalid in [['hwpx','zip'],['hwpx','exe'],['hwpx','txt','txt']]:
        try:
            approval('03',invalid)
        except pg.psycopg2.Error:
            check('잘못된 승인 차단 '+invalid[-1],True)
        else:
            raise AssertionError(invalid)
    spec=json.loads((ROOT/'apps/main/api/messages/_assets/message-formats.json').read_text(encoding='utf8'))
    approval('03',spec['formats'])
    search_state,files_state=readiness()
    check('범용과 검색 준비 응답',search_state['search']=='message_search_v2' and files_state['formats']=='message_files_v3'
          and files_state['policy']['extensions']==list(spec['formats']) and files_state['policy']['maxFiles']==spec['maxFiles']
          and files_state['maxTotalBytes']==spec['maxTotalBytes'] and q(transfer('02'))==[(1,)])
    for ext,profile in spec['formats'].items():
        res=prepare('업무.'+ext.upper(),key='transfer-'+ext)
        assert res['data']['path'].endswith('/original.'+ext),res
        assert q('select workhub_private.m6_profile(%s)',('업무.'+ext,))[0][0]==profile
    check('앱과 SQL의 전체 형식·경로·검사 방식 일치',True)
    check('이중 확장자·실행·매크로·크기 초과 거부',all(not prepare(name,n,key='illegal')['ok'] for name,n in
          [('업무.bat.txt',3),('안내.exe',12),('서식.xlsm',8),('자료.docx',20971521),('촬영.mp4',31457281)]))
    check('기존 메시지 원본 접근 보존',access(1)['ok'] and not access(2)['ok'])
    def verified_file(index,ext,size):
        # 저장소 모형에서 실제 바이트는 보관하지 않는다. 크기 경계는 서버 확정 메타데이터로 검증한다.
        key='batch-'+str(index)
        item=prepare(f'보충자료{index}.{ext}',size,digest,key)['data']
        with closing(pg.connect(db=baseline.DB)) as conn,conn.cursor() as cur:
            cur.execute('set role authenticated')
            cur.execute("select set_config('request.jwt.claim.sub',%s,false),set_config('storage.operation','storage.object.upload',false)",(users[0],))
            cur.execute("insert into storage.objects(bucket_id,name,owner,owner_id,metadata) values (%s,%s,%s::uuid,%s,%s::jsonb)",
                        (item['bucket'],item['path'],users[0],users[0],json.dumps(dict(size=size))))
            conn.commit()
        file_id=item['fileId']
        assert rpc('workhub_message_file_complete',[members[0],file_id,key])['data']['state']=='pending_basic'
        args=(users[0],members[0],file_id,key)
        lease=baseline.rpc('workhub_message_file_basic_claim',*args,role='service_role')['data']
        payload=dict(profile=spec['formats'][ext],accepted=True,actualBytes=size,actualSha256=digest,reasonCode=None)
        result=baseline.rpc('workhub_message_file_basic_finish',*args,lease['leaseToken'],lease['storageObjectId'],payload,role='service_role')
        assert result['data']['state']=='ready',result
        return file_id
    batch=[verified_file(n,'mp4',31457280) for n in range(7)]
    batch += [verified_file(n,ext,5242880) for n,ext in enumerate(('txt','docx','hwp','zip'),7)]
    many=batch[:5]+batch[7:]+[verified_file(n,'txt',5242880) for n in (11,12)]
    check('11개 180MiB 개수 초과 거절',send('합성','many',many)['error']['code']=='INVALID_INPUT')
    check('7개 210MiB 합계 초과 거절',send('합성','large',batch[:7])['error']['code']=='INVALID_INPUT')
    check('10개 200MiB 정확한 경계와 거절 뒤 재사용',send('합성','limit-ok',batch[:6]+batch[7:])['ok'])
    check('문서·미디어·압축 검색',all(len(search('보충자료',file=kind)['data']['items'])==1 for kind in ['office','media','zip']))
    approval('80')
    # 80은 현재 승인 목록에서 범용 형식만 제거한다. 새 승인에서 바뀐 PDF·XLSX 표시 순서도 유지한다.
    retained=['hwpx','xlsx','pdf','png','jpg','jpeg']
    former=old_state[1]
    expected=dict(former,policy=dict(former['policy'],extensions=retained))
    check('범용 해제 후 기존 한도와 승인 순서·검색 보존',readiness()==(old_state[0],expected))
    check('범용 해제 후 미발송 영상 첨부 차단',not send('중지','stopped',[batch[6]])['ok'])
    check('범용 해제 후 기존 발송 원문 보존',len(search('보충자료')['data']['items'][0]['message']['attachments'])==10)
    q('update workhub.participant_grants set active=false where membership_id=%s',(members[1],))
    try:
        result=search('현장학습')
    except pg.psycopg2.Error as exc:
        assert 'FORBIDDEN' in str(exc),exc
        result=None
    check('교직원 참여 종료 즉시 검색 차단',result is None)
    configure('80')
    check('해제 후 기존 첨부 보존·검색과 새 업로드 중지',access(0)['ok'] and readiness()==original
          and not search('안내',who=0)['ok'] and not prepare('나.png',key='m6-disabled')['ok'])
    if order == 'after':
        apply_tw1(integrated)
    check('해제 후 실시간·시간표 포함 통합 재점검',verify(compatible(integrated)))
    with closing(pg.connect(db=baseline.DB)) as conn,conn.cursor() as cursor:
        cursor.execute('BEGIN')
        cursor.execute('GRANT EXECUTE ON FUNCTION public.workhub_message_search(text,jsonb,text) TO anon')
        cursor.execute(compatible(integrated))
        check('통합 점검에서 검색 권한 변조 탐지',any(row[2]=='FAIL' for row in cursor.fetchall()))
        cursor.execute('ROLLBACK')


if __name__ == '__main__':
    pg.tests = run
    pg.main()
