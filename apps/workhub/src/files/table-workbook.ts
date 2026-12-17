import { zipSync, strToU8 } from 'fflate'

const xml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const relns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const colName = (index: number): string =>
  index < 26
    ? String.fromCharCode(65 + index)
    : colName(Math.floor(index / 26) - 1) + String.fromCharCode(65 + (index % 26))

// 이미 검증한 표를 새 통합 문서로 만든다. 원본 압축 항목이나 작성자 정보는 복사하지 않는다.
export function packTable(
  sheets: { name: string; rows: string[][]; hidden?: boolean }[],
  expandedBytes: number,
  fail: (message: string) => never,
  numeric?: ReadonlySet<number>,
) {
  const files: Record<string, Uint8Array> = {}
  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
  )
  files['_rels/.rels'] = strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relns}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  )
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${ns}" xmlns:r="${relns}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.hidden ? ' state="hidden"' : ''}/>`).join('')}</sheets></workbook>`,
  )
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${relns}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="style" Type="${relns}/styles" Target="styles.xml"/></Relationships>`,
  )
  files['xl/styles.xml'] = strToU8(
    `<?xml version="1.0"?><styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF245B99"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  )
  sheets.forEach((sheet, i) => {
    const width = Math.max(1, ...sheet.rows.map((row) => row.length))
    const body = sheet.rows
      .map(
        (row, y) =>
          `<row r="${y + 1}">${row.map((value, x) => (y > 0 && numeric?.has(x) && /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? `<c r="${colName(x)}${y + 1}" t="n"><v>${value.trim()}</v></c>` : `<c r="${colName(x)}${y + 1}" t="inlineStr" s="${y === 0 ? 1 : 0}"><is><t xml:space="preserve">${xml(numeric ? value.replace(/_x([0-9a-f]{4})_/gi, '_x005F_x$1_') : value)}</t></is></c>`)).join('')}</row>`,
      )
      .join('')
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="${width}" width="24" customWidth="1"/></cols><sheetData>${body}</sheetData>${sheet.rows.length > 1 ? `<autoFilter ref="A1:${colName(width - 1)}${sheet.rows.length}"/>` : ''}</worksheet>`,
    )
  })
  if (Object.values(files).reduce((n, b) => n + b.length, 0) > expandedBytes)
    fail('엑셀 자료가 한 번에 처리할 수 있는 크기를 넘습니다.')
  return zipSync(files, { level: 6 })
}
