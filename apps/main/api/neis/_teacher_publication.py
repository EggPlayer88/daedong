"""학교가 공개한 학급 시간표만 돌려준다. 원본·관리자용 시간표는 조회하지 않는다."""
from datetime import datetime, timedelta

from _class_hours import profile
from _hwpx_basic import CheckError, IDENTIFIER, _token
from _internal_timetable import import_profile
from _provider import NeisError, day


def _school(client, authorization, member):
    # 사용자 JWT로 기존 시간표 운영과 같은 OP1 참여권·활성 소속·T2 준비 상태를 확인한다.
    value = client.public_rpc("workhub_timetable_operations_readiness", {"p_member_id": member}, authorization)
    if (not isinstance(value, dict) or set(value) != {"contract", "schoolId", "memberId", "data"}
            or value["contract"] != "timetable-operations.v1" or value["memberId"] != member
            or not isinstance(value["schoolId"], str) or not IDENTIFIER.fullmatch(value["schoolId"])):
        raise CheckError("FORBIDDEN", 403)
    data = value["data"]
    if not isinstance(data, dict) or set(data) != {"available"} or data["available"] is not True:
        raise CheckError("NOT_READY")
    return value["schoolId"]


def _require(condition):
    if not condition:
        raise CheckError("INVALID_RESPONSE", 502)


def _view(config, source, start, end):
    # 승인 범위는 행의 유무와 별개다. 빈 교시를 기본표나 공개 API로 채우지 않는다.
    _require(isinstance(source, dict) and isinstance(source.get("published"), list)
             and isinstance(source.get("rows"), list))
    stamp = None
    if source["published"]:
        raw_stamp = source.get("publishedAt")
        _require(isinstance(raw_stamp, str))
        stamp = datetime.fromisoformat(raw_stamp.replace("Z", "+00:00"))
        _require(stamp.tzinfo is not None)
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    visible = set()
    for interval in source["published"]:
        _require(isinstance(interval, (list, tuple)) and len(interval) == 2)
        a, b = map(day, interval)
        _require(config["from"] <= a.isoformat() <= b.isoformat() <= config["to"])
        visible.update(d.isoformat() for d in days if a <= d <= b)
    labels = set(config["subjects"]) | set(config["aliases"].values())
    slots = {}
    for row in source["rows"]:
        _require(isinstance(row, (list, tuple)) and len(row) == 7)
        d, _, group, period, raw, subject, kind = row
        if d not in visible:
            continue
        key = (d, group, period)
        _require(group in config["classes"] and type(period) is int
                 and 1 <= period <= config["periods"] and key not in slots)
        # 원문은 표시하지 않는다. 행사명도 학교가 등록한 허용 목록에서만 선택한다.
        if kind in ("수업·활동", "고사"):
            _require(subject in labels)
            label = subject
        else:
            _require(subject == "" and kind in config["exclusions"] and raw in config["exclusions"][kind])
            label = raw
        slots[key] = [d, group, period, label, kind]
    # 학교 전체의 마지막 공개 시각이다. 공개일이 없는 조회에 다른 기간의 공개 정보를 싣지 않는다.
    return sorted(visible), [slots[key] for key in sorted(slots)], stamp.isoformat() if visible else None


def read_publication(client, authorization, payload, loader):
    authorization = _token(authorization)
    config = import_profile(profile())
    if (not isinstance(payload, dict) or set(payload) != {"kind", "memberId", "year", "from", "to"}
            or payload["kind"] != "teacher_publication" or not isinstance(payload["memberId"], str)
            or not IDENTIFIER.fullmatch(payload["memberId"]) or type(payload["year"]) is not int
            or payload["year"] != config["year"]):
        raise NeisError("INVALID_INPUT")
    start, end = day(payload["from"]), day(payload["to"])
    if not (config["from"] <= payload["from"] <= payload["to"] <= config["to"] and (end - start).days < 7):
        raise NeisError("INVALID_INPUT")
    member = payload["memberId"]
    school = _school(client, authorization, member)
    source = loader(school, payload["year"])
    try:
        published, rows, published_at = _view(config, source, start, end)
    except (TypeError, ValueError, NeisError, OverflowError):
        raise CheckError("INVALID_RESPONSE", 502) from None
    if _school(client, authorization, member) != school:
        raise CheckError("FORBIDDEN", 403)
    return {"data": {"contract": "teacher-publication.v1", "memberId": member, "schoolId": school,
                     "year": payload["year"], "from": payload["from"], "to": payload["to"],
                     "published": published, "rows": rows,
                     **({"publishedAt": published_at} if published_at else {})}}
