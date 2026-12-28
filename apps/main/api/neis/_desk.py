"""학교별 나이스 갱신과 선택 반영. 공개 화면은 관리실 사본과 독립된 판을 읽는다."""
import hmac
import re
from datetime import datetime

from _provider import day, hash_value, NeisError
from _hwpx_basic import CheckError
from _internal_timetable import _check, _key, _index, _days, _term, _category, school_key, protected, effective
from _desk_state import (fields, views, stamp, next_revision, _slot, _position, _overlay, ranges, differences,
                         publication_changes, source_comparison, last_received)
from _internal_store import load, append


def _span(config, body):
    a, b = body["from"], body["to"]
    _check(day(config["from"]) <= day(a) <= day(b) <= day(config["to"]))
    return a, b


def _raw(row):
    return row[4] if row else ""


def _periods(config, items, start, end):
    groups, invalid, loaded = {}, set(), {}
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
        try:
            _category(config, raw, False)
        except NeisError:
            # 미등록 표기를 임의로 교과에 매핑하지 않는다. 유효한 위치만 알리고 그 날짜 전체를 격리한다.
            invalid.add(key)
            continue
        # 학기 전환일에 1학기의 방학 표시와 2학기 시간표가 함께 공개되는 경우가 있다.
        if key[0] == config["termChange"] and row["semester"] == 1 and raw == "여름방학":
            continue
        _check(row["semester"] == _term(config, key[0]))
        date_rows = groups.setdefault(key[0], {})
        _check(key not in date_rows or date_rows[key] == raw)
        if "loadedOn" in row:
            origin = row["loadedOn"]
            _check(day(origin).isoformat() == origin)
            _check(loaded.setdefault(key, origin) == origin)
        date_rows[key] = raw
    return groups, invalid, loaded


def _window_results(config, start, end, previous, working, days):
    # 기존 수업이 통째로 사라지거나 일부 교시만 빠지면 단축수업으로 추정하지 않는다.
    results = dict.fromkeys(_days(start, end), "empty")
    for key, row in previous.items():
        d = key[0]
        if d not in results or key in days.get(d, {}) or row[6] == "학기 경계":
            continue
        if d in days or row[6] != "휴업·방학":
            results[d] = "kept"
    # 한 반에 휴업과 수업이 동시에 제공된 날짜는 학급표를 덮어쓰지 않는다.
    holidays = set(config["exclusions"]["휴업·방학"])
    closed = {(d, group) for d, rows in days.items() for (_, group, _), raw in rows.items() if raw in holidays}
    for d, rows in days.items():
        if any((d, group) in closed and raw not in holidays for (_, group, _), raw in rows.items()):
            results[d] = "kept"
    # 엑셀·직접 편집에만 있는 수업도 누락 검사에 포함한다. 휴업 표시는 별도 검토하며
    # 누락 교시를 삭제로 채택하거나 한 반에 수업·휴업을 섞는 일은 반영 단계에서도 막는다.
    for row in working:
        key = _key(row)
        d, group, _ = key
        if (d in results and key not in previous and key not in days.get(d, {})
                and row[6] not in ("학기 경계", "휴업·방학") and (d, group) not in closed):
            results[d] = "kept"
    return results


def failed_receipt(client, config, school_id, start, end, before_save):
    # 통신·자료 오류 시 마지막 정상 자료는 두고 이전 창의 결정은 무효화한다.
    school = school_key(school_id, config)
    state = load(client, config, school)
    candidate = next_revision(config, state, school, "나이스")
    held = fields(candidate).setdefault("held", {})
    for d in _days(start, end):
        # 통신 실패에는 새 원본 시각이 없다. 먼저 확인한 누락일보다 과거인 응답을 다시 열지 않는다.
        prior = held.get(d)
        held[d] = ["failed", prior[1] if prior else None]
    if held != fields(state).get("held", {}):
        before_save()
        append(client, config, candidate)
    return "kept"


