"""TM1 검증이 끝난 합성 DB에서 TC1 변경분과 INT-24를 재현한다."""
from pathlib import Path
import json
import re
import sys

HERE = Path(__file__).resolve().parent
PREV = HERE.parent / 'tm1'
sys.path.insert(0, str(HERE))


def constraints(q):
    rows = q("""SELECT conname,md5(pg_get_constraintdef(oid)) FROM pg_constraint
        WHERE conrelid='workhub.timetable_exchange_requests'::regclass AND convalidated
          AND conname IN ('timetable_exchange_requests_kind_check','timetable_exchange_requests_shape_check')
        ORDER BY conname""")
    assert len(rows) == 2
    return """(SELECT count(*)=2 FROM pg_constraint c JOIN (VALUES
 """ + ',\n '.join(f"('{name}','{h}')" for name,h in rows) + """) k(name,h)
 ON c.conname=k.name AND md5(pg_get_constraintdef(c.oid))=k.h
 WHERE c.conrelid='workhub.timetable_exchange_requests'::regclass AND c.convalidated)"""


def precheck(q, sql):
    signatures = sorted(set(re.findall(r"pg_temp\.tc1_patch\('([^']+)'", sql)) | {
        'workhub_private.t3_exchange_guard(workhub_private.actor_context,jsonb,boolean,text)',
        'workhub_private.t2_submit(workhub_private.actor_context,jsonb,text,text)',
        'workhub_private.t2_req_view(workhub.timetable_exchange_requests,workhub_private.actor_context,timestamptz)',
        'workhub_private.t2_conflicts(text,jsonb,text[])',
    })
    rows = q(r"""SELECT sig,md5(replace(p.prosrc,E'\r\n',E'\n')),p.prosecdef
        FROM unnest(%s::text[]) x(sig) JOIN pg_proc p ON p.oid=to_regprocedure(sig) ORDER BY sig COLLATE "C" """,
             (signatures,))
    assert len(rows) == len(signatures) == 9
    values = ',\n '.join(f"('{sig}','{h}',{str(sec).lower()})" for sig,h,sec in rows)
    return r"""NOT EXISTS(SELECT 1 FROM (VALUES
 """ + values + r""") e(sig,h,sec) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(e.sig)
 WHERE p.oid IS NULL OR p.proowner<>'postgres'::regrole OR p.prosecdef<>e.sec
 OR NOT coalesce(p.proconfig @> ARRAY['search_path=""'],false) OR md5(replace(p.prosrc,E'\r\n',E'\n'))<>e.h
 OR has_function_privilege('anon',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE')
 OR has_function_privilege('service_role',p.oid,'EXECUTE'))
 AND """ + constraints(q) + """
 AND to_regprocedure('workhub_private.tc1_chain(text,jsonb,text,timestamptz)') IS NULL"""


def integrated(m, delta):
    base = next(PREV.glob('INT-23*.sql')).read_text('utf8')
    _,data,tail = base.split('$int23data$')
    packed = json.loads(data)
    attrs = [None if ids is None else dict(packed['p'][i] for i in ids) for ids in packed['a']]
    rows = [[packed['s'][s],packed['t'][t],packed['k'][k],attrs[a]] for s,t,k,a in packed['r']] + delta
    payload = json.dumps(m.B.B.B.B.MP.S3.S2.S1.encode(rows),ensure_ascii=False,separators=(',',':'))
    tail = tail.replace('INT-23-','INT-24-').replace('62단계','63단계')
    once = m.B.replace_once
    prior = "('TM1-01',61,'TA1-01')"
    tail = once(tail, prior, prior+",\n ('TC1-01',62,'TM1-01')")
    tail = once(tail, "WHEN s.stage = 'TM1-01' THEN",
        """WHEN s.stage = 'TC1-01' THEN (to_regprocedure('workhub_private.tc1_chain(text,jsonb,text,timestamptz)') IS NOT NULL)::int
                 + (EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('workhub.timetable_exchange_requests')
                    AND conname='timetable_exchange_requests_kind_check' AND position('chain' IN pg_get_constraintdef(oid))>0))::int
              WHEN s.stage = 'TM1-01' THEN""")
    tail = once(tail, "'TA1-01','TM1-01')","'TA1-01','TM1-01','TC1-01')")
    return '-- INT-24 전체 통합 점검. INT-23 및 TC1-01 포함. 읽기 전용 18행, 12·13 info.\nWITH packed(v) AS (VALUES ($int24data$'+payload+'$int24data$'+tail


