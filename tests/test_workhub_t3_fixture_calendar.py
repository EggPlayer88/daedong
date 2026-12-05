"""npm test에서도 PostgreSQL 없이 T3 합성 학기 경계 회귀를 실행한다."""
from pathlib import Path
import sys
import unittest

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'database/workhub-timetable/t3/test'))
from test_fixture_calendar import FixtureCalendarTests

result=unittest.TextTestRunner(verbosity=2).run(
    unittest.defaultTestLoader.loadTestsFromTestCase(FixtureCalendarTests))
if not result.wasSuccessful():
    raise SystemExit(1)
print('  ✓ T3 날짜 경계 4개 회귀와 731일 범위 유지')
