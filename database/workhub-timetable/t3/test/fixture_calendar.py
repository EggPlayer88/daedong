"""T2·T3 합성 자료가 실제 실행일의 학기 경계를 넘더라도 유효한 시험 기간."""
from dataclasses import dataclass
from datetime import date, timedelta


def intervention_window(today: date) -> tuple[date, date]:
    # 선행 T2는 오늘부터 56일까지 사용한다. 월요일로 당겨도 겹치지 않게 한다.
    anchor = today + timedelta(days=70)
    anchor -= timedelta(days=anchor.weekday())
    return anchor, anchor + timedelta(days=28)


@dataclass(frozen=True)
class FixtureCalendar:
    year_start: date
    year_until: date
    first_start: date
    first_until: date
    second_start: date
    second_until: date


def fixture_calendar(today: date, current: FixtureCalendar) -> FixtureCalendar:
    """새 격리 DB의 날짜만 넓힌다. 운영 학년도 규칙이나 서버 시계는 바꾸지 않는다."""
    _, until = intervention_window(today)
    second_start = min(current.second_start, today)
    second_until = max(current.second_until, until)
    first_until = min(current.first_until, second_start)
    first_start = min(current.first_start, first_until - timedelta(days=1))
    return FixtureCalendar(
        min(current.year_start, first_start),
        max(current.year_until, second_until),
        first_start,
        first_until,
        second_start,
        second_until,
    )


def prepare_fixture_calendar(query, today: date) -> FixtureCalendar:
    """base.setup 직후, 수업·담당 기간을 만드는 T2 fixtures보다 먼저 호출한다."""
    rows = query("""
        select y.id, t1.id, t2.id, y.starts_on, y.ends_on,
               t1.starts_on, t1.ends_on, t2.starts_on, t2.ends_on
        from workhub.academic_years y
        join workhub.schools s on s.id=y.school_id
        join workhub.terms t1 on t1.academic_year_id=y.id and t1.term_no=1
        join workhub.terms t2 on t2.academic_year_id=y.id and t2.term_no=2
        where s.code='daedong-ms'
    """)
    assert len(rows) == 1, '새 합성 학교의 학년도·학기 한 쌍만 준비해야 합니다'
    year, first, second, *bounds = rows[0]
    calendar = fixture_calendar(today, FixtureCalendar(*bounds))
    # 학년도 범위를 먼저 넓히고 1학기를 줄여, 기존 학기 범위·겹침 제약도 지킨다.
    query('update workhub.academic_years set starts_on=%s,ends_on=%s where id=%s',
          (calendar.year_start, calendar.year_until, year))
    query('update workhub.terms set starts_on=%s,ends_on=%s where id=%s',
          (calendar.first_start, calendar.first_until, first))
    query('update workhub.terms set starts_on=%s,ends_on=%s where id=%s',
          (calendar.second_start, calendar.second_until, second))
    assert query("""
        select y.starts_on<=t.starts_on and t.ends_on<=y.ends_on
               and t.starts_on<=%s and %s<=t.ends_on
        from workhub.terms t join workhub.academic_years y on y.id=t.academic_year_id
        where t.id=%s
    """, (today, intervention_window(today)[1], second)) == [(True,)], \
        'T2·T3 전체 공개 기간이 합성 학년도·학기에 포함되어야 합니다'
    return calendar
