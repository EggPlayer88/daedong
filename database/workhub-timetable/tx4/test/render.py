"""실제 TX3와 TI2의 교환·대강·보강 함수를 한 합성 원장에 조립한다."""
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parents[1]
TT = HERE.parent


def render():
    helper = runpy.run_path(str(TT / 'ti2/test/render.py'))
    src, prior, func = (helper[key] for key in ('source', 'prior', 'function'))
    tx3 = runpy.run_path(str(TT / 'tx3/test/render.py'))['render']()
    marker = src(TT / 'tx3/test', 'cases.sql')
    setup, remaining = tx3.split(marker)
    patch = lambda path, mask: src(path, mask).split('\nBEGIN;\n')[1].split('\nCOMMIT;\n')[0]
    return '\n'.join([
        setup, src(HERE / 'test', 'fixture.sql'),
        func(src(TT.parent / 'workhub/p7', 'P7-01*'), 'p7_text'),
        func(src(TT / 't2', 'T2-04*'), 't2_time_ok'),
        prior('t3_input'), prior('t3_plan'), prior('t3_apply'),
        'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA workhub_private FROM PUBLIC;',
        patch(TT / 'ti2', 'TI2-01*'),
        'CREATE TEMP TABLE tx4_pre AS ' + src(HERE, 'TX4-00*'),
        patch(HERE, 'TX4-01*'),
        'CREATE TEMP TABLE tx4_post AS ' + src(HERE, 'TX4-02*'),
        # 새 판으로 이전 교환 검사를 모두 반복한다.
        marker, src(HERE / 'test', 'cases.sql'),
        remaining.replace('TX3 합성 검증 완료', 'TX4 합성 검증 완료'),
    ])


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(render())
