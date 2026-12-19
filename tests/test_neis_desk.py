"""시간표 관리실의 공개 원본·확정 엑셀·편집본·교사용 공개본을 합성 자료로 대조한다."""
import json
import unittest
from datetime import date
from unittest.mock import patch

from test_neis_internal_service import AUTH, CONFIG, READ, ClientFake, Result, service

MON, TUE, WED = "2026-12-14", "2026-12-15", "2026-12-16"
GROUP, OTHER = CONFIG["classes"][:2]
WINDOW = {"from": MON, "to": "2026-12-20"}
SOURCE = {k: CONFIG[k] for k in ("officeCode", "schoolCode")}
TEST_SECRET = "synthetic-only-" * 3


def rows(day, first="수학", second="과학", exam=False):
    result = []
    for group in CONFIG["classes"]:
        for period, subject in enumerate((first, second), 1):
            if subject:
                kind = "고사" if exam and period == 1 else "수업·활동"
                result.append([day, 2, group, period, subject, subject, kind])
    return result


def items(day=MON, first="영어", second="과학"):
    result = []
    for d, term, group, period, raw, *_ in rows(day, first, second):
        grade, classroom = group.split("-")
        result.append({"date": d, "semester": term, "grade": int(grade), "className": classroom,
                       "session": "주간", "period": period, "subject": raw})
    return result


def subject(table, day=MON, group=GROUP, period=1):
    return next((r[4] for r in table if r[0] == day and r[2:4] == [group, period]), "")


class DeskClient(ClientFake):
    def __init__(self):
        super().__init__()
        self.t1 = True
        self.t2 = True
        self.snapshot = []
        self.recent = False
        self.clock = "2026-12-17T04:00:00Z"
        self.claims = []

    def public_rpc(self, name, args, authorization):
        assert authorization == AUTH
        if name in ("workhub_timetable_readiness", "workhub_timetable_operations_readiness"):
            operations = name.endswith("operations_readiness")
            return {"contract": "timetable-operations.v1" if operations else "timetable.v1",
                    "schoolId": "s", "memberId": args["p_member_id"],
                    "data": {"available": self.t2 if operations else self.t1}}
        result = super().public_rpc(name, args, authorization)
        if name == "workhub_neis_status":
            result.update(rows=self.snapshot, fetchedAt=self.clock, errorCode=None)
        return result

    def server_rpc(self, name, args):
        if name == "workhub_neis_refresh_targets":
            return [{"schoolId": "s"}]
        assert args["p_school_id"] == "s"
        if name == "workhub_neis_claim":
            self.claims.append((args["p_kind"], args["p_from"], args["p_to"]))
            return {"reason": "recent"} if self.recent else {"leaseId": "lease", "source": SOURCE}
        assert name == "workhub_neis_finish" and args["p_lease_id"] == "lease"
        if args["p_kind"] == "timetable":
            self.snapshot = args["p_items"]
        return {"status": "updated"}


