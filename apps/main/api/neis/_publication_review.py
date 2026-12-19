"""공개 직전의 학급표와 승인·운영 수업 대조. 교사 정보는 응답과 저장본에 넣지 않는다."""
import json
import re
import unicodedata
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from _class_hours import ASSETS
from _hwpx_basic import CheckError
from _internal_timetable import _key
from _provider import day, hash_value


def _compact(value):
    return "".join(unicodedata.normalize("NFC", value).split())


_ALIASES = {_compact(k): _compact(v) for k, v in
            json.loads((ASSETS / "subject-aliases.json").read_text("utf-8")).items()}


def _subject(label):
    key = _compact(label)
    return _ALIASES.get(key, key)


def _require(value):
    if not value:
        raise CheckError("INVALID_RESPONSE", 502)


def _groups(roster, date):
    # 이름으로 학급을 추정하지 않는다. 해당일에 유효한 공식 학급과 기본표 하나만 쓴다.
    terms = {t["id"] for t in roster["terms"] if t["from"] <= date < t["until"]}
    ids, names = defaultdict(list), defaultdict(list)
    for item in roster["plans"]:
        plan = item["plan"]
        if (item["state"] != "published" or plan["termId"] not in terms
                or not plan["from"] <= date < plan["until"]):
            continue
        for group in plan["classes"]:
            name = f'{group["grade"]}-{group["number"]}'
            identity = group["officialId"] or group["id"]
            ids[identity].append((plan, group["id"], name))
            names[name].append(identity)
    return {i: rows[0] for i, rows in ids.items() if len(rows) == 1 and len(names[rows[0][2]]) == 1}


def _course(plan, group, label):
    clean = re.sub(r"\s+[1-9]\d*회$", "", unicodedata.normalize("NFC", label))
    subjects = {_subject(c["subject"]) for c in plan["courses"] if c["classId"] == group and (
        unicodedata.normalize("NFC", c["name"]) == clean or c["name"] == label
        or _subject(c["subject"]) == _subject(clean))}
    return next(iter(subjects)) if len(subjects) == 1 else ""


def _windows(start, end):
    # 수업별 이동 후보를 포함해도 응답 용량 안에 들도록 운영 대조와 같은 14일씩 읽는다.
    # 자정을 걸친 수업을 놓치지 않도록 양쪽 하루씩 겹치고 가운데 12일만 센다.
    first, last = day(start), day(end)
    while first <= last:
        until = min(first + timedelta(days=12), last + timedelta(days=1))
        yield first.isoformat(), until.isoformat()
        first = until


def _window(call, part):
    first, until = part
    params = {"p_from": (day(first) - timedelta(days=1)).isoformat(),
              "p_until": (day(until) + timedelta(days=1)).isoformat()}
    view = call("workhub_timetable_operations_get", "timetable-operations.v1", params)
    _require(view["from"] == params["p_from"] and view["until"] == params["p_until"]
             and view["canPublish"] is True and isinstance(view["lessons"], list)
             and isinstance(view["publications"], list))
    if not view["lessons"]:
        return view["timeZone"], []
    refs = call("workhub_timetable_operations_references", "timetable-operations.next.v1",
                {**params, "p_source_as_of": view["asOf"]})
    _require(all(view[key] == refs[key] for key in ("from", "until", "asOf")))
    by_id = {r["lessonId"]: r for r in refs["lessons"]}
    _require(len(by_id) == len(refs["lessons"]) == len(view["lessons"]))
    zone = ZoneInfo(view["timeZone"])
    entries = []
    for lesson in view["lessons"]:
        ref = by_id.pop(lesson["id"])
        if ref["version"] != lesson["version"]:
            raise CheckError("CONFLICT", 409)
        _require(lesson["state"] in ("scheduled", "performed", "cancelled") and ref["groups"]
                 and sorted(g["name"] for g in ref["groups"]) == sorted(lesson["groupNames"]))
        a, b = (datetime.fromisoformat(lesson["time"][k].replace("Z", "+00:00")) for k in ("startsAt", "endsAt"))
        _require(a.tzinfo and b.tzinfo and a < b)
        a, b = a.astimezone(zone), b.astimezone(zone)
        date = a.date().isoformat()
        if not first <= date < until:
            continue
        covered = any(p["from"] <= date < p["until"] for p in view["publications"])
        # 시각·요청 목록은 조회마다 달라진다. 수업 판과 배치만 재확인에 사용한다.
        entries.append((date, a, b, covered, lesson["id"], lesson["version"], lesson["state"],
                        lesson["label"], [g["id"] for g in ref["groups"]]))
    return view["timeZone"], entries


