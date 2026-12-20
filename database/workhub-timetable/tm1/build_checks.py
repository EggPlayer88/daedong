"""기존 INT-22 합성 시험 환경을 복제해 시간표 전담자 위임·회수와 통합 지문을 검증한다."""
from pathlib import Path
import importlib.util
import json
import re
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def verify(m, write=False):
    import gen_int_05 as G
    import timetable_cases
    import advisor_cases
    T, B, I, H, q = m.T, m.B, m.I, m.H, m.q
    catalog=T.scoped(T.P.K.T.scoped(B.scoped(B.B.scoped(B.B.B.scoped(B.B.B.B.scoped(G.g.gm.CATALOG_SQL))))))

    def snapshot():
        return {(kind,key):attrs for kind,key,attrs,_ in q(catalog)}

    def output(path, text):
        if write:
            path.write_text(text, encoding='utf-8', newline='\n')
        else:
            H.check(path.name+' 재생성 일치',path.read_text('utf-8')==text)

    tables=[r[0] for r in q("""SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname)
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='r' AND n.nspname NOT IN('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_%%' ORDER BY 1""")]
    original=I.preserve(tables)
    before=snapshot()
    sql='\n'.join((HERE/(name+'.sql.in')).read_text('utf-8') for name in ('base','timetable','advisor'))
    install=sql.replace('-- {{guard}}',guard(q,sql)) + """
DROP FUNCTION pg_temp.tm1_patch(text,text,text);
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'TM1-01' AS no,'ok' AS status,'전담 권한 설치 완료 · 자동 지정 없음' AS detail;
"""
    q(install.replace('\n','\r\n'))
    H.check('TM1 기존 자료·권한·예산 전체 불변',original==I.preserve(tables))
    after=snapshot()
    delta=[['TM1-01',kind,key,after.get((kind,key))] for kind,key in sorted(set(before)|set(after))
           if before.get((kind,key))!=after.get((kind,key))]
    H.check('TM1 기존 함수 실행 주체·권한 불변',all(
        {k:v for k,v in attrs.items() if k!='body'} == {k:v for k,v in after[(kind,key)].items() if k!='body'}
        for (kind,key),attrs in before.items() if kind=='function'))
    output(HERE/'TM1-01_시간표전담권한.sql',install)
    post=postcheck(q,sql)
    m.run_checks('TM1-02',post,5)
    output(HERE/'TM1-02_사후점검.sql',post)
    with H.connect(db=I.DB) as conn, conn.cursor() as cur:
        cur.execute('BEGIN')
        cur.execute("GRANT EXECUTE ON FUNCTION workhub_private.tm1_set(text,text,uuid,text,integer,boolean,text) TO authenticated")
        cur.execute(post)
        H.check('TM1 위임 함수 노출 감지',any(row[2]=='FAIL' for row in cur.fetchall()))
        cur.execute('ROLLBACK')
    base=next(m.HERE.glob('INT-22*.sql')).read_text('utf-8')
    full=assemble(B,base,delta)
    m.run_checks('INT-23',full)
    output(HERE/'INT-23_시간표전담권한_통합점검.sql',full)
    mid,other='tr2-member-0','tr2-member-1'
    school,uid,admin=q("""SELECT t.school_id,a.auth_user_id::text,m.id FROM workhub.memberships t
      JOIN workhub.accounts a ON a.id=t.account_id JOIN workhub.memberships m ON m.school_id=t.school_id
      JOIN workhub.accounts b ON b.id=m.account_id WHERE t.id=%s AND b.auth_user_id=%s""",(mid,H.ADMIN))[0]

    def grant(active, revision):
        return q("SELECT workhub_private.tm1_set(%s,%s,%s,%s,%s,%s,'합성 시험')",
                 (school,mid,uid,admin,revision,active))[0][0]

    def access():
        return I.rpc('workhub_timetable_manager_access',uid=uid)

    H.check('TM1 설치 직후 기본 거부',access()['allowed'] is False)
    for label,params in [('학교 불일치',('other',mid,uid,admin,0)),('타인 소속',(school,other,uid,admin,0)),
                         ('본인 승인',(school,mid,uid,mid,0)),('기대 판 불일치',(school,mid,uid,admin,1))]:
        try:
            q("SELECT workhub_private.tm1_set(%s,%s,%s,%s,%s,true,'합성 시험')",params)
            raise AssertionError(label)
        except H.psycopg2.Error as err:
            H.check('TM1 '+label+' 차단','TM1:' in str(err) and not access()['allowed'])
    H.check('TM1 일반 교사 전용 위임',grant(True,0)['active'] and access()['allowed'])
    with H.connect(db=I.DB) as conn, conn.cursor() as cur:
        # TR2가 당일 만든 소속도 하루 이상 재직한 뒤 오늘 종료한 사례로 만든다.
        for name,cmd in [('계정 중지',"UPDATE public.users SET is_active=false WHERE id=%s"),
                         ('소속 종료',"""UPDATE workhub.memberships
                            SET valid_from=least(valid_from,workhub_private.today_in('Asia/Seoul')-1),
                                valid_to=workhub_private.today_in('Asia/Seoul') WHERE id=%s""")]:
            cur.execute('BEGIN')
            cur.execute(cmd,(uid if name=='계정 중지' else mid,))
            cur.execute("SELECT workhub_private.tm1_allowed(%s,%s,%s)",(school,mid,uid))
            H.check('TM1 '+name+' 시 접근 차단',cur.fetchone()==(False,))
            cur.execute('ROLLBACK')
    H.check('TM1 회원·소속·시범·기존 기간 등 원본 유지',I.preserve([t for t in tables if t!='workhub.audit_events'])
            =={t:v for t,v in original.items() if t!='workhub.audit_events'})
    H.check('TM1 현 소속 문맥',any(r['id']==mid and r['role']=='teacher' for r in
            I.rpc('workhub_timetable_manager_context',uid=uid)['memberships']))
    H.check('TM1 시간표 나이스 조회',I.rpc('workhub_neis_status',mid,'timetable',2026,'2026-03-02','2026-03-02',uid=uid)['timetableDelegated'])
    for kind in ('meals','schedule','classes'):
        try:
            I.rpc('workhub_neis_status',mid,kind,2026,'2026-03-02','2026-03-02',uid=uid)
            raise AssertionError(kind)
        except H.psycopg2.Error as err:
            H.check('TM1 나이스 다른 업무 차단 '+kind,err.diag.message_primary=='FORBIDDEN')
    timetable_cases.tests(I, school, mid, uid, other, admin)
    advisor_cases.tests(I, school, mid, uid, other, admin)
    H.check('TM1 해제 즉시 차단',not grant(False,1)['active'] and not access()['allowed'])
    m.run_checks('INT-23 회귀 후',full)
    print('TM1 검증 완료',H.PASS,flush=True)


