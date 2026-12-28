"""TW3의 빈 임시 DB 전용 시험에 TW4와 학기 전환 경계 사례를 추가한다."""
from pathlib import Path
import runpy
import sys

HERE = Path(__file__).resolve().parents[1]
TT = HERE.parent


def render():
    src = runpy.run_path(str(TT / 'tw1/test/render.py'))['source']
    sql = runpy.run_path(str(TT / 'tw3/test/render.py'))['render']()

    # TW3 시험이 끝나도 새 주간 검산은 남겨 TW2의 교환 및 17주 적용 시험까지 다시 거친다.
    fixture = src(TT / 'tw3/test', 'fixture.sql')
    boundary = fixture.index('UPDATE workhub.timetable_lessons SET pinned=')
    if sql.count(fixture) != 1:
        raise ValueError('TW3 합성 자료를 확인해 주세요.')
    sql = sql.replace(fixture, fixture[:boundary])
    install = '\n'.join([
        'CREATE TABLE workhub.timetable_makeup_links (school_id text,original_lesson_id text,makeup_lesson_id text);',
        'CREATE TEMP TABLE tw4_pre AS ' + src(HERE, 'TW4-00*'),
        src(HERE, 'TW4-01*').split('\nBEGIN;\n')[1].split('\nCOMMIT;\n')[0],
        'CREATE TEMP TABLE tw4_post AS ' + src(HERE, 'TW4-02*'),
        'SAVEPOINT with_tw4;',
        fixture[boundary:],
    ])
    for key, value in [
        ('CREATE FUNCTION pg_temp.manager()', install + '\nCREATE FUNCTION pg_temp.manager()'),
        ('SAVEPOINT crossed;', 'SAVEPOINT extra;\n' + src(HERE / 'test', 'cases.sql') +
         '\nROLLBACK TO extra;\nSAVEPOINT crossed;'),
        ('ROLLBACK TO tw3;', 'ROLLBACK TO with_tw4;'),
        ('TW3 합성 검증 완료', 'TW4 합성 검증 완료'),
    ]:
        if sql.count(key) != 1:
            raise ValueError(f'TW3 합성 시험의 위치를 확인해 주세요. {key}')
        sql = sql.replace(key, value)
    return sql


if __name__ == '__main__':
    with Path(sys.argv[1]).open('x', encoding='utf-8', newline='\n') as out:
        out.write(render())
