"""첨부 실물 검사. 문서 본문·이미지를 결과에 싣지 않고 키 없는 별도 프로세스에서 실행한다."""
import csv
import json
from importlib.util import find_spec
import re
import stat
import struct
import zipfile
import zlib
from io import BytesIO
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'collections'))
import _hwpx_basic as basic
import _xlsx_structure as excel

SPEC = json.loads((HERE / '_assets/message-formats.json').read_text(encoding='utf8'))
FORMATS = SPEC['formats']


def extension(name):
    if not isinstance(name, str) or len(name.encode('utf8')) > 240 or name != name.strip():
        return None
    stem, _, ext = name.rpartition('.')
    if not stem.replace('.', '').strip() or re.search(r'[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]', name):
        return None
    return ext.lower() if ext.lower() in FORMATS else None


def byte_limit(ext):
    return basic.LIMITS['maxFileBytes'] if ext in ('hwpx', *SPEC['groups']['audio'], *SPEC['groups']['video']) else excel.LIMITS['maxFileBytes']


def _image(raw, ext):
    import warnings
    from io import BytesIO
    from PIL import Image, ImageFile, UnidentifiedImageError, ImageSequence
    kind = 'JPEG' if ext in ('jpg','jpeg') else ext.upper()
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            ImageFile.LOAD_TRUNCATED_IMAGES = False
            if kind == 'JPEG' and not raw.endswith(b'\xff\xd9'):
                return 'rejected'
            if kind == 'PNG' and not raw.endswith(b'\x00\x00\x00\x00IEND\xaeB\x60\x82'):
                return 'rejected'
            with Image.open(BytesIO(raw), formats=[kind]) as image:
                if image.width * image.height > SPEC['imagePixels'] or (ext=='png' and getattr(image, 'n_frames', 1)!=1):
                    return 'rejected'
                image.verify()
            with Image.open(BytesIO(raw), formats=[kind]) as image:
                total = 0
                for n, frame in enumerate(ImageSequence.Iterator(image)):
                    total += frame.width * frame.height
                    if n >= SPEC['maxFrames'] or total > SPEC['imagePixels']:
                        return 'rejected'
                    frame.load()
        return 'passed'
    except (OSError, ValueError, SyntaxError, OverflowError, UnidentifiedImageError,
            Image.DecompressionBombError, Image.DecompressionBombWarning):
        return 'rejected'


def safe_name(name):
    # 제외 대상 확장자를 중간에 숨긴 이중 확장자와 방향 제어 문자도 차단한다.
    return (extension(name) and not re.search(r'[\u200b-\u200f\ufeff]',name) and
            not re.match(r'^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)', name, re.I) and
            not any(p.strip().lower() in SPEC['forbiddenParts'] for p in name.split('.')[1:-1]))


def _archive(raw):
    from _inspection import inspection as archive
    config = SPEC['archive']
    try:
        central = archive._zip_preflight(raw, {'max_archive_entries':config['maxCount']})
        with zipfile.ZipFile(BytesIO(raw)) as bundle:
            entries = sorted(bundle.infolist(), key=lambda i: i.header_offset)
            if not entries or entries[0].header_offset or len(entries)>config['maxCount']:
                return 'rejected'
            seen, total = set(), 0
            for i, entry in enumerate(entries):
                end = entries[i+1].header_offset if i+1<len(entries) else central
                name = entry.filename.rstrip('/')
                if (name.casefold() in seen or entry.flag_bits & ~(2|4|8|0x800)
                        or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                        or stat.S_IFMT(entry.external_attr >> 16) not in (0,stat.S_IFREG,stat.S_IFDIR)
                        or entry.file_size > config['maxRatio']*max(1,entry.compress_size)):
                    return 'rejected'
                seen.add(name.casefold())
                leaf = name.rsplit('/',1)[-1]
                if entry.is_dir():
                    if entry.file_size or any(archive._entry_chunks(raw,entry,0,end)):
                        return 'rejected'
                    continue
                ext = extension(leaf)
                total += entry.file_size
                if (ext not in config['extensions'] or not safe_name(leaf) or not entry.file_size
                        or total>config['maxExpandedBytes'] or entry.file_size>byte_limit(ext)):
                    return 'rejected'
                # 실제 압축 해제 크기와 CRC를 확인하고 디스크에 쓰지 않는다.
                data = b''.join(archive._entry_chunks(raw,entry,entry.file_size,end))
                verdict = _inspect(data,ext)
                if verdict != 'passed':
                    return verdict
            return 'passed' if total else 'rejected'
    except (archive._Verdict, zipfile.BadZipFile, zlib.error, EOFError):
        return 'rejected'


