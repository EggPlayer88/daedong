"""TW1의 격리 시험과 같은 트랜잭션에서 TW2 설치·변경·교환 후보를 확인한다."""
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parents[1]


def render():
    v = runpy.run_path(str(HERE.parent / 'tw1/test/render.py'))
    sql = v['render']()
    sql = sql.replace('school_today date);', 'school_today date, membership_id text);').replace(
        "'2026-12-20'::date)::workhub_private.actor_context", "'2026-12-20'::date,'manager')::workhub_private.actor_context")
    sql = sql.replace('DO $cases$', 'SAVEPOINT initial;\nDO $cases$')
    t2 = HERE.parent / 't2'
    model = v['source'](t2, 'T2-01_*.sql')
    apply = v['function'](v['source'](t2, 'T2-03_*.sql'), 't2_publish_apply')
    src = v['source']
    install = src(HERE, 'TW2-01_*.sql').split('\nBEGIN;\n')[1].split('\nCOMMIT;\n')[0]
    extra = '\n'.join([
        'ROLLBACK TO SAVEPOINT initial;',
        src(HERE / 'test', 'fixture.sql'), apply,
        'REVOKE EXECUTE ON FUNCTION workhub_private.t2_publish_apply(workhub_private.actor_context,jsonb,text,text,timestamptz) FROM PUBLIC;',
        *(v['function'](model, name) for name in ('t2_ts', 't2_time', 't2_targets', 't2_unavailable')),
        'CREATE TEMP TABLE tw2_pre AS ' + src(HERE, 'TW2-00_*.sql'), install,
        'CREATE TEMP TABLE tw2_post AS ' + src(HERE, 'TW2-02_*.sql'),
        src(HERE / 'test', 'checks.sql'),
    ])
    return sql.split('\nROLLBACK;\n')[0] + '\n' + extra + "\nROLLBACK;\nSELECT 'TW2 합성 검증 완료';\n"


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as f:
        f.write(render())
