"""나이스 전체시간표(강의실) 전용 XLSX 판독. 보강 비교용 담당은 명시한 경우에만 분리한다."""
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import zipfile
from datetime import date, timedelta
from pathlib import Path

from _provider import NeisError

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "collections"))
from _inspection.inspection import _xml, OFFICE_RELS
from _xlsx_parser import inspect_xlsx

MAX_FILE_BYTES = 1_048_576
_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
_REL = OFFICE_RELS[0]
# 강의실 출력물에는 수업이 없는 날도 1~12교시 행과 모든 반의 빈 셀이 있다.
_PRINT_PERIODS = 12
_FIRST_ROW = 8


def _require(condition):
    if not condition:
        raise ValueError()


def _text(node):
    # 인쇄물에 없는 서식별 조각·발음 주석은 임의로 이어 붙이지 않는다.
    _require(len(node) == 1 and node[0].tag == _NS + "t" and not len(node[0]))
    value = node[0].text or ""
    _require(len(value) <= 512)
    return value.strip()


def _value(cell, shared):
    kind = cell.get("t", "n")
    if not len(cell):
        _require(kind == "n")
        return None
    _require(len(cell) == 1)
    if kind == "inlineStr" and cell[0].tag == _NS + "is":
        return _text(cell[0])
    _require(cell[0].tag == _NS + "v" and not len(cell[0]))
    value = cell[0].text or ""
    if kind == "s":
        _require(re.fullmatch(r"[0-9]{1,6}", value))
        return shared[int(value)]
    _require(kind == "n" and re.fullmatch(r"[0-9]{1,2}(?:\.0+)?", value))
    return int(value.split(".")[0])


