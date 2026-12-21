"""시간표 관리자 공동 자료. 학급표·공개본과 다른 경로에 검토 자료만 추가한다."""
import json
import re
from unicodedata import normalize

from _class_hours import read_curriculum
from _desk_state import _slot, _timestamp, stamp, views
from _hwpx_basic import CheckError, SHA256, parse_json
from _internal_timetable import _check, _index, _key, preview, read_files, school_key, take_assignments
from _provider import hash_value, NeisError
import _internal_store as store

CONTRACT = "desk.shared.v1"
SECTIONS = ("targets", "plan", "staff")
HISTORY = 20


def _scope(school):
    # 학교 키에는 학교 ID, 나이스 교육청·학교 코드와 학년도가 들어 있다.
    return hash_value([CONTRACT, school])


def latest_version(client, school):
    return store.latest_version(client, _scope(school))


def _current(ok):
    if not ok:
        raise CheckError("CONFLICT", 409)


def _targets(config, rows, subjects):
    _check(isinstance(rows, list) and len(rows) <= len(config["classes"]) * len(subjects))
    seen = set()
    for row in rows:
        _check(isinstance(row, list) and len(row) == 4)
        group, subject, first, second = row
        _check(group in config["classes"] and isinstance(subject, str)
               and (group.split("-")[0], subject) in subjects and (group, subject) not in seen)
        _check(all(type(n) is int and 0 <= n <= 40 for n in (first, second)))
        seen.add((group, subject))


def _plan(config, plan, subjects, working=None):
    _check(isinstance(plan, list) and len(plan) <= 500)
    index = _index(working) if working is not None else None
    seen = set()
    for pick in plan:
        _check(isinstance(pick, dict) and set(pick) == {"className", "period", "date", "from", "to"})
        key = (pick["date"], pick["className"], pick["period"])
        slot = _slot(config, key)
        _check(slot not in seen and pick["from"] != pick["to"] and all(
            isinstance(s, str) and (key[1].split("-")[0], s) in subjects for s in (pick["from"], pick["to"])))
        if index is not None:
            _current(key in index and index[key][5:] == [pick["from"], "수업·활동"])
        seen.add(slot)


def _clean(name):
    return "".join(normalize("NFC", name).split())


