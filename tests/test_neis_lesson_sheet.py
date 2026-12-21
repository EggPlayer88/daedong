"""운영 수업을 만들거나 교사에게 공개하지 않는 관리실 월별 보관안 검증."""
import json
import unittest
from unittest.mock import patch

from test_neis_desk import DeskClient, MON, TUE, WED, GROUP, OTHER, rows
from test_neis_internal_service import AUTH, CONFIG, Result, service
from _internal_timetable import revision, school_key
from _provider import hash_value

MONTH = MON[:7]
NEXT = "2027-01-04"
LESSONS = [[MON, GROUP, 1, "수학", ["person1"]], [MON, OTHER, 1, "수학", []],
           [TUE, GROUP, 2, "과학", ["person1", "person2"]]]


class LessonSheetTest(unittest.TestCase):
    def setUp(self):
        self.client = DeskClient()
        self.client.roster = {"revision": 5, "teachers": [
            {"id": "person1", "name": "교사갑", "kind": "person"},
            {"id": "person2", "name": "교사을", "kind": "person"},
            {"id": "empty", "name": "빈자리", "kind": "vacancy"}],
            "members": [{"id": "member-secret"}], "plans": [], "links": []}
        patcher = patch.object(service, "read_hours", return_value=rows("2026-12-21"))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.school = school_key("s", CONFIG)
        excel = rows(MON) + rows(TUE) + rows(WED, exam=True) + rows(NEXT)
        self.source = revision(CONFIG, self.school, 1, {MON, TUE, WED, NEXT}, excel, "a" * 64)
        service.store.append(self.client, CONFIG, self.source)
        self.original = dict(self.client.objects)

    def send(self, action="lesson_sheet", body=None, member="owner"):
        payload = {"kind": "desk", "year": CONFIG["year"], "action": action,
                   "body": {"month": MONTH} if body is None else body, "memberId": member}
        return service.execute(payload, AUTH, client=self.client)["data"]

    def save(self, member="owner", **changes):
        data = {"month": MONTH, "version": 0, "deskVersion": 1, "sharedVersion": 0,
                "rosterRevision": 5, "rows": LESSONS}
        return self.send("save_lesson_sheet", {**data, **changes}, member)

    def test_bridge_dates_cross_month_without_returning_plans_or_teacher_data(self):
        span = {"from": TUE, "until": "2027-01-05"}
        self.assertEqual(self.send("lesson_days", span)["days"], [])
        self.save()
        self.save(month=NEXT[:7], rows=[[NEXT, GROUP, 1, "수학", []]])
        before = dict(self.client.objects)
        self.assertEqual(self.send("lesson_days", span), {
            "contract": "desk.lesson-days.v1", "year": CONFIG["year"], "schoolId": "s", "memberId": "owner",
            **span, "days": [TUE, NEXT]})
        self.assertEqual(self.send("lesson_days", {**span, "until": NEXT})["days"], [TUE])
        self.assertEqual(self.send("lesson_days", {"from": MON, "until": TUE})["days"], [MON])
        self.assertEqual(self.client.objects, before)
        self.assertEqual(self.client.operations, [])

    def test_bridge_dates_fail_closed_on_invalid_span_changed_sheet_or_lost_access(self):
        span = {"from": MON, "until": TUE}
        for wrong in ({"from": MON, "until": MON}, {**span, "until": "2027-03-02"},
                      {**span, "schoolId": "other"}, {"from": "2026-02-28", "until": MON}):
            with self.assertRaises(service.NeisError):
                self.send("lesson_days", wrong)
        self.save()
        download = self.client.download

        def race(*args):
            raw = download(*args)
            with patch.object(self.client, "download", side_effect=download):
                self.save(version=1, rows=LESSONS[-1:])
            return raw

        with patch.object(self.client, "download", side_effect=race), self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.send("lesson_days", span)
        self.client.manager = False
        with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
            self.send("lesson_days", span)

    def test_private_roundtrip_without_account_or_plan_and_month_isolation(self):
        empty = {"contract": "desk.lessons.v1", "schoolId": "s", "memberId": "owner",
                 "year": CONFIG["year"], "month": MONTH, "version": 0, "savedAt": None, "rows": [],
                 "deskVersion": 1, "rosterRevision": 5, "sharedVersion": 0}
        self.assertEqual(self.send(), empty)
        saved = self.save()
        self.assertTrue(saved["savedAt"])
        self.assertEqual(saved, {**empty, "version": 1, "rows": LESSONS, "savedAt": saved["savedAt"]})
        self.assertEqual(self.save(), saved)
        self.client.admin, self.client.delegated = False, True
        self.assertEqual(self.send(member="second"), {**saved, "memberId": "second"})
        self.assertEqual(self.send(body={"month": NEXT[:7]}), {**empty, "month": NEXT[:7]})
        self.assertEqual(self.save(month=NEXT[:7], rows=[[NEXT, GROUP, 1, "수학", []]])["version"], 1)
        self.assertEqual(self.send(), saved)
        self.assertEqual(self.send("inspect", {"from": MON, "to": TUE})["published"], [])
        self.assertEqual(self.send("shared", {})["version"], 0)
        self.assertEqual(self.client.operations, [])
        self.assertEqual(len(self.client.objects), 3)
        for key, raw in self.client.objects.items():
            if key in self.original:
                self.assertEqual(raw, self.original[key])
            for protected in ("교사갑", "member-secret", "owner", "schoolId", "memberId"):
                self.assertNotIn(protected, raw.decode())

    def test_wrong_person_vacancy_duplicate_class_or_teacher_and_invalid_fields(self):
        a = LESSONS[0]
        for invalid in ([], [a, a], [a, [MON, OTHER, 1, "수학", ["person2", "person1"]]],
                        [[MON, GROUP, True, "수학", []]], [[NEXT, GROUP, 1, "수학", []]],
                        [[MON, GROUP, 1, "역사 / 학교", []]], [[MON, "5-6", 1, "수학", []]],
                        [[*a, "member-secret"]], *([[*a[:4], bad]] for bad in (
                            ["person1", "person1"], ["empty"], ["교사갑"], ["unknown"], ["member-secret"],
                            [123], [None], "person1", {}, None))):
            with self.subTest(rows=invalid), self.assertRaises(service.NeisError):
                self.save(rows=invalid)
        for fields in ({"month": "2026-02"}, {"month": "2026-13"}, {"month": "2027-01-01"},
                       {"version": True}, {"sharedVersion": -1}, {"actor": "second"}, {"memberId": "other"}):
            with self.subTest(fields=fields), self.assertRaises(service.NeisError):
                self.save(**fields)
        with self.assertRaises(service.NeisError):
            self.send(body={"month": MONTH, "version": 2})
        self.assertEqual(self.client.objects, self.original)

    def test_only_confirmed_excel_dates_matching_current_subject_and_eligible_teacher(self):
        for invalid in (["2026-12-21", GROUP, 1, "수학", []], [MON, GROUP, 1, "역사", []],
                        [MON, GROUP, 3, "수학", []], [WED, GROUP, 1, "수학", []]):
            with self.subTest(row=invalid), self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.save(rows=[invalid])
        person = self.client.roster["teachers"][0]
        person.update({"from": MON, "until": TUE})
        with self.assertRaises(service.NeisError):
            self.save()
        person.update({"from": TUE, "until": WED})
        with self.assertRaises(service.NeisError):
            self.save()
        person.update({"from": MON, "until": WED})
        token = self.send("inspect", {"from": MON, "to": MON})["token"]
        self.send("apply", {"token": token, "edits": [[MON, GROUP, 1, "국어"]], "decisions": []})
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save(deskVersion=2)
        edit = [[MON, GROUP, 1, "국어", ["person1"]]]
        self.assertEqual(self.save(deskVersion=2, rows=edit)["rows"], edit)

    def test_gate_school_identity_revocation_and_private_bucket(self):
        for gate in ("admin", "manager", "t1"):
            setattr(self.client, gate, False)
            for fn in (self.save, self.send):
                with self.subTest(gate=gate), self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
                    fn()
            setattr(self.client, gate, True)
        original = self.client.public_rpc

        def wrong_school(name, args, auth):
            result = original(name, args, auth)
            if name == "workhub_teacher_roster_get":
                result["schoolId"] = "other"
            return result

        with patch.object(self.client, "public_rpc", side_effect=wrong_school):
            for fn in (self.save, self.send):
                with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
                    fn()
        with patch.object(service, "_manager", side_effect=[True, False]):
            with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
                self.save()
        self.client.public = True
        with self.assertRaisesRegex(service.CheckError, "NOT_READY"):
            self.send()
        self.assertEqual(self.client.objects, self.original)

    def test_stale_versions_before_and_during_save_and_reopen(self):
        for key in ("deskVersion", "rosterRevision", "sharedVersion", "version"):
            with self.subTest(key=key), self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.save(**{key: 2})
        original = service._manager

        def change(*args):
            if change.seen:
                self.client.roster["revision"] += 1
            change.seen = True
            return original(*args)

        change.seen = False
        with patch.object(service, "_manager", side_effect=change):
            with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.save()
        self.assertEqual(self.client.objects, self.original)
        saved = self.save(rosterRevision=6)
        self.client.roster["revision"] += 1
        self.assertEqual(self.send(), saved)
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save(version=1, rosterRevision=6)
        self.assertEqual(self.save(version=1, rosterRevision=7, rows=LESSONS[:1])["version"], 2)

    def test_separate_school_cannot_open_or_replace_another_schools_sheet(self):
        saved = self.save()
        original = self.client.public_rpc

        def other_school(name, args, auth):
            return {**original(name, args, auth), "schoolId": "other"}

        with patch.object(self.client, "public_rpc", side_effect=other_school):
            empty = self.send()
            self.assertEqual((empty["schoolId"], empty["version"], empty["rows"]), ("other", 0, []))
            with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.save()
        self.assertEqual(self.send(), saved)

    def test_concurrent_retry_by_same_manager_returns_first_timestamp(self):
        original = self.client._request
        results = []

        def race(method, path, body=None):
            if path.endswith(".json"):
                with patch.object(self.client, "_request", side_effect=original):
                    results.append(self.save())
            return original(method, path, body)

        times = ["2026-12-14T01:00:00Z", "2026-12-14T01:00:01Z"]
        with patch.object(self.client, "_request", side_effect=race), patch.object(service.lesson_sheet, "stamp", side_effect=times):
            saved = self.save()
        self.assertEqual(results, [saved])
        self.assertEqual(saved["savedAt"], times[1])
        self.assertEqual(len(self.client.objects), 2)

    def test_other_manager_wins_without_overwrite(self):
        original = self.client._request

        def race(method, path, body=None):
            if path.endswith(".json"):
                with patch.object(self.client, "_request", side_effect=original):
                    self.save(member="other", rows=LESSONS[:1])
            return original(method, path, body)

        with patch.object(self.client, "_request", side_effect=race):
            with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.save()
        self.assertEqual(self.send()["rows"], LESSONS[:1])
        self.assertEqual(len(self.client.objects), 2)

    def test_failed_upload_and_lost_response(self):
        original = self.client._request

        def fail(method, path, body=None):
            if path.endswith(".json"):
                if fail.after:
                    original(method, path, body)
                    raise service.CheckError("RESULT_UNKNOWN")
                raise service.CheckError("NOT_READY")
            return original(method, path, body)

        with patch.object(self.client, "_request", side_effect=fail):
            fail.after = False
            with self.assertRaisesRegex(service.CheckError, "NOT_READY"):
                self.save()
            self.assertEqual(self.client.objects, self.original)
            fail.after = True
            saved = self.save()
        self.assertEqual(self.save(), saved)
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save(member="other")
        self.assertEqual(len(self.client.objects), 2)

    def test_foreign_or_corrupt_sheet_does_not_return_an_older_version(self):
        self.save()
        self.save(version=1)
        path = next(p for p in self.client.objects if p.endswith("/000000002.json"))
        saved = json.loads(self.client.objects[path])
        saved.pop("digest")
        for extra in ({"scope": hash_value(["other"])}, {"month": NEXT[:7]}, {"rows": LESSONS + LESSONS}):
            body = {**saved, **extra}
            self.client.objects[path] = json.dumps({**body, "digest": hash_value(body)}).encode()
            with self.assertRaisesRegex(service.CheckError, "INVALID_RESPONSE"):
                self.send()


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
