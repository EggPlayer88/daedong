"""학교별 나이스 갱신과 선택 반영. 공개 화면은 관리실 사본과 독립된 판을 읽는다."""
import hmac
import re
from datetime import datetime

from _provider import day, hash_value, NeisError
from _hwpx_basic import CheckError
from _internal_timetable import _check, _key, _index, _days, _term, _category, school_key
from _desk_state import fields, views, stamp, next_revision, _slot, ranges, differences, publication_changes
from _internal_store import load, append


def _span(config, body):
    a, b = body["from"], body["to"]
    _check(day(config["from"]) <= day(a) <= day(b) <= day(config["to"]))
    return a, b


def _raw(row):
    return row[4] if row else ""


def _periods(config, items, start, end):
    groups = {}
    for row in items:
        _check(isinstance(row, dict) and type(row.get("grade")) is int
               and isinstance(row.get("className"), str) and re.fullmatch(r"0*[1-9]\d?", row["className"])
               and row.get("session") == "주간" and type(row.get("semester")) is int)
        group = str(row["grade"]) + "-" + str(int(row["className"]))
        key = (row.get("date"), group, row.get("period"))
        _slot(config, key)
        _check(start <= key[0] <= end)
        raw = row.get("subject")
        _check(isinstance(raw, str))
        _category(config, raw, False)
        # 학기 전환일에 1학기의 방학 표시와 2학기 시간표가 함께 공개되는 경우가 있다.
        if key[0] == config["termChange"] and row["semester"] == 1 and raw == "여름방학":
            continue
        _check(row["semester"] == _term(config, key[0]))
        date_rows = groups.setdefault(key[0], {})
        _check(key not in date_rows or date_rows[key] == raw)
        date_rows[key] = raw
    return groups


def receive(client, config, base, school_id, start, end, items, fetched_at, before_save=None):
    # 빈 응답이나 일부 반만 도착한 날로 기존 자료를 지우지 않는다.
    if not items:
        return "empty"
    _check(isinstance(items, list) and isinstance(fetched_at, str))
    moment = datetime.fromisoformat(fetched_at.replace("Z", "+00:00"))
    _check(moment.tzinfo is not None)
    days = _periods(config, items, start, end)
    if not days:
        return "empty"
    school = school_key(school_id, config)
    state = load(client, config, school)
    candidate = next_revision(config, state, school, "나이스")
    desk = fields(candidate)
    source = _index(base)
    previous = _index(views(config, base, state)[0])
    incomplete = False
    updated = False
    for d, rows in days.items():
        last = desk["received"].get(d)
        if last and datetime.fromisoformat(last.replace("Z", "+00:00")) >= moment:
            continue
        if {k[1] for k in rows} != set(config["classes"]):
            incomplete = True
            continue
        for group in config["classes"]:
            for period in range(1, config["periods"] + 1):
                key = (d, group, period)
                slot = _slot(config, key)
                raw = rows.get(key, "")
                row = source.get(key)
                if row and row[6] == "고사" and row[4] != raw:
                    incomplete = True
                if raw == _raw(row):
                    desk["api"].pop(slot, None)
                else:
                    desk["api"][slot] = raw
                if raw != _raw(previous.get(key)):
                    desk["kept"].pop(slot, None)
        desk["received"][d] = fetched_at
        updated = True
    if updated:
        if before_save:
            before_save()
        append(client, config, candidate)
    return "kept" if incomplete else "updated" if updated else "recent"


def _token(state, member, school, base):
    return hash_value(["desk.v1", school, member, state["version"], state, base])


def _writable(row):
    return not row or row[6] == "수업·활동"


def _subjects(config):
    return sorted(set(config["subjects"]) | set(config["aliases"]))


