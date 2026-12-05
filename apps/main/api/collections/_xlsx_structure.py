"""XLSX 전용 원본 확인. 기존 HWPX 확인 계약과 검사 결과를 섞지 않는다."""
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

import _hwpx_basic as basic

LIMITS = json.loads((Path(__file__).parent / '_assets/xlsx-structure.json').read_text(encoding='utf-8-sig'))
PROFILE = LIMITS['profile']
CLAIM = 'workhub_file_xlsx_claim'
FINISH = 'workhub_file_xlsx_finish'
MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'


class XlsxClient(basic.SupabaseClient):
    def rpc(self, name, args):
        if name not in (CLAIM, FINISH):
            raise basic.CheckError('INVALID_INPUT', 400)
        return basic.parse_json(self._request('POST', '/rest/v1/rpc/' + name, args))


def inspect_isolated(raw):
    # DB 키를 전달하지 않으며 별도 프로세스의 시간·입력·출력을 제한한다.
    allowed = {'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ', 'PYTHONUTF8', 'PYTHONIOENCODING'}
    env = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    try:
        result = subprocess.run([sys.executable, str(Path(__file__).with_name('_xlsx_parser.py'))], input=raw,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20, env=env,
                                check=False, creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == 'win32' else 0)
        if result.returncode != 0 or len(result.stdout) > 4096:
            raise ValueError()
        parsed = basic.parse_json(result.stdout)
        if (not isinstance(parsed, dict) or set(parsed) != {'status', 'code', 'mime'} or
            parsed['status'] not in ('passed', 'rejected', 'unsupported', 'error') or
            not isinstance(parsed['code'], str) or not re.fullmatch(r'[a-z_]{2,80}', parsed['code']) or
            parsed['mime'] != (MIME if parsed['status'] == 'passed' else None)):
            raise ValueError()
        return parsed
    except (OSError, ValueError, subprocess.TimeoutExpired, basic.CheckError):
        raise basic.CheckError('RESULT_UNKNOWN') from None


def _status(envelope, data, file_id):
    state, file = data.get('state'), data.get('file')
    if data.get('fileId') != file_id or state not in ('ready', 'rejected', 'pending_verification'):
        raise basic.CheckError('INVALID_RESPONSE', 502)
    if state == 'ready':
        if (not isinstance(file, dict) or set(file) != {'id', 'name', 'extension', 'bytes', 'sha256'} or
            file['id'] != file_id or file['extension'] != 'xlsx' or not isinstance(file['name'], str) or
            not file['name'].lower().endswith('.xlsx') or type(file['bytes']) is not int or
            not 0 < file['bytes'] <= LIMITS['maxFileBytes'] or not isinstance(file['sha256'], str) or
            not basic.SHA256.fullmatch(file['sha256'])):
            raise basic.CheckError('INVALID_RESPONSE', 502)
    elif file is not None:
        raise basic.CheckError('INVALID_RESPONSE', 502)
    return {'contractVersion': 1, 'schoolId': envelope['schoolId'], 'memberId': envelope['memberId'],
            'data': {'fileId': file_id, 'state': state, 'file': file}}


def _claim(data, school_id, file_id):
    if data.get('fileId') != file_id or data.get('state') != 'checking':
        raise basic.CheckError('INVALID_RESPONSE', 502)
    if data.get('leaseToken') is None:
        return None
    try:
        expiry = datetime.fromisoformat(data['leaseExpiresAt'].replace('Z', '+00:00'))
        if (data['profile'] != PROFILE or not isinstance(data['leaseToken'], str) or
            re.fullmatch(r'[a-z0-9_-]{16,200}', data['leaseToken'], re.I) is None or
            expiry.tzinfo is None or expiry <= datetime.now(timezone.utc) or
            data['bucket'] != basic.BUCKET or not isinstance(data['path'], str) or
            not re.fullmatch(re.escape(school_id + '/' + file_id + '/') + r'[A-Za-z0-9_-]{16,100}', data['path']) or
            str(UUID(data['storageObjectId'])) != data['storageObjectId'] or data['extension'] != 'xlsx' or
            not isinstance(data['name'], str) or not data['name'].lower().endswith('.xlsx') or
            type(data['claimedBytes']) is not int or data['claimedBytes'] <= 0 or
            not isinstance(data['claimedSha256'], str) or not basic.SHA256.fullmatch(data['claimedSha256']) or
            type(data['maxFileBytes']) is not int or data['maxFileBytes'] <= 0):
            raise ValueError()
    except (KeyError, ValueError, TypeError, AttributeError):
        raise basic.CheckError('INVALID_RESPONSE', 502) from None
    return data


