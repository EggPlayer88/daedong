"""XLSX 원본을 실행하지 않고 제한된 구조만 확인하는 별도 프로세스."""
import io
import json
import re
import sys
import zipfile
from pathlib import Path

from _inspection.inspection import MIMES, _xml, inspect_document

LIMITS = json.loads((Path(__file__).parent / '_assets/xlsx-structure.json').read_text(encoding='utf-8-sig'))
_ACTIVE_FUNCTION = re.compile(r'(?<![A-Z0-9_])(?:_XLFN\.|_XLWS\.)*(?:WEBSERVICE|IMAGE|RTD|CALL|REGISTER\.ID|EXEC|RUN|EVALUATE|HYPERLINK)\s*\(', re.I)
_EXTERNAL_BOOK = re.compile(r'\[[^\]]+\][^!\r\n]*!')
_ACTIVE_TAGS = frozenset(('ddelink', 'olelink', 'externallink', 'externalreferences', 'externalreference', 'connection', 'connections', 'querytable', 'macrosheet', 'dialogsheet'))
_ACTIVE_PATHS = ('xl/externallinks/', 'xl/querytables/', 'xl/macrosheets/', 'xl/dialogsheets/', 'customui/')


def _result(status, code):
    return {'status': status, 'code': code, 'mime': MIMES['xlsx'] if status == 'passed' else None}


def inspect_xlsx(raw):
    if not isinstance(raw, bytes) or not 0 < len(raw) <= LIMITS['maxFileBytes']:
        return _result('rejected', 'size_limit')
    # R1 작업자와 정확히 같은 ZIP/XML/OOXML 검사 코어를 사용한다.
    result = inspect_document(raw, 'xlsx', LIMITS['inspection'])
    if result['status'] != 'passed':
        return result
    try:
        # 기존 검사로 크기·CRC·확장량을 확인한 XML만 다시 읽는다. 수식 계산은 하지 않는다.
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            for info in archive.infolist():
                name = info.filename.lower()
                if name.startswith(_ACTIVE_PATHS) or name == 'xl/connections.xml':
                    return _result('rejected', 'active_content_forbidden')
                if not name.endswith('.xml'):
                    continue
                root = _xml(archive.read(info))
                for node in root.iter():
                    if not isinstance(node.tag, str):
                        continue
                    local = node.tag.rsplit('}', 1)[-1].lower()
                    if local in _ACTIVE_TAGS:
                        return _result('rejected', 'active_content_forbidden')
                    # 구형 XLM 매크로가 일반 XML 경로로 위장해도 콘텐츠 타입과 자동 실행 이름을 확인한다.
                    content_type = node.get('ContentType', '').lower()
                    if 'macrosheet' in content_type or 'dialogsheet' in content_type:
                        return _result('rejected', 'active_content_forbidden')
                    if local == 'definedname' and node.get('name', '').lower().removeprefix('_xlnm.').startswith(('auto_open', 'auto_close', 'auto_activate', 'auto_deactivate')):
                        return _result('rejected', 'active_content_forbidden')
                    if local in ('f', 'definedname'):
                        formula = ''.join(node.itertext())
                        if '|' in formula or _EXTERNAL_BOOK.search(formula) or _ACTIVE_FUNCTION.search(formula):
                            return _result('rejected', 'active_content_forbidden')
        return _result('passed', 'xlsx_structure_passed')
    except Exception:
        return _result('error', 'inspection_failed')


def main():
    try:
        if sys.platform.startswith('linux'):
            import resource
            for kind, proposed in ((resource.RLIMIT_AS, 1024 * 1024**2), (resource.RLIMIT_CPU, 15), (resource.RLIMIT_CORE, 0)):
                _, hard = resource.getrlimit(kind)
                limit = proposed if hard == resource.RLIM_INFINITY else min(proposed, hard)
                resource.setrlimit(kind, (limit, limit))
        raw = sys.stdin.buffer.read(LIMITS['maxFileBytes'] + 1)
        result = inspect_xlsx(raw)
    except BaseException:
        result = _result('error', 'inspection_failed')
    sys.stdout.write(json.dumps(result, ensure_ascii=True))


if __name__ == '__main__':
    main()
