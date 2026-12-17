import { strToU8, zipSync, type Zippable } from 'fflate'
import { readBoundedPackage } from '../files/bounded-package'
import { FILE_TECHNICAL_LIMITS } from '../files/contracts'
import excel from '../../../main/api/collections/_assets/xlsx-structure.json'
import hangul from '../../../main/api/collections/_assets/hwpx-basic.json'
import guided from '../../../main/api/workhub-documents/_assets/guided-limits.json'
import { limits, makeField, type Field, type Plan, type QuestionSource } from './quick-form'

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
function checkTitle(text: string) {
  if (new RegExp(limits.signatureHint).test(text))
    fail('서명이나 첨부가 필요한 양식입니다. 작성한 파일을 그대로 받으세요.')
}
const col = (s: string) => Array.from(s).reduce((n, v) => 26 * n + v.charCodeAt(0) - 64, 0)
function position(ref: string) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(ref)
  if (!match) return fail()
  return { name: match[1], x: col(match[1]), y: Number(match[2]) }
}

function spreadsheet(parts: Package): Parsed {
  const book = read(parts, 'xl/workbook.xml'),
    sheets = all(book, 'sheet')
  if (sheets.length !== 1 || !['', 'visible'].includes(attr(sheets[0], 'state')))
    return fail('여러 시트나 숨긴 시트가 있는 양식입니다. 파일로 받거나 한 시트만 올려 주세요.')
  const sheet = sheets[0],
    rel = Array.from(sheet.attributes).find((a) => a.localName === 'id')?.value
  const target = all(read(parts, 'xl/_rels/workbook.xml.rels'), 'Relationship').find(
    (e) => attr(e, 'Id') === rel && attr(e, 'Type').endsWith('/worksheet'),
  )
  if (!target) return fail()
  const path = attr(target, 'Target').replace(/^\/?xl\//, '')
  if (!/^worksheets\/[\w-]+\.xml$/.test(path)) return fail()
  const key = 'xl/' + path,
    doc = read(parts, key),
    ns = doc.documentElement.namespaceURI
  if (
    doc.documentElement.localName !== 'worksheet' ||
    !ns ||
    all(doc, 'sheetProtection').length ||
    all(doc, 'col').some((e) => ['1', 'true'].includes(attr(e, 'hidden')))
  )
    return fail()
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
  checkTitle(cells.map(value).filter(Boolean).join(' '))
  const identity = headings.find((h) => new RegExp(limits.identityHint).test(h.label))
  const targets: QuestionSource['rows'] = []
  for (const r of rows.slice(rows.indexOf(header) + 1)) {
    const n = Number(attr(r, 'r'))
    const data = children(r, 'c')
    if (data.some((c) => new RegExp(limits.stopHint).test(value(c)))) break
    const labelCell = identity ? byRef.get(identity.id + n) : undefined
    const title = labelCell ? value(labelCell) : ''
    if (data.some((c) => all(c, 'f').some((f) => attr(f, 'ref')))) return fail()
    if (!data.length || (!title && data.some((c) => all(c, 'f').length) && !data.some((c) => value(c))))
      continue
    if (headings.some((h) => writable(h.id, n))) targets.push({ id: n, label: title })
    if (targets.length > limits.maxRows) return fail()
  }
  if (!targets.length) return fail('작성할 빈 행을 찾지 못했습니다. 양식에 빈 행을 남기거나 파일로 받으세요.')
  // 학급이나 부서 이름은 책임 교사 이름과 다를 수 있어 자동 입력은 담당자가 선택한다.
  const fields = headings
    .filter((h) => targets.every((r) => writable(h.id, r.id)))
    .map((h) => makeField(h.id, h.label))
  if (fields.length > guided.maxQuestions) return fail('질문으로 바꿀 열이 많습니다. 작성한 파일로 받으세요.')
  if (!fields.some((f) => f.kind !== 'unit'))
    return fail('기존 값이나 수식과 겹치지 않는 공통 빈 열이 없습니다.')
  const write: Writer = (output, fields, answers) => {
    const current = read(output, key),
      targetRows = new Map(all(current, 'row').map((r) => [Number(attr(r, 'r')), r]))
    for (const { row, values } of answers) {
      const line = targetRows.get(row)
      if (!line || !targets.some((r) => r.id === row)) return fail()
      fields.forEach((field, i) => {
        const v = values[i]
        if (!v) return
        if (!writable(field.id, row)) return fail()
        const ref = field.id + row
        let cell = children(line, 'c').find((c) => attr(c, 'r') === ref)
        if (!cell) {
          cell = current.createElementNS(ns, 'c')
          cell.setAttribute('r', ref)
          const next = Array.from(line.children).find(
            (c) => c.localName !== 'c' || position(attr(c, 'r')).x > col(field.id),
          )
          line.insertBefore(cell, next ?? null)
        }
        cell.replaceChildren()
        if (field.kind === 'count' || field.kind === 'number') {
          cell.setAttribute('t', 'n')
          cell.appendChild(current.createElementNS(ns, 'v')).textContent = v.trim()
        } else {
          // 수식 기호로 시작하는 답변도 일반 문자열로 기록한다.
          cell.setAttribute('t', 'inlineStr')
          const t = cell
            .appendChild(current.createElementNS(ns, 'is'))
            .appendChild(current.createElementNS(ns, 't'))
          t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
          t.textContent = v.replace(/_x([0-9a-f]{4})_/gi, '_x005F_x$1_')
        }
      })
    }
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
  return {
    format: 'xlsx',
    fields,
    rows: targets,
    title: attr(sheet, 'name'),
    note: '제출 단위마다 한 행을 채웁니다. 기존 값과 수식은 그대로 둡니다.',
    write,
  }
}

function documentForm(parts: Package): Parsed {
  if (
    !parts.has('mimetype') ||
    !/^application\/(hwp\+zip|hwpx)$/.test(new TextDecoder().decode(parts.get('mimetype')))
  )
    return fail()
  const sections = Array.from(parts.keys())
    .filter((n) => /^Contents\/section\d+\.xml$/.test(n))
    .sort()
  const fields: Field[] = []
  const simple = (p: Element) => {
    const run = children(p, 'run')
    if (
      run.length !== 1 ||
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
    checkTitle(
      all(doc, 't')
        .map((t) => t.textContent)
        .join(' '),
    )
    const paras = all(doc, 'p')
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
      if (!context || context.length > limits.labelLength) continue
      const f = makeField('p' + section + '_' + index, context)
      if (!f.label) continue
      fields.push(f)
    }
  }
  if (!fields.length || fields.length > guided.maxQuestions)
    return fail('제목 옆의 단순한 빈 문단을 구분하기 어렵습니다. 원본 파일로 받으세요.')
  const write: Writer = (output, chosen, answers) => {
    if (answers.length !== 1) return fail()
    const docs = new Map<string, XMLDocument>()
    chosen.forEach((field, i) => {
      const [section, num] = field.id.slice(1).split('_').map(Number)
      const key = sections[section],
        doc = docs.get(key) ?? read(output, key)
      docs.set(key, doc)
      const p = all(doc, 'p')[num],
        target = simple(p)
      if (!target) return fail()
      const lines = answers[0].values[i].split('\n')
      if (!answers[0].values[i]) return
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
    fields,
    rows: [],
    title: '한글 문서',
    note: '제목과 맞닿은 빈 문단만 채웁니다. 각 제출본을 별도 HWPX로 만듭니다.',
    write,
  }
}

export async function inspectForm(blob: Blob, format: 'hwpx' | 'xlsx') {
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
  const { write, ...result } = format === 'xlsx' ? spreadsheet(parts) : documentForm(parts)
  const source: QuestionSource = { ...result, hash }
  function render(plan: Plan, answers: ResultRow[]) {
    if (
      plan.hash !== hash ||
      plan.format !== format ||
      !answers.length ||
      plan.fields.some((f) => !source.fields.some((c) => c.id === f.id)) ||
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
