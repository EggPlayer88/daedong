import { formGuide } from './form-guidance'
import { guidedSheet } from './xlsx-guided'
import { guidedHangul } from './hwpx-guided'
import { mappedTable } from './hwpx-table-fields'
import { strToU8, zipSync, type Zippable } from 'fflate'
import { readBoundedPackage } from '../files/bounded-package'
import { FILE_TECHNICAL_LIMITS } from '../files/contracts'
import excel from '../../../main/api/collections/_assets/xlsx-structure.json'
import hangul from '../../../main/api/collections/_assets/hwpx-basic.json'
import guided from '../../../main/api/workhub-documents/_assets/guided-limits.json'
import { fieldError, limits, makeField, type Field, type Plan, type QuestionSource } from './quick-form'

type Package = Map<string, Uint8Array>
export type ResultRow = { row: number; values: string[] }
type Writer = (parts: Package, fields: Field[], answers: ResultRow[]) => void
type Parsed = Omit<QuestionSource, 'hash'> & { write: Writer }
const fail = (message = '이 양식은 원본 파일로 받는 편이 안전합니다.'): never => {
  throw new Error(message)
}
const all = (el: Document | Element, tag: string) => Array.from(el.getElementsByTagNameNS('*', tag))
const children = (el: Element, tag: string) => Array.from(el.children).filter((e) => e.localName === tag)
const attr = (el: Element, key: string) => el.getAttribute(key) ?? ''
const read = (parts: Package, key: string) => {
  const data = parts.get(key)
  if (!data || data.length > excel.inspection.max_xml_bytes) return fail()
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(data)
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return fail()
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (all(doc, 'parsererror').length || doc.getElementsByTagName('*').length > guided.maxXmlNodes)
    return fail()
  return doc
}
function save(parts: Package, path: string, doc: Document) {
  parts.set(path, strToU8(new XMLSerializer().serializeToString(doc)))
  read(parts, path)
}
function pack(parts: Package) {
  const files: Zippable = Object.create(null)
  if (parts.has('mimetype')) files.mimetype = [parts.get('mimetype')!, { level: 0 }]
  for (const [key, bytes] of parts) if (key !== 'mimetype') files[key] = bytes
  return new Blob([new Uint8Array(zipSync(files, { level: 6 }))], {
    type: parts.has('mimetype')
      ? 'application/hwp+zip'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}
const templateTag = /\{\{\s*[A-Za-z_][\w.]*\s*\}\}/
const templateNotice = '자동 생성용 표시가 남아 있습니다. 교사가 작성할 수 있는 원본인지 확인한 뒤 파일로 받으세요.'
function checkTitle(text: string) {
  if (new RegExp(limits.signatureHint).test(text))
    fail('서명이나 첨부가 필요한 양식입니다. 작성한 파일을 그대로 받으세요.')
}
// 신규 등록에서만 쓰는 권고다. 공개한 계획은 종전의 해시·셀·문단 검사를 그대로 거친다.
function fileOnly(format: 'xlsx' | 'hwpx', reason: string, body: Field[] = []): Parsed {
  const headings = !fieldError(body) ? body : undefined
  return { format, fileReason: reason, fields: [], headings, rows: [], title: '', note: reason,
    write: () => fail() }
}
const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '')
const needsSignature = (s: string) =>
  /\((?:인|印|서명|서명또는인)\)|\[(?:인|印)\]|사진(?:을)?첨부|(?:^|[^부문도])서명란/.test(compact(s)) ||
  new RegExp(limits.signatureHint).test(compact(s))
const sequence = (s: string) => /^(?:순|순서|순번|연번|일련번호|no\.?)$/i.test(compact(s))
const cleanHeading = (s: string) => s && s.length <= limits.labelLength &&
  !/[□☐☑✓√@]|\d{3}[- .]?\d{3,4}|[\r\n].*[.:：]/.test(s)
const col = (s: string) => Array.from(s).reduce((n, v) => 26 * n + v.charCodeAt(0) - 64, 0)
function position(ref: string) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref)
  if (!match) return fail()
  return { name: match[1], x: col(match[1]), y: Number(match[2]) }
}

// 좁은 고정 폭의 칸에 한 줄 답변을 넣으면 Excel이 옆 칸 경계에서 글자를 잘라 인쇄한다.
// 원래 서식은 다른 셀과 공유하므로 새 응답 셀에만 복제한 정렬 서식을 연결한다.
function fitAnswerText(parts: Package, sheet: Document) {
  const path = 'xl/styles.xml'
  const columns = all(sheet,'col')
  const widths = new Map<string,number>()
  const copies = new Map<number,number>()
  let styles: XMLDocument | undefined
  let formats: Element | undefined
  let originals: Element[] = []
  function apply(cell: Element, id: string, text: string) {
    if (!parts.has(path) || !columns.length || /[\r\n]/.test(text)) return
    if (!widths.has(id)) {
      const x = col(id)
      const rule = columns.find(c => Number(attr(c,'min')) <= x && x <= Number(attr(c,'max')))
      widths.set(id,rule ? Number(attr(rule,'width')) : 0)
    }
    const width = widths.get(id)!
    // 열 너비는 기본 숫자 글자 단위다. 한글은 두 칸으로 추정하고 원본의 줄 바꿈은 우선한다.
    if (!(width > 0) || text.replace(/[^\x00-\x7f]/g,'xx').length < width) return
    if (!styles) {
      styles = read(parts,path)
      formats = all(styles,'cellXfs')[0]
      if (formats) originals = children(formats,'xf')
    }
    const index = Number(attr(cell,'s'))
    const original = originals[index]
    if (!formats || !original || !attr(cell,'s')) return
    const known = copies.get(index)
    if (known !== undefined) {
      cell.setAttribute('s',String(known))
      return
    }
    const xf = original.cloneNode(true) as Element
    let alignment = children(xf,'alignment')[0]
    if (alignment && (['wrapText','shrinkToFit'].some(k => ['1','true'].includes(attr(alignment,k))) ||
        attr(alignment,'textRotation') || /^(fill|justify|distributed)$/.test(attr(alignment,'horizontal')))) return
    if (!alignment) {
      alignment = styles.createElementNS(xf.namespaceURI, 'alignment')
      xf.insertBefore(alignment,xf.firstChild)
    }
    alignment.setAttribute('shrinkToFit','1')
    xf.setAttribute('applyAlignment','1')
    const next = originals.length + copies.size
    formats.appendChild(xf)
    formats.setAttribute('count',String(next+1))
    copies.set(index,next)
    cell.setAttribute('s',String(next))
  }
  return { apply, save: () => { if (styles && copies.size) save(parts,path,styles) } }
}