def _check_merges(worksheet, columns):
    # 출력용 날짜 병합과 학급 오른쪽 여백만 허용한다. 다른 반·교시를 가리는 병합은 거부한다.
    for node in worksheet.iter(_NS + "mergeCell"):
        match = re.fullmatch(r"([A-Z])([1-9][0-9]{0,3}):([A-Z])([1-9][0-9]{0,3})", node.get("ref", ""))
        _require(match)
        left, right, top, bottom = match[1], match[3], int(match[2]), int(match[4])
        _require(top <= bottom and left <= right)
        if bottom < _FIRST_ROW:
            continue
        _require(top >= _FIRST_ROW)
        if left == right == "B":
            _require((top - _FIRST_ROW) // _PRINT_PERIODS == (bottom - _FIRST_ROW) // _PRINT_PERIODS)
        else:
            _require(top == bottom and left in columns and not any(left < col <= right for col in columns))


def _sheet(archive, config):
    book = _xml(archive.read("xl/workbook.xml"))
    _require(book.tag == _NS + "workbook")
    (sheets,) = book.findall(_NS + "sheets")
    (sheet,) = sheets
    _require(sheet.tag == _NS + "sheet" and sheet.get("state", "visible") == "visible")
    sheet_id = sheet.get("{" + _REL[:-1] + "}id")
    rels = _xml(archive.read("xl/_rels/workbook.xml.rels"))
    shared = []
    worksheet = None
    for rel in rels:
        _require(rel.get("TargetMode", "Internal") == "Internal")
        target = rel.get("Target")
        if rel.get("Type") == _REL + "worksheet":
            _require(worksheet is None and rel.get("Id") == sheet_id
                     and target in ("worksheets/sheet1.xml", "/xl/worksheets/sheet1.xml"))
            worksheet = _xml(archive.read("xl/worksheets/sheet1.xml"))
        elif rel.get("Type") == _REL + "sharedStrings":
            _require(not shared and target in ("sharedStrings.xml", "/xl/sharedStrings.xml"))
            strings = _xml(archive.read("xl/sharedStrings.xml"))
            _require(strings.tag == _NS + "sst" and len(strings) <= 20000)
            for item in strings:
                _require(item.tag == _NS + "si")
                shared.append(_text(item))
        else:
            _require(rel.get("Type") in (_REL + "styles", _REL + "theme"))
    _require(worksheet is not None and worksheet.tag == _NS + "worksheet")
    _require(all(n.get("hidden", "0") in ("0", "false") for n in worksheet.iter(_NS + "col")))
    _require(not any(n.get("zeroHeight") in ("1", "true") for n in worksheet.iter(_NS + "sheetFormatPr")))
    (data,) = worksheet.findall(_NS + "sheetData")
    _require(_FIRST_ROW <= len(data) <= _FIRST_ROW + 366 * _PRINT_PERIODS)
    table = []
    for index, line in enumerate(data, 1):
        _require(line.tag == _NS + "row" and line.get("r") == str(index)
                 and line.get("hidden", "0") in ("0", "false"))
        row = {}
        for cell in line:
            ref = cell.get("r", "")
            col = ref[:1]
            _require(cell.tag == _NS + "c" and "A" <= col <= "Z" and ref == col + str(index) and col not in row)
            row[col] = _value(cell, shared)
        table.append(row)
    semester, columns = _columns(table, config)
    _check_merges(worksheet, columns)
    return semester, columns, table[_FIRST_ROW - 1:]


def _columns(table, config):
    _require(table[3].get("B") == "전체시간표 (강의실)")
    title = re.fullmatch(r"([0-9]{4})\s*학년도\s*([12])\s*학기\s*전체\s*학년", table[4].get("B", ""))
    _require(title and int(title[1]) == config["year"])
    grades, classes = table[5:7]
    _require(grades.get("B") == "일자" and grades.get("C") == "교시")
    columns = {}
    grade = None
    for col, label in sorted(classes.items()):
        if not label:
            continue
        match = re.fullmatch(r"([0-9]+)\(([0-9]+)학년\s*([0-9]+)반\)", label)
        _require(match and match[1] == match[3] and col > "C")
        if match[2] != grade:
            grade = match[2]
            _require(grades.get(col) == grade + "학년")
        columns[col] = grade + "-" + match[3]
    _require(list(columns.values()) == config["classes"])
    return int(title[2]), columns


def _subject(value, allowed):
    # 교사명 괄호만 제거한다. '(자)', '(창)', 과목명의 '(중)'은 원문대로 보관한다.
    subjects = set()
    for item in value.split(","):
        item = item.strip()
        raw = item if item in allowed else re.sub(r"\([^(),]+\)$", "", item).strip()
        _require(raw in allowed)
        subjects.add(raw)
    # 한 교시의 공동 담당은 1회, 다른 과목이 한 칸에 섞이면 전체 보류.
    _require(len(subjects) == 1)
    return subjects.pop()


def _teachers(value, subject):
    # 과목 자체의 괄호를 이름으로 읽지 않는다. 공동 담당을 일부만 알아낸 경우에도 공강으로 추정하지 않는다.
    people = set()
    for item in value.split(","):
        match = re.fullmatch(re.escape(subject) + r"\s*\(([가-힣A-Za-z][가-힣A-Za-z ]{1,29})\)", item.strip())
        if not match or match[1].strip() != match[1] or match[1] in people:
            return []
        people.add(match[1])
    return sorted(people) if len(people) <= 8 else []


def _parse(archive, config, include_teachers):
    semester, columns, lines = _sheet(archive, config)
    allowed = set(config["subjects"]) | set(config["aliases"])
    for names in config["exclusions"].values():
        allowed.update(names)
    if not any(lines[-1].values()):
        lines.pop()
    _require(lines and len(lines) % _PRINT_PERIODS == 0)
    rows = []
    first = None
    for index, line in enumerate(lines):
        period = index % _PRINT_PERIODS + 1
        _require(line.get("C") == period)
        if period == 1:
            if not first:
                first = date.fromisoformat(line["B"][:10].replace(".", "-"))
                _require(first.isoformat() >= config["from"])
            day = first + timedelta(days=index // _PRINT_PERIODS)
            iso = day.isoformat()
            _require(iso <= config["to"])
        # 인쇄 페이지가 바뀌면 같은 날짜가 도중에 한 번 더 출력된다.
        if period == 1 or line.get("B"):
            _require(line["B"] == iso.replace("-", ".") + ".(" + "월화수목금토일"[day.weekday()] + "요일)")
        _require(all(not v or k in columns or k in ("B", "C") for k, v in line.items()))
        for col, group in columns.items():
            # 나이스의 의도된 빈칸은 빈 문자열이다. 손상된 파일의 셀 누락과 구분한다.
            value = line[col]
            _require(isinstance(value, str))
            if value:
                _require(period <= config["periods"])
                subject = _subject(value, allowed)
                row = [iso, group, period, subject]
                if include_teachers:
                    row.append(_teachers(value, subject))
                rows.append(row)
    _require({row[1] for row in rows} == set(config["classes"]))
    return {"semester": semester, "from": first.isoformat(), "to": iso, "rows": sorted(rows)}


def parse_workbook(raw, config, *, include_teachers=False):
    try:
        _require(isinstance(raw, bytes) and 0 < len(raw) <= MAX_FILE_BYTES)
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
            _require(len(entries) <= 32 and sum(v.file_size for v in entries) <= 6 * 1024 * 1024)
            _require(inspect_xlsx(raw)["status"] == "passed")
            for name in archive.namelist():
                if name.endswith(".rels"):
                    _require(all(r.get("TargetMode", "Internal") == "Internal" for r in _xml(archive.read(name))))
                if name.startswith("xl/worksheets/") and name.endswith(".xml"):
                    _require(name == "xl/worksheets/sheet1.xml")
            return _parse(archive, config, include_teachers)
    except Exception:
        raise NeisError("INVALID_INPUT") from None


def parse_isolated(raw, config, *, include_teachers=False):
    # 기존 수합 검사처럼 요청 토큰·서버 키를 제외한 별도 프로세스에서 실행한다.
    if not isinstance(raw, bytes) or not 0 < len(raw) <= MAX_FILE_BYTES:
        raise NeisError("INVALID_INPUT")
    env = {k: v for k, v in os.environ.items() if k.upper() in
           {"PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "LANG", "LC_ALL", "TZ", "PYTHONUTF8"}}
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    # 서버리스 런타임이 실행 도중 추가한 패키지 위치만 지정한다. 상위 프로세스 환경은 넘기지 않는다.
    spec = importlib.util.find_spec("lxml")
    if spec and spec.origin:
        env["PYTHONPATH"] = str(Path(spec.origin).resolve().parent.parent)
    try:
        result = subprocess.run(
            [sys.executable, str(Path(__file__).resolve())], env=env, timeout=7, check=False,
            input=json.dumps([config, include_teachers], ensure_ascii=True).encode() + b"\n" + raw,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0)
        _require(not result.returncode and 0 < len(result.stdout) <= 2 * 1024 * 1024)
        data = json.loads(result.stdout)
        _require(isinstance(data, dict) and set(data) == {"semester", "from", "to", "rows"})
        return data
    except (ValueError, OSError, subprocess.TimeoutExpired):
        raise NeisError("INVALID_INPUT") from None


if __name__ == "__main__":
    if sys.platform.startswith("linux"):
        import resource
        for key, cap in ((resource.RLIMIT_AS, 512 * 1024**2), (resource.RLIMIT_CPU, 6), (resource.RLIMIT_CORE, 0)):
            _, hard = resource.getrlimit(key)
            resource.setrlimit(key, (cap if hard == resource.RLIM_INFINITY else min(cap, hard), hard))
    settings, teachers = json.loads(sys.stdin.buffer.readline(65536))
    result = parse_workbook(sys.stdin.buffer.read(MAX_FILE_BYTES + 1), settings, include_teachers=teachers)
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode())
