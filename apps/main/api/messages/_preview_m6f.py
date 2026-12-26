"""보호된 Vercel 미리보기에서만 실행할 일회성 합성 검사. 네트워크와 저장소를 사용하지 않는다."""
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from importlib.metadata import version
from pathlib import Path
from hashlib import sha256
import json
import base64
import zlib
import sys
from _message_hwpx import check_file, BUCKET, FORMATS, NAMES

USER = '11111111-1111-4111-8111-111111111111'
MEMBER = '22222222-2222-4222-8222-222222222222'
FILE = '33333333-3333-4333-8333-333333333333'
OBJECT = '44444444-4444-4444-8444-444444444444'
PAYLOAD = dict(memberId=MEMBER, fileId=FILE, requestKey='synthetic-check')
SCHOOL = 'synthetic-school'


class Local:
    def __init__(self, ext, raw):
        self.ext = ext
        self.raw = raw
        self.file = dict(id=FILE, name='업무.'+ext, bytes=len(raw), sha256=sha256(raw).hexdigest(), profile=FORMATS[ext])

    def user(self, _):
        return USER

    def download(self, bucket, path, maximum):
        if bucket != BUCKET or not 0 < len(self.raw) <= maximum:
            raise ValueError()
        return self.raw

    def rpc(self, name, args):
        if name == NAMES[0]:
            data = dict(fileId=FILE, state='checking', leaseToken='synthetic-lease-token',
                        leaseExpiresAt=(datetime.now(timezone.utc)+timedelta(seconds=50)).isoformat(),
                        bucket=BUCKET, path=f'{SCHOOL}/{MEMBER}/{FILE}/original.{self.ext}',
                        storageObjectId=OBJECT, name=self.file['name'], claimedBytes=len(self.raw),
                        claimedSha256=self.file['sha256'], maxFileBytes=30*1024*1024)
        elif name == NAMES[1]:
            accepted = args['p_result']['accepted']
            data = dict(fileId=FILE, state='ready' if accepted else 'rejected',
                        storageObjectId=OBJECT, file=self.file if accepted else None)
        else:
            raise ValueError()
        return dict(contractVersion=1, schoolId=SCHOOL, memberId=MEMBER, userId=USER, ok=True, data=data)


@lru_cache(maxsize=1)
def verify():
    report = dict(python=sys.version.split()[0], packages={}, accepted=[], rejected=[], errors={})
    for name in ('lxml','pypdf','olefile','Pillow'):
        try:
            report['packages'][name] = version(name)
        except Exception:
            report['packages'][name] = 'missing'
    fixed = json.loads((Path(__file__).parent/'_assets/preview-fixtures.json').read_text(encoding='utf8'))
    for ext in FORMATS:
        try:
            for label, raw, expected in (('accepted',zlib.decompress(base64.b64decode(fixed[ext])),'ready'),
                                         ('rejected',b'MZinvalid','rejected')):
                result = check_file(PAYLOAD,'Bearer '+'a'*30,Local(ext,raw))
                if result['data']['state'] == expected:
                    report[label].append(ext)
                else:
                    report['errors'][ext] = 'wrong_state'
        except Exception as exc:
            report['errors'][ext] = type(exc).__name__
    return report