def _moment(value):
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    _check(result.tzinfo is not None)
    return result


def receive(client, config, base, school_id, start, end, items, fetched_at, before_save=None,
            *, report=None, cached=False, issues=None):
    # 빈 응답이나 일부 반만 도착한 날로 기존 자료를 지우지 않는다.
    _check(isinstance(items, list) and isinstance(fetched_at, str))
    moment = _moment(fetched_at)
    days, invalid, loaded = _periods(config, items, start, end)
    bad_dates = {key[0] for key in invalid}
    diagnosed = set()
    school = school_key(school_id, config)
    state = load(client, config, school)
    candidate = next_revision(config, state, school, "나이스")
    desk = fields(candidate)
    source = _index(base)
    latest, working = views(config, base, state)
    previous = _index(latest)
    locked_dates = protected(state)
    # 기간 조회와 학년도 갱신 모두 기존 원본과 비교하여 누락된 날짜를 걸러낸다.
    results = _window_results(config, start, end, previous, working, days)
    held = desk.setdefault("held", {})
    # 공개 자료의 교시별 적재일과 사이트가 내려받은 시각은 서로 다른 기준이다.
    # 적재일을 저장하지 않던 학교는 새 수신부터 기준을 만들고 과거 값을 추정하지 않는다.
    origins = desk.setdefault("sourceDays", {})
    older = desk.setdefault("olderSource", {})
    incomplete = False
    updated = False
    for d in results:
        rows = days.get(d, {})
        last = desk["received"].get(d)
        prior = held.get(d)
        # 다른 기간에서 먼저 도착한 최신 자료와 보류 기록을 옛 응답으로 뒤집지 않는다.
        if ((last and _moment(last) > moment) or
                (prior and prior[1] and _moment(prior[1]) > moment)):
            results[d] = prior[0] if prior else "kept"
            continue
        if d in bad_dates:
            diagnosed.add(d)
            held[d] = ["failed", fetched_at]
            results[d] = "failed"
            incomplete = True
            continue
        # 통신이 실패한 날짜는 다른 구간의 저장본으로 해제하지 않는다.
        if prior and ((cached and prior[0] == "failed") or
                      (prior[1] and _moment(prior[1]) == moment and (cached or prior[0] == "failed"))):
            results[d] = prior[0]
            incomplete |= bool(rows)
            continue
        outdated = []
        for key, raw in rows.items():
            slot = _slot(config, key)
            if (slot in origins and loaded.get(key, "") < origins[slot]
                    and (raw != _raw(previous.get(key)) or d in older)):
                outdated.append([slot, loaded.get(key)])
        if outdated:
            older[d] = sorted(outdated)
            results[d] = "kept"
            held[d] = ["kept", fetched_at]
            incomplete = True
            continue
        if not rows or {k[1] for k in rows} != set(config["classes"]) or results[d] == "kept":
            if rows:
                incomplete = True
                results[d] = "kept"
            held[d] = [results[d], fetched_at]
            continue
        if last and _moment(last) == moment:
            # 같은 시각의 서로 다른 응답은 어느 쪽도 새 수신으로 확정하지 않는다.
            if prior or any(raw != _raw(previous.get(key)) for key, raw in rows.items()):
                results[d] = "kept"
                held[d] = ["kept", fetched_at]
                incomplete = True
            else:
                results[d] = "recent"
            continue
        held.pop(d, None)
        older.pop(d, None)
        results[d] = "recent" if cached else "updated"
        for group in config["classes"]:
            for period in range(1, config["periods"] + 1):
                key = (d, group, period)
                slot = _slot(config, key)
                raw = rows.get(key, "")
                if key in loaded:
                    origins[slot] = max(loaded[key], origins.get(slot, ""))
                row = source.get(key)
                if not raw and row and row[6] == "학기 경계":
                    continue
                if row and row[6] == "고사" and row[4] != raw:
                    incomplete = True
                    results[d] = "exam"
                if raw == _raw(row):
                    desk["api"].pop(slot, None)
                else:
                    desk["api"][slot] = raw
                if raw != _raw(previous.get(key)):
                    # 엑셀·고사·직접 편집은 이미 고정돼 있다. 이전 API를 그대로 쓰던 칸도
                    # 기존 관리실 값(빈칸 포함)을 보존하여 확인하지 않은 수업 변경을 막는다.
                    if d not in locked_dates and not (row and row[6] == "고사"):
                        desk["manual"].setdefault(slot, _raw(previous.get(key)))
                    desk["kept"].pop(slot, None)
        desk["received"][d] = fetched_at
        updated = True
    if not held:
        desk.pop("held")
    if not older:
        desk.pop("olderSource")
    if not origins:
        desk.pop("sourceDays")
    if updated or held != fields(state).get("held", {}):
        # 자료 분류나 학기 경계가 달라져도 조회만으로 시수·공개 대상이 바뀌면 저장하지 않는다.
        _check(views(config, base, candidate)[1] == working)
        if before_save:
            before_save()
        append(client, config, candidate)
    if report is not None:
        report.update(results)
    if issues is not None:
        issues.extend(list(key) for key in sorted(invalid) if key[0] in diagnosed)
    if diagnosed or incomplete:
        return "kept"
    if not days:
        return "empty"
    return "updated" if updated else "recent"