function spreadsheet(parts: Package, registering: boolean, saved?: Plan): Parsed {
  const book = read(parts, 'xl/workbook.xml'),
    sheets = all(book, 'sheet')
  if (!sheets.length || sheets.some((sheet) => !['', 'visible'].includes(attr(sheet, 'state'))))
    return fail('숨긴 시트가 있는 양식입니다. 파일로 받거나 공개할 시트만 올려 주세요.')
  const rels = all(read(parts, 'xl/_rels/workbook.xml.rels'), 'Relationship')
  let selected: { sheet: Element; key: string; doc: XMLDocument } | undefined
  const seen = new Set<string>()
  for (const sheet of sheets) {
    const rel = Array.from(sheet.attributes).find((a) => a.localName === 'id')?.value
    const target = rels.find((e) => attr(e, 'Id') === rel && attr(e, 'Type').endsWith('/worksheet'))
    if (!target || attr(target, 'TargetMode') === 'External') return fail()
    const path = attr(target, 'Target').replace(/^\/?xl\//, '')
    if (!/^worksheets\/[\w-]+\.xml$/.test(path) || seen.has(path)) return fail()
    seen.add(path)
    const key = 'xl/' + path,
      doc = read(parts, key)
    // 일부 엑셀 내보내기는 내용 없는 시트도 함께 만든다. 그 시트는 원본 그대로 둔다.
    if (doc.documentElement.localName !== 'worksheet' || all(doc, 'sheetData').length !== 1) return fail()
    if (!all(doc, 'c').length && !all(doc, 'row').length && !all(doc, 'mergeCell').length) continue
    if (selected) return fail('내용이 있는 시트가 여러 개입니다. 파일로 받거나 필요한 시트만 올려 주세요.')
    selected = { sheet, key, doc }
  }
  if (!selected) return fail()
  const { sheet, key, doc } = selected,
    ns = doc.documentElement.namespaceURI
  if (
    doc.documentElement.localName !== 'worksheet' ||
    !ns ||
    // Excel은 셀 선택 옵션만 남아 있고 보호 플래그가 없으면 시트를 잠그지 않는다.
    // 암호·잠금 설정이나 알 수 없는 속성이 있으면 기존처럼 원본 쓰기를 거부한다.
    all(doc, 'sheetProtection').some(p => !p.attributes.length || p.childElementCount ||
      Array.from(p.attributes).some(a => !['selectLockedCells','selectUnlockedCells'].includes(a.name) ||
        !['0','1','true','false'].includes(a.value))) ||
    all(doc, 'col').some((e) => ['1', 'true'].includes(attr(e, 'hidden')))
  )
    return fail()
  if (registering && all(doc,'control').length)
    return fileOnly('xlsx','엑셀에 직접 눌러야 하는 선택 상자가 있습니다. 동의·선택 항목을 원본에서 확인한 파일로 받으세요.')
  const shared = parts.has('xl/sharedStrings.xml')
    ? all(read(parts, 'xl/sharedStrings.xml'), 'si').map((el) =>
        all(el, 't')
          .map((x) => x.textContent)
          .join(''),
      )
    : []
  const value = (cell: Element) => {
    if (all(cell, 'f').length) return ''
    const v = children(cell, 'v')[0]?.textContent ?? '',
      type = attr(cell, 't')
    return (
      type === 's'
        ? (shared[Number(v)] ?? '')
        : type === 'inlineStr'
          ? all(cell, 't')
              .map((e) => e.textContent)
              .join('')
          : v
    ).trim()
  }
  const rows = all(doc, 'row'),
    cells = all(doc, 'c')
  if (cells.length > limits.maxCells || rows.some((r) => ['1', 'true'].includes(attr(r, 'hidden'))))
    return fail()
  const byRef = new Map(cells.map((c) => [attr(c, 'r'), c]))
  const rowMap = new Map(rows.map((r) => [Number(attr(r, 'r')), r]))
  if (
    byRef.size !== cells.length ||
    rowMap.size !== rows.length ||
    rows.some(
      (r, i) =>
        !Number.isInteger(+attr(r, 'r')) ||
        +attr(r, 'r') < 1 ||
        (i > 0 && +attr(r, 'r') <= +attr(rows[i - 1], 'r')),
    )
  )
    return fail()
  for (const [ref, cell] of byRef) if (rowMap.get(position(ref).y) !== cell.parentElement) return fail()
  const merge = all(doc, 'mergeCell').map((e) => attr(e, 'ref').split(':').map(position))
  const writable = (name: string, n: number) => {
    const cell = byRef.get(name + n),
      x = col(name)
    return (
      !merge.some(([a, b]) => !b || (x >= a.x && x <= b.x && n >= a.y && n <= b.y)) &&
      (!cell ||
        (!all(cell, 'f').length &&
          !value(cell) &&
          !children(cell, 'extLst').length &&
          attr(cell, 't') !== 's'))
    )
  }
  const header = rows.find((r) => children(r, 'c').filter((c) => value(c)).length >= 2)
  if (!header) return fail('항목명이 있는 표를 찾지 못했습니다. 파일로 받거나 직접 질문을 만들어 주세요.')
  const headings = children(header, 'c')
    .filter((c) => value(c))
    .map((c) => ({ id: position(attr(c, 'r')).name, label: value(c) }))
  if (headings.length > limits.maxColumns || new Set(headings.map((h) => h.label)).size !== headings.length)
    return fail()
  const titleText = cells.map(value).filter(Boolean).join(' ')
  if (registering && headings.some(h => compact(h.label) === '단체') &&
      headings.some(h => compact(h.label) === '프로그램') && /대표.*실무자/.test(compact(titleText)))
    return fileOnly('xlsx','한 단체의 대표·실무자와 여러 프로그램을 함께 작성하는 양식입니다. 단체별로 파일 한 부를 받으세요.')
  const restoring = !!formGuide(saved?.fields)
  if (!registering && !restoring) checkTitle(titleText)
  let body = rows.slice(rows.indexOf(header) + 1)
  const first = headings[0]
  // 학생 번호와 혼동하지 않도록 첫 열 '번호'는 연속 순번과 명시적 예시가 함께 있는 경우만 인정한다.
  const exampleCell = body[0] && children(body[0], 'c')[1]
  const numberedExample = compact(first.label) === '번호' && body.length > 1 && !!exampleCell &&
    /^\(예시\)/.test(compact(value(exampleCell))) &&
    body.slice(0,2).every((row,i) => {
      const cell = byRef.get(first.id + attr(row,'r'))
      return cell && value(cell) === String(i+1)
    })
  const serial = sequence(first.label) || numberedExample ? first.id : ''
  // 인쇄 영역이 명시된 단일 표에서만 그 범위로 제한한다. 이미 공개된 배정은 유지한다.
  const print = all(book,'definedName').filter(e => attr(e,'name') === '_xlnm.Print_Area' &&
    Number(attr(e,'localSheetId')) === sheets.indexOf(sheet))
  let printNote = ''
  if ((registering || restoring) && print.length) {
    const area = print.length === 1 &&
      /^(?:'(?:[^']|'')+'|[^!,;]+)!\$([A-Z]+)\$(\d+):\$([A-Z]+)\$(\d+)$/.exec(print[0].textContent ?? '')
    if (!area || area[0].slice(0,area[0].lastIndexOf('!')).replace(/^'|'$/g,'').replaceAll("''","'") !== attr(sheet,'name') ||
        headings.some(h => col(h.id) < col(area[1]) || col(h.id) > col(area[3])) ||
        Number(attr(header,'r')) < Number(area[2]) || Number(attr(header,'r')) >= Number(area[4]))
      return fileOnly('xlsx','인쇄 범위에 모든 항목이 들어가는지 확인해 주세요. 현재 양식은 파일로 받으세요.')
    const outside = body.filter(r => Number(attr(r,'r')) > Number(area[4]))
    if (outside.some(r => children(r,'c').some(c =>
      all(c,'f').length || (value(c) && !(position(attr(c,'r')).name === serial && /^\d+$/.test(value(c)))))))
      return fileOnly('xlsx','인쇄 범위 밖에도 내용이 있습니다. 인쇄 범위를 확인한 뒤 다시 올리거나 파일로 받으세요.')
    if (outside.length) {
      body = body.slice(0,body.length-outside.length)
      printNote = '인쇄 범위인 ' + area[4] + '행까지만 연결합니다. 더 필요하면 엑셀에서 인쇄 영역을 넓혀 다시 올리세요. '
    }
  }
  if ((registering || restoring) && !templateTag.test(titleText) &&
      !all(doc,'f').length && !all(doc,'control').length && !all(doc,'dataValidation').length &&
      !/비공개|개인정보.*동의여부|서약|자필|도장|사진첨부|직인/.test(compact(titleText))) {
    const block = guidedSheet({
      headings, rows:[header,...body].map(r=>Number(attr(r,'r'))), merges:merge,
      column:col, position, cells:byRef, value, title:compact(titleText),
      sampleTitle:rows.slice(0,rows.indexOf(header)).some(r =>
        children(r,'c').some(c => /신청서\(예시\)$/.test(compact(value(c))))),
    })
    if (block && 'existing' in block)
      return fileOnly('xlsx','명단 중간에 작성된 행이 있습니다. 기존 정보를 뺀 빈 양식을 올리거나 원본 공유 범위를 확인하세요.')
    if (block) {
      const guide = formGuide(block.fields)!
      if (!['training','book'].includes(guide.code)) checkTitle(titleText)
      const rows = block.targets.map(id => ({id,label:''}))
      return { format:'xlsx', fields:block.fields, rows, title:attr(sheet,'name'), note:guide.note,
        exampleRows:block.examples.length ? block.examples : undefined,
        starred:block.starred, skipped:[block.serial], write:writer(rows,block.fields) }
    }
  }
  if (restoring) return fail()
  if (registering && /비공개/.test(titleText))
    return fileOnly('xlsx','비공개 표시가 있는 자료입니다. 제출자에게 공유해도 되는 빈 양식인지 먼저 확인하세요.')
  if (registering) checkTitle(titleText)
  // 합계 행의 수식은 입력 열을 계산 전용으로 만들지 않는다.
  const stop = (text: string) => new RegExp(limits.stopHint).test(text) ||
    /^(?:합계|소계|총계|총합|총인원|평균)$/.test(compact(text))
  // 제목 두 줄이 모두 같은 열 안에서 세로로만 병합된 경우에만 아래 줄을 건너뛴다.
  const top = Number(attr(header, 'r'))
  const ranges = merge.filter(([a,b]) => b && a.y === top && (a.x !== b.x || a.y !== b.y))
  const vertical = ranges.length === headings.length && headings.every(h => ranges.some(([a,b]) =>
    a.name === h.id && a.x === b.x && b.y === top + 1)) &&
    body[0] && Number(attr(body[0],'r')) === top + 1 &&
    children(body[0],'c').every(c => !value(c) && !all(c,'f').length)
  if (vertical) body = body.slice(1)

  // 표 맨 앞의 명시적인 예시 묶음만 분리한다. 뒤에 실제 이름·응답이 하나라도 있으면
  // 일반 빈 양식으로 취급하지 않는다. 과거에 배정한 행은 기존 방식으로 다시 읽는다.
  const examples: Element[] = []
  if (serial) {
    for (const row of body) {
      const data = children(row,'c').filter(c => value(c))
      if (data.length < 2 || position(attr(data[0],'r')).name !== serial) break
      const marker = /^\d+$/.test(value(data[0])) ? data[1] : data[0]
      if (!/^(?:예시|작성예시|예제|ex)(?:$|[.)）:：])/i.test(compact(value(marker))) &&
          !(numberedExample && /^\(예시\)/.test(compact(value(marker))))) break
      examples.push(row)
    }
  }
  const rest = body.slice(examples.length)
  const sampleOnly = examples.length > 0 && rest.length > 0 &&
    rest.every(r => children(r,'c').every(c =>
      !all(c,'f').length && (!value(c) || (position(attr(c,'r')).name === serial && /^\d+$/.test(value(c)))))) &&
    !examples.some(r => saved?.rows.includes(Number(attr(r,'r'))))
  if (sampleOnly) {
    if (examples.some(row => all(row,'f').some(f => attr(f,'ref'))))
      return fail('예시 수식이 다른 칸까지 사용합니다. 원본 파일로 받으세요.')
    body = rest
  }
  // 예시를 제외한 행에 동의가 미리 적혀 있으면 다른 사람의 동의로 이어 쓰지 않는다.
  if (registering && headings.some(h => /개인정보.*동의|동의서|서약/.test(compact(h.label)) &&
      body.some(r => {
        const cell = byRef.get(h.id + attr(r,'r'))
        return cell && (value(cell) || all(cell,'f').length)
      })))
    return fileOnly('xlsx','동의 여부가 이미 적혀 있습니다. 신청자마다 원본에서 직접 확인한 파일로 받으세요.')
  const computed = new Set<string>()
  for (const row of body) {
    const data = children(row, 'c')
    if (data.some(c => stop(value(c)))) break
    for (const cell of data) if (all(cell, 'f').length) computed.add(position(attr(cell, 'r')).name)
  }
  if (registering) {
    if (cells.some(c => templateTag.test(value(c)))) return fileOnly('xlsx', templateNotice)
    if (cells.some(c => needsSignature(value(c))))
      return fail('서명이나 첨부가 필요한 양식입니다. 작성한 파일을 그대로 받으세요.')
    const next = body[0]
    const sequenceRow = (r: Element) => {
      const labels = children(r, 'c').map(value).filter(Boolean)
      return labels.length > 1 && sequence(labels[0])
    }
    // 제안자 인적 사항 아래에 별개의 본문이 있으면 인적 사항만 질문으로 만들지 않는다.
    if (next && !serial && sequenceRow(next)) {
      const labels = children(next, 'c').filter(c => value(c))
      const fields = labels.slice(1).filter(c => cleanHeading(value(c)) &&
        !computed.has(position(attr(c, 'r')).name)).map((c,i) => makeField('q' + i, value(c)))
      return fileOnly('xlsx', '상단 정보와 본문 표를 모두 작성해야 합니다.', fields)
    }
    // 다른 구역의 머리글과 실제 이름·연락처가 질문이나 입력 행으로 섞이지 않게 한다.
    const names = new Set(headings.map(h => compact(h.label)))
    if (body.some(row => {
      const data = children(row, 'c').map(value).filter(Boolean)
      return data.length >= 2 && (sequence(data[0]) ||
        (data.filter(t => names.has(compact(t))).length >= 2 && (data[0] === first.label || data.length >= 3)))
    })) return fileOnly('xlsx', '한 시트에 서로 다른 표가 이어집니다. 각 표를 원본에서 작성해 주세요.')
    if (headings.some(h => !cleanHeading(h.label)) || headings.every(h => /[:：]$/.test(h.label)) ||
        /^(?:학교명|기관명|제출기한|담당자|작성자|작성일)[:：]?$/.test(compact(first.label)) &&
          headings.length === 2 && next && children(next,'c').filter(c => value(c)).length > 2)
      return fileOnly('xlsx', '표 위 안내와 입력 항목을 명확히 구분하기 어렵습니다.')
    // 두 줄 머리글은 부모 열과 하위 열이 빈틈 없이 맞는 경우에만 별도 질문으로 읽는다.
    // 병합 셀이나 예시가 있는 원본에 쓰지는 않는다.
    if (ranges.length && !vertical) {
      const reason = '병합된 제목이 있어 원본의 작성 위치를 확정할 수 없습니다.'
      if (!next || Number(attr(next,'r')) !== top + 1 || !ranges.some(([a,b]) => b.x > a.x) ||
          !ranges.some(([a,b]) => b.y === top + 1)) return fileOnly('xlsx',reason)
      const below = children(next,'c').filter(c => value(c))
      const used = new Set<Element>()
      const fields: Field[] = []
      for (const h of headings) {
        const group = ranges.find(([a]) => a.name === h.id)
        if (!group) return fileOnly('xlsx', reason)
        const [a,b] = group
        if (a.x === b.x && b.y === top + 1) {
          if (h.id !== serial && !computed.has(h.id)) fields.push(makeField(h.id, h.label))
          continue
        }
        const sub = below.filter(c => {
          const x = position(attr(c,'r')).x
          return x >= a.x && x <= b.x
        })
        if (b.y !== top || sub.length !== b.x - a.x + 1 || sub.some(c => !cleanHeading(value(c)) || used.has(c)))
          return fileOnly('xlsx', reason)
        for (const cell of sub) {
          used.add(cell)
          const id = position(attr(cell, 'r')).name
          if (computed.has(id)) continue
          const parent = makeField(id, h.label)
          const field = makeField(id, h.label + ' · ' + value(cell))
          if (parent.kind === 'count') field.kind = 'count'
          fields.push(field)
        }
      }
      if (used.size !== below.length || fieldError(fields)) return fileOnly('xlsx',reason)
      return { ...fileOnly('xlsx', reason, fields), fileReason: undefined, groupedHeader: true,
        reviewNote: '두 줄 제목을 합쳤습니다. 기존 예시와 원본 서식은 가져오지 않습니다.' }
    }
  }
  const identity = headings.find((h) => new RegExp(limits.identityHint).test(h.label))
  const targets: QuestionSource['rows'] = []
  const blankRows: QuestionSource['rows'] = []
  // 이름이 있는 명부 뒤의 서식용 빈 행은 대상이 아니다. 일반 빈 양식에는 첫 행부터 배정한다.
  let lastNameRow = 0
  const counts = new Map<string, number>()
  if (identity)
    for (const r of body) {
      const c = byRef.get(identity.id + attr(r, 'r'))
      if (c && value(c) && !stop(value(c))) lastNameRow = Number(attr(r, 'r'))
    }
  const hasRoster = lastNameRow > 0
  // 역할 열에 적힌 명단도 원본 공유 전에 확인하되, 제출자 이름을 자동 입력할 열로 보지는 않는다.
  let priorEntries = Boolean(identity && hasRoster && (
    new RegExp(limits.nameHint).test(identity.label) ||
    (registering && new RegExp(limits.rosterRoleHint).test(identity.label))
  ))
  // 드롭다운의 참조 수식이나 명단은 읽지 않고 한 열에 공통으로 지정한 짧은 이항 선택지만 사용한다.
  const choices = new Map<string, { values: string[]; last: number }>()
  const validationCols = new Set<string>()
  for (const validation of all(doc, 'dataValidation')) {
    const refs = attr(validation, 'sqref').trim().split(/\s+/)
    for (const ref of refs) {
      const range = /^([A-Z]{1,3})([1-9]\d*)(?::([A-Z]{1,3})([1-9]\d*))?$/.exec(ref)
      if (!range) continue
      const [, start, first, end = start, last = first] = range
      for (const { id } of headings) {
        if (col(id) < col(start) || col(id) > col(end)) continue
        // 다른 규칙이 겹치거나 일부에만 적용되면 제목으로 선택지를 추측하지 않는다.
        const overlap = validationCols.has(id)
        validationCols.add(id)
        choices.delete(id)
        if (overlap || refs.length !== 1 || start !== end || attr(validation, 'type') !== 'list') continue
        const formula = children(validation, 'formula1')[0]?.textContent?.trim() ?? ''
        const values = limits.binaryOptions.find((pair) => formula === '"' + pair.join(',') + '"') ??
          (/^"[Oo],[Xx]"$/.test(formula) ? formula.slice(1,-1).split(',') : undefined)
        if (values && Number(first) === Number(attr(header, 'r')) + 1 && Number(last) >= Number(first))
          choices.set(id, { values, last: Number(last) })
      }
    }
  }
  for (const r of body) {
    const n = Number(attr(r, 'r'))
    const data = children(r, 'c')
    if (data.some((c) => stop(value(c)))) break
    if (data.some(c => {
      const id = position(attr(c,'r')).name
      const text = value(c)
      return id !== identity?.id && text && !(registering && id === serial && /^\d+$/.test(text))
    })) priorEntries = true
    const labelCell = identity ? byRef.get(identity.id + n) : undefined
    const title = labelCell ? value(labelCell) : ''
    // 작성된 행과 후보 상한 뒤의 행도 같은 명단이므로 쓰기 가능 여부를 보기 전에 센다.
    const normalized = title.normalize('NFC')
    if (normalized) counts.set(normalized, (counts.get(normalized) ?? 0) + 1)
    if (data.some((c) => all(c, 'f').some((f) => attr(f, 'ref')))) return fail()
    if (!data.length || (!title && data.some((c) => all(c, 'f').length) && !data.some((c) => value(c))))
      continue
    // 기존 명단의 안내·수식 행이 공통 입력 열을 가리거나 배정된 행을 밀어내지 않게 한다.
    const unnamed = hasRoster && !title
    if (unnamed && (n > lastNameRow || data.some((c) => value(c) || all(c, 'f').length))) continue
    const candidates = unnamed ? blankRows : targets
    if (candidates.length < limits.maxRows && headings.some((h) => writable(h.id, n)))
      candidates.push({ id: n, label: title })
  }
  // 기존 공개 계획의 쓰기 가능 열을 보존할 수 있는 빈 행만 추가한다.
  const originalColumns = headings.filter((h) => targets.every((r) => writable(h.id, r.id)))
  for (const row of blankRows) {
    if (targets.length >= limits.maxRows) break
    if (originalColumns.every((h) => writable(h.id, row.id))) targets.push(row)
  }
  targets.sort((a, b) => a.id - b.id)
  for (const row of targets) if ((counts.get(row.label.normalize('NFC')) ?? 0) > 1) row.duplicate = true
  // 원본에 쓸 때는 모든 배정 후보를 덮는 선택지만 사용한다.
  function columnField(h: { id: string; label: string }): Field {
    const field = makeField(h.id, h.label)
    if (!validationCols.has(h.id)) return field
    const list = choices.get(h.id)
    if (list && targets.every(r => r.id <= list.last))
      return { ...field, kind: 'choice', choices: [...list.values] }
    return field.kind === 'choice' ? { ...field, kind: 'text', choices: undefined } : field
  }
  const questions = registering ? headings.filter(h => h.id !== serial && !computed.has(h.id)) : headings
  const role = headings.find(h => compact(h.label) === '구분')
  const exampleValue = (row: Element, id: string) => {
    const cell = byRef.get(id + attr(row,'r'))
    return cell ? compact(value(cell)) : ''
  }
  // 교사 예시에서는 비어 있고 학생 예시에서만 채운 학적 정보는 교사에게 강제하지 않는다.
  const teacher = sampleOnly && role && examples.find(r => exampleValue(r,role.id) === '교사')
  const student = sampleOnly && role && examples.find(r => exampleValue(r,role.id) === '학생')
  const studentOnly: string[] = []
  const directField = (h: typeof first) => {
    const f = columnField(h)
    if (teacher && student && /^(학년|학급|반|번호|학번)$/.test(compact(h.label)) &&
        !exampleValue(teacher,h.id) && exampleValue(student,h.id)) {
      studentOnly.push(h.id)
      return { ...f, label: f.label + ' (학생만)', required: false }
    }
    if (compact(h.label) === '급' && headings.some(c => compact(c.label) === '학교명'))
      return { ...f, label: '학교급' }
    return f
  }
  const reusable = priorEntries && questions.length && questions.length <= guided.maxQuestions &&
    questions.every(h => h.label.length <= limits.labelLength) ? questions.map(columnField) : undefined
  // 학생과 지도교사를 한 줄에 함께 받는 명단은 한 교사가 여러 행을 제출할 수 있다.
  const participantList = registering && !!serial &&
    headings.some(h => /(?:담당|지도)교사/.test(compact(h.label))) &&
    headings.some(h => /학생|학년|보호자|참가자/.test(compact(h.label)))
  if (participantList) return fileOnly('xlsx',
    '학생과 담당 교사의 항목이 함께 있습니다. 한 교사가 여러 명을 신청하면 명단을 파일로 받으세요.',
    questions.map(columnField))
  if (!targets.length && !reusable)
    return fail('작성할 빈 행을 찾지 못했습니다. 양식에 빈 행을 남기거나 파일로 받으세요.')
  // 학급이나 부서 이름은 책임 교사 이름과 다를 수 있어 자동 입력은 담당자가 선택한다.
  const fields = questions
    .filter((h) => targets.length > 0 && targets.every((r) => writable(h.id, r.id)))
    .map(directField)
  if (fields.length > guided.maxQuestions) return fail('질문으로 바꿀 열이 많습니다. 작성한 파일로 받으세요.')
  if (!reusable && !fields.some((f) => f.kind !== 'unit'))
    return fail('기존 값이나 수식과 겹치지 않는 공통 빈 열이 없습니다.')
  function writer(targets: QuestionSource['rows'], verified?: Field[]): Writer {
    return (output, fields, answers) => {
      const current = read(output, key),
        targetRows = new Map(all(current, 'row').map((r) => [Number(attr(r, 'r')), r]))
      const fit = fitAnswerText(output,current)
      for (const { row, values } of answers) {
        const line = targetRows.get(row)
        if (!line || (saved && !saved.rows.includes(row)) || !targets.some((r) => r.id === row)) return fail()
        fields.forEach((field, i) => {
          const v = values[i]
          if (!v) return
          const id = verified ? field.id.split('_')[1] : field.id
          // 복합 표는 원본에서 재검증한 빈 격자와 동일한 위치에만 쓴다.
          if (verified ? !verified.some(f => f.id === field.id) : !writable(id, row)) return fail()
          const ref = id + row
          let cell = children(line, 'c').find((c) => attr(c, 'r') === ref)
          if (!cell) {
            cell = current.createElementNS(ns, 'c')
            cell.setAttribute('r', ref)
            const next = Array.from(line.children).find(
              (c) => c.localName !== 'c' || position(attr(c, 'r')).x > col(id),
            )
            line.insertBefore(cell, next ?? null)
          }
          cell.replaceChildren()
          if (field.kind === 'count' || field.kind === 'number') {
            cell.setAttribute('t', 'n')
            cell.appendChild(current.createElementNS(ns, 'v')).textContent = v.trim()
          } else {
            // 수식 기호로 시작하는 답변도 일반 문자열로 기록한다.
            fit.apply(cell,id,v)
            cell.setAttribute('t', 'inlineStr')
            const t = cell
              .appendChild(current.createElementNS(ns, 'is'))
              .appendChild(current.createElementNS(ns, 't'))
            t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
            t.textContent = v.replace(/_x([0-9a-f]{4})_/gi, '_x005F_x$1_')
          }
        })
      }
      fit.save()
      // 오래된 계산 결과를 보여주지 않도록 원래 수식은 남기고 다시 계산하게 한다.
      for (const f of all(current, 'f'))
        if (f.parentElement) for (const v of children(f.parentElement, 'v')) v.remove()
      save(output, key, current)
      if (all(current, 'f').length) {
        const workbook = read(output, 'xl/workbook.xml'),
          calc = all(workbook, 'calcPr')[0]
        if (calc) {
          calc.setAttribute('fullCalcOnLoad', '1')
          save(output, 'xl/workbook.xml', workbook)
        }
      }
    }
  }
  return {
    format: 'xlsx',
    fields,
    headings: reusable,
    skipped: headings.filter(h => h !== identity && !fields.some(f => f.id === h.id)).map(h => h.label),
    rows: targets,
    title: attr(sheet, 'name'),
    note: printNote + '제출 단위마다 한 행을 채웁니다. 기존 값과 수식은 그대로 둡니다.',
    studentOnly,
    exampleRows: sampleOnly ? examples.map(r => Number(attr(r,'r'))) : undefined,
    reviewNote: registering && serial
      ? '순번은 질문에서 뺐습니다. 한 사람이 여러 명을 신청할 때는 파일로 받으세요.' : undefined,
    write: writer(targets),
  }
}

