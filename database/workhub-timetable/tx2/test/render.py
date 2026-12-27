"""교환의 원본 함수와 보강 파일을 조합한다. 전용 빈 임시 PostgreSQL 외의 실행은 거부한다."""
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parents[1]
TT = HERE.parent


def source(folder, mask):
    path, = folder.glob(mask)
    return path.read_text('utf-8')


def function(sql, name):
    marker = 'CREATE FUNCTION workhub_private.' + name + '('
    return marker + sql.split(marker, 1)[1].split('$$;', 1)[0] + '$$;\n'


def earlier(name):
    # 배포한 T2 서명, T3 교환 본문에 TM1·TC1·TE1의 보강을 같은 순서로 입힌다.
    definition = function(source(TT / 't2', ('T2-03' if name == 't2_get' else 'T2-04') + '_*.sql'), name)
    if name != 't2_get':
        hook = source(TT / 't3', 'T3-03_*.sql')
        body = hook.split("proname='" + name + "';", 1)[1].split('$t3body$')[1]
        definition = definition.split('$$')[0] + '$$' + body + '$$;\n'
    for path in ('tm1', 'tc1', 'te1'):
        patches = source(TT / path, path.upper() + '-01_*.sql')
        start = "SELECT pg_temp." + path + "_patch('workhub_private." + name + "("
        for part in patches.split(start)[1:]:
            statements = part.split("',", 1)[1].lstrip()
            if statements.startswith('$$'):
                old, new = statements.split('$$')[1:4:2]
            else:
                old, new = re.match(r"'([^']*)',\s*'([^']*)'", statements).groups()
            if old not in definition:
                raise ValueError('교환 원문이 다릅니다. ' + name)
            definition = definition.replace(old, new)
    return definition


def render():
    model = source(TT / 't2', 'T2-01_*.sql')
    query = source(TT / 't2', 'T2-03_*.sql')
    chain = source(TT / 'tc1', 'TC1-01_*.sql')
    chain = 'CREATE FUNCTION workhub_private.tc1_chain(' + chain.split(
        'CREATE FUNCTION workhub_private.tc1_chain(', 1)[1].split('$tc$;', 1)[0] + '$tc$;'
    file = lambda mask: source(HERE, mask)
    patch = lambda mask: file(mask).split('\nBEGIN;\n', 1)[1].split('\nCOMMIT;\n', 1)[0]
    table = lambda mask: file(mask).strip().removesuffix(';')
    return '\n'.join([
        source(HERE / 'test', 'fixture.sql'),
        *(function(source(TT.parent / 'workhub' / 'p2','P2-01_*.sql'), n) for n in ('p2_canonical','p2_sha')),
        *(function(model, n) for n in ('t2_ts', 't2_day', 't2_time', 't2_at', 't2_parse_ts', 't2_targets', 't2_lesson', 't2_unavailable', 't2_conflicts')),
        function(query, 't2_vlesson'),
        chain,
        *(earlier(n) for n in ('t2_get', 't2_exchange_calc', 't2_action')),
        'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA workhub_private FROM PUBLIC;',
        'CREATE TEMP TABLE pre AS ' + table('TX2-00*') + ';',
        patch('TX2-01*'),
        patch('TX2-02*'),
        'CREATE TEMP TABLE post AS ' + table('TX2-03*') + ';',
        source(HERE / 'test', 'cases.sql'),
        'ROLLBACK;',
        "SELECT 'TX2 합성 검증 완료';",
    ])


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(render())
