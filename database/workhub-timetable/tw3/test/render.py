"""합성 검증 SQL만 생성한다. 운영 DB와 연결하지 않는다."""
from pathlib import Path
import json
import runpy
import sys

HERE = Path(__file__).resolve().parents[1]
TT = HERE.parent


def render():
    v = runpy.run_path(str(TT / 'tw1/test/render.py'))
    src = v['source']
    base = runpy.run_path(str(TT / 'tw2/test/render.py'))['render']()
    tr = src(TT.parent / 'workhub-teacher-roster/tr3', 'TR3-01_*.sql')

    def helper(name):
        key = 'CREATE FUNCTION teacher_roster_transition.' + name + '('
        original = key + tr.split(key, 1)[1].split('$$;', 1)[0] + '$$;'
        return original.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')

    marker = 'CREATE FUNCTION timetable_roster_bridge.plan('
    plan = marker + src(TT / 'tr2', 'TR2-01_*.sql').split(marker, 1)[1].split('$$;', 1)[0] + '$$;'
    entry, = (r for r in json.loads(tr.split('$patches$')[1]) if r[0].startswith('timetable_roster_bridge.plan('))
    for before, after, count in entry[3]:
        if plan.count(before) != count:
            raise ValueError('TR3 기본표 연결 검증 원문을 다시 확인하세요.')
        plan = plan.replace(before, after)

    setup = '\n'.join([
        src(HERE / 'test', 'fixture.sql'),
        *(helper(n) for n in ['sorted', 'ancestors', 'effective_until', 'evaluate', 'publish_range',
                              'protected_predecessor', 'foreign_transition_rows', 'lesson_boundary']),
        'CREATE TRIGGER tr3_lesson_boundary' +
        tr.split('CREATE TRIGGER tr3_lesson_boundary', 1)[1].split(';', 1)[0] + ';',
        'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA teacher_roster_transition FROM PUBLIC,anon,authenticated,service_role;',
        plan,
        'CREATE TEMP TABLE pre AS ' + src(HERE, 'TW3-00*'),
        src(HERE, 'TW3-01*').split('\nBEGIN;\n', 1)[1].split('\nCOMMIT;\n', 1)[0],
        'CREATE TEMP TABLE post AS ' + src(HERE, 'TW3-02*'),
        src(HERE / 'test', 'cases.sql'),
    ])
    return base.replace('\nSAVEPOINT example;\n', '\nSAVEPOINT tw3;\n' + setup +
                        '\nROLLBACK TO tw3;\nSAVEPOINT example;\n', 1).replace('TW2 합성 검증 완료', 'TW3 합성 검증 완료')


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(render())