function hangulGuidance(doc: XMLDocument, paras: Element[], singleSection: boolean): Parsed | undefined {
  // 글자 모양이 달라져도 한 문단 안에서 나뉜 '서 명'과 (인)을 함께 확인한다.
  const texts = paras.map(p => children(p, 'run')
    .flatMap(run => children(run, 't').map(t => t.textContent ?? '')).join(''))
  if (texts.some(text => templateTag.test(text))) return fileOnly('hwpx', templateNotice)
  if (texts.some(needsSignature))
    return fail('서명이나 날인이 필요한 양식입니다. 작성한 파일을 그대로 받으세요.')
  const hasChecks = texts.some(t => /[□☐☑✓√]|(?:동의함|동의하지|동의여부)/.test(t))
  const approval = texts.some(t => /^(?:결재|결재란|전결|교감)$/.test(compact(t))) &&
    texts.some(t => /^(?:교장|교감|부장|담임)$/.test(compact(t)) && compact(t) !== '교감')
  if (approval) return fileOnly('hwpx', '결재란이 있습니다. 결재 칸을 교사 답변으로 바꾸지 않습니다.')
  const separateIdentity = texts.filter(t =>
    /^(?:성명|작성자|소속|주소|연락처|전화번호)(?:\([^)]*\))?[:：]$/.test(compact(t))).length >= 2
  if (all(doc, 'tbl').length > 1 && texts.some(t => /건들지마|수정금지|작성금지|작성예시|계획서예시/.test(compact(t))))
    return fileOnly('hwpx', '작성 예시나 수정 금지 항목이 함께 있습니다. 작성할 표를 원본에서 확인하세요.')
  if (hasChecks || separateIdentity) {
    // 체크·동의란이 있는 문서도 분리된 항목명/빈칸 쌍만 별도 질문으로 가져올 수 있다.
    const blocks: Field[][] = []
    // 공백 글자의 서식이 섞인 빈칸도 별도 질문의 제목은 확인할 수 있다.
    // 오른쪽 내용은 복사하거나 AI에 보내지 않고 원본 쓰기에도 사용하지 않는다.
    function hasWritingSpace(cell: Element) {
      const ps = all(cell, 'p')
      if (/^\((?:구체적으로)?(?:서술식|개조식)?(?:작성|기재)\)$/.test(compact(cell.textContent ?? ''))) return true
      return ps.length && ps.every(p => !p.textContent?.trim() && children(p,'run').length &&
        children(p,'run').every(run => Array.from(run.children).every(t => t.localName === 't' && !t.children.length)))
    }
    for (const table of all(doc, 'tbl')) {
      let block: Field[] = []
      const finish = () => {
        if (block.length >= 3 && !fieldError(block)) blocks.push(block)
        block = []
      }
      for (const row of children(table, 'tr')) {
        const cells = children(row, 'tc')
        const label = cells.length === 2 ? all(cells[0],'t').map(t => t.textContent).join('').trim().replace(/^[○●]\s*/, '') : ''
        if (cells.length !== 2 || all(row,'tbl').length || !cleanHeading(label) ||
            /동의|서명|결재|담당자|개인정보|인적사항|성명|연락처|전화번호/.test(compact(label)) ||
            !hasWritingSpace(cells[1])) {
          finish()
          continue
        }
        const title = /^(?:[가-힣]\s+)+[가-힣]$/.test(label) ? compact(label) : label
        block.push(makeField('q' + block.length, title))
      }
      finish()
    }
    return fileOnly('hwpx', separateIdentity
      ? '표 밖에 작성할 인적 사항이 있습니다. 전체 의견서가 필요하면 파일로 받으세요.'
      : '체크 표시나 동의 항목이 있습니다. 원본 전체가 필요하면 파일로 받으세요.',
      singleSection && blocks.length === 1 ? blocks[0] : [])
  }
}