def _token(state, member, school, base):
    return hash_value(["desk.v1", school, member, state["version"], state, base])


def _writable(row):
    return not row or row[6] == "수업·활동"


def _subjects(config):
    return sorted(set(config["subjects"]) | set(config["aliases"]))


def _restorable(config, state, base, working):
    # 마지막 정규 수업까지 비웠다면 원본으로 확인되는 그 칸만 되살린다.
    # 새 API 수신을 위해 만들어진 빈칸을 임의 수업일로 열지 않는다.
    desk = fields(state)
    blanks = {slot for slot, raw in desk["manual"].items() if not raw}
    if not blanks:
        return {}
    occupied = {(r[0], r[2]) for r in working if r[6] in ("수업·활동", "휴업·방학", "학기 경계")}
    result = {}
    original = _index(effective(base, state))
    for row in original.values():
        key = _key(row)
        if (key[0], key[1]) in occupied or row[6] != "수업·활동":
            continue
        if _slot(config, key) in blanks:
            result[key] = row[4]
    # 원본에 없는 빈칸은 ‘현재 유지’로 직접 확인한 수신값만 복원 후보로 보인다.
    # 기공개 수업이 있다면 그 과목과도 일치해야 한다. 미결·보류일과 보호 칸은 열지 않는다.
    locked = protected(state)
    for slot in blanks & desk["kept"].keys():
        key = _position(config, slot)
        d = key[0]
        if (key in original or key[:2] in occupied or d in locked or d not in desk["received"]
                or d in desk.get("held", {})):
            continue
        raw = desk["api"].get(slot)
        if (raw and desk["kept"][slot] == raw and desk["released"].get(slot) in (None, [raw, "수업·활동"])
                and _category(config, raw, False)[1] == "수업·활동"):
            result[key] = raw
    return dict(sorted(result.items()))


def _apply(config, candidate, data, working, changes, restores=None):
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
            _check(key in pending and key[0] not in desk.get("held", {}) and value in ("keep", "api"))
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
            _check(any(r[6] == "수업·활동" for r in same_day) or
                   (len(edits) == 1 and value and (restores or {}).get(key) == value))
            desk["manual"][slot] = value
            desk["kept"].pop(slot, None)
    if len(edits) == 2:
        a, b = edits
        _check(a[1] == b[1] and a[3] and b[3] and a[3] == _raw(by_key.get(tuple(b[:3])))
               and b[3] == _raw(by_key.get(tuple(a[:3]))))
    return len(seen)


