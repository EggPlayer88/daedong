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
from _internal_timetable import _category, _key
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


def _times(lesson, zone):
    a, b = (datetime.fromisoformat(lesson["time"][k].replace("Z", "+00:00")) for k in ("startsAt", "endsAt"))
    _require(a.tzinfo and b.tzinfo and a < b)
    return a.astimezone(zone), b.astimezone(zone)


def _moves(view, zone, first, until):
    # 맞교환과 연쇄 교환도 각 수업의 출발·도착 이력이다. 앞뒤 구간에 걸쳐 보이는
    # 요청은 수업별로 출발일을 맡은 구간에서만 읽어 중복을 피한다.
    for request in view["requests"]:
        if request["state"] != "applied" or request["kind"] not in ("move", "swap", "chain"):
            continue
        changes = request["changes"]
        _require(isinstance(changes, list) and len(changes) in {"move": (1,), "swap": (2,), "chain": (3, 4)}[request["kind"]])
        yield from _legs(changes, view, zone, first, until)


def _legs(changes, view, zone, first, until):
    for change in changes:
        before, after = change["before"], change["after"]
        a, b = _times(before, zone)
        date = a.date().isoformat()
        if not first <= date < until or not any(p["from"] <= date < p["until"] for p in view["publications"]):
            continue
        c, d = _times(after, zone)
        _require(isinstance(after["id"], str) and after["id"] and before["id"] == after["id"]
                 and isinstance(after["label"], str) and after["label"] and before["label"] == after["label"]
                 and before["state"] == after["state"] == "scheduled"
                 and isinstance(after["groupNames"], list) and before["groupNames"] == after["groupNames"]
                 and type(before["version"]) is int and type(after["version"]) is int
                 and after["version"] == before["version"] + 1 > 1 and b - a == d - c and a != c
                 and a.isocalendar()[:2] == c.isocalendar()[:2])
        if len(after["groupNames"]) == 1:
            yield (a, b, after["id"], after["version"], c, d, after["label"], after["groupNames"][0])


def _window(call, part):
    first, until = part
    params = {"p_from": (day(first) - timedelta(days=1)).isoformat(),
              "p_until": (day(until) + timedelta(days=1)).isoformat()}
    view = call("workhub_timetable_operations_get", "timetable-operations.v1", params)
    _require(view["from"] == params["p_from"] and view["until"] == params["p_until"]
             and view["canPublish"] is True and isinstance(view["lessons"], list)
             and isinstance(view["publications"], list) and isinstance(view["requests"], list))
    zone = ZoneInfo(view["timeZone"])
    moves = list(_moves(view, zone, first, until))
    if not view["lessons"]:
        return view["timeZone"], [], moves, {}
    refs = call("workhub_timetable_operations_references", "timetable-operations.next.v1",
                {**params, "p_source_as_of": view["asOf"]})
    _require(all(view[key] == refs[key] for key in ("from", "until", "asOf")))
    by_id = {r["lessonId"]: r for r in refs["lessons"]}
    _require(len(by_id) == len(refs["lessons"]) == len(view["lessons"]))
    # 도착일을 포함한 조회에는 그 이동 요청도 들어 있다. 일반 수업까지 두 번 보관하지 않는다.
    moved = {change["after"]["id"] for r in view["requests"]
             if r["kind"] in ("move", "swap", "chain") and r["state"] == "applied"
             for change in r["changes"]}
    entries, positions = [], {}
    for lesson in view["lessons"]:
        ref = by_id.pop(lesson["id"])
        if ref["version"] != lesson["version"]:
            raise CheckError("CONFLICT", 409)
        _require(type(lesson["version"]) is int and lesson["state"] in ("scheduled", "performed", "cancelled") and ref["groups"]
                 and sorted(g["name"] for g in ref["groups"]) == sorted(lesson["groupNames"]))
        a, b = _times(lesson, zone)
        date = a.date().isoformat()
        covered = any(p["from"] <= date < p["until"] for p in view["publications"])
        # 앞뒤 하루도 이동 결과의 최신 판을 확인하는 데만 쓰고, 교시·시수는 중복 집계하지 않는다.
        if lesson["id"] in moved and covered and lesson["state"] != "cancelled" and len(ref["groups"]) == 1:
            # 공개 조건만 갱신한 경우 서버가 검증한 교환 판을 쓰되, 최종 확인에는 현재 판도 묶는다.
            rules = view.get("exchangeRules", {})
            _require(isinstance(rules, dict))
            rule = rules.get(lesson["id"], {})
            _require(isinstance(rule, dict))
            linked = rule.get("exchangeVersion", lesson["version"])
            if "exchangeVersion" in rule:
                _require(type(linked) is int and 2 <= linked < lesson["version"])
            positions[lesson["id"]] = (linked, a, b, lesson["label"], lesson["groupNames"][0], lesson["version"],
                                        ref["groups"][0]["id"])
        if not first <= date < until:
            continue
        # 시각·요청 목록은 조회마다 달라진다. 수업 판과 배치만 재확인에 사용한다.
        entries.append((date, a, b, covered, lesson["id"], lesson["version"], lesson["state"],
                        lesson["label"], [g["id"] for g in ref["groups"]]))
    return view["timeZone"], entries, moves, positions


