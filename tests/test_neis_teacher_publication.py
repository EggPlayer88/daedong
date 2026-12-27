"""교사용 공개 시간표의 기존 참여권과 범위 제한을 합성 자료로 검증한다."""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

API = Path(__file__).resolve().parents[1] / "apps/main/api"
sys.path[:0] = [str(API / "neis"), str(API / "collections")]
from _teacher_publication import read_publication, CheckError, NeisError
from _desk_state import fields, _slot
import _service as service
from test_neis_internal_service import Result

AUTH = "Bearer " + "a" * 32
REQUEST = {"kind": "teacher_publication", "year": 2026, "from": "2026-12-14", "to": "2026-12-20",
           "memberId": "member"}
ACCESS = {"contract": "timetable-operations.v1", "memberId": "member", "schoolId": "school",
          "data": {"available": True}}


class TeacherPublication(unittest.TestCase):
    def setUp(self):
        self.client = Mock()
        self.client.public_rpc.return_value = ACCESS
        self.release = {
            "publishedAt": "2026-12-16T08:30:00+09:00",
            "published": [["2026-03-01", "2026-12-15"], ["2026-12-17", "2026-12-18"]],
            "rows": [
                ["2026-03-12", 1, "3-1", 7, "국어", "국어", "수업·활동"],
                ["2026-12-14", 2, "1-1", 1, "수학(교사갑)", "수학", "고사"],
                ["2026-12-14", 2, "1-1", 2, "(창)자율·자치활동", "자율활동", "수업·활동"],
                ["2026-12-16", 2, "1-2", 1, "사회", "사회", "수업·활동"],
                ["2026-12-17", 2, "3-1", 3, "캠프", "", "행사"],
                ["2026-12-21", 2, "3-2", 2, "영어", "영어", "수업·활동"],
            ],
            "draft": {"name": "교사을"},
        }
        self.loader = Mock(return_value=self.release)

    def read(self, payload=REQUEST, auth=AUTH):
        return read_publication(self.client, auth, payload, self.loader)["data"]

    def test_public_days_and_minimal_projection(self):
        result = self.read()
        self.assertEqual(result, {
            "contract": "teacher-publication.v1", "schoolId": "school", "memberId": "member",
            "year": 2026, "from": "2026-12-14", "to": "2026-12-20",
            "published": ["2026-12-14", "2026-12-15", "2026-12-17", "2026-12-18"],
            "publishedAt": self.release["publishedAt"],
            "rows": [["2026-12-14", "1-1", 1, "수학", "고사"],
                     ["2026-12-14", "1-1", 2, "자율활동", "수업·활동"],
                     ["2026-12-17", "3-1", 3, "캠프", "행사"]]})
        self.loader.assert_called_once_with("school", 2026)
        self.assertEqual(self.client.public_rpc.call_count, 2)
        for call in self.client.public_rpc.call_args_list:
            self.assertEqual(call.args, ("workhub_timetable_operations_readiness", {"p_member_id": "member"}, AUTH))

    def test_empty_approval_never_uses_source_or_edited_entries(self):
        self.release.update(publishedAt=None, published=[])
        result = self.read()
        self.assertEqual(result["rows"], [])
        self.assertEqual(result["published"], [])
        self.assertNotIn("publishedAt", result)

    def test_stamp_only_for_visible_public_days_including_blank_days(self):
        empty = self.read({**REQUEST, "from": "2026-12-16", "to": "2026-12-16"})
        self.assertEqual((len(empty), empty["rows"], empty["published"]), (8, [], []))
        self.assertNotIn("publishedAt", empty)
        self.release["publishedAt"] = "2026-12-15T23:30:00Z"
        blank = self.read({**REQUEST, "from": "2026-12-15", "to": "2026-12-15"})
        self.assertEqual(blank["published"], ["2026-12-15"])
        self.assertEqual(blank["rows"], [])
        self.assertEqual(blank["publishedAt"], "2026-12-15T23:30:00+00:00")

    def test_service_loads_only_current_school_release(self):
        config = service.import_profile(service.hours_profile())
        slot = _slot(config, ("2026-12-17", "1-1", 1))
        desk = fields({})
        desk.update(dates=["2026-12-17"], publishedAt=self.release["publishedAt"],
                    api={slot: "과학"}, manual={slot: "도덕"}, released={slot: ["수학", "고사"]})
        with patch.object(service.store, "load", return_value={"desk": desk}) as load:
            result = service.execute(REQUEST, AUTH, client=self.client)["data"]
            load.assert_called_once_with(self.client, config, service.school_key("school", config))
        self.assertEqual(result["rows"], [["2026-12-17", "1-1", 1, "수학", "고사"]])
        self.assertEqual(result["publishedAt"], self.release["publishedAt"])
        self.assertEqual(self.client.public_rpc.call_count, 2)

    def test_cross_year_wrong_member_and_request_injection(self):
        for extra in ({"schoolId": "school"}, {"memberId": ""}, {"kind": "class_hours"}, {"year": True},
                      {"year": 2025}, {"to": "2026-12-21"}, {"to": "2026-12-13"}, {"from": "2026-12-32"},
                      {"from": "2026-02-28", "to": "2026-03-01"}, {"from": "2027-02-28", "to": "2027-03-01"}):
            with self.subTest(extra=extra), self.assertRaises(NeisError):
                self.read({**REQUEST, **extra})
        with self.assertRaises(CheckError):
            self.read(auth=None)
        self.loader.assert_not_called()
        self.client.public_rpc.assert_not_called()

    def test_reject_denied_and_malformed_authorization_before_read(self):
        for extra in ({"error": {"code": "FORBIDDEN"}}, {"data": {"available": False}},
                      {"memberId": "other"}, {"schoolId": ""}, {"contract": "wrong"}, {"data": {"available": 1}}):
            self.client.public_rpc.return_value = {**ACCESS, **extra}
            with self.subTest(extra=extra), self.assertRaises(CheckError):
                self.read()
        self.loader.assert_not_called()

    def test_revoke_or_school_switch_during_read(self):
        for second in ({"schoolId": "other"}, {"memberId": "other"}, {"data": {"available": False}}):
            self.client.public_rpc.side_effect = [ACCESS, {**ACCESS, **second}]
            with self.subTest(second=second), self.assertRaises(CheckError):
                self.read()

    def test_invalid_publication_not_rendered(self):
        for extra in ({"publishedAt": None}, {"publishedAt": "2026-12-16T08:30:00"},
                      {"publishedAt": "2026-02-30T08:30:00Z"}, {"publishedAt": {}}, {"published": [["2026-03-01", "2027-03-01"]]},
                      {"rows": [self.release["rows"][1]] * 2},
                      {"rows": [["2026-12-14", 2, "1-1", 1, "교사갑", "교사갑", "수업·활동"]]},
                      {"rows": [["2026-12-14", 2, "1-1", 1, "교사갑", "", "행사"]]}):
            self.loader.return_value = {**self.release, **extra}
            with self.subTest(extra=extra), self.assertRaises(CheckError):
                self.read()


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
