import { fieldError, limits, makeField, type Field } from './quick-form'

type Point = { name: string; x: number; y: number }
type Heading = { id: string; label: string }
type Table = {
  headings: Heading[]
  rows: number[]
  merges: Point[][]
  column: (name: string) => number
  position: (ref: string) => Point
  cells: Map<string, Element>
  value: (cell: Element) => string
  title: string
  sampleTitle: boolean
}

const compact = (s: string) => s.normalize('NFKC').replace(/\s/g,'')
const clean = (s: string) => compact(s).replace(/\(\*\)$/, '')

// 한 제출 단위가 실제로 한 행만 쓰는 유형. 등록과 결과 생성 때 같은 원본으로 다시 검증한다.
// 순번·예시·표 하단 안내·날인은 후보가 될 수 없다.
export function guidedSheet(t: Table) {
  const { headings, rows, merges, column, cells, value } = t
  const [serial,...data] = headings
  if (!/^(?:순|순번|연번|번호)$/.test(clean(serial.label)) || !rows.length ||
      merges.some(m => m.length !== 2 || m[0].x > m[1].x || m[0].y > m[1].y)) return
  const top = rows[0]
  const labels = data.map(h => clean(h.label))
  const has = (re: RegExp) => labels.some(label => re.test(label))
  const book = has(/^ISBN$/i) && has(/^저자$/) && has(/^출판사$/) && has(/^서명$/) && has(/^용도$/)
  const training = has(/^전화번호$/) && has(/^성명$/) && has(/^직급$/) && has(/^소속$/) &&
    has(/^비고$/) && /동의서/.test(t.title) && /서명|날인/.test(t.title)
  const participant = has(/^지도교사명?$/) && has(/^학교명$/) && has(/^성명$/) && has(/^학년$/)
  if (!book && !training && !participant) return
  const sample = participant && t.sampleTitle
  if ([book,training,participant].filter(Boolean).length !== 1) return
  const kind = book ? 'book' : training ? 'training' : sample ? 'entry' : 'contest'
  const text = (id:string,n:number) => {
    const c = cells.get(id+n)
    return c ? value(c) : ''
  }
  const byRow = new Map<number,Element[]>()
  for (const [ref,c] of cells) {
    const n = t.position(ref).y
    const group = byRow.get(n) ?? []
    group.push(c)
    byRow.set(n,group)
  }
  const refOf = (c:Element) => t.position(c.getAttribute('r')!)
  const start = column(serial.id)
  const end = column(data[data.length-1].id)
  if (end-start >= limits.maxColumns || end <= start) return
  const headerMerges = merges.filter(([a,b]) => b.y >= top && a.y <= top+(training ? 1 : 0))
  const span = (x:number) => headerMerges.find(([a]) => a.x === x && a.y === top)
  let merged: Point[] | undefined
  const titles: Heading[] = []
  let cursor = start
  for (const h of headings) {
    const x = column(h.id)
    if (x !== cursor) return
    const range = span(x)
    if (training && clean(h.label) === '전화번호') {
      if (!range || range[1].y !== top || range[1].x !== x+1 || rows[1] !== top+1) return
      const [a,b] = range
      const office = text(a.name,top+1), mobile = text(b.name,top+1)
      if (!/^사무실$/.test(clean(office)) || !/^(휴대전화|휴대폰)$/.test(clean(mobile))) return
      titles.push({id:a.name,label:'사무실 전화번호'},{id:b.name,label:'휴대전화 번호'})
    } else {
      if (training && (!range || range[1].y !== top+1 || range[1].x !== x)) return
      if (!training && range) {
        if (!book || clean(h.label) !== '용도' || range[1].y !== top || range[1].x !== x+1) return
        merged = range
      }
      if (h !== serial) titles.push(h)
    }
    cursor = (range?.[1].x ?? x)+1
  }
  if (headerMerges.length !== (training ? headings.length : merged ? 1 : 0) ||
      (training && byRow.get(top+1)?.filter(c=>value(c)).length !== 2)) return
  const fields:Field[] = []
  for (const {id,label} of titles) {
    const name = clean(label)
    // 2단 제목의 참조가 어긋나거나 별도 서명 열·비정형 정보가 끼면 파일 경로를 유지한다.
    if (!/^(?:소속|부서|직급|성명|사무실전화번호|휴대전화번호|E-?Mail|비고|서명|저자|출판사|ISBN|발행년|가격|수량|용도|비치장소|종목|지역|설립별\(국,공,사립\)|학교명|학년|성별(?:\(남,여\))?|지도교사명?|(?:지도교사|학교)?연락처(?:\(본인\)|\(보호자\))?|작품제목|참가부문|생년월일|참가자이메일)$/i.test(name) ||
        (name === '서명' && !book)) return
    const title = participant && name === '성명' ? '참가 학생 성명'
      : book && name === '서명' ? '도서명' : label.replace(/\(\*\)$/,'')
    const f = makeField(kind+'_'+id,title)
    if (book && /\(\*\)/.test(label)) f.label = name === '서명' ? '도서명' : name
    if (name === '가격') f.kind = 'number'
    if (name === '성별(남,여)') { f.label='성별'; f.kind='choice'; f.choices=['남','여'] }
    if (name === '설립별(국,공,사립)') { f.label='학교 설립 구분'; f.kind='choice'; f.choices=['국립','공립','사립'] }
    fields.push(f)
  }
  if (fieldError(fields)) return
  const examples:number[] = [], targets:number[] = []
  let last = top+(training ? 1 : 0)
  for (const n of rows.slice(training ? 2 : 1)) {
    const line = byRow.get(n)
    if (!line?.length || n !== last+1) break
    const number = text(serial.id,n)
    const filled = line.filter(c => value(c) && refOf(c).x !== start)
    const index = examples.length + targets.length + 1
    if (!targets.length && filled.length && number === String(index) &&
        ((training && !examples.length && titles.some(h => clean(h.label)==='비고' && clean(text(h.id,n))==='예시')) ||
          (sample && filled.length === data.length))) {
      examples.push(n)
      last = n
      continue
    }
    if (filled.length && (sample || /^\d+$/.test(number))) return { existing: true }
    if (filled.length || (sample ? number !== '' : number !== String(index))) break
    // 대상 셀은 실제로 존재하는 빈 서식 칸이어야 한다. 병합은 제목과 동일한 가로 폭 한 쌍만 허용한다.
    const overlaps = merges.filter(([a,b]) => a.y <= n && b.y >= n && a.x <= end && b.x >= start)
    if (overlaps.length !== (merged ? 1 : 0) || (merged && overlaps.some(([a,b]) =>
      a.y !== n || b.y !== n || a.x !== merged![0].x || b.x !== merged![1].x))) return
    const entries = line.filter(c => refOf(c).x >= start && refOf(c).x <= end)
    if (entries.length !== end-start+1 || entries.some(c => refOf(c).x !== start &&
        (c.children.length || c.textContent?.trim() || !['','n'].includes(c.getAttribute('t') ?? '')))) return
    targets.push(n)
    last = n
    if (targets.length === limits.maxRows) break
  }
  if (!targets.length || ((training || sample) && !examples.length)) return
  // 한도나 중간 공백 때문에 배정을 멈춘 뒤의 기입분도 원본과 함께 공유된다.
  for (const [n,line] of byRow) {
    if (n <= last || (!sample && !/^\d+$/.test(text(serial.id,n)))) continue
    if (line.some(c => refOf(c).x !== start && value(c))) return { existing: true }
  }
  const starred = book ? fields.filter((_,i) => /\(\*\)$/.test(compact(titles[i].label))).map(f => f.id) : []
  return { fields, targets, examples, serial:serial.label, starred }
}
