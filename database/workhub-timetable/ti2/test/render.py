"""빈 임시 PostgreSQL 17 전용. 학교 계정이나 운영 저장소에 연결하지 않는다."""
from pathlib import Path
import runpy
import re
import sys

HERE = Path(__file__).resolve().parents[1]
TT = HERE.parent
helpers = runpy.run_path(str(TT / 'tw1/test/render.py'))
source, function = helpers['source'], helpers['function']


def prior(name):
    original = function(source(TT / 't3', 'T3-02*'), name)
    header, body = original.split('$$')[:2]
    if name == 't3_plan':
        body = source(TT.parent / 'workhub-annual/af1', 'AF1-04*').split(
            "DO $af$ DECLARE f regprocedure:='workhub_private.t3_plan(")[1].split('$body$')[1]
    ta1 = source(TT / 'ta1', 'TA1-01*')
    for old, new in re.findall(r'\$old\$(.*?)\$old\$,\s*\$new\$(.*?)\$new\$', ta1, re.S):
        if old in body:
            body = body.replace(old, new)
    body = body.replace('workhub_private.p5_manager(', 'workhub_private.tm1_manager(')
    return header + '$$' + body + '$$;'


def render():
    # TW2는 실제 공개 계획·적용, TI2는 T3 입력과 계획·적용 원문을 검증한다.
    base = runpy.run_path(str(TT / 'tw2/test/render.py'))['render']()
    base = base.replace('school_today date, membership_id text);',
                        'school_today date, membership_id text,account_id text);').replace(
        "::date,'manager')::workhub_private.actor_context", "::date,'manager','manager')::workhub_private.actor_context")
    model = source(TT / 't2', 'T2-01*')
    p2 = source(TT.parent / 'workhub/p2', 'P2-01*')
    p7 = source(TT.parent / 'workhub/p7', 'P7-01*')
    test = HERE / 'test'
    install = source(HERE, 'TI2-01*').split('\nBEGIN;\n')[1].split('\nCOMMIT;\n')[0]
    extra = '\n'.join([
        source(test, 'fixture.sql'),
        *(function(p2, name) for name in ('p2_int', 'p2_exact')),
        *(function(p7, name) for name in ('p7_text', 'p7_id', 'p7_pos')),
        *(function(model, name) for name in ('t2_day', 't2_parse_ts')),
        function(source(TT / 't2', 'T2-04*'), 't2_time_ok'),
        prior('t3_input'), prior('t3_plan'), prior('t3_apply'),
        'REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA workhub_private FROM PUBLIC;',
        source(test, 'before.sql'),
        'CREATE TEMP TABLE ti_pre AS ' + source(HERE, 'TI2-00*'),
        install,
        'CREATE TEMP TABLE ti_post AS ' + source(HERE, 'TI2-02*'),
        source(test, 'checks.sql'),
    ])
    return base.replace('SAVEPOINT example;', 'SAVEPOINT example;\n' + extra + '\nROLLBACK TO example;', 1).replace(
        'TW2 합성 검증 완료', 'TI2 합성 검증 완료')


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as output:
        output.write(render())