def guard(q,sql):
    signatures=sorted(set(re.findall(r"pg_temp\.tm1_patch\('([^']+)'",sql)))
    rows=q(r"""SELECT sig,md5(replace(p.prosrc,E'\r\n',E'\n')),p.prosecdef
       FROM unnest(%s::text[]) AS x(sig) JOIN pg_proc p ON p.oid=to_regprocedure(sig) ORDER BY sig COLLATE "C" """,(signatures,))
    assert len(rows)==len(signatures) and len(rows)>30
    values=',\n '.join(f"('{sig}','{md5}',{str(sec).lower()})" for sig,md5,sec in rows)
    return r"""DO $pre$
DECLARE bad text;
BEGIN
 SELECT string_agg(v.sig,', ') INTO bad FROM (VALUES
 """+values+r""") v(sig,h,sec) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(v.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>v.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>v.h;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'TM1 선행 함수 불일치: %',bad; END IF;
END $pre$;"""


def assemble(B,base,delta):
    chunk=base.split('$int22data$')
    packed=json.loads(chunk[1])
    attrs=[None if ids is None else dict(packed['p'][i] for i in ids) for ids in packed['a']]
    rows=[[packed['s'][s],packed['t'][t],packed['k'][k],attrs[a]] for s,t,k,a in packed['r']]+delta
    payload=json.dumps(B.B.B.B.MP.S3.S2.S1.encode(rows),ensure_ascii=False,separators=(',',':'))
    tail=chunk[2].replace('INT-22-','INT-23-').replace('61단계','62단계')
    prior="('TA1-01',60,'HA1-01')"
    tail=B.replace_once(tail,prior,prior+",\n ('TM1-01',61,'TA1-01')")
    tail=B.replace_once(tail,"WHEN s.stage = 'TA1-01' THEN",
        """WHEN s.stage = 'TM1-01' THEN (to_regclass('workhub.timetable_manager_grants') IS NOT NULL)::int
                 + (to_regprocedure('public.workhub_timetable_manager_access()') IS NOT NULL)::int
              WHEN s.stage = 'TA1-01' THEN""")
    tail=B.replace_once(tail,"'HA1-01','TA1-01')","'HA1-01','TA1-01','TM1-01')")
    return '-- INT-23 전체 통합 점검. INT-22 및 TM1-01 포함. 읽기 전용 18행, 12·13 info.\nWITH packed(v) AS (VALUES ($int23data$'+payload+'$int23data$'+tail


