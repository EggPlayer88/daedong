"""나이스 수신분, 관리자 편집본, 교사 공개본을 같은 학교의 순차 확정판으로 보관한다."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone

from _hwpx_basic import CheckError
from _provider import NeisError, day, hash_value
from _internal_timetable import (_category, _check, _days, _index, _key, _term, decode, encode,
                                 protected, effective)

FORMAT = "timetable-desk.v1"


def stamp():
    return datetime.now(timezone.utc).isoformat()


def fields(state):
    return state.get("desk") or {"api": {}, "manual": {}, "kept": {}, "received": {},
                                 "released": {}, "dates": [], "publishedAt": None}


def last_received(desk, start=None, end=None):
    # 이전 수신과 이번 수신의 표준시 표기가 달라도 같은 시계로 비교한다.
    times = (t for d, t in desk["received"].items()
             if (start is None or start <= d) and (end is None or d <= end))
    return max(times, key=lambda t: datetime.fromisoformat(t.replace("Z", "+00:00")), default=None)


def next_revision(config, current, school, actor):
    result = deepcopy(current)
    result.update(version=current["version"] + 1, year=config["year"], school=school,
                  desk=deepcopy(fields(current)), changedAt=stamp(), changedBy=hash_value([school, actor]))
    return result


def _slot(config, key):
    d, group, p = key
    _check(day(d).isoformat() == d and config["from"] <= d <= config["to"] and group in config["classes"]
           and type(p) is int and 1 <= p <= config["periods"])
    pos = (day(d) - day(config["from"])).days * len(config["classes"]) + config["classes"].index(group)
    return str(pos * config["periods"] + p - 1)


def _position(config, slot):
    _check(isinstance(slot, str) and slot.isdigit() and len(slot) <= 6)
    group, period = divmod(int(slot), config["periods"])
    offset, index = divmod(group, len(config["classes"]))
    key = ((day(config["from"]) + timedelta(days=offset)).isoformat(), config["classes"][index], period + 1)
    _check(_slot(config, key) == slot)
    return key


def _timestamp(value):
    _check(isinstance(value, str) and datetime.fromisoformat(value.replace("Z", "+00:00")).tzinfo is not None)


def pack(config, state):
    if "desk" not in state:
        return encode(config, state)
    # 구형 엑셀 확정판은 그대로 읽고 다음 변경부터 공개판과 함께 한 객체에 묶는다.
    original = {k: v for k, v in state.items() if k not in ("desk", "changedBy", "changedAt")}
    body = {"contract": FORMAT, "school": state["school"], "year": state["year"], "version": state["version"],
            "excel": encode(config, original) if state["ranges"] else None, "desk": state["desk"],
            "changedAt": state["changedAt"], "changedBy": state["changedBy"]}
    return {**body, "digest": hash_value(body)}


def unpack(config, value, school, version):
    if not isinstance(value, dict) or value.get("contract") != FORMAT:
        return decode(config, value, school, version)
    try:
        body = dict(value)
        _check(body.pop("digest") == hash_value(body) and body["school"] == school
               and body["year"] == config["year"] and body["version"] == version)
        _timestamp(body["changedAt"])
        _check(isinstance(body["changedBy"], str) and len(body["changedBy"]) == 64)
        result = (decode(config, body["excel"], school, version) if body["excel"] is not None else
                  {"school": school, "year": config["year"], "version": version,
                   "confirmedAt": None, "ranges": [], "rows": []})
        desk = body["desk"]
        # 보류 사유와 확인 시각은 정상 수신 시각과 별도로 보관한다. 이전 확정판은 그대로 검산한다.
        _check(isinstance(desk, dict) and set(desk) - {"held", "sourceDays", "olderSource"} == set(fields({})))
        held = desk.get("held", {})
        _check(isinstance(held, dict))
        for d, entry in held.items():
            _check(isinstance(entry, list) and len(entry) == 2 and entry[0] in ("failed", "kept", "empty"))
            # 이전 실패 기록은 시각이 없다. 수신 후 실패한 경우에는 마지막으로 판정한 자료의 시각을 보존한다.
            if entry[0] != "failed" or entry[1] is not None:
                _timestamp(entry[1])
        _check(isinstance(desk["dates"], list) and sorted(set(desk["dates"])) == desk["dates"])
        dates = set(desk["dates"])
        _check(isinstance(desk["received"], dict))
        for d in dates | set(desk["received"]) | set(held):
            _check(day(d).isoformat() == d and config["from"] <= d <= config["to"])
        for t in desk["received"].values():
            _timestamp(t)
        origins, older = desk.get("sourceDays", {}), desk.get("olderSource", {})
        _check(isinstance(origins, dict) and isinstance(older, dict))
        for slot, loaded in origins.items():
            _check(_position(config, slot)[0] in desk["received"] and day(loaded).isoformat() == loaded)
        for d, issues in older.items():
            _check(d in held and isinstance(issues, list) and issues)
            seen = set()
            for slot, incoming in issues:
                _check(slot in origins and slot not in seen and _position(config, slot)[0] == d)
                _check(incoming is None or day(incoming).isoformat() == incoming < origins[slot])
                seen.add(slot)
        for name in ("api", "manual", "kept", "released"):
            _check(isinstance(desk[name], dict))
            for slot, raw in desk[name].items():
                key = _position(config, slot)
                if name == "released":
                    _check(key[0] in dates and isinstance(raw, list) and len(raw) == 2 and raw[0])
                    _check(_category(config, raw[0], raw[1] == "고사")[1] == raw[1])
                elif raw != "":
                    _category(config, raw, False)
        if dates:
            _timestamp(desk["publishedAt"])
        else:
            _check(desk["publishedAt"] is None)
        result.update(desk=desk, changedAt=body["changedAt"], changedBy=body["changedBy"])
        _check(pack(config, result) == value)
        return result
    except (NeisError, ValueError, TypeError, IndexError, OverflowError, KeyError, AttributeError):
        raise CheckError("INVALID_RESPONSE", 502) from None


def _lesson(config, key, raw, exam=False):
    d, group, period = key
    subject, kind = _category(config, raw, exam)
    _check(not exam or kind == "고사")
    return [d, _term(config, d), group, period, raw, subject, kind]


def _overlay(config, base, values, *, reading_api=False):
    if not values:
        return base
    index = _index(base)
    for slot, raw in values.items():
        key = _position(config, slot)
        exam = not reading_api and key in index and index[key][6] == "고사"
        if raw:
            index[key] = _lesson(config, key, raw, exam)
        else:
            _check(not exam)
            index.pop(key, None)
    return sorted(index.values(), key=_key)


def views(config, base, state):
    desk = fields(state)
    latest = _overlay(config, base, desk["api"], reading_api=True)
    # 나이스가 다른 과목이나 빈칸을 보내도 지필고사 분류와 인정 시수를 유지하고 차이만 표시한다.
    original = latest
    if desk["api"]:
        exams = {_key(r): r for r in base if r[6] == "고사"}
        original = sorted({**_index(latest), **exams}.values(), key=_key)
    editable = _overlay(config, effective(original, state), desk["manual"])
    # 개학일의 이전 학기 방학 표시는 수업으로 교체하기 전까지 보관용 분류를 유지한다.
    # 원문만 다시 분류하면 개학일이 일반 휴업일로 바뀌어 편집과 교사 공개에 영향을 준다.
    if desk["manual"] and config["termChange"] not in protected(state):
        boundary = {_key(r): r for r in base if r[6] == "학기 경계"
                    and desk["manual"].get(_slot(config, _key(r))) == r[4]}
        if boundary:
            editable = [boundary.get(_key(r), r) for r in editable]
    return latest, editable


def after_excel(config, current, proposed, review, actor):
    if "desk" not in current and not review["difference"]:
        return proposed
    result = next_revision(config, current, proposed["school"], actor)
    result.update(proposed)
    # 새로 확정하는 학기의 범위에서만 예전 편집·차이 결정 해제. 교사 공개본은 그대로 둔다.
    dates = {d for r in review["ranges"] for d in _days(r["from"], r["to"])}
    for name in ("manual", "kept"):
        data = result["desk"][name]
        result["desk"][name] = {i: v for i, v in data.items() if _position(config, i)[0] not in dates}
    # 확정 화면에서 대조한 원본(아직 수신 전이면 초기 기준표)을 빈칸까지 기억한다.
    # 이후 수신에서 원본 값이 달라진 교시만 다시 검토한다.
    for d, group, period, _, excel, api in review["changes"]:
        if excel != api:
            result["desk"]["kept"][_slot(config, (d, group, period))] = api
    return result


def ranges(dates):
    output = []
    for d in sorted(dates):
        if output and day(output[-1][1]) + timedelta(days=1) == day(d):
            output[-1][1] = d
        else:
            output.append([d, d])
    return output


def published_week(config, state, start, end):
    desk = fields(state)
    rows = []
    for slot, (raw, kind) in desk["released"].items():
        key = _position(config, slot)
        if start <= key[0] <= end:
            rows.append(_lesson(config, key, raw, kind == "고사"))
    return {"publishedAt": desk["publishedAt"], "published": ranges(desk["dates"]),
            "rows": sorted(rows, key=_key)}


def publication_changes(config, state, working):
    """공개한 날짜에서 달라진 수업만 비교한다. 수업 추가와 빈칸으로 변경한 경우도 포함한다."""
    desk = fields(state)
    if not desk["dates"]:
        return []
    dates = set(desk["dates"])
    published = {_position(config, slot): v[0] for slot, v in desk["released"].items()}
    current = {_key(r): r[4] for r in working if r[0] in dates and r[6] != "학기 경계"}
    return [[*k, published.get(k, ""), current.get(k, "")] for k in sorted(published.keys() | current.keys())
            if published.get(k) != current.get(k)]


def differences(config, state, latest, working):
    private, public = _index(working), _index(latest)
    desk = fields(state)
    dates = protected(state)
    changes = []
    for key in sorted(set(public) | set(private)):
        here, api = private.get(key), public.get(key)
        a, b = here[4] if here else "", api[4] if api else ""
        if a == b:
            continue
        slot = _slot(config, key)
        if desk["kept"].get(slot) == b:
            continue
        manual = slot in desk["manual"]
        exam = any(row and row[6] == "고사" for row in (api, here))
        _check(manual or exam or key[0] in dates)
        source = "exam" if exam else "manual" if manual else "excel"
        # 공개 원본의 부재만으로 관리실에서 추가한 수업을 삭제하지 않는다.
        selectable = bool(b) and not exam and key[0] not in desk.get("held", {})
        changes.append([*key, a, b, source, selectable])
    return changes


def source_comparison(config, state, latest, working, changes):
    """처리 대기열과 별개로 확정 엑셀과 가장 최근에 검증된 나이스 원본을 대조한다."""
    desk = fields(state)
    # 수신 시각은 해당 날짜의 마지막 수신이다. 교시가 실제로 수정된 시각은 추정하지 않는다.
    result = {"confirmedAt": state["confirmedAt"], "ranges": state["ranges"],
              "received": desk["received"], "rows": []}
    dates = protected(state)
    if not dates:
        return result
    # 엑셀 기간 밖의 교시는 비교에서 제외한다. 기간 안의 빈칸은 양쪽 모두 유효한 값이다.
    excel = {_key(r): r[4] for r in state["rows"]}
    public = {_key(r): r[4] for r in latest if r[0] in dates}
    current = {_key(r): r[4] for r in working if r[0] in dates}
    pending = {tuple(change[:3]) for change in changes}
    for key in sorted(excel.keys() | public.keys()):
        original, api = excel.get(key, ""), public.get(key, "")
        if original == api:
            continue
        active = current.get(key, "")
        if key in pending:
            status = "pending"
        elif desk["kept"].get(_slot(config, key)) == api:
            status = "adopted" if active == api else "kept"
        else:
            # 별도 편집한 현재 값과 API가 일치해도 API를 채택했다고 기록하지 않는다.
            status = "edited"
        result["rows"].append([*key, original, api, active, status])
    return result
