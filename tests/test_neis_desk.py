"""시간표 관리실의 공개 원본·확정 엑셀·편집본·교사용 공개본을 합성 자료로 대조한다."""
import json
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

from test_neis_internal_service import AUTH, CONFIG, READ, ClientFake, Result, service

MON, TUE, WED = "2026-12-14", "2026-12-15", "2026-12-16"
GROUP, OTHER = CONFIG["classes"][:2]
WINDOW = {"from": MON, "to": "2026-12-20"}
SOURCE = {k: CONFIG[k] for k in ("officeCode", "schoolCode")}
TEST_SECRET = "synthetic-only-" * 3
TERM = {"from": CONFIG["from"], "until": "2027-03-01"}
AS_OF = "2026-12-17T04:00:00.000Z"


def fixture_roster():
    classes = [{"id": "row-" + name, "officialId": "class-" + name,
                "grade": int(name.split("-")[0]), "number": int(name.split("-")[1])}
               for name in CONFIG["classes"]]
    plan = {"termId": "term", **TERM, "classes": classes,
            "courses": [{"classId": row["id"], "name": "담당 " + label, "subject": label}
                        for row in classes for label in ("수학", "과학", "국어", "영어", "역사", "사회", "기가")],
            "slots": [{"day": d, "period": p, "start": 525 + (p-1)*55, "end": 570 + (p-1)*55}
                      for d in range(1, 6) for p in (1, 2, 3)]}
    return {"revision": 1, "terms": [{"id": "term", **TERM}], "plans": [{"state": "published", "plan": plan}]}


