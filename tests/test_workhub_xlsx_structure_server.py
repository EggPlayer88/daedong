"""XLSX 원본 검사·권한 인계·원키 재확인. 운영 DB·외부 API는 사용하지 않는다."""
import copy
import hashlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import threading
import unittest
import zipfile
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.server import HTTPServer
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
API = ROOT / 'apps/main/api/collections'
sys.path[:0] = [str(ROOT), str(API)]
import _hwpx_basic as basic
import _xlsx_structure as xlsx
from _xlsx_parser import inspect_xlsx
from _inspection.inspection import CT, REL, MAIN_TYPES, OFFICE_RELS, inspect_document
_endpoint_spec = importlib.util.spec_from_file_location('check_xlsx', API / 'check-xlsx.py')
endpoint = importlib.util.module_from_spec(_endpoint_spec)
_endpoint_spec.loader.exec_module(endpoint)

USER = '11111111-1111-4111-8111-111111111111'
MEMBER, FILE, SCHOOL = 'member-one', 'file-one', 'school-one'
OBJECT = '44444444-4444-4444-8444-444444444444'
TOKEN = 'Bearer ' + 'a' * 30
PAYLOAD = {'memberId': MEMBER, 'fileId': FILE, 'requestKey': 'original-xlsx-key'}
NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'


def parts(formula='SUM(A1:A2)'):
    return {
        '[Content_Types].xml': f'<Types xmlns="{CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{MAIN_TYPES["xlsx"]}"/></Types>',
        '_rels/.rels': f'<Relationships xmlns="{REL}"><Relationship Id="rId1" Type="{OFFICE_RELS[0]}officeDocument" Target="xl/workbook.xml"/></Relationships>',
        'xl/workbook.xml': f'<workbook xmlns="{NS}" xmlns:r="{OFFICE_RELS[0][:-1]}"><sheets><sheet name="시험" sheetId="1" r:id="rId1"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels': f'<Relationships xmlns="{REL}"><Relationship Id="rId1" Type="{OFFICE_RELS[0]}worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/worksheets/sheet1.xml': f'<worksheet xmlns="{NS}"><sheetData><row r="1"><c r="A1"><v>3</v></c><c r="B1"><f>{formula}</f><v>6</v></c></row></sheetData></worksheet>',
    }


def package(entries=None):
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, body in (parts() if entries is None else entries).items():
            archive.writestr(name, body)
    return output.getvalue()


RAW = package()
DIGEST = hashlib.sha256(RAW).hexdigest()
REF = {'id': FILE, 'name': '시험 수합.xlsx', 'extension': 'xlsx', 'bytes': len(RAW), 'sha256': DIGEST}


@contextmanager
def isolated_without_site(test):
    # 배포 환경처럼 자식이 site-packages를 자동으로 찾지 못하게 한다.
    real_run = subprocess.run
    root = Path(importlib.util.find_spec('lxml').origin).resolve().parent.parent
    parent = {'PYTHONPATH': 'unrelated-parent-path', 'SUPABASE_SERVICE_ROLE_KEY': 'private', 'ANTHROPIC_API_KEY': 'private'}

    def run_child(command, **kwargs):
        env = kwargs['env']
        test.assertEqual(env.get('PYTHONPATH'), str(root))
        test.assertNotIn('SUPABASE_SERVICE_ROLE_KEY', env)
        test.assertNotIn('ANTHROPIC_API_KEY', env)
        return real_run([command[0], '-S', *command[1:]], **kwargs)

    with patch.dict(os.environ, parent), patch.object(subprocess, 'run', side_effect=run_child) as run:
        yield
        run.assert_called_once()


def envelope(data):
    return {'contractVersion': 1, 'schoolId': SCHOOL, 'memberId': MEMBER, 'data': data}


