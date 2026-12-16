"""INT-20 전체 체인 위에 HA1·TA1을 차례로 설치하고 재검증한다. 외부 DSN 및 기존 DB 연결 금지."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
HA = ROOT/'database/workhub-ai-policy/ha1'
TA = ROOT/'database/workhub-timetable/ta1'
WRITE = sys.argv[1:] == ['--write']
if sys.argv[1:] and not WRITE:
    raise SystemExit('지원 인자: --write 또는 생략')
sys.argv = [sys.argv[0]]
os.environ.setdefault('WORKHUB_DEPLOYMENT_TEST_PORT', '55855')
spec = importlib.util.spec_from_file_location('int22_int20', ROOT/'database/workhub-teacher-roster/tr3/build_checks.py')
T = importlib.util.module_from_spec(spec)
spec.loader.exec_module(T)
I, H, B, q = T.I, T.H, T.B, T.q


def write_or_check(path, text):
    if WRITE:
        path.write_text(text, encoding='utf-8', newline='\n')
    else:
        H.check(path.name+' 재생성 일치', path.read_text('utf-8') == text)


def package():
    """설치 파일과 분리한 읽기 전용 점검 목록. 원문은 UTF-8 LF 기준으로 고정한다."""
    sources=[
        (HERE/'INT-22_시수도우미와보강승인_통합점검.sql',18),
        (HA/'HA1-02_사후점검.sql',5),
        (TA/'TA1-02_사후점검.sql',6),
    ]
    files=[]
    for path, rows in sources:
        content=path.read_text('utf-8').encode('utf-8')
        files.append(dict(file=path.name,source=path.relative_to(ROOT).as_posix(),bytes=len(content),
                          sha256=hashlib.sha256(content).hexdigest(),rows=rows))
    manifest=dict(version=4,encoding='UTF-8, LF',postcheck='INT-22',baseline='INT-20 + HA1-01 + TA1-01',files=files)
    write_or_check(HERE/'sql-package.json', json.dumps(manifest, ensure_ascii=False, indent=2)+'\n')


def assemble(base, delta, seq, predicate):
    old, new = 'INT-'+str(seq-1), 'INT-'+str(seq)
    prev, stage = (('TR3-01','HA1-01') if seq == 21 else ('HA1-01','TA1-01'))
    previous = 'KX1-01' if seq == 21 else 'TR3-01'
    chunk = base.split('$int'+str(seq-1)+'data$')
    packed = json.loads(chunk[1])
    attrs = [None if ids is None else dict(packed['p'][i] for i in ids) for ids in packed['a']]
    rows = [[packed['s'][s], packed['t'][t], packed['k'][k], attrs[a]] for s,t,k,a in packed['r']] + delta
    payload = json.dumps(B.B.B.B.MP.S3.S2.S1.encode(rows), ensure_ascii=False, separators=(',',':'))
    tail = chunk[2].replace(old+'-', new+'-').replace(str(seq+38)+'단계',str(seq+39)+'단계')
    prior = f"('{prev}',{seq+37},'{previous}')"
    tail = B.replace_once(tail, prior, prior+f",\n ('{stage}',{seq+38},'{prev}')")
    tail = B.replace_once(tail, f"WHEN s.stage = '{prev}' THEN",
        f"WHEN s.stage = '{stage}' THEN {predicate}\n              WHEN s.stage = '{prev}' THEN")
    tail = B.replace_once(tail, f"'{previous}','{prev}')", f"'{previous}','{prev}','{stage}')")
    delim = '$int'+str(seq)+'data$'
    return f'-- {new} 전체 통합 점검. {old} 및 {stage} 포함. 읽기 전용 18행, 12·13 info.\nWITH packed(v) AS (VALUES ('+delim+payload+delim+tail


def run_checks(name, source, n=18):
    rows=q(source)
    if len(rows)!=n or any(row[2]!=('info' if n==18 and row[0][-2:] in ('12','13') else 'ok') for row in rows):
        print(name,json.dumps(rows,ensure_ascii=False,default=str),flush=True)
        raise AssertionError(name)
    H.check(name+' 전체 기준 FAIL 0',True)


def tests():
    T.tests()
    verify()


def verify():
    import gen_int_05 as G
    catalog=T.scoped(T.P.K.T.scoped(B.scoped(B.B.scoped(B.B.B.scoped(B.B.B.B.scoped(G.g.gm.CATALOG_SQL))))))

    def snapshot():
        return {(kind,key):attrs for kind,key,attrs,_ in q(catalog)}

    tables=[r[0] for r in q("""SELECT quote_ident(n.nspname)||'.'||quote_ident(c.relname)
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='r' AND n.nspname NOT IN('pg_catalog','information_schema')
          AND n.nspname NOT LIKE 'pg_%%' ORDER BY 1""")]

    original = I.preserve(tables)
    before=snapshot()
    install=(HA/'HA1-01_시수도우미_월예산.sql').read_text('utf-8')
    with H.connect(db=I.DB) as conn, conn.cursor() as cur:
        cur.execute('BEGIN')
        cur.execute("CREATE OR REPLACE FUNCTION workhub_private.p10_lock(p_school text) RETURNS void LANGUAGE sql SET search_path='' AS $$SELECT pg_sleep(0)$$")
        cur.execute('SAVEPOINT guard')
        try:
            cur.execute(install)
            raise AssertionError('HA1 선행 잠금 함수 훼손 허용')
        except H.psycopg2.Error as err:
            H.check('HA1 선행 잠금 훼손 거부','선행 함수' in str(err))
        cur.execute('ROLLBACK TO guard')
        cur.execute("SELECT to_regprocedure('public.workhub_ai_hours_budget(uuid,text)')")
        H.check('HA1 설치 거부 시 부분 생성 없음',cur.fetchone()[0] is None)
        cur.execute('ROLLBACK')
    q(install.replace('\n','\r\n'))
    H.check('HA1 설치 전후 원장·권한 등 전체 표 유지',I.preserve(tables)==original)
    after=snapshot()
    delta=[['HA1-01',kind,key,after.get((kind,key))] for kind,key in sorted(set(before)|set(after))
           if before.get((kind,key))!=after.get((kind,key))]
    H.check('HA1 서버용 시수 함수만 추가',len(delta)==2 and all(
        k=='function' and name.startswith('public.workhub_ai_hours_') and a['eff']=='service_role' and a['exec']=='service_role'
        for _,k,name,a in delta))
    first=assemble(T.TARGET.read_text('utf-8'),delta,21,
        "(to_regprocedure('public.workhub_ai_hours_budget(uuid,text)') IS NOT NULL)::int + (to_regprocedure('public.workhub_ai_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb)') IS NOT NULL)::int")
    post=(HA/'HA1-02_사후점검.sql').read_text('utf-8')
    run_checks('HA1-02',post,5)
    run_checks('INT-21',first)
    for label,mutation in [
        ('실행권한 노출','GRANT EXECUTE ON FUNCTION public.workhub_ai_hours_budget(uuid,text) TO authenticated'),
        ('예약 함수 누락','DROP FUNCTION public.workhub_ai_hours_prepare(uuid,text,text,text,text,text,jsonb,jsonb)'),
    ]:
        with H.connect(db=I.DB) as conn, conn.cursor() as cur:
            cur.execute('BEGIN')
            cur.execute(mutation)
            for name,sql in [('HA1-02',post),('INT-21',first)]:
                cur.execute(sql)
                H.check(name+' '+label+' 훼손 검출',any(r[2]=='FAIL' for r in cur.fetchall()))
            cur.execute('ROLLBACK')
    write_or_check(HA/'INT-21_시수도우미포함_통합점검.sql', first)
    sys.path.insert(0,str(HA/'test'))
    import ha1_cases
    ha1_cases.tests(I)
    run_checks('HA1-02 시험 후',post,5)
    verify_ta1(first, snapshot, tables)


def verify_ta1(base, snapshot, tables):
    before = snapshot()
    protected = I.preserve(tables)
    install = (TA/'TA1-01_교과보강_승인.sql').read_text('utf-8')
    q(install.replace('\n','\r\n'))
    H.check('TA1 설치 전후 기존 표 자료·역할·원장 모두 유지', I.preserve(tables)==protected)
    after = snapshot()
    delta = [['TA1-01',kind,key,after.get((kind,key))] for kind,key in sorted(set(before)|set(after))
             if before.get((kind,key))!=after.get((kind,key))]
    H.check('TA1 기존 함수 보안·실행 권한 불변',all(
        {k:v for k,v in attrs.items() if k!='body'} == {k:v for k,v in after[(kind,key)].items() if k!='body'}
        for (kind,key),attrs in before.items() if kind=='function'))
    full = assemble(base,delta,22,
        "(to_regprocedure('public.workhub_timetable_course_hours(text,integer)') IS NOT NULL)::int + (to_regprocedure('workhub_private.ta1_input(jsonb)') IS NOT NULL)::int")
    run_checks('INT-22',full)
    post = (TA/'TA1-02_사후점검.sql').read_text('utf-8')
    run_checks('TA1-02',post,6)
    with H.connect(db=I.DB) as conn, conn.cursor() as cur:
        cur.execute('BEGIN')
        cur.execute("GRANT EXECUTE ON FUNCTION workhub_private.ta1_input(jsonb) TO authenticated")
        cur.execute(full)
        H.check('INT-22 내부 보강 권한 유출 감지',any(r[2]=='FAIL' for r in cur.fetchall()))
        cur.execute('ROLLBACK')
    write_or_check(HERE/'INT-22_시수도우미와보강승인_통합점검.sql',full)
    package()
    sys.path.insert(0,str(TA/'test'))
    import ta1_cases
    ta1_cases.configure(I)
    ta1_cases.tests()
    run_checks('HA1-02 보강 회귀 후', (HA/'HA1-02_사후점검.sql').read_text('utf-8'), 5)
    run_checks('TA1-02 보강 회귀 후',post,6)
    run_checks('INT-22 보강 회귀 후',full)
    print('HA1·TA1 전체 점검 PASS', H.PASS, 'FAIL 0', flush=True)


I.H.tests=tests
if __name__=='__main__':
    H.main()
