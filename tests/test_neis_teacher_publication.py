"""교사용 공개 시간표의 기존 참여권과 범위 제한을 합성 자료로 검증한다."""
import sys
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

API = Path(__file__).resolve().parents[1] / "apps/main/api"
sys.path[:0] = [str(API / "neis"), str(API / "collections")]
from _teacher_publication import read_publication, CheckError, NeisError
from _desk_state import fields, _slot
import _service as service
from test_neis_internal_service import Result
import test_neis_desk as fixtures
from test_neis_desk import MON, TUE, WED, GROUP, CONFIG, rows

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


class ReleaseSafety(unittest.TestCase):
    """학교별 합성 학급표와 운영표를 같은 저장·재조회 경로로 검증한다."""

    def setUp(self):
        self.d = fixtures.DeskTest()
        self.d.setUp()
        self.addCleanup(self.d.doCleanups)
        self.d.base[:] = rows(MON) + rows(TUE, "사회") + rows(WED, "국어")

    def connect(self, skip=()):
        for date, _, group, period, label, *_ in self.d.base:
            if (date, group, period) not in skip:
                self.d.client.lesson(label, date, period, group)

    def twice(self, middle=TUE, republished=False):
        # 월 1 → 다른 날 3 → 수 3. 응답에는 마지막 수업만 남고 요청 이력은 둘이다.
        d = self.d
        first = d.moved(end=middle)
        _, old, ref = d.client.operations.pop()
        target, _ = d.client.lesson(day=WED, period=3)
        d.client.operations.pop()
        if republished:
            old = dict(old, version=old["version"] + 1)
        last = dict(old, time=target["time"], version=old["version"] + 1)
        d.client.operations.append((WED, last, dict(ref, version=last["version"])))
        second = {"kind": "move", "state": "applied", "changes": [{"before": old, "after": dict(last)}]}
        d.apply(edits=[[WED, GROUP, 3, "수학"]])
        return d.requests_for(second, first)

    def test_weekly_release_requires_both_sides_of_swap_and_chain(self):
        # 주 288교시. 공개 구간 19가지 중 교환 일부만 포함하는 16가지는 재검토해야 한다.
        days = [MON, TUE, WED, "2026-12-17", "2026-12-18"]
        sizes = [6, 7, 6, 7, 6]
        names = ["수학", "사회", "국어", "영어", "역사", "과학"]
        for n in (2, 3, 4):
            d = fixtures.DeskTest()
            d.setUp()
            self.addCleanup(d.doCleanups)
            d.base.clear()
            plan = d.client.roster["plans"][0]["plan"]
            plan["slots"] = [{"day": i+1, "period": p, "start": 525+(p-1)*55, "end": 570+(p-1)*55}
                             for i, size in enumerate(sizes) for p in range(1, size+1)]
            indices = []
            for i, date in enumerate(days):
                for j, group in enumerate(CONFIG["classes"]):
                    for p in range(1, sizes[i]+1):
                        subject = names[(i+j+p-1) % len(names)]
                        if group == GROUP and p == 1 and i < n:
                            indices.append(len(d.client.operations))
                        d.base.append([date, 2, group, p, subject, subject, "수업·활동"])
                        lesson, _ = d.client.lesson(subject, date, p, group)
                        lesson["teachers"][0]["id"] = group + subject
            self.assertEqual(d.review(MON, days[-1])["matched"], 288)
            d.publish(MON, days[-1])
            previous = d.teacher()
            initial = [d.client.operations[i] for i in indices]
            changes = []
            for k, index in enumerate(indices):
                _, old, ref = initial[k]
                date, target, _ = initial[(k+1) % n]
                new = dict(old, time=target["time"], version=2)
                d.client.operations[index] = date, new, dict(ref, version=2)
                changes.append({"before": old, "after": new})
                d.apply(edits=[[date, GROUP, 1, old["label"]]])
            with d.requests_for({"kind": "swap" if n == 2 else "chain", "state": "applied", "changes": changes}):
                for left in range(n):
                    for right in range(left, n):
                        if right-left+1 == n:
                            continue
                        with self.subTest(size=n, first=left, last=right):
                            review = d.review(days[left], days[right])
                            self.assertIsNone(review["reviewToken"])
                            self.assertEqual({r[-1] for r in review["conflicts"]}, {"이동 범위"})
                            self.assertTrue(all(r[1] == GROUP and not days[left] <= r[4] <= days[right]
                                                for r in review["conflicts"]))
                self.assertEqual(d.teacher(), previous)
                d.publish(MON, days[n-1])
                expected = {(date, group, p): raw for date, _, group, p, raw, *_ in d.base}
                for i in range(n):
                    expected[days[(i+1) % n], GROUP, 1] = names[i]
                self.assertEqual({(dt, c, p): s for dt, c, p, s, _ in d.teacher()["rows"]}, expected)
                # 모두 바르게 공개된 뒤의 부분 재공개는 계속 허용한다.
                self.assertTrue(d.review()["reviewToken"])
            d.doCleanups()

    def test_move_then_swap_tracks_first_position_and_preserves_replacement(self):
        d = self.d
        d.publish(MON, WED)
        first = d.moved(end=TUE)
        _, math, ref = d.client.operations[0]
        korean, other = d.client.lesson("국어", WED)
        final = dict(math, version=3, time=korean["time"])
        substitute = dict(korean, version=2, time=math["time"])
        d.client.operations[:] = [(WED, final, dict(ref, version=3)), (TUE, substitute, dict(other, version=2))]
        second = {"kind": "swap", "state": "applied", "changes": [
            {"before": math, "after": final}, {"before": korean, "after": substitute}]}
        d.apply(edits=[[TUE, GROUP, 3, "국어"]])
        d.apply(edits=[[WED, GROUP, 1, "수학"]])
        with d.requests_for(first, second):
            self.assertIn([WED, GROUP, 1, "수학", MON, "이동 범위"], d.review(TUE, WED)["conflicts"])
            self.assertIn([MON, GROUP, 1, "수학", "", "이동 전"], d.review(MON, WED)["conflicts"])
            d.apply(edits=[[MON, GROUP, 1, ""]])
            d.publish(MON, WED)
            self.assertIn([TUE, GROUP, 3, "국어", "수업·활동"], d.teacher()["rows"])

    def test_twice_moved_without_intermediate_entry_cannot_be_waived_as_unlinked(self):
        d = self.d
        previous = d.ready(MON, WED)
        with self.twice():
            self.connect({(MON, GROUP, 1)})
            check = d.review(MON, WED)
            self.assertEqual((check["matched"], check["unlinked"]), (len(d.base), 0))
            self.assertEqual(check["conflicts"], [[MON, GROUP, 1, "수학", "", "이동 전"]])
            self.assertIsNone(check["reviewToken"])
            with self.assertRaises(service.CheckError):
                d.desk("publish", dict(previous, token=d.desk()["token"], acceptGaps=True))
            self.assertFalse(d.teacher()["rows"])
            d.apply(edits=[[MON, GROUP, 1, ""]])
            self.assertEqual(d.review(MON, WED)["shortDays"], [])
            d.publish(MON, WED)
            self.assertEqual([row[:3] for row in d.teacher()["rows"] if row[1] == GROUP and row[3] == "수학"],
                             [[WED, GROUP, 3]])

    def test_origin_alone_follows_remaining_week_and_pins_latest_exchange(self):
        d = self.d
        with self.twice():
            _, last, ref = d.client.operations[0]
            last["version"] = ref["version"] = 4
            d.rules = {last["id"]: {"exchangeVersion": 3}}
            self.assertEqual(d.review()["conflicts"], [[MON, GROUP, 1, "수학", "", "이동 전"]])
            self.assertEqual(len(d.client.windows), 2)
            d.apply(edits=[[MON, GROUP, 1, ""]])
            body = d.ready()
            last["version"] = ref["version"] = 5
            with self.assertRaises(service.CheckError):
                d.desk("publish", body)
            self.assertFalse(d.teacher()["rows"])

    def test_republishing_rules_between_moves_does_not_hide_first_origin(self):
        d = self.d
        with self.twice(republished=True):
            self.assertEqual(d.review(MON, WED)["conflicts"], [[MON, GROUP, 1, "수학", "", "이동 전"]])

    def test_destination_alone_does_not_leave_previously_released_origin(self):
        d = self.d
        d.publish(MON, MON)
        before = d.teacher()
        with self.twice(middle="2026-12-18"):
            d.apply(edits=[[MON, GROUP, 1, ""]])
            # 출발 칸이 편집본에서만 비어 있고 금요일을 거쳐 수요일로 돌아왔다.
            review = d.review(WED, WED)
            self.assertEqual(review["conflicts"], [[WED, GROUP, 3, "수학", MON, "이동 범위"]])
            self.assertIsNone(review["reviewToken"])
            self.assertEqual(d.teacher(), before)
            d.publish(MON, WED)
            self.assertNotIn([MON, GROUP, 1, "수학", "수업·활동"], d.teacher()["rows"])

    def test_same_subject_replacement_and_exam_are_not_erased(self):
        d = self.d
        d.publish(MON, MON)
        with self.twice():
            d.client.lesson()
            self.assertEqual(d.review(WED, WED)["conflicts"], [])
            self.assertEqual(d.review(MON, WED)["conflicts"], [])
            d.client.operations.pop()
            d.base[:len(rows(MON))] = rows(MON, exam=True)
            self.assertEqual(d.review(MON, WED)["conflicts"], [])

    def test_first_release_missing_from_both_sources_needs_class_or_explicit_closure(self):
        d = self.d
        d.base[:] = [r for r in d.base if (r[0], r[2]) != (MON, GROUP)]
        self.connect()
        self.assertEqual(d.assert_release_blocked(MON, TUE), [[MON, GROUP, 0, "첫 공개 누락"]])
        self.assertFalse(d.teacher()["published"])
        d.base[:0] = [[MON, 2, GROUP, 1, "재량휴업일", "", "휴업·방학"]]
        review = d.review(MON, TUE)
        self.assertEqual((review["shortDays"], review["releaseDays"]), ([], []))
        d.publish(MON, TUE)
        self.assertIn([MON, GROUP, 1, "재량휴업일", "휴업·방학"], d.teacher()["rows"])

    def test_republication_lost_period_needs_distinct_consent_and_preserves_prior_release(self):
        d = self.d
        d.publish(MON, MON)
        before = d.teacher()
        d.apply(edits=[[MON, GROUP, 2, ""]])
        self.connect({(MON, GROUP, 2)})
        review = d.review()
        self.assertEqual((review["unlinked"], review["unmatched"]), (0, 0))
        self.assertEqual(review["shortDays"], [[MON, GROUP, [2]]])
        body = d.ready()
        self.assertIs(body.pop("acceptShortDays"), True)
        for extra in ({}, {"acceptShortDays": 1}, {"acceptGaps": True}, {"acceptShortDays": False}):
            with self.subTest(extra=extra), self.assertRaises(service.CheckError):
                d.desk("publish", {**body, **extra})
            self.assertEqual(d.teacher(), before)
        d.desk("publish", dict(body, acceptShortDays=True))
        self.assertNotIn([MON, GROUP, 2, "과학", "수업·활동"], d.teacher()["rows"])
        self.assertEqual(d.review()["shortDays"], [])
        with self.assertRaises(service.CheckError):
            d.desk("publish", dict(d.ready(), acceptShortDays=True))

    def test_planned_lessons_not_empty_slots_and_verified_cancellations(self):
        d = self.d
        d.base[:] = rows(MON, second=None)
        plan = d.client.roster["plans"][0]["plan"]
        for slot in plan["slots"]:
            slot["id"] = str((slot["day"], slot["period"]))
        for i, course in enumerate(plan["courses"]):
            course["id"] = "course-" + str(i)
        plan["lessons"] = [{"courseId": course["id"], "slotId": str((1, period))}
                           for course in plan["courses"] if course["subject"] == "수학" for period in (1, 2)]
        self.assertEqual(d.review()["shortDays"], [[MON, g, [2]] for g in sorted(CONFIG["classes"])])
        for group in CONFIG["classes"]:
            d.client.lesson(day=MON, group=group, period=2, state="cancelled")
        self.assertEqual(d.review()["shortDays"], [])
        d.publish(MON, MON)

    def test_full_semester_then_one_common_omission(self):
        # 반마다 월~금 6·7·6·7·6교시. API의 교과명과 운영표의 강좌 별칭을 함께 검산한다.
        d = self.d
        d.base.clear()
        first = date(2026, 8, 31)
        span = (first.isoformat(), (first + timedelta(weeks=17, days=-1)).isoformat())
        plan = d.client.roster["plans"][0]["plan"]
        groups = {c["id"]: f'{c["grade"]}-{c["number"]}' for c in plan["classes"]}
        courses = {}
        for i, course in enumerate(plan["courses"]):
            course["id"] = str(i)
            courses[groups[course["classId"]], course["subject"]] = course["id"]
        plan["slots"], plan["lessons"] = [], []
        labels = ["수학", "국어", "사회", "영어", "과학", "역사", "기가"]
        for day, periods in enumerate((6, 7, 6, 7, 6), 1):
            for p in range(1, periods + 1):
                slot_id = f"d{day}p{p}"
                plan["slots"].append({"id": slot_id, "day": day, "period": p,
                                      "start": 525 + (p - 1) * 55, "end": 570 + (p - 1) * 55})
                for i, group in enumerate(CONFIG["classes"]):
                    label = labels[(p + day + i) % len(labels)]
                    raw = "기술·가정" if label == "기가" else label
                    plan["lessons"].append({"courseId": courses[group, label], "slotId": slot_id})
                    for week in range(17):
                        when = (first + timedelta(weeks=week, days=day - 1)).isoformat()
                        d.base.append([when, 2, group, p, raw, raw, "수업·활동"])
                        lesson, _ = d.client.lesson(label, when, p, group)
                        if (when, group, p) == (MON, GROUP, 4):
                            omitted = lesson["id"]
        d.base.sort(key=lambda r: (r[0], r[2], r[3]))
        total = 17 * 32 * len(CONFIG["classes"])
        check = d.review(*span)
        self.assertEqual((check["matched"], check["shortDays"], check["releaseDays"]), (total, [], []))
        self.assertEqual(d.publish(*span)["count"], total)
        d.base[:] = [r for r in d.base if (r[0], r[2], r[3]) != (MON, GROUP, 4)]
        d.client.operations[:] = [r for r in d.client.operations if r[1]["id"] != omitted]
        check = d.review(*span)
        self.assertEqual((check["matched"], check["shortDays"]), (total - 1, [[MON, GROUP, [4]]]))
        self.assertEqual((check["releaseDays"], check["conflicts"]), ([], []))

    def test_partial_first_release_compares_grade_only_and_excludes_exam_and_event(self):
        d = self.d
        d.base[:] = [r for r in rows(MON) if (r[2], r[3]) != (GROUP, 2)]
        self.assertEqual(d.review()["shortDays"], [[MON, GROUP, [2]]])
        for raw, subject, kind in (("국어", "국어", "고사"), ("캠프", "", "행사")):
            d.base.append([MON, 2, GROUP, 2, raw, subject, kind])
            self.assertEqual(d.review()["shortDays"], [])
            d.base.pop()
        d.base[:] = [r for r in d.base if r[2].split("-")[0] != GROUP.split("-")[0] or r[3] == 1]
        self.assertEqual(d.review()["shortDays"], [])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