def _people(roster, school_id, member, scope):
    if (not isinstance(roster, dict) or roster.get("contract") != "teacher-roster.v1"
            or roster.get("schoolId") != school_id or roster.get("memberId") != member or "error" in roster):
        raise CheckError("FORBIDDEN", 403)
    data = roster.get("data")
    if not isinstance(data, dict) or not isinstance(data.get("teachers"), list) or len(data["teachers"]) > 300:
        raise CheckError("INVALID_RESPONSE", 502)
    # 동명이인·빈자리의 이름으로 담당을 추정하지 않는다. 명부 이름이 바뀌어도 재대조한다.
    people, seen = {}, set()
    for row in data["teachers"]:
        if (not isinstance(row, dict) or not isinstance(row.get("id"), str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", row["id"]) or row["id"] in seen
                or row.get("kind") not in ("person", "vacancy") or not isinstance(row.get("name"), str)):
            raise CheckError("INVALID_RESPONSE", 502)
        seen.add(row["id"])
        if row["kind"] == "person":
            name = _clean(row["name"])
            people[name] = None if name in people else (hash_value([scope, row["id"], name]), row["name"])
    return {n: p for n, p in people.items() if p and re.fullmatch(r"[가-힣A-Za-z][가-힣A-Za-z ]{1,29}", p[1])
            and p[1].strip() == p[1]}


def _span_rows(rows, span):
    return sorted((r for r in rows if span["from"] <= r[0] <= span["to"]), key=_key)


def _retain_staff(desk, working, term, span, previous, assignments, people):
    # 학기 일부만 다시 출력한 파일로 범위 밖의 담당을 지우지 않는다.
    # 기존 학급표·명부를 재대조할 수 없으면 이전 행 번호로 추정하지 않고 중단한다.
    if not previous or (span["from"] <= previous["range"]["from"] and span["to"] >= previous["range"]["to"]):
        return span
    saved = _staff_view(desk, working, {term: previous}, people)
    _current(saved is not None)
    outside = {(d, c, p): names for d, c, p, _, names in saved["rows"] if not span["from"] <= d <= span["to"]}
    extended = {**span, "from": min(span["from"], previous["range"]["from"]),
                "to": max(span["to"], previous["range"]["to"]), "count": span["count"] + len(outside)}
    # 학기별 저장 범위는 하나다. 두 구간 사이에 미확정일이나 어느 파일에도 없는 교시가 낀 경우를 막는다.
    _current(any(r["semester"] == span["semester"] and r["from"] <= extended["from"] and r["to"] >= extended["to"]
                 for r in desk["ranges"]))
    _current(len(_span_rows(working, extended)) == extended["count"])
    assignments.update(outside)
    return extended


def _map_staff(config, school_id, member, desk, working, existing, files, people):
    if files == []:
        return {}
    books = read_files(files, config, include_teachers=True)
    assignments = {(d, c, p): names for d, c, p, _, names in take_assignments(config, books)}
    review, _ = preview(config, working, desk, books, school_id, member, working=working)
    _current(review["locked"])
    # 한 학기를 다시 올려도 다른 학기의 담당은 유지한다. 이름·파일은 보관하지 않는다.
    updated = dict(existing)
    for incoming in review["ranges"]:
        term = str(incoming["semester"])
        span = _retain_staff(desk, working, term, incoming, existing.get(term), assignments, people)
        rows = _span_rows(working, span)
        codes, slots = {}, []
        matched = False
        for row in rows:
            names = [_clean(n) for n in assignments.get(_key(row), [])]
            if not row[5] or len(names) != len(set(names)) or not all(n in people for n in names):
                names = []
            if names and incoming["from"] <= row[0] <= incoming["to"]:
                matched = True
            slots.append([codes.setdefault(people[n][0], len(codes)) for n in names])
        # 이번 파일에 유효한 담당이 전혀 없으면 기존 자료를 비우지 않는다. 해제는 별도 빈 배열로만 받는다.
        _check(matched)
        updated[term] = {"range": span, "digest": hash_value(rows), "codes": list(codes), "slots": slots}
    return updated


def _staff_view(desk, working, saved, people):
    if not saved:
        return None
    by_code = {code: name for code, name in people.values()}
    result = {"version": desk["version"], "ranges": [], "rows": []}
    for _, data in sorted(saved.items()):
        span = data["range"]
        rows = _span_rows(working, span)
        if not (any(r["semester"] == span["semester"] and r["from"] <= span["from"] and r["to"] >= span["to"]
                    for r in desk["ranges"]) and data["digest"] == hash_value(rows)
                and all(c in by_code for c in data["codes"])):
            return None
        result["ranges"].append(span)
        for row, slots in zip(rows, data["slots"], strict=True):
            result["rows"].append([*_key(row), row[5], [by_code[data["codes"][i]] for i in slots]])
    return result


def _validate_staff(config, staff):
    _check(isinstance(staff, dict) and set(staff) <= {"1", "2"})
    for semester, term in staff.items():
        span, codes, slots = term["range"], term["codes"], term["slots"]
        _check(set(span) == {"semester", "from", "to", "count"} and str(span["semester"]) == semester
               and config["from"] <= span["from"] <= span["to"] <= config["to"])
        _check(len(codes) == len(set(codes)) <= 300 and all(SHA256.fullmatch(c) for c in codes))
        _check(len(slots) == span["count"] > 0 and SHA256.fullmatch(term["digest"]))
        for indices in slots:
            _check(isinstance(indices, list) and len(indices) == len(set(indices)) <= 8
                   and all(type(i) is int and 0 <= i < len(codes) for i in indices))


def _unpack(config, packed, scope, version, subjects):
    try:
        body = dict(packed)
        _check(body.pop("digest") == hash_value(body) and body["contract"] == CONTRACT
               and body["scope"] == scope and body["version"] == version and SHA256.fullmatch(body["request"]))
        _targets(config, body["targets"], subjects)
        _plan(config, body["plan"], subjects)
        _check(SHA256.fullmatch(body["basis"]))
        _validate_staff(config, body["staff"])
        _check(len(body["history"]) == min(HISTORY, version))
        for n, event in enumerate(body["history"]):
            _check(event["version"] == version - n and event["section"] in SECTIONS
                   and type(event["count"]) is int and event["count"] >= 0 and SHA256.fullmatch(event["actor"]))
            _timestamp(event["at"])
        return body
    except (KeyError, TypeError, ValueError, AttributeError, NeisError, RecursionError):
        raise CheckError("INVALID_RESPONSE", 502) from None


def _basis(working, curriculum, data):
    return hash_value([working, curriculum, data["targets"], data["staff"]])


def run(client, config, base, school_id, member, action, body, verify, roster):
    writing = action == "share"
    _check(isinstance(body, dict) and set(body) == ({"deskVersion", "version", "section", "value"} if writing else set()))
    if writing:
        _check(body["section"] in SECTIONS and isinstance(body["value"], list) and
               all(type(body[k]) is int and 0 <= body[k] <= 999999999 for k in ("deskVersion", "version")))
    school = school_key(school_id, config)
    scope = _scope(school)
    actor = hash_value([scope, member])
    curriculum = read_curriculum(config)
    if not curriculum or not curriculum.get("termWeeks"):
        raise CheckError("NOT_READY")
    subjects = {(str(r["grade"]), r["subject"]) for r in curriculum["rows"]}
    desk = store.load(client, config, school)
    _, working = views(config, base, desk)
    version = latest_version(client, school)
    data = {"contract": CONTRACT, "scope": scope, "version": version,
            "staff": {}, "targets": [], "plan": [], "history": []}
    if version:
        raw = client.download(store.BUCKET, store._prefix(scope) + f"{version:09}.json", store.LIMIT)
        data = _unpack(config, parse_json(raw), scope, version, subjects)
    people = {}
    if data["staff"] or writing and body["section"] == "staff" and body["value"]:
        people = _people(roster(), school_id, member, scope)
    if writing:
        _current(body["deskVersion"] == desk["version"])
        # 같은 관리자의 같은 판·같은 요청을 재확인할 때만 현재 저장본을 돌려준다.
        try:
            request = hash_value([actor, body])
        except (ValueError, RecursionError):
            raise NeisError("INVALID_INPUT") from None
        if body["version"] != version:
            _current(body["version"] + 1 == version and request == data["request"])
        else:
            section, value = body["section"], body["value"]
            if section == "staff":
                value = _map_staff(config, school_id, member, desk, working, data["staff"], value, people)
            elif section == "targets":
                _targets(config, value, subjects)
                value = sorted(value)
            else:
                _plan(config, value, subjects, working)
            count = len(value) if section != "staff" else sum(bool(ids) for t in value.values() for ids in t["slots"])
            event = {"section": section, "version": version + 1, "count": count, "at": stamp(), "actor": actor}
            data[section] = value
            data.update(version=version + 1, history=[event, *data["history"]][:HISTORY], request=request)
            if section == "plan" or not data["plan"]:
                data["basis"] = _basis(working, curriculum, data)
            packed = {**data, "digest": hash_value(data)}
            _unpack(config, packed, scope, version + 1, subjects)
            _check(len(json.dumps(packed, ensure_ascii=False).encode()) <= store.LIMIT)
            # 엑셀 검사 중 학급표가 바뀌었으면 중단한다. 동시에 같은 공동판을 쓰면 한 명만 성공한다.
            verify()
            _current(store.latest_version(client, school) == desk["version"])
            if section == "staff" and value:
                _current(_people(roster(), school_id, member, scope) == people)
            store.append_checked(client, scope, version + 1, packed)
    staff = _staff_view(desk, working, data["staff"], people)
    staff_current = not data["staff"] or staff is not None
    plan_current = not data["plan"] or (staff_current and data["basis"] == _basis(working, curriculum, data))
    # 저장·조회 사이에 편집 또는 예약 갱신이 들어오면 오래된 자료를 최신으로 표시하지 않는다.
    _current(store.latest_version(client, school) == desk["version"] and latest_version(client, school) == data["version"])
    verify()
    return {"data": {"contract": CONTRACT, "schoolId": school_id, "memberId": member, "year": config["year"],
                     "version": data["version"], "deskVersion": desk["version"],
                     "targets": data["targets"], "plan": data["plan"], "planCurrent": plan_current,
                     "staff": staff, "staffCurrent": staff_current,
                     "history": [{**{k: e[k] for k in ("section", "version", "count", "at")},
                                  "mine": e["actor"] == actor} for e in data["history"]]}}
