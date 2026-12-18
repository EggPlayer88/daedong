"""두 번의 요청 사이에서 권한·비교 내용·저장 판이 바뀌는 경우를 검증한다."""
import base64
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/main/api/neis"))
import _service as service
from _class_hours import profile
from _internal_store import BUCKET
from test_neis_internal_xlsx import workbook, pack

AUTH = "Bearer " + "b" * 32
CONFIG = profile()
READ = {"memberId": "m", "kind": "class_hours", **{k: CONFIG[k] for k in ("year", "from", "to")}}


class ClientFake:
    def __init__(self):
        self.objects = {}
        self.admin = True
        self.manager = True
        self.delegated = False
        self.public = False

    def public_rpc(self, name, args, authorization):
        assert authorization == AUTH
        scope = {"schoolId": "s", "memberId": args["p_member_id"]}
        if name == "workhub_neis_status":
            return {**scope, "contract": "neis.v1", "configured": True, "canManage": self.manager,
                    "timetableDelegated": self.delegated,
                    "source": {k: CONFIG[k] for k in ("officeCode", "schoolCode")},
                    **{k: args["p_" + k] for k in ("kind", "year", "from", "to")}}
        if name == "workhub_timetable_readiness":
            return {**scope, "contract": "timetable.v1", "data": {"available": self.manager}}
        assert name == "workhub_school_admin_readiness"
        return {**scope, "kind": "workhub-school-admin", "schemaVersion": 1,
                "data": {"available": self.admin}}

    def _request(self, method, path, body=None):
        if method == "GET":
            assert path == "/storage/v1/bucket/" + BUCKET
            return json.dumps({"id": BUCKET, "public": self.public}).encode()
        assert method == "POST"
        if path == "/storage/v1/object/list/" + BUCKET:
            assert body["sortBy"] == {"column": "name", "order": "desc"}
            names = sorted(k.split("/")[-1] for k in self.objects if k.startswith(body["prefix"]))
            return json.dumps([{"name": name} for name in names[-1:]]).encode()
        assert path.startswith("/storage/v1/object/" + BUCKET + "/neis-internal-v1/")
        name = path.removeprefix("/storage/v1/object/" + BUCKET + "/")
        if name in self.objects:
            raise service.CheckError("CONFLICT", 409)
        self.objects[name] = json.dumps(body, ensure_ascii=False).encode()
        return b"{}"

    def download(self, bucket, path, maximum):
        assert bucket == BUCKET and len(self.objects[path]) <= maximum
        return self.objects[path]


class StaffPreview(unittest.TestCase):
    def test_admin_reference_never_enters_storage_or_receipt(self):
        client = ClientFake()
        payload = {"kind": "internal_preview", "memberId": "m", "year": CONFIG["year"],
                   "files": [base64.b64encode(pack(workbook())).decode()], "includeTeachers": True}

        def send(params):
            return service.execute(params, AUTH, client=client)["data"]

        first = send(payload)
        self.assertEqual(client.objects, {})
        self.assertEqual(first["assignments"][1][3:], ["진로탐색", ["교사을"]])
        self.assertEqual(first["assignments"][2][4], ["교사갑", "교사을"])
        confirm = dict(payload, kind="internal_confirm", token=first["token"])
        with self.assertRaises(service.NeisError):
            send(confirm)
        confirm.pop("includeTeachers")
        response = send(confirm)
        self.assertNotIn("assignments", response)
        self.assertNotIn("교사갑", next(iter(client.objects.values())).decode())
        self.assertNotIn("assignments", send(READ))
        repeated = send(payload)
        self.assertTrue(repeated["locked"])
        self.assertEqual(first["assignments"], repeated["assignments"])
        self.assertEqual(len(client.objects), 1)
        with patch.object(service, "_manager", side_effect=[True, False]):
            with self.assertRaises(service.CheckError):
                send(payload)
        client.admin = False
        with self.assertRaises(service.CheckError):
            send(payload)
        self.assertEqual(len(client.objects), 1)


class InternalService(unittest.TestCase):
    def setUp(self):
        self.client = ClientFake()
        self.start = {"memberId": "m", "year": CONFIG["year"], "kind": "internal_preview",
                      "files": [base64.b64encode(pack(workbook())).decode()]}
        from _internal_timetable import import_profile
        self.books = service.read_files(self.start["files"], import_profile(CONFIG))
        self.parser = patch.object(service, "read_files", return_value=self.books)
        self.parser.start()
        self.addCleanup(self.parser.stop)

    def send(self, payload):
        return service.execute(payload, AUTH, client=self.client)["data"]

    def confirm(self):
        check = self.send(self.start)
        return dict(self.start, kind="internal_confirm", token=check["token"])

    def test_roundtrip(self):
        before = self.send(READ)
        request = self.confirm()
        self.assertEqual(self.client.objects, {})
        self.assertEqual(self.send(request)["version"], 1)
        after = self.send(READ)
        self.assertNotEqual(before["rows"], after["rows"])
        self.assertEqual(after["internal"]["version"], 1)
        self.assertTrue(self.send(self.start)["locked"])
        self.assertNotIn("교사갑", next(iter(self.client.objects.values())).decode())
        with self.assertRaises(service.CheckError):
            self.send(request)
        self.assertEqual(len(self.client.objects), 1)

    def test_compared_content_and_member(self):
        request = self.confirm()
        with self.assertRaises(service.CheckError):
            self.send(dict(request, memberId="someone"))
        self.books[0]["rows"][0] = [*self.books[0]["rows"][0][:3], "수학"]
        with self.assertRaises(service.CheckError):
            self.send(request)
        self.assertEqual(self.client.objects, {})

    def test_permissions(self):
        request = self.confirm()
        self.client.admin = False
        self.assertFalse(self.send(READ)["internal"]["canConfirm"])
        for payload in (request, self.start):
            with self.assertRaises(service.CheckError):
                self.send(payload)
        self.client.manager = False
        with self.assertRaises(service.CheckError):
            self.send(READ)
        self.assertEqual(self.client.objects, {})

    def test_teacher_delegation(self):
        self.client.admin = False
        with self.assertRaises(service.NeisError):
            self.send(dict(self.start, timetableDelegated=True))
        self.client.delegated = True
        self.assertTrue(self.send(READ)["internal"]["canConfirm"])
        request = self.confirm()
        self.client.delegated = False
        with self.assertRaises(service.CheckError):
            self.send(request)
        self.assertEqual(self.client.objects, {})
        self.client.delegated = True
        self.assertEqual(self.send(request)["version"], 1)

    def test_no_fallback(self):
        self.send(self.confirm())
        key = next(iter(self.client.objects))
        self.client.objects[key] = b"{}"
        with self.assertRaises(service.CheckError):
            self.send(READ)
        self.client.public = True
        with self.assertRaises(service.CheckError):
            self.send(self.start)


class Result(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        print("  ✓ " + test.id().rsplit(".", 1)[-1])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
