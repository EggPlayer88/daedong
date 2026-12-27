import { fieldError, makeField, type Field } from './quick-form'

const ns = 'http://www.hancom.co.kr/hwpml/2011/paragraph'
const direct = (el: Element, tag: string) =>
  Array.from(el.children).filter(c => c.namespaceURI === ns && c.localName === tag)
const inside = (el: Element, tag: string) => Array.from(el.getElementsByTagNameNS('*', tag))
const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '')
const value = (p: Element) => direct(p, 'run').flatMap(r => direct(r, 't')).map(t => t.textContent).join('')
const mark = '☐'

function plainText(p: Element) {
  const runs = direct(p, 'run'), text = runs[0] && direct(runs[0], 't')[0]
  if (p.namespaceURI === ns && runs.length === 1 && text && !text.children.length &&
      runs[0].children.length === 1 && Array.from(p.children).every(c =>
        c.namespaceURI === ns && ['run', 'linesegarray'].includes(c.localName))) return text
}

// 첫 열의 세로 병합만 허용한다. 행 번호나 문단 수만으로 누락된 칸을 추정하지 않는다.
function grid(table: Element) {
  const rows = direct(table, 'tr')
  if (!rows.length || inside(table, 'tbl').length || inside(table, 'tr').length !== rows.length) return
  const width = direct(rows[0], 'tc').length
  if (![2, 4].includes(width) ||
      (table.hasAttribute('rowCnt') && table.getAttribute('rowCnt') !== String(rows.length)) ||
      (table.hasAttribute('colCnt') && table.getAttribute('colCnt') !== String(width))) return
  const result: Element[][][] = []
  let until = 0
  for (const [y, row] of rows.entries()) {
    const cells = direct(row, 'tc')
    const offset = y < until ? 1 : 0
    if (cells.length !== width - offset || cells.length !== inside(row, 'tc').length) return
    const line: Element[][] = offset ? [[]] : []
    for (const [i, cell] of cells.entries()) {
      const x = i + offset
      const addr = direct(cell, 'cellAddr'), span = direct(cell, 'cellSpan'), list = direct(cell, 'subList')
      if (addr.length !== 1 || span.length !== 1 || list.length !== 1 ||
          addr[0].getAttribute('colAddr') !== String(x) || addr[0].getAttribute('rowAddr') !== String(y) ||
          span[0].getAttribute('colSpan') !== '1') return
      const h = Number(span[0].getAttribute('rowSpan'))
      if (!Number.isSafeInteger(h) || h < 1 || h + y > rows.length ||
          (h > 1 && (x !== 0 || y === 0 || width !== 4))) return
      if (x === 0) until = y + h
      const ps = direct(list[0], 'p')
      if (!ps.length || ps.length !== inside(cell, 'p').length ||
          ps.some(p => Array.from(p.children).some(c => c.namespaceURI !== ns ||
            !['run', 'linesegarray'].includes(c.localName)) ||
            direct(p, 'run').some(r => Array.from(r.children).some(c =>
              c.namespaceURI !== ns || c.localName !== 't' || c.children.length)))) return
      line.push(ps)
    }
    result.push(line)
  }
  return result
}

