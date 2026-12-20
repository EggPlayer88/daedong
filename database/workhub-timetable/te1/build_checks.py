"""TC1 검증이 끝난 합성 DB에서 TE1 변경분과 INT-25를 재현한다."""
from pathlib import Path
import json
import re
import sys

HERE = Path(__file__).resolve().parent
PREV = HERE.parent / 'tc1'
sys.path.insert(0, str(HERE))


sys.path.insert(1, str(PREV))


def condition(q, sql, post=False):
    signatures = set(re.findall(r"pg_temp\.te1_patch\('([^']+)'", sql)) | {
        'workhub_private.t3_member(text,text)', 'workhub_private.t3_ready(workhub_private.actor_context)',
        'workhub_private.t3_lock_members(text)', 'workhub_private.t2_approvers(text,date)',
        'workhub_private.tm1_allowed(text,text,uuid)', 'workhub_private.tc1_chain(text,jsonb,text,timestamptz)',
        'workhub_private.t2_ops_execute(workhub_private.actor_context,jsonb,text,boolean)',
        'workhub_private.t2_submit(workhub_private.actor_context,jsonb,text,text)',
        'workhub_private.op1_actor_timetable(text,boolean)',
    }
    new = {'workhub_private.te1_configured(text)', 'workhub_private.te1_member(text,text)',
           'workhub_private.te1_approver(text,text)', 'workhub_private.te1_ready(workhub_private.actor_context)',
           'workhub_private.te1_actor(text,boolean)', 'public.workhub_timetable_exchange_access()',
           'public.workhub_timetable_exchange_context()'}
    if post:
        signatures |= new
    rows = q(r"""SELECT sig,md5(replace(p.prosrc,E'\r\n',E'\n')),p.prosecdef,
        has_function_privilege('authenticated',p.oid,'EXECUTE'),has_function_privilege('service_role',p.oid,'EXECUTE')
        FROM unnest(%s::text[]) x(sig) JOIN pg_proc p ON p.oid=to_regprocedure(sig) ORDER BY sig COLLATE "C" """,
             (sorted(signatures),))
    assert len(rows) == len(signatures) and len(rows) >= 23
    values = ',\n '.join(f"('{sig}','{h}',{sec},{auth},{svc})" for sig,h,sec,auth,svc in rows)
    check = r"""NOT EXISTS(SELECT 1 FROM (VALUES
 """ + values + r""") e(sig,h,sec,auth,svc) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>e.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.h
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')<>e.auth
 OR has_function_privilege('service_role',p.oid,'EXECUTE')<>e.svc)"""
    if not post:
        check += "\n AND to_regclass('workhub.timetable_exchange_policies') IS NULL"
        check += ''.join("\n AND to_regprocedure('"+sig+"') IS NULL" for sig in sorted(new))
    return check


def postcheck(q,sql):
    return """WITH checks AS (
 SELECT 'TE1-02-01' no,'교환 정책 비공개' item,EXISTS(SELECT FROM pg_class c
 WHERE c.oid=to_regclass('workhub.timetable_exchange_policies') AND c.relrowsecurity AND c.relowner='postgres'::regrole
 AND NOT EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) r
   WHERE has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))) ok,'1' detail
 UNION ALL SELECT 'TE1-02-02','교환 함수·기존 권한',""" + condition(q,sql,True) + """,''
 UNION ALL SELECT 'TE1-02-03','지정 승인자 두 명 모두 유효',
 NOT EXISTS(SELECT FROM workhub.timetable_exchange_policies p WHERE active
   AND NOT (workhub_private.te1_approver(school_id,admin_member_id)
        AND workhub_private.te1_approver(school_id,manager_member_id))),
 (SELECT count(*)::text FROM workhub.timetable_exchange_policies WHERE active)
 UNION ALL SELECT 'TE1-02-04','교환 참여 가능 교사 수',true,
 (SELECT count(*)::text FROM workhub.memberships m WHERE workhub_private.te1_member(m.school_id,m.id))
) SELECT no,item,CASE WHEN ok THEN 'ok' ELSE 'FAIL' END AS status,detail FROM checks ORDER BY no;
"""


