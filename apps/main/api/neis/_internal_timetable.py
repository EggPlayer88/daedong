"""관리자가 확인한 내부 시간표. 공개 원본은 그대로 두고 확정 범위의 빈 교시까지 보호한다."""
import base64
from datetime import datetime, timedelta, timezone
import json
import re

from _class_hours import ASSETS
from _provider import NeisError, day, hash_value
from _hwpx_basic import CheckError

MAX_BYTES = 1_048_576
CONTRACT = "internal.v1"


def school_key(school_id, config):
    return hash_value([school_id, config["officeCode"], config["schoolCode"], config["year"]])


def import_profile(config):
    # 공개 시수 원본의 검증 지문을 유지하고 관리실의 시수 미리보기와 같은 추가 행사를 제외한다.
    exclusions = config["exclusions"]
    events = json.loads((ASSETS / "internal-events.json").read_text("utf-8"))
    return {**config, "exclusions": {**exclusions, "행사": [*exclusions["행사"], *events]}}


def _check(ok):
    if not ok:
        raise NeisError("INVALID_INPUT")


def _term(config, when):
    return 1 if when < config["termChange"] else 2


def _category(config, raw, exam):
    for category, options in config["exclusions"].items():
        if raw in options:
            return "", category
    _check(raw in config["subjects"] or raw in config["aliases"])
    subject = config["aliases"].get(raw, raw)
    if exam:
        _check(subject in config["exams"]["subjects"])
    return subject, "고사" if exam else "수업·활동"


def _days(start, end):
    d, last = day(start), day(end)
    while d <= last:
        yield d.isoformat()
        d += timedelta(days=1)


def _ranges(config, dates, rows):
    counts = {}
    for d, _, *_ in rows:
        counts[d] = counts.get(d, 0) + 1
    result = []
    for d in sorted(dates):
        term = _term(config, d)
        if (not result or result[-1]["semester"] != term or
                day(result[-1]["to"]) + timedelta(days=1) != day(d)):
            result.append({"semester": term, "from": d, "to": d, "count": 0})
        result[-1]["to"] = d
        result[-1]["count"] += counts.get(d, 0)
    return result


def _key(row):
    return row[0], row[2], row[3]


def _index(rows):
    return {_key(row): row for row in rows}


def _public_time():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def revision(config, school, version, dates, rows, actor, timestamp=None):
    # 교사·교실 문자열이나 압축 파일 대신 허용 목록에 포함된 과목과 집계 분류만 저장한다.
    ordered = sorted(rows, key=_key)
    return {"contract": CONTRACT, "school": school, "year": config["year"], "version": version,
            "confirmedAt": timestamp or _public_time(), "actor": actor,
            "ranges": _ranges(config, dates, ordered), "rows": ordered}


def encode(config, state):
    codes, days = {}, {}
    groups = {c: i for i, c in enumerate(config["classes"])}
    periods = config["periods"]
    for d, _, c, p, raw, subject, kind in state["rows"]:
        code = codes.setdefault((raw, subject, kind), len(codes) + 1)
        if d not in days:
            days[d] = [0] * (len(groups) * periods)
        days[d][groups[c] * periods + p - 1] = code
    body = {k: v for k, v in state.items() if k != "rows"}
    body.update(catalog=[list(entry) for entry in codes], days=[[d, slots] for d, slots in days.items()])
    return {**body, "digest": hash_value(body)}


