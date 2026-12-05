"""학교 자료용 XLSX 값 추출. 수식 실행·외부 연결·숨김 자료 추정은 하지 않는다."""
import hashlib
import io
import json
import os
import posixpath
import re
import subprocess
import sys
import zipfile
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'collections'))
from _xlsx_parser import inspect_xlsx
from _inspection.inspection import _xml

LIMITS = json.loads((Path(__file__).parent / '_assets/knowledge-xlsx-limits.json').read_text('utf-8'))
CELL = re.compile(r'([A-Z]{1,3})([1-9][0-9]{0,6})\Z')
REL = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
MAIN_NAMESPACES = ('http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'http://purl.oclc.org/ooxml/spreadsheetml/main')


class ExtractionError(ValueError):
    pass


def local(node):
    if not isinstance(node.tag, str) or not any(node.tag.startswith('{'+ns+'}') for ns in MAIN_NAMESPACES):
        return ''
    return node.tag.rsplit('}', 1)[-1]


def children(node, name):
    return [child for child in node if local(child) == name]


def address(value):
    match = CELL.fullmatch(value or '')
    if not match:
        raise ExtractionError('INVALID_CELL')
    column = 0
    for char in match[1]:
        column = column * 26 + ord(char) - 64
    row = int(match[2])
    if column > 16384 or row > 1048576:
        raise ExtractionError('INVALID_CELL')
    return column, row


def rich_text(node):
    # 발음 안내(rPh)는 셀 본문에 합치지 않는다.
    return ''.join(n.text or '' for n in node.iter() if local(n) == 't' and
                   not any(local(p) == 'rPh' for p in n.iterancestors()))


def numeric_text(value, format_id, custom, date1904):
    """자주 쓰는 Excel 내장 서식만 변환하고 그 밖에는 저장 원값임을 명시한다."""
    try:
        number = Decimal(value)
        if not number.is_finite() or abs(number.adjusted()) > 308:
            raise ValueError()
        if format_id == 0:
            return value
        if format_id in (9, 10):
            with localcontext() as context:
                context.prec = max(40, len(number.as_tuple().digits) + max(number.adjusted(), 0) + 8)
                rounded = (number * 100).quantize(Decimal('1') if format_id == 9 else Decimal('.01'), rounding=ROUND_HALF_UP)
            return str(rounded) + '%'
        if format_id in (14, 15, 16, 17, 18, 19, 20, 21, 22):
            if not 0 <= number < 2957004:
                return f'{value} (원값 · 날짜/시각 범위 밖)'
            day = int(number)
            millis = int(((number - day) * Decimal(86400000)).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
            epoch = datetime(1904, 1, 1) if date1904 else datetime(1899, 12, 30)
            # Excel의 가상 윤일은 실제 날짜로 변환하지 않는다.
            if not date1904 and day == 60 and format_id not in (18, 19, 20, 21):
                return f'{value} (원값 · Excel 가상 날짜 1900-02-29)'
            date = epoch + timedelta(days=day + (1 if not date1904 and day < 60 else 0), milliseconds=millis)
            if format_id in (18, 19, 20, 21):
                return date.strftime('%H:%M:%S')
            if format_id == 22:
                return date.isoformat(sep=' ', timespec='seconds')
            return date.date().isoformat()
        label = custom.get(format_id)
        return f'{value} (원값 · 표시 서식 {label[:100] if label else str(format_id)})'
    except (InvalidOperation, ValueError, OverflowError):
        raise ExtractionError('INVALID_NUMBER') from None


def extract_xlsx(raw):
    if inspect_xlsx(raw)['status'] != 'passed':
        raise ExtractionError('INVALID_XLSX')
    blocks, total, cached = [], 0, 0
    omissions = dict.fromkeys(LIMITS['omissionKeys'], 0)
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        book = _xml(archive.read('xl/workbook.xml'))
        rels = _xml(archive.read('xl/_rels/workbook.xml.rels'))
        links = {}
        for rel in rels:
            target = rel.get('Target', '')
            path = posixpath.normpath(target.lstrip('/') if target.startswith('/') else 'xl/' + target)
            if rel.get('Id') in links or not path.startswith('xl/') or rel.get('TargetMode') == 'External':
                raise ExtractionError('INVALID_RELATIONSHIP')
            links[rel.get('Id')] = (path, rel.get('Type', '').rsplit('/', 1)[-1])
        shared, formats, custom = [], [0], {}
        book_props = children(book, 'workbookPr')
        date1904 = bool(book_props and book_props[0].get('date1904') in ('1', 'true'))
        for path, kind in links.values():
            if kind == 'sharedStrings':
                shared = [rich_text(si) for si in _xml(archive.read(path)) if local(si) == 'si']
            elif kind == 'styles':
                styles = _xml(archive.read(path))
                custom = {int(n.get('numFmtId')): n.get('formatCode', '') for group in children(styles, 'numFmts') for n in children(group, 'numFmt')}
                formats = [int(x.get('numFmtId', '0')) for group in children(styles, 'cellXfs') for x in children(group, 'xf')] or [0]
        sheets = [s for container in children(book, 'sheets') for s in children(container, 'sheet')]
        used_sheets = set()
        for index, sheet in enumerate(sheets, 1):
            name = sheet.get('name', '')
            if not name or len(name) > 31 or name in used_sheets:
                raise ExtractionError('INVALID_SHEET')
            used_sheets.add(name)
            if sheet.get('state', 'visible') != 'visible':
                omissions['hiddenSheets'] += 1
                continue
            relation = sheet.get(REL) or sheet.get('{http://purl.oclc.org/ooxml/officeDocument/relationships}id')
            path, kind = links.get(relation, ('', ''))
            if kind != 'worksheet':
                omissions['objects'] += 1
                continue
            root = _xml(archive.read(path))
            hidden = []
            for cols in children(root, 'cols'):
                for col in children(cols, 'col'):
                    if col.get('hidden') in ('1', 'true'):
                        low, high = int(col.get('min', '0')), int(col.get('max', '0'))
                        if not 1 <= low <= high <= 16384:
                            raise ExtractionError('INVALID_COLUMN')
                        hidden.append((low, high))
                        omissions['hiddenColumns'] += high - low + 1
            merges = []
            for group in children(root, 'mergeCells'):
                for merge in children(group, 'mergeCell'):
                    pair = merge.get('ref', '').split(':')
                    if len(pair) != 2:
                        raise ExtractionError('INVALID_MERGE')
                    left, right = address(pair[0]), address(pair[1])
                    if left[0] > right[0] or left[1] > right[1]:
                        raise ExtractionError('INVALID_MERGE')
                    merges.append((left, right))
            omissions['mergedRanges'] += len(merges)
            omissions['objects'] += sum(local(n) in ('drawing', 'legacyDrawing', 'oleObject', 'picture') for n in root.iter())
            seen = set()
            for data in children(root, 'sheetData'):
                for row in children(data, 'row'):
                    row_number = int(row.get('r', '0'))
                    if not 1 <= row_number <= 1048576 or row_number in seen:
                        raise ExtractionError('INVALID_ROW')
                    seen.add(row_number)
                    if row.get('hidden') in ('1', 'true'):
                        omissions['hiddenRows'] += 1
                        continue
                    pieces, addresses, seen_cells = [], [], set()
                    for cell in children(row, 'c'):
                        ref = cell.get('r', '')
                        col, rn = address(ref)
                        if rn != row_number or ref in seen_cells:
                            raise ExtractionError('INVALID_CELL')
                        seen_cells.add(ref)
                        if any(lo <= col <= hi for lo, hi in hidden) or any(a[0] <= col <= b[0] and a[1] <= rn <= b[1] for a, b in merges):
                            continue
                        formula, values = children(cell, 'f'), children(cell, 'v')
                        value = values[0].text if len(values) == 1 else None
                        if formula and value in (None, ''):
                            omissions['uncachedFormulas'] += 1
                            continue
                        kind = cell.get('t', 'n')
                        if kind == 'inlineStr' and not formula:
                            inline = children(cell, 'is')
                            value = rich_text(inline[0]) if len(inline) == 1 else None
                        elif kind == 's' and value is not None:
                            try:
                                n = int(value)
                                if n < 0:
                                    raise ValueError()
                                value = shared[n]
                            except (ValueError, IndexError):
                                raise ExtractionError('INVALID_SHARED_STRING') from None
                        elif kind == 'b' and value is not None:
                            if value not in ('0', '1'):
                                raise ExtractionError('INVALID_BOOLEAN')
                            value = 'TRUE' if value == '1' else 'FALSE'
                        elif kind not in ('n', 'str', 'd'):
                            omissions['unsupportedCells'] += 1
                            continue
                        if value is None or not value.strip():
                            continue
                        if kind == 'n':
                            try:
                                style = int(cell.get('s', '0'))
                                if style < 0:
                                    raise ValueError()
                                value = numeric_text(value, formats[style], custom, date1904)
                            except (ValueError, IndexError):
                                raise ExtractionError('INVALID_STYLE') from None
                        if formula:
                            cached += 1
                        pieces.append(f'[{name} / {ref}] {value}')
                        addresses.append(ref)
                    if not pieces:
                        continue
                    text = '\n'.join(pieces)
                    total += len(text) + (2 if blocks else 0)
                    if total > LIMITS['maxCharacters'] or len(blocks) >= LIMITS['maxBlocks']:
                        raise ExtractionError('EXTRACTION_TOO_LARGE')
                    location = f'{name} / {addresses[0]}' + (f':{addresses[-1]}' if len(addresses) > 1 else '')
                    blocks.append({'id': f'sheet{index:04d}:r{row_number:07d}', 'locator': location, 'text': text})
    if not blocks:
        raise ExtractionError('NO_TEXT')
    canonical = json.dumps(blocks, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf-8')
    return {'profile': LIMITS['profile'], 'fileSha256': hashlib.sha256(raw).hexdigest(),
            'extractionSha256': hashlib.sha256(canonical).hexdigest(), 'blocks': blocks,
            'omittedObjects': sum(omissions.values()), 'omissions': omissions, 'cachedFormulas': cached}


def extract_isolated(raw):
    allowed = {'PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'TZ', 'PYTHONUTF8', 'PYTHONIOENCODING'}
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    env['PYTHONDONTWRITEBYTECODE'] = '1'
    try:
        result = subprocess.run([sys.executable, str(Path(__file__))], input=raw, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=LIMITS['timeoutSeconds'], env=env, check=False,
                                creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == 'win32' else 0)
        if result.returncode or len(result.stdout) > LIMITS['maxResponseBytes']:
            raise ValueError()
        parsed = json.loads(result.stdout)
        if not isinstance(parsed, dict):
            raise ValueError()
        if 'error' in parsed:
            raise ExtractionError(parsed['error'])
        if parsed.get('profile') != LIMITS['profile'] or parsed.get('fileSha256') != hashlib.sha256(raw).hexdigest():
            raise ValueError()
        return parsed
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        if isinstance(error, ExtractionError):
            raise
        raise ExtractionError('EXTRACTION_UNAVAILABLE') from None


if __name__ == '__main__':
    try:
        if sys.platform.startswith('linux'):
            import resource
            for kind, proposed in ((resource.RLIMIT_AS, 1024 * 1024**2), (resource.RLIMIT_CPU, 15), (resource.RLIMIT_CORE, 0)):
                _, hard = resource.getrlimit(kind)
                maximum = proposed if hard == resource.RLIM_INFINITY else min(proposed, hard)
                resource.setrlimit(kind, (maximum, maximum))
        result = extract_xlsx(sys.stdin.buffer.read(LIMITS['maxFileBytes'] + 1))
    except Exception as error:
        result = {'error': str(error) if isinstance(error, ExtractionError) else 'INVALID_XLSX'}
    sys.stdout.write(json.dumps(result, ensure_ascii=True, separators=(',', ':')))
