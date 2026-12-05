"""날짜가 바뀌어도 T3 재공개 검증이 학기 밖 입력으로 실패하지 않는지 확인한다."""
from datetime import date, timedelta
import unittest

from fixture_calendar import FixtureCalendar, fixture_calendar, intervention_window


def ordinary_school_year(today):
    year = today.year if today.month >= 3 else today.year - 1
    return FixtureCalendar(date(year, 3, 1), date(year + 1, 3, 1),
                           date(year, 3, 1), date(year, 8, 16),
                           date(year, 8, 16), date(year + 1, 3, 1))


class FixtureCalendarTests(unittest.TestCase):
    def assert_valid(self, today):
        original = ordinary_school_year(today)
        actual = fixture_calendar(today, original)
        start, until = intervention_window(today)
        self.assertLessEqual(actual.year_start, actual.first_start)
        self.assertLess(actual.first_start, actual.first_until)
        self.assertLessEqual(actual.first_until, actual.second_start)
        self.assertLessEqual(actual.second_start, today)
        self.assertLessEqual(until, actual.second_until)
        self.assertLessEqual(actual.second_until, actual.year_until)
        self.assertEqual(start.weekday(), 0)
        self.assertEqual(until - start, timedelta(days=28))
        self.assertGreater(start, today + timedelta(days=56))
        return original, actual

    def test_december_ci_failure_keeps_all_four_weeks(self):
        today = date(2026, 12, 5)
        original, actual = self.assert_valid(today)
        self.assertEqual(intervention_window(today), (date(2027, 2, 8), date(2027, 3, 8)))
        self.assertGreater(intervention_window(today)[1], original.second_until)
        self.assertEqual(actual.second_until, date(2027, 3, 8))
        self.assertEqual(actual.year_until, date(2027, 3, 8))

    def test_term_end_new_year_leap_day_and_march_start(self):
        for today in (date(2026, 12, 31), date(2027, 1, 1), date(2027, 2, 28),
                      date(2027, 3, 1), date(2028, 2, 29), date(2028, 3, 1)):
            with self.subTest(today=today):
                self.assert_valid(today)

    def test_every_day_across_first_and_second_terms(self):
        start = date(2026, 3, 1)
        for offset in range(731):
            today = start + timedelta(days=offset)
            with self.subTest(today=today):
                self.assert_valid(today)

    def test_in_range_second_term_does_not_change(self):
        original, actual = self.assert_valid(date(2026, 9, 7))
        self.assertEqual(actual, original)


if __name__ == '__main__':
    unittest.main(verbosity=2)