def _departures(call, results, start, end):
    # 날짜 범위 밖에서 다시 옮긴 수업은 최초 목적지에 없을 수 있다. 이동은 같은
    # 주 안에서만 허용하므로 판이 이어지지 않는 양 끝 주만 최대 두 번 더 읽는다.
    moves, current = {}, {}

    def collect(window):
        zone, _, changes, positions = window
        _require(zone == results[0][0])
        for change in changes:
            key = change[2:4]  # 수업 ID와 이동 직후 판
            if moves.setdefault(key, change) != change:
                raise CheckError("CONFLICT", 409)
        for identity, row in positions.items():
            if current.setdefault(identity, row) != row:
                raise CheckError("CONFLICT", 409)

    for window in results:
        collect(window)
    if not moves:
        return
    weeks = set()
    for a, _, identity, version, c, d, label, name in moves.values():
        if (identity, version + 1) in moves or current.get(identity, ())[:5] == (version, c, d, label, name):
            continue
        monday = a.date() - timedelta(days=a.weekday())
        if monday < day(start) or monday + timedelta(days=6) > day(end):
            weeks.add(monday)
    for monday in sorted(weeks):
        collect(_window(call, (monday.isoformat(), (monday + timedelta(days=7)).isoformat())))

    # 최종 이동은 반드시 현재 판과 일치해야 한다. 그 전의 이동은 사이에 조건만
    # 다시 공개해 판 번호가 건너뛸 수 있으므로 시각·학급·라벨이 이어질 때만 추적한다.
    # 원래 위치에 돌아온 수업은 active가 보호한다.
    history = defaultdict(list)
    for identity, version in moves:
        history[identity].append(version)
    for identity, versions in history.items():
        row = current.get(identity)
        if not row or row[0] != max(versions):
            continue
        _, end_a, end_b, label, name, live_version, group_id = row
        target = end_a, end_b
        for version in sorted(versions, reverse=True):
            a, b, _, _, c, d, text, group = moves[identity, version]
            if (c, d) != target or (text, group) != (label, name):
                break
            if start <= a.date().isoformat() <= end:
                proof = [identity, version, live_version, c.isoformat(), d.isoformat(),
                         end_a.isoformat(), end_b.isoformat()]
                yield a, b, group_id, label, end_a, end_b, proof
            target = a, b