def _inspect(raw,ext):
    from _message_documents import plain, legacy
    from _message_media import media
    limits = excel.LIMITS['inspection']
    if raw.startswith((b'MZ',b'\x7fELF',b'#!')):
        return 'rejected'
    if ext == 'zip':
        return _archive(raw)
    if ext == 'xlsx':
        from _xlsx_parser import inspect_xlsx
        return inspect_xlsx(raw)['status']
    if ext in ('docx','pptx','hwp','hwpx','pdf'):
        from _inspection.inspection import inspect_document
        return inspect_document(raw,ext,limits)['status']
    if ext in ('png','jpg','jpeg','webp','bmp','gif'):
        return _image(raw,ext)
    if ext in ('txt','csv','tsv','rtf'):
        valid = plain(raw,ext)
    elif ext in ('doc','xls','ppt'):
        valid = legacy(raw,ext,limits)
    else:
        valid = media(raw,ext,SPEC['mediaRecords'])
    return 'passed' if valid else 'rejected'


def _inspector_env():
    # 배포 런타임이 별도 폴더에 설치한 검사 패키지의 위치만 복원한다.
    # 부모의 PYTHONPATH 전체나 DB·인증·서비스 환경변수는 넘기지 않는다.
    allowed = {'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ', 'PYTHONUTF8'}
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    roots = []
    for name in ('lxml', 'PIL', 'olefile', 'pypdf'):
        package = find_spec(name)
        if package is not None and package.origin and package.submodule_search_locations:
            root = Path(package.origin).resolve().parent.parent
            if root not in roots and os.pathsep not in str(root):
                roots.append(root)
    if roots:
        env['PYTHONPATH'] = os.pathsep.join(map(str, roots))
    return env


def inspect_file(raw, ext):
    if ext == 'hwpx':
        return basic.inspect_hwpx(raw)
    # XLSX는 기존 검사기의 Linux 자원 제한과 응답 계약을 그대로 적용한다.
    script = Path(excel.__file__).with_name('_xlsx_parser.py') if ext == 'xlsx' else Path(__file__).resolve()
    try:
        process = subprocess.run([sys.executable, '-B', str(script), ext], input=raw,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=SPEC['inspectionSeconds'],
            env=_inspector_env(), check=True, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        if len(process.stdout) > 4096:
            raise basic.CheckError('RESULT_UNKNOWN')
        if ext == 'xlsx':
            parsed = basic.parse_json(process.stdout)
            if (not isinstance(parsed, dict) or set(parsed) != {'status', 'code', 'mime'} or
                    parsed['status'] not in ('passed', 'rejected', 'unsupported', 'error') or
                    not isinstance(parsed['code'], str) or not re.fullmatch(r'[a-z_]{2,80}', parsed['code']) or
                    parsed['mime'] != (excel.MIME if parsed['status'] == 'passed' else None)):
                raise ValueError()
            verdict = parsed['status']
        else:
            verdict = process.stdout.decode('ascii').strip()
    except (OSError, subprocess.SubprocessError, ImportError, ValueError, basic.CheckError):
        raise basic.CheckError('RESULT_UNKNOWN') from None
    if verdict in ('rejected', 'unsupported'):
        raise basic.FileRejected('FILE_STRUCTURE_INVALID')
    if verdict != 'passed':
        raise basic.CheckError('RESULT_UNKNOWN')


if __name__ == '__main__':
    kind = sys.argv[1]
    data = sys.stdin.buffer.read(byte_limit(kind) + 1)
    if not 0 < len(data) <= byte_limit(kind):
        print('rejected')
    else:
        try:
            print(_inspect(data,kind))
        except (KeyError,IndexError,ValueError,UnicodeError,struct.error,csv.Error,OverflowError):
            print('rejected')
