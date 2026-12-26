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
  const blankRows: QuestionSource['rows'] = []
  const body = rows.slice(rows.indexOf(header) + 1)
  // 이름이 있는 명부 뒤의 서식용 빈 행은 대상이 아니다. 일반 빈 양식에는 첫 행부터 배정한다.
  let lastNameRow = 0
  const counts = new Map<string, number>()
  if (identity)
    for (const r of body) {
      const c = byRef.get(identity.id + attr(r, 'r'))
      if (c && value(c) && !new RegExp(limits.stopHint).test(value(c))) lastNameRow = Number(attr(r, 'r'))
    }
  const hasRoster = lastNameRow > 0
  let priorEntries = Boolean(identity && hasRoster && new RegExp(limits.nameHint).test(identity.label))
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
        const values = limits.binaryOptions.find((pair) => formula === '"' + pair.join(',') + '"')
        if (values && Number(first) === Number(attr(header, 'r')) + 1 && Number(last) >= Number(first))
          choices.set(id, { values, last: Number(last) })
      }
    }
  }
  for (const r of body) {
    const n = Number(attr(r, 'r'))
    const data = children(r, 'c')
    if (data.some((c) => new RegExp(limits.stopHint).test(value(c)))) break
    if (data.some((c) => position(attr(c, 'r')).name !== identity?.id && value(c))) priorEntries = true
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
  const reusable =
    priorEntries &&
    headings.length <= guided.maxQuestions &&
    headings.every((h) => h.label.length <= limits.labelLength)
      ? headings.map(columnField)
      : undefined
  if (!targets.length && !reusable)
    return fail('작성할 빈 행을 찾지 못했습니다. 양식에 빈 행을 남기거나 파일로 받으세요.')
  // 학급이나 부서 이름은 책임 교사 이름과 다를 수 있어 자동 입력은 담당자가 선택한다.
  const fields = headings
    .filter((h) => targets.length > 0 && targets.every((r) => writable(h.id, r.id)))
    .map((h) => columnField(h))
  if (fields.length > guided.maxQuestions) return fail('질문으로 바꿀 열이 많습니다. 작성한 파일로 받으세요.')
  if (!reusable && !fields.some((f) => f.kind !== 'unit'))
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
    headings: reusable,
    skipped: headings.filter(h => h !== identity && !fields.some(f => f.id === h.id)).map(h => h.label),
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
  const tableLines: NonNullable<QuestionSource['tableLines']> = []
  let tableNumber = 0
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
    checkTitle(
      all(doc, 't')
        .map((t) => t.textContent)
        .join(' '),
    )
    const paras = all(doc, 'p')
    const indexes = new Map(paras.map((p, i) => [p, i]))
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
      if (!context || context.length > limits.labelLength) continue
      const f = makeField('p' + section + '_' + index, context)
      if (!f.label) continue
      fields.push(f)
    }
  }
  const repeated =
    tableLines.length > 1 ||
    fields.length > guided.maxQuestions ||
    new Set(fields.map((f) => f.label)).size !== fields.length
  const groups = tableLines.length && (repeated || !fields.length || tableNumber > 1) ? tableLines : undefined
  if (!groups && (!fields.length || repeated))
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
    tableLines: groups,
    fields: groups ? groups[0].fields : fields,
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
      !plan.fields.length ||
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