def _compare(call, scope, config, working, span, token):
    start, end = span
    roster = call("workhub_teacher_roster_get", "teacher-roster.v1", {})
    _require(type(roster["revision"]) is int and isinstance(roster["plans"], list)
             and isinstance(roster["terms"], list))
    sources = {_key(row): row for row in working if start <= row[0] <= end and row[6] != "학기 경계"}
    kinds = defaultdict(set)
    for row in working:
        if row[5]:
            kinds[row[2], _subject(row[5])].add(row[5])
    official = {_subject(v): v for v in [*config["subjects"], *config["aliases"].values()]}
    conflicts, dates, seen = {}, {}, set()
    active, cancelled, versions = defaultdict(list), set(), []
    unmatched = 0
    windows = list(_windows(start, end))
    with ThreadPoolExecutor(max_workers=min(3, len(windows))) as pool:
        results = list(pool.map(lambda part: _window(call, part), windows))
    _require(len({zone for zone, _ in results}) == 1)
    for _, entries in results:
        for date, a, b, covered, identity, version, state, label, group_ids in entries:
            _require(identity not in seen and type(version) is int)
            seen.add(identity)
            versions.append([identity, version, state, a.isoformat(), b.isoformat(), label, group_ids])
            if date not in dates:
                dates[date] = _groups(roster, date)
            for group_id in group_ids:
                match = dates[date].get(group_id)
                midnight = a.replace(hour=0, minute=0, second=0, microsecond=0)
                slots = [s for s in match[0]["slots"] if s["day"] == a.isoweekday()
                         and midnight + timedelta(minutes=s["start"]) == a
                         and midnight + timedelta(minutes=s["end"]) == b] if match else []
                if not covered or len(slots) != 1 or match[2] not in config["classes"]:
                    unmatched += int(state != "cancelled")
                    continue
                plan, group, name = match
                key = (date, name, slots[0]["period"])
                if state == "cancelled":
                    cancelled.add(key)
                else:
                    active[key].append(_course(plan, group, label))

    def planned(key):
        row = sources.get(key)
        return row[5] if row else ""

    def block(key, reason, actual):
        if key not in conflicts:
            conflicts[key] = [*key, sources[key][4] if key in sources else "", actual, reason]

    # 먼저 운영표에서 교환·이동·취소까지 대조한다. 취소한 옛 수업은 대체 수업과 중복 집계하지 않는다.
    matched = set()
    for key in set(active) | cancelled:
        if key in sources and sources[key][6] == "고사":
            continue
        live = active.get(key, [])
        if not live:
            if planned(key):
                block(key, "취소", "")
        elif len(live) > 1:
            block(key, "중복 배치", "")
        elif not live[0] or live[0] not in official or len(kinds[key[1], live[0]]) > 1:
            block(key, "교과 미확인", "")
        elif _subject(planned(key)) != live[0]:
            block(key, "운영표", official[live[0]])
        else:
            matched.add(key)

    # 보강은 학급표의 빈칸이나 제3의 교과로 바뀐 경우도 검사한다. 다른 날짜의 과거 판은 덮어쓰지 않는다.
    approvals = call("workhub_timetable_course_hours", "timetable-interventions.v1", {"p_year": config["year"]})
    _require(approvals["year"] == config["year"] and isinstance(approvals["rows"], list)
             and type(approvals["conflicts"]) is int and approvals["conflicts"] >= 0)
    accepted = {}
    for item in approvals["rows"]:
        key = (item["date"], item["className"], item["period"])
        _require(day(key[0]) and isinstance(key[1], str) and type(key[2]) is int and 1 <= key[2] <= 20
                 and isinstance(item["to"], str) and item["to"].strip() and len(item["to"]) <= 200)
        if not start <= key[0] <= end:
            continue
        if key in accepted:
            conflicts.pop(key, None)
            block(key, "중복 승인", "")
        elif (_subject(planned(key)) != _subject(item["to"]) or not sources.get(key)
              or sources[key][6] != "수업·활동" or
              (planned(key) != item["to"] and len(kinds[key[1], _subject(item["to"])]) > 1)):
            if key in conflicts and conflicts[key][-1] == "운영표" and _subject(conflicts[key][4]) == _subject(item["to"]):
                del conflicts[key]
            block(key, "승인 보강", item["to"])
        accepted[key] = item["to"]
    if seen and call("workhub_teacher_roster_get", "teacher-roster.v1", {})["revision"] != roster["revision"]:
        raise CheckError("CONFLICT", 409)

    unlinked = sum(1 for key, row in sources.items() if row[6] == "수업·활동" and row[5]
                   and key not in active and key not in cancelled and key not in accepted)
    # TA1은 후속 변경된 과거 판의 연간 건수만 제공한다. 선택 기간의 확정 충돌과 구분한다.
    review = {"contract": "desk.publication-check.v1", "from": start, "to": end,
              "conflicts": [conflicts[k] for k in sorted(conflicts)], "matched": len(matched),
              "unlinked": unlinked, "unmatched": unmatched, "superseded": approvals["conflicts"]}
    review["reviewToken"] = None if conflicts else hash_value([
        token, scope, span, roster["revision"], sorted(versions), sorted(accepted.items()), review])
    return review


def review_publication(read, scope, config, working, span, token):
    def call(name, contract, params):
        value = read(name, params)
        _require(isinstance(value, dict) and value.get("contract") == contract
                 and value.get("memberId") == scope["memberId"] and value.get("schoolId") == scope["schoolId"])
        if "error" in value:
            code = value["error"]["code"]
            if code in ("CONFLICT", "FORBIDDEN", "NOT_READY"):
                raise CheckError(code, 403 if code == "FORBIDDEN" else 409)
            raise CheckError("QUERY_FAILED", 502)
        _require(isinstance(value.get("data"), dict))
        return value["data"]

    try:
        return _compare(call, scope, config, working, span, token)
    except (KeyError, IndexError, TypeError, AttributeError, ValueError, OverflowError):
        raise CheckError("INVALID_RESPONSE", 502) from None
