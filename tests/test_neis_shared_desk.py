"""합성 관리자 두 명이 같은 학년도의 목표·보강안·담당 자료를 공유한다."""
import base64
import json
import unittest
from unittest.mock import patch

from test_neis_desk import DeskClient, MON, TUE, WED, rows, GROUP
from test_neis_internal_service import AUTH, CONFIG, READ, Result, service
from test_neis_internal_xlsx import workbook, pack, SHEET, SST, COLUMNS

TARGET = [[GROUP, "수학", 0, 4]]
PLAN = [{"date": MON, "period": 1, "className": GROUP, "from": "수학", "to": "과학"}]


class SharedClient(DeskClient):
    def __init__(self):
        super().__init__()
        self.people = [{"id": "first", "name": "교사갑", "kind": "person"},
                       {"id": "second", "name": "교사을", "kind": "person"}]
        self.links = []
        self.school = "s"

    def public_rpc(self, name, args, authorization):
        if name == "workhub_teacher_roster_get":
            assert authorization == AUTH
            return {"contract": "teacher-roster.v1", "schoolId": self.school, "memberId": args["p_member_id"],
                    "data": {"teachers": self.people, "links": self.links}}
        return super().public_rpc(name, args, authorization)


class SharedTest(unittest.TestCase):
    def setUp(self):
        self.client = SharedClient()
        self.base = rows(MON) + rows(TUE) + rows(WED, exam=True)
        self.patch = patch.object(service, "read_hours", return_value=self.base)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def send(self, action="shared", body=None, member="owner"):
        payload = {"kind": "desk", "year": CONFIG["year"], "action": action,
                   "body": {} if body is None else body, "memberId": member}
        return service.execute(payload, AUTH, client=self.client)["data"]

    def register(self):
        return service.execute(READ, AUTH, client=self.client)["data"]

    def save(self, section="targets", value=TARGET, version=0, desk=0, member="owner"):
        return self.send("share", {"section": section, "value": value, "version": version,
                                   "deskVersion": desk}, member)

    def apply(self, when):
        token = self.send("inspect", {"from": MON, "to": MON})["token"]
        return self.send("apply", {"token": token, "edits": [[when, GROUP, 1, "국어"]], "decisions": []})

    def confirm(self, files):
        request = {"kind": "internal_preview", "memberId": "owner", "year": CONFIG["year"], "files": files}
        review = service.execute(request, AUTH, client=self.client)["data"]
        request.update(kind="internal_confirm", token=review["token"])
        return service.execute(request, AUTH, client=self.client)["data"]

    def test_exclusive_edits_and_history_never_change_class_or_publication(self):
        start = self.register()
        self.assertEqual(start["desk"]["sharedVersion"], 0)
        self.assertEqual(self.send()["history"], [])
        saved = self.save()
        self.assertEqual(saved["targets"], TARGET)
        self.assertEqual(self.save(), saved)
        original = dict(self.client.objects)
        self.client.admin, self.client.delegated = False, True
        self.assertFalse(self.send(member="second")["history"][0]["mine"])
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save(member="second")
        proposal = self.save("plan", PLAN, 1, member="second")
        self.assertTrue(proposal["planCurrent"])
        self.assertEqual(proposal["plan"], PLAN)
        self.assertEqual(proposal["targets"], TARGET)
        self.assertEqual([item["mine"] for item in self.send()["history"]], [False, True])
        self.assertFalse(self.save("targets", [], 2)["planCurrent"])
        self.assertEqual(self.send()["plan"], PLAN)
        self.assertEqual(self.register(), {**start, "desk": {**start["desk"], "sharedVersion": 3}})
        self.assertEqual(self.send("inspect", {"from": MON, "to": MON})["published"], [])
        self.assertTrue(all(self.client.objects[key] == raw for key, raw in original.items()))
        for version in range(3, 23):
            record = self.save("targets", [[GROUP, "국어", version, 2]], version)
        self.assertEqual([e["version"] for e in record["history"]], list(range(23, 3, -1)))
        self.assertEqual(len(self.client.objects), 23)

    def test_rejected_unsafe_and_inconsistent_items(self):
        for value in ([[GROUP, "수학", 5, -1]], [[GROUP, "수학", 0, 41]], [[GROUP, "수학", 2, False]],
                      [[GROUP, "역사", 2, 3]], [["8-7", "수학", 4, 4]], TARGET + TARGET):
            with self.subTest(value=value), self.assertRaises(service.NeisError):
                self.save(value=value)
        for value in (PLAN + PLAN, [dict(PLAN[0], teacher="교사갑")], [dict(PLAN[0], date=WED)],
                      [dict(PLAN[0], period=2)], [dict(PLAN[0], to="수학")]):
            with self.subTest(value=value), self.assertRaises((service.NeisError, service.CheckError)):
                self.save("plan", value)
        with self.assertRaises(service.NeisError):
            self.send("shared", {"schoolId": "s"})
        with self.assertRaises(service.NeisError):
            self.save("staff", [{"staff": "무단 입력"}])
        self.assertFalse(self.client.objects)

    def test_stale_desk_and_corrupt_revision(self):
        self.save("plan", PLAN)
        self.apply(MON)
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save(version=1)
        self.assertFalse(self.send()["planCurrent"])
        self.assertEqual(self.send()["deskVersion"], 1)
        self.assertEqual(self.save("plan", [], 1, 1)["plan"], [])
        latest = next(key for key in self.client.objects if key.endswith("/000000002.json"))
        raw = json.loads(self.client.objects[latest])
        raw["targets"] = TARGET
        self.client.objects[latest] = json.dumps(raw).encode()
        with self.assertRaisesRegex(service.CheckError, "INVALID_RESPONSE"):
            self.send()
        self.assertEqual(self.register()["desk"]["sharedVersion"], 2)

    def test_forbidden_and_late_revocation(self):
        for gate in ("admin", "manager", "t1"):
            setattr(self.client, gate, False)
            for fn in (self.send, self.save):
                with self.subTest(gate=gate), self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
                    fn()
            setattr(self.client, gate, True)
        with patch.object(service, "_manager", side_effect=[True, False]):
            with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
                self.save()
        self.client.public = True
        with self.assertRaisesRegex(service.CheckError, "NOT_READY"):
            self.send()
        self.assertFalse(self.client.objects)

    def test_response_lost_still_only_one_revision(self):
        original = self.client._request

        def lost(*args):
            result = original(*args)
            if args[1].endswith("/000000001.json"):
                raise service.CheckError("RESULT_UNKNOWN")
            return result

        with patch.object(self.client, "_request", side_effect=lost):
            saved = self.save()
        self.assertEqual(saved, self.save())
        self.assertEqual(len(self.client.objects), 1)

    def test_other_manager_wins_the_same_version(self):
        original = self.client._request

        def race(method, path, body=None):
            if method == "POST" and path.endswith("/000000001.json"):
                with patch.object(self.client, "_request", side_effect=original):
                    self.save("plan", PLAN, member="other")
            return original(method, path, body)

        with patch.object(self.client, "_request", side_effect=race):
            with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.save()
        shared = self.send()
        self.assertEqual(shared["targets"], [])
        self.assertEqual(shared["plan"], PLAN)
        self.assertEqual(len(self.client.objects), 1)

    def test_staff_term_upload_preserves_previous_term_and_rejects_unconfirmed_files(self):
        first = [base64.b64encode(pack(workbook())).decode()]
        parts = workbook()
        parts[SHEET] = parts[SHEET].replace("1 학기", "2 학기").replace("03.09.", "12.14.").replace("03.10.", "12.15.")
        second = [base64.b64encode(pack(parts)).decode()]
        self.confirm(first)
        self.save("staff", first, desk=1)
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save("staff", second, version=1, desk=1)
        self.confirm(second)
        shared = self.save("staff", second, version=1, desk=2)
        self.assertTrue(shared["staffCurrent"])
        self.assertEqual([span["semester"] for span in shared["staff"]["ranges"]], [1, 2])
        self.assertEqual(len(shared["staff"]["rows"]), 2 * len(CONFIG["classes"]))
        self.assertEqual(self.send(member="other")["staff"], shared["staff"])

    def two_day_staff(self):
        parts = workbook()
        for n, column in enumerate(COLUMNS, 1):
            ref = f'<c r="{column}20" t="s"><v>'
            parts[SHEET] = parts[SHEET].replace(ref + "0", ref + str(n))
        files = [base64.b64encode(pack(parts)).decode()]
        self.confirm(files)
        initial = self.save("staff", files, desk=1)
        # 같은 형식으로 첫째 날의 담당 교사만 바꿔 다시 출력한다.
        parts[SHEET] = parts[SHEET].split('<row r="20">', 1)[0] + '</sheetData></worksheet>'
        parts[SST] = parts[SST].replace("수학(교사갑)", "수학(교사을)")
        return initial["staff"], [base64.b64encode(pack(parts)).decode()]

    def test_partial_staff_update_preserves_other_dates_of_same_term(self):
        staff, subset = self.two_day_staff()
        first = len(CONFIG["classes"])
        self.assertEqual(len(staff["rows"]), 2 * first)
        updated = self.save("staff", subset, version=1, desk=1)["staff"]
        self.assertEqual(updated["ranges"], staff["ranges"])
        self.assertEqual(updated["rows"][7][4], ["교사을"])
        self.assertEqual(updated["rows"][first:], staff["rows"][first:])
        self.assertEqual(self.send(member="other")["staff"], updated)

    def test_partial_staff_update_must_not_reattach_old_assignments_after_class_change(self):
        _, subset = self.two_day_staff()
        self.apply("2026-03-10")
        original = dict(self.client.objects)
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save("staff", subset, version=1, desk=2)
        self.assertEqual(self.client.objects, original)

    def test_roster_recheck_before_saving_shared_staff(self):
        files = [base64.b64encode(pack(workbook())).decode()]
        self.confirm(files)
        original = dict(self.client.objects)
        check = service._manager

        def changed(*args):
            if changed.read:
                self.client.people[0]["id"] = "replaced"
            changed.read = True
            return check(*args)

        changed.read = False
        with patch.object(service, "_manager", side_effect=changed):
            with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.save("staff", files, desk=1)
        self.assertEqual(self.client.objects, original)

    def test_slow_read_does_not_return_a_superseded_shared_revision(self):
        self.save()
        download = self.client.download

        def delayed(*args):
            raw = download(*args)
            with patch.object(self.client, "download", side_effect=download):
                self.save("plan", PLAN, version=1, member="other")
            return raw

        with patch.object(self.client, "download", side_effect=delayed):
            with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.send()
        self.assertEqual(self.send()["plan"], PLAN)

    def test_unlinked_staff_survive_account_link_but_not_roster_replacement(self):
        files = [base64.b64encode(pack(workbook())).decode()]
        self.confirm(files)
        saved = self.save("staff", files, desk=1)
        self.assertEqual(saved["staff"]["rows"][2][4], ["교사갑", "교사을"])
        original = dict(self.client.objects)
        self.client.admin, self.client.delegated = False, True
        self.client.links.append({"teacherId": "first", "memberId": "joined",
                                  "from": "2026-03-01", "until": "2027-03-01"})
        self.assertEqual(self.send(member="other")["staff"], saved["staff"])
        # 같은 이름이더라도 명부 식별자가 바뀌면 이전 담당을 그대로 넘기지 않는다.
        self.client.people[0]["id"] = "replacement"
        stale = self.send(member="other")
        self.assertFalse(stale["staffCurrent"])
        self.assertIsNone(stale["staff"])
        self.assertEqual(self.client.objects, original)

    def test_vacancy_is_neither_a_teacher_nor_a_partial_joint_assignment(self):
        files = [base64.b64encode(pack(workbook())).decode()]
        self.confirm(files)
        self.client.people[1]["kind"] = "vacancy"
        shared = self.save("staff", files, desk=1)
        self.assertEqual([r[4] for r in shared["staff"]["rows"][:3]], [["교사갑"], [], []])
        original = dict(self.client.objects)
        request = {"kind": "internal_preview", "memberId": "owner", "year": CONFIG["year"],
                   "files": files, "includeTeachers": True}
        preview = service.execute(request, AUTH, client=self.client)["data"]
        self.assertTrue(preview["locked"])
        self.assertEqual(preview["assignments"][2][4], ["교사갑", "교사을"])
        self.assertEqual(self.send()["staff"], shared["staff"])
        self.assertEqual(self.client.objects, original)

    def test_confirmed_staff_are_reference_only_and_never_persist_names(self):
        files = [base64.b64encode(pack(workbook())).decode()]
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.save("staff", files)
        self.confirm(files)
        self.client.school = "other"
        with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
            self.save("staff", files, desk=1)
        self.client.school = "s"
        self.client.people.append({"id": "duplicate", "name": "교사 을", "kind": "person"})
        self.client.people[0]["name"] = "교사 갑"
        saved = self.save("staff", files, desk=1)
        self.assertTrue(saved["staffCurrent"])
        self.assertEqual(saved["staff"]["rows"][0][4], ["교사 갑"])
        self.assertEqual(saved["staff"]["rows"][1][4], [])
        self.assertEqual(saved["staff"]["rows"][2][4], [])
        self.assertEqual(self.send(member="second")["staff"], saved["staff"])
        self.assertNotIn("staff", self.register())
        for raw in self.client.objects.values():
            for value in ("교사", files[0], '"first"'):
                self.assertNotIn(value, raw.decode())
        self.client.people[0]["name"] = "다른교사"
        self.assertFalse(self.send()["staffCurrent"])
        self.assertIsNone(self.send()["staff"])
        self.client.people[0]["name"] = "교사갑"
        self.apply(MON)
        self.assertEqual(self.send()["staff"]["version"], 2)
        self.apply("2026-03-09")
        self.assertIsNone(self.send()["staff"])
        self.assertFalse(self.send()["staffCurrent"])
        reset = self.save("staff", [], 1, 3)
        self.assertTrue(reset["staffCurrent"])
        self.assertIsNone(reset["staff"])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
