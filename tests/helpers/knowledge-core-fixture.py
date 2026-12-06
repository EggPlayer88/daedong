"""실제 추출기를 통과한 학교자료 원본을 브라우저 합성 전송에 제공한다."""
import base64
import io
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'tests'), str(ROOT / 'apps/main/api/workhub-documents')]
from _knowledge_text import extract_text
from _knowledge_xlsx import extract_xlsx
from _guided_hwpx import HP
from test_workhub_xlsx_structure_server import parts, package, NS


def hwpx():
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w') as archive:
        archive.writestr('mimetype', 'application/hwp+zip')
        archive.writestr('Contents/content.hpf', '<manifest/>')
        archive.writestr('META-INF/container.xml', '<container/>')
        archive.writestr('Contents/section0.xml', f'<s xmlns:hp="{HP}"><hp:p><hp:run><hp:t>출장 후 7일 이내에 담당자에게 제출합니다.<hp:lineBreak/>영수증을 첨부합니다.</hp:t></hp:run><hp:run><hp:pic/></hp:run></hp:p></s>')
    return output.getvalue()


def xlsx():
    data = parts()
    data['xl/workbook.xml'] = data['xl/workbook.xml'].replace('name="시험"', 'name="업무 매뉴얼"')
    data['xl/worksheets/sheet1.xml'] = f'<worksheet xmlns="{NS}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>출장 보고</t></is></c><c r="B1" t="inlineStr"><is><t>출장 후 7일 이내에 담당자에게 제출합니다.\n영수증을 첨부합니다.</t></is></c><c r="C1"><f>SUM(A2:B2)</f><v>2</v></c><c r="D1"><f>SUM(A2:B2)</f><v/></c></row><row r="2" hidden="1"><c r="A2" t="inlineStr"><is><t>숨긴 내용은 근거에 넣지 않음</t></is></c></row></sheetData></worksheet>'
    return package(data)


result = {}
for extension, raw, parser in [('hwpx', hwpx(), extract_text), ('xlsx', xlsx(), extract_xlsx)]:
    result[extension] = {'name': f'출장 업무 매뉴얼.{extension}', 'base64': base64.b64encode(raw).decode(), 'extraction': parser(raw)}
print(json.dumps(result, ensure_ascii=False))
