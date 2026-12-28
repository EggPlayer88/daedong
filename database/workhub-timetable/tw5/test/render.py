"""TW4의 빈 임시 DB에서 TX4 원장 판정과 TW5를 설치하고 기존 검증까지 다시 실행한다."""
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parents[1]
TT = HERE.parent


def render():
    old = runpy.run_path(str(TT / 'tw1/test/render.py'))
    src = old['source']
    sql = runpy.run_path(str(TT / 'tw4/test/render.py'))['render']()
    tx = src(TT / 'tx4', 'TX4-01*')
    install = '\n'.join([
        old['function'](src(TT / 't2', 'T2-01*'), 't2_day'),
        tx[tx.index('CREATE FUNCTION workhub_private.tx4_trace'):tx.index('DO $patch$')],
        src(HERE / 'test', 'fixture.sql'),
        'CREATE TEMP TABLE tw5_pre AS ' + src(HERE, 'TW5-00*'),
        src(HERE, 'TW5-01*').split('\nBEGIN;\n')[1].split('\nCOMMIT;\n')[0],
        'CREATE TEMP TABLE tw5_post AS ' + src(HERE, 'TW5-02*'),
    ])
    for key, value in [
        ('SAVEPOINT with_tw4;', install + '\nSAVEPOINT with_tw4;'),
        ('SAVEPOINT extra;', 'SAVEPOINT tw5;\n' + src(HERE / 'test', 'cases.sql') +
         '\nROLLBACK TO tw5;\nSAVEPOINT extra;'),
        ('TW4 합성 검증 완료', 'TW5 합성 검증 완료'),
    ]:
        if sql.count(key) != 1:
            raise ValueError(f'TW4 합성 시험의 위치를 확인해 주세요. {key}')
        sql = sql.replace(key, value)
    return sql


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(render())
