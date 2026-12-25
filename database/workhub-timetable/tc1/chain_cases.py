"""TR3의 실제 형식 합성 수업으로 인증 RPC를 왕복하고 트랜잭션 전체를 폐기한다."""
from itertools import permutations
from pathlib import Path
from datetime import timedelta, timezone
import subprocess
import json
import uuid


def candidates(cur, school):
    # 고정·공동 수업은 이동할 수 없어도 교사 시간을 차지한다. 후보와 별개로
    # 학교 전체의 미취소 수업에서 목적 교시와 실제로 겹치는 교사를 구한다.
    cur.execute("""SELECT id,version,teacher_ids[1],starts_at,ends_at,publication_id,groups->0->>'id',
            date_trunc('week',starts_at AT TIME ZONE 'Asia/Seoul'),
            ARRAY(SELECT unnest(o.teacher_ids) FROM workhub.timetable_lessons o
                  WHERE o.school_id=l.school_id AND o.state<>'cancelled'
                    AND o.starts_at<l.ends_at AND l.starts_at<o.ends_at) AS busy_teachers
        FROM workhub.timetable_lessons l
        WHERE school_id=%s AND state='scheduled' AND starts_at>now()
          AND NOT pinned AND changed_by<>'school_day' AND cardinality(teacher_ids)=1
          AND EXISTS (SELECT 1 FROM workhub.timetable_publications p
                      WHERE p.school_id=l.school_id AND p.id=l.publication_id AND p.basis_id=l.basis_id)
        ORDER BY starts_at,id""",(school,))
    return cur.fetchall()


def paths(cur, school, manager):
    # 같은 학급의 교시를 순환하고 참여 교사가 서로 다르므로, 목적 교시에서 본인만 비어 있으면 된다.
    rows = candidates(cur, school)
    found = {}
    for first in rows:
        if first[2]!=manager:
            continue
        pool = [r for r in rows if r[5:8]==first[5:8] and r[2]!=manager and r[4]-r[3]==first[4]-first[3]]
        for size in (3,4):
            if size in found:
                continue
            for group in permutations(pool,size-1):
                ring = [*group,first]
                if len({r[2] for r in ring})==size and all(r[2] not in ring[(i+1)%size][8] for i,r in enumerate(ring)):
                    found[size] = ring
                    break
        if len(found)==2:
            return found
    raise AssertionError('합성 연쇄 교환 교시 부족')