def claim(**overrides):
    value = {'fileId': FILE, 'state': 'checking', 'profile': xlsx.PROFILE, 'leaseToken': 'a' * 64,
             'leaseExpiresAt': (datetime.now(timezone.utc) + timedelta(minutes=2)).isoformat(),
             'bucket': basic.BUCKET, 'path': f'{SCHOOL}/{FILE}/' + 'a' * 32, 'storageObjectId': OBJECT,
             'extension': 'xlsx', 'name': REF['name'], 'claimedBytes': len(RAW), 'claimedSha256': DIGEST,
             'maxFileBytes': xlsx.LIMITS['maxFileBytes']}
    return {**value, **overrides}


class Client:
    def __init__(self, data=None, raw=RAW):
        self.data = claim() if data is None else data
        self.raw, self.calls, self.downloads = raw, [], []
        self.claim_error = self.finish_error = None
        self.final = None
    def user(self, authorization):
        assert authorization == TOKEN
        return USER
    def rpc(self, name, args):
        self.calls.append((name, copy.deepcopy(args)))
        if name == xlsx.CLAIM:
            if self.claim_error:
                raise self.claim_error
            return envelope(copy.deepcopy(self.data))
        assert name == xlsx.FINISH
        if self.finish_error:
            raise self.finish_error
        if self.final:
            return self.final
        result = args['p_result']
        return envelope({'fileId': FILE, 'state': result['outcome'], 'file': {**REF, 'bytes': result['sizeBytes'], 'sha256': result['sha256']} if result['outcome'] == 'ready' else None})
    def download(self, bucket, path, maximum):
        self.downloads.append((bucket, path, maximum))
        return self.raw


