"""격리된 합성 PostgreSQL의 TD1 개체만 기존 INT-25 기준에 더한다."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
OUTPUT = HERE / "INT-26_날짜별수업_통합점검.sql"


def integrated(chain):
    base = next((HERE.parent / "te1").glob("INT-25_*.sql")).read_text("utf-8")
    _, raw, tail = base.split("$int25data$")
    tail = tail.replace("'teacher_roster_transition')", "'teacher_roster_transition','timetable_dated')")
    catalog = tail.split("got AS (\n", 1)[1].split("\n),\nmiss AS", 1)[0]
    delta = [
        ["TD1-01", kind, key, attrs]
        for kind, key, attrs, _ in chain.q(catalog)
        if key == "timetable_dated" or key.startswith(("timetable_dated.", "public.workhub_timetable_dated_"))
    ]
    chain.H.check("TD1 공개·내부 함수 수", sum(r[1] == "function" for r in delta) == 7)
    chain.H.check("TD1 개별 원장", sum(r[1] == "table" for r in delta) == 1)
    packed = json.loads(raw)
    attrs = [None if ids is None else dict(packed["p"][i] for i in ids) for ids in packed["a"]]
    rows = [[packed["s"][s], packed["t"][t], packed["k"][k], attrs[a]] for s, t, k, a in packed["r"]]
    encode = chain.B.B.B.B.MP.S3.S2.S1.encode
    payload = json.dumps(encode(rows + sorted(delta)), ensure_ascii=False, separators=(",", ":"))
    once = chain.B.replace_once
    tail = tail.replace("INT-25-", "INT-26-").replace("64단계", "65단계")
    prev = "('TE1-01',63,'TC1-01')"
    tail = once(tail, prev, prev + ",\n ('TD1-01',64,'TE1-01')")
    tail = once(tail, "WHEN s.stage = 'TE1-01' THEN",
                """WHEN s.stage = 'TD1-01' THEN (to_regclass('timetable_dated.requests') IS NOT NULL)::int
                 + (to_regprocedure('public.workhub_timetable_dated_commit(text,text,boolean)') IS NOT NULL)::int
              WHEN s.stage = 'TE1-01' THEN""")
    tail = once(tail, "'TC1-01','TE1-01')", "'TC1-01','TE1-01','TD1-01')")
    return ("-- INT-26 전체 통합 점검. INT-25 및 TD1-01 포함. 읽기 전용 18행, 12·13 info.\n"
            "WITH packed(v) AS (VALUES ($int26data$" + payload + "$int26data$" + tail)


def verify(chain, write=False):
    source = integrated(chain)
    chain.run_checks("INT-26", source)
    if write:
        OUTPUT.write_text(source, encoding="utf-8", newline="\n")
    else:
        chain.H.check("INT-26 재생성 일치", OUTPUT.read_text("utf-8") == source)