def replacement(day=MON, group=GROUP, period=1, target="역사"):
    return {"className": group, "date": day, "period": period, "from": "수학", "to": target}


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
        self.roster = fixture_roster()
        self.courses = {"year": CONFIG["year"], "rows": [], "conflicts": 0}
        self.operations = []
        self.windows = []

    def lesson(self, label="수학", day=MON, period=1, group=GROUP, state="scheduled"):
        # 서울 1교시 시작은 UTC로 전날이다. 조회 경계일에도 학교 날짜로 한 번만 센다.
        start = datetime.fromisoformat(day + "T08:45:00+09:00") + timedelta(minutes=55*(period-1))
        def stamp(t):
            return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        item = {"id": "lesson-" + str(len(self.operations)), "version": 1, "label": label,
                "time": {"startsAt": stamp(start), "endsAt": stamp(start + timedelta(minutes=45))},
                "state": state, "groupNames": [group], "roomNames": [],
                "teachers": [{"id": "hidden", "name": "비공개 교사"}]}
        ref = {"lessonId": item["id"], "version": 1, "groups": [{"id": "class-" + group, "name": group}], "rooms": []}
        self.operations.append((day, item, ref))
        return item, ref

    def public_rpc(self, name, args, authorization):
        assert authorization == AUTH
        def result(contract, data):
            return {"contract": contract, "schoolId": "s", "memberId": args["p_member_id"], "data": data}
        if name == "workhub_teacher_roster_get":
            return result("teacher-roster.v1", dict(self.roster))
        if name == "workhub_timetable_course_hours":
            assert args["p_year"] == CONFIG["year"]
            return result("timetable-interventions.v1", self.courses)
        if name in ("workhub_timetable_operations_get", "workhub_timetable_operations_references"):
            start, until = args["p_from"], args["p_until"]
            assert 0 < (date.fromisoformat(until)-date.fromisoformat(start)).days <= 31
            selected = [(row, ref) for day, row, ref in self.operations if start <= day < until]
            data = {"from": start, "until": until, "asOf": AS_OF}
            if name.endswith("_get"):
                self.windows.append((start, until))
                return result("timetable-operations.v1", {**data, "timeZone": "Asia/Seoul", "canPublish": self.t2,
                              "publications": [TERM], "lessons": [row for row, _ in selected], "requests": []})
            assert args["p_source_as_of"] == AS_OF
            return result("timetable-operations.next.v1", {**data, "lessons": [ref for _, ref in selected]})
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

    def review(self, start=MON, end=MON):
        return self.desk("publication_check", {"token": self.desk()["token"], "from": start, "to": end})

    def ready(self, start=MON, end=MON):
        body = {"token": self.desk()["token"], "from": start, "to": end}
        review = self.desk("publication_check", body)
        self.assertEqual(review["conflicts"], [])
        self.assertRegex(review["reviewToken"], "^[a-f0-9]{64}$")
        return {**body, "reviewToken": review["reviewToken"],
                "acceptGaps": any(review[k] for k in ("unlinked", "unmatched", "superseded")),
                **({"acceptExams": True} if review["exams"] else {}),
                **({"acceptShortDays": True} if review["shortDays"] else {}),
                **({"acceptClosures": True} if review["releaseDays"] else {})}

    def publish(self, start, end):
        return self.desk("publish", self.ready(start, end))

    def teacher(self):
        return self.send({"kind": "teacher_publication", "year": CONFIG["year"], "memberId": "teacher", **WINDOW})

    def excel(self, first="국어", second=None, day=MON):
        data = [[d, group, p, raw] for d, _, group, p, raw, *_ in rows(day, first, second)]
        books = [{"semester": 2, "from": day, "to": day, "rows": data}]
        request = {"kind": "internal_preview", "memberId": "m", "year": CONFIG["year"], "files": ["synthetic"]}
        with patch.object(service, "read_files", return_value=books):
            review = self.send(request)
            return self.send({**request, "kind": "internal_confirm", "token": review["token"]})

    def cron(self):
        return service.cron("Bearer " + TEST_SECRET, client=self.client, provider=self,
                            environ={"CRON_SECRET": TEST_SECRET}, today=date.fromisoformat(WED))

    def test_refresh_preserves_excel_and_blank_and_reads_legacy_revision(self):
        # 별도 결정이 없는 첫 판은 종전 형식을 유지한다. 이후 기준표가 바뀌어도
        # 과거 확정 당시에 보지 못한 값을 유지하기로 결정했다고 추정하지 않는다.
        self.base[:] = rows(MON, "국어", None)
        self.assertEqual(self.excel()["version"], 1)
        legacy = dict(self.client.objects)
        self.assertEqual(json.loads(next(iter(legacy.values())))["contract"], "internal.v1")
        self.base[:] = rows(MON)
        self.assertIn([MON, GROUP, 2, "", "과학", "excel", True], self.desk()["changes"])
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

    def test_first_receipt_compares_with_the_exact_baseline_seen_at_confirmation(self):
        self.excel()
        initial = self.desk()
        self.assertEqual(initial["changes"], [])
        self.assertEqual(initial["sourceComparison"]["received"], {})
        compared = initial["sourceComparison"]["rows"]
        self.assertEqual(len(compared), 2 * len(CONFIG["classes"]))
        self.assertIn([MON, GROUP, 1, "국어", "수학", "국어", "kept"], compared)
        self.assertIn([MON, GROUP, 2, "", "과학", "", "kept"], compared)
        with self.assertRaises(service.NeisError):
            self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.api = items(first="수학")
        same = self.desk("refresh")
        self.assertEqual(same["changes"], [])
        self.assertEqual(same["sourceComparison"]["rows"], compared)
        self.client.clock = "2026-12-17T04:01:00Z"
        self.api[1]["subject"] = "역사"
        self.assertEqual(self.desk("refresh")["changes"], [[MON, GROUP, 2, "", "역사", "excel", True]])
        self.assertEqual(subject(self.send(READ)["rows"], period=2), "")

    def test_confirm_after_receipt_and_reconfirm_only_review_changed_slots(self):
        self.desk("refresh")
        self.excel("수학", "과학")
        self.assertEqual(self.send(READ)["desk"]["pending"], 0)
        self.client.clock = "2026-12-17T04:01:00Z"
        self.assertEqual(self.desk("refresh")["changes"], [])
        self.client.clock = "2026-12-17T04:02:00Z"
        self.api[0]["subject"] = "역사"
        changed = self.desk("refresh")
        self.assertEqual(changed["changes"], [[MON, GROUP, 1, "수학", "역사", "excel", True]])
        self.assertEqual(subject(self.send(READ)["rows"]), "수학")
        self.apply(edits=[[TUE, GROUP, 1, "미술"]])
        self.excel("국어", "과학")
        self.client.clock = "2026-12-17T04:03:00Z"
        same = self.desk("refresh")
        self.assertEqual(same["changes"], [[TUE, GROUP, 1, "미술", "사회", "manual", False]])
        self.assertIn([MON, GROUP, 1, "국어", "역사", "국어", "kept"], same["sourceComparison"]["rows"])
        self.assertEqual(subject(self.send(READ)["rows"]), "국어")

    def test_camp_is_an_event_in_both_pending_and_kept_source_differences(self):
        self.excel("수학", "과학")
        self.api = items(first="수학")
        self.api[0]["subject"] = "캠프"
        pending = self.desk("refresh")
        self.assertEqual(pending["changes"], [[MON, GROUP, 1, "수학", "캠프", "excel", True]])
        self.apply(decisions=[[MON, GROUP, 1, "keep"]])
        self.assertEqual(self.desk()["sourceComparison"]["rows"], [[MON, GROUP, 1, "수학", "캠프", "수학", "kept"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "수학")
        self.client.clock = "2026-12-17T04:01:00Z"
        self.api[2]["subject"] = "캠프"
        self.desk("refresh")
        self.apply(decisions=[[MON, OTHER, 1, "api"]])
        table = self.send(READ)["rows"]
        self.assertIn([MON, 2, OTHER, 1, "캠프", "", "행사"], table)
        self.assertEqual(subject(table), "수학")

    def test_keep_and_use_api_are_scoped_to_exact_value(self):
        self.excel()
        self.api = items(second="역사")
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

    def test_source_comparison_keeps_reviewed_differences_without_exposing_them_to_teachers(self):
        self.assertEqual(self.desk()["sourceComparison"],
                         {"confirmedAt": None, "ranges": [], "received": {}, "rows": []})
        saved = self.excel()
        self.publish(MON, MON)
        visible = self.teacher()
        report = self.desk("refresh")["sourceComparison"]
        self.assertEqual(report["ranges"], saved["ranges"])
        self.assertEqual(report["confirmedAt"], saved["confirmedAt"])
        self.assertEqual(report["received"], {MON: self.client.clock})
        self.assertIn([MON, GROUP, 1, "국어", "영어", "국어", "pending"], report["rows"])
        self.assertIn([MON, GROUP, 2, "", "과학", "", "kept"], report["rows"])

        third = CONFIG["classes"][2]
        self.apply(decisions=[[MON, GROUP, 1, "keep"], [MON, OTHER, 1, "api"]])
        self.apply(edits=[[MON, third, 1, "영어"]])
        self.apply(edits=[[TUE, GROUP, 1, "영어"]])  # 엑셀 미확정 범위
        view = self.desk(body={"from": TUE, "to": WED})
        rows = view["sourceComparison"]["rows"]
        self.assertIn([MON, GROUP, 1, "국어", "영어", "국어", "kept"], rows)
        self.assertIn([MON, OTHER, 1, "국어", "영어", "영어", "adopted"], rows)
        self.assertIn([MON, third, 1, "국어", "영어", "영어", "edited"], rows)
        self.assertEqual(len(rows), len(report["rows"]))
        self.assertTrue(all(r[0] == MON for r in rows))
        self.assertIn([TUE, GROUP, 1, "영어", "사회", "manual", False], view["changes"])
        self.assertEqual({tuple(r[:3]) for r in rows if r[-1] == "pending"},
                         {tuple(r[:3]) for r in view["changes"] if r[0] == MON})
        # 같은 API 값을 다시 받아도 결정을 지우지 않는다. 이후 과목이 바뀐 칸만 재검토한다.
        self.client.clock = "2026-12-17T04:01:00Z"
        same = self.desk("refresh")["sourceComparison"]
        self.assertEqual(same["rows"], rows)
        self.assertEqual(same["received"], {MON: self.client.clock})
        self.client.clock = "2026-12-17T04:02:00Z"
        self.api[2]["subject"] = "미술"
        new = self.desk("refresh")["sourceComparison"]["rows"]
        self.assertEqual([r for r in new if r not in rows],
                         [[MON, OTHER, 1, "국어", "미술", "영어", "pending"]])
        self.assertEqual(self.teacher(), visible)
        self.assertNotIn("sourceComparison", visible)
        self.assertNotIn("sourceComparison", self.send(READ))

    def test_reuploaded_excel_replaces_original_even_when_working_rows_already_match(self):
        self.excel("국어", "과학")
        self.desk("refresh")
        self.apply(decisions=[[MON, group, 1, "api"] for group in CONFIG["classes"]])
        self.assertTrue(self.desk()["sourceComparison"]["rows"])
        self.assertEqual(self.excel("영어", "과학")["changed"], 0)
        self.assertEqual(self.desk()["sourceComparison"]["rows"], [])
        self.client.clock = "2026-12-17T04:02:00Z"
        self.api = items(first="사회")
        new = self.desk("refresh")
        self.assertIn([MON, OTHER, 1, "영어", "사회", "영어", "pending"], new["sourceComparison"]["rows"])
        self.assertIn([MON, OTHER, 1, "영어", "사회", "excel", True], new["changes"])

    def test_comparison_distinguishes_empty_api_vacation_and_keeps_last_complete_receipt(self):
        # 엑셀에만 있는 2교시와 방학인 1교시를 구분한다. 빈 응답은 삭제 근거가 아니다.
        self.base[:] = rows(MON, second=None) + rows(TUE)
        self.excel("국어", "과학")
        self.api = items(first="여름방학", second=None)
        self.client.clock = "2026-12-17T13:01:00+09:00"
        report = self.desk("refresh")["sourceComparison"]
        self.assertIn([MON, GROUP, 1, "국어", "여름방학", "국어", "pending"], report["rows"])
        self.assertIn([MON, GROUP, 2, "과학", "", "과학", "kept"], report["rows"])
        self.client.clock = "2026-12-17T04:02:00Z"
        self.api = items(TUE)
        checked = self.desk("refresh")
        self.assertEqual(checked["fetchedAt"], self.client.clock)
        self.assertEqual(self.send(READ)["desk"]["receivedAt"], self.client.clock)
        self.assertEqual(checked["sourceComparison"]["rows"], report["rows"])
        self.assertEqual(checked["sourceComparison"]["received"][MON], report["received"][MON])
        self.api = items()[:-2]
        self.client.clock = "2026-12-17T04:03:00Z"
        self.assertEqual(self.desk("refresh")["sourceComparison"], checked["sourceComparison"])
        self.client.clock = "2026-12-17T04:04:00Z"
        self.api = items(second="역사")
        self.assertIn([MON, GROUP, 2, "과학", "역사", "과학", "pending"],
                      self.desk("refresh")["sourceComparison"]["rows"])

    def test_no_automatic_timetable_refresh_and_older_cache_cannot_replace_newer_slots(self):
        self.excel()
        self.publish(MON, MON)
        visible = self.teacher()
        self.assertEqual(self.cron()["status"], "completed")
        self.assertEqual([k for k, *_ in self.client.claims], ["meals", "schedule", "classes"])
        self.assertIsNone(self.desk()["fetchedAt"])
        self.assertEqual(self.desk("refresh")["refreshStatus"], "updated")
        self.assertEqual(self.client.claims[-1], ("timetable", MON, WINDOW["to"]))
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

    def assert_receipt_notes_only(self):
        # 재접속 후에도 누락일을 구분하려고 사유만 보관한다. 모든 판에서 다른 필드는 비어야 한다.
        self.assertTrue(self.client.objects)
        for encoded in self.client.objects.values():
            saved = json.loads(encoded)
            self.assertIsNone(saved["excel"])
            note = saved["desk"].pop("held")
            self.assertTrue(note)
            self.assertEqual(saved["desk"], service.fields({}))

    def test_incomplete_duplicate_or_empty_api_never_clears_a_class_day(self):
        for values in (self.api[:-2], [], self.api + items(first="미술")):
            self.api = values
            self.assertIn(self.desk("refresh")["refreshStatus"], ("kept", "empty"))
            self.assertEqual(self.send(READ)["rows"], self.base)
        self.assert_receipt_notes_only()
        self.assertEqual(self.desk()["heldDays"][MON], "failed")

    def test_held_date_survives_reentry_and_rejects_old_window_and_mixed_decisions(self):
        self.publish(MON, TUE)
        released = self.teacher()
        before = self.desk("refresh")
        self.client.clock = "2026-12-17T04:05:00Z"
        self.api = items(first="국어", second=None) + items(TUE, "음악")
        self.assertEqual(self.desk("refresh_window")["days"][MON], "kept")
        current = self.desk(body={"from": TUE, "to": TUE})
        self.assertEqual(current["heldDays"][MON], "kept")
        self.assertNotIn(TUE, current["heldDays"])
        self.assertIn([MON, GROUP, 1, "수학", "영어", "manual", False], current["changes"])
        self.assertNotIn("heldDays", self.teacher())
        with self.assertRaises(service.CheckError) as conflict:
            self.desk("apply", {"token": before["token"], "edits": [], "decisions": [[MON, GROUP, 1, "api"]]})
        self.assertEqual(conflict.exception.code, "CONFLICT")
        for action in ("keep", "api"):
            with self.assertRaises(service.NeisError):
                self.apply(decisions=[[TUE, GROUP, 1, "api"], [MON, GROUP, 1, action]])
        self.assertEqual(self.send(READ)["rows"], self.base)
        self.assertEqual(self.desk()["token"], current["token"])
        # 날짜 하나만 정상 재수신해도 나머지 보류와 기존 공개 사본을 그대로 둔다.
        self.client.clock = "2026-12-17T04:10:00Z"
        self.api = items(first="국어")
        result = self.desk("refresh", {"from": MON, "to": MON})
        self.assertNotIn(MON, result["heldDays"])
        self.assertEqual(result["heldDays"][WED], "kept")
        self.apply(decisions=[[TUE, GROUP, 1, "api"], [MON, GROUP, 1, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "국어")
        self.assertEqual(subject(self.send(READ)["rows"], TUE), "음악")
        self.assertEqual(self.teacher(), released)

    def test_receipt_failure_and_empty_do_not_release_prior_api_on_cached_retry(self):
        self.desk("refresh")
        with patch.object(self, "read", side_effect=service.NeisError("QUERY_FAILED")):
            self.assertEqual(self.desk("refresh")["heldDays"][MON], "failed")
        self.client.snapshot = items()
        self.client.recent = True
        self.assertEqual(self.desk("refresh")["apiSlots"], [])
        self.assertEqual(self.desk()["heldDays"][MON], "failed")
        self.client.recent = False
        self.api = []
        self.client.clock = "2026-12-17T04:10:00Z"
        self.assertEqual(self.desk("refresh")["refreshStatus"], "empty")
        self.assertEqual(self.desk()["heldDays"][MON], "kept")
        self.assertEqual(self.desk()["heldDays"][WINDOW["to"]], "empty")
        self.client.clock = "2026-12-17T04:09:00Z"
        self.api = items()
        self.assertEqual(self.desk("refresh")["apiSlots"], [])
        with self.assertRaises(service.NeisError):
            self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.client.clock = "2026-12-17T04:11:00Z"
        self.desk("refresh")
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "영어")

    def test_failed_request_between_partial_and_late_receipts_preserves_the_watermark(self):
        self.base[:] = rows(MON) + rows(TUE)
        self.desk("refresh", {"from": MON, "to": MON})
        self.api = items(first="국어", second=None) + items(TUE)
        self.client.clock = "2026-12-17T04:05:01Z"
        self.assertEqual(self.desk("refresh", {"from": MON, "to": TUE})["heldDays"][MON], "kept")
        with patch.object(self, "read", side_effect=service.NeisError("QUERY_FAILED")):
            self.assertEqual(self.desk("refresh", {"from": MON, "to": MON})["heldDays"][MON], "failed")
        self.api = items(first="역사") + items(TUE) + items(WED)
        for second in ("00", "01"):
            self.client.clock = "2026-12-17T04:05:" + second + "Z"
            delayed = self.desk("refresh", {"from": MON, "to": WED})
            self.assertEqual(delayed["heldDays"][MON], "failed")
            self.assertNotIn(MON, {r[0] for r in delayed["apiSlots"]})
            with self.assertRaises(service.NeisError):
                self.apply(decisions=[[MON, GROUP, 1, "api"]])
        # 다른 조회 구간에 남은 수신본은 누락 경고보다 나중이어도 통신 실패의 해제 근거가 아니다.
        self.client.clock = "2026-12-17T04:05:02Z"
        self.client.recent = True
        self.client.snapshot = items(first="역사")
        cached = self.desk("refresh", {"from": MON, "to": MON})
        self.assertEqual(cached["receiptDays"][MON], "failed")
        self.assertEqual(cached["apiSlots"], [])
        self.client.recent = False
        self.client.clock = "2026-12-17T04:05:03Z"
        self.api = items(first="역사")
        self.assertNotIn(MON, self.desk("refresh", {"from": MON, "to": MON})["heldDays"])
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "역사")

    def test_unknown_subject_isolates_day_not_valid_neighbor(self):
        self.api = items() + items(TUE, "역사")
        self.api[0]["subject"] = "[보강]수학"
        result = self.desk("refresh", {"from": MON, "to": TUE})
        self.assertEqual(result["receiptDays"], {MON: "failed", TUE: "updated"})
        self.assertEqual(result["unknownSlots"], [[MON, GROUP, 1]])
        self.assertEqual({row[0] for row in result["apiSlots"]}, {TUE})
        self.assertEqual(self.send(READ)["rows"], self.base)
        self.apply(decisions=[[TUE, GROUP, 1, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"], day=TUE), "역사")
        self.assertEqual(subject(self.send(READ)["rows"]), "수학")
        self.api = items(first="국어")
        self.client.clock = "2026-12-17T05:00:01Z"
        self.assertNotIn(MON, self.desk("refresh", {"from": MON, "to": MON})["heldDays"])

    def test_short_day_last_period_only_restores_original_after_keep(self):
        self.base[:] = rows(MON, first="국어", second=None) + rows(TUE)
        self.excel(first="역사", second=None)
        self.publish(MON, MON)
        public = self.teacher()
        self.apply(edits=[[MON, GROUP, 1, ""]])
        self.apply(decisions=[[MON, GROUP, 1, "keep"]])
        self.assertFalse(self.desk()["changes"])
        self.assertEqual(self.desk()["restorable"], [[MON, GROUP, 1, "역사"]])
        for wrong in ([MON, GROUP, 2, "역사"], [MON, GROUP, 1, "국어"], [WED, GROUP, 1, "역사"]):
            with self.assertRaises(service.NeisError):
                self.apply(edits=[wrong])
        self.apply(edits=[[MON, GROUP, 1, "역사"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "역사")
        self.assertEqual(self.desk()["restorable"], [])
        self.assertEqual(self.teacher(), public)

    def test_api_only_last_period_can_be_restored_after_keep_but_not_while_held(self):
        d = "2026-12-17"
        self.base.extend(r for r in rows(d, "역사", None) if r[2] != GROUP)
        self.api = items(d, "역사", None)
        span = {"from": d, "to": d}
        self.assertFalse(self.desk("refresh", span)["restorable"])
        self.apply(decisions=[[d, GROUP, 1, "api"]])
        self.publish(d, d)
        before = self.teacher()
        self.apply(edits=[[d, GROUP, 1, ""]])
        self.apply(decisions=[[d, GROUP, 1, "keep"]])
        restore = [d, GROUP, 1, "역사"]
        self.assertEqual(self.desk()["restorable"], [restore])
        self.client.clock = "2026-12-17T05:00:00Z"
        self.api = self.api[1:]
        self.assertFalse(self.desk("refresh", span)["restorable"])
        with self.assertRaises(service.NeisError):
            self.apply(edits=[restore])
        self.client.clock = "2026-12-17T06:00:00Z"
        self.api = items(d, "역사", None)
        self.assertEqual(self.desk("refresh", span)["restorable"], [restore])
        with self.assertRaises(service.NeisError):
            self.apply(edits=[[d, GROUP, 1, "수학"]])
        self.apply(edits=[restore])
        self.assertEqual(subject(self.send(READ)["rows"], d), "역사")
        self.assertEqual(self.teacher(), before)

    def test_older_loaded_subject_quarantines_only_one_day_across_queries(self):
        def refresh(hour, loaded, first):
            self.client.clock = f"2026-12-17T{hour:02}:00:00Z"
            self.api = [dict(row, loadedOn="2026-12-17") for row in items(first="수학") + items(TUE, "영어")]
            self.api[0].update(subject=first, loadedOn=loaded)
            return self.desk("refresh", {"from": MON, "to": TUE})

        refresh(4, "2026-12-17", "역사")
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
        earlier = self.desk()["token"]
        result = refresh(5, "2026-12-16", "수학")
        self.assertEqual(result["receiptDays"], {MON: "kept", TUE: "updated"})
        self.assertEqual(result["olderSources"], [[MON, GROUP, 1, "2026-12-17", "2026-12-16"]])
        self.assertEqual(self.desk()["olderSources"], result["olderSources"])
        self.assertNotEqual(result["token"], earlier)
        self.assertNotIn(MON, {r[0] for r in result["apiSlots"]})
        with self.assertRaises(service.NeisError):
            self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.apply(decisions=[[TUE, GROUP, 1, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"], TUE), "영어")
        self.assertEqual(subject(self.send(READ)["rows"]), "역사")
        recovered = refresh(6, "2026-12-18", "수학")
        self.assertNotIn("olderSources", recovered)
        self.assertEqual(subject(self.send(READ)["rows"]), "역사")
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "수학")

    def test_approved_match_must_not_revert_in_manual_batch_or_api_changes(self):
        self.api = items(first="수학")
        self.api[0]["subject"] = "역사"
        span = {"from": MON, "to": MON}
        self.desk("refresh", span)
        self.client.courses["rows"] = [replacement()]
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.publish(MON, MON)
        self.api[0]["subject"] = "수학"
        self.api[1]["subject"] = "국어"
        self.client.clock = "2026-12-17T05:00:00Z"
        result = self.desk("refresh", span)
        saved, visible = dict(self.client.objects), self.teacher()
        for attempt in (lambda: self.apply(decisions=[[MON, GROUP, 1, "api"], [MON, GROUP, 2, "keep"]]),
                        lambda: self.apply(decisions=[[MON, GROUP, 1, "api"]]),
                        lambda: self.apply(edits=[[MON, GROUP, 1, ""]]),
                        lambda: self.apply(edits=[[MON, GROUP, 1, "영어"]]),
                        lambda: self.desk("apply_batch", {"token": result["token"],
                                                        "steps": [[[MON, GROUP, 1, "수학"]]]})):
            with self.assertRaises(service.CheckError) as error:
                attempt()
            self.assertEqual(error.exception.code, "CONFLICT")
            self.assertEqual(saved, self.client.objects)
        self.apply(decisions=[[MON, GROUP, 1, "keep"]])
        self.apply(edits=[[MON, OTHER, 1, "영어"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "역사")
        self.assertEqual(self.teacher(), visible)

    def test_missing_approvals_blocks_writes_but_allows_review_and_keep(self):
        original = self.client.public_rpc
        def not_ready(name, args, authorization):
            if name == "workhub_timetable_course_hours":
                return {"contract": "timetable-interventions.v1", "schoolId": "s",
                        "memberId": args["p_member_id"], "error": {"code": "NOT_READY"}}
            return original(name, args, authorization)

        self.desk("refresh", {"from": MON, "to": MON})
        saved = dict(self.client.objects)
        with patch.object(self.client, "public_rpc", side_effect=not_ready):
            with self.assertRaises(service.CheckError) as error:
                self.apply(decisions=[[MON, GROUP, 1, "api"]])
            self.assertEqual(error.exception.code, "NOT_READY")
            self.assertEqual(self.client.objects, saved)
            self.apply(decisions=[[MON, GROUP, 1, "keep"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "수학")
        self.apply(edits=[[MON, GROUP, 1, "역사"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "역사")

    def test_unknown_or_corrupt_held_dates_cannot_reenable_prior_changes(self):
        self.desk("refresh")
        key = max(self.client.objects)
        saved = self.client.objects[key]
        for invalid in ({MON: ["updated", self.client.clock]}, {MON: ["kept", None]},
                        {MON: ["failed", ""]}, {"2027-03-01": ["empty", self.client.clock]}):
            with self.subTest(held=invalid):
                value = json.loads(saved)
                value.pop("digest")
                value["desk"]["held"] = invalid
                value["digest"] = service.desk.hash_value(value)
                self.client.objects[key] = json.dumps(value).encode()
                with self.assertRaises(service.CheckError) as error:
                    self.desk()
                self.assertEqual(error.exception.code, "INVALID_RESPONSE")
        self.client.objects[key] = saved
        self.assertEqual(self.desk()["heldDays"][TUE], "kept")

    def test_missing_site_only_lesson_cannot_be_removed_as_an_api_blank(self):
        self.apply(edits=[[MON, GROUP, 3, "수학"]])
        with self.assertRaises(service.NeisError):
            self.apply(decisions=[[MON, GROUP, 3, "api"]])
        result = self.desk("refresh")
        self.assertEqual(result["receiptDays"][MON], "kept")
        self.assertEqual(result["apiSlots"], [])
        self.assertIn([MON, GROUP, 3, "수학", "", "manual", False], self.desk()["changes"])
        self.assertEqual(subject(self.send(READ)["rows"], period=3), "수학")
        self.client.clock = "2026-12-17T04:10:00Z"
        self.api.append({**self.api[0], "period": 3, "subject": "미술"})
        self.assertEqual(self.desk("refresh")["receiptDays"][MON], "updated")
        self.apply(decisions=[[MON, GROUP, 3, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"], period=3), "미술")

    def test_missing_excel_only_lesson_requires_another_receipt(self):
        self.base[:] = rows(MON, second=None) + rows(TUE)
        self.excel("국어", "과학")
        self.api = items(second=None)
        self.assertEqual(self.desk("refresh")["receiptDays"][MON], "kept")
        self.assertEqual(subject(self.send(READ)["rows"], period=2), "과학")
        self.client.clock = "2026-12-17T04:10:00Z"
        self.api = items(second="역사")
        self.assertEqual(self.desk("refresh")["receiptDays"][MON], "updated")
        self.apply(decisions=[[MON, GROUP, 2, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"], period=2), "역사")

    def test_raw_timetable_requires_manager_and_does_not_apply_to_hours(self):
        request = {**WINDOW, "kind": "timetable", "memberId": "m", "year": CONFIG["year"]}
        self.client.t1 = False
        with self.assertRaises(service.CheckError):
            self.send(request)
        self.assertFalse(self.client.claims)
        self.client.t1 = True
        self.assertEqual(self.send(request)["rows"], self.api)
        self.assertEqual(self.send(READ)["rows"], self.base)
        self.assertFalse(self.client.objects)

    def test_manual_refresh_stages_only_one_changed_class_and_preserves_decisions(self):
        self.api = items(first="수학")
        self.api[0]["subject"] = "역사"
        self.publish(MON, MON)
        visible = self.teacher()
        current = self.desk("refresh")
        self.assertEqual(current["changes"], [[MON, GROUP, 1, "수학", "역사", "manual", True]])
        self.assertEqual(self.send(READ)["rows"], self.base)
        self.assertEqual(current["apiSlots"][0], [MON, GROUP, 1, "역사"])
        self.assertEqual({r[0] for r in current["apiSlots"]}, {MON})
        self.assertEqual(current["receiptDays"][TUE], "kept")
        self.assertNotIn("apiSlots", self.desk())
        self.assertNotIn("apiSlots", visible)
        self.apply(decisions=[[MON, GROUP, 1, "keep"]])
        self.client.clock = "2026-12-17T04:01:00Z"
        self.assertFalse(self.desk("refresh")["changes"])
        self.api[0]["subject"] = "국어"
        self.client.clock = "2026-12-17T04:02:00Z"
        self.assertEqual(self.desk("refresh")["changes"], [[MON, GROUP, 1, "수학", "국어", "manual", True]])
        with self.assertRaises(service.CheckError):
            self.desk("apply", {"token": current["token"], "edits": [], "decisions": [[MON, GROUP, 1, "api"]]})
        self.assertEqual(self.send(READ)["rows"], self.base)
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.assertEqual(self.desk()["publicationChanges"], [[MON, GROUP, 1, "수학", "국어"]])
        self.assertEqual(self.teacher(), visible)

    def test_replace_just_the_previously_released_full_closure_day(self):
        self.publish(MON, TUE)
        released = self.teacher()["rows"]
        self.api = items(first="토요휴업일", second="토요휴업일")
        self.desk("refresh")
        choices = [[MON, c, p, "api"] for c in CONFIG["classes"] for p in (1, 2)]
        self.apply(decisions=choices)
        self.assertEqual(self.teacher()["rows"], released)
        self.assertEqual(self.publish(MON, MON)["count"], len(choices))
        after = self.teacher()["rows"]
        self.assertEqual([r for r in after if r[0] == TUE], [r for r in released if r[0] == TUE])
        self.assertEqual([r for r in after if r[0] == MON],
                         [[*row[:3], "토요휴업일", "휴업·방학"] for row in choices])
        self.assertEqual(self.desk()["publicationChanges"], [])

    def assert_release_blocked(self, start, end):
        review = self.review(start, end)
        self.assertIsNone(review["reviewToken"])
        self.assertTrue(any(row[-1] != "휴업 정정" for row in review["releaseDays"]))
        with self.assertRaises(service.CheckError) as caught:
            self.desk("publish", {"from": start, "to": end, "token": self.desk()["token"],
                                  "reviewToken": "0"*64, "acceptGaps": True, "acceptClosures": True})
        self.assertEqual(caught.exception.code, "CONFLICT")
        return review["releaseDays"]

    def test_multiday_republication_never_drops_previously_released_class_day(self):
        self.publish(MON, TUE)
        before = self.teacher()
        for d, _, group, p, raw, *_ in rows(TUE, "사회"):
            self.client.lesson(raw, d, p, group)
        req = {"kind": "internal_preview", "memberId": "m", "year": CONFIG["year"], "files": ["synthetic"]}

        def confirm(omitted):
            data = [[d, g, p, raw] for d, _, g, p, raw, *_ in self.base
                    if d == TUE or d == MON and g not in omitted]
            with patch.object(service, "read_files", return_value=[
                    {"semester": 2, "from": MON, "to": TUE, "rows": data}]):
                token = self.send(req)["token"]
                self.send({**req, "kind": "internal_confirm", "token": token})
        for missing in (CONFIG["classes"], [GROUP], [OTHER]):
            confirm(missing)
            blocked = self.assert_release_blocked(MON, TUE)
            self.assertEqual(blocked, [[MON, g, 2, "하루 누락"] for g in sorted(missing)])
            self.assertEqual(self.teacher(), before)
        confirm([])
        self.assertEqual(self.review(MON, TUE)["releaseDays"], [])
        self.publish(MON, TUE)
        self.assertEqual(self.teacher()["rows"], before["rows"])

    def test_multiday_publish_protects_previous_closure_when_new_excel_omits_that_date(self):
        self.publish(MON, TUE)
        self.base[:] = [[MON, 2, c, 1, "토요휴업일", "", "휴업·방학"]
                        for c in CONFIG["classes"]] + rows(TUE)
        body = self.ready(MON, TUE)
        self.assertTrue(body["acceptClosures"])
        self.desk("publish", body)
        before = self.teacher()
        self.base[:] = rows(TUE)
        self.assertEqual(self.assert_release_blocked(MON, TUE),
                         [[MON, c, 1, "하루 누락"] for c in sorted(CONFIG["classes"])])
        self.assertEqual(self.teacher(), before)
        self.base[:] = rows(MON) + rows(TUE)
        self.assertEqual(self.review(MON, TUE)["releaseDays"], [])
        self.publish(MON, TUE)
        self.assertIn([MON, GROUP, 1, "수학", "수업·활동"], self.teacher()["rows"])

    def test_class_closure_is_distinct_from_missing_day_and_mixed_teaching(self):
        self.publish(MON, TUE)
        before = self.teacher()
        old = list(self.base)
        closed = [g for g in CONFIG["classes"] if g.split("-")[0] == GROUP.split("-")[0]]
        holiday = [[MON, 2, c, 1, "토요휴업일", "", "휴업·방학"] for c in closed]
        remaining = [r for r in old if r[0] != MON or r[2] not in closed]
        self.base[:] = holiday + remaining + [[MON, 2, GROUP, 2, "수학", "수학", "수업·활동"]]
        self.assertIn([MON, GROUP, 2, "휴업 혼재"], self.assert_release_blocked(MON, TUE))
        self.base[:] = holiday + remaining
        self.client.lesson()[1]["groups"][0]["id"] = "unmapped"
        self.assertIn([MON, GROUP, 2, "운영 미확인"], self.assert_release_blocked(MON, TUE))
        self.client.operations.clear()
        self.client.lesson(day=TUE)[1]["groups"][0]["id"] = "unmapped"
        self.assertEqual(self.review(MON, TUE)["releaseDays"], [[MON, c, 2, "휴업 정정"] for c in sorted(closed)])
        body = self.ready(MON, TUE)
        for bad in (False, 1):
            with self.assertRaises(service.CheckError):
                self.desk("publish", dict(body, acceptClosures=bad))
        self.assertEqual(self.teacher(), before)
        self.desk("publish", body)
        self.assertEqual([r for r in self.teacher()["rows"] if r[0] == TUE],
                         [r for r in before["rows"] if r[0] == TUE])
        self.assertEqual([r for r in self.teacher()["rows"] if r[0] == MON and r[1] in closed],
                         [[MON, c, 1, "토요휴업일", "휴업·방학"] for c in sorted(closed)])

    def test_closure_correction_needs_all_classes_explicit_and_no_unresolved_operations(self):
        holiday = [[MON, 2, c, 1, "토요휴업일", "", "휴업·방학"] for c in CONFIG["classes"]]
        self.base[:] = holiday + rows(TUE)
        with self.assertRaises(service.NeisError):
            self.publish(MON, MON)
        self.base[:] = rows(MON) + rows(TUE)
        self.publish(MON, MON)
        before = self.teacher()
        for subset in ([], holiday[:-1], [[MON, 2, GROUP, 1, "캠프", "", "행사"]]):
            self.base[:] = subset + rows(TUE)
            self.assert_release_blocked(MON, MON)
            self.assert_release_blocked(MON, TUE)
            self.assertEqual(self.teacher(), before)
        self.base[:] = holiday + rows(TUE)
        _, ref = self.client.lesson()
        self.assertTrue(self.review()["conflicts"])
        ref["groups"][0]["id"] = "unmapped"
        self.assertEqual(self.review()["unmatched"], 1)
        self.assert_release_blocked(MON, MON)
        self.assertEqual(self.teacher(), before)

    def test_partial_holiday_decisions_never_mix_with_classes(self):
        self.api = items(first="토요휴업일", second="토요휴업일")
        before = self.desk("refresh")
        with self.assertRaises(service.NeisError):
            self.apply(decisions=[[MON, GROUP, 1, "api"], [MON, GROUP, 2, "keep"]])
        self.assertEqual(self.send(READ)["rows"], self.base)
        self.assertEqual(self.desk()["token"], before["token"])
        self.apply(decisions=[[MON, GROUP, p, "api"] for p in (1, 2)])
        self.assertEqual(subject(self.send(READ)["rows"]), "토요휴업일")
        self.assertEqual(subject(self.send(READ)["rows"], group=OTHER), "수학")

    def test_manual_refresh_preserves_incomplete_periods_and_mixed_holidays(self):
        # 아홉 학급이 모두 있어도 한 학급 마지막 교시가 빠졌거나 휴업·수업이 섞이면 보류한다.
        for values in (items()[:-1], items(first="토요휴업일")):
            self.api = values
            result = self.desk("refresh")
            self.assertEqual(result["refreshStatus"], "kept")
            self.assertEqual(result["receiptDays"][MON], "kept")
            self.assertEqual(result["apiSlots"], [])
            self.assertEqual(self.send(READ)["rows"], self.base)
            self.assert_receipt_notes_only()
            self.assertEqual(self.desk()["heldDays"][MON], "kept")

    def test_partial_refresh_compares_latest_and_only_saves_complete_dates(self):
        # 한 번 더 받은 3교시는 원래 기준 파일에 없다. 이후 응답에서 이 교시만 누락돼도 보호한다.
        extra = {**items()[-1], "period": 3, "subject": "역사"}
        self.api = items() + [extra]
        first = self.desk("refresh")
        self.assertEqual(first["refreshStatus"], "updated")
        self.assertEqual(self.send(READ)["rows"], self.base)
        self.assertIn([MON, CONFIG["classes"][-1], 3, "", "역사", "manual", True], first["changes"])
        self.apply(decisions=[[MON, GROUP, 1, "api"], [MON, CONFIG["classes"][-1], 3, "api"]])
        self.client.clock = "2026-12-17T04:01:00Z"
        self.api = items(first="미술") + items(TUE, "국어")
        partial = self.desk("refresh")
        self.assertEqual(partial["refreshStatus"], "kept")
        self.assertEqual(partial["receiptDays"][MON], "kept")
        self.assertEqual({r[0] for r in partial["apiSlots"]}, {TUE})
        self.assertEqual(subject(self.send(READ)["rows"], day=TUE), "사회")
        self.apply(decisions=[[TUE, GROUP, 1, "api"]])
        current = self.send(READ)["rows"]
        self.assertEqual(subject(current), "영어")
        self.assertEqual(subject(current, group=CONFIG["classes"][-1], period=3), "역사")
        self.assertEqual(subject(current, day=TUE), "국어")
        # 실제로 온전한 응답이 도착하면 같은 날 다시 반영할 수 있어야 한다.
        self.api = items(first="미술") + [extra]
        self.assertEqual(self.desk("refresh")["refreshStatus"], "updated")
        self.assertEqual(subject(self.send(READ)["rows"]), "영어")
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
        self.assertEqual(subject(self.send(READ)["rows"]), "미술")

    def test_refresh_window_distinguishes_missing_days_periods_holidays_and_empty_breaks(self):
        self.api = items(MON) + items(TUE, second=None) + items(WED, "도덕")
        result = self.desk("refresh_window")
        self.assertEqual(result, {"schoolId":"s", "memberId":"m", "year":2026,
            "contract":"desk.window.v1", **WINDOW, "days":{
                MON:"updated", TUE:"kept", WED:"exam", "2026-12-17":"empty",
                "2026-12-18":"empty", "2026-12-19":"empty", "2026-12-20":"empty"}})
        current = self.send(READ)["rows"]
        self.assertEqual(subject(current), "수학")
        self.assertIn([MON, GROUP, 1, "수학", "영어", "manual", True], self.desk()["changes"])
        self.assertEqual(subject(current, TUE), "사회")
        self.assertEqual(subject(current, TUE, period=2), "과학")
        self.assertEqual(subject(current, WED), "수학")
        self.api = []
        before = dict(self.client.objects)
        days = self.desk("refresh_window")["days"]
        self.assertTrue(all(days[d] == "kept" for d in (MON,TUE,WED)))
        self.assertEqual(days["2026-12-20"], "empty")
        self.assertEqual({k: self.client.objects[k] for k in before}, before)
        old = json.loads(before[max(before)])["desk"]
        saved = json.loads(self.client.objects[max(self.client.objects)])["desk"]
        self.assertEqual(saved.pop("held")[MON][0], "kept")
        old.pop("held")
        self.assertEqual(saved, old)
        self.assertEqual(self.desk()["heldDays"], days)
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
        self.assert_receipt_notes_only()
        self.assertEqual(set(self.desk()["heldDays"].values()), {"failed"})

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
        self.assertEqual(subject(self.send(READ)["rows"], d), "수학")
        self.apply(decisions=[[d, c, 1, "api"] for c in CONFIG["classes"]])
        self.assertEqual(self.publish(d, d)["count"], len(CONFIG["classes"]))
        visible = self.send(teacher)["rows"]
        self.assertEqual(visible, [[d,c,1,"영어","수업·활동"] for c in CONFIG["classes"]])
        self.assertEqual(self.desk()["publicationChanges"], [])
        self.client.clock = "2026-12-17T04:31:00Z"
        self.api = items(d)
        self.desk("refresh_window", span)
        self.assertEqual(self.send(teacher)["rows"], visible)
        self.assertEqual(self.desk()["publicationChanges"], [])
        self.assertEqual([r for r in self.send(READ)["rows"] if r[6] == "학기 경계"], boundary)
        self.apply(decisions=[[d, c, 2, "api"] for c in CONFIG["classes"]])
        self.assertEqual(self.desk()["publicationChanges"], [[d,c,2,"","과학"] for c in CONFIG["classes"]])

    def test_unprotected_refresh_then_excel_and_day_release_are_independent(self):
        self.desk("refresh")
        self.assertEqual(subject(self.send(READ)["rows"]), "수학")
        self.apply(decisions=[[MON, GROUP, 1, "api"]])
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
        self.api = items(first="역사")
        self.desk("refresh")
        self.apply(decisions=[[MON, GROUP, 1, "keep"]])
        receipt = self.desk("apply_batch", {"token": self.desk()["token"], "steps": [
            [[MON, GROUP, 1, "수학"]], [[MON, GROUP, 1, "국어"]], [[MON, GROUP, 2, "영어"]]]})
        self.assertEqual(receipt["count"], 1)
        self.assertNotIn([MON, GROUP, 1], [r[:3] for r in self.desk()["changes"]])
        self.client.clock = "2026-12-17T04:01:00Z"
        self.api = items()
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
        self.excel("수학", "과학", day=WED)
        self.assertEqual(self.desk()["changes"], [])
        self.client.clock = "2026-12-17T04:01:00Z"
        self.api[0]["subject"] = "역사"
        self.assertEqual(self.desk("refresh")["changes"], [[WED, GROUP, 1, "수학", "역사", "exam", False]])
        with self.assertRaises(service.NeisError):
            self.apply(decisions=[[WED, GROUP, 1, "api"]])
        self.assertIn([WED, 2, GROUP, 1, "수학", "수학", "고사"], self.send(READ)["rows"])

    def test_stale_member_or_version_cannot_publish(self):
        body = self.ready(MON, WINDOW["to"])
        with self.assertRaises(service.CheckError):
            self.desk("publish", body, member="other")
        self.apply(edits=[[MON, GROUP, 1, "도덕"]])
        with self.assertRaises(service.CheckError) as error:
            self.desk("publish", body)
        self.assertEqual(error.exception.code, "CONFLICT")
        self.assertEqual(len(self.client.objects), 1)
        self.assertEqual(self.teacher()["rows"], [])

    def test_review_binds_period_member_and_explicit_gap_confirmation(self):
        self.client.courses["conflicts"] = 1
        _, ref = self.client.lesson()
        ref["groups"][0]["id"] = "other-school-year"
        review = self.review()
        self.assertEqual(review["contract"], "desk.publication-check.v1")
        self.assertEqual([review[k] for k in ("matched", "unlinked", "unmatched", "superseded")],
                         [0, 2 * len(CONFIG["classes"]), 1, 1])
        self.assertNotIn("비공개 교사", json.dumps(review, ensure_ascii=False))
        self.assertNotIn("lesson-0", json.dumps(review))
        body = self.ready()
        self.assertTrue(body["acceptGaps"])
        for override in ({"acceptGaps": False}, {"acceptGaps": 1}, {"reviewToken": "f"*64}, {"to": TUE}):
            with self.subTest(override=override), self.assertRaises(service.CheckError) as error:
                self.desk("publish", {**body, **override})
            self.assertEqual(error.exception.code, "CONFLICT")
        with self.assertRaises(service.NeisError):
            self.desk("publish", {k: body[k] for k in ("token", "from", "to")})
        self.assertFalse(self.client.objects)
        self.desk("publish", body)
        self.assertEqual(self.teacher()["published"], [MON])
        self.assertNotIn("비공개 교사", next(iter(self.client.objects.values())).decode())

    def test_approved_course_mismatch_blocks_even_with_old_review_and_acknowledged_gaps(self):
        self.publish(MON, MON)
        before = self.teacher()
        body = self.ready()
        self.client.lesson("담당 역사 1회")
        self.client.courses["rows"] = [replacement(), replacement(TUE)]
        review = self.review()
        self.assertEqual(review["conflicts"], [[MON, GROUP, 1, "수학", "역사", "승인 보강"]])
        self.assertIsNone(review["reviewToken"])
        with self.assertRaises(service.CheckError) as caught:
            self.desk("publish", body)
        self.assertEqual(caught.exception.code, "CONFLICT")
        self.assertEqual(self.teacher(), before)
        self.assertEqual(len(self.client.objects), 1)
        self.apply(edits=[[MON, GROUP, 1, "역사"]])
        self.assertEqual(self.review()["matched"], 1)
        self.assertEqual(self.teacher(), before)
        self.publish(MON, MON)
        self.assertIn([MON, GROUP, 1, "역사", "수업·활동"], self.teacher()["rows"])
        self.client.courses["rows"].append(replacement())
        self.assertEqual(self.review()["conflicts"][0][-1], "중복 승인")

    def test_approved_course_checks_empty_or_unrelated_class_slot(self):
        self.excel("국어")
        self.client.courses["rows"] = [replacement(period=2), replacement()]
        self.assertEqual(self.review()["conflicts"], [
            [MON, GROUP, 1, "국어", "역사", "승인 보강"], [MON, GROUP, 2, "", "역사", "승인 보강"]])
        self.assertEqual(self.teacher()["published"], [])

    def test_compare_current_positions_for_swap_move_and_cancelled_history(self):
        # 요청 내역과 무관하게 실제 운영표에서 두 교시의 자리와 새로 생긴 교시를 모두 대조한다.
        self.client.lesson("담당 과학 1회")
        self.client.lesson("수학", period=2)
        self.client.lesson("수학", group=OTHER, state="cancelled")
        self.client.lesson("수학", group=OTHER, period=3)
        review = self.review()
        self.assertIsNone(review["reviewToken"])
        self.assertEqual(review["conflicts"], [
            [MON, GROUP, 1, "수학", "과학", "운영표"],
            [MON, GROUP, 2, "과학", "수학", "운영표"],
            [MON, OTHER, 1, "수학", "", "취소"],
            [MON, OTHER, 3, "", "수학", "운영표"]])
        self.client.operations.clear()
        self.client.lesson(state="cancelled")
        self.client.lesson(state="performed")
        self.assertEqual(self.review()["matched"], 1)
        self.assertEqual(self.review()["conflicts"], [])
        self.client.lesson()
        self.assertEqual(self.review()["conflicts"], [[MON, GROUP, 1, "수학", "", "중복 배치"]])

    def moved(self, start=MON, end=MON, group=GROUP, label="수학"):
        before, _ = self.client.lesson(label, day=start, group=group)
        self.client.operations.pop()
        current, ref = self.client.lesson(label, day=end, group=group, period=3)
        current["version"] = ref["version"] = 2
        return {"kind": "move", "state": "applied", "changes": [{"before": before, "after": dict(current)}]}

    def requests_for(self, *requests):
        # T2는 수업의 현재 위치와 달리 요청은 첫 이동일~마지막 이동일을 걸치기만 해도 반환한다.
        original = self.client.public_rpc

        def supply(name, args, authorization):
            result = original(name, args, authorization)
            if name == "workhub_timetable_operations_get":
                if hasattr(self, "rules"):
                    result["data"]["exchangeRules"] = self.rules
                for request in requests:
                    days = [(datetime.fromisoformat(lesson["time"]["startsAt"]) + timedelta(hours=9)).date().isoformat()
                            for change in request["changes"] for lesson in change.values()]
                    if min(days) < args["p_until"] and max(days) >= args["p_from"]:
                        result["data"]["requests"].append(request)
            return result

        return patch.object(self.client, "public_rpc", side_effect=supply)

    def test_move_still_protects_origin_after_policy_only_publication(self):
        request = self.moved()
        _, lesson, ref = self.client.operations[-1]
        lesson["version"] = ref["version"] = 3
        with self.requests_for(request):
            origin = [MON, GROUP, 1, "수학", "", "이동 전"]
            self.assertNotIn(origin, self.review()["conflicts"])
            self.rules = {lesson["id"]: {"exchangeVersion": 2}}
            self.assertIn(origin, self.review()["conflicts"])
            self.rules[lesson["id"]]["exchangeVersion"] = 4
            with self.assertRaises(service.CheckError):
                self.review()

    def test_move_needs_both_ends_corrected_before_republishing(self):
        self.publish(MON, MON)
        visible, previous = self.teacher(), self.ready()
        for group in CONFIG["classes"]:
            if group != GROUP:
                self.client.lesson(group=group)
            self.client.lesson("과학", period=2, group=group)
        with self.requests_for(self.moved(label="담당 수학 1회")):
            origin = [MON, GROUP, 1, "수학", "", "이동 전"]
            self.assertEqual(self.review()["conflicts"], [origin, [MON, GROUP, 3, "", "수학", "운영표"]])
            self.apply(edits=[[MON, GROUP, 3, "수학"]])
            review = self.review()
            self.assertEqual(review["conflicts"], [origin])
            self.assertEqual((review["matched"], review["unlinked"], review["reviewToken"]),
                             (2 * len(CONFIG["classes"]), 0, None))
            self.assertNotIn("비공개 교사", json.dumps(review, ensure_ascii=False))
            self.assertNotIn("lesson-", json.dumps(review))
            with self.assertRaises(service.CheckError):
                self.desk("publish", dict(previous, token=self.desk()["token"], acceptGaps=True))
            self.assertEqual(self.teacher(), visible)
            self.apply(edits=[[MON, GROUP, 1, ""]])
            self.assertFalse(self.ready()["acceptGaps"])
            self.publish(MON, MON)
            self.assertEqual([r[2:4] for r in self.teacher()["rows"] if r[1] == GROUP],
                             [[2, "과학"], [3, "수학"]])

    def test_move_checks_other_days_once_and_binds_destination_version(self):
        moves = [self.moved(end=WED), self.moved(end="2026-12-18", group=OTHER)]
        with self.requests_for(*moves):
            review = self.review()
            self.assertEqual(review["conflicts"], [[MON, g, 1, "수학", "", "이동 전"] for g in (GROUP, OTHER)])
            self.assertEqual(len(self.client.windows), 2)
            self.assertEqual(review["matched"], 0)
            self.client.windows.clear()
            self.review(MON, "2026-12-18")
            self.assertEqual(len(self.client.windows), 1)
            for group in (GROUP, OTHER):
                self.apply(edits=[[MON, group, 1, ""]])
            body = self.ready()
            _, current, ref = self.client.operations[0]
            current["version"] = ref["version"] = 3
            with self.assertRaises(service.CheckError) as caught:
                self.desk("publish", body)
            self.assertEqual(caught.exception.code, "CONFLICT")
            self.assertEqual(self.teacher()["published"], [])

    def test_move_never_clears_another_lesson_or_superseded_position(self):
        request = self.moved(end=TUE)
        _, current, ref = self.client.operations[0]
        with self.requests_for(request):
            self.assertEqual(self.review()["conflicts"], [[MON, GROUP, 1, "수학", "", "이동 전"]])
            self.assertEqual(len(self.client.windows), 1)
            request["state"] = "awaiting_approval"
            self.assertEqual(self.review()["conflicts"], [])
            request["state"] = "applied"
            current["state"] = "cancelled"
            current["version"] = ref["version"] = 3
            self.assertEqual(self.review()["conflicts"], [])
            current["state"] = "scheduled"
            self.assertEqual(self.review()["conflicts"], [])
            current["version"] = ref["version"] = 2
            ref["groups"][0]["id"] = "unlinked"
            self.assertEqual(self.review()["conflicts"], [])
            ref["groups"][0]["id"] = "class-" + GROUP
            self.client.lesson()
            self.assertEqual(self.review()["conflicts"], [])
            self.client.operations.pop()
            replacement, _ = self.client.lesson("영어")
            self.assertEqual(self.review()["conflicts"], [[MON, GROUP, 1, "수학", "영어", "운영표"]])
            replacement["time"]["startsAt"] = "2026-12-14T00:00:00.000Z"
            review = self.review()
            self.assertEqual((review["conflicts"], review["unmatched"]), ([], 1))
            self.client.operations.pop()
            self.apply(edits=[[MON, GROUP, 1, "역사"]])
            self.assertEqual(self.review()["conflicts"], [])
            self.assertEqual(self.review()["unlinked"], 2 * len(CONFIG["classes"]))

    def test_returned_move_and_exam_keep_original_class_slot(self):
        request = self.moved(end=TUE)
        change = request["changes"][0]
        returned = dict(change["before"], version=3)
        back = {"kind": "move", "state": "applied", "changes": [{"before": change["after"], "after": returned}]}
        _, _, ref = self.client.operations.pop()
        self.client.operations.append((MON, returned, dict(ref, version=3)))
        with self.requests_for(request, back, self.moved(start=WED, end=TUE, group=OTHER)):
            self.assertEqual(self.review()["matched"], 1)
            self.assertEqual(self.review()["conflicts"], [])
            self.assertEqual(self.review(WED, WED)["conflicts"], [])

    def test_followup_move_across_windows_only_uses_latest_lesson(self):
        first = self.moved(end=TUE, label="수학")
        _, current, ref = self.client.operations.pop()
        target, _ = self.client.lesson(day=WED, period=3)
        self.client.operations.pop()
        latest = dict(current, time=target["time"], version=3)
        self.client.operations.append((WED, latest, dict(ref, version=3)))
        second = {"kind": "move", "state": "applied", "changes": [{"before": current, "after": latest}]}
        self.apply(edits=[[TUE, GROUP, 3, "수학"]])
        self.apply(edits=[[WED, GROUP, 3, "수학"]])
        with self.requests_for(first, second):
            # 첫 12일은 화요일까지이고 현재 수업은 다음 구간에 있다.
            review = self.review("2026-12-04", WED)
            self.assertEqual(len(self.client.windows), 2)
            self.assertEqual(review["matched"], 1)
            # 최종 수업은 한 번만 세되 최초·중간 출발 칸 모두 중복 공개를 차단한다.
            self.assertEqual(review["conflicts"], [[MON, GROUP, 1, "수학", "", "이동 전"],
                                                   [TUE, GROUP, 3, "수학", "", "이동 전"]])

    def test_exam_differences_require_specific_confirmation_and_preserve_exam(self):
        for d, _, group, p, raw, *_ in rows(WED):
            self.client.lesson("영어" if group == GROUP and p == 1 else raw, d, p, group)
        report = self.review(WED, WED)
        self.assertEqual(report["exams"], [[WED, GROUP, 1, "수학", "영어", "교과 차이"]])
        self.assertEqual((report["unmatched"], report["unlinked"], report["conflicts"]), (0, 0, []))
        body = self.ready(WED, WED)
        self.assertFalse(body["acceptGaps"])
        body.pop("acceptExams")
        for patch_data in ({}, {"acceptExams": 1}, {"acceptExams": False}, {"acceptGaps": True}):
            with self.assertRaises(service.CheckError):
                self.desk("publish", {**body, **patch_data})
        self.assertFalse(self.teacher()["rows"])
        self.publish(WED, WED)
        self.assertIn([WED, GROUP, 1, "수학", "고사"], self.teacher()["rows"])
        self.assertNotIn("exams", self.teacher())

    def test_exam_review_distinguishes_cancellation_duplicate_and_unknown(self):
        self.assertEqual(self.review(WED, WED)["exams"], [])
        self.client.lesson(day=WED, state="cancelled")
        self.assertEqual(self.review(WED, WED)["exams"], [[WED, GROUP, 1, "수학", "", "운영 취소"]])
        self.client.lesson(day=WED)
        self.assertEqual(self.review(WED, WED)["exams"], [])
        self.client.lesson(day=WED)
        self.client.lesson("없는 과목", WED, group=OTHER)
        self.assertEqual(self.review(WED, WED)["exams"], [
            [WED, GROUP, 1, "수학", "", "중복 배치"], [WED, OTHER, 1, "수학", "", "교과 미확인"]])
        body = self.ready(WED, WED)
        self.client.operations.pop()
        with self.assertRaises(service.CheckError):
            self.desk("publish", body)
        self.assertFalse(self.teacher()["rows"])

    def test_exam_and_subject_alias_preserve_confirmed_excel(self):
        self.excel("기술·가정", "과학")
        self.excel("역사", "과학", day=WED)
        self.client.lesson("담당 기가 2회")
        self.client.lesson("영어", day=WED)
        self.assertEqual(self.review()["matched"], 1)
        self.publish(MON, WED)
        self.assertIn([MON, GROUP, 1, "기술·가정", "수업·활동"], self.teacher()["rows"])
        self.assertIn([WED, GROUP, 1, "역사", "고사"], self.teacher()["rows"])
        self.client.courses["rows"] = [replacement(WED)]
        self.assertIsNone(self.review(WED, WED)["reviewToken"])
        self.client.lesson("교과를 추정할 수 없는 수업", period=2)
        self.assertEqual(self.review()["conflicts"], [[MON, GROUP, 2, "과학", "", "교과 미확인"]])

    def test_recheck_unchanged_counts_but_new_lesson_approval_or_roster_version(self):
        lesson, ref = self.client.lesson()
        body = self.ready()
        lesson["version"] = ref["version"] = 2
        with self.assertRaises(service.CheckError) as caught:
            self.desk("publish", body)
        self.assertEqual(caught.exception.code, "CONFLICT")
        body = self.ready()
        self.client.roster["revision"] += 1
        with self.assertRaises(service.CheckError):
            self.desk("publish", body)
        body = self.ready()
        self.client.courses["rows"] = [dict(replacement(target="수학"), **{"from": "영어"})]
        with self.assertRaises(service.CheckError):
            self.desk("publish", body)
        ref["version"] += 1
        with self.assertRaises(service.CheckError) as caught:
            self.review()
        self.assertEqual(caught.exception.code, "CONFLICT")
        self.assertFalse(self.client.objects)

    def test_scope_loss_not_ready_and_roster_change_during_publication_are_rejected(self):
        self.client.lesson()
        body = self.ready()
        original = self.client.public_rpc
        for issue, expected in (("school", "INVALID_RESPONSE"), ("member", "INVALID_RESPONSE"),
                                ("revoked", "FORBIDDEN"), ("approvers", "NOT_READY"), ("roster", "CONFLICT")):
            def alter(name, args, authorization):
                result = original(name, args, authorization)
                if name == "workhub_timetable_course_hours":
                    if issue == "school":
                        result["schoolId"] = "other"
                    if issue == "member":
                        result["memberId"] = "other"
                    if issue == "revoked":
                        self.client.manager = False
                    if issue == "approvers":
                        result["error"] = {"code": "NOT_READY"}
                        del result["data"]
                    if issue == "roster":
                        self.client.roster["revision"] += 1
                return result
            self.client.manager = True
            with self.subTest(issue=issue), patch.object(self.client, "public_rpc", side_effect=alter):
                with self.assertRaises(service.CheckError) as caught:
                    self.desk("publish", body)
                self.assertEqual(caught.exception.code, expected)
                self.assertFalse(self.client.objects)

    def test_annual_review_counts_each_school_day_once_across_padded_windows(self):
        boundary = "2026-03-30"
        self.base[:0] = [[boundary, 1, GROUP, 1, "수학", "수학", "수업·활동"]]
        self.client.lesson(day=boundary)
        self.client.lesson()
        self.client.lesson("사회", day=TUE)
        review = self.review(CONFIG["from"], CONFIG["to"])
        self.assertEqual(review["matched"], 3)
        self.assertEqual(review["conflicts"], [])
        self.assertEqual(review["unlinked"], 5 * len(CONFIG["classes"]) + 1 - 3)
        windows = sorted(self.client.windows)
        self.assertGreater(len(windows), 1)
        self.assertTrue(windows[0][0] <= CONFIG["from"] and windows[-1][1] > CONFIG["to"])
        self.assertTrue(all(a[1] >= b[0] for a,b in zip(windows, windows[1:])))
        self.assertFalse(self.client.objects)

    def test_fully_matched_range_requires_no_exception_and_rejects_added_override(self):
        self.base[:] = rows(MON)
        for group in CONFIG["classes"]:
            self.client.lesson(group=group)
            self.client.lesson("과학", group=group, period=2)
        body = self.ready()
        self.assertFalse(body["acceptGaps"])
        with self.assertRaises(service.CheckError):
            self.desk("publish", dict(body, acceptGaps=True))
        self.assertEqual(self.desk("publish", body)["count"], len(self.base))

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

    def test_only_manual_refresh_invalidates_earlier_review(self):
        self.excel()
        earlier = self.desk()
        self.assertEqual(self.cron()["status"], "completed")
        self.assertEqual(self.desk(), earlier)
        self.desk("refresh")
        action = {"token": earlier["token"], "edits": [[MON, GROUP, 1, "역사"]], "decisions": []}
        with self.assertRaises(service.CheckError) as caught:
            self.desk("apply", action)
        self.assertEqual(caught.exception.code, "CONFLICT")
        self.assertEqual(subject(self.send(READ)["rows"]), "국어")
        self.assertEqual(self.teacher()["rows"], [])

    def test_release_rechecks_exchange_between_final_read_and_storage(self):
        self.base[:] = rows(MON)
        for group in CONFIG["classes"]:
            self.client.lesson(group=group)
            self.client.lesson("과학", group=group, period=2)
        original = self.client._request
        committed = []

        def save(method, path, body=None):
            if method == "POST" and "/neis-internal-v1/" in path:
                a, b = self.client.operations[:2]
                a[1]["time"], b[1]["time"] = b[1]["time"], a[1]["time"]
                for row in (a, b):
                    row[1]["version"] += 1
                    row[2]["version"] += 1
                committed.append(path)
            return original(method, path, body)

        with patch.object(self.client, "_request", side_effect=save):
            receipt = self.publish(MON, MON)
        self.assertEqual(receipt["releaseCheck"], "changed")
        self.assertEqual(len(committed), 1)
        self.assertEqual(len(self.review()["conflicts"]), 2)
        self.apply(edits=[[MON, GROUP, 1, "과학"], [MON, GROUP, 2, "수학"]])
        self.assertNotIn("releaseCheck", self.publish(MON, MON))
        self.assertEqual(self.review()["conflicts"], [])

    def test_post_write_failure_reports_saved_release_without_resubmission(self):
        rpc = self.client.public_rpc
        def fail_after_append(name, args, auth):
            if self.client.objects and name == "workhub_timetable_operations_references":
                raise service.CheckError("QUERY_FAILED", 502)
            return rpc(name, args, auth)
        with patch.object(self.client, "public_rpc", side_effect=fail_after_append):
            receipt = self.publish(MON, MON)
        self.assertEqual(receipt["releaseCheck"], "unchecked")
        self.assertEqual(len(self.client.objects), 1)
        self.assertEqual(self.teacher()["published"], [MON])

    def test_release_rechecks_all_windows_after_last_operations_read(self):
        # 미리보기와 최종 대조가 일치했어도 대조 중 교환·신규 배정이 일어나면 저장하지 않는다.
        self.base[:] = rows(MON)
        for group in CONFIG["classes"]:
            self.client.lesson(group=group)
            self.client.lesson("과학", group=group, period=2)
        self.publish(MON, MON)
        before = self.teacher()
        original = self.client.public_rpc
        for change in ("swap", "empty", "failed"):
            with self.subTest(change=change):
                body = self.ready(MON, "2027-01-06")
                saved = dict(self.client.objects)
                changed = False

                def race(name, args, authorization):
                    nonlocal changed
                    if name == "workhub_timetable_course_hours" and not changed:
                        changed = True
                        if change == "swap":
                            a, b = self.client.operations[:2]
                            a[1]["time"], b[1]["time"] = b[1]["time"], a[1]["time"]
                            for row in (a, b):
                                row[1]["version"] += 1
                                row[2]["version"] += 1
                        if change == "empty":
                            self.client.lesson(day="2027-01-04")
                    if changed and change == "failed" and name.endswith("_references"):
                        raise service.CheckError("QUERY_FAILED", 502)
                    return original(name, args, authorization)

                with patch.object(self.client, "public_rpc", side_effect=race), self.assertRaises(service.CheckError):
                    self.desk("publish", body)
                self.assertTrue(changed)
                self.assertEqual(self.client.objects, saved)
                self.assertEqual(self.teacher(), before)
                if change == "swap":
                    a, b = self.client.operations[:2]
                    a[1]["time"], b[1]["time"] = b[1]["time"], a[1]["time"]
                    for row in (a, b):
                        row[1]["version"] += 1
                        row[2]["version"] += 1
                elif change == "empty":
                    self.client.operations.pop()
        self.assertEqual(self.publish(MON, MON)["count"], len(self.base))

    def test_gates_and_revocation_before_append(self):
        body = self.ready(MON, WINDOW["to"])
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
            self.desk("publish", body)
        self.assertEqual(self.client.objects, {})
        with self.assertRaises(service.CheckError):
            service.cron("Bearer " + "x" * 36, client=self.client, provider=self, environ={"CRON_SECRET": TEST_SECRET})
        self.assertEqual(self.client.claims, [])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