def _rejection(result):
    code = result['code']
    if result['status'] == 'error':
        raise basic.CheckError('RESULT_UNKNOWN')
    if result['status'] == 'unsupported':
        return 'FILE_STRUCTURE_UNSUPPORTED'
    if code in ('signature_mismatch',):
        return 'FILE_SIGNATURE_MISMATCH'
    if 'encrypted' in code:
        return 'FILE_ENCRYPTED'
    if code.endswith('_limit'):
        return 'FILE_STRUCTURE_LIMIT'
    if code in ('active_content_forbidden', 'embedded_content_forbidden', 'external_content_forbidden', 'content_type_forbidden', 'xml_active_content', 'xml_dtd_forbidden'):
        return 'FILE_ACTIVE_CONTENT'
    if code in ('package_required_part_missing', 'main_part_invalid'):
        return 'FILE_XLSX_REQUIRED_PART'
    return 'FILE_STRUCTURE_INVALID'


def check_file(payload, authorization, client=None, inspector=inspect_isolated):
    request = basic.validate_request(payload)
    authorization = basic._token(authorization)
    client = XlsxClient() if client is None else client
    actor = client.user(authorization)
    args = {'p_actor_user_id': actor, 'p_member_id': request['memberId'], 'p_file_id': request['fileId'], 'p_request_key': request['requestKey']}
    envelope = client.rpc(CLAIM, args)
    data = basic._envelope(envelope, request['memberId'])
    if data.get('state') in ('ready', 'rejected', 'pending_verification'):
        return _status(envelope, data, request['fileId'])
    claim = _claim(data, envelope['schoolId'], request['fileId'])
    if claim is None:
        return _status(envelope, {'fileId': request['fileId'], 'state': 'pending_verification', 'file': None}, request['fileId'])
    result = {'profile': PROFILE, 'outcome': 'rejected', 'sizeBytes': None, 'sha256': None,
              'rejectReason': None, 'checks': {'size': False, 'sha256': False, 'xlsx': False}}
    try:
        maximum = min(claim['maxFileBytes'], LIMITS['maxFileBytes'])
        if claim['claimedBytes'] > maximum:
            raise basic.FileRejected('FILE_SIZE_LIMIT')
        raw = client.download(claim['bucket'], claim['path'], maximum)
        if len(raw) < claim['claimedBytes']:
            raise basic.CheckError('RESULT_UNKNOWN')
        result['sizeBytes'], result['sha256'] = len(raw), hashlib.sha256(raw).hexdigest()
        result['checks']['size'] = len(raw) == claim['claimedBytes'] and 0 < len(raw) <= maximum
        result['checks']['sha256'] = result['sha256'] == claim['claimedSha256']
        if not result['checks']['size']:
            raise basic.FileRejected('FILE_SIZE_MISMATCH')
        if not result['checks']['sha256']:
            raise basic.FileRejected('FILE_HASH_MISMATCH')
        verdict = inspector(raw)
        if verdict['status'] != 'passed':
            raise basic.FileRejected(_rejection(verdict))
        if verdict['mime'] != MIME:
            raise basic.CheckError('INVALID_RESPONSE', 502)
        result['checks']['xlsx'] = True
        result['outcome'] = 'ready'
    except basic.FileRejected as error:
        result['rejectReason'] = error.code
    finished = client.rpc(FINISH, {**args, 'p_lease_token': claim['leaseToken'], 'p_storage_object_id': claim['storageObjectId'], 'p_result': result})
    final = basic._envelope(finished, request['memberId'], envelope['schoolId'])
    if final.get('state') != result['outcome']:
        raise basic.CheckError('INVALID_RESPONSE', 502)
    public = _status(finished, final, request['fileId'])
    if result['outcome'] == 'ready' and (public['data']['file']['sha256'] != result['sha256'] or public['data']['file']['bytes'] != result['sizeBytes']):
        raise basic.CheckError('INVALID_RESPONSE', 502)
    return public