def verify(m, write=False):
    import gen_int_05 as G
    import chain_cases
    T,B,I,H,q = m.T,m.B,m.I,m.H,m.q
    catalog = T.scoped(T.P.K.T.scoped(B.scoped(B.B.scoped(B.B.B.scoped(B.B.B.B.scoped(G.g.gm.CATALOG_SQL))))))
    def snapshot():
        return {(kind,key):attrs for kind,key,attrs,_ in q(catalog)}
    def output(name,text):
        if write:
            (HERE/name).write_text(text,encoding='utf8',newline='\n')
        else:
            H.check(name+' 재생성 일치',(HERE/name).read_text('utf8')==text)

    sql = (HERE/'chain.sql.in').read_text('utf8')
    condition = precheck(q,sql)
    pre = "SELECT 'TC1-00' AS no,CASE WHEN "+condition+" THEN 'ok' ELSE 'STOP' END AS status;\n"
    H.check('TC1 선행 함수·제약·권한 일치',q(pre)[0][1]=='ok')
    output('TC1-00_사전점검.sql',pre)
    install = sql.replace('-- {{guard}}',"DO $pre$\nBEGIN\n IF NOT ("+condition+
        ") THEN RAISE EXCEPTION 'TC1: 선행 함수·제약·권한 불일치'; END IF;\nEND $pre$;")
    tables = [r[0] for r in q("""SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname)
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='r' AND n.nspname NOT IN('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_%%' ORDER BY 1""")]
    original = I.preserve(tables)
    before = snapshot()
    H.check('TC1 설치',q(install.replace('\n','\r\n'))[0][1]=='ok')
    after = snapshot()
    H.check('TC1 실제 자료·권한·예산 전체 불변',original==I.preserve(tables))
    H.check('TC1 재설치 차단',q(pre)[0][1]=='STOP')
    delta = [['TC1-01',kind,key,after.get((kind,key))] for kind,key in sorted(set(before)|set(after))
             if before.get((kind,key))!=after.get((kind,key))]
    H.check('TC1 함수 권한 불변',all(
        {k:v for k,v in attrs.items() if k!='body'} == {k:v for k,v in after[(kind,key)].items() if k!='body'}
        for (kind,key),attrs in before.items() if kind=='function'))
    output('TC1-01_연쇄교환.sql',install)
    # TM1의 동의·승인 관련 선행 함수도 새 기준으로 함께 점검한다.
    import importlib.util
    spec = importlib.util.spec_from_file_location('tc1_prev',PREV/'build_checks.py')
    prev = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(prev)
    source = next(PREV.glob('TM1-01*.sql')).read_text('utf8') + sql.replace('pg_temp.tc1_patch','pg_temp.tm1_patch')
    source += "\npg_temp.tm1_patch('workhub_private.tc1_chain(text,jsonb,text,timestamptz)'"
    post = prev.postcheck(q,source).replace('TM1-02-','TC1-02-').replace('시간표 위임 설치 직후와 부여·회수 후 모두 5행','연쇄 교환과 시간표 위임 6행')
    post = post.replace(') SELECT no,item,', " UNION ALL SELECT 'TC1-02-06','교환 종류·수업 수 제약',"+
        constraints(q)+",'2'\n) SELECT no,item,")
    m.run_checks('TC1-02',post,6)
    output('TC1-02_사후점검.sql',post)
    full = integrated(m,delta)
    m.run_checks('INT-24',full)
    output('INT-24_연쇄교환_통합점검.sql',full)
    chain_cases.tests(I)
    H.check('TC1 시험 후 원상 보존',original==I.preserve(tables))
    m.run_checks('INT-24 회귀 후',full)
