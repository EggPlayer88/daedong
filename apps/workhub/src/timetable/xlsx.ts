import { packTable } from '../files/table-workbook'
import { readBoundedPackage } from '../files/bounded-package'
import limits from './workbook-limits.json'

export type WorkbookSheet = { name: string; rows: string[][]; hidden?: boolean }
export class TimetableWorkbookError extends Error {
  constructor(message: string) { super(message); this.name = 'TimetableWorkbookError' }
}
const fail = (message = '시간표 양식으로 저장한 XLSX 파일인지 확인해 주세요.'): never => { throw new TimetableWorkbookError(message) }
const relns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
function checkSheet(sheet: WorkbookSheet) {
  if (!sheet.name || sheet.name.length > 31 || /[\\/?*\[\]:]/.test(sheet.name) || sheet.rows.length > limits.rows) fail()
  for (const row of sheet.rows) {
    if (row.length > limits.columns) fail()
    for (const cell of row) if (typeof cell !== 'string' || cell.length > limits.cellChars || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(cell)) fail('엑셀 셀의 길이나 문자를 확인해 주세요.')
  }
}

// 모든 값은 문자열 셀이다. =, + 등으로 시작하는 교사 입력을 수식으로 만들지 않는다.
export function writeTimetableXlsx(sheets: WorkbookSheet[]): Uint8Array {
  if (!sheets.length || sheets.length > limits.sheets || new Set(sheets.map(s => s.name)).size !== sheets.length || sheets.every(s => s.hidden)) fail()
  sheets.forEach(checkSheet)
  const result = packTable(sheets, limits.expandedBytes, fail)
  if (result.length > limits.fileBytes) fail('엑셀 파일 크기가 한도를 넘습니다.')
  return result
}

function unzipWorkbook(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length < 22 || bytes.length > limits.fileBytes) fail('XLSX 파일은 8 MiB 이하로 올려 주세요.')
  return readBoundedPackage(bytes, limits, fail)
}

function parseXml(bytes: Uint8Array | undefined): XMLDocument {
  if (!bytes) fail('필수 시트 또는 엑셀 파일 구조가 없습니다.')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail()
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) fail('엑셀의 XML 내용을 읽지 못했습니다.')
  return doc
}
const descendants = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name))
const textNodes = (node: Element) => descendants(node, 't').map(t => t.textContent ?? '').join('')
function readSheet(doc: XMLDocument, shared: string[]): string[][] {
  if (descendants(doc, 'f').length || descendants(doc, 'mergeCell').length) fail('입력 양식에는 수식이나 병합 셀을 사용하지 말고 값을 입력해 주세요.')
  const rows: string[][] = [], seen = new Set<number>()
  for (const row of descendants(doc, 'row')) {
    const n = Number(row.getAttribute('r'))
    if (!Number.isSafeInteger(n) || n < 1 || n > limits.rows || seen.has(n)) fail()
    seen.add(n); const cells: string[] = [], used = new Set<number>()
    for (const cell of Array.from(row.children)) {
      if (cell.localName !== 'c') continue
      const ref = /^([A-Z]+)([1-9][0-9]*)$/.exec(cell.getAttribute('r') ?? '')
      if (!ref || Number(ref[2]) !== n) return fail()
      const column = [...ref[1]].reduce((v, char) => v * 26 + char.charCodeAt(0) - 64, 0) - 1
      if (column >= limits.columns || used.has(column)) fail()
      used.add(column)
      const kind = cell.getAttribute('t'), value = descendants(cell, 'v')[0]?.textContent ?? ''
      let result: string
      if (kind === 'inlineStr') result = textNodes(cell)
      else if (kind === 's') { const index = Number(value); if (!/^\d+$/.test(value) || !Number.isSafeInteger(index) || index >= shared.length) fail(); result = shared[index] }
      else if (kind === null || kind === 'n' || kind === 'str') result = value
      else return fail('문자·숫자만 입력한 시간표 양식을 사용해 주세요.')
      if (result.length > limits.cellChars) fail()
      cells[column] = result
    }
    rows[n - 1] = Array.from({ length: cells.length }, (_, i) => cells[i] ?? '')
  }
  return Array.from({ length: rows.length }, (_, i) => rows[i] ?? [])
}
export function readTimetableXlsx(bytes: Uint8Array, require1900Dates = false): WorkbookSheet[] {
  try {
    const files = unzipWorkbook(bytes)
    const types = parseXml(files.get('[Content_Types].xml'))
    if (!descendants(types, 'Override').some(e => e.getAttribute('ContentType') === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml')) fail()
    // 원격 연결은 읽거나 실행하지 않는다. 가져오기 양식에는 외부 참조도 받지 않는다.
    for (const [name, content] of files) if (name.endsWith('.rels') && descendants(parseXml(content), 'Relationship').some(e => e.getAttribute('TargetMode') === 'External')) fail('외부 연결이 없는 시간표 양식을 올려 주세요.')
    const workbook = parseXml(files.get('xl/workbook.xml')), rels = descendants(parseXml(files.get('xl/_rels/workbook.xml.rels')), 'Relationship')
    if (require1900Dates && descendants(workbook, 'workbookPr').some(e => !['0','false'].includes(e.getAttribute('date1904') ?? '0'))) fail('1900 날짜 체계로 저장한 파일을 사용하세요.')
    const shared = files.has('xl/sharedStrings.xml') ? descendants(parseXml(files.get('xl/sharedStrings.xml')), 'si').map(textNodes) : []
    if (shared.length > limits.rows * limits.columns || shared.some(s => s.length > limits.cellChars)) fail()
    const elements = descendants(workbook, 'sheet')
    if (!elements.length || elements.length > limits.sheets) fail()
    const sheets = elements.map(sheet => {
      const name = sheet.getAttribute('name') ?? '', id = sheet.getAttributeNS(relns, 'id'), matches = rels.filter(r => r.getAttribute('Id') === id)
      if (!id || matches.length !== 1 || matches[0].getAttribute('Type') !== `${relns}/worksheet`) fail()
      const target = matches[0].getAttribute('Target') ?? ''
      if (target.includes('..') || target.includes('\\') || !/^(?:\/xl\/|worksheets\/)/.test(target)) fail()
      const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target
      const result = { name, rows: readSheet(parseXml(files.get(path)), shared), hidden: sheet.getAttribute('state') !== null && sheet.getAttribute('state') !== 'visible' }
      checkSheet(result); return result
    })
    if (new Set(sheets.map(s => s.name)).size !== sheets.length) fail()
    return sheets
  } catch (error) { if (error instanceof TimetableWorkbookError) throw error; return fail() }
}