def integrated(m, delta):
    base = next(PREV.glob('INT-24*.sql')).read_text('utf8')
    _,data,tail = base.split('$int24data$')
    packed = json.loads(data)
    attrs = [None if ids is None else dict(packed['p'][i] for i in ids) for ids in packed['a']]
    rows = [[packed['s'][s],packed['t'][t],packed['k'][k],attrs[a]] for s,t,k,a in packed['r']] + delta
    payload = json.dumps(m.B.B.B.B.MP.S3.S2.S1.encode(rows),ensure_ascii=False,separators=(',',':'))
    tail = tail.replace('INT-24-','INT-25-').replace('63단계','64단계')
    once = m.B.replace_once
    prior = "('TC1-01',62,'TM1-01')"
    tail = once(tail, prior, prior+",\n ('TE1-01',63,'TC1-01')")
    tail = once(tail, "WHEN s.stage = 'TC1-01' THEN",
        """WHEN s.stage = 'TE1-01' THEN (to_regclass('workhub.timetable_exchange_policies') IS NOT NULL)::int
                 + (to_regprocedure('public.workhub_timetable_exchange_access()') IS NOT NULL)::int
              WHEN s.stage = 'TC1-01' THEN""")
    tail = once(tail, "'TM1-01','TC1-01')","'TM1-01','TC1-01','TE1-01')")
    return '-- INT-25 전체 통합 점검. INT-24 및 TE1-01 포함. 읽기 전용 18행, 12·13 info.\nWITH packed(v) AS (VALUES ($int25data$'+payload+'$int25data$'+tail


def verify(m, write=False):
    import gen_int_05 as G
    import policy_cases
    T,B,I,H,q = m.T,m.B,m.I,m.H,m.q
    catalog = T.scoped(T.P.K.T.scoped(B.scoped(B.B.scoped(B.B.B.scoped(B.B.B.B.scoped(G.g.gm.CATALOG_SQL))))))
    def snapshot():
        return {(kind,key):attrs for kind,key,attrs,_ in q(catalog)}
    def output(name,text):
        if write:
            (HERE/name).write_text(text,encoding='utf8',newline='\n')
        else:
            H.check(name+' 재생성 일치',(HERE/name).read_text('utf8')==text)

    sql = '\n'.join((HERE/(n+'.sql.in')).read_text('utf8') for n in ('policy','exchange'))
    guard = condition(q,sql)
    pre = "SELECT 'TE1-00' AS no,CASE WHEN "+guard+" THEN 'ok' ELSE 'STOP' END AS status;\n"
    H.check('TE1 선행 함수·권한 일치',q(pre)[0][1]=='ok')
    output('TE1-00_사전점검.sql',pre)
    install = sql.replace('-- {{guard}}',"DO $pre$\nBEGIN\n IF NOT ("+guard+
        ") THEN RAISE EXCEPTION 'TE1: 선행 함수·권한 불일치'; END IF;\nEND $pre$;")
    tables = [r[0] for r in q("""SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname)
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='r' AND n.nspname NOT IN('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_%%' ORDER BY 1""")]
    original = I.preserve(tables)
    before = snapshot()
    H.check('TE1 설치',q(install.replace('\n','\r\n'))[0][1]=='ok')
    after = snapshot()
    H.check('TE1 실제 자료·권한·예산 전체 불변',original==I.preserve(tables))
    H.check('TE1 재설치 차단',q(pre)[0][1]=='STOP')
    delta = [['TE1-01',kind,key,after.get((kind,key))] for kind,key in sorted(set(before)|set(after))
             if before.get((kind,key))!=after.get((kind,key))]
    H.check('TE1 함수 권한 불변',all(
        {k:v for k,v in attrs.items() if k!='body'} == {k:v for k,v in after[(kind,key)].items() if k!='body'}
        for (kind,key),attrs in before.items() if kind=='function'))
    output('TE1-01_학교소속교환.sql',install)
    post = postcheck(q,sql)
    m.run_checks('TE1-02',post,4)
    output('TE1-02_사후점검.sql',post)
    full = integrated(m,delta)
    m.run_checks('INT-25',full)
    output('INT-25_학교소속교환_통합점검.sql',full)
    policy_cases.tests(I)
    H.check('TE1 시험 후 원상 보존',original==I.preserve(tables))
    m.run_checks('INT-25 회귀 후',full)
