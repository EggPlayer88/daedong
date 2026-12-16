"""python scripts/build-neis-class-hours.py dist/neis-check-1215 dist/hourreview16/live16.json

학교가 확인한 학급 시수와 나이스 원문을 대조해 학급·교시별 공개 항목만 저장한다.
DB 연결이나 API 호출은 없다. 입력 폴더와 교사별 배정 파일은 배포하지 않는다.
"""
import hashlib
import json
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps/main/api/neis"))
from _class_hours import ASSETS, profile, unpack
from _provider import hash_value


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def public_slots(raw, config, start, end):
    slots = {}
    for row in raw:
        day, period, term = row["date"], row["period"], row["semester"]
        require(date.fromisoformat(day).isoformat() == day and start <= day <= end, "기간 확인 필요")
        require(type(period) is int and 1 <= period <= config["periods"], "교시 확인 필요")
        require(type(term) is int and term in (1, 2) and row["session"] == "주간", "학기 확인 필요")
        group = f'{row["grade"]}-{row["className"]}'
        require(group in config["classes"], "학급 확인 필요")
        slots.setdefault((day, group, period), set()).add((term, row["subject"]))
    result = {}
    for key, variants in slots.items():
        # 개학일에 1학기 방학 표시와 2학기 수업이 겹친 경우만 수업을 우선한다.
        if key[0] == config["termChange"] and any(term == 2 for term, _ in variants):
            variants.discard((1, "여름방학"))
        require(len(variants) == 1, "같은 학급·날짜·교시에 서로 다른 원문이 있습니다")
        result[key] = variants.pop()
    return result


def classify(config, day, term, subject, exam=False):
    if day == config["termChange"] and term == 1 and subject == "여름방학":
        return "", "학기 경계"
    require(term == (1 if day < config["termChange"] else 2), "학기 경계 확인 필요")
    for category, names in config["exclusions"].items():
        if subject in names:
            return "", category
    # 원문과 시수 과목 모두 검토한 명칭만 허용한다. 새 자유 입력 문자열은 내보내지 않는다.
    require(subject in config["subjects"] or subject in config["aliases"], "미분류 과목 확인 필요")
    if exam:
        require(subject in config["exams"]["subjects"], "고사 과목 확인 필요")
        return subject, "고사"
    return config["aliases"].get(subject, subject), "수업·활동"


def collect(folder, annual_file, config):
    archive = json.loads((folder / "hours-result/교사자동매칭_전체.json").read_text("utf-8"))
    info = archive["정보"]
    require(info["학교"] == config["schoolName"] and info["학년도"] == config["year"]
            and info["대상기간"] == [config["from"], config["cutoff"]], "학교 또는 기간 확인 필요")
    source = (folder / "20260301-20261214.json").read_bytes()
    require(hashlib.sha256(source).hexdigest() == info["원자료_sha256"], "나이스 원자료가 변경됐습니다")
    past = public_slots(json.loads(source), config, config["from"], config["cutoff"])
    cells = {}
    for entry in archive["기록"]:
        key = (entry["날짜"], entry["학급"], entry["교시"])
        require(key in past, "미등록 또는 중복 학급 교시")
        term, raw = past.pop(key)
        require((term, raw) == (entry["학기"], entry["나이스 과목"]), "나이스 원문 불일치")
        counted, category = classify(config, key[0], term, raw, entry["분류"] == "고사")
        # 보관본은 고사를 0으로 기록했다. 원본 대조를 마치고 새 시수표에만 교과를 인정한다.
        archived = "" if category == "고사" else counted
        require((archived, category, int(bool(archived))) ==
                (entry["시수 과목"], entry["분류"], entry["학급 시수"]), "학급 시수 불일치")
        cells[key] = (term, raw, counted, category)
    require(not past, "누락된 나이스 학급 교시")
    start = (date.fromisoformat(config["cutoff"]) + timedelta(days=1)).isoformat()
    future = json.loads((folder / "20261215-20270228.json").read_text("utf-8"))
    plan = public_slots(future, config, start, config["to"])
    annual = annual_file.read_bytes()
    require(hashlib.sha256(annual).hexdigest() == config["refresh"]["sha256"], "갱신 원자료가 변경됐습니다")
    latest = public_slots(json.loads(annual), config, config["from"], config["to"])
    require(latest.keys() == cells.keys() | plan.keys(), "갱신 자료의 학급 교시 불일치")
    require(all(latest[key] == cell[:2] for key, cell in cells.items()), "보관 기간의 나이스 원문 불일치")
    changes = sum(latest[key] != previous for key, previous in plan.items())
    require(changes == config["refresh"]["changes"], "갱신 교시 건수 불일치")
    for key in plan:
        term, raw = latest[key]
        cells[key] = (term, raw, *classify(config, key[0], term, raw))
    return cells


def build(cells, config):
    catalog = sorted(set(cells.values()))
    codes = {value: index for index, value in enumerate(catalog, 1)}
    days, rows = {}, []
    for (day, group, period), value in sorted(cells.items()):
        grid = days.setdefault(day, [0] * (len(config["classes"]) * config["periods"]))
        grid[config["classes"].index(group) * config["periods"] + period - 1] = codes[value]
        term, raw, counted, category = value
        rows.append([day, term, group, period, raw, counted, category])
    for key in ("history", "plan"):
        section = [row for row in rows if (row[0] <= config["cutoff"]) == (key == "history")]
        require(config[key] == {"slots": len(section), "lessons": sum(bool(row[5]) for row in section)},
                "집계 건수 불일치")
    require(sum(row[6] == "고사" for row in rows) == config["exams"]["slots"], "고사 교시 건수 불일치")
    require(rows[-1][0] == config["coverageEnd"], "마지막 제공일 불일치")
    snapshot = {"digest": hash_value([config, rows]), "catalog": catalog, "days": list(days.items())}
    require(unpack(config, snapshot) == rows, "압축 복원 불일치")
    return snapshot


def serialize(snapshot):
    # 날짜별 한 줄씩 기록해 갱신 전후 달라진 날짜를 검토할 수 있게 한다.
    def compact(value):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    lines = [f'{{"digest":"{snapshot["digest"]}",', '"catalog":[']
    lines += [",\n".join(map(compact, snapshot["catalog"])), '],"days":[']
    lines += [",\n".join(map(compact, snapshot["days"])), "]}"]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("사용법: python scripts/build-neis-class-hours.py 보관자료폴더 연간나이스원문.json")
    rules = profile()
    snapshot = build(collect(Path(sys.argv[1]), Path(sys.argv[2]), rules), rules)
    (ASSETS / "class-hours-2026.json").write_bytes(serialize(snapshot).encode("utf-8"))
    print(f'{rules["refresh"]["date"]} 기준 {len(snapshot["days"])}일분 검증 완료 '
          f'(과목 변경 {rules["refresh"]["changes"]}교시, 고사 인정 {rules["exams"]["slots"]}교시)')
