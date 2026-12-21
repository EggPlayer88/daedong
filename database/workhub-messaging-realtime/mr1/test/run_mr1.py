"""별도 로컬 PostgreSQL 17에서 OP1 일반 교사 30명과 MR1을 검증한다. Auth와 Realtime은 로컬 대역을 쓴다."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from contextlib import ExitStack, closing
import json, os, re, sys, threading, time

ROOT = Path(__file__).resolve().parents[4]
HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'database/workhub-deployment/integration/test'))
os.environ['WORKHUB_DEPLOYMENT_TEST_PORT'] = os.environ.get('MR1_TEST_PORT', '55781')
import run_integrated as baseline
pg = baseline.H

def sql(step):
    return next(HERE.glob(f'MR1-{step}_*.sql')).read_text(encoding='utf8')

def integrated_check(current, payload):
    # INT-26 원문에서 점검 기준과 설치 여부 판정만 확장한다. 기존 객체는 예외로 빼지 않는다.
    def once(text, old, new):
        if text.count(old) != 1:
            raise ValueError('INT-26 형식 변경 확인 필요 ' + old)
        return text.replace(old, new)

    body = current.split('\n', 1)[1]
    end = 'JOIN attrs ON id=(r->>3)::integer),'
    body = once(body, end, end[:-2] + """
    UNION ALL SELECT 'MR1-01', kind, key, attrs::text FROM jsonb_to_recordset($mr1$""" + payload + """$mr1$::jsonb)
         AS mr(kind text,key text,attrs jsonb)),""")
    last = "('TD1-01',64,'TE1-01')"
    body = once(body, last, last + ",\n ('MR1-01',65,'TD1-01 P3')")
    anchor = "WHEN s.stage = 'TD1-01' THEN"
    body = once(body, anchor, """WHEN s.stage = 'MR1-01' THEN (to_regclass('workhub_private.mr1_receivers') IS NOT NULL)::int
                 + (to_regprocedure('public.workhub_message_stream(text)') IS NOT NULL)::int
              """ + anchor)
    body = once(body, "'TE1-01','TD1-01')", "'TE1-01','TD1-01','MR1-01')")
    body = once(body, '65단계', '66단계').replace("'INT-26-", "'MR1-INT26-")
    return "-- MR1-02c. INT-26 및 MR1-01 포함. 읽기 전용 18행, 12·13 info. Realtime 정책은 MR1-02로 확인한다.\n" + body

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
    check('사전 점검 통과',all(q(sql('00').split(';')[0])[0]))
    def capture():
        return {(kind,key):value for kind,key,value,_ in q(plan.g.gm.CATALOG_SQL)}
    before = capture()
    q(sql('01'))
    after = capture()
    check('기존 카탈로그의 모든 객체와 권한 보존',all(after.get(key)==value for key,value in before.items()))
    additions=sorted(set(after)-set(before))
    check('새 수신 객체 20개만 추가',len(additions)==20 and all(
        key.startswith(('workhub_private.mr1_', 'workhub.outbox.mr1_', 'public.workhub_message_can_listen(',
                        'public.workhub_message_stream(')) for _,key in additions))
    # 기존 MR1-02b의 검증된 원문·권한과 동일한 개체만 새 점검에 추가한다.
    delta = [dict(kind=k,key=name,attrs=after[(k,name)]) for k,name in additions]
    payload = json.dumps(delta,ensure_ascii=False,separators=(',',':'))
    check('기존 MR1-02b와 신규 원문·권한 일치',sql('02b').split('$mr1$')[1]==payload)
    integrated = integrated_check(current, payload)
    check('INT-26 및 MR1 통합 점검 18행 정상',verify(integrated))
    check('통합 점검에 TD1과 MR1 모두 표시',all(stage in q(integrated)[0][3] for stage in ('TD1-01','MR1-01')))
    target=HERE/'MR1-02c_integrated.sql'
    if os.environ.get('MR1_CREATE_CHECK')=='1':
        with target.open('x',encoding='utf8',newline='\n') as output:output.write(integrated)
    check('통합 점검 원문 재생성 일치',target.read_text(encoding='utf8')==integrated)
    for label,statement in [('수신 권한','GRANT EXECUTE ON FUNCTION public.workhub_message_stream(text) TO anon'),
                            ('날짜별 수업 반영 권한','GRANT EXECUTE ON FUNCTION public.workhub_timetable_dated_commit(text,text,boolean) TO anon'),
                            ('기존 시간표 권한','GRANT EXECUTE ON FUNCTION workhub_private.ta1_input(jsonb) TO authenticated')]:
        with closing(pg.connect(db=baseline.DB)) as conn,conn.cursor() as cursor:
            cursor.execute('BEGIN')
            cursor.execute(statement)
            cursor.execute(integrated)
            check('통합 점검의 '+label+' 변경 감지',any(row[2]=='FAIL' for row in cursor.fetchall()))
            cursor.execute('ROLLBACK')
    check('설치 검증 및 초기 비활성',q(sql('02'))[0]==(True,True,True,True,True,True,0))
    def stream(i):
        return rpc('workhub_message_stream',(members[i],),uid=users[i])
    check('활성화 전 수신 정보 없음',stream(0) is None)
    for step in ('03','80'):
        try: q(sql(step))
        except pg.psycopg2.Error: pass
        else: raise AssertionError('빈 승인 양식 실행')
    register=sql('03').replace('school text:=NULL','school text:=%s').replace('members text[]:=NULL','members text[]:=%s').replace('reason text:=NULL',"reason text:='격리 시험'")
    q(register,(school,members))
    check('다른 사용자의 대화 요약은 반환하지 않음',rpc('workhub_message_stream',(members[1],)) is None)
    with ExitStack() as stack:
        clients=[stack.enter_context(closing(pg.connect(user='authenticator',db=baseline.DB))) for _ in users]
        cursors=[c.cursor() for c in clients]
        for i,c in enumerate(cursors):
            c.execute('set role authenticated')
            c.execute("select set_config('request.jwt.claim.sub',%s,false)",(users[i],))
        def snapshot(i):
            c=cursors[i]
            c.execute("select public.workhub_message_stream(%s)",(members[i],))
            return c.fetchone()[0]['data']
        with ThreadPoolExecutor(max_workers=30) as pool:
            topics=[r['topic'] for r in pool.map(snapshot,range(30))]
            check('30개 독립 로그인과 서로 다른 비공개 채널',len(set(topics))==30)
            recipients=rpc('workhub_message_recipients',(members[0],'',None))['data']['items']
            targets=sorted([dict(memberId=r['memberId'],expectedVersion=r['version']) for r in recipients if r['memberId'] in members[1:]],key=lambda r:r['memberId'])
            assert len(targets)==29
            def send(key,group=True):
                command=dict(kind='start',mode='group' if group else 'direct',title='교직원 안내' if group else '',
                    recipients=targets if group else targets[:1],body='가상 안내 본문',attachmentIds=[])
                result=rpc('workhub_message_mutate',(members[0],json.dumps(command),key,False))
                assert result.get('ok'),result
                return result['data']
            sent=send('mr-synthetic-group-001')
            check('발송 재시도 시 원래 접수증',sent==send('mr-synthetic-group-001'))
            signals=q('select topic,event,payload,private from realtime.messages')
            check('자신 제외 29명에게 빈 신호만 정확히 한 번',len(signals)==29 and {r[0] for r in signals}==set(topics[1:]) and all(r[1:]==('changed',{},True) for r in signals))
            barrier=threading.Barrier(30,timeout=15)
            def simultaneous(i):
                barrier.wait()
                started=time.monotonic()
                return snapshot(i)['items'],(time.monotonic()-started)*1000
            results=list(pool.map(simultaneous,range(30)))
            times=sorted(t for _,t in results)
            check('동시 조회 30명 발신자 0건·수신자별 1건',not results[0][0] and all(rows==[dict(threadId=sent['deliveries'][0]['threadId'],sequence=1,count=1)] for rows,_ in results[1:]))
            print(f'로컬 동시 조회 30명 p95 {times[28]:.1f}ms max {times[-1]:.1f}ms')
            c=cursors[1]
            def visible(topic):
                c.execute("select set_config('realtime.topic',%s,false)",(topic,))
                c.execute('select count(*) from realtime.messages')
                return c.fetchone()[0]
            check('본인 채널만 구독 가능',visible(topics[1])==1 and visible(topics[2])==0)
            try:c.execute("insert into realtime.messages values (%s,'broadcast','{}','changed',true)",(topics[1],))
            except pg.psycopg2.errors.InsufficientPrivilege: check('클라이언트 신호 발행 차단',True)
            else:raise AssertionError('신호 발행 허용')
            send('mr-synthetic-direct-002',False)
            check('개인 수신자 외에 추가 전달 없음',len(snapshot(1)['items'])==2 and len(snapshot(2)['items'])==1 and q('select count(*) from realtime.messages')[0][0]==30)
            rpc('workhub_message_mutate',(members[1],json.dumps(dict(kind='read_thread',threadId=sent['deliveries'][0]['threadId'],throughSequence=1)),'mr-read-003',False),uid=users[1])
            check('명시적 읽음만 반영하고 다른 사람 수는 유지',len(snapshot(1)['items'])==1 and len(snapshot(2)['items'])==1)
            q("update workhub.participant_grants set scopes=ARRAY['calendar'] where membership_id=%s",(members[1],))
            check('메신저 참여 범위 회수 시 구독과 대화 요약 차단',visible(topics[1])==0 and stream(1) is None)
            q("update workhub.participant_grants set scopes=ARRAY['messages'] where membership_id=%s",(members[1],))
            q("update public.users set is_active=false where id=%s",(users[1],))
            check('승인 회수 후 구독 및 요약 차단',visible(topics[1])==0 and stream(1) is None)
            q("update public.users set is_active=true where id=%s",(users[1],))
            q("""create or replace function realtime.send(jsonb,text,text,boolean) returns void language plpgsql as $$
                  begin raise exception '격리 장애'; end $$""")
            send('mr-synthetic-failure-004',False)
            check('전송망 장애 시에도 원문과 미읽음 유지',snapshot(1)['items'][0]['count']==2)
            q(sql('80').replace('school text:=NULL','school text:=%s'),(school,))
            check('학교 단위 중지 및 원본 보존',stream(1) is None and visible(topics[1])==0 and q('select count(*) from workhub.messages')[0][0]==3)
            q(register,(school,members))
            check('재승인 시 채널 교체',snapshot(1)['topic']!=topics[1])
    check('30명 시험 후 INT-26 및 MR1 점검 18행 정상',verify(integrated))

if __name__=='__main__':
    pg.tests = run
    pg.main()