function documentForm(parts: Package, registering: boolean, saved?: Plan): Parsed {
  if (
    !parts.has('mimetype') ||
    !/^application\/(hwp\+zip|hwpx)$/.test(new TextDecoder().decode(parts.get('mimetype')))
  )
    return fail()
  const sections = Array.from(parts.keys())
    .filter((n) => /^Contents\/section\d+\.xml$/.test(n))
    .sort()
  const fields: Field[] = []
  const tableLines: NonNullable<QuestionSource['tableLines']> = []
  let tableNumber = 0
  let mapped: ReturnType<typeof mappedTable>
  let guidedForm: ReturnType<typeof guidedHangul>
  const simple = (p: Element) => {
    const run = children(p, 'run')
    if (
      !run.length ||
      // 한글이 같은 글자 스타일의 빈 칸을 여러 조각으로 나눈 경우에만 첫 조각에 쓴다.
      run.slice(1).some(part =>
        part.namespaceURI !== p.namespaceURI ||
        attr(part, 'charPrIDRef') !== attr(run[0], 'charPrIDRef') ||
        part.textContent?.trim() || part.children.length > 1 ||
        Array.from(part.children).some(t => t.localName !== 't' || t.namespaceURI !== p.namespaceURI || t.children.length)
      ) ||
      Array.from(p.children).some((c) => !['run', 'linesegarray'].includes(c.localName)) ||
      run[0].children.length > 1 ||
      p.namespaceURI !== 'http://www.hancom.co.kr/hwpml/2011/paragraph' ||
      run[0].namespaceURI !== p.namespaceURI
    )
      return
    const t = children(run[0], 't')[0]
    // 한글은 표의 빈칸을 글자 노드가 없는 빈 run으로도 저장한다.
    if (!run[0].children.length && !run[0].textContent?.trim()) return run[0]
    if (t && t.namespaceURI === p.namespaceURI && !t.children.length && !t.textContent?.trim()) return t
  }
  for (const [section, key] of sections.entries()) {
    const doc = read(parts, key)
    const tables = all(doc, 'tbl')
    const bodyText = all(doc, 't').map(t => t.textContent).join(' ')
    // 도서관 자료에서 '서명, 저자'는 책 제목이다. 안내가 섞인 문서를 서명란으로 안내하지 않는다.
    if (registering && /서명\s*[,·]\s*저자/.test(bodyText) && all(doc,'tbl').length > 1)
      return fileOnly('hwpx', '도서 정보와 여러 표가 함께 있어 작성 위치를 원본에서 확인해야 합니다.')
    const paras = all(doc, 'p')
    if (registering && paras.some(p => /^(?:제출자)?연락처[:：]0\d+-/.test(compact(p.textContent ?? ''))))
      return fileOnly('hwpx', '연락처 일부가 이미 입력되어 있습니다. 원본에서 나머지를 작성해 주세요.')
    if (sections.length === 1 && (registering || formGuide(saved?.fields)) && !templateTag.test(bodyText)) {
      guidedForm = guidedHangul(paras,tables,simple)
      if (guidedForm) {
        fields.push(...guidedForm.fields)
        break
      }
      if (formGuide(saved?.fields)) return fail()
    }
    checkTitle(bodyText)
    const indexes = new Map(paras.map((p, i) => [p, i]))
    if (registering) {
      const text = compact(bodyText)
      if (tables.some(t => all(t,'tbl').length))
        return fileOnly('hwpx','표 안에 다른 표가 있습니다. 선택 표시와 본문을 원본에서 작성해 주세요.')
      if (/출품번호/.test(text) && /제작동기|제작결과|작품설명/.test(text))
        return fileOnly('hwpx','출품번호와 작품 설명이 함께 있습니다. 작품 본문과 그림까지 파일로 받으세요.')
      if (/PDF(?:파일)?로(?:변환하여)?제출|PDF스캔파일로제출/i.test(text))
        return fileOnly('hwpx','PDF 제출 안내가 있는 문서입니다. 원본 안내에 따라 작성한 파일로 받으세요.')
    }
    // 새 위치 표식으로 저장한 계획만 병합 칸과 관계 선택을 다시 계산한다.
    // 기존 p 문단 계획은 종전의 위치 검사로만 복원한다.
    if (sections.length === 1 && (registering || saved?.fields.some(f => /^[dr]0_/.test(f.id))) &&
        !paras.some(p => {
          const text = children(p,'run').flatMap(r => children(r,'t').map(t => t.textContent)).join('')
          return templateTag.test(text) || needsSignature(text) || /^(?:교감|교장)$/.test(compact(text)) ||
            /작성예시|계획서예시|건들지마/.test(compact(text))
        })) {
      mapped = mappedTable(paras, tables, simple)
      if (mapped) {
        fields.push(...mapped.fields)
        break
      }
    }
    if (registering) {
      const guidance = hangulGuidance(doc, paras, sections.length === 1)
      if (guidance) return guidance
      if (all(doc,'tr').some(row => {
        const cells = children(row,'tc').map(c => compact(c.textContent ?? ''))
        return cells.some(s => /^(관계|제출자구분)$/.test(s)) &&
          cells.some(s => /^(학생|학부모|보호자|교사|교직원|교원)$/.test(s))
      })) return fileOnly('hwpx', '관계 표시 위치를 확인하기 어렵습니다. 원본에서 직접 선택해 주세요.')
    }
    // 반복 표는 첫 행의 실제 열 이름을 사용한다. 병합과 중첩, 쓰인 칸은 선택하지 않는다.
    for (const table of all(doc, 'tbl')) {
      tableNumber++
      const rows = children(table, 'tr')
      // 같은 열 구성이 반복될 때 바로 앞 표에 명시된 과정명 등만 위치 안내로 표시한다.
      const previous = table.parentElement?.parentElement?.previousElementSibling
      const prevTable = previous?.localName === 'p' ? all(previous, 'tbl')[0] : undefined
      const first = prevTable ? children(prevTable, 'tr')[0] : undefined
      const context = first
        ? children(first, 'tc').map((c) =>
            all(c, 't')
              .map((t) => t.textContent)
              .join('')
              .trim(),
          )
        : []
      const title =
        context.length === 2 &&
        new RegExp(limits.tableTitleHint).test(context[0].replace(/\s/g, '')) &&
        context[1].length <= limits.labelLength
          ? context[1]
          : undefined
      if (rows.length < 2) continue
      const columns = children(rows[0], 'tc')
      if (columns.length < 2 || columns.length > guided.maxQuestions) continue
      function regular(cell: Element, index: number) {
        const span = children(cell, 'cellSpan')[0],
          pos = children(cell, 'cellAddr')[0]
        return (
          (!span || (attr(span, 'colSpan') === '1' && attr(span, 'rowSpan') === '1')) &&
          (!pos || attr(pos, 'colAddr') === String(index)) &&
          !all(cell, 'tbl').length
        )
      }
      if (!columns.every(regular)) continue
      const labels = columns.map((c) =>
        all(c, 't')
          .map((t) => t.textContent)
          .join('')
          .trim(),
      )
      if (labels.some((n) => !n || n.length > limits.labelLength) || new Set(labels).size !== labels.length)
        continue
      for (const [i, row] of rows.entries()) {
        if (i === 0) continue
        const cells = children(row, 'tc')
        if (cells.length !== columns.length || !cells.every(regular)) continue
        const line = cells.flatMap((cell, j) => {
          const ps = all(cell, 'p'),
            index = indexes.get(ps[0])
          if (ps.length !== 1 || index === undefined || !simple(ps[0])) return []
          return [makeField('p' + section + '_' + index, labels[j])]
        })
        if (
          line.length >= 2 &&
          new Set(line.map((f) => f.label)).size === line.length &&
          line.every((f) => f.label)
        )
          tableLines.push({ title, table: tableNumber, row: i + 1, fields: line })
      }
    }
    for (const [index, p] of paras.entries()) {
      if (!simple(p)) continue
      let parent = p.parentElement
      while (parent && parent.localName !== 'tc') parent = parent.parentElement
      let context = ''
      if (parent) {
        const tr = parent.parentElement
        if (!tr || tr.localName !== 'tr' || all(parent, 'p').length !== 1) continue
        const cells = children(tr, 'tc'),
          idx = cells.indexOf(parent)
        const left = cells[idx - 1]
        const previous = tr.previousElementSibling
        const above = previous?.localName === 'tr' ? children(previous, 'tc')[idx] : undefined
        const simpleCell = (el: Element) => {
          const span = children(el, 'cellSpan')[0]
          return !span || (attr(span, 'colSpan') === '1' && attr(span, 'rowSpan') === '1')
        }
        if (!simpleCell(parent)) continue
        const from = (cell?: Element) =>
          cell && simpleCell(cell) && !all(cell, 'tbl').length
            ? all(cell, 't')
                .map((t) => t.textContent)
                .join('')
                .trim()
            : ''
        context = from(left) || from(above)
      } else {
        const previous = p.previousElementSibling
        if (previous?.localName === 'p' && !all(previous, 'tbl').length)
          context = all(previous, 't')
            .map((t) => t.textContent)
            .join('')
            .trim()
      }
      if (registering && !parent && tables.length && /(?:의견서|신청서|계획서|보고서|명단|설명서|참관록)(?:양식)?$/.test(compact(context))) continue
      if (registering && !parent && /^(?:※|[▪▶●])|제출(?:해|하|할|처|$)/.test(context.trim())) continue
      if (!context || context.length > limits.labelLength) continue
      const f = makeField('p' + section + '_' + index, context)
      if (!f.label) continue
      fields.push(f)
    }
  }
  // 열 제목이 확정된 한 행에서는 왼쪽의 기존 작성자 이름 대신 같은 열의 제목을 쓴다.
  if (registering && tableLines.length === 1 && tableNumber === 1 &&
      fields.every(field => tableLines[0].fields.some(c => c.id === field.id))) {
    fields.splice(0, fields.length, ...tableLines[0].fields)
  }
  const repeated =
    tableLines.length > 1 ||
    fields.length > guided.maxQuestions ||
    new Set(fields.map((f) => f.label)).size !== fields.length
  const groups = mapped?.tableLines ?? (tableLines.length && (repeated || !fields.length || tableNumber > 1) ? tableLines : undefined)
  if (!groups && (!fields.length || repeated))
    return fail(tableNumber > 1 && repeated
      ? '여러 표에 같은 제목이 반복됩니다. 사용할 서식만 분리하거나 원본 파일로 받으세요.'
      : '제목 옆의 단순한 빈 문단을 구분하기 어렵습니다. 원본 파일로 받으세요.')
  const write: Writer = (output, chosen, answers) => {
    if (answers.length !== 1) return fail()
    const docs = new Map<string, XMLDocument>()
    chosen.forEach((field, i) => {
      const [section, num] = field.id.slice(1).split('_').map(Number)
      const key = sections[guidedForm ? 0 : section],
        doc = docs.get(key) ?? read(output, key)
      docs.set(key, doc)
      const value = answers[0].values[i]
      if (!value) return
      const paras = all(doc, 'p')
      const slot = (guidedForm ?? mapped)?.resolve(field, value, paras)
      if ((guidedForm || mapped) && !slot) return fail()
      const p = slot?.p ?? paras[num]
      const target = slot ? slot.target : simple(p)
      if (!target) return fail()
      const lines = (slot?.value ?? value).split('\n')
      const t =
        target.localName === 'run'
          ? target.appendChild(
              doc.createElementNS(target.namespaceURI, (target.prefix ? target.prefix + ':' : '') + 't'),
            )
          : target
      t.textContent = lines[0]
      for (const line of lines.slice(1)) {
        t.appendChild(doc.createElementNS(t.namespaceURI, (t.prefix ? t.prefix + ':' : '') + 'lineBreak'))
        t.appendChild(doc.createTextNode(line))
      }
      children(p, 'linesegarray').forEach((node) => node.remove())
    })
    for (const [key, doc] of docs) save(output, key, doc)
  }
  return {
    format: 'hwpx',
    tableLines: groups,
    fields: groups ? groups[0].fields : fields,
    rows: [],
    title: '한글 문서',
    note: formGuide(fields)?.note ?? mapped?.note ?? '제목과 맞닿은 빈 문단만 채웁니다. 각 제출본을 별도 HWPX로 만듭니다.',
    write,
  }
}

