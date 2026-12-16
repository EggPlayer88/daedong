"""나이스 학급별 시수 참고표. 원격 조회·자료 갱신·교사별 배정은 하지 않는다."""
import json
from pathlib import Path

from _provider import NeisError, hash_value


ASSETS = Path(__file__).parent / "_assets"


def profile():
    return json.loads((ASSETS / "class-hours-profile.json").read_text("utf-8"))


def unpack(config, snapshot):
    # 하루 = 학급순 × 교시순의 코드 배열. 0은 빈칸, 1부터는 학기·원문·시수 과목·분류의 조합이다.
    catalog = snapshot["catalog"]
    periods = config["periods"]
    rows = []
    for day, codes in snapshot["days"]:
        if len(codes) != len(config["classes"]) * periods:
            raise NeisError("INVALID_RESPONSE")
        for index, code in enumerate(codes):
            if type(code) is not int or not 0 <= code <= len(catalog):
                raise NeisError("INVALID_RESPONSE")
            if code:
                semester, raw, counted, category = catalog[code - 1]
                group, period = divmod(index, periods)
                rows.append([day, semester, config["classes"][group], period + 1, raw, counted, category])
    # 분류표·학급 순서·자료 중 일부만 바뀐 배포본은 집계에 쓰지 않는다.
    if hash_value([config, rows]) != snapshot["digest"]:
        raise NeisError("INVALID_RESPONSE")
    return rows


def read_hours(config):
    snapshot = json.loads((ASSETS / "class-hours-2026.json").read_text("utf-8"))
    return unpack(config, snapshot)


def read_curriculum(config):
    # 선택 자료는 시수 원본의 지문과 분리한다. 일부 행만 틀려도 목표표 전체를 보류한다.
    def unique_fields(pairs):
        fields = dict(pairs)
        if len(fields) != len(pairs):
            raise ValueError()
        return fields

    try:
        raw = (ASSETS / "class-targets-2026.json").read_text("utf-8")
        data = json.loads(raw, object_pairs_hook=unique_fields)
    except (OSError, ValueError, RecursionError):
        return None

    if (not isinstance(data, dict) or set(data) - {"activityTotals", "termWeeks"} != {"year", "schoolCode", "source", "weeklySource", "rows"}
            or type(data["year"]) is not int or data["year"] != config["year"]
            or data["schoolCode"] != config["schoolCode"]):
        return None
    weeks = data.get("termWeeks")
    if "termWeeks" in data and (type(weeks) is not int or not 1 <= weeks <= 26):
        return None
    for label in (data["source"], data["weeklySource"]):
        if not isinstance(label, str) or not 1 <= len(label) <= 200 or label.strip() != label or not label.isprintable():
            return None
    grades = {int(group.split("-")[0]) for group in config["classes"]}
    subjects = set(config["subjects"]) | set(config["aliases"].values())
    rows = data["rows"]
    if not isinstance(rows, list) or not rows:
        return None
    seen, targets = set(), []
    fields = {"grade", "subject", "weekly", "firstWeekly" if weeks is not None else "annual"}
    for row in rows:
        if not isinstance(row, dict) or set(row) != fields:
            return None
        grade, subject, weekly = row["grade"], row["subject"], row["weekly"]
        if (type(grade) is not int or grade not in grades or not isinstance(subject, str) or subject not in subjects
                or (grade, subject) in seen
                or (weekly is not None and (type(weekly) is not int or not 0 <= weekly <= 50))):
            return None
        if weeks is not None:
            # 한 학기에만 개설하는 과목의 0을 보존하고, 모르는 시수는 0으로 추정하지 않는다.
            first = row["firstWeekly"]
            if type(first) is not int or not 0 <= first <= 50 or weekly is None:
                return None
            annual = first * weeks + weekly * weeks
        else:
            # 이전 배포 자료는 학교가 제공한 연간 합계만 사용한다.
            annual = row["annual"]
        if ((annual is None and weekly is None)
                or (annual is not None and (type(annual) is not int or not 0 <= annual <= 2000))):
            return None
        targets.append({**row, "annual": annual})
        seen.add((grade, subject))
    result = {"year": data["year"], "source": data["source"], "weeklySource": data["weeklySource"], "rows": targets}
    if weeks is not None:
        result["termWeeks"] = weeks
    if "activityTotals" in data:
        totals = data["activityTotals"]
        if (not isinstance(totals, dict) or set(totals) != {str(g) for g in grades}
                or any(type(n) is not int or not 0 <= n <= 2000 for n in totals.values())):
            return None
        result["activityTotals"] = totals
    return result
