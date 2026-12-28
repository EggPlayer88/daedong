"""TX4 합성 시험에서 학교별 교환 검사 원문을 복원하고 TX5를 같은 트랜잭션에 적용한다."""
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parents[1]
TT = HERE.parent


def exchange_function(source, function, name, step, upgrade):
    # 교환 대상 교사의 재직 검사와 학기 잠금도 설치 순서대로 복원한다.
    definition = function(source(TT / 't3', step + '_*.sql'), name)
    patches = source(TT / upgrade, upgrade.upper() + '-01_*.sql')
    marker = f"SELECT pg_temp.{upgrade}_patch('workhub_private.{name}("
    for part in patches.split(marker)[1:]:
        old, new = part.split("',", 1)[1].split('$$')[1:4:2]
        if definition.count(old) != 1:
            raise ValueError(f'{name} 원문이 다릅니다.')
        definition = definition.replace(old, new)
    return definition.replace('CREATE FUNCTION ', 'CREATE OR REPLACE FUNCTION ', 1)


def render():
    prior = runpy.run_path(str(TT / 'tx2/test/render.py'))
    src = prior['source']
    tx4 = runpy.run_path(str(TT / 'tx4/test/render.py'))['render']()
    tx3_cases = src(TT / 'tx3/test', 'cases.sql')
    tx4_cases = src(TT / 'tx4/test', 'cases.sql')
    setup, following = tx4.split(tx3_cases)
    between, remaining = following.split(tx4_cases)
    # TX4에서는 보강 시험 전에만 학기를 넣었다. TX5부터는 교환 조회 전에도 학기가 필요하다.
    term = "INSERT INTO workhub.terms VALUES('school','term','open','2080-09-01','base','2080-03-01');"
    if tx4_cases.count(term) != 1:
        raise ValueError('합성 학기 설정이 다릅니다.')
    patch = src(HERE, 'TX5-01*').split('\nBEGIN;\n')[1].split('\nCOMMIT;\n')[0]
    pre, post = src(HERE, 'TX5-00*'), src(HERE, 'TX5-02*')
    if pre.strip().removesuffix(';') not in patch or post.strip().removesuffix(';') not in patch:
        raise ValueError('트랜잭션 안팎의 사전·사후 점검이 다릅니다.')
    return '\n'.join([
        setup,
        exchange_function(src, prior['function'], 't3_exchange_guard', 'T3-03', 'te1'),
        exchange_function(src, prior['function'], 't3_lock_members', 'T3-02', 'tm1'),
        src(HERE / 'test', 'fixture.sql'),
        'CREATE TEMP TABLE tx5_pre AS ' + pre,
        patch, 'CREATE TEMP TABLE tx5_post AS ' + post,
        'CREATE TEMP TABLE tx5_repeat AS ' + pre,
        "SELECT pg_temp.expect((SELECT count(*)=4 FROM tx5_repeat WHERE status='FAIL'), '교체한 네 함수 재설치 차단');",
        "SELECT pg_temp.expect((SELECT data=pg_temp.inventory() FROM prior_data), '적용 전후 수업·교환·보강 자료 그대로');",
        tx3_cases, between, tx4_cases.replace(term, ''),
        src(HERE / 'test', 'cases.sql'),
        remaining.replace('TX4 합성 검증 완료', 'TX5 합성 검증 완료'),
    ])


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(render())
