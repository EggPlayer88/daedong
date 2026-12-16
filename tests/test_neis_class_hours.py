"""학급 시수 원문 보존과 나이스 권한 경계. 로그인·운영 DB·외부 요청은 합성한다."""
from collections import Counter
from datetime import date
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps/main/api/neis"))
from _class_hours import ASSETS, profile, read_hours, unpack
from _service import CheckError, NeisError, execute

BUILD = runpy.run_path(str(ROOT / "scripts/build-neis-class-hours.py"))
CONFIG = profile()
REQUEST = {"memberId":"m", "kind":"class_hours", "year":2026, "from":"2026-03-01", "to":"2027-02-28"}
TOKEN = "Bearer " + "a" * 32
SOURCE = {"officeCode":"K10", "schoolCode":"7892043", "schoolName":"대동여자중학교"}
TARGETS = {
    "year": CONFIG["year"], "schoolCode": CONFIG["schoolCode"],
    "source": "합성 연간 편제표", "weeklySource": "합성 2학기 주당 시수표",
    "rows": [
        {"grade": 1, "subject": "국어", "annual": 136, "weekly": 4},
        {"grade": 1, "subject": "주제선택", "annual": None, "weekly": 0},
        {"grade": 2, "subject": "국어", "annual": 0, "weekly": None},
        {"grade": 3, "subject": "진로와 직업", "annual": 2000, "weekly": 50},
    ],
}


def target_asset(value):
    # 목표 파일만 대체하고 나머지 프로필과 시수 원본은 실제 검증기를 거친다.
    original = Path.read_text

    def read(path, *args, **kwargs):
        if path != ASSETS / "class-targets-2026.json":
            return original(path, *args, **kwargs)
        if isinstance(value, Exception):
            raise value
        return value if isinstance(value, str) else json.dumps(value)

    return patch.object(Path, "read_text", read)


class StatusOnly:
    def __init__(self, *changes):
        self.calls, self.changes = [], list(changes)

    def public_rpc(self, name, args, authorization):
        self.calls.append((name, args, authorization))
        return {"contract":"neis.v1", "memberId":"m", "schoolId":"s", "configured":True,
                "canManage":True, "source":SOURCE, "rows":["권한조회 응답은 반환하지 않음"],
                "kind":"timetable", "year":2026, "from":"2026-03-01", "to":"2026-03-01",
                **(self.changes.pop(0) if self.changes else {})}


def request(client, payload=REQUEST, token=TOKEN):
    return execute(payload, token, client=client, provider=object(), environ={})