def postcheck(q,sql):
    signatures=sorted(set(re.findall(r"pg_temp\.tm1_patch\('([^']+)'",sql)))
    rows=q(r"""SELECT n.nspname||'.'||p.proname||'('||oidvectortypes(p.proargtypes)||')',
       md5(replace(p.prosrc,E'\r\n',E'\n')), p.prosecdef,has_function_privilege('authenticated',p.oid,'EXECUTE'),
       has_function_privilege('service_role',p.oid,'EXECUTE')
       FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE (n.nspname='workhub_private' AND p.proname LIKE 'tm1\_%%') OR
       (n.nspname='public' AND p.proname IN ('workhub_timetable_manager_access','workhub_timetable_manager_context')) OR
       p.oid IN (SELECT to_regprocedure(sig) FROM unnest(%s::text[]) AS x(sig)) ORDER BY 1""",(signatures,))
    assert len(rows)==len(signatures)+13
    values=',\n '.join(f"('{sig}','{md5}',{sec},{auth},{svc})" for sig,md5,sec,auth,svc in sorted(rows))
    return r"""-- 시간표 위임 설치 직후와 부여·회수 후 모두 5행 ok. 읽기 전용.
WITH expected(sig,h,sec,auth,svc) AS (VALUES
 """+values+r"""), actual AS (
 SELECT e.*,p.oid,p.proowner,p.proconfig,p.prosrc,p.prosecdef FROM expected e
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
), checks AS (
 SELECT 'TM1-02-01' no,'전용 권한 표 격리' item, EXISTS(
 SELECT 1 FROM pg_class c WHERE c.oid=to_regclass('workhub.timetable_manager_grants')
 AND c.relrowsecurity AND c.relowner='postgres'::regrole AND NOT EXISTS(
 SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r
 WHERE has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))) ok, 'RLS' value
 UNION ALL SELECT 'TM1-02-02','시간표·나이스·시수 함수 원문',
 bool_and(oid IS NOT NULL AND md5(replace(prosrc,E'\r\n',E'\n'))=h),count(oid)::text FROM actual
 UNION ALL SELECT 'TM1-02-03','소유자·실행 환경',
 bool_and(oid IS NOT NULL AND proowner='postgres'::regrole AND prosecdef=sec AND coalesce(proconfig @> ARRAY['search_path=""'],false)),count(oid)::text FROM actual
 UNION ALL SELECT 'TM1-02-04','익명·교사·서버 접근 범위',
 bool_and(oid IS NOT NULL AND NOT has_function_privilege('anon',oid,'EXECUTE') AND
 has_function_privilege('authenticated',oid,'EXECUTE')=auth AND has_function_privilege('service_role',oid,'EXECUTE')=svc),count(oid)::text FROM actual
 UNION ALL SELECT 'TM1-02-05','재직·승인 조건을 충족하는 전담자',
 NOT EXISTS(SELECT 1 FROM workhub.timetable_manager_grants g WHERE g.active AND NOT EXISTS(
 SELECT 1 FROM workhub.memberships m JOIN workhub.accounts a ON a.id=m.account_id
 WHERE m.id=g.membership_id AND m.school_id=g.school_id AND a.auth_user_id=g.auth_user_id)),
 (SELECT count(*)::text FROM workhub.timetable_manager_grants g WHERE workhub_private.tm1_allowed(g.school_id,g.membership_id,g.auth_user_id))
) SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END status,value FROM checks ORDER BY no;
"""


def main():
    write = sys.argv[1:]==['--write']
    if sys.argv[1:] and not write:
        raise SystemExit('지원 인자: --write 또는 생략')
    sys.argv=sys.argv[:1]
    spec=importlib.util.spec_from_file_location('tm1_int22',HERE.parents[1]/'workhub-current/int22/build_checks.py')
    m=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)

    def tests():
        # 기존 INT-22 전체 회귀는 원래 DB에서 실행한다. 시범 수업·AI 시험 자료가 겹치지 않도록
        # 전담자 검증은 TR3 직후의 합성 DB 사본에 HA1·TA1 확정본만 설치해 진행한다.
        m.T.tests()
        original=m.I.DB
        assert original=='int05_stages'
        m.H.q('CREATE DATABASE tm1_trial OWNER postgres TEMPLATE int05_stages',user='supabase_admin',db='postgres')
        m.verify()
        m.I.DB='tm1_trial'
        try:
            for folder,prefix in [(m.HA,'HA1-01'),(m.TA,'TA1-01')]:
                m.q(next(folder.glob(prefix+'*.sql')).read_text('utf-8'))
            m.run_checks('INT-22',next(m.HERE.glob('INT-22*.sql')).read_text('utf-8'))
            verify(m,write)
            # 이 사본에서만 후속 연쇄 교환 설치·회귀·INT-24까지 이어간다.
            spec=importlib.util.spec_from_file_location('tc1_checks',HERE.parent/'tc1/build_checks.py')
            tc1=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(tc1)
            tc1.verify(m,write)
            spec=importlib.util.spec_from_file_location('te1_checks',HERE.parent/'te1/build_checks.py')
            te1=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(te1)
            te1.verify(m,write)
        finally:
            m.I.DB=original

    m.H.tests=tests
    m.H.main()


if __name__=='__main__':
    main()
