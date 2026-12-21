"""비공개 승인 원장과 날짜별 실반영. 월별 저장안 전체를 서버에서 재구성한 후에만 전달한다."""
from collections import Counter
from datetime import datetime, timedelta
from secrets import token_hex
from zoneinfo import ZoneInfo

import _internal_store as store
import _lesson_sheet as sheet
import _shared_desk as shared
from _desk_state import stamp, views, _timestamp
from _hwpx_basic import CheckError, SHA256, parse_json
from _internal_timetable import _check, school_key
from _lesson_sheet import _current
from _provider import day, hash_value
from _publication_review import _require, _subject, _times, _windows

CONTRACT = "desk.approval.v1"
ACTIONS = ("dated_latest", "dated_review", "approve_dated", "apply_dated", "dated_result")


def _today():
    return datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()


def _covers(row, date):
    return row["from"] <= date and (row["until"] is None or date < row["until"])


def _dates(month, dates):
    _check(isinstance(dates, list) and 1 <= len(dates) <= 31
           and all(isinstance(d, str) and d[:7] == month and day(d).isoformat() == d for d in dates)
           and sorted(set(dates)) == dates)


def _blocked(call, dates, year):
    blocked = {d: set() for d in dates}

    def protect(lesson, reason):
        a, b = _times(lesson, zone)
        for date in dates:
            if a.date() <= day(date) <= (b - timedelta(microseconds=1)).date():
                blocked[date].add(reason)

    for first, until in _windows(dates[0], dates[-1]):
        if not any(first <= d < until for d in dates):
            continue
        args = {"p_from": (day(first)-timedelta(days=1)).isoformat(),
                "p_until": (day(until)+timedelta(days=1)).isoformat()}
        view = call("workhub_timetable_operations_get", "timetable-operations.v1", args)
        _require(view["from"] == args["p_from"] and view["until"] == args["p_until"]
                 and view["timeZone"] == "Asia/Seoul" and isinstance(view["requests"], list)
                 and isinstance(view["lessons"], list))
        if view.get("canPublish") is not True:
            raise CheckError("FORBIDDEN", 403)
        zone = ZoneInfo(view["timeZone"])
        for publication in view["publications"]:
            for date in dates:
                if _covers(publication, date):
                    blocked[date].add("기존 운영 기간")
        for lesson in view["lessons"]:
            protect(lesson, "기존 운영")
        for request in view["requests"]:
            if request["state"] in ("awaiting_consent", "awaiting_approval"):
                for change in request["changes"]:
                    if change.get("before"):
                        protect(change["before"], "교환 대기")
                    protect(change["after"], "교환 대기")

    fixes = call("workhub_timetable_course_hours", "timetable-interventions.v1", {"p_year": year})
    _require(fixes["year"] == year and isinstance(fixes["rows"], list) and type(fixes["conflicts"]) is int)
    _current(fixes["conflicts"] == 0)
    for item in fixes["rows"]:
        if item["date"] in blocked:
            blocked[item["date"]].add("승인 보강")
    return blocked


def _resolve(date, rows, roster, blocked):
    # 명부상의 임시 담당과 공동 담당은 비공개 승인까지 허용한다.
    # 실제 수업은 소속과 담당 수업이 당일 하나로 정해지는 경우만 넘긴다.
    plans = [p for p in roster["plans"] if p["state"] == "published" and _covers(p["plan"], date)
             and any(t["id"] == p["plan"]["termId"] and _covers(t, date) for t in roster["terms"])]
    plan = plans[0]["plan"] if len(plans) == 1 else None
    private = sorted(blocked)
    if date <= _today():
        private.append("오늘·과거")
    issues, lessons, busy = Counter(), [], set()
    if not plan:
        issues["기본표 중복" if plans else "기본표 기간 밖"] = len(rows)
    weekday = day(date).isoweekday()
    for _, group, period, subject, ids in rows:
        if not ids:
            issues["담당 미배정"] += 1
            continue
        if len(ids) > 1:
            issues["공동 담당"] += 1
        for teacher in ids:
            members = [link["memberId"] for link in roster["links"]
                       if link["teacherId"] == teacher and _covers(link, date)
                       and any(m["id"] == link["memberId"] and _covers(m, date) for m in roster["members"])]
            if len(members) != 1:
                issues["소속 확인"] += 1
            elif (members[0], period) in busy:
                issues["교사 중복"] += 1
            else:
                busy.add((members[0], period))
        if not plan or len(ids) != 1:
            continue
        if sum(s["day"] == weekday and s["period"] == period for s in plan["slots"]) != 1:
            issues["교시 확인"] += 1
            continue
        classes = [c["id"] for c in plan["classes"] if f'{c["grade"]}-{c["number"]}' == group]
        courses = [c for c in plan["courses"] if c["classId"] in classes and c["teacherId"] == ids[0]
                   and _subject(c["subject"]) == _subject(subject)]
        if len(classes) != 1 or len(courses) != 1:
            issues["담당 수업 확인"] += 1
            continue
        lessons.append([classes[0], period, courses[0]["id"], ids[0]])

    can_approve = not private and "담당 미배정" not in issues and "교사 중복" not in issues
    item = {"date": date, "count": len(rows), "canApprove": can_approve,
            "reasons": private + [f"{k} {n}" for k, n in issues.items()]}
    if not can_approve or issues:
        return item, None
    _require(len(rows) == len(lessons) > 0)
    return item, {"date": date, "planId": plan["id"], "planVersion": plans[0]["version"], "lessons": lessons}


