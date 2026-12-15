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
