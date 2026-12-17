"""전체시간표(강의실) 합성 엑셀의 기간·교과·파일 거부 검증."""
import io
import json
import os
import subprocess
import sys
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
from xml.sax.saxutils import escape

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/main/api/neis"))
from _class_hours import profile
from _internal_xlsx import parse_isolated, parse_workbook, MAX_FILE_BYTES
from _provider import NeisError
from _inspection.inspection import CT, REL, MAIN_TYPES, OFFICE_RELS

CONFIG = profile()
CONFIG["exclusions"]["행사"].append("캠프")
NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
OFFICE = OFFICE_RELS[0]
SHEET = "xl/worksheets/sheet1.xml"
SST = "xl/sharedStrings.xml"
BOOK = "xl/workbook.xml"
COLUMNS = "DEFHIJKLM"


def workbook():
    strings = ["", "디지털 리터러시(중)(교사갑)", "(자)진로탐색활동(교사을)",
               "동아리활동(교사갑),동아리활동(교사을)", "(창)자율·자치활동(교사을)",
               "[보강]영어(교사갑)", "(자)주제선택활동(교사을)", "캠프", "수학(교사갑)", "도덕(교사을)"]
    body = []

    def write(index, fields):
        cells = []
        for col, value in sorted(fields.items()):
            ref = col + str(index)
            if isinstance(value, int):
                cells.append(f'<c r="{ref}" t="s"><v>{value}</v></c>')
            elif col == "C" and index >= 8:
                cells.append(f'<c r="{ref}" t="n"><v>{value}</v></c>')
            else:
                cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{escape(value)}</t></is></c>')
        body.append(f'<row r="{index}">' + "".join(cells) + "</row>")

    for n in (1, 2, 3):
        write(n, {})
    write(4, {"B": "전체시간표 (강의실)"})
    write(5, {"B": "2026 학년도 1 학기 전체 학년"})
    write(6, {"B": "일자", "C": "교시", "D": "1학년", "H": "2학년", "K": "3학년"})
    write(7, {col: f"{i%3+1}({i//3+1}학년 {i%3+1}반)" for i, col in enumerate(COLUMNS)})
    for d, day in enumerate(("2026.03.09.(월요일)", "2026.03.10.(화요일)")):
        for p in range(1, 13):
            fields = {col: i if p == 1 and d == 0 else 0 for i, col in enumerate(COLUMNS, 1)}
            fields["C"] = f"{p}.0"
            if p in (1, 4):
                fields["B"] = day
            write(7 + d * 12 + p, fields)
    write(32, {})
    return {
        "[Content_Types].xml": f'<Types xmlns="{CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                              f'<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="{MAIN_TYPES["xlsx"]}"/></Types>',
        "_rels/.rels": f'<Relationships xmlns="{REL}"><Relationship Id="r1" Type="{OFFICE}officeDocument" Target="xl/workbook.xml"/></Relationships>',
        BOOK: f'<workbook xmlns="{NS}" xmlns:r="{OFFICE[:-1]}"><sheets><sheet name="sheet1" sheetId="1" r:id="r1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="{REL}"><Relationship Id="r1" Type="{OFFICE}worksheet" Target="worksheets/sheet1.xml"/>'
                                    f'<Relationship Id="r2" Type="{OFFICE}sharedStrings" Target="sharedStrings.xml"/></Relationships>',
        SST: f'<sst xmlns="{NS}">' + "".join(f"<si><t>{v}</t></si>" for v in strings) + "</sst>",
        # 나이스 파일은 dimension이 A1이어도 인쇄된 모든 행을 읽어야 한다.
        SHEET: f'<worksheet xmlns="{NS}"><dimension ref="A1"/><sheetData>' + "".join(body) + "</sheetData></worksheet>",
    }


def pack(parts):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as out:
        for name, xml in parts.items():
            out.writestr(name, xml)
    return buf.getvalue()