def _apply_batch(config, candidate, working, steps):
    """한 학급의 편집을 순서대로 검증하고 최종 차이만 한 판에 남긴다."""
    _check(isinstance(steps, list) and 1 <= len(steps) <= 24)
    staged = {"desk": fields({})}
    group = None
    current = working
    for edits in steps:
        # 직전 교환 결과를 기준으로 재검사한다. 나이스 차이 결정·교사 공개는 받지 않는다.
        _apply(config, staged, {"edits": edits, "decisions": []}, current, [])
        if group is None:
            group = edits[0][1]
            original = [r for r in working if r[2] == group]
        _check(edits[0][1] == group)
        current = _overlay(config, original, staged["desk"]["manual"])

    # 원상복귀된 칸은 기존 엑셀·나이스 결정과 수동 편집 상태까지 그대로 보존한다.
    before, after = _index(original), _index(current)
    desk = fields(candidate)
    count = 0
    for key in before.keys() | after.keys():
        raw = _raw(after.get(key))
        if raw != _raw(before.get(key)):
            slot = _slot(config, key)
            desk["manual"][slot] = raw
            desk["kept"].pop(slot, None)
            count += 1
    _check(count > 0)
    return count


def _release_days(config, desk, working, span, unmatched_dates):
    # 주간·학기 공개도 날짜와 반마다 검사한다. 행사 한 칸이나 다른 날의 정상 수업으로
    # 기존 수업·고사를 통째로 지울 수 없다. 학년 휴업은 해당 반들에 휴업만 있어야 한다.
    start, end = span
    active = {"수업·활동", "고사"}
    before, teaching_before, kinds = {}, set(), {}
    for slot, (_, kind) in desk["released"].items():
        date, group, _ = _position(config, slot)
        if start <= date <= end:
            before[date, group] = before.get((date, group), 0) + 1
            if kind in active:
                teaching_before.add((date, group))
    for date, _, group, _, _, _, kind in working:
        if start <= date <= end and kind != "학기 경계":
            kinds.setdefault((date, group), set()).add(kind)
    teaching = {date for (date, _), values in kinds.items() if active & values}
    holiday = {"휴업·방학"}
    corrections = []
    # 첫 공개 때도 다른 반이 수업한 날은 전 학급에 근거가 있어야 한다.
    # 학급표와 운영표에서 동시에 사라진 반을 공란으로 공개하지 않는다.
    expected = {(date, group) for date in teaching for group in config["classes"]}
    for date, group in sorted(before.keys() | kinds.keys() | expected):
        values = kinds.get((date, group), set())
        count = before.get((date, group), 0)
        if holiday & values and values != holiday:
            reason = "휴업 혼재"
        elif not values:
            # 이미 교사가 본 휴업·행사도 다음 파일의 빈 날짜로 지우지 않는다.
            reason = "하루 누락" if count else "첫 공개 누락"
        elif (date, group) not in teaching_before or active & values:
            continue
        elif values != holiday:
            reason = "하루 누락"
        elif date in unmatched_dates:
            reason = "운영 미확인"
        elif date not in teaching and not all(kinds.get((date, c)) == holiday for c in config["classes"]):
            reason = "전교 휴업 미확인"
        else:
            reason = "휴업 정정"
        corrections.append([date, group, count, reason])
    return corrections