export async function inspectForm(blob: Blob, format: 'hwpx' | 'xlsx', purpose: 'register' | 'saved' = 'register', saved?: Plan) {
  const policy =
    format === 'xlsx'
      ? {
          fileBytes: excel.maxFileBytes,
          zipEntries: excel.inspection.max_archive_entries,
          entryBytes: excel.inspection.max_entry_bytes,
          expandedBytes: excel.inspection.max_expanded_bytes,
        }
      : {
          fileBytes: hangul.maxFileBytes,
          zipEntries: hangul.maxEntries,
          entryBytes: hangul.maxEntryBytes,
          expandedBytes: hangul.maxExpandedBytes,
        }
  if (blob.size > policy.fileBytes) return fail()
  const bytes = await blob.arrayBuffer()
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  const parts = readBoundedPackage(
    new Uint8Array(bytes),
    { ...policy, expandedBytes: Math.min(policy.expandedBytes, FILE_TECHNICAL_LIMITS.memoryBytes) },
    () => fail(),
  )
  if (
    Array.from(parts.keys()).some((n) =>
      /^(?:__proto__|constructor|prototype)$|signatures|\/vbaProject|\/macrosheets|\/activeX/i.test(n),
    )
  )
    return fail()
  const registering = purpose === 'register'
  const { write, ...result } = format === 'xlsx' ? spreadsheet(parts, registering, saved) : documentForm(parts, registering, saved)
  const source: QuestionSource = { ...result, hash }
  function render(plan: Plan, answers: ResultRow[]) {
    if (
      plan.hash !== hash ||
      plan.format !== format ||
      !answers.length ||
      !plan.fields.length ||
      new Set(plan.fields.map(f => f.id)).size !== plan.fields.length ||
      !(source.tableLines ?? [{ fields: source.fields }]).some((line) =>
        plan.fields.every((f) => line.fields.some((c) => c.id === f.id)),
      ) ||
      (format === 'xlsx' && new Set(answers.map((a) => a.row)).size !== answers.length) ||
      answers.some((a) => a.values.length !== plan.fields.length)
    )
      return fail()
    const output = new Map(parts)
    write(output, plan.fields, answers)
    return pack(output)
  }
  return { source, render }
}
