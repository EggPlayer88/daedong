"""XLSX 학교자료 값·위치·누락과 실제 서버 인계를 합성 파일로 검증한다."""
import copy
import hashlib
import io
import json
import sys
import unittest
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'apps/main/api/workhub-documents'))
from _knowledge_xlsx import extract_xlsx, extract_isolated, ExtractionError, LIMITS, numeric_text
from _knowledge_import import run, basic
from test_workhub_xlsx_structure_server import parts, package, NS, REL, OFFICE_RELS, isolated_without_site


def sample(body=None, **changes):
    data = parts()
    if body is None:
        body = '<row r="1"><c r="A1" t="inlineStr"><is><t>학교 규정\n원문</t></is></c><c r="B1"><v>12.5</v></c><c r="C1"><f>SUM(A2:B2)</f><v>7</v></c><c r="D1"><f>SUM(A2:B2)</f><v/></c></row>'
    data['xl/worksheets/sheet1.xml'] = f'<worksheet xmlns="{NS}"><sheetData>{body}</sheetData></worksheet>'
    data.update(changes)
    return package(data)


class Client:
    def __init__(self, raw):
        self.raw=raw; self.calls=[]; self.patch=None; self.finish_error=False; self.downloads=0

    def user(self, token):
        return '11111111-1111-4111-8111-111111111111'

    def rpc(self, name, args):
        self.calls.append((name, args))
        if name.endswith('_claim'):
            data=dict(state='leased',leaseToken='a'*64,leaseExpiresAt=(datetime.now(timezone.utc)+timedelta(minutes=1)).isoformat(),bucket='workhub-knowledge-files',path='school/member/file/original.xlsx',fileVersion=1,name='학교규정.xlsx',bytes=len(self.raw),sha256=hashlib.sha256(self.raw).hexdigest(),storageObjectId='22222222-2222-4222-8222-222222222222')
            if self.patch:
                data.update(self.patch)
        else:
            if self.finish_error:
                raise basic.CheckError('RESULT_UNKNOWN')
            data=args['p_result']
        return dict(contract='knowledge-import.v1',schoolId='school',memberId='member',data=data)

    def download(self, bucket, path, maximum):
        self.downloads+=1
        return self.raw


