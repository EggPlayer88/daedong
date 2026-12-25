"""첨부 실물 검사. 문서 본문·이미지를 결과에 싣지 않고 키 없는 별도 프로세스에서 실행한다."""
import json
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
    if not stem.replace('.', '').strip() or basic.re.search(r'[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]', name):
        return None
    return ext.lower() if ext.lower() in FORMATS else None


def byte_limit(ext):
    return basic.LIMITS['maxFileBytes'] if ext == 'hwpx' else excel.LIMITS['maxFileBytes']


def _image(raw, ext):
    import warnings
    from io import BytesIO
    from PIL import Image, ImageFile, UnidentifiedImageError
    kind = 'PNG' if ext == 'png' else 'JPEG'
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            ImageFile.LOAD_TRUNCATED_IMAGES = False
            if kind == 'JPEG' and not raw.endswith(b'\xff\xd9'):
                return 'rejected'
            if kind == 'PNG' and not raw.endswith(b'\x00\x00\x00\x00IEND\xaeB\x60\x82'):
                return 'rejected'
            with Image.open(BytesIO(raw), formats=[kind]) as image:
                if image.width * image.height > SPEC['imagePixels'] or getattr(image, 'n_frames', 1) != 1:
                    return 'rejected'
                image.verify()
            with Image.open(BytesIO(raw), formats=[kind]) as image:
                image.load()
        return 'passed'
    except (OSError, ValueError, SyntaxError, OverflowError, UnidentifiedImageError,
            Image.DecompressionBombError, Image.DecompressionBombWarning):
        return 'rejected'


def inspect_file(raw, ext):
    if ext == 'hwpx':
        return basic.inspect_hwpx(raw)
    if ext == 'xlsx':
        verdict = excel.inspect_isolated(raw)['status']
    else:
        allowed = {'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ', 'PYTHONUTF8'}
        try:
            process = subprocess.run([sys.executable, '-B', str(Path(__file__).resolve()), ext], input=raw,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=SPEC['inspectionSeconds'],
                env={k: v for k, v in os.environ.items() if k.upper() in allowed}, check=True,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            verdict = process.stdout.decode('ascii').strip()
        except (OSError, subprocess.SubprocessError, UnicodeError):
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
    elif kind == 'pdf':
        from _inspection.pdf_inspection import inspect_pdf
        print(inspect_pdf(data, excel.LIMITS['inspection'])['status'])
    elif kind in ('jpg', 'jpeg', 'png'):
        print(_image(data, kind))
    else:
        print('rejected')
