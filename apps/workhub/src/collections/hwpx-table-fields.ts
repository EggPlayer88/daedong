import { fieldError, makeField, type Field, type TableLine } from './quick-form'

const direct = (p: Element, name: string) => Array.from(p.children).filter(c => c.localName === name)
const inside = (p: Element, name: string) => Array.from(p.getElementsByTagNameNS('*', name))
const trim = (v: string) => v.replace(/\s+/g,'')
const paragraphText = (p: Element) => direct(p,'run').flatMap(r => direct(r,'t')).map(t => t.textContent).join('')
const label = (s: string) => /^(?:[가-힣]\s+)+[가-힣]$/.test(s) ? trim(s) : s
const role = /^(?:학생|학부모|보호자|교직원|교원|교사)$/
const single = (p: Element) => {
  const runs = direct(p,'run'), t = runs[0]?.firstElementChild
  if (runs.length === 1 && runs[0].children.length === 1 && t?.localName === 't' && !t.children.length &&
      t.namespaceURI === 'http://www.hancom.co.kr/hwpml/2011/paragraph' &&
      runs[0].namespaceURI === t.namespaceURI && p.namespaceURI === t.namespaceURI &&
      Array.from(p.children).every(c => ['run','linesegarray'].includes(c.localName))) return t
}

type Anchor = { field: Field; index: number; marks?: number[]; inline?: 'role' | 'append' }
type Cell = { x: number; y: number; w: number; h: number; name: string; index: number; blank: boolean }
const item = (index: number, name: string): Anchor => ({
  field: makeField('d0_' + index, name), index,
})
function relation(index: number, name: string, choices: string[], marks?: number[]): Anchor {
  return { index, marks, inline: marks ? undefined : 'role',
    field: { id: 'r0_' + index, label: name, choices, kind: 'choice', required: true } }
}

// 학칙 의견서의 '학생( ), 학부모( ), 교사( ) 중 택 ○'처럼 선택 위치가 명시된 한 줄만 처리한다.
const option = /(학생|학부모|보호자|교직원|교원|교사)\s*\(\s*\)/g
function inlineRole(text: string, index: number) {
  const m = /^\s*□?\s*(학교\s*교육주체|제출자\s*구분|관계)\s*[:：](.+?)\s*중\s*택\s*[○◯]\s*$/.exec(text)
  if (!m || m[2].replace(option,'').replace(/[\s,·]/g,'')) return
  const choices = Array.from(m[2].matchAll(option), c => c[1])
  if (choices.length > 1 && new Set(choices).size === choices.length)
    return relation(index, m[1], choices)
}