def tests(I):
    check = I.H.check
    with I.H.connect(db=I.DB) as conn,conn.cursor() as cur:
        def row(sql,args=()):
            cur.execute(sql,args)
            return cur.fetchone()
        cur.execute('BEGIN')
        try:
            tm = 'tr2-member-0'
            school, = row('SELECT school_id FROM workhub.memberships WHERE id=%s',(tm,))
            cur.execute("""SELECT m.id,a.auth_user_id::text FROM workhub.memberships m
                         JOIN workhub.accounts a ON a.id=m.account_id WHERE m.school_id=%s""",(school,))
            ids = dict(cur.fetchall())
            admin = next(k for k,v in ids.items() if v==str(I.H.ADMIN))
            # 임의로 붙는 수업 ID에 따라 고정 수업이 우연히 교환 경로에 걸리는 경우를 항상 재현한다.
            rows = candidates(cur, school)
            lesson, peer = next((a,b) for a in rows for b in rows
                                if a[3:5]==b[3:5] and a[2]!=b[2] and a[6]!=b[6])
            cur.execute('SAVEPOINT pinned_occupancy')
            cur.execute("UPDATE workhub.timetable_lessons SET pinned=true WHERE id=%s",(lesson[0],))
            available = {r[0]:r[8] for r in candidates(cur, school)}
            check('TC1 고정 수업은 후보에서 제외해도 교사 점유는 유지',
                  lesson[0] not in available and lesson[2] in available[peer[0]])
            cur.execute('ROLLBACK TO pinned_occupancy')
            selected = paths(cur,school,tm)
            rev, = row("""SELECT coalesce(max(revision),0) FROM workhub.timetable_manager_grants
                            WHERE school_id=%s AND membership_id=%s""",(school,tm))
            row("SELECT workhub_private.tm1_set(%s,%s,%s,%s,%s,true,'연쇄 합성 시험')",(school,tm,ids[tm],admin,rev))
            teachers = sorted({r[2] for path in selected.values() for r in path}-{tm})
            for person in teachers:
                cur.execute("""INSERT INTO workhub.participant_grants
                    (school_id,membership_id,auth_user_id,scopes,active,expires_at,approved_by_membership_id,approval_ref,app_deploy_ref)
                    VALUES(%s,%s,%s,ARRAY['calendar','messages','teaching','timetable'],true,now()+interval '1 day',%s,
                           '연쇄 합성 참여','연쇄 합성 시험')""",(school,person,ids[person],admin))
            cur.execute("""INSERT INTO workhub.timetable_intervention_policies
                (school_id,active,allowed_member_ids,approved_by_membership_id,approval_ref)
                VALUES(%s,true,%s,%s,'연쇄 합성 시험')
                ON CONFLICT(school_id) DO UPDATE SET active=true,allowed_member_ids=EXCLUDED.allowed_member_ids""",
                (school,[admin,*teachers],admin))

            def call(actor,op,*args):
                cur.execute('SET LOCAL ROLE authenticated')
                row("SELECT set_config('request.jwt.claim.sub',%s,true)",(ids[actor],))
                params = [actor]+[json.dumps(x) if isinstance(x,dict) else x for x in args]
                result = row('SELECT public.workhub_timetable_operations_'+op+'('+','.join(['%s']*len(params))+')',params)[0]
                cur.execute('RESET ROLE')
                return result.get('data',result.get('error',{}).get('code',result))

            def execute(actor,command,key=None,recover=False):
                return call(actor,'execute',command,key or str(uuid.uuid4()),recover)

            def action(request,verb):
                v,h = row("SELECT version,proposal_hash FROM workhub.timetable_exchange_requests WHERE id=%s",(request,))
                return dict(kind='action',requestId=request,expectedVersion=v,proposalHash=h,action=verb)

            for n,ring in selected.items():
                cur.execute('SAVEPOINT trial')
                label = f'TC1 {n}교시 '
                actors = [r[2] for r in ring]
                me = actors[0]
                views,requests = [],[]
                def capture(actor, full=False):
                    start = ring[0][7].date() if full else ring[0][3].astimezone(timezone(timedelta(hours=9))).date()
                    end = start+timedelta(days=7 if full else 1)
                    data = call(actor,'get',start.isoformat(),end.isoformat())
                    views.append(dict(actor=actor,data=data))
                capture(me,True)
                refs = [dict(lessonId=r[0],expectedVersion=r[1]) for r in ring]
                intent = dict(kind='chain',**refs[0],others=refs[1:],reason='합성 자료 연쇄 교환')
                def preview(i):
                    return call(me,'exchange_preview',i)
                def snapshots():
                    return row("""SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM workhub.timetable_lessons l
                                WHERE id=ANY(%s)""",([r[0] for r in ring],))[0]
                before = snapshots()
                check(label+'신청자는 첫 교사만',call(tm,'exchange_preview',intent)=='FORBIDDEN')
                check(label+'중복·개수·추가 필드 차단',all(
                    preview(dict(intent,others=others))=='INVALID_INPUT'
                    for others in ([refs[1],refs[1]],[refs[1]],refs,[refs[1],dict(refs[2],extra=True)])))
                check(label+'끝 교시 판 불일치 차단',preview(dict(intent,others=[*refs[1:-1],dict(refs[-1],
                    expectedVersion=refs[-1]['expectedVersion']+1)]))=='CONFLICT')
                v = preview(intent)
                if not isinstance(v,dict) or v.get('blockers'):
                    raise AssertionError(v if not isinstance(v,dict) else v.get('blockers'))
                changes = v['changes']
                check(label+'순서와 참여자 전원',len(changes)==n and len(v['participants'])==n and
                      all(c['before']['id']==ring[i][0] and c['after']['time']==changes[(i+1)%n]['before']['time']
                          for i,c in enumerate(changes)))
                submit = dict(kind='submit',preview={k:v[k] for k in ('previewId','previewHash','expiresAt','input')})
                key = str(uuid.uuid4())
                receipt = execute(me,submit,key)
                if not isinstance(receipt,dict):
                    raise AssertionError(receipt)
                req = receipt['entityId']
                requests.append(dict(command=submit,key=key,answer=receipt))
                capture(tm)
                check(label+'신청자만 동의·재전송도 단건',receipt['status']=='awaiting_consent' and
                      execute(me,submit,key)==receipt and row("""SELECT count(*),count(*) FILTER (WHERE response='accepted')
                      FROM workhub.timetable_exchange_participants WHERE request_id=%s""",(req,))==(n,1))
                check(label+'중복 신청 차단',execute(me,submit)=='CONFLICT')
                check(label+'무관한 관리자 대신 동의 차단',execute(admin,action(req,'accept'))=='FORBIDDEN')
                check(label+'다른 안의 동의 차단',execute(actors[1],dict(action(req,'accept'),proposalHash='a'*64))=='CONFLICT')
                def expire_other():
                    cur.execute("""UPDATE workhub.participant_grants SET expires_at=now()-interval '1 minute'
                                   WHERE school_id=%s AND membership_id=%s""",(school,actors[1]))
                    check(label+'다른 교사 참여 기간 종료',row(
                        'SELECT workhub_private.t3_member(%s,%s)',(school,actors[1]))==(False,))

                for actor,verb,state in ((me,'withdraw','withdrawn'),(tm,'reject','rejected')):
                    cur.execute('SAVEPOINT decline')
                    check(label+verb+' 시 원상 유지',execute(actor,action(req,verb))['status']==state and snapshots()==before
                          and execute(admin,action(req,'approve'))=='CONFLICT')
                    cur.execute('ROLLBACK TO decline')
                    expire_other()
                    check(label+'다른 교사 자격 만료 후에도 동의·제삼자 철회 차단',
                          execute(tm,action(req,'accept'))=='CONFLICT' and execute(tm,action(req,'withdraw'))=='FORBIDDEN')
                    closed = execute(actor,action(req,verb))
                    check(label+'다른 교사 자격 만료 시 '+verb+'로 대기 해제',
                          isinstance(closed,dict) and closed['status']==state and snapshots()==before and
                          row("""SELECT bool_or(workhub_private.t2_lesson_busy(%s,id,now()))
                                 FROM unnest(%s::text[]) id""",(school,[r[0] for r in ring]))==(False,))
                    cur.execute('ROLLBACK TO decline')
                for i,actor in enumerate(actors[1:],1):
                    check(label+str(i)+'명 동의만으로 승인 금지',execute(admin,action(req,'approve'))=='FORBIDDEN')
                    consent = action(req,'accept')
                    status = 'awaiting_approval' if i==n-1 else 'awaiting_consent'
                    consent_key = str(uuid.uuid4())
                    answer = execute(actor,consent,consent_key)
                    requests.append(dict(command=consent,key=consent_key,answer=answer))
                    check(label+str(i+1)+'명 동의 후 수업 불변',answer['status']==status and
                          execute(actor,consent)=='CONFLICT' and snapshots()==before)

                approve = action(req,'approve')
                capture(tm)
                capture(admin)
                check(label+'참여 전담자 승인·반려 차단',all(
                    execute(tm,action(req,verb))=='FORBIDDEN' for verb in ('approve','rejectApproval')))
                check(label+'승인 요청은 비참여 관리자만',row("""SELECT workhub_private.t2_approver_ids(r,
                    workhub_private.today_in('Asia/Seoul')) FROM workhub.timetable_exchange_requests r WHERE id=%s""",(req,))==([admin],))
                cur.execute('SAVEPOINT pending')
                expire_other()
                check(label+'자격 만료 후 승인·당사자 반려 불가, 비참여 관리자만 반려',
                      execute(admin,approve)=='CONFLICT' and execute(tm,action(req,'rejectApproval'))=='FORBIDDEN'
                      and execute(admin,action(req,'rejectApproval'))['status']=='rejected' and snapshots()==before)
                cur.execute('ROLLBACK TO pending')
                check(label+'관리자 반려 시 불변',execute(admin,action(req,'rejectApproval'))['status']=='rejected' and snapshots()==before)
                cur.execute('ROLLBACK TO pending')
                for desc,stmt,params in [
                    ('마지막 교시 변경',"UPDATE workhub.timetable_lessons SET version=version+1 WHERE id=%s",(ring[-1][0],)),
                    ('참여자 동의 누락',"DELETE FROM workhub.timetable_exchange_participants WHERE request_id=%s AND membership_id=%s",(req,tm)),
                    ('마지막 교사 충돌',"""UPDATE workhub.timetable_lessons SET uses=uses||jsonb_build_array(
                         jsonb_build_object('id',%s::text,'kind','teacher','capacity',1)) WHERE id=(SELECT id FROM
                         workhub.timetable_lessons WHERE school_id=%s AND starts_at=%s AND id<>%s AND state='scheduled' LIMIT 1)""",
                         (tm,school,ring[0][3],ring[0][0])),
                    ('한 수업 갱신 누락',"""CREATE FUNCTION pg_temp.skip_lesson() RETURNS trigger LANGUAGE plpgsql AS $$
                         BEGIN RETURN NULL; END $$; CREATE TRIGGER tc1_skip BEFORE UPDATE ON workhub.timetable_lessons
                         FOR EACH ROW WHEN (OLD.id=%s) EXECUTE FUNCTION pg_temp.skip_lesson()""",(ring[-1][0],)),
                    ('참여자 위임 만료',"UPDATE workhub.timetable_manager_grants SET active=false WHERE membership_id=%s",(tm,)),
                    ('정책 중지',"UPDATE workhub.timetable_intervention_policies SET active=false WHERE school_id=%s",(school,)),
                ]:
                    cur.execute(stmt,params)
                    still = snapshots()
                    check(label+desc+' 시 전체 중단',execute(admin,approve) in ('CONFLICT','NOT_READY') and snapshots()==still
                          and row('SELECT state FROM workhub.timetable_exchange_requests WHERE id=%s',(req,))==('awaiting_approval',)
                          and row('SELECT count(*) FROM workhub.timetable_lesson_versions WHERE source_id=%s',(req,))==(0,))
                    cur.execute('ROLLBACK TO pending')

                apply_key = str(uuid.uuid4())
                done = execute(admin,approve,apply_key)
                if not isinstance(done,dict):
                    raise AssertionError(done)
                check(label+'단일 승인·재시도·복구',done['status']=='applied' and len(done['changedLessons'])==n and
                      execute(admin,approve,apply_key)==execute(admin,approve,apply_key,True)==done and
                      execute(admin,approve)=='CONFLICT')
                check(label+'전원 순환·교사 유지·판 한 번 증가',all(
                      row('SELECT starts_at,ends_at,teacher_ids,version,changed_by FROM workhub.timetable_lessons WHERE id=%s',
                          (r[0],))==(*ring[(i+1)%n][3:5],[r[2]],r[1]+1,'exchange') for i,r in enumerate(ring)) and
                      row('SELECT count(*) FROM workhub.timetable_lesson_versions WHERE source_id=%s',(req,))==(n,))
                requests.append(dict(command=approve,key=apply_key,answer=done))
                capture(me)
                subprocess.run(['node',str(Path(__file__).with_name('verify-responses.mjs'))],
                   input=json.dumps(dict(views=views,requests=requests,preview=v)).encode(),check=True)
                check(label+'조회·동의·승인·반영 앱 파서 대조',True)
                cur.execute('ROLLBACK TO trial')
        finally:
            cur.execute('ROLLBACK')