class DeskTest(unittest.TestCase):
    def setUp(self):
        self.client = DeskClient()
        self.api = items()
        self.base = rows(MON) + rows(TUE, "사회") + rows(WED, "수학", "과학", exam=True)
        for name, value in (("read_hours", self.base), ("read_curriculum", None)):
            mock = patch.object(service, name, return_value=value)
            mock.start()
            self.addCleanup(mock.stop)

    # 실제 API·SQL·엑셀 파일 대신 합성 입력만 공급한다.
    def read(self, kind, source, start, end, year):
        assert source == SOURCE and year == CONFIG["year"]
        return self.api if kind == "timetable" else []

    def send(self, payload):
        return service.execute(payload, AUTH, client=self.client, provider=self)["data"]

    def desk(self, action="inspect", body=None, member="m"):
        return self.send({"kind": "desk", "year": CONFIG["year"], "memberId": member,
                          "action": action, "body": WINDOW if body is None else body})

    def apply(self, edits=None, decisions=None):
        return self.desk("apply", {"token": self.desk()["token"], "edits": edits or [], "decisions": decisions or []})

    def publish(self, start, end):
        return self.desk("publish", {"token": self.desk()["token"], "from": start, "to": end})

    def teacher(self):
        return self.send({"kind": "teacher_publication", "year": CONFIG["year"], "memberId": "teacher", **WINDOW})

    def excel(self, first="국어", second=None):
        data = [[d, group, p, raw] for d, _, group, p, raw, *_ in rows(MON, first, second)]
        books = [{"semester": 2, "from": MON, "to": MON, "rows": data}]
        request = {"kind": "internal_preview", "memberId": "m", "year": CONFIG["year"], "files": ["synthetic"]}
        with patch.object(service, "read_files", return_value=books):
            review = self.send(request)
            return self.send({**request, "kind": "internal_confirm", "token": review["token"]})

    def cron(self):
        with patch.object(service, "stamp", return_value=self.client.clock):
            return service.cron("Bearer " + TEST_SECRET, client=self.client, provider=self,
                                environ={"CRON_SECRET": TEST_SECRET}, today=date.fromisoformat(WED))

    def test_refresh_preserves_excel_and_blank_and_reads_legacy_revision(self):
        self.assertEqual(self.excel()["version"], 1)
        legacy = dict(self.client.objects)
        self.assertEqual(json.loads(next(iter(legacy.values())))["contract"], "internal.v1")
        result = self.desk("refresh")
        self.assertEqual(result["refreshStatus"], "updated")
        self.assertIn([MON, GROUP, 1, "국어", "영어", "excel", True], result["changes"])
        self.assertIn([MON, GROUP, 2, "", "과학", "excel", True], result["changes"])
        self.assertEqual(self.client.claims, [("timetable", MON, WINDOW["to"])])
        working = self.send(READ)
        self.assertEqual(working["internal"]["version"], 2)
        self.assertEqual(subject(working["rows"]), "국어")
        self.assertEqual(subject(working["rows"], period=2), "")
        self.assertEqual({k: self.client.objects[k] for k in legacy}, legacy)
        self.assertEqual(self.teacher()["published"], [])

    def test_keep_and_use_api_are_scoped_to_exact_value(self):
        self.excel()
        self.desk("refresh")
        self.apply(decisions=[[MON, GROUP, 1, "keep"], [MON, OTHER, 1, "api"]])
        remaining = [c[:3] for c in self.desk()["changes"]]
        self.assertNotIn([MON, GROUP, 1], remaining)
        self.assertNotIn([MON, OTHER, 1], remaining)
        self.assertIn([MON, GROUP, 2], remaining)
        self.assertEqual(subject(self.send(READ)["rows"]), "국어")
        self.assertEqual(subject(self.send(READ)["rows"], group=OTHER), "영어")
        self.api = items(first="사회")
        self.client.clock = "2026-12-17T04:01:00Z"
        changes = self.desk("refresh")["changes"]
        self.assertIn([MON, GROUP, 1, "국어", "사회", "excel", True], changes)
        self.assertIn([MON, OTHER, 1, "영어", "사회", "manual", True], changes)
        self.assertEqual(self.teacher()["rows"], [])

    def test_automatic_refresh_and_older_cache_do_not_replace_newer_slots(self):
        self.excel()
        self.publish(MON, MON)
        visible = self.teacher()
        self.assertEqual(self.cron()["status"], "completed")
        self.assertEqual([k for k, *_ in self.client.claims], ["meals", "schedule", "classes", "timetable"])
        self.assertEqual(self.client.claims[-1], ("timetable", MON, "2026-12-27"))
        self.assertEqual(subject(self.send(READ)["rows"]), "국어")
        self.assertEqual(subject(self.send(READ)["rows"], period=2), "")
        previous = self.desk()
        self.client.clock = "2026-12-16T04:00:00Z"
        self.client.snapshot = items(first="역사")
        self.client.recent = True
        result = self.desk("refresh")
        self.assertEqual(result["refreshStatus"], "recent")
        self.assertEqual(result["version"], previous["version"])
        self.assertEqual(result["changes"], previous["changes"])
        self.assertEqual(self.teacher(), visible)

    def test_incomplete_duplicate_or_empty_api_never_clears_a_class_day(self):
        for values in (self.api[:-2], [], self.api + items(first="미술")):
            self.api = values
            self.assertIn(self.desk("refresh")["refreshStatus"], ("kept", "empty"))
            self.assertEqual(self.send(READ)["rows"], self.base)
        self.assertEqual(self.client.objects, {})

    def test_refresh_window_distinguishes_missing_days_periods_holidays_and_empty_breaks(self):
        self.api = items(MON) + items(TUE, second=None) + items(WED, "도덕")
        result = self.desk("refresh_window")
        self.assertEqual(result, {"schoolId":"s", "memberId":"m", "year":2026,
            "contract":"desk.window.v1", **WINDOW, "days":{
                MON:"updated", TUE:"kept", WED:"exam", "2026-12-17":"empty",
                "2026-12-18":"empty", "2026-12-19":"empty", "2026-12-20":"empty"}})
        current = self.send(READ)["rows"]
        self.assertEqual(subject(current), "영어")
        self.assertEqual(subject(current, TUE), "사회")
        self.assertEqual(subject(current, TUE, period=2), "과학")
        self.assertEqual(subject(current, WED), "수학")
        self.api = []
        before = dict(self.client.objects)
        days = self.desk("refresh_window")["days"]
        self.assertTrue(all(days[d] == "kept" for d in (MON,TUE,WED)))
        self.assertEqual(days["2026-12-20"], "empty")
        self.assertEqual(self.client.objects, before)
        self.api = items("2026-12-19", "토요휴업일", None)
        self.assertEqual(self.desk("refresh_window")["days"]["2026-12-19"], "updated")
        self.assertFalse(any(r[5] for r in self.send(READ)["rows"] if r[0] == "2026-12-19"))
        self.api = items("2026-12-19", "토요휴업일", "사회")
        self.client.clock = "2026-12-17T04:31:00Z"
        self.assertEqual(self.desk("refresh_window")["days"]["2026-12-19"], "kept")
        self.assertFalse(any(r[5] for r in self.send(READ)["rows"] if r[0] == "2026-12-19"))

    def test_window_preserves_confirmed_decisions_and_teacher_copy_and_rechecks_scope(self):
        self.excel()
        self.desk("refresh")
        self.apply(decisions=[[MON, GROUP, 1, "keep"], [MON, OTHER, 1, "api"]])
        self.publish(MON, MON)
        visible = self.teacher()
        self.client.recent = True
        previous = self.desk()
        self.assertEqual(self.desk("refresh_window")["days"][MON], "recent")
        self.assertEqual(self.desk(), previous)
        self.client.recent = False
        self.client.clock = "2026-12-17T04:31:00Z"
        self.api = items(first="사회")
        self.assertEqual(self.desk("refresh_window")["days"][MON], "updated")
        changed = self.desk()["changes"]
        self.assertIn([MON, GROUP, 1, "국어", "사회", "excel", True], changed)
        self.assertIn([MON, OTHER, 1, "영어", "사회", "manual", True], changed)
        self.assertEqual(self.teacher(), visible)
        before = list(self.client.claims)
        for span in ({"from":MON,"to":"2026-12-28"},{"from":"2027-02-28","to":"2027-03-01"}):
            with self.assertRaises(service.NeisError):
                self.desk("refresh_window", span)
        self.client.t1 = False
        with self.assertRaises(service.CheckError):
            self.desk("refresh_window")
        self.assertEqual(self.client.claims, before)

    def test_window_conflict_is_not_reported_as_empty_or_saved(self):
        self.api = items() + items(first="미술")
        self.assertEqual(set(self.desk("refresh_window")["days"].values()), {"failed"})
        self.assertEqual(self.client.objects, {})

    def test_term_change_preserves_archive_but_publishes_only_actual_second_term_lessons(self):
        d = CONFIG["termChange"]
        boundary = [[d, 1, c, 2, "여름방학", "", "학기 경계"] for c in CONFIG["classes"]]
        self.base[:] = rows(d, "수학", None) + boundary
        span = {"from":d, "to":d}
        self.api = items(d, "영어", None) + [
            dict(item, semester=1, subject="여름방학") for item in items(d)]
        self.assertEqual(self.desk("refresh_window", span)["days"][d], "updated")
        self.assertEqual([r for r in self.send(READ)["rows"] if r[6]=="학기 경계"], boundary)
        teacher = {"kind":"teacher_publication","year":2026,"memberId":"teacher",**span}
        self.assertEqual(self.send(teacher)["rows"], [])
        self.assertEqual(self.publish(d, d)["count"], len(CONFIG["classes"]))
        visible = self.send(teacher)["rows"]
        self.assertEqual(visible, [[d,c,1,"영어","수업·활동"] for c in CONFIG["classes"]])
        self.assertEqual(self.desk()["publicationChanges"], [])
        self.client.clock = "2026-12-17T04:31:00Z"
        self.api = items(d)
        self.desk("refresh_window", span)
        self.assertEqual(self.send(teacher)["rows"], visible)
        self.assertEqual(self.desk()["publicationChanges"], [[d,c,2,"","과학"] for c in CONFIG["classes"]])

    def test_unprotected_refresh_then_excel_and_day_release_are_independent(self):
        self.desk("refresh")
        self.assertEqual(subject(self.send(READ)["rows"]), "영어")
        self.publish(MON, MON)
        original = self.teacher()
        self.assertEqual(original["published"], [MON])
        self.assertIn([MON, GROUP, 1, "영어", "수업·활동"], original["rows"])
        self.apply(edits=[[TUE, GROUP, 1, "미술"]])
        self.apply(edits=[[MON, GROUP, 1, "사회"]])
        self.excel()
        self.assertEqual(self.teacher(), original)
        self.assertEqual(subject(self.send(READ)["rows"]), "국어")
        self.assertEqual(subject(self.send(READ)["rows"], TUE), "미술")
        self.publish(TUE, TUE)
        second = self.teacher()
        self.assertEqual(second["published"], [MON, TUE])
        self.assertIn([MON, GROUP, 1, "영어", "수업·활동"], second["rows"])
        self.assertIn([TUE, GROUP, 1, "미술", "수업·활동"], second["rows"])
        self.publish(MON, MON)
        latest = self.teacher()
        self.assertIn([MON, GROUP, 1, "국어", "수업·활동"], latest["rows"])
        self.assertNotIn([MON, GROUP, 2, "과학", "수업·활동"], latest["rows"])
        self.assertIn([TUE, GROUP, 1, "미술", "수업·활동"], latest["rows"])

    def test_republication_compares_only_released_dates_and_includes_removed_and_added_slots(self):
        self.publish(MON, MON)
        self.apply(edits=[[MON, GROUP, 2, ""]])
        self.apply(edits=[[MON, GROUP, 3, "영어"]])
        self.apply(edits=[[TUE, OTHER, 1, "음악"]])
        self.assertEqual(self.desk()["publicationChanges"], [
            [MON, GROUP, 2, "과학", ""], [MON, GROUP, 3, "", "영어"]])
        self.assertEqual(self.send(READ)["desk"]["unpublished"], 2)
        self.assertNotIn("publicationChanges", self.teacher())
        self.publish(MON, MON)
        self.assertEqual(self.desk()["publicationChanges"], [])
        self.assertEqual(self.send(READ)["desk"]["unpublished"], 0)

    def test_old_school_admin_without_timetable_management_cannot_open_desk(self):
        self.client.t1 = False
        self.assertNotIn("desk", self.send(READ))
        with self.assertRaises(service.CheckError):
            self.desk()
        self.assertFalse(self.client.objects)

    def test_swap_must_be_a_real_pair_and_manual_edits_do_not_mutate_released_copy(self):
        self.publish(MON, TUE)
        before = self.teacher()
        for invalid in ([[MON, GROUP, 1, "과학"], [MON, OTHER, 2, "수학"]],
                        [[MON, GROUP, 1, "영어"], [MON, GROUP, 2, "수학"]],
                        [[MON, GROUP, 1, "국어"], [MON, GROUP, 1, "국어"]],
                        [[WED, GROUP, 1, "과학"]], [[MON, GROUP, 1, "등록되지 않은 과목"]]):
            with self.subTest(invalid=invalid), self.assertRaises(service.NeisError):
                self.apply(edits=invalid)
        self.assertEqual(len(self.client.objects), 1)
        self.assertEqual(self.apply(edits=[[MON, GROUP, 1, "과학"], [MON, GROUP, 2, "수학"]])["count"], 2)
        working = self.send(READ)["rows"]
        self.assertEqual([subject(working, period=p) for p in (1, 2)], ["과학", "수학"])
        self.assertEqual(self.teacher(), before)

    def test_batch_uses_previous_step_and_saves_one_private_revision(self):
        self.publish(MON, WED)
        visible, before = self.teacher(), self.desk()
        body = {"token": before["token"], "steps": [
            [[MON, GROUP, 1, "과학"], [MON, GROUP, 2, "수학"]],
            [[MON, GROUP, 2, "사회"], [TUE, GROUP, 1, "수학"]],
            [[TUE, GROUP, 3, "[보강]영어"]], [[TUE, GROUP, 2, ""]]]}
        receipt = self.desk("apply_batch", body)
        self.assertEqual(receipt, {"contract": "desk.receipt.v1", "action": "apply_batch",
                                   "year": CONFIG["year"], "schoolId": "s", "memberId": "m",
                                   "version": before["version"] + 1, "count": 5})
        self.assertEqual(self.desk()["publicationChanges"], [
            [MON, GROUP, 1, "수학", "과학"], [MON, GROUP, 2, "과학", "사회"],
            [TUE, GROUP, 1, "사회", "수학"], [TUE, GROUP, 2, "과학", ""],
            [TUE, GROUP, 3, "", "[보강]영어"]])
        self.assertIn([TUE, 2, GROUP, 3, "[보강]영어", "영어", "수업·활동"], self.send(READ)["rows"])
        self.assertEqual(self.teacher(), visible)
        with self.assertRaises(service.CheckError) as conflict:
            self.desk("apply_batch", body)
        self.assertEqual(conflict.exception.code, "CONFLICT")
        self.assertEqual(len(self.client.objects), 2)

    def test_batch_restored_cell_keeps_excel_decision_without_manual_override(self):
        self.excel("국어", "과학")
        self.apply(decisions=[[MON, GROUP, 1, "keep"]])
        receipt = self.desk("apply_batch", {"token": self.desk()["token"], "steps": [
            [[MON, GROUP, 1, "수학"]], [[MON, GROUP, 1, "국어"]], [[MON, GROUP, 2, "영어"]]]})
        self.assertEqual(receipt["count"], 1)
        self.assertNotIn([MON, GROUP, 1], [r[:3] for r in self.desk()["changes"]])
        self.assertIn([MON, GROUP, 1, "국어", "영어", "excel", True], self.desk("refresh")["changes"])

    def test_batch_rejects_invalid_late_steps_without_partial_writes(self):
        self.base.append(["2026-12-19", 2, GROUP, 1, "토요휴업일", "", "휴업·방학"])
        token = self.desk()["token"]
        first = [[MON, GROUP, 1, "영어"]]
        for invalid in (None, [], [first, []], [first, "x"], [first, [["x"]]], [first, first],
                        [first, [[MON, OTHER, 2, "영어"]]], [first, [[WED, GROUP, 1, "영어"]]],
                        [first, [[MON, GROUP, 1, "과학"], [MON, GROUP, 2, "수학"]]],
                        [first, [["2026-12-19", GROUP, 2, "사회"]]],
                        [first, [["2026-12-20", GROUP, 2, "사회"]]],
                        [first, [[TUE, GROUP, 2, "api"]]], [first, [[MON, GROUP, 1, "수학"]]]):
            with self.subTest(steps=invalid), self.assertRaises(service.NeisError):
                self.desk("apply_batch", {"token": token, "steps": invalid})
        with self.assertRaises(service.NeisError):
            self.desk("apply_batch", {"token": token, "steps": [first], "publish": True})
        self.assertEqual(self.client.objects, {})
        self.assertEqual(self.send(READ)["rows"], self.base)

    def test_batch_bound_member_management_and_limit(self):
        steps = [[[MON, GROUP, 1, "영어"]], [[MON, GROUP, 1, "사회"]]] * 12
        body = {"token": self.desk()["token"], "steps": steps}
        with self.assertRaises(service.NeisError):
            self.desk("apply_batch", dict(body, steps=steps + steps[:1]))
        with self.assertRaises(service.CheckError) as conflict:
            self.desk("apply_batch", body, member="other")
        self.assertEqual(conflict.exception.code, "CONFLICT")
        with patch.object(service, "_manager", side_effect=[True, False]), self.assertRaises(service.CheckError):
            self.desk("apply_batch", body)
        self.client.admin = False
        with self.assertRaises(service.CheckError):
            self.desk("apply_batch", body)
        self.assertEqual(self.client.objects, {})
        self.client.delegated = True
        self.assertEqual(self.desk("apply_batch", body)["count"], 1)
        self.assertEqual(subject(self.send(READ)["rows"]), "사회")
        self.assertEqual(len(self.client.objects), 1)

    def test_exam_preserved_even_when_provider_reclassifies_it(self):
        self.api = items(WED, "도덕")
        self.assertEqual(self.desk("refresh")["refreshStatus"], "kept")
        self.assertIn([WED, GROUP, 1, "수학", "도덕", "exam", False], self.desk()["changes"])
        with self.assertRaises(service.NeisError):
            self.apply(decisions=[[WED, GROUP, 1, "api"]])
        self.assertIn([WED, 2, GROUP, 1, "수학", "수학", "고사"], self.send(READ)["rows"])
        self.publish(WED, WED)
        self.assertIn([WED, GROUP, 1, "수학", "고사"], self.teacher()["rows"])

    def test_stale_member_or_version_cannot_publish(self):
        token = self.desk()["token"]
        body = {"token": token, **WINDOW}
        with self.assertRaises(service.CheckError):
            self.desk("publish", body, member="other")
        self.apply(edits=[[MON, GROUP, 1, "도덕"]])
        with self.assertRaises(service.CheckError) as error:
            self.desk("publish", body)
        self.assertEqual(error.exception.code, "CONFLICT")
        self.assertEqual(len(self.client.objects), 1)
        self.assertEqual(self.teacher()["rows"], [])

    def test_corrupt_latest_release_never_falls_back_to_draft_or_previous_snapshot(self):
        self.excel()
        self.publish(MON, MON)
        key = max(self.client.objects)
        packed = json.loads(self.client.objects[key])
        packed["desk"]["dates"] = [TUE]
        self.client.objects[key] = json.dumps(packed).encode()
        for read in (self.teacher, self.desk):
            with self.assertRaises(service.CheckError) as caught:
                read()
            self.assertEqual(caught.exception.code, "INVALID_RESPONSE")
        self.assertEqual(len(self.client.objects), 2)

    def test_manual_and_cron_use_the_same_checked_edition(self):
        self.excel()
        earlier = self.desk()
        self.assertEqual(self.cron()["status"], "completed")
        action = {"token": earlier["token"], "edits": [[MON, GROUP, 1, "역사"]], "decisions": []}
        with self.assertRaises(service.CheckError) as caught:
            self.desk("apply", action)
        self.assertEqual(caught.exception.code, "CONFLICT")
        self.assertEqual(subject(self.send(READ)["rows"]), "국어")
        self.assertEqual(self.teacher()["rows"], [])

    def test_gates_and_revocation_before_append(self):
        token = self.desk()["token"]
        for gate in ("manager", "admin", "t1"):
            setattr(self.client, gate, False)
            with self.subTest(gate=gate), self.assertRaises(service.CheckError):
                self.desk("refresh")
            setattr(self.client, gate, True)
        self.assertEqual(self.client.claims, [])
        original = self.client.public_rpc
        def revoke(name, args, authorization):
            result = original(name, args, authorization)
            if name == "workhub_timetable_readiness":
                self.client.t1 = False
            return result
        with patch.object(self.client, "public_rpc", side_effect=revoke), self.assertRaises(service.CheckError):
            self.desk("publish", {"token": token, **WINDOW})
        self.assertEqual(self.client.objects, {})
        with self.assertRaises(service.CheckError):
            service.cron("Bearer " + "x" * 36, client=self.client, provider=self, environ={"CRON_SECRET": TEST_SECRET})
        self.assertEqual(self.client.claims, [])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