def _load(client, scope, month, number):
    if not number:
        return None
    path = store._prefix(scope) + f"{number:09}.json"
    data = parse_json(client.download(store.BUCKET, path, store.LIMIT))
    _require(isinstance(data, dict) and data.pop("digest", None) == hash_value(data)
             and data.get("scope") == scope and data["number"] == number
             and data["month"] == month and data["contract"] == CONTRACT
             and SHA256.fullmatch(data["key"]) and SHA256.fullmatch(data["transaction"])
             and type(data["version"]) is int)
    _dates(month, data["dates"])
    _timestamp(data["approvedAt"])
    return data


def _ready(client):
    # 설치 전에도 비공개 승인은 사용할 수 있다. 준비 상태를 확인할 수 없으면 운영 반영은 닫는다.
    try:
        return client.server_rpc("workhub_timetable_dated_ready", {}) == {"ready": True}
    except CheckError:
        return False


def _receipt(read, member, school, record, recover):
    # 클라이언트에 반환하는 승인 번호와 서버에서만 쓰는 실행 키를 분리한다.
    view = read("workhub_timetable_dated_commit", {"p_member_id": member, "p_key": record["transaction"],
                                                  "p_recover_only": recover})
    _require(isinstance(view, dict) and view.get("contract") == "timetable-dated.v1"
             and view.get("memberId") == member and view.get("schoolId") == school)
    if "error" in view:
        code = view["error"]["code"]
        if recover and code == "NOT_FOUND":
            return None
        if code in ("FORBIDDEN", "INACTIVE_MEMBERSHIP"):
            raise CheckError("FORBIDDEN", 403)
        if code in ("CONFLICT", "INVALID_INPUT", "NOT_READY", "IDEMPOTENCY_CONFLICT"):
            raise CheckError("CONFLICT", 409)
        raise CheckError("RESULT_UNKNOWN", 503)
    data = view["data"]
    _require(data["key"] == record["transaction"] and data["days"] == len(record["dates"])
             and data["lessons"] == record["count"] and isinstance(data["recordedAt"], str))
    return {k: data[k] for k in ("days", "lessons", "recordedAt")}


def run(client, config, base, school_id, member, action, body, verify, read):
    try:
        return _run(client, config, base, school_id, member, action, body, verify, read)
    except (ValueError, TypeError, KeyError, OverflowError, IndexError):
        raise CheckError("INVALID_RESPONSE", 502) from None