class InternalWorkbookTest(unittest.TestCase):
    def rejected(self, raw):
        with self.assertRaises(NeisError) as error:
            parse_workbook(raw, CONFIG)
        self.assertEqual(str(error.exception), "INVALID_INPUT")

    def refuse_edits(self, *changes):
        for path, before, after in changes:
            with self.subTest(path=path, text=after):
                parts = workbook()
                self.assertIn(before, parts[path])
                parts[path] = parts[path].replace(before, after, 1)
                self.rejected(pack(parts))

    def test_dates_include_empty_day_and_teacher_names_do_not_escape(self):
        value = parse_workbook(pack(workbook()), CONFIG)
        self.assertEqual((value["semester"], value["from"], value["to"]), (1, "2026-03-09", "2026-03-10"))
        self.assertNotIn("교사", json.dumps(value, ensure_ascii=False))
        self.assertEqual(value["rows"], [["2026-03-09", cl, 1, s] for cl, s in zip(
            CONFIG["classes"], ["디지털 리터러시(중)", "(자)진로탐색활동", "동아리활동", "(창)자율·자치활동",
                                "[보강]영어", "(자)주제선택활동", "캠프", "수학", "도덕"])])

    def test_teachers_only_for_explicit_preview(self):
        parts = workbook()
        parts[SST] = parts[SST].replace("수학(교사갑)", "수학(교사갑_중복)").replace("도덕(교사을)", "도덕(교사을),도덕")
        raw = pack(parts)
        items = parse_isolated(raw, CONFIG, include_teachers=True)["rows"]
        self.assertEqual([r[:4] for r in items], parse_workbook(raw, CONFIG)["rows"])
        self.assertEqual([r[4] for r in items[:3]], [["교사갑"], ["교사을"], ["교사갑", "교사을"]])
        self.assertEqual([r[4] for r in items[-3:]], [[], [], []])

    def test_nonmatching_header_or_school_classes(self):
        self.refuse_edits((SHEET, "전체시간표 (강의실)", "전체시간표 (교사)"),
                          (SHEET, "2026 학년도", "2025 학년도"), (SHEET, "1 학기", "3 학기"),
                          (SHEET, "1학년 2반", "1학년 1반"), (SHEET, "2(1학년 2반)", "1(1학년 1반)"),
                          (SHEET, "교시", "과목"), (SHEET, ">2학년<", ">1학년<"))

    def test_ambiguous_or_personal_content(self):
        self.refuse_edits((SST, "동아리활동(교사을)", "영어(교사을)"),
                          (SST, "수학(교사갑)", "교사갑"), (SST, "도덕(교사을)", "도덕(교사을)추가"),
                          (SST, "수학(교사갑)", "수학(교사갑),"), (SST, "캠프", "미확인 과목"),
                          (SHEET, 'r="H8" t="s"><v>4', 'r="H8" t="s"><v>999'))

    def test_missing_period_day_or_class_cells_cannot_erase_history(self):
        self.refuse_edits((SHEET, "2026.03.09.", "2026.02.09."), (SHEET, "월요일", "화요일"),
                          (SHEET, "03.10.(화요일)", "03.11.(수요일)"), (SHEET, 'r="9"', 'r="8"'),
                          (SHEET, 'r="D8"', 'r="D9"'), (SHEET, 'r="D8"', 'r="E8"'),
                          (SHEET, 'r="D8"', 'r="N8"'), (SHEET, '<c r="M9" t="s"><v>0</v></c>', ''),
                          (SHEET, 'r="D15" t="s"><v>0', 'r="D15" t="s"><v>1'),
                          (SHEET, '<v>2.0</v>', '<v>1.0</v>'), (SHEET, 'r="F8" t="s"><v>3', 'r="F8" t="s"><v>0'))

    def test_formula_hidden_and_second_sheet(self):
        self.refuse_edits((BOOK, 'name="sheet1"', 'name="sheet1" state="hidden"'),
                          (BOOK, "</sheets>", '<sheet name="sheet2" sheetId="2" r:id="r1"/></sheets>'),
                          (BOOK, 'r:id="r1"', 'r:id="r2"'), (SHEET, '<row r="8">', '<row r="8" hidden="1">'),
                          (SHEET, "<sheetData>", '<cols><col min="4" max="4" hidden="1"/></cols><sheetData>'),
                          (SHEET, '<v>1.0</v>', '<f>SUM(1)</f><v>1.0</v>'),
                          ("xl/_rels/workbook.xml.rels", "</Relationships>",
                           f'<Relationship Id="r3" Type="{OFFICE}hyperlink" Target="https://example.invalid/" TargetMode="External"/></Relationships>'))

    def test_invalid_or_unsafe_archive(self):
        for raw in (b"", b"PK", b"x" * (MAX_FILE_BYTES + 1), pack(workbook())[:-4],
                    pack({**workbook(), "xl/vbaProject.bin": "x"}),
                    pack({**workbook(), "large.xml": "<x>"+"x"*200000+"</x>"}),
                    pack({**workbook(), "../test.xml": "<x/>"})):
            self.rejected(raw)
        self.refuse_edits((SST, "<sst ", '<!DOCTYPE sst [<!ENTITY bad "x">]><sst '))

    def test_page_layout_cannot_hide_another_class_or_period(self):
        parts = workbook()
        merges = '<mergeCells><mergeCell ref="B8:B19"/><mergeCell ref="F8:G8"/></mergeCells>'
        parts[SHEET] = parts[SHEET].replace("</worksheet>", merges + "</worksheet>")
        self.assertEqual(len(parse_workbook(pack(parts), CONFIG)["rows"]), 9)
        for changed in ("F8:H8", "F8:G9", "B19:B20", "F7:F8"):
            bad = {**parts, SHEET: parts[SHEET].replace("F8:G8", changed)}
            self.rejected(pack(bad))

    def test_isolated_second_term(self):
        parts = workbook()
        parts[SHEET] = parts[SHEET].replace("1 학기", "2 학기").replace("03.09.(월", "08.17.(월").replace("03.10.(화", "08.18.(화")
        value = parse_isolated(pack(parts), CONFIG)
        self.assertEqual((value["semester"], value["from"], len(value["rows"])), (2, "2026-08-17", 9))

    def test_isolation_and_timeout(self):
        with patch.dict(os.environ, {"SUPABASE_SERVICE_ROLE_KEY": "test", "NEIS_API_KEY": "test"}), \
                patch("subprocess.run", side_effect=subprocess.TimeoutExpired("parser", 7)) as run:
            with self.assertRaises(NeisError):
                parse_isolated(pack(workbook()), CONFIG)
            self.assertNotIn("NEIS_API_KEY", run.call_args.kwargs["env"])
            self.assertNotIn("SUPABASE_SERVICE_ROLE_KEY", run.call_args.kwargs["env"])


class Result(unittest.TextTestResult):
    def addSuccess(self, test):
        super().addSuccess(test)
        print("  ✓ " + test.id().rsplit(".", 1)[-1])


if __name__ == "__main__":
    unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result))