def _apply(config, candidate, data, working, changes):
    decisions, edits = data["decisions"], data["edits"]
    _check(isinstance(decisions, list) and isinstance(edits, list) and bool(decisions) != bool(edits)
           and len(decisions) <= 1000 and len(edits) <= 2)
    desk = fields(candidate)
    pending = {tuple(c[:3]): c[3:] for c in changes}
    by_key = _index(working)
    seen = set()
    for change in decisions or edits:
        _check(isinstance(change, list) and len(change) == 4 and isinstance(change[3], str))
        key, value = tuple(change[:3]), change[3]
        slot = _slot(config, key)
        _check(slot not in seen)
        seen.add(slot)
        if decisions:
            _check(key in pending and value in ("keep", "api"))
            _, api, _, allowed = pending[key]
            if value == "api":
                _check(allowed)
                # 한 번 승인한 API 값도 이후 갱신에서 바뀌면 다시 묻는다.
                desk["manual"][slot] = api
            desk["kept"][slot] = api
        else:
            old = by_key.get(key)
            _check(value == "" or value in _subjects(config))
            _check(_writable(old) and _raw(old) != value)
            # 임의 편집은 학급의 같은 날짜에 수업이 가능한 경우에만 허용한다.
            same_day = [r for r in working if r[0] == key[0] and r[2] == key[1]]
            _check(not any(r[6] == "휴업·방학" for r in same_day))
            _check(any(r[6] == "수업·활동" for r in same_day))
            desk["manual"][slot] = value
            desk["kept"].pop(slot, None)
    if len(edits) == 2:
        a, b = edits
        _check(a[1] == b[1] and a[3] and b[3] and a[3] == _raw(by_key.get(tuple(b[:3])))
               and b[3] == _raw(by_key.get(tuple(a[:3]))))
    return len(seen)


def _publish(config, candidate, data, working):
    start, end = _span(config, data)
    selected = set(_days(start, end))
    desk = fields(candidate)
    entries = {_slot(config, _key(r)): [r[4], r[6]] for r in working if r[0] in selected}
    _check(entries and any(v[1] in ("수업·활동", "고사") for v in entries.values()))
    # 한 번 승인한 기간은 새 기간과 겹치는 부분만 교체한다. 이후 입력·동기화는 사본을 건드리지 않는다.
    old = desk["released"]
    for d in selected & set(desk["dates"]):
        for c in config["classes"]:
            for p in range(1, config["periods"] + 1):
                old.pop(_slot(config, (d, c, p)), None)
    old.update(entries)
    desk.update(dates=sorted(selected | set(desk["dates"])), publishedAt=stamp())
    return len(entries)


def run(client, config, base, school_id, member, action, body, verify, sync):
    _check(isinstance(body, dict) and isinstance(action, str))
    shape = {"inspect": {"from","to"}, "refresh": {"from","to"},
             "apply": {"token","decisions","edits"}, "publish": {"token","from","to"}}
    _check(action in shape and set(body) == shape[action])
    school = school_key(school_id, config)
    status = "none"
    if action in ("refresh", "inspect"):
        a, b = _span(config, body)
        if action == "refresh":
            status = sync(a, b)
    state = load(client, config, school)
    latest, working = views(config, base, state)
    changes = differences(config, state, latest, working)
    token = _token(state, member, school, base)
    scope = {"schoolId": school_id, "memberId": member, "year": config["year"]}
    desk = fields(state)
    if action in ("refresh", "inspect"):
        verify()
        times = [t for d,t in desk["received"].items() if a <= d <= b]
        return {"data": {**scope, "contract": "desk.v1", "from": a, "to": b, "token": token,
                "version": state["version"], "fetchedAt": max(times, default=None), "refreshStatus": status,
                "publishedAt": desk["publishedAt"], "published": ranges(desk["dates"]),
                "publicationChanges": publication_changes(config, state, working),
                "approvedCount": len(desk["released"]), "subjects": _subjects(config), "changes": changes}}
    _check(isinstance(body["token"], str) and re.fullmatch("[0-9a-f]{64}", body["token"]))
    if not hmac.compare_digest(token, body["token"]):
        raise CheckError("CONFLICT", 409)
    candidate = next_revision(config, state, school, member)
    if action == "apply":
        count = _apply(config, candidate, body, working, changes)
        _check(any(r[5] for r in views(config, base, candidate)[1]))
    else:
        count = _publish(config, candidate, body, working)
    verify()
    append(client, config, candidate)
    verify()
    return {"data": {**scope, "contract": "desk.receipt.v1", "version": candidate["version"],
                     "action": action, "count": count}}
