"""관리실 비공개 월별 수업안. 운영 수업·교사 공개본과 분리해 새 판만 추가한다."""
import json
import re

import _internal_store as store
import _shared_desk as shared
from _desk_state import _slot, _timestamp, stamp, views
from _hwpx_basic import CheckError, SHA256, parse_json
from _internal_timetable import _check, _days, _index, protected, school_key
from _provider import NeisError, day, hash_value

CONTRACT = "desk.lessons.v1"
VERSIONS = ("version", "deskVersion", "sharedVersion", "rosterRevision")


def _current(ok):
    if not ok:
        raise CheckError("CONFLICT", 409)


def _rows(config, month, rows):
    # 명부 교사만 여러 명을 허용한다. 수업 자체의 중복과 다른 학급 동시 배정을 모두 막는다.
    _check(isinstance(rows, list) and 0 < len(rows) <= 31 * len(config["classes"]) * config["periods"])
    subjects = set(config["subjects"]) | set(config["aliases"].values())
    seen, busy = set(), set()
    for row in rows:
        _check(isinstance(row, list) and len(row) == 5)
        date, group, period, subject, ids = row
        slot = _slot(config, (date, group, period))
        _check(date[:7] == month and slot not in seen and isinstance(subject, str) and subject in subjects)
        seen.add(slot)
        _check(isinstance(ids, list) and len(ids) <= 8)
        for teacher in ids:
            _check(isinstance(teacher, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,80}", teacher))
            teacher_slot = date, period, teacher
            _check(teacher_slot not in busy)
            busy.add(teacher_slot)


def _roster(response, school_id, member):
    if (not isinstance(response, dict) or response.get("contract") != "teacher-roster.v1"
            or response.get("schoolId") != school_id or response.get("memberId") != member or "error" in response):
        raise CheckError("FORBIDDEN", 403)
    data = response.get("data")
    if (not isinstance(data, dict) or type(data.get("revision")) is not int or not 0 <= data["revision"] <= 2147483646
            or not isinstance(data.get("teachers"), list) or len(data["teachers"]) > 300):
        raise CheckError("INVALID_RESPONSE", 502)
    seen, people = set(), {}
    for teacher in data["teachers"]:
        if (not isinstance(teacher, dict) or not isinstance(teacher.get("id"), str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", teacher["id"]) or teacher["id"] in seen
                or teacher.get("kind") not in ("vacancy", "person")):
            raise CheckError("INVALID_RESPONSE", 502)
        seen.add(teacher["id"])
        if teacher["kind"] == "person":
            start, end = teacher.get("from"), teacher.get("until")
            try:
                if start is not None:
                    day(start)
                if end is not None:
                    day(end)
                _check(start is None or end is None or start < end)
            except NeisError:
                raise CheckError("INVALID_RESPONSE", 502) from None
            people[teacher["id"]] = start, end
    return data["revision"], people


def _check_source(config, base, desk, people, rows):
    dates = protected(desk)
    working = _index(views(config, base, desk)[1])
    for date, group, period, subject, ids in rows:
        row = working.get((date, group, period))
        _current(date in dates and row and row[5:] == [subject, "수업·활동"])
        # 학교 명부 기준으로 배정한다. 계정 연결·기본표 등록 전의 기간도 보관할 수 있다.
        for teacher in ids:
            _check(teacher in people)
            start, end = people[teacher]
            _check((start is None or start <= date) and (end is None or date < end))


def _validate_versions(body):
    _check(all(type(body[k]) is int and 0 <= body[k] <= 999999999 for k in VERSIONS[:3]))
    _check(type(body["rosterRevision"]) is int and 0 <= body["rosterRevision"] <= 2147483646)


def _unpack(config, packed, scope, month, version):
    try:
        _check(isinstance(packed, dict) and set(packed) == {
            "contract", "scope", "month", "savedAt", "rows", "request", "digest", *VERSIONS})
        data = dict(packed)
        _check(data.pop("digest") == hash_value(data) and data["scope"] == scope and data["month"] == month
               and data["contract"] == CONTRACT and data["version"] == version and SHA256.fullmatch(data["request"]))
        _timestamp(data["savedAt"])
        _validate_versions(data)
        _rows(config, month, data["rows"])
        return data
    except (NeisError, KeyError, ValueError, TypeError, RecursionError, OverflowError):
        raise CheckError("INVALID_RESPONSE", 502) from None


def saved_days(client, config, school_id, member, body, verify):
    # 기본표 기간 연결은 마지막 날을 포함하지 않는다. 담당자·과목·미배정 내역은 돌려주지 않는다.
    _check(isinstance(body, dict) and set(body) == {"from", "until"})
    start, end = day(body["from"]), day(body["until"])
    _check(day(config["from"]) <= start < end and (end - day(config["to"])).days <= 1)
    school = school_key(school_id, config)
    months = sorted({d[:7] for d in _days(body["from"], body["until"]) if d < body["until"]})
    versions, dates = {}, set()
    for month in months:
        scope = hash_value([CONTRACT, school, month])
        version = versions[scope] = store.latest_version(client, scope)
        if version:
            raw = client.download(store.BUCKET, store._prefix(scope) + f"{version:09}.json", store.LIMIT)
            rows = _unpack(config, parse_json(raw), scope, month, version)["rows"]
            dates.update(r[0] for r in rows if body["from"] <= r[0] < body["until"])
    _current(all(store.latest_version(client, scope) == version for scope, version in versions.items()))
    verify()
    return {"data": {"contract": "desk.lesson-days.v1", "year": config["year"], "schoolId": school_id,
                     "memberId": member, **body, "days": sorted(dates)}}


def run(client, config, base, school_id, member, action, body, verify, roster):
    writing = action == "save_lesson_sheet"
    _check(action in ("lesson_sheet", "save_lesson_sheet") and isinstance(body, dict)
           and set(body) == ({"month", "rows", *VERSIONS} if writing else {"month"}))
    month = body["month"]
    _check(isinstance(month, str) and day(month + "-01").isoformat()[:7] == month
           and config["from"][:7] <= month <= config["to"][:7])
    if writing:
        _validate_versions(body)
        _rows(config, month, body["rows"])

    school = school_key(school_id, config)
    scope = hash_value([CONTRACT, school, month])
    version = store.latest_version(client, scope)

    def load(number):
        path = store._prefix(scope) + f"{number:09}.json"
        raw = client.download(store.BUCKET, path, store.LIMIT)
        return _unpack(config, parse_json(raw), scope, month, number)

    revision, people = _roster(roster(), school_id, member)
    data = load(version) if version else None
    if not writing and data is None:
        data = {"version": 0, "rows": [], "savedAt": None, "deskVersion": store.latest_version(client, school),
                "sharedVersion": shared.latest_version(client, school), "rosterRevision": revision}

    if writing:
        # 입력을 만든 원본의 판과 월별 수업안의 판을 독립적으로 검증한다.
        request = hash_value([scope, member, body])
        if body["version"] != version:
            _current(data is not None and body["version"] + 1 == version and request == data["request"])
        else:
            desk = store.load(client, config, school)
            _current(desk["version"] == body["deskVersion"] and revision == body["rosterRevision"])
            _check_source(config, base, desk, people, body["rows"])
            version += 1
            data = {**body, "version": version, "contract": CONTRACT, "scope": scope,
                    "request": request, "savedAt": stamp()}
            packed = {**data, "digest": hash_value(data)}
            _unpack(config, packed, scope, month, version)
            _check(len(json.dumps(packed, ensure_ascii=False).encode()) <= store.LIMIT)
            verify()
            _current(store.latest_version(client, school) == body["deskVersion"]
                     and shared.latest_version(client, school) == body["sharedVersion"]
                     and _roster(roster(), school_id, member) == (revision, people))
            try:
                store.append_checked(client, scope, version, packed)
            except CheckError as error:
                # 같은 요청이 동시에 도착해 저장 시각만 달라진 경우다. 이미 쓴 한 판만 돌려준다.
                if error.code != "CONFLICT" or store.latest_version(client, scope) != version:
                    raise
                data = load(version)
                _current(data["request"] == request)
    _current(store.latest_version(client, scope) == data["version"])
    verify()
    # 이전 수업안을 열 때 명부·학급표 등의 저장 당시 판을 유지한다. 재계산 여부는 관리실에서 판단한다.
    return {"data": {"contract": CONTRACT, "memberId": member, "schoolId": school_id, "year": config["year"],
                     "month": month, **{k: data[k] for k in (*VERSIONS, "savedAt", "rows")}}}