def _publish(config, candidate, data, working, review):
    start, end = _span(config, data)
    selected = set(_days(start, end))
    desk = fields(candidate)
    # 개학일에 남은 전 학기 방학 표시는 시수 보관본에서만 유지하고 교사에게는 빈칸으로 공개한다.
    entries = {_slot(config, _key(r)): [r[4], r[6]] for r in working
               if r[0] in selected and r[6] != "학기 경계"}
    if not any(v[1] in ("수업·활동", "고사") for v in entries.values()):
        # 이미 공개한 하루 전체를 명시적으로 휴업으로 정정할 때만 허용한다.
        # 날짜 누락, 빈칸, 일부 반만 휴업인 경우에는 공개본을 지우지 않는다.
        _check(start == end and start in desk["dates"] and not review["unmatched"] and
               {r[2] for r in working if r[0] == start and r[6] == "휴업·방학"} == set(config["classes"]) and
               all(v[1] == "휴업·방학" for v in entries.values()))
    # 한 번 승인한 기간은 새 기간과 겹치는 부분만 교체한다. 이후 입력·동기화는 사본을 건드리지 않는다.
    old = desk["released"]
    for d in selected & set(desk["dates"]):
        for c in config["classes"]:
            for p in range(1, config["periods"] + 1):
                old.pop(_slot(config, (d, c, p)), None)
    old.update(entries)
    desk.update(dates=sorted(selected | set(desk["dates"])), publishedAt=stamp())
    return len(entries)