class ClassHours(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rows = read_hours(CONFIG)
        cls.past = [row for row in cls.rows if row[0] <= "2026-12-14"]
        cls.plan = [row for row in cls.rows if row[0] > "2026-12-14"]

    def test_read_only_verified_contract(self):
        client = StatusOnly()
        with target_asset(FileNotFoundError()):
            result = request(client)
        self.assertEqual(client.calls, [("workhub_neis_status", {"p_member_id":"m", "p_kind":"timetable",
                "p_year":2026, "p_from":"2026-03-01", "p_to":"2026-03-01"}, TOKEN)] * 2)
        self.assertEqual(result, {"data":{"contract":"class-hours.v1", "schoolId":"s", "memberId":"m",
                "year":2026, "cutoff":"2026-12-14", "coverageEnd":"2027-01-06", "rows":self.rows}})
        self.assertLess(len(json.dumps(result, ensure_ascii=False).encode("utf-8")), 1_000_000)

    def test_school_plan_totals(self):
        data = request(StatusOnly())["data"]["curriculum"]
        self.assertNotIn("schoolCode", data)
        self.assertEqual(data["termWeeks"], 17)
        self.assertEqual(len(data["rows"]), 38)
        self.assertLess(len(json.dumps({"rows": self.rows, "curriculum": data}, ensure_ascii=False).encode("utf-8")), 1_000_000)
        annual = {}
        for grade in [1, 2, 3]:
            rows = [r for r in data["rows"] if r["grade"] == grade]
            self.assertEqual(sum(r["firstWeekly"] for r in rows), 30)
            self.assertEqual(sum(r["weekly"] for r in rows), 30)
            self.assertEqual(sum(r["annual"] for r in rows), 1020)
            self.assertEqual(1020 + data["activityTotals"][str(grade)], 1134 if grade == 3 else 1122)
            annual[grade] = {r["subject"]: r["annual"] for r in rows}
        self.assertEqual(annual[1]["주제선택"] + annual[1]["진로탐색"], 102)
        self.assertEqual(annual[1]["수학"], 153)
        self.assertEqual(annual[2]["기술·가정"], 119)
        self.assertEqual(annual[3]["보건"], 17)
        self.assertEqual(annual[3]["영어"], 136)

    def test_each_class_target_uses_both_semesters(self):
        data = request(StatusOnly())["data"]["curriculum"]
        self.assertTrue(all("annual" not in row for row in json.loads(
            (ASSETS / "class-targets-2026.json").read_text("utf-8"))["rows"]))
        targets = {}
        for group in CONFIG["classes"]:
            for row in data["rows"]:
                if row["grade"] == int(group.split("-")[0]):
                    self.assertEqual(row["annual"], row["firstWeekly"] * 17 + row["weekly"] * 17)
                    targets[group, row["subject"]] = row["annual"]
        self.assertEqual(len(targets), 114)
        self.assertEqual(sum(targets.values()), 9180)
        self.assertEqual(targets["1-1", "한문"], 2 * 17)
        self.assertEqual(targets["1-2", "주제선택"], 5 * 17)
        self.assertEqual(targets["2-3", "기술·가정"], 3 * 17 + 4 * 17)
        self.assertEqual(targets["3-3", "기술·가정"], 3 * 17 + 2 * 17)

    def test_weekly_targets_require_two_complete_terms(self):
        row = {"grade": 1, "subject": "수학", "firstWeekly": 3, "weekly": 4}
        source = {**TARGETS, "termWeeks": 17, "rows": [row]}
        with target_asset(source):
            computed = request(StatusOnly())["data"]["curriculum"]
        self.assertEqual(computed["termWeeks"], 17)
        self.assertEqual(computed["rows"], [{**row, "annual": 119}])
        damaged = [{**source, "termWeeks": n} for n in (None, False, "17", 17.0, -1, 0, 27)]
        damaged.extend([{**TARGETS, "rows":[row]}, {**TARGETS, "termWeeks": 17}])
        for key in ("firstWeekly", "weekly"):
            damaged.append({**source, "rows":[{k:v for k,v in row.items() if k != key}]})
            for n in (None, True, -1, 51, "3", 3.0):
                damaged.append({**source, "rows":[{**row, key:n}]})
        damaged.extend([{**source, "rows":[row, {**row, "grade":2, "annual":120}]},
                        {**source, "rows":[row, row]},
                        {**source, "termWeeks":26, "rows":[{**row, "firstWeekly":50, "weekly":50}]}])
        with patch("_service.read_hours", return_value=self.rows):
            for index, asset in enumerate(damaged):
                with self.subTest(index=index), target_asset(asset):
                    data = request(StatusOnly())["data"]
                    self.assertNotIn("curriculum", data)
                    self.assertEqual(data["rows"], self.rows)

    def test_curriculum_is_optional_and_school_scoped(self):
        client = StatusOnly()
        with target_asset(TARGETS):
            result = request(client)
        self.assertEqual(len(client.calls), 2)
        self.assertEqual(result["data"]["rows"], self.rows)
        self.assertEqual(result["data"]["curriculum"], {k: v for k, v in TARGETS.items() if k != "schoolCode"})
        self.assertLess(len(json.dumps(result, ensure_ascii=False).encode("utf-8")), 1_000_000)

    def test_invalid_curriculum_does_not_change_hours(self):
        first = TARGETS["rows"][0]
        damaged = [
            {**TARGETS, "activityTotals": {"1": 102}}, {**TARGETS, "activityTotals": {"1": 102, "2": 102, "3": True}},
            PermissionError(), "{", '{"year":2026,' + json.dumps(TARGETS)[1:], None, [],
            {**TARGETS, "year": 2025}, {**TARGETS, "year": 2026.0},
            {**TARGETS, "schoolCode": "0000000"}, {**TARGETS, "schoolCode": int(CONFIG["schoolCode"])},
            {**TARGETS, "source": " "}, {**TARGETS, "weeklySource": "내역\n변경"},
            {**TARGETS, "source": "\ud800"}, {**TARGETS, "private": "추가 항목"},
            {**TARGETS, "rows": []}, {**TARGETS, "rows": "과목"}, {**TARGETS, "rows": [first, first]},
        ]
        for change in ({"grade": True}, {"grade": 4}, {"subject": []}, {"subject": "미분류"},
                       {"annual": None, "weekly": None}, {"annual": -1}, {"annual": 2001},
                       {"annual": False}, {"annual": 1.0}, {"weekly": -1}, {"weekly": 51},
                       {"weekly": True}, {"weekly": "4"}, {"teacherName": "추가 항목"}):
            damaged.append({**TARGETS, "rows": [TARGETS["rows"][1], {**first, **change}]})
        with patch("_service.read_hours", return_value=self.rows):
            for index, asset in enumerate(damaged):
                with self.subTest(index=index), target_asset(asset):
                    data = request(StatusOnly())["data"]
                    self.assertNotIn("curriculum", data)
                    self.assertEqual(data["rows"], self.rows)

    def test_invalid_input_and_login(self):
        client = StatusOnly()
        with self.assertRaises(CheckError):
            request(client, token=None)
        for extra in ({"memberId":""}, {"schoolId":"s"}, {"year":2025}, {"year":2026.0},
                      {"from":"2026-03-02"}, {"to":"2027-02-27"}, {"student":"any"}):
            with self.assertRaises(NeisError):
                request(client, {**REQUEST, **extra})
        self.assertFalse(client.calls)

    def test_management_school_and_membership_rechecked(self):
        with patch("_service.read_hours", return_value=[]) as read, patch("_service.read_curriculum") as targets:
            for change in ({"canManage":False}, {"canManage":1}, {"memberId":"other"}, {"schoolId":""},
                           {"configured":False}, {"kind":"meals"}, {"year":2024}, {"contract":"other"},
                           {"source":None}, {"source":{**SOURCE, "officeCode":"Z01"}},
                           {"source":{**SOURCE, "schoolCode":"0000000"}}):
                with self.assertRaises((CheckError, NeisError)):
                    request(StatusOnly(change))
                read.assert_not_called()
                targets.assert_not_called()
                with self.assertRaises((CheckError, NeisError)):
                    request(StatusOnly({}, change))
                read.assert_called_once()
                targets.assert_called_once_with(CONFIG)
                read.reset_mock()
                targets.reset_mock()
            with self.assertRaises(CheckError):
                request(StatusOnly({}, {"schoolId":"other"}))

    def test_public_fields_only_and_unique_slots(self):
        self.assertEqual(len({(r[0], r[2], r[3]) for r in self.rows}), len(self.rows))
        for day, term, group, period, raw, subject, kind in self.rows:
            self.assertEqual(day, date.fromisoformat(day).isoformat())
            self.assertIn(term, (1, 2))
            self.assertRegex(group, r"^[1-3]-[1-3]$")
            self.assertIn(period, range(1, 8))
            self.assertEqual((subject, kind), BUILD["classify"](CONFIG, day, term, raw, kind == "고사"))
            self.assertEqual(bool(subject), kind == "수업·활동")
        rebuilt = BUILD["build"]({(d,c,p):(t,r,s,k) for d,t,c,p,r,s,k in self.rows}, CONFIG)
        self.assertEqual(BUILD["serialize"](rebuilt), (ASSETS / "class-hours-2026.json").read_text("utf-8"))
        self.assertEqual(rebuilt["digest"], "203b60ae639ef26ef463bb6fb9f782a7fade67fcf34c1f6a94b7e0671830b83d")

    def test_class_hours_and_future_separate(self):
        self.assertEqual(len(self.past), 12225)
        self.assertEqual(len(self.plan), 981)
        for rows, hours in ((self.past, (1053, 1008, 1028)), (self.plan, (74, 78, 66))):
            counts = Counter(r[2] for r in rows if r[5])
            self.assertEqual(counts, {f"{g}-{c}":h for g,h in enumerate(hours,1) for c in range(1,4)})
        self.assertEqual(Counter(r[6] for r in self.plan), {"수업·활동":654, "행사":111, "휴업·방학":216})
        self.assertEqual(max(r[0] for r in self.plan if r[5]), "2027-01-05")
        self.assertEqual(max(r[0] for r in self.plan), "2027-01-06")

    def test_exams_and_free_semester_not_double_counted(self):
        counts = Counter(r[5] for r in self.past)
        self.assertEqual((counts["도덕"], counts["주제선택"], counts["진로탐색"]), (386, 249, 48))
        self.assertEqual(sum(r[6] == "고사" for r in self.past), 174)
        self.assertEqual(sum(r[6] == "고사" and r[4] == "도덕" and not r[5] for r in self.past), 9)
        self.assertEqual(Counter(r[6] for r in self.past if r[0] == "2026-08-13"),
                         {"수업·활동":36, "학기 경계":27})

    def test_duplicate_and_ambiguous_input(self):
        day = CONFIG["termChange"]
        item = {"grade":1, "className":"2", "date":day, "semester":2, "period":3, "subject":"체육",
                "session":"주간", "extra":"임의 입력"}
        holiday = {**item, "semester":1, "subject":"여름방학"}
        slots = BUILD["public_slots"]
        self.assertEqual(slots([item, holiday, item], CONFIG, day, day), {(day,"1-2",3):(2,"체육")})
        with self.assertRaises(ValueError):
            slots([item, {**item,"subject":"영어"}], CONFIG, day, day)
        with self.assertRaises(ValueError):
            BUILD["classify"](CONFIG, day, 2, "허용되지 않은 원문")

    def test_damaged_snapshot_fails_closed(self):
        source = json.loads((ASSETS / "class-hours-2026.json").read_text("utf-8"))
        with self.assertRaises(NeisError):
            unpack(CONFIG, {**source,"days":source["days"][:-1]})
        source["days"][0][1][0] = -1
        with self.assertRaises(NeisError):
            unpack(CONFIG, source)


class Result(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        print("  ✓ " + test.id().rsplit(".",1)[-1])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