def _run(client, config, base, school_id, member, action, body, verify, read):
    _check(isinstance(action, str) and action in ACTIONS and isinstance(body, dict))
    fields = {"month"}
    if action == "dated_result":
        fields.update(("number", "key"))
    elif action != "dated_latest":
        fields.update(("version", "dates"))
        if action != "dated_review":
            fields.add("token")
        if action == "apply_dated":
            fields.update(("key", "confirmVisible"))
            _check(body.get("confirmVisible") is True)
    _check(set(body) == fields)
    month = body["month"]
    _check(isinstance(month, str) and day(month+"-01").isoformat()[:7] == month
           and config["from"][:7] <= month <= config["to"][:7])
    school = school_key(school_id, config)
    scope = hash_value([CONTRACT, school, month])
    number = store.latest_version(client, scope)

    def finish(record, **details):
        verify()
        summary = {k: record[k] for k in ("number", "key", "dates", "version", "count", "approvedAt")} if record else None
        return {"data": {"contract": CONTRACT, "month": month, "memberId": member, "schoolId": school_id,
                         "approval": summary, **details}}

    if action == "dated_result":
        _check(type(body["number"]) is int and 1 <= body["number"] <= number)
        record = _load(client, scope, month, body["number"])
        _check(body["key"] == record["key"])
        return finish(record, receipt=_receipt(read, member, school_id, record, True))

    latest = _load(client, scope, month, number)
    if action == "dated_latest":
        return finish(latest)

    version, dates = body["version"], body["dates"]
    _dates(month, dates)
    _check(type(version) is int and 1 <= version <= 999999999)

    def roster():
        return read("workhub_teacher_roster_get", {"p_member_id": member})

    def call(name, contract, params):
        response = read(name, {**params, "p_member_id": member})
        _require(isinstance(response, dict) and response.get("memberId") == member
                 and response.get("schoolId") == school_id and response.get("contract") == contract
                 and "error" not in response and isinstance(response.get("data"), dict))
        return response["data"]

    snapshot = roster()
    revision, people = sheet._roster(snapshot, school_id, member)
    saved = sheet.run(client, config, base, school_id, member, "lesson_sheet",
                      {"month": month}, lambda: None, lambda: snapshot)["data"]
    desk = store.load(client, config, school)
    _current(version == saved["version"] and desk["version"] == saved["deskVersion"]
             and revision == saved["rosterRevision"] and shared.latest_version(client, school) == saved["sharedVersion"])
    rows = [r for r in saved["rows"] if r[0] in dates]
    sheet._check_source(config, base, desk, people, rows)
    expected = {(d, g, p, s) for d, _, g, p, _, s, kind in views(config, base, desk)[1]
                if d in dates and s and kind == "수업·활동"}
    _current({tuple(r[:4]) for r in rows} == expected and {r[0] for r in rows} == set(dates))
    blocked = _blocked(call, dates, config["year"])
    checks, payloads = zip(*(_resolve(d, [r for r in rows if r[0] == d], snapshot["data"], blocked[d]) for d in dates))
    payload = {"rosterRevision": revision, "days": list(payloads)}
    # 승인과 실반영 사이에 선택일·담당·원본·운영 상태 중 하나라도 달라지면 다시 검토한다.
    basis = hash_value([scope, version, dates, rows, checks, payload, saved["deskVersion"], saved["sharedVersion"]])
    token = hash_value([basis, member, number])
    approved = latest is not None and latest["basis"] == basis
    can_approve = all(c["canApprove"] for c in checks)
    eligible = can_approve and all(payloads)
    is_ready = _ready(client) if eligible else False

    def recheck(n):
        verify()
        _current(store.latest_version(client, scope) == n and store.latest_version(client, school) == desk["version"]
                 and shared.latest_version(client, school) == saved["sharedVersion"]
                 and store.latest_version(client, hash_value([sheet.CONTRACT, school, month])) == version
                 and _current_roster(roster(), school_id, member) == snapshot["data"]
                 and dates[0] > _today())

    if action == "approve_dated":
        _current(can_approve and (body["token"] == token or
                 (approved and body["token"] == hash_value([basis, member, number-1]))))
        recheck(number)
        if not approved:
            number += 1
            latest = {"contract": CONTRACT, "number": number, "scope": scope, "month": month, "dates": dates,
                      "version": version, "basis": basis, "approvedAt": stamp(), "count": len(rows),
                      "actor": hash_value([school, member]), "key": hash_value([basis, number]),
                      "transaction": token_hex(32)}
            store.append_checked(client, scope, number, {**latest, "digest": hash_value(latest)})
            approved = True
            token = hash_value([basis, member, number])
    if action == "apply_dated":
        _current(is_ready and approved and body["token"] == token and body["key"] == latest["key"])
        recheck(number)
        staged = client.server_rpc("workhub_timetable_dated_stage", {
            "p_school_id": school_id, "p_member_id": member, "p_key": latest["transaction"], "p_payload": payload})
        _current(staged == {"key": latest["transaction"], "ready": True})
        recheck(number)
        receipt = _receipt(read, member, school_id, latest, False)
        return finish(latest, receipt=receipt)
    _current(store.latest_version(client, scope) == number)
    return finish(latest, checks=list(checks), token=token, approved=approved, ready=is_ready)


def _current_roster(response, school, member):
    sheet._roster(response, school, member)
    return response["data"]