def _short_days(config, sources, previous, covered, groups_on):
    # 기공개 학급은 실제 공개 교시를 우선한다. 단축을 확인한 날을 다시 경고하지 않는다.
    was, now = defaultdict(set), defaultdict(set)
    for date, group, period in previous:
        was[date, group].add(period)
    for (date, group, period), row in sources.items():
        if row[6] in ("수업·활동", "고사"):
            now[date, group].add(period)

    # 슬롯은 학교의 운영 가능 시간이다. 실제 기본표에 배치된 수업만 학급별로 센다.
    plans = {}
    def expected(plan, group, weekday):
        if id(plan) not in plans:
            placed = defaultdict(set)
            if plan.get("lessons"):
                slots = {s["id"]: s for s in plan["slots"]}
                classes = {c["id"]: c["classId"] for c in plan["courses"]}
                for lesson in plan["lessons"]:
                    slot = slots[lesson["slotId"]]
                    period = slot["period"]
                    _require(type(period) is int and 1 <= period <= config["periods"])
                    placed[classes[lesson["courseId"]], slot["day"]].add(period)
            plans[id(plan)] = placed
        return plans[id(plan)].get((group, weekday), set())

    by_date = {}
    short = []
    for date, group in sorted(now):
        baseline = was.get((date, group))
        if not baseline:
            if date not in by_date:
                by_date[date] = {name: expected(plan, group_id, day(date).isoweekday())
                                 for plan, group_id, name in groups_on(date).values()}
            baseline = by_date[date].get(group)
        if not baseline:
            # 기본표 연결 전에는 같은 학년의 다른 반 모두가 공통으로 수업하는 교시만
            # 별도 확인한다. 이 비교로 없는 수업을 만들거나 단축을 임의 확정하지 않는다.
            peers = [now[date, other] for other in config["classes"]
                     if other != group and other.split("-")[0] == group.split("-")[0] and (date, other) in now]
            baseline = set.intersection(*peers) if peers else set()
        missing = [p for p in sorted(baseline)
                   if (date, group, p) not in sources and (date, group, p) not in covered]
        if missing:
            short.append([date, group, missing])
    return short


