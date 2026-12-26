"""빈 임시 PostgreSQL 17용 합성 회귀 SQL을 생성한다. DB 접속은 하지 않는다."""
from hashlib import md5
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parents[1]
DB = HERE.parents[1]
SIGNATURE = 'workhub_private.t2_publish_plan('


def source(folder, pattern):
    path, = folder.glob(pattern)
    return path.read_text('utf-8')


def function(src, name):
    marker = 'CREATE FUNCTION workhub_private.' + name + '('
    return marker + src.split(marker, 1)[1].split('$$;', 1)[0] + '$$;\n'


def render():
    # AF1과 TR3는 확정 원문을 그대로 읽어 INT-26에 기록된 지문과 비교한다.
    af = source(DB / 'workhub-annual/af1', 'AF1-04_*.sql')
    body = af.split("DO $af$ DECLARE f regprocedure:='" + SIGNATURE)[1].split('$body$')[1]
    tr = source(DB / 'workhub-teacher-roster/tr3', 'TR3-01_*.sql')
    entry, = (e for e in json.loads(tr.split('$patches$')[1]) if e[0].startswith(SIGNATURE))
    if md5(body.encode()).hexdigest() != entry[1]:
        raise ValueError('AF1 원문이 다릅니다.')
    for before, after, count in entry[3]:
        if body.count(before) != count:
            raise ValueError('TR3 보강 위치가 다릅니다.')
        body = body.replace(before, after)
    if md5(body.encode()).hexdigest() != '9590c3611beb2d233fe3c22241d31d66':
        raise ValueError('TR3 원문이 다릅니다.')

    t2 = HERE.parent / 't2'
    model = source(t2, 'T2-01_*.sql')
    publish = source(t2, 'T2-03_*.sql')
    plan = function(publish, 't2_publish_plan').split('$$')[0] + '$$' + body + '$$;'
    t3 = source(HERE.parent / 't3', 'T3-02_*.sql')
    closed = af.split("DO $af$ DECLARE f regprocedure:='workhub_private.t3_closed(")[1].split('$body$')[1]
    school_day = function(t3, 't3_closed').split('$$')[0] + '$$' + closed + '$$;'
    install = source(HERE, 'TW1-01_*.sql')
    # 합성 개체부터 설치·검증까지 한 트랜잭션에서 끝낸 뒤 항상 롤백한다.
    patch = install.split('\nBEGIN;\n', 1)[1].split('\nCOMMIT;\n', 1)[0]
    precheck = source(HERE, 'TW1-00_*.sql').strip().removesuffix(';')
    postcheck = source(HERE, 'TW1-02_*.sql').strip().removesuffix(';')
    return '\n'.join([
        source(HERE / 'test', 'fixture.sql'),
        *(function(model, name) for name in ('t2_at', 't2_new_id', 't2_conflicts')),
        school_day,
        plan,
        'REVOKE EXECUTE ON FUNCTION ' + entry[0] + ' FROM PUBLIC;',
        source(HERE / 'test', 'before.sql'),
        'CREATE TEMP TABLE baseline AS ' + precheck + ';',
        patch,
        'CREATE TEMP TABLE result AS ' + postcheck + ';',
        source(HERE / 'test', 'after.sql'),
        'ROLLBACK;',
        "SELECT 'TW1 합성 검증 완료' AS result;",
        '',
    ])


if __name__ == '__main__':
    script = render()
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(script)