class Tests(unittest.TestCase):
    def test_values_and_caches(self):
        raw=sample(); value=extract_xlsx(raw)
        self.assertEqual(value['fileSha256'],hashlib.sha256(raw).hexdigest())
        self.assertEqual(value['blocks'][0]['text'],'[시험 / A1] 학교 규정\n원문\n[시험 / B1] 12.5\n[시험 / C1] 7')
        self.assertEqual(value['blocks'][0]['locator'],'시험 / A1:C1')
        self.assertEqual(value['cachedFormulas'],1)
        self.assertEqual(value['omissions']['uncachedFormulas'],1)
        self.assertEqual(value,extract_xlsx(raw))

    def test_hidden_and_merged(self):
        p=parts(); p['xl/workbook.xml']=p['xl/workbook.xml'].replace('</sheets>','<sheet name="숨김" sheetId="2" state="veryHidden" r:id="rId1"/></sheets>')
        p['xl/worksheets/sheet1.xml']=f'<worksheet xmlns="{NS}"><cols><col min="2" max="2" hidden="1"/></cols><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>보임</t></is></c><c r="B1"><v>77</v></c><c r="C1"><v>88</v></c></row><row r="2" hidden="1"><c r="A2"><v>99</v></c></row></sheetData><mergeCells><mergeCell ref="C1:D1"/></mergeCells></worksheet>'
        value=extract_xlsx(package(p))
        self.assertEqual(value['blocks'][0]['text'],'[시험 / A1] 보임')
        self.assertEqual(value['omissions'],dict(hiddenSheets=1,hiddenRows=1,hiddenColumns=1,mergedRanges=1,uncachedFormulas=0,objects=0,unsupportedCells=0))

    def test_shared_strings(self):
        p=parts(); p['xl/_rels/workbook.xml.rels']=p['xl/_rels/workbook.xml.rels'].replace('</Relationships>',f'<Relationship Id="s" Type="{OFFICE_RELS[0]}sharedStrings" Target="sharedStrings.xml"/></Relationships>')
        p['xl/sharedStrings.xml']=f'<sst xmlns="{NS}"><si><r><t>한글</t></r><r><t> 원문</t></r><rPh><t>발음</t></rPh></si></sst>'
        p['xl/worksheets/sheet1.xml']=f'<worksheet xmlns="{NS}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>'
        self.assertEqual(extract_xlsx(package(p))['blocks'][0]['text'],'[시험 / A1] 한글 원문')
        for bad in ('-1','1','not-an-index'):
            with self.subTest(bad=bad),self.assertRaises(ExtractionError):
                extract_xlsx(package({**p,'xl/worksheets/sheet1.xml':p['xl/worksheets/sheet1.xml'].replace('<v>0</v>',f'<v>{bad}</v>')}))

    def test_duplicate_names_and_cells(self):
        p=parts(); p['xl/workbook.xml']=p['xl/workbook.xml'].replace('</sheets>','<sheet name="시험" sheetId="2" r:id="rId1"/></sheets>')
        with self.assertRaises(ExtractionError):extract_xlsx(package(p))
        with self.assertRaises(ExtractionError):extract_xlsx(sample('<row r="1"><c r="A1"><v>1</v></c><c r="A1"><v>2</v></c></row>'))

    def test_strict_namespace(self):
        p=parts()
        for key,value in p.items():
            p[key]=value.replace(NS,'http://purl.oclc.org/ooxml/spreadsheetml/main').replace(OFFICE_RELS[0],OFFICE_RELS[1]).replace(OFFICE_RELS[0][:-1],OFFICE_RELS[1][:-1])
        self.assertEqual(extract_xlsx(package(p))['blocks'][0]['text'],'[시험 / A1] 3\n[시험 / B1] 6')

    def test_common_number_formats(self):
        self.assertEqual(numeric_text('1',14,{},False),'1900-01-01')
        self.assertEqual(numeric_text('1',14,{},True),'1904-01-02')
        self.assertEqual(numeric_text('.5',20,{},False),'12:00:00')
        self.assertEqual(numeric_text('.125',10,{},False),'12.50%')
        self.assertEqual(numeric_text('61.5',22,{},False),'1900-03-01 12:00:00')
        self.assertIn('가상 날짜',numeric_text('60',14,{},False))
        self.assertIn('원값 · 표시 서식 yyyy-mm',numeric_text('45300',164,{164:'yyyy-mm'},False))

    def test_styles_are_connected(self):
        p=parts(); p['xl/_rels/workbook.xml.rels']=p['xl/_rels/workbook.xml.rels'].replace('</Relationships>',f'<Relationship Id="s" Type="{OFFICE_RELS[0]}styles" Target="styles.xml"/></Relationships>')
        p['xl/styles.xml']=f'<styleSheet xmlns="{NS}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'
        p['xl/worksheets/sheet1.xml']=f'<worksheet xmlns="{NS}"><sheetData><row r="1"><c r="A1" s="1"><v>61</v></c></row></sheetData></worksheet>'
        self.assertIn('1900-03-01',extract_xlsx(package(p))['blocks'][0]['text'])
        for bad in ('-1','2'):
            with self.subTest(bad=bad),self.assertRaises(ExtractionError):extract_xlsx(package({**p,'xl/worksheets/sheet1.xml':p['xl/worksheets/sheet1.xml'].replace('s="1"',f's="{bad}"')}))

    def test_dangerous_files_not_extracted(self):
        for formula in ('WEBSERVICE("https://example.com")',"'[secret.xlsx]Sheet1'!A1",'cmd|topic!A1'):
            with self.subTest(formula=formula),self.assertRaises(ExtractionError):extract_xlsx(package(parts(formula)))
        with self.assertRaises(ExtractionError):extract_xlsx(b'not a zip')

    def test_limits_and_empty(self):
        with patch.dict(LIMITS,maxCharacters=10),self.assertRaises(ExtractionError):extract_xlsx(sample())
        with patch.dict(LIMITS,maxBlocks=1),self.assertRaises(ExtractionError):extract_xlsx(sample('<row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c></row>'))
        with self.assertRaises(ExtractionError):extract_xlsx(sample('<row r="1"><c r="A1"><f>SUM(B1:B2)</f></c></row>'))

    def test_real_isolated_process(self):
        raw=sample(); self.assertEqual(extract_xlsx(raw),extract_isolated(raw))

    def test_extract_without_automatic_site_packages(self):
        raw = sample()
        with isolated_without_site(self):
            self.assertEqual(extract_isolated(raw), extract_xlsx(raw))

    def test_server_round_trip(self):
        client=Client(sample()); value=run(dict(memberId='member',fileId='file',requestKey='request-one'),'Bearer '+'a'*30,client)
        self.assertEqual(value['data']['extraction']['profile'],'xlsx_text_v1')
        self.assertEqual(client.calls[-1][1]['p_result'],value['data'])
        self.assertEqual(len(client.calls),2)

    def test_server_rejects_cross_format_path(self):
        client=Client(sample());client.patch={'path':'school/member/file/original.hwpx'}
        with self.assertRaises(basic.CheckError):run(dict(memberId='member',fileId='file',requestKey='request-one'),'Bearer '+'a'*30,client)
        self.assertEqual(client.downloads,0)

    def test_unknown_finish_is_not_success(self):
        client=Client(sample());client.finish_error=True
        with self.assertRaises(basic.CheckError) as error:run(dict(memberId='member',fileId='file',requestKey='request-one'),'Bearer '+'a'*30,client)
        self.assertEqual(error.exception.code,'RESULT_UNKNOWN')


class Result(unittest.TextTestResult):
    def addSuccess(self,test):super().addSuccess(test);print('  ✓ '+test.id())
    def addFailure(self,test,error):super().addFailure(test,error);print('  ✗ '+test.id())
    def addError(self,test,error):super().addError(test,error);print('  ✗ '+test.id())


if __name__=='__main__':unittest.main(testRunner=unittest.TextTestRunner(resultclass=Result,verbosity=0))
