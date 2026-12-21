"""합성 학교만으로 날짜 선택, 비공개 승인, 운영 반영과 응답 유실을 재현한다."""
import unittest
from unittest.mock import patch

from test_neis_desk import DeskClient, MON, TUE, TERM, rows
from test_neis_internal_service import AUTH, CONFIG, Result, service
from _internal_timetable import revision, school_key

MONTH = MON[:7]
SELECT = {"month": MONTH, "version": 1, "dates": [MON, TUE]}


class Fake(DeskClient):
    installed = True
    staged = None
    receipt = None
    commits = 0
    lose = False

    def server_rpc(self, name, args):
        if name == "workhub_timetable_dated_ready":
            if not self.installed:
                raise service.CheckError("QUERY_FAILED", 502)
            return {"ready": True}
        assert name == "workhub_timetable_dated_stage" and self.installed
        self.staged = args
        return {"ready": True, "key": args["p_key"]}

    def public_rpc(self, name, args, authorization):
        if name == "workhub_timetable_operations_get":
            view = super().public_rpc(name, args, authorization)
            view["data"]["publications"] = []
            return view
        if name != "workhub_timetable_dated_commit":
            return super().public_rpc(name, args, authorization)
        assert authorization == AUTH
        if not args["p_recover_only"]:
            assert self.staged["p_key"] == args["p_key"]
            self.commits += 1
            self.receipt = {"key": args["p_key"], "days": 2, "lessons": 36, "recordedAt": "2026-12-11T11:00:00Z"}
            if self.lose:
                raise service.CheckError("RESULT_UNKNOWN", 503)
        return {"memberId": args["p_member_id"], "schoolId": "s", "contract": "timetable-dated.v1",
                **({"data": self.receipt} if self.receipt else {"error": {"code": "NOT_FOUND"}})}


