"""TX2 합성 트랜잭션에 보강 연결과 TX3를 추가한다. 실제 DB에는 접속하지 않는다."""
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parents[1]


def render():
    prior = runpy.run_path(str(HERE.parent / 'tx2/test/render.py'))
    src = prior['source']
    sql = prior['render']()
    setup, checks = sql.split("SELECT pg_temp.expect(jsonb_array_length(pg_temp.view_week()", 1)
    cases = "SELECT pg_temp.expect(jsonb_array_length(pg_temp.view_week()" + checks.split('\nROLLBACK;')[0]
    return '\n'.join([
        setup,
        src(HERE / 'test', 'fixture.sql'),
        'CREATE TEMP TABLE tx3_pre AS ' + src(HERE, 'TX3-00*'),
        src(HERE, 'TX3-01*').split('\nBEGIN;\n')[1].split('\nCOMMIT;\n')[0],
        'CREATE TEMP TABLE tx3_post AS ' + src(HERE, 'TX3-02*'),
        src(HERE / 'test', 'cases.sql'),
        # 원래 36개 교환 검사도 새 판의 함수로 다시 실행한다.
        cases, 'ROLLBACK;', "SELECT 'TX3 합성 검증 완료';"
    ])


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(render())