export function mappedTable(paras: Element[], tables: Element[], simple: (p: Element) => Element | undefined) {
  if (!tables.length || tables.some(t => inside(t,'tbl').length)) return
  const indexes = new Map(paras.map((p,i) => [p,i]))
  const intro: Anchor[] = []
  const reviewHeadings = paras.some(p => trim(paragraphText(p)) === '□제출자') &&
    paras.some(p => trim(paragraphText(p)) === '□검토의견')
  const reviewer: Anchor[] = []
  let check = false
  for (const [i,p] of paras.entries()) {
    const text = paragraphText(p)
    // 일부 인적 사항이나 작성 안내를 놓친 채 나머지 빈칸만 전체 양식으로 권하지 않는다.
    if (/^\((?:구체적으로)?(?:서술식|개조식)?(?:작성|기재)\)$/.test(trim(text))) return
    if (/동의|결재|전결|개인정보|작성금지|수정금지|서약|☐|☑|✓|√/.test(trim(text))) return
    if (p.parentElement?.localName !== 'sec') {
      if (text.includes('□')) return
      continue
    }
    const choice = inlineRole(text,i)
    if (choice && single(p)) intro.push(choice)
    else if (reviewHeadings && /^□(?:제출자|검토의견)$/.test(trim(text))) continue
    else if (reviewHeadings && /^◦(?:소속|직급|성명)[:：]$/.test(trim(text)) && single(p))
      reviewer.push({ ...item(i,trim(text).slice(1,-1)), inline:'append' })
    else if (text.includes('□')) {
      if (!/^\s*□[^□()]*[.。]\s*$/.test(text)) return
      check = true
    } else if (/^○?(성명|연락처|소속)[:：]$/.test(trim(text)) && single(p)) {
      intro.push({ ...item(i, trim(text).slice(0,-1).replace(/^○/,'')), inline: 'append' })
    } else if (/^○?(?:제출자)?(?:성명|작성자|소속|주소|연락처|전화번호)(?:\([^)]*\))?[:：]/.test(trim(text))) return
  }
  if (check && !intro.some(a => a.inline === 'role')) return
  const opinionTitle = paras.some(p => /의견서\s*$/.test(paragraphText(p)))
  const hasObservation = tables.length > 1 && tables.some(t => direct(t,'tr').some(row => {
    const cells = direct(row,'tc')
    return cells.length === 2 && trim(cells[0].textContent ?? '') === '구분' && trim(cells[1].textContent ?? '') === '내용'
  }))
  const people: Anchor[] = []
  let namesTable = 0
  const groups: { line: TableLine; anchors: Anchor[]; review?: string }[] = []
  const reviews: typeof groups = []
  for (const [number,table] of tables.entries()) {
    const rows: Cell[][] = []
    const spaces = new Set<number>()
    const active: Cell[] = []
    let valid = true
    // 실제 주소·병합 범위가 일치할 때만 위쪽 제목과 연결한다. 넓이를 따라 빈 격자를 만들지 않는다.
    for (const [y,tr] of direct(table,'tr').entries()) {
      const row: Cell[] = []
      // 위 행에서 진행 중인 세로 병합과 겹친 셀은 입력 대상에서 제외한다.
      let cursor = 0, end = 0
      const spans = active.filter(c => c.y + c.h > y)
      active.length = 0
      for (const tc of direct(tr,'tc')) {
        const ps = inside(tc,'p'), addr = direct(tc,'cellAddr')[0], span = direct(tc,'cellSpan')[0]
        const x = Number(addr?.getAttribute('colAddr') ?? -1)
        const w = Number(span?.getAttribute('colSpan')), h = Number(span?.getAttribute('rowSpan'))
        const index = indexes.get(ps[0])
        while (cursor < spans.length && spans[cursor].x + spans[cursor].w <= x)
          active.push(spans[cursor++])
        if (!ps.length || index === undefined || ![x,w,h].every(Number.isSafeInteger) || x < 0 || w < 1 || h < 1 ||
            Number(addr?.getAttribute('rowAddr') ?? -1) !== y || x < end ||
            (cursor < spans.length && spans[cursor].x < x+w) ||
            ps.some(p => p.parentElement?.localName !== 'subList')) {
          valid = false
          break
        }
        const text = ps.map(p => paragraphText(p).trim()).filter(Boolean).join(' ')
        const cell = { x,y,w,h,index,name:label(text),blank:h === 1 && ps.length === 1 && !!simple(ps[0]) }
        if (h === 1 && ps.every(p => simple(p))) spaces.add(index)
        row.push(cell)
        end = x+w
        if (h > 1) active.push(cell)
      }
      if (!valid) break
      for (; cursor < spans.length; cursor++) active.push(spans[cursor])
      rows.push(row)
    }
    if (!valid || rows.length < 2) continue
    // 검토의견 두 칸이 수정안과 사유로 갈라지는 표만 허용한다. 세로로 병합된 왼쪽
    // 제목과 여러 빈 문단이 있는 본문은 문단 수가 아니라 실제 셀 주소로 연결한다.
    if (rows.length === 3 && rows[0].length === 2 && rows[1].length === 2 && rows[2].length === 3) {
      const [[original, parent], [revision, reason], data] = rows
      const titles = [original,revision,reason]
      const first = trim(original.name).replace(/예시[):：].*$/,'')
      if (/^(?:원안|개정안)$/.test(first) && original.h === 2 && parent.h === 1 &&
          trim(parent.name) === '검토의견' && trim(revision.name) === '수정안' && trim(reason.name) === '사유' &&
          parent.x === original.x+original.w && parent.x === revision.x &&
          reason.x === revision.x+revision.w && parent.w === revision.w+reason.w &&
          data.every((c,i) => c.x === titles[i].x && c.w === titles[i].w &&
            titles[i].y+titles[i].h === 2 && spaces.has(c.index))) {
        const complete = reviewHeadings && reviewer.map(a => a.field.label).join() === '소속,직급,성명' &&
          !intro.length && tables.length === 2 && number === 1
        const anchors = complete ? [...reviewer] : []
        data.forEach((c,i) => {
          const a = item(c.index,i ? trim(titles[i].name) : first)
          a.field.kind = 'long'
          anchors.push(a)
        })
        const review = complete ? undefined :
          '의견 표의 세 칸만 채웁니다. 작성자 정보와 다른 표는 비워 둡니다. 인적 사항이나 첨부가 필요하면 파일로 받으세요.'
        reviews.push({ anchors, review, line:{ fields:anchors.map(a => a.field), table:number+1, row:0 } })
        continue
      }
    }
    if (reviewHeadings) continue
    // 작성자와 학생의 동명 항목은 반드시 행 이름까지 포함한다.
    if (rows.length === 2 && rows.every((r,i) => r.length >= 3 &&
        trim(r[0].name) === (i ? '학생' : '작성자') && trim(r[r.length-2].name) === '성명' &&
        r[r.length-1].blank && r.filter(c => c.blank).length === 1)) {
      namesTable = number + 1
      for (const r of rows) people.push(item(r[r.length-1].index,r[0].name + ' 성명'))
      continue
    }
    const above = new Map<string,Cell>()
    const pairs: Anchor[] = []
    let pairedRows = 0, prefilled = false
    const records: { row: number; anchors: Anchor[] }[] = []
    const address = (x: number, y: number, w: number) => [x,y,w].join('/')
    const observation = rows.findIndex(r => r.length === 2 && trim(r[0].name) === '구분' && trim(r[1].name) === '내용')
    for (const [i,row] of rows.entries()) {
      const answers = row.filter(c => c.blank)
      if (answers.length >= 2 && row.every(c => c.blank)) {
        const fields: Anchor[] = []
        for (const c of row) {
          const title = above.get(address(c.x,i,c.w))
          if (!title?.name) break
          fields.push(item(c.index,title.name))
        }
        if (fields.length === row.length) {
          records.push({ row:i+1, anchors:fields })
          for (const c of row) above.set(address(c.x,i+1,c.w),above.get(address(c.x,i,c.w))!)
        }
      } else if (row.length >= 5 && /^(관계|제출자구분)$/.test(trim(row[0].name))) {
        const choices = row.filter((_,j) => j%2 === 1).map(c => trim(c.name))
        if (choices.length !== answers.length || row.length !== choices.length*2+1 ||
            choices.some((s,j) => !role.test(s) || !row[2*j+2].blank)) return
        pairedRows++
        pairs.push(relation(answers[0].index,row[0].name,choices,answers.map(a => a.index)))
      } else {
        const count = pairs.length
        for (const [j,c] of row.entries()) {
          const left = row[j-1]
          if (!c.blank || !left?.name || left.h !== 1 || left.x+left.w !== c.x) continue
          if (role.test(trim(left.name))) return
          const a = item(c.index,left.name)
          if ((observation >= 0 && i > observation) || /신청 동기|자 내외|가족관계|교우 관계|학업상태/.test(left.name) ||
              /목적|아이디어|수정안|개정안/.test(left.name)) a.field.kind = 'long'
          pairs.push(a)
        }
        if (pairs.length > count) pairedRows++
        else if (!answers.length && row.length > 1 && !row.some(c => c.h > 1)) prefilled = true
      }
      for (const c of row) if (c.name) above.set(address(c.x,c.y+c.h,c.w),c)
    }
    const hasRelations = pairs.some(a => a.marks)
    if (records.length && !hasRelations && !intro.length) continue
    if (!records.length && pairedRows < 2) continue
    const mixed = tables.length > 1 && !intro.length
    if (mixed && observation < 0 && !people.length &&
        !rows.some(r => r.some(c => c.blank && c.w > 1))) continue
    if (mixed && hasObservation && observation < 0) continue
    if (!intro.length && !hasRelations && !mixed && !rows.some(r => r.some(c => c.w > 1)) &&
        !opinionTitle) continue
    const blocks = records.length ? records : [{row:0, anchors:[]}]
    for (const block of blocks) {
      const anchors = [...intro,...people,...pairs,...block.anchors]
      const fields = anchors.map(a => a.field)
      if (fieldError(fields) || fields.some(f => /(?:^※|[□☑@]|[0-9]{3}[- ][0-9]{3})/.test(f.label))) continue
      const review = mixed || (prefilled && !hasRelations && !intro.length)
        ? '아래 항목만 채웁니다. 기존 문구와 예시는 그대로 남습니다. 전체 작성이 필요하면 파일로 받으세요.'
        : undefined
      const location = namesTable
        ? namesTable + '번째 표 성명 ' + people.length + '개 · ' + (number+1) + '번째 표 ' + (fields.length - people.length) + '개'
        : undefined
      groups.push({ anchors, review, line: { fields, location, table:number+1, row:block.row } })
    }
  }
  // 같은 문서의 구분 선택표가 의견을 쓰는 표로 섞이지 않도록 한다.
  if (reviews.length) groups.splice(0,groups.length,...reviews)
  if (!groups.length) return
  const byId = new Map(groups.flatMap(g => g.anchors).map(a => [a.field.id,a]))
  return {
    fields: groups[0].line.fields,
    tableLines: groups.length > 1 || groups[0].review ? groups.map(g => g.line) : undefined,
    note: groups[0].review ?? '답변은 제출자별 한글 파일로 만듭니다. 원본의 제목과 다른 칸은 그대로 둡니다.',
    // 담당자가 질문 이름을 바꾸더라도 원본의 선택지와 위치는 다시 분석한 결과로 고정한다.
    resolve(field: Field, value: string, output: Element[]) {
      const a = byId.get(field.id)
      if (!a) return
      const fixed = !!a.marks || a.inline === 'role'
      if (fixed && (field.kind !== 'choice' ||
          JSON.stringify(field.choices) !== JSON.stringify(a.field.choices))) return
      const index = fixed ? a.field.choices!.indexOf(value) : 0
      if (index < 0) return
      const p = output[a.marks?.[index] ?? a.index]
      if (!p) return
      if (!a.inline) return { p, target:simple(p), value:a.marks ? '○' : value }
      const target = single(p)
      if (!target) return
      const text = target.textContent ?? ''
      const result = a.inline === 'append'
        ? text.trimEnd() + ' ' + value
        : text.replace(option,(s,name) => name === value ? s.replace(/\(\s*\)/,'(○)') : s)
      return { p, target, value:result }
    },
  }
}