def run(client, config, base, school_id, member, action, body, verify, sync, read_schedule):
    _check(isinstance(body, dict) and isinstance(action, str))
    shape = {"inspect": {"from","to"}, "refresh": {"from","to"}, "refresh_window": {"from","to"},
             "apply": {"token","decisions","edits"}, "apply_batch": {"token","steps"},
             "publication_check": {"token","from","to"},
             "publish": {"token","from","to","reviewToken","acceptGaps"}}
    if action == "publish":
        shape[action].update(body.keys() & {"acceptExams", "acceptClosures", "acceptShortDays"})
    _check(action in shape and set(body) == shape[action])
    scope = {"schoolId": school_id, "memberId": member, "year": config["year"]}
    # 전체 갱신도 매번 기존 N1 범위·권한·최근 조회 검사를 통과한다.
    # 큰 연간 차이 목록은 모든 구간이 끝난 뒤 inspect로 한 번만 읽는다.
    if action == "refresh_window":
        a, b = _span(config, body)
        report = dict.fromkeys(_days(a, b), "failed")
        sync(a, b, report)
        verify()
        return {"data": {**scope, "contract": "desk.window.v1", "from": a, "to": b, "days": report}}
    school = school_key(school_id, config)
    status = "none"
    receipt = {}
    if action in ("refresh", "inspect"):
        a, b = _span(config, body)
        if action == "refresh":
            report = dict.fromkeys(_days(a, b), "failed")
            issues = []
            status = sync(a, b, report, issues)
            receipt["receiptDays"] = report
            if issues:
                receipt["unknownSlots"] = issues
    state = load(client, config, school)
    latest, working = views(config, base, state)
    changes = differences(config, state, latest, working)
    token = _token(state, member, school, base)
    desk = fields(state)
    if action in ("refresh", "inspect"):
        if desk.get("olderSource"):
            receipt["olderSources"] = [[*_position(config, slot), desk["sourceDays"][slot], incoming]
                                       for d in sorted(desk["olderSource"])
                                       for slot, incoming in desk["olderSource"][d]]
        if action == "refresh":
            # 직전 정상 수신본과 이번 대조 대상을 섞지 않는다. 미수신일은 휴업으로 추정하지 않는다.
            received = {d for d, result in report.items() if result in ("updated", "recent", "exam")}
            receipt["apiSlots"] = [[*_key(r), r[4]] for r in latest if r[0] in received and r[6] != "학기 경계"]
        verify()
        return {"data": {**scope, **receipt, "contract": "desk.v1", "from": a, "to": b, "token": token,
                "version": state["version"], "fetchedAt": last_received(desk, a, b), "refreshStatus": status,
                "heldDays": {d: entry[0] for d, entry in desk.get("held", {}).items()},
                "publishedAt": desk["publishedAt"], "published": ranges(desk["dates"]),
                "publicationChanges": publication_changes(config, state, working),
                "restorable": [[*k, raw] for k, raw in _restorable(config, state, base, working).items()],
                "sourceComparison": source_comparison(config, state, latest, working, changes),
                "approvedCount": len(desk["released"]), "subjects": _subjects(config), "changes": changes}}
    _check(isinstance(body["token"], str) and re.fullmatch("[0-9a-f]{64}", body["token"]))
    if not hmac.compare_digest(token, body["token"]):
        raise CheckError("CONFLICT", 409)
    final_checks = [] if action == "publish" else None
    if action in ("publication_check", "publish"):
        from _publication_review import review_publication
        # 검토 때와 실제 공개 직전에 같은 소속으로 다시 조회한다. 화면이 넘긴 과목은 쓰지 않는다.
        span = _span(config, body)
        previous = {_position(config, slot): row for slot, row in desk["released"].items()
                    if row[1] in ("수업·활동", "고사")}
        review = review_publication(read_schedule, scope, config, working, span, token,
                                    previous=previous, final_checks=final_checks)
        changes_by_day = _release_days(config, desk, working, span, set(review.pop("unmatchedDates")))
        review["releaseDays"] = changes_by_day
        if any(reason != "휴업 정정" for *_, reason in changes_by_day):
            review["reviewToken"] = None
        if action == "publication_check":
            verify()
            return {"data": {**scope, **review, "version": state["version"]}}
        if (not review["reviewToken"] or not isinstance(body["reviewToken"], str)
                or not re.fullmatch("[0-9a-f]{64}", body["reviewToken"])
                or not hmac.compare_digest(body["reviewToken"], review["reviewToken"])
                or body.get("acceptExams", False) is not bool(review["exams"])
                or body.get("acceptClosures", False) is not bool(changes_by_day)
                or body.get("acceptShortDays", False) is not bool(review["shortDays"])
                or body["acceptGaps"] is not bool(review["unlinked"] or review["unmatched"] or review["superseded"])):
            raise CheckError("CONFLICT", 409)
    candidate = next_revision(config, state, school, member)
    if action in ("apply", "apply_batch"):
        from _publication_review import check_approved_edits
        count = (_apply_batch(config, candidate, working, body["steps"]) if action == "apply_batch"
                 else _apply(config, candidate, body, working, changes, _restorable(config, state, base, working)))
        proposed = views(config, base, candidate)[1]
        _check(any(r[5] for r in proposed))
        if action == "apply" and body["decisions"]:
            # 휴업을 일부 교시만 채택하여 한 학급에 휴업과 수업이 함께 생기는 것을 막는다.
            touched = {(d, c) for d, c, _, choice in body["decisions"] if choice == "api"}
            closed = {(r[0], r[2]) for r in proposed if r[6] == "휴업·방학"} & touched
            _check(not any((r[0], r[2]) in closed and r[6] not in ("휴업·방학", "학기 경계") for r in proposed))
    else:
        count = _publish(config, candidate, body, working, review)
    verify()
    if final_checks is not None:
        before_write = final_checks[0]
    else:
        def before_write():
            check_approved_edits(read_schedule, scope, working, proposed)
    append(client, config, candidate, before_write=before_write)
    # 운영표와 공개 파일은 별도 저장소다. 최종 대조 직후 승인된 교환도 다시 검사한다.
    # 저장 완료를 취소로 표시하거나 다른 관리자의 변경을 덮어쓰지 않는다.
    if final_checks is not None:
        try:
            before_write()
        except CheckError as error:
            if error.code == "FORBIDDEN":
                raise
            receipt["releaseCheck"] = "changed" if error.code == "CONFLICT" else "unchecked"
        except (NeisError, OSError, ValueError, TypeError, KeyError):
            receipt["releaseCheck"] = "unchecked"
    verify()
    return {"data": {**scope, **receipt, "contract": "desk.receipt.v1", "version": candidate["version"],
                     "action": action, "count": count}}