def _compare(call, scope, config, working, span, token, previous):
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
    unplaced = defaultdict(list)
    unmatched = 0
    # 도착일만 다시 공개해도 같은 주의 기공개 출발 칸이 남는지 확인한다.
    # 앞뒤로 실제 공개한 날짜까지만 읽고 검토·공개 건수에는 포함하지 않는다.
    monday = (day(start) - timedelta(days=day(start).weekday())).isoformat()
    sunday = (day(end) + timedelta(days=6 - day(end).weekday())).isoformat()
    outside = {date for date, _, _ in previous if monday <= date < start or end < date <= sunday}
    first, last = min(outside | {start}), max(outside | {end})
    others = defaultdict(set)
    windows = list(_windows(first, last))
    with ThreadPoolExecutor(max_workers=min(3, len(windows))) as pool:
        results = list(pool.map(lambda part: _window(call, part), windows))
    _require(len({zone for zone, *_ in results}) == 1)

    def groups_on(date):
        if date not in dates:
            dates[date] = _groups(roster, date)
        return dates[date]

    def identify(date, a, b, group_id):
        match = groups_on(date).get(group_id)
        if not match or match[2] not in config["classes"]:
            return None
        midnight = a.replace(hour=0, minute=0, second=0, microsecond=0)
        slots = [s for s in match[0]["slots"] if s["day"] == a.isoweekday()
                 and midnight + timedelta(minutes=s["start"]) == a
                 and midnight + timedelta(minutes=s["end"]) == b]
        if len(slots) == 1:
            return (date, match[2], slots[0]["period"]), match[0], match[1]

    for _, entries, _, _ in results:
        for date, a, b, covered, identity, version, state, label, group_ids in entries:
            _require(identity not in seen)
            seen.add(identity)
            versions.append([identity, version, state, a.isoformat(), b.isoformat(), label, group_ids])
            for group_id in group_ids:
                match = identify(date, a, b, group_id) if covered else None
                if not start <= date <= end:
                    if match and state != "cancelled":
                        key, plan, group = match
                        others[key].add(_course(plan, group, label))
                    continue
                if not match:
                    if state != "cancelled":
                        unmatched += 1
                        unplaced[date, group_id].append((a, b))
                    continue
                key, plan, group = match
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
    # 지필고사는 확정 교과를 보존한다. 운영표와 다른 교시만 별도 확인 대상으로 보낸다.
    exams = []
    for key, row in sorted(sources.items()):
        if row[6] != "고사":
            continue
        live = active.get(key, [])
        actual = ""
        if not planned(key):
            reason = "고사 과목 미확인"
        elif not live and key in cancelled:
            reason = "운영 취소"
        elif len(live) > 1:
            reason = "중복 배치"
        elif live and (not live[0] or live[0] not in official or len(kinds[key[1], live[0]]) > 1):
            reason = "교과 미확인"
        elif live and _subject(planned(key)) != live[0]:
            reason, actual = "교과 차이", official[live[0]]
        else:
            continue
        exams.append([*key, row[4], actual, reason])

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
            if key in previous:
                others[key].add(_subject(item["to"]))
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

    # 이동은 원래 칸에 취소 행을 남기지 않는다. 최신 수업과 연결된 출발 칸에 원래 교과가
    # 그대로 남아 있고 다른 수업이나 승인으로 대체되지 않은 경우에만 비우기를 안내한다.
    departures = []
    for a, b, group_id, label, end_a, end_b, proof in _departures(call, results, first, last):
        match = identify(a.date().isoformat(), a, b, group_id)
        if not match:
            continue
        key, plan, group = match
        if not start <= key[0] <= end:
            # 이미 공개한 과목과 이동 과목이 일치하고, 그 칸을 채운 다른 정상 수업도
            # 없을 때만 공개 범위 확대를 요구한다. 선택하지 않은 날짜는 수정하지 않는다.
            old = previous.get(key)
            target_date = end_a.date().isoformat()
            if old and old[1] == "수업·활동" and start <= target_date <= end:
                target = identify(target_date, end_a, end_b, group_id)
                subject = _course(plan, group, label)
                if (target and subject in official and subject not in others[key]
                        and _subject(_category(config, old[0], False)[0]) == subject):
                    block(target[0], "이동 범위", key[0])
            continue
        departures.append([key, *proof])
        if (key in active or key in cancelled or key in accepted or key not in sources or
                any(a < e and b > s for s, e in unplaced.get((key[0], group_id), []))):
            continue
        subject = _course(plan, group, label)
        if (sources[key][6] == "수업·활동" and subject in official and _subject(planned(key)) == subject
                and len(kinds[key[1], subject]) == 1):
            block(key, "이동 전", "")
    covered = set(active) | cancelled | set(accepted) | {row[0] for row in departures}
    short = _short_days(config, sources, previous, covered, groups_on)
    if (seen or departures or dates) and call("workhub_teacher_roster_get", "teacher-roster.v1", {})["revision"] != roster["revision"]:
        raise CheckError("CONFLICT", 409)

    unlinked = sum(1 for key, row in sources.items() if row[6] == "수업·활동" and row[5]
                   and key not in active and key not in cancelled and key not in accepted and key not in conflicts)
    # TA1은 후속 변경된 과거 판의 연간 건수만 제공한다. 선택 기간의 확정 충돌과 구분한다.
    review = {"contract": "desk.publication-check.v1", "from": start, "to": end,
              "conflicts": [conflicts[k] for k in sorted(conflicts)], "matched": len(matched), "exams": exams,
              "unlinked": unlinked, "unmatched": unmatched, "superseded": approvals["conflicts"],
              "shortDays": short, "unmatchedDates": sorted({date for date, _ in unplaced})}
    evidence = [token, scope, span, roster["revision"], sorted(versions), sorted(accepted.items()), review]
    if departures:
        evidence.append(sorted(departures))
    review["reviewToken"] = None if conflicts else hash_value(evidence)
    return review


def _recheck_publication(call, snapshots, roster):
    # 읽은 범위와 조회 시각 그대로 다시 요청한다. 서버는 그 뒤에 승인된 교환,
    # 범위 밖으로 이동한 수업, 새 수업도 검사한다. 비어 있던 구간도 생략하지 않는다.
    def check(snapshot):
        start, until, as_of, versions = snapshot
        refs = call("workhub_timetable_operations_references", "timetable-operations.next.v1",
                    {"p_from": start, "p_until": until, "p_source_as_of": as_of})
        _require((refs["from"], refs["until"], refs["asOf"]) == (start, until, as_of)
                 and isinstance(refs["lessons"], list))
        latest = [(r["lessonId"], r["version"]) for r in refs["lessons"]]
        if (any(type(v) is not int or not isinstance(i, str) for i, v in latest)
                or sorted(latest) != versions):
            raise CheckError("CONFLICT", 409)

    try:
        _require(bool(snapshots) and bool(roster))
        if call("workhub_teacher_roster_get", "teacher-roster.v1", {})["revision"] != roster[0]:
            raise CheckError("CONFLICT", 409)
        with ThreadPoolExecutor(max_workers=min(3, len(snapshots))) as pool:
            list(pool.map(check, snapshots))
    except (KeyError, IndexError, TypeError, AttributeError, ValueError, OverflowError):
        raise CheckError("INVALID_RESPONSE", 502) from None