type Anchor = { field: Field; index: number; no?: number; prefix?: string }
export function guidedHangul(paras: Element[], tables: Element[], simple: (p: Element) => Element | undefined) {
  if (tables.length !== 1 || tables[0].namespaceURI !== ns) return
  const table = tables[0], rows = grid(table)
  if (!rows || table.parentElement?.parentElement?.parentElement?.localName !== 'sec') return
  const index = new Map(paras.map((p, i) => [p, i]))
  if (index.size !== paras.length || inside(table, 'p').some(p => !index.has(p))) return
  const text = paras.map(p => compact(value(p)))
  const top = paras.filter(p => p.parentElement?.localName === 'sec')
  const headings = rows[0].map(c => c.length === 1 ? compact(value(c[0])) : '').join('|')
  const bylaw = headings === '규정명|현행|제·개정(안)|의견' && rows.length === 2
  // 규정 의견서의 하단 날인란은 위치와 문구를 확인만 하고 쓰기 대상으로 삼지 않는다.
  if (text.some((t, i) => {
    if (bylaw && /^위원인:\(인\)$/.test(t) && top.includes(paras[i]) &&
        i > index.get(rows[1][3][0])!) return false
    return /결재|전결|서명|날인|직인|서약|자필|도장|사진첨부|동의|개인정보(?:수집|제공)|\((?:인|印)\)|작성금지|수정금지|\{\{|☑|√|✓/.test(t)
  })) return
  const anchors: Anchor[] = []
  const add = (p: Element, name: string, prefix?: string) => {
    const n = index.get(p)!
    const field = makeField((bylaw ? 'bylaw_' : 'opinion_') + n, name)
    if (name === '의견구분') field.kind = 'text'
    if (bylaw && !prefix && name !== '규정명') field.kind = 'long'
    anchors.push({ field, index: n, prefix })
  }
  if (headings === '순|확인사항|예|아니오') {
    if (!top.some(p => /점검표$/.test(compact(value(p)))) || rows.some(row => row.some(c => c.length > 1))) return
    for (const row of rows.slice(1)) {
      if (row.every(c => c.length === 1 && simple(c[0]))) continue
      const [, [question], [yes], [no]] = row
      const label = value(question).trim()
      if (!/^.+\?$/.test(label) || /[☐■@]|\d{3}-\d{3}/.test(label) ||
          plainText(yes)?.textContent !== mark || plainText(no)?.textContent !== mark) return
      const n = index.get(yes)!
      const field: Field = { id: 'checks_' + n, label, kind: 'choice', choices: ['예', '아니오'],
        required: !compact(label).includes('(해당유치원)') }
      anchors.push({ field, index: n, no: index.get(no)! })
    }
  } else if (bylaw) {
    const pos = top.findIndex(p => compact(value(p)) === '소속:')
    const org = top[pos], name = top[pos + 1]
    if (!org || !name || org.nextElementSibling !== name || compact(value(name)) !== '성명:' ||
        !plainText(org) || !plainText(name) || index.get(name)! >= index.get(rows[0][0][0])! ||
        !top.some(p => /제·개정\(안\)의견서$/.test(compact(value(p)))) ||
        rows[1].some(c => c.length !== 1 || !simple(c[0]))) return
    add(org, '소속', value(org))
    add(name, '성명', value(name))
    rows[1].forEach(([p], i) => add(p, compact(value(rows[0][i][0]))))
  } else {
    if (rows.length !== 4 || rows[0].length !== 2 ||
        !top.some(p => /의견서$/.test(compact(value(p)))) ||
        rows.map(([c]) => c.length === 1 ? compact(value(c[0])).replace(/^○/, '') : '').join('|') !==
          '안건명|의견구분|제출의견|비고') return
    const [title, category, opinion, note] = rows.map(r => r[1])
    // 안내문 자체는 남기고 그 아래 연속된 빈 문단의 첫 칸만 쓴다.
    if (title.length !== 1 || category.length !== 1 || note.length !== 1 ||
        !simple(category[0]) || !simple(note[0]) || opinion.length < 2 ||
        compact(value(opinion[0])) !== '(구체적으로서술식작성)' || !opinion.slice(1).every(simple)) return
    if (simple(title[0])) add(title[0], '안건명')
    else if (!value(title[0]).trim()) return
    add(category[0], '의견구분')
    add(opinion[1], '제출의견')
    add(note[0], '비고')
  }
  const fields = anchors.map(a => a.field)
  if (fieldError(fields)) return
  return {
    fields,
    resolve(field: Field, answer: string, output: Element[]) {
      const a = anchors.find(v => field.id === v.field.id)
      if (!a || !answer || output.length !== paras.length) return
      if (a.no !== undefined) {
        if (field.kind !== 'choice' || field.choices?.join('|') !== '예|아니오' || field.choices.length !== 2 ||
            !['예', '아니오'].includes(answer)) return
        const p = output[answer === '예' ? a.index : a.no], target = plainText(p)
        if (target?.textContent !== mark || plainText(output[answer === '예' ? a.no : a.index])?.textContent !== mark) return
        return { p, target, value: '■' }
      }
      const p = output[a.index]
      if (a.prefix !== undefined) {
        const target = plainText(p)
        if (!target || target.textContent !== a.prefix) return
        return { p, target, value: a.prefix.trimEnd() + ' ' + answer.replace(/\r\n?/g, '\n') }
      }
      const target = simple(p)
      if (target) return { p, target, value: answer }
    },
  }
}
