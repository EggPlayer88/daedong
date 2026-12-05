"""INT-18까지의 합성 회귀와 KX1을 검증한다. 이전 통합 파일은 변경하지 않는다."""
from pathlib import Path
import hashlib
import importlib.util
import json
import os
import sys

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
WRITE = sys.argv[1:] == ['--write']
if sys.argv[1:] and not WRITE:
    raise SystemExit('지원 인자: --write 또는 생략')
sys.argv = [sys.argv[0]]
os.environ.setdefault('WORKHUB_DEPLOYMENT_TEST_PORT', '55851')
spec = importlib.util.spec_from_file_location('int19_int18', ROOT/'database/workhub-knowledge-retrieval/kr1/build_checks.py')
K = importlib.util.module_from_spec(spec)
spec.loader.exec_module(K)
I, H, B, q = K.I, K.H, K.B, K.q
TARGET = HERE/'INT-19_학교자료엑셀포함_통합점검.sql'
KX = ROOT/'database/workhub-knowledge-xlsx/kx1'


def assemble(base, delta):
    packed = json.loads(base.split('$int18data$')[1])
    attrs = [None if ids is None else dict(packed['p'][i] for i in ids) for ids in packed['a']]
    rows = [[packed['s'][s], packed['t'][t], packed['k'][k], attrs[a]] for s, t, k, a in packed['r']] + delta
    payload = json.dumps(B.B.B.B.MP.S3.S2.S1.encode(rows), ensure_ascii=False, separators=(',', ':'))
    tail = base.split('$int18data$')[2].replace('INT-18-', 'INT-19-').replace('57단계', '58단계')
    tail = B.replace_once(tail, "('XF1-01',56,'KR1-01')", "('XF1-01',56,'KR1-01'),\n ('KX1-01',57,'XF1-01')")
    tail = B.replace_once(tail, "WHEN s.stage = 'XF1-01' THEN", "WHEN s.stage = 'KX1-01' THEN (to_regclass('workhub_private.kx1_installs') IS NOT NULL)::int + (to_regprocedure('public.workhub_knowledge_document_readiness(text)') IS NOT NULL)::int\n              WHEN s.stage = 'XF1-01' THEN")
    tail = B.replace_once(tail, "'KR1-01','XF1-01')", "'KR1-01','XF1-01','KX1-01')")
    return '-- INT-19: 기존 INT-18 + 학교 자료 XLSX 본문 가져오기 KX1. 읽기 전용 18행, 12·13 info.\nWITH packed(v) AS (VALUES ($int19data$'+payload+'$int19data$'+tail


def tests():
    original_int18 = K.TARGET.read_bytes()
    K.tests()
    import gen_int_05 as G
    catalog = K.T.scoped(B.scoped(B.B.scoped(B.B.B.scoped(B.B.B.B.scoped(G.g.gm.CATALOG_SQL)))))
    snapshot = lambda: {(kind, key): attrs for kind, key, attrs, _ in q(catalog)}
    sys.path.insert(0, str(KX/'test'))
    import kx1_cases as X
    X.configure(I)
    before = snapshot()
    X.install_and_check()
    after = snapshot()
    delta = [['KX1-01', kind, key, after.get((kind, key))] for kind, key in sorted(set(before)|set(after)) if before.get((kind, key)) != after.get((kind, key))]
    candidate = assemble(B.read(K.TARGET), delta)
    rows = q(candidate)
    H.check('INT-19 KX1 포함 18행 FAIL 0', len(rows) == 18 and all(row[2] != 'FAIL' for row in rows))
    H.check('INT-19 생성은 기존 INT-18 원본을 보존', K.TARGET.read_bytes() == original_int18)
    for label, mutation in [
        ('학교 자료 검사 내부 함수 권한 누출', 'GRANT EXECUTE ON FUNCTION workhub_private.kx1_result_ok(jsonb,workhub.knowledge_files) TO authenticated'),
        ('학교 활성표 RLS 중지', 'ALTER TABLE workhub_private.kx1_school_activations DISABLE ROW LEVEL SECURITY'),
        ('원본 경로 제약 약화', 'ALTER TABLE workhub.knowledge_files DROP CONSTRAINT knowledge_files_path_check; ALTER TABLE workhub.knowledge_files ADD CONSTRAINT knowledge_files_path_check CHECK (true)'),
        ('설치 기록 불변 해제', 'ALTER TABLE workhub_private.kx1_installs DISABLE TRIGGER kx1_install_immutable'),
    ]:
        with H.connect(db=I.DB) as connection:
            with connection.cursor() as cur:
                cur.execute('BEGIN')
                cur.execute(mutation)
                cur.execute(candidate)
                H.check('INT-19 '+label+' 훼손 검출', any(row[2] == 'FAIL' for row in cur.fetchall()))
                cur.execute('ROLLBACK')
    if WRITE:
        TARGET.write_text(candidate, encoding='utf-8', newline='\n')
    else:
        H.check('INT-19 재생성 일치', B.read(TARGET) == candidate)
    manifest = {'postcheck': 'INT-19', 'baseline': 'INT-18 + KX1-01', 'rows': 18,
                'source': TARGET.relative_to(ROOT).as_posix(), 'bytes': len(candidate.encode()),
                'sha256': hashlib.sha256(candidate.encode()).hexdigest(), 'deltaObjects': len(delta)}
    if WRITE:
        (HERE/'checks.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', encoding='utf-8', newline='\n')
    else:
        H.check('INT-19 해시 일치', json.loads(B.read(HERE/'checks.json')) == manifest)
    print('KR1·XF1·KX1 전체 기준 PASS', H.PASS, 'FAIL 0', flush=True)


I.H.tests = tests
if __name__ == '__main__':
    I.H.main()