class StructureTests(unittest.TestCase):
    def test_01_normal_formula_is_never_executed(self):
        self.assertEqual(inspect_xlsx(RAW), {'status': 'passed', 'code': 'xlsx_structure_passed', 'mime': xlsx.MIME})
        self.assertEqual(hashlib.sha256(RAW).hexdigest(), DIGEST)
    def test_02_worker_shared_core_is_reused(self):
        from workers.collection_files.inspection import inspect_document as worker_check
        self.assertEqual(worker_check(RAW, 'xlsx', xlsx.LIMITS['inspection']), inspect_document(RAW, 'xlsx', xlsx.LIMITS['inspection']))
        self.assertEqual((ROOT / 'workers/collection_files/inspection.py').read_text(encoding='utf-8-sig').count('sys.modules[__name__] = _implementation'), 1)
    def test_03_macro_content_type(self):
        entries = parts(); entries['[Content_Types].xml'] = entries['[Content_Types].xml'].replace(MAIN_TYPES['xlsx'], 'application/vnd.ms-excel.sheet.macroEnabled.main+xml')
        self.assertEqual(inspect_xlsx(package(entries))['status'], 'rejected')
    def test_04_vba_project(self):
        self.assertEqual(inspect_xlsx(package({**parts(), 'xl/vbaProject.bin': b'no execution'}))['status'], 'rejected')
    def test_05_external_workbook_relationship(self):
        entries = parts(); entries['xl/_rels/workbook.xml.rels'] = f'<Relationships xmlns="{REL}"><Relationship Id="rId1" Type="{OFFICE_RELS[0]}externalLink" Target="https://example.invalid/book.xlsx" TargetMode="External"/></Relationships>'
        self.assertEqual(inspect_xlsx(package(entries))['status'], 'rejected')
    def test_06_dde_and_network_formulas(self):
        for formula in ('cmd|task!A1', '[other.xlsx]Sheet1!A1', 'WEBSERVICE("https://example.invalid")', '_xlfn.IMAGE("https://example.invalid/image.png")', 'RTD("service",,1)', 'CALL("library","run")', 'HYPERLINK("https://example.invalid")'):
            with self.subTest(formula=formula):
                self.assertEqual(inspect_xlsx(package(parts(formula)))['code'], 'active_content_forbidden')
    def test_07_external_defined_name(self):
        entries = parts(); entries['xl/workbook.xml'] = entries['xl/workbook.xml'].replace('</workbook>', '<definedNames><definedName name="Remote">[other.xlsx]Sheet1!A1</definedName></definedNames></workbook>')
        self.assertEqual(inspect_xlsx(package(entries))['code'], 'active_content_forbidden')
    def test_08_encrypted_zip(self):
        raw = bytearray(RAW); pos = raw.index(b'PK\x01\x02'); struct.pack_into('<H', raw, pos + 8, struct.unpack_from('<H', raw, pos + 8)[0] | 1)
        self.assertNotEqual(inspect_xlsx(bytes(raw))['status'], 'passed')
    def test_09_zip_bomb(self):
        self.assertEqual(inspect_xlsx(package({**parts(), 'large.xml': '<a>' + 'x' * 200000 + '</a>'}))['code'], 'archive_ratio_limit')
    def test_10_xml_entities(self):
        entries = parts(); entries['xl/worksheets/sheet1.xml'] = '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///secret">]><a>&x;</a>'
        self.assertEqual(inspect_xlsx(package(entries))['status'], 'rejected')
    def test_11_path_traversal(self):
        self.assertEqual(inspect_xlsx(package({**parts(), '../secret.xml': '<a/>'}))['status'], 'rejected')
    def test_12_legacy_xls_not_claimed_supported(self):
        self.assertEqual(inspect_xlsx(b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1' + b'xls' * 100)['status'], 'rejected')
    def test_13_actual_isolated_parser(self):
        self.assertEqual(xlsx.inspect_isolated(RAW)['status'], 'passed')
    def test_14_process_has_no_server_keys(self):
        returned = subprocess.CompletedProcess([], 0, json.dumps({'status': 'passed', 'code': 'xlsx_structure_passed', 'mime': xlsx.MIME}).encode())
        with patch.dict(os.environ, {'SUPABASE_SERVICE_ROLE_KEY': 'must-not-enter-parser', 'ANTHROPIC_API_KEY': 'must-not-enter-parser'}), patch.object(xlsx.subprocess, 'run', return_value=returned) as run:
            xlsx.inspect_isolated(RAW)
            env = run.call_args.kwargs['env']
            self.assertNotIn('SUPABASE_SERVICE_ROLE_KEY', env); self.assertNotIn('ANTHROPIC_API_KEY', env)
            self.assertEqual(run.call_args.kwargs['timeout'], 20)
    def test_15_process_failure_is_not_success(self):
        with patch.object(xlsx.subprocess, 'run', side_effect=subprocess.TimeoutExpired('parser', 20)):
            with self.assertRaises(basic.CheckError) as caught:
                xlsx.inspect_isolated(RAW)
            self.assertEqual(caught.exception.code, 'RESULT_UNKNOWN')
    def test_16_disguised_xlm_macro_and_auto_open_name(self):
        entries = parts(); entries['[Content_Types].xml'] = entries['[Content_Types].xml'].replace('</Types>', '<Override PartName="/xl/custom.xml" ContentType="application/vnd.ms-excel.macrosheet+xml"/></Types>'); entries['xl/custom.xml'] = f'<worksheet xmlns="{NS}"><sheetData/></worksheet>'
        self.assertEqual(inspect_xlsx(package(entries))['code'], 'active_content_forbidden')
        entries = parts(); entries['xl/workbook.xml'] = entries['xl/workbook.xml'].replace('</workbook>', '<definedNames><definedName name="_xlnm.Auto_Open">Sheet1!A1</definedName></definedNames></workbook>')
        self.assertEqual(inspect_xlsx(package(entries))['code'], 'active_content_forbidden')


class ServerTests(unittest.TestCase):
    def run_check(self, client):
        return xlsx.check_file(PAYLOAD, TOKEN, client, inspector=inspect_xlsx)
    def test_ready_without_automatic_site_packages(self):
        client = Client()
        with isolated_without_site(self):
            response = xlsx.check_file(PAYLOAD, TOKEN, client)
        self.assertEqual(response, envelope({'fileId': FILE, 'state': 'ready', 'file': REF}))
        self.assertEqual([name for name, _ in client.calls], [xlsx.CLAIM, xlsx.FINISH])
    def test_01_ready_preserves_original_hash_and_contract(self):
        client = Client(); response = self.run_check(client)
        self.assertEqual(response, envelope({'fileId': FILE, 'state': 'ready', 'file': REF}))
        self.assertEqual([name for name, _ in client.calls], [xlsx.CLAIM, xlsx.FINISH])
        result = client.calls[1][1]['p_result']
        self.assertEqual(result, {'profile': xlsx.PROFILE, 'outcome': 'ready', 'sizeBytes': len(RAW), 'sha256': DIGEST, 'rejectReason': None, 'checks': {'size': True, 'sha256': True, 'xlsx': True}})
        self.assertEqual(client.calls[1][1]['p_request_key'], PAYLOAD['requestKey'])
        self.assertEqual(client.calls[0][1]['p_actor_user_id'], USER)
    def test_02_ready_replay_does_not_download(self):
        client = Client({'fileId': FILE, 'state': 'ready', 'file': REF}); self.run_check(client)
        self.assertEqual(len(client.calls), 1); self.assertEqual(client.downloads, [])
    def test_03_other_active_lease_is_not_replaced(self):
        client = Client(claim(leaseToken=None)); self.assertEqual(self.run_check(client)['data']['state'], 'pending_verification')
        self.assertEqual(len(client.calls), 1); self.assertEqual(client.downloads, [])
    def test_04_invalid_claims_are_never_downloaded(self):
        for overrides in ({'profile': 'hwpx_basic_v1'}, {'extension': 'hwpx'}, {'name': 'file.xls'}, {'path': 'other-school/file/x'}, {'bucket': 'public'}, {'leaseExpiresAt': '2020-01-01T00:00:00Z'}, {'storageObjectId': 'not-uuid'}):
            with self.subTest(overrides=overrides):
                client = Client(claim(**overrides))
                with self.assertRaises(basic.CheckError): self.run_check(client)
                self.assertEqual(client.downloads, []); self.assertEqual(len(client.calls), 1)
    def test_05_higher_size_is_rejected_before_download(self):
        client = Client(claim(claimedBytes=xlsx.LIMITS['maxFileBytes'] + 1)); self.run_check(client)
        self.assertEqual(client.calls[1][1]['p_result']['rejectReason'], 'FILE_SIZE_LIMIT'); self.assertEqual(client.downloads, [])
    def test_06_short_response_is_unknown_not_rejected(self):
        client = Client(raw=RAW[:-1])
        with self.assertRaises(basic.CheckError) as caught: self.run_check(client)
        self.assertEqual(caught.exception.code, 'RESULT_UNKNOWN'); self.assertEqual(len(client.calls), 1)
    def test_07_changed_content_is_rejected(self):
        client = Client(claim(claimedSha256='0' * 64)); self.run_check(client)
        self.assertEqual(client.calls[1][1]['p_result']['rejectReason'], 'FILE_HASH_MISMATCH')
    def test_08_active_content_is_rejected(self):
        raw = package(parts('WEBSERVICE("https://example.invalid")')); client = Client(claim(claimedBytes=len(raw), claimedSha256=hashlib.sha256(raw).hexdigest()), raw)
        self.run_check(client); self.assertEqual(client.calls[1][1]['p_result']['rejectReason'], 'FILE_ACTIVE_CONTENT')
    def test_09_claim_denied_never_finishes(self):
        client = Client(); client.claim_error = basic.CheckError('FORBIDDEN', 403)
        with self.assertRaises(basic.CheckError): self.run_check(client)
        self.assertEqual(len(client.calls), 1); self.assertEqual(client.downloads, [])
    def test_10_finish_changed_hash_is_not_reported_ready(self):
        client = Client(); client.final = envelope({'fileId': FILE, 'state': 'ready', 'file': {**REF, 'sha256': '0' * 64}})
        with self.assertRaises(basic.CheckError): self.run_check(client)
    def test_11_lost_finish_retains_original_request(self):
        client = Client(); client.finish_error = basic.CheckError('RESULT_UNKNOWN')
        with self.assertRaises(basic.CheckError): self.run_check(client)
        self.assertEqual(client.calls[1][1]['p_request_key'], PAYLOAD['requestKey'])
    def test_12_parser_unavailable_never_finishes(self):
        client = Client()
        with self.assertRaises(basic.CheckError): xlsx.check_file(PAYLOAD, TOKEN, client, inspector=lambda _: {'status': 'error', 'code': 'xml_parser_unavailable', 'mime': None})
        self.assertEqual(len(client.calls), 1)
    def test_13_hwp_status_is_not_accepted_by_xlsx_endpoint(self):
        client = Client({'fileId': FILE, 'state': 'ready', 'file': {**REF, 'extension': 'hwpx'}})
        with self.assertRaises(basic.CheckError): self.run_check(client)
    def test_14_endpoint_import_and_deploy_manifest(self):
        spec = importlib.util.spec_from_file_location('check_xlsx', API / 'check-xlsx.py'); module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        self.assertIs(module.check_file, xlsx.check_file)
        config = json.loads((ROOT / 'apps/main/vercel.json').read_text())
        self.assertEqual(config['functions']['api/collections/check-xlsx.py']['includeFiles'], 'api/collections/**')
        self.assertTrue(any(line.startswith('lxml') for line in (ROOT / 'apps/main/requirements.txt').read_text(encoding='utf-8').splitlines()))


class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(('127.0.0.1', 0), endpoint.handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown(); cls.server.server_close(); cls.thread.join(timeout=2)
    def request(self, body, content_type='application/json'):
        connection = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=3)
        try:
            connection.request('POST', '/api/collections/check-xlsx', body=body, headers={'Content-Type': content_type, 'Authorization': TOKEN})
            response = connection.getresponse()
            return response.status, response.getheader('Cache-Control'), response.read()
        finally:
            connection.close()
    def test_01_xlsx_http_upload_confirmation(self):
        with patch.object(endpoint, 'check_file', side_effect=lambda payload, auth: xlsx.check_file(payload, auth, Client(), inspector=inspect_xlsx)):
            status, cache, raw = self.request(json.dumps(PAYLOAD))
        self.assertEqual((status, cache), (200, 'no-store'))
        self.assertEqual(json.loads(raw)['data']['file'], REF)
    def test_02_duplicate_and_wrong_content_type_are_rejected(self):
        with patch.object(endpoint, 'check_file') as checker:
            self.assertEqual(self.request('{"memberId":"a","memberId":"b"}')[0], 400)
            self.assertEqual(self.request('{}', 'text/plain')[0], 415)
            checker.assert_not_called()
    def test_03_parser_exception_is_private_and_recoverable(self):
        with patch.object(endpoint, 'check_file', side_effect=RuntimeError('private-server-key-original-path')):
            status, _, raw = self.request(json.dumps(PAYLOAD))
        self.assertEqual(status, 503); self.assertEqual(json.loads(raw), {'error': {'code': 'RESULT_UNKNOWN'}})
        self.assertNotIn(b'private', raw)


class Result(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test); print('  ✓ ' + test.id().split('.')[-1])
    def addFailure(self, test, err):
        super().addFailure(test, err); print('  ✗ ' + test.id())
    def addError(self, test, err):
        super().addError(test, err); print('  ✗ ' + test.id())


if __name__ == '__main__':
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result, verbosity=0))
