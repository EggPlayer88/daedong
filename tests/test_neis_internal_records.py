"""합성 시간표로 관리자 확정 범위, 비교 내역과 보관판 검증을 점검한다."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest

API = Path(__file__).resolve().parents[1] / "apps/main/api"
sys.path[:0] = [str(API / "neis"), str(API / "collections")]
from _class_hours import profile
from _hwpx_basic import CheckError
from _internal_timetable import decode, effective, encode, import_profile, incoming, preview, protected, school_key
from _provider import NeisError, hash_value


def lesson(d, group, period, subject, term=1, category="수업·활동"):
    return [d, term, group, period, subject, subject, category]


def book(term, start, end, *rows):
    return {"semester": term, "from": start, "to": end, "rows": list(rows)}


class ConfirmationTests(unittest.TestCase):
    def setUp(self):
        self.config = {**import_profile(profile()), "classes": ["1-1", "1-2"],
                       "schoolCode": "0000000", "termChange": "2026-08-10"}
        self.school = school_key("school", self.config)
        self.empty = {"version": 0, "confirmedAt": None, "rows": [], "ranges": []}
        self.base = [
            lesson("2026-03-02", "1-1", 1, "국어"),
            lesson("2026-03-02", "1-1", 2, "영어"),
            lesson("2026-03-02", "1-2", 1, "음악"),
            lesson("2026-03-03", "1-1", 1, "체육"),
            lesson("2026-08-10", "1-2", 1, "체육", 2),
        ]
        self.march = book(1, "2026-03-02", "2026-03-02",
                          ["2026-03-02", "1-1", 1, "과학"],
                          ["2026-03-02", "1-2", 1, "음악"])

    def propose(self, *books, state=None, base=None, member="admin"):
        return preview(self.config, self.base if base is None else base,
                       self.empty if state is None else state, books, "school", member)

    def test_preview_includes_removal_and_distinguishes_public_from_previous(self):
        original = deepcopy(self.base)
        result, state = self.propose(self.march)
        self.assertEqual(result["changes"], [
            ["2026-03-02", "1-1", 1, "국어", "과학", "국어"],
            ["2026-03-02", "1-1", 2, "영어", "", "영어"],
        ])
        self.assertEqual((result["version"], state["version"], result["changed"], result["difference"]),
                         (0, 1, 2, 2))
        self.assertFalse(result["locked"])
        again, _ = self.propose(self.march, state=state)
        self.assertTrue(again["locked"])
        self.assertEqual((again["changed"], again["difference"]), (0, 2))
        corrected = deepcopy(self.march)
        corrected["rows"][0][-1] = "국어"
        revised, second = self.propose(corrected, state=state)
        self.assertEqual(revised["changes"][0][3:], ["과학", "국어", "국어"])
        self.assertEqual((revised["changed"], revised["difference"], second["version"]), (1, 1, 2))
        self.assertEqual(self.base, original)
        self.assertEqual(state["rows"][0][4], "과학")

    def test_refresh_only_fills_unconfirmed_dates_even_after_round_trip(self):
        # 확인 당시 원본과 같던 교시와 완전히 빈 날짜도 이후 자동 갱신으로 바뀌면 안 된다.
        result, state = self.propose({**self.march, "from": "2026-03-01"})
        self.assertEqual(result["ranges"], [
            {"semester": 1, "from": "2026-03-01", "to": "2026-03-02", "count": 2},
        ])
        encoded = encode(self.config, state)
        packed = json.loads(json.dumps(encoded))
        # 저장 직후 내려받은 JSON과 형식까지 같아야 최초 성공을 중복 충돌로 오인하지 않는다.
        self.assertEqual(packed, encoded)
        restored = decode(self.config, packed, self.school, 1)
        self.assertEqual(state, restored)
        refresh = [
            lesson("2026-03-01", "1-1", 1, "영어"),
            lesson("2026-03-02", "1-1", 2, "체육"),
            lesson("2026-03-02", "1-2", 1, "국어"),
            lesson("2026-03-03", "1-2", 1, "역사"),
        ]
        self.assertEqual(effective(refresh, restored), [
            lesson("2026-03-02", "1-1", 1, "과학"),
            lesson("2026-03-02", "1-2", 1, "음악"),
            refresh[-1],
        ])

    def test_identical_first_upload_still_protects_the_range(self):
        result, state = self.propose(self.march, base=[
            lesson("2026-03-02", "1-1", 1, "과학"),
            lesson("2026-03-02", "1-2", 1, "음악"),
        ])
        self.assertFalse(result["locked"])
        self.assertEqual(result["changes"], [])
        self.assertEqual(protected(state), {"2026-03-02"})

    def test_shared_export_dates_are_split_and_later_upload_keeps_other_ranges(self):
        first = book(1, "2026-08-09", "2026-08-10",
                     ["2026-08-09", "1-1", 1, "캠프"], ["2026-08-09", "1-2", 2, "영어"])
        second = book(2, "2026-08-09", "2026-08-10",
                      ["2026-08-10", "1-1", 3, "[보강]영어"], ["2026-08-10", "1-2", 1, "(자)주제선택활동"])
        _, state = self.propose(second, first)
        self.assertEqual(state["ranges"], [
            {"semester": 1, "from": "2026-08-09", "to": "2026-08-09", "count": 2},
            {"semester": 2, "from": "2026-08-10", "to": "2026-08-10", "count": 2},
        ])
        self.assertEqual(state["rows"][0][5:], ["", "행사"])
        self.assertEqual([r[5] for r in state["rows"][2:]], ["영어", "주제선택"])
        _, later = self.propose(self.march, state=state)
        self.assertEqual(later["rows"][2:], state["rows"])
        self.assertEqual(protected(later), {"2026-03-02", "2026-08-09", "2026-08-10"})
        _, corrected = self.propose({**first, "rows": [first["rows"][0], ["2026-08-09", "1-2", 2, "과학"]]},
                                    state=later)
        self.assertEqual(corrected["rows"][:2], later["rows"][:2])
        self.assertEqual(corrected["rows"][-2:], later["rows"][-2:])
        self.assertEqual(corrected["rows"][3][5], "과학")

    def test_exam_cannot_disappear_or_become_an_activity(self):
        exam = lesson("2026-03-02", "1-1", 1, "과학", category="고사")
        _, state = self.propose(self.march, base=[exam])
        self.assertEqual(state["rows"][0], exam)
        for raw in ("동아리활동", "캠프", "자기주도학습", None):
            altered = deepcopy(self.march)
            if raw is None:
                altered["rows"][0][2] = 3
            else:
                altered["rows"][0][-1] = raw
            with self.subTest(raw=raw), self.assertRaises(NeisError):
                self.propose(altered, base=[], state=state)

    def test_rejects_duplicates_incomplete_classes_and_invalid_lessons(self):
        with self.assertRaises(NeisError):
            self.propose(self.march, self.march)
        first, last = self.march["rows"]
        for rows in ([first], [first, last, first], [first, last, [first[0], "1-1", 1, "수학"]],
                     [[first[0], "1-3", 1, "과학"], last], [["2026-03-03", *first[1:]], last],
                     [[*first[:3], "새 과목"], last], [[*first[:3], "과학(교사)"], last],
                     [[*first[:2], 8, "국어"], last], [[*first[:2], True, "국어"], last]):
            with self.subTest(rows=rows), self.assertRaisesRegex(NeisError, "INVALID_INPUT"):
                incoming(self.config, [{**self.march, "rows": rows}], self.base)
        with self.assertRaises(NeisError):
            self.propose({**self.march, "semester": 2})

    def test_token_depends_on_actor_input_scope_and_both_versions(self):
        def token(*args, **kwargs):
            return self.propose(*args, **kwargs)[0]["token"]

        first = token(self.march)
        self.assertEqual(first, token(self.march))
        _, state = self.propose(self.march)
        changed = deepcopy(self.march)
        changed["rows"][0][-1] = "수학"
        for other in (token(self.march, member="other"), token(changed),
                      token({**self.march, "from": "2026-03-01"}), token(self.march, state=state),
                      token(self.march, base=self.base[1:])):
            self.assertNotEqual(first, other)

    def test_wrong_school_version_or_damaged_storage_fails_closed(self):
        _, state = self.propose(self.march)
        packed = json.loads(json.dumps(encode(self.config, state)))
        for school, version in ((self.school, 2), (school_key("other", self.config), 1)):
            with self.assertRaises(CheckError):
                decode(self.config, packed, school, version)
        for field, value in (("days", []), ("days", packed["days"] * 2), ("year", 2027),
                             ("actor", "사용자"), ("ranges", []), ("contract", "다른 형식"),
                             ("catalog", [["가짜 과목", "과학", "수업·활동"]])):
            damaged = {**packed, field: value}
            with self.subTest(field=field), self.assertRaises(CheckError):
                decode(self.config, damaged, self.school, 1)
            damaged["digest"] = hash_value({k: v for k, v in damaged.items() if k != "digest"})
            with self.subTest(field=field, rehashed=True), self.assertRaises(CheckError):
                decode(self.config, damaged, self.school, 1)


class Result(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        print("  ✓ " + test.id().rsplit(".", 1)[-1])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