def decode(config, packed, school, version):
    # 누락·손상된 최신판을 공개 원본이나 과거 판으로 대신하지 않는다.
    try:
        body = dict(packed)
        digest = body.pop("digest")
        _check(hash_value(body) == digest and body["school"] == school and body["version"] == version)
        _check(datetime.fromisoformat(body["confirmedAt"]).tzinfo is not None)
        _check(re.fullmatch(r"[a-f0-9]{64}", body["actor"]))
        periods, classes = config["periods"], config["classes"]
        catalog = body["catalog"]
        _check(catalog and len(catalog) < 512)
        for raw, subject, kind in catalog:
            _check(_category(config, raw, kind == "고사") == (subject, kind))
        dates = set()
        for item in body["ranges"]:
            _check(config["from"] <= item["from"] <= item["to"] <= config["to"])
            dates.update(_days(item["from"], item["to"]))
        rows, seen = [], set()
        for d, slots in body["days"]:
            _check(d in dates and d not in seen and len(slots) == len(classes) * periods)
            seen.add(d)
            for i, code in enumerate(slots):
                _check(type(code) is int and 0 <= code <= len(catalog))
                if code:
                    rows.append([d, _term(config, d), classes[i // periods], i % periods + 1, *catalog[code - 1]])
        result = revision(config, school, version, dates, rows, body["actor"], body["confirmedAt"])
        _check(rows and encode(config, result)["digest"] == digest)
        return result
    except (KeyError, TypeError, ValueError, IndexError, OverflowError, NeisError, RecursionError):
        raise CheckError("INVALID_RESPONSE", 502) from None


def protected(state):
    return {d for r in state["ranges"] for d in _days(r["from"], r["to"])}


def effective(base, state):
    locked = protected(state)
    return sorted([r for r in base if r[0] not in locked] + state["rows"], key=_key)


def incoming(config, books, base):
    # 두 학기가 같은 전체 기간으로 출력돼도 서로의 빈칸으로 지우지 않는다.
    boundary = config["termChange"]
    previous = (day(boundary) - timedelta(days=1)).isoformat()
    dates, result, terms = set(), {}, set()
    exams = {_key(r) for r in base if r[6] == "고사"}
    for book in books:
        t = book["semester"]
        _check(t in (1, 2) and t not in terms)
        terms.add(t)
        start = max(book["from"], config["from"] if t == 1 else boundary)
        end = min(book["to"], previous if t == 1 else config["to"])
        _check(config["from"] <= start <= end <= config["to"])
        dates.update(_days(start, end))
        _check({row[1] for row in book["rows"]} == set(config["classes"]))
        for d, c, p, raw in book["rows"]:
            k = (d, c, p)
            _check(start <= d <= end and d in dates and k not in result and
                   type(p) is int and 1 <= p <= config["periods"])
            subject, kind = _category(config, raw, k in exams)
            result[k] = [d, t, c, p, raw, subject, kind]
    # 지필고사 표시가 없는 강의실 출력물로 시험 보호를 해제할 수 없다.
    _check(all(k in result and result[k][6] == "고사" for k in exams if k[0] in dates))
    return dates, list(result.values())


def preview(config, base, current, books, school_id, member, working=None):
    school = school_key(school_id, config)
    version = current["version"]
    before = effective(base, current) if working is None else working
    dates, rows = incoming(config, books, before)
    prev, new, public = _index(before), _index(rows), _index(base)
    changes, changed, difference = [], 0, 0
    for k in sorted(set(prev) | set(new) | set(public)):
        if k[0] not in dates:
            continue
        a, b, c = [(m[k][4] if k in m else "") for m in (prev, new, public)]
        if a != b or c != b:
            changes.append([*k, a, b, c])
            changed += int(a != b)
            difference += int(c != b)
    ranges = _ranges(config, dates, rows)
    lock = protected(current)
    # 관리자 편집이나 API 채택으로 현재 수업이 새 파일과 같아진 경우에도
    # 저장된 엑셀 원본이 다르면 새 기준본 확정이 가능해야 한다.
    same_excel = dates <= lock and new == _index(r for r in current["rows"] if r[0] in dates)
    proposed = [r for r in current["rows"] if r[0] not in dates] + rows
    _check(any(r[5] for r in proposed))
    next_state = revision(config, school, version + 1, lock | dates, proposed, hash_value([school, member]))
    result = {"contract": CONTRACT, "schoolId": school_id, "memberId": member, "year": config["year"],
              "version": version, "confirmedAt": current["confirmedAt"], "ranges": ranges,
              "changes": changes, "changed": changed, "difference": difference,
              "locked": changed == 0 and same_excel}
    # 학교·사용자·기존 판·기간·모든 입력 셀·공개 기준을 다시 계산해야 같은 확인 번호가 나온다.
    result["token"] = hash_value([result, current, next_state["rows"], base])
    return result, next_state


def read_files(files, config, *, include_teachers=False):
    from _internal_xlsx import parse_isolated
    _check(isinstance(files, list) and 1 <= len(files) <= 2)
    books = []
    for file in files:
        _check(isinstance(file, str) and 0 < len(file) <= 4 * ((MAX_BYTES + 2) // 3))
        try:
            raw = base64.b64decode(file, validate=True)
        except ValueError:
            raise NeisError("INVALID_INPUT") from None
        _check(0 < len(raw) <= MAX_BYTES)
        books.append(parse_isolated(raw, config, include_teachers=include_teachers))
    return books


def take_assignments(config, books):
    # 비교·확정·저장에 쓰는 교시 행에서는 담당 정보를 먼저 떼어 낸다. 파일을 올린 관리자의 참고용이다.
    result = []
    for book in books:
        for row in book["rows"]:
            d, group, period, raw, teachers = row
            row.pop()
            subject, _ = _category(config, raw, False)
            result.append([d, group, period, subject, teachers])
    return result