class DatedTest(unittest.TestCase):
    def setUp(self):
        self.client = Fake()
        data = self.client.roster
        self.plan = data["plans"][0]["plan"]
        self.plan["id"] = "first"
        data["plans"][0]["version"] = 2
        teacher = {name: "t"+str(i) for i, name in enumerate(CONFIG["classes"])}
        data.update(teachers=[{"id": t, "kind": "person", "name": t} for t in teacher.values()],
                    members=[{"id": t+"m", **TERM} for t in teacher.values()],
                    links=[{"teacherId": t, "memberId": t+"m", **TERM} for t in teacher.values()])
        for i, course in enumerate(self.plan["courses"]):
            course.update(id="c"+str(i), teacherId=teacher[course["classId"][4:]])
        for p in (patch.object(service, "read_hours", return_value=[]),
                  patch.object(service.lesson_approval, "_today", return_value="2026-12-13")):
            p.start()
            self.addCleanup(p.stop)
        raw = rows(MON) + rows(TUE)
        school = school_key("s", CONFIG)
        service.store.append(self.client, CONFIG, revision(CONFIG, school, 1, {MON, TUE}, raw, "a"*64))
        self.rows = [[d, g, p, s, [teacher[g]]] for d, _, g, p, _, s, _ in raw]

    def send(self, action="dated_review", body=SELECT, member="owner"):
        return service.execute({"memberId": member, "kind": "desk", "year": CONFIG["year"],
                                "action": action, "body": body}, AUTH, client=self.client)["data"]

    def save(self, version=0):
        self.send("save_lesson_sheet", {"month": MONTH, "version": version, "deskVersion": 1, "sharedVersion": 0,
                                        "rosterRevision": 1, "rows": self.rows})

    def approve(self):
        self.save()
        preview = self.send()
        request = dict(SELECT, token=preview["token"])
        before = dict(self.client.objects)
        result = self.send("approve_dated", request)
        self.assertEqual(result, self.send("approve_dated", request))
        self.assertEqual(result["approval"], self.send("dated_latest", {"month": MONTH}, "second")["approval"])
        self.assertTrue(result["approved"])
        self.assertEqual(len(self.client.objects), len(before)+1)
        self.assertIsNone(self.client.staged)
        return dict(SELECT, token=result["token"], key=result["approval"]["key"], confirmVisible=True)

    def test_no_td1_can_only_approve_privately(self):
        self.client.installed = False
        body = self.approve()
        self.assertFalse(self.send()["ready"])
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.send("apply_dated", body)
        self.assertIsNone(self.client.staged)

    def test_apply_exact_days_and_recover_only(self):
        body = self.approve()
        receipt = {"month": MONTH, "number": 1, "key": body["key"]}
        self.assertIsNone(self.send("dated_result", receipt)["receipt"])
        for request in (dict(body, confirmVisible=False), dict(body, lessons=[])):
            with self.assertRaises(service.NeisError):
                self.send("apply_dated", request)
        for request in (dict(body, dates=[TUE]), dict(body, key="b"*64), dict(body, token="f"*64)):
            with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
                self.send("apply_dated", request)
        self.assertIsNone(self.client.staged)
        self.client.lose = True
        with self.assertRaisesRegex(service.CheckError, "RESULT_UNKNOWN"):
            self.send("apply_dated", body)
        payload = self.client.staged["p_payload"]
        self.assertNotEqual(self.client.staged["p_key"], body["key"])
        self.assertEqual(payload["rosterRevision"], 1)
        self.assertEqual([d["date"] for d in payload["days"]], SELECT["dates"])
        self.assertEqual(payload["days"][0]["lessons"][0], ["row-"+CONFIG["classes"][0], 1, "c0", "t0"])
        self.assertEqual(self.send("dated_result", receipt, "second")["receipt"]["lessons"], 36)
        self.assertEqual(self.client.commits, 1)

    def test_receipt_success(self):
        self.assertEqual(self.send("apply_dated", self.approve())["receipt"]["days"], 2)

    def test_only_complete_future_days(self):
        self.rows.pop()
        self.save()
        for dates in ([], [TUE, MON], [TUE, TUE], ["2026-11-19"]):
            with self.assertRaises(service.NeisError):
                self.send(body=dict(SELECT, dates=dates))
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.send()
        with patch.object(service.lesson_approval, "_today", return_value=MON):
            self.assertFalse(self.send(body=dict(SELECT, dates=[MON]))["checks"][0]["canApprove"])

    def test_change_after_approval(self):
        body = self.approve()
        self.client.lesson()
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.send("apply_dated", body)
        self.client.operations.clear()
        self.client.roster["links"][0]["until"] = TUE
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.send("apply_dated", body)
        self.assertIn("소속 확인 2", self.send()["checks"][1]["reasons"])
        self.client.roster["links"][0]["until"] = TERM["until"]
        self.save(1)
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.send("apply_dated", body)
        self.assertIsNone(self.client.staged)

    def test_temporary_and_multiple_staff_and_unassigned(self):
        self.rows[0][4] = []
        self.save()
        self.assertFalse(self.send()["checks"][0]["canApprove"])
        self.rows[0][4] = ["t0", "temp"]
        self.client.roster["teachers"].append({"kind":"person", "id":"temp"})
        self.save(1)
        selected = dict(SELECT, version=2)
        check = self.send(body=selected)
        self.assertTrue(check["checks"][0]["canApprove"])
        self.assertIn("공동 담당 1", check["checks"][0]["reasons"])
        self.assertFalse(check["ready"])

    def test_revocation_or_replacement_before_commit(self):
        body = self.approve()
        self.client.t2 = False
        with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
            self.send("apply_dated", body)
        self.client.t2 = True
        self.client.courses["rows"] = [{"date": MON}]
        self.assertFalse(self.send()["checks"][0]["canApprove"])
        self.client.courses["rows"] = []
        actual = self.client.server_rpc

        def revoke(name, args):
            result = actual(name, args)
            if name.endswith("_stage"):
                self.client.t1 = False
            return result
        with patch.object(self.client, "server_rpc", side_effect=revoke):
            with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
                self.send("apply_dated", body)
        self.assertEqual(self.client.commits, 0)

    def test_same_school_receipt_and_monthly_supersession(self):
        previous = self.approve()
        request = dict(SELECT, dates=[TUE])
        check = self.send(body=request, member="second")
        approved = self.send("approve_dated", dict(request, token=check["token"]), "second")
        self.assertEqual(approved["approval"]["number"], 2)
        with self.assertRaisesRegex(service.CheckError, "CONFLICT"):
            self.send("apply_dated", previous)
        self.assertIsNone(self.client.staged)
        original = {"month": MONTH, "number": 1, "key": previous["key"]}
        self.assertIsNone(self.send("dated_result", original)["receipt"])
        with self.assertRaises(service.NeisError):
            self.send("dated_result", dict(original, key=approved["approval"]["key"]))

    def test_pending_swap_publication_and_wrong_school(self):
        self.save()
        base = self.client.public_rpc
        self.client.lesson()
        item = self.client.operations.pop()[1]
        updates = {"requests": [{"state": "awaiting_consent", "changes": [{"after": item}]}]}

        def change(name, args, auth):
            result = base(name, args, auth)
            if name == "workhub_timetable_operations_get":
                result["data"].update(updates)
            return result

        with patch.object(self.client, "public_rpc", side_effect=change):
            self.assertIn("교환 대기", self.send()["checks"][0]["reasons"])
            updates.update(requests=[], publications=[TERM])
            self.assertTrue(all(not c["canApprove"] for c in self.send()["checks"]))
            updates.update(canPublish=False)
            with self.assertRaisesRegex(service.CheckError, "FORBIDDEN"):
                self.send()


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
