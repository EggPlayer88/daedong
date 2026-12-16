"""격리 통합 DB의 TR2/3 자료로 교과 보강 동의·별도 승인과 원장 집계를 확인한다."""
import datetime
import json
import subprocess
import time
import uuid

def configure(integration):
    global I
    I=integration

def tests():
    q=I.run
    check=I.H.check
    school,admin=q("SELECT m.school_id,m.id FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id WHERE a.auth_user_id=%s ORDER BY m.id LIMIT 1",(I.H.ADMIN,))[0]
    # 이미 공개한 합성 자료에서 같은 반의 서로 다른 교사가 담당하며 공강인 후보를 선택한다.
    l,d,before,after,group,other=q("""
    SELECT to_jsonb(l),to_jsonb(d),s.name,y.name,cl.grade||'-'||cl.class_no,to_jsonb(e)
    FROM workhub.timetable_lessons l
    JOIN workhub.timetable_lessons d ON l.school_id=d.school_id AND l.basis_id=d.basis_id AND l.groups=d.groups AND l.teacher_ids<>d.teacher_ids
    JOIN workhub.timetable_lessons e ON l.school_id=e.school_id AND l.basis_id=e.basis_id AND l.groups=e.groups
        AND l.teacher_ids=e.teacher_ids AND l.course_id=e.course_id AND l.occurrence_date<>e.occurrence_date
    JOIN workhub.courses c ON c.id=l.course_id
    JOIN workhub.year_subjects s ON s.id=c.subject_id
    JOIN workhub.courses z ON z.id=d.course_id
    JOIN workhub.year_subjects y ON y.id=z.subject_id
    JOIN workhub.year_classes cl ON cl.id=l.groups#>>'{0,id}'
    WHERE l.school_id=%s AND l.changed_by='publish' AND NOT l.pinned AND l.state='scheduled' AND d.state='scheduled'
      AND s.name<>y.name AND l.starts_at>now() AND l.teacher_ids[1] LIKE 'tr2-member-%%' AND d.teacher_ids[1] LIKE 'tr2-member-%%'
      AND e.changed_by='publish' AND NOT e.pinned AND e.state='scheduled' AND e.starts_at>now()
      AND NOT EXISTS(SELECT 1 FROM workhub.timetable_lessons o WHERE o.school_id=e.school_id AND o.state<>'cancelled'
        AND o.starts_at<e.ends_at AND e.starts_at<o.ends_at AND o.teacher_ids && d.teacher_ids)
      AND NOT EXISTS(SELECT 1 FROM workhub.timetable_lessons o WHERE o.school_id=l.school_id AND o.state<>'cancelled'
        AND o.starts_at<l.ends_at AND l.starts_at<o.ends_at AND o.teacher_ids && d.teacher_ids)
    LIMIT 1""",(school,))[0]
    basis,draft,pub=q("""SELECT to_jsonb(b),to_jsonb(t),to_jsonb(p)
        FROM workhub.timetable_publications p
        JOIN workhub.timetable_basis_revisions b ON b.id=p.basis_id
        JOIN workhub.timetable_drafts t ON t.id=p.draft_id
        WHERE p.id=%s""",(l['publication_id'],))[0]
    a=l['teacher_ids'][0]
    b=d['teacher_ids'][0]
    approval=next('tr2-member-'+str(i) for i in range(22) if 'tr2-member-'+str(i) not in [a,b])
    actors=dict(q("SELECT m.id,a.auth_user_id::text FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id WHERE m.school_id=%s",(school,)))
    q("INSERT INTO workhub.membership_roles(school_id,membership_id,role_code,valid_from,valid_to) SELECT school_id,id,'school_admin',valid_from,valid_to FROM workhub.memberships WHERE school_id=%s AND id=%s",(school,approval))
    for member in [a,b,approval]:
        q("INSERT INTO workhub.participant_grants(school_id,membership_id,auth_user_id,scopes,active,expires_at,approved_by_membership_id,approval_ref,app_deploy_ref) VALUES(%s,%s,%s,ARRAY['calendar','messages','teaching','timetable'],true,now()+interval '1 day',%s,'격리 회귀','격리 앱')",(school,member,actors[member],admin))
    q("INSERT INTO workhub.timetable_intervention_policies(school_id,active,allowed_member_ids,approved_by_membership_id,approval_ref) VALUES(%s,true,%s,%s,'격리 시험') ON CONFLICT(school_id) DO UPDATE SET active=true,allowed_member_ids=EXCLUDED.allowed_member_ids",(school,[admin,a,b,approval],admin))
    # 교실 배정이 없는 운영표를 그대로 두고 교실 한 개를 지정한 합성 공개판을 별도로 추가한다.
    basis.update(id='ta1-basis',revision=12345,request_key='ta1-basis',prep_draft_id='tr2-legacy-prep',prep_draft_revision=1)
    for name in list(basis):
        if name.startswith('roster_'):basis[name]=None
    body=basis['basis']
    body.update(id=basis['id'],revision=basis['revision'])
    body['resources'].append(dict(id='ta1-room',label='보강 교실',kind='room',capacity=1))
    for x in body['lessons']:
        if x['courseId']==d['course_id']:x['resourceIds'].append('ta1-room')
    draft.update(id='ta1-draft',basis_id=basis['id'],basis_revision=basis['revision'],request_key='ta1-draft')
    pub.update(id='ta1-pub',draft_id=draft['id'],basis_id=basis['id'],preview_id='ta1-preview',request_key='ta1-pub')
    for table,row in [('basis_revisions',basis),('drafts',draft),('publications',pub)]:
        q(f"INSERT INTO workhub.timetable_{table} SELECT (jsonb_populate_record(NULL::workhub.timetable_{table},%s::jsonb)).*",(json.dumps(row),))
    q("UPDATE workhub.timetable_lessons SET basis_id=%s,publication_id=%s WHERE id IN (%s,%s)",(basis['id'],pub['id'],l['id'],other['id']))
    def timestamp(lesson):
        return datetime.datetime.fromisoformat(lesson['starts_at']).astimezone(datetime.timezone(datetime.timedelta(hours=9)))
    def proposal(lesson):
        start=timestamp(lesson)
        periods=sorted(s['startMinute'] for s in body['slots'] if s['day']==start.isoweekday())
        return {'className':group,'date':lesson['occurrence_date'],'period':periods.index(start.hour*60+start.minute)+1,'from':before,'to':after}
    start=timestamp(l)
    pick=proposal(l)
    year=start.year-int(start.month<3)
    inp=dict(kind='replace_course',lessonId=l['id'],expectedVersion=l['version'],reason='교과 시수 보강',courseId=d['course_id'],teacherId=b,roomIds=['ta1-room'],pick=pick)
    another=dict(inp,lessonId=other['id'],expectedVersion=other['version'],pick=proposal(other))
    captures=[]
    day=pick['date']
    until=(datetime.date.fromisoformat(day)+datetime.timedelta(days=1)).isoformat()
    def call(op,*args,member=admin):
        raw=I.rpc('workhub_timetable_interventions_'+op,member,*args,uid=actors[member])
        if 'data' in raw:
            extra={}
            if op=='get':extra={'range':{'from':day,'until':until}}
            if op=='execute':extra=dict(command=args[0],key=args[1])
            if op=='preview':extra=dict(input=args[0],source=data(call('get',day,until,member=member)))
            captures.append(dict(kind=op,raw=raw,memberId=member,schoolId=school,now=int(time.time()*1000),**extra))
        return raw
    def hours(member=admin):
        return I.rpc('workhub_timetable_course_hours',member,year,uid=actors[member])
    def data(r):
        if not r.get('data'):raise AssertionError(r)
        return r['data']
    def error(r):return (r.get('error') or {}).get('code')
    def key():return str(uuid.uuid4())
    def current():return q("SELECT course_id,version,pinned,teacher_ids,rooms,changed_by FROM workhub.timetable_lessons WHERE id=%s",(l['id'],))[0]
    initial=current()
    check('TA1 별도 두 승인자 준비',data(call('readiness'))['available'])
    check('TA1 교사 단독 제출 거절',error(call('preview',inp,member=a))=='FORBIDDEN')
    check('TA1 교사 연간 전체 집계 차단',error(hours(a))=='FORBIDDEN')
    for label,bad in [('학급',dict(pick=dict(pick,className='9-9'))),('교과',dict(pick=dict(pick,to='다른 과목'))),('교실',dict(roomIds=['other'])),('교사',dict(teacherId=a)),('판',dict(expectedVersion=99))]:
        check('TA1 대상 위조 거절 '+label,error(call('preview',dict(inp,**bad)))=='CONFLICT')
    preview=data(call('preview',inp))
    if preview['blockers']:raise AssertionError(preview['blockers'])
    check('TA1 교사 둘과 한 교시',sorted(t['id'] for t in preview['participants'])==sorted([a,b]) and len(preview['changes'])==1)
    def submit(v):return dict(kind='submit',preview={k:v[k] for k in ('previewId','previewHash','expiresAt','input')})
    cmd=submit(preview)
    second=data(I.rpc('workhub_timetable_interventions_preview',admin,another))
    check('TA1 다른 날의 교과 보강도 미리보기는 가능',not second['blockers'])
    request_key=key()
    receipt=data(call('execute',cmd,request_key,False))
    rid=receipt['entityId']
    check('TA1 중복 제출·복구는 같은 접수증',all(data(call('execute',cmd,request_key,v))==receipt for v in (False,True)))
    def action(verb,member):
        version,digest=q('SELECT version,proposal_hash FROM workhub.timetable_interventions WHERE id=%s',(rid,))[0]
        c=dict(kind='action',requestId=rid,expectedVersion=version,proposalHash=digest,action=verb)
        return call('execute',c,key(),False,member=member)
    check('TA1 동의 전 승인 차단',error(action('approve',approval))=='FORBIDDEN')
    check('TA1 같은 반·교과 미리보기 두 건 중 두 번째 제출 보류',error(call('execute',submit(second),key(),False))=='CONFLICT')
    for teacher in (a,b):
        view=data(call('get',day,until,member=teacher))
        check('TA1 교사별 원본·동의 권한',any(r['id']==rid and r['input']==inp and 'accept' in r['actions'] for r in view['requests']))
    data(action('accept',a))
    data(action('accept',b))
    waiting=data(I.rpc('workhub_timetable_interventions_preview',admin,another))
    check('TA1 승인 대기 중 같은 시수 사용 차단',any(x['code']=='EXISTING_REQUEST' for x in waiting['blockers']))
    check('TA1 요청자 직접 승인 차단',error(action('approve',admin))=='FORBIDDEN')
    check('TA1 승인 전 원본과 집계 유지',current()==initial and not data(hours())['rows'])
    data(action('approve',approval))
    check('TA1 승인 후 반·교시 유지, 교과·교사·교실은 한 번만 변경',current()==(d['course_id'],l['version']+1,True,[b],[dict(id='ta1-room',name='보강 교실')],'intervention'))
    check('TA1 승인된 교시만 연간 누계로 투영',data(hours())==dict(year=year,conflicts=0,rows=[pick]))
    check('TA1 다른 창의 승인 이전 미리보기 거절',error(call('execute',submit(second),key(),False))=='CONFLICT')
    check('TA1 승인 후 새 미리보기 허용',not data(I.rpc('workhub_timetable_interventions_preview',admin,another))['blockers'])
    data(call('get',day,until))
    check('TA1 같은 교시 재사용 차단',error(call('preview',inp))=='CONFLICT')
    q("UPDATE workhub.timetable_lessons SET version=version+1,state='cancelled' WHERE id=%s",(l['id'],))
    check('TA1 후속 취소는 자동 집계에서 보류',data(hours())==dict(year=year,conflicts=1,rows=[]))
    path=I.H.WORK/'ta1-app-captures.json'
    path.write_text(json.dumps(captures,ensure_ascii=False),encoding='utf-8')
    subprocess.run(['node',str(I.ROOT/'tests/integration/timetable-interventions-capture.mjs'),str(path)],cwd=I.ROOT,check=True)
    check('TA1 실제 승인·복구·조회 응답과 앱 파서 일치',True)