def _schedule_data(read, scope, name, contract, params):
    value = read(name, params)
    _require(isinstance(value, dict) and value.get("contract") == contract
             and value.get("memberId") == scope["memberId"] and value.get("schoolId") == scope["schoolId"])
    if "error" in value:
        _require(isinstance(value["error"], dict))
        code = value["error"].get("code")
        if code in ("CONFLICT", "FORBIDDEN", "NOT_READY"):
            raise CheckError(code, 403 if code == "FORBIDDEN" else 409)
        raise CheckError("QUERY_FAILED", 502)
    _require(isinstance(value.get("data"), dict))
    return value["data"]


def _approvals(read, scope):
    result = _schedule_data(read, scope, "workhub_timetable_course_hours", "timetable-interventions.v1",
                            {"p_year": scope["year"]})
    _require(result.get("year") == scope["year"] and isinstance(result.get("rows"), list)
             and type(result.get("conflicts")) is int and result["conflicts"] >= 0)
    return result


def check_approved_edits(read, scope, before, after):
    # 바뀌지 않은 칸의 충돌 때문에 다른 반의 정정을 막지 않는다. 이미 승인과 일치하던
    # 교시도 포함해 실제로 바뀐 칸을 저장 직전 서버 원장과 직접 대조한다.
    old = {_key(r): r for r in before}
    new = {_key(r): r for r in after}
    touched = {k for k in old.keys() | new.keys() if old.get(k) != new.get(k)}
    if not touched:
        return
    seen, kinds = set(), defaultdict(set)
    for row in after:
        if row[5]:
            kinds[row[2], _subject(row[5])].add(row[5])
    for item in _approvals(read, scope)["rows"]:
        _require(isinstance(item, dict) and isinstance(item.get("date"), str) and day(item["date"])
                 and isinstance(item.get("className"), str) and type(item.get("period")) is int
                 and 1 <= item["period"] <= 20 and isinstance(item.get("to"), str) and item["to"].strip())
        key = item["date"], item["className"], item["period"]
        if key not in touched:
            continue
        row, target = new.get(key), item["to"]
        if (key in seen or not row or row[6] != "수업·활동" or _subject(row[5]) != _subject(target)
                or (row[5] != target and len(kinds[key[1], _subject(target)]) > 1)):
            raise CheckError("CONFLICT", 409)
        seen.add(key)


def review_publication(read, scope, config, working, span, token, *, previous=None, final_checks=None):
    snapshots, roster, approvals = [], [], []
    def call(name, contract, params):
        data = _schedule_data(read, scope, name, contract, params)
        if final_checks is not None:
            if name == "workhub_timetable_operations_get":
                snapshots.append((data["from"], data["until"], data["asOf"],
                                  sorted((x["id"], x["version"]) for x in data["lessons"])))
            elif name == "workhub_teacher_roster_get":
                roster.append(data["revision"])
            elif name == "workhub_timetable_course_hours":
                approvals.append(hash_value(data))
        return data

    def recheck():
        if approvals != [hash_value(_approvals(read, scope))]:
            raise CheckError("CONFLICT", 409)
        _recheck_publication(call, snapshots, roster)

    try:
        result = _compare(call, scope, config, working, span, token, previous or {})
        if final_checks is not None:
            final_checks.append(recheck)
        return result
    except (KeyError, IndexError, TypeError, AttributeError, ValueError, OverflowError):
        raise CheckError("INVALID_RESPONSE", 502) from None
