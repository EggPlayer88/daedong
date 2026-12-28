import { addDays, iso, range } from '../../neis/contracts'
import { keyOf, validGoal, validHoursKind } from './register'

export type HoursRow = [date: string, semester: 1 | 2, className: string, period: number, source: string, subject: string, kind: string]
export type HoursTarget = { className: string; subject: string; hours: number }
export type HoursItem = {
  className: string
  subject: string
  completed: number
  remaining: number
  projected: number
  target: number | null
  delta: number | null
  status: 'short' | 'surplus' | 'met' | 'unset'
}
export type HoursReport = {
  year: number
  // 현재 과목과 같아도 승인 효력은 남는다. 중복 승인은 임의로 하나를 고르지 않는다.
  approvedCourses?: ReadonlyMap<string, string | null>
  cutoff: string
  today: string
  yearEnd: string
  coverageStart: string
  coverageEnd: string
  items: HoursItem[]
  rows: HoursRow[]
  excluded: number
  duplicates: number
  completed: number
  remaining: number
  projected: number
}
export type HoursSuggestion = { kind: 'makeup' | 'exchange' | 'review'; text: string; date?: string; period?: number }

const validName = (s: unknown) => typeof s === 'string' && s.length > 0 && s === s.trim() && !/[\u0000-\u001f]/.test(s)
const validClass = (s: unknown) => typeof s === 'string' && /^[1-9]\d?-[1-9]\d?$/.test(s)
const maxPeriod = 20
const collator = new Intl.Collator('ko', { numeric: true })
const compareClass = (a: string, b: string) => collator.compare(a, b)

// 나이스의 날짜별 학급 시간표가 기준이다. 교원 변경은 시수에 영향을 주지 않으며
// completed는 기준일까지 편성된 교시 수다. 실시 기록이나 교사별 실적을 추정하지 않는다.
export function computeHours(rows: HoursRow[], targets: HoursTarget[], cutoff: string, today = cutoff, schoolYear?: number): HoursReport {
  const { year, from, to: yearEnd } = range('classes', cutoff, schoolYear)
  iso(today)
  if (!Array.isArray(rows) || !Array.isArray(targets)) throw new Error('시간표와 목표 시수 목록을 확인해 주세요.')
  const slots = new Map<string, HoursRow>()
  const totals = new Map<string, HoursItem>()
  let duplicates = 0, excluded = 0, completed = 0, coverageStart = '', coverageEnd = ''
  const itemFor = (className: string, subject: string): HoursItem => {
    const id = keyOf(className, subject)
    if (!totals.has(id)) totals.set(id, { className, subject, target: null, completed: 0, remaining: 0, projected: 0, delta: null, status: 'unset' })
    return totals.get(id)!
  }
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 7) throw new Error('시간표 한 행의 항목이 맞지 않습니다.')
    const [date, semester, className, period, source, subject, kind] = row
    if (iso(date) < from || date > yearEnd) throw new Error('다른 학년도의 시간표가 섞여 있습니다.')
    if (!validClass(className) || (semester !== 1 && semester !== 2) || !Number.isSafeInteger(period) || period < 1 || period > maxPeriod ||
        typeof source !== 'string' || !validName(kind) || (subject !== '' && !validName(subject)) ||
        !validHoursKind(source,subject,kind)) throw new Error('학기·학급·교시와 집계 과목을 확인해 주세요.')
    const id = [date, className, period].join('/')
    const prior = slots.get(id)
    if (prior) {
      if (prior[1] !== semester || prior[5] !== subject || prior[6] !== kind) {
        throw new Error(`${date} ${className} ${period}교시의 과목 또는 학기 정보가 서로 다릅니다.`)
      }
      duplicates++
      continue
    }
    slots.set(id, [...row])
    if (!coverageStart || date < coverageStart) coverageStart = date
    if (date > coverageEnd) coverageEnd = date
    if (!subject) { excluded++; continue }
    const item = itemFor(className, subject)
    if (date <= cutoff) { completed++; item.completed++ } else item.remaining++
    item.projected++
  }
  for (const target of targets) {
    if (!target || !validClass(target.className) || !validName(target.subject) || !Number.isSafeInteger(target.hours) || !validGoal(String(target.hours))) {
      throw new Error('학급과 과목, 연간 목표 시수를 확인해 주세요.')
    }
    const item = itemFor(target.className, target.subject)
    if (item.target !== null) throw new Error(`${item.className} ${item.subject} 목표 시수가 중복되어 있습니다.`)
    item.target = target.hours
    item.delta = item.projected - item.target
    item.status = item.delta < 0 ? 'short' : item.delta > 0 ? 'surplus' : 'met'
  }
  const items = [...totals.values()].sort((a, b) => compareClass(a.className, b.className) || collator.compare(a.subject, b.subject))
  const lessons = [...slots.values()].filter(row => !!row[5]).sort((a, b) =>
    a[0].localeCompare(b[0]) || a[3] - b[3] || compareClass(a[2], b[2]))
  return {
    year, cutoff, today, yearEnd, coverageStart, coverageEnd, items, rows: lessons, excluded, duplicates,
    completed, remaining: lessons.length - completed, projected: lessons.length,
  }
}

const when = (row: HoursRow) => `${row[0]} ${row[3]}교시 ${row[5]}${row[6] === '고사' ? ' (고사)' : ''}`
const upcoming = (report: HoursReport, day: string) => day > report.cutoff && day >= report.today
const weekday = (day: string) => {
  const dayOfWeek = new Date(day + 'T00:00:00Z').getUTCDay()
  return dayOfWeek > 0 && dayOfWeek < 6
}
// 간단 제안과 보강 검토안에 같은 날짜 기준을 적용한다.
export const canReviewPeriod = (report: HoursReport, day: string) =>
  day <= report.coverageEnd && upcoming(report, day) && weekday(day)
export function hoursTotals(items: HoursItem[]) {
  const withGoals=items.filter(i=>i.target!==null)
  const count=withGoals.length
  const base=count?withGoals:items
  return {
    count,
    current:base.reduce((n,i)=>n+i.completed,0),
    projected:base.reduce((n,i)=>n+i.projected,0),
    target:withGoals.reduce((n,i)=>n+i.target!,0),
    // 초과한 반의 시수로 다른 반이나 교과의 부족을 채울 수 없다.
    missing:withGoals.reduce((n,i)=>n+Math.max(0,-i.delta!),0),
    short:withGoals.filter(i=>i.status==='short').length,
  }
}

const statusText = (item: HoursItem) => item.delta === null ? '목표 미설정'
  : `목표 ${item.target}시간 · ${item.delta === 0 ? '목표 일치' : Math.abs(item.delta) + '시간 ' + (item.delta < 0 ? '부족' : '초과')}`

// 빈 칸을 가용 교시로 취급하지 않는다. 같은 학급에서 확인된 미래 수업만 후보로 삼고
// 보강으로 바꿀 수 있는 교시 수를 해당 과목의 연간 초과분 이내로 제한한다.
export function makeSuggestions(report: HoursReport, item: HoursItem, limit = 3): HoursSuggestion[] {
  if (!Number.isSafeInteger(limit) || limit < 1) return []
  const current = report.items.find(i => i.className === item.className && i.subject === item.subject)
  const review = (text: string): HoursSuggestion[] => [{ kind: 'review', text }]
  if (!current || current.delta === null) return review('연간 목표 시수를 입력하면 부족한 시수와 보강 후보를 확인할 수 있습니다.')
  if (current.delta >= 0) return review(`${current.className} ${current.subject} · ${statusText(current)}. 현재 편성 기준으로 보강할 시수가 없습니다.`)
  const future = report.rows.filter(row => row[2] === current.className && row[6] === '수업·활동' && canReviewPeriod(report, row[0]))
  const surplus = new Map(report.items.filter(i => i.className === current.className && (i.delta ?? 0) > 0).map(i => [i.subject, i.delta!]))
  const suggestions: HoursSuggestion[] = []
  const label = current.className + ' ' + current.subject
  const missing = -current.delta
  for (const row of future) {
    const available = surplus.get(row[5]) ?? 0
    if (!available) continue
    suggestions.push({
      kind: 'makeup', date: row[0], period: row[3],
      text: `${label} 시수상 보강 후보 · ${when(row)} → ${current.subject} 1시간. 보강 추천에서 승인 대기와 교사·교실 확인 후 시간표를 변경해야 반영됩니다.`,
    })
    surplus.set(row[5], available - 1)
    if (suggestions.length >= Math.min(missing, limit)) break
  }
  if (!suggestions.length) {
    suggestions.push({ kind: 'review', text: `${label} ${missing}시간 부족 · 같은 반의 남은 평일 수업 중 초과 시수를 활용할 후보가 없습니다. 추가 보강 가능일을 확인하세요.` })
  }
  // 맞교환은 시점을 앞당기는 방법이다. 과목 대체와 달리 연간 부족분을 줄이지 않는다.
  if (suggestions.length < limit) {
    const later = [...future].reverse().find(row => row[5] === current.subject)
    const earlier = later && future.find(row => row[0] < later[0] && row[5] !== current.subject && row[1] === later[1])
    if (earlier && later) suggestions.push({
      kind: 'exchange', date: earlier[0], period: earlier[3],
      text: `${current.className} 시수상 앞당기기 후보 · ${when(earlier)} ↔ ${when(later)}. 연간 시수는 그대로입니다. 승인 대기와 양쪽 교사·교실을 확인하세요.`,
    })
  }
  return suggestions
}

const howToAsk = '학급과 과목 또는 조회 조건을 알려주세요. 예) 1-1 도덕 몇 시간? · 3학년 수학 시수 비교 · 부족한 과목'
const plain = (text: string) => text.normalize('NFC').replace(/[\s·ㆍ]/g, '')
const displays = (rows: string[]) => rows.length <= 10 ? rows : [...rows.slice(0, 10), `외 ${rows.length - 10}건 · 학급이나 과목을 좁혀 보세요.`]

// '1-1 2교시'를 '1-12교시'로 읽지 않도록 학급 표기를 분리한 뒤 공백을 걷어 낸다.
function scopeOf(report: HoursReport, question: string) {
  const classes = new Set<string>()
  const grades = new Set<string>()
  let grade = ''
  const text = question.replace(/(\d{4})-(\d{2})-(\d{2})/g, '$1년$2월$3일')
    .replace(/(\d+)\s*학년\s*(\d+)\s*반/g, '$1-$2')
  const withoutClass = text.replace(/(\d+)\s*-\s*(\d+)\s*반?|(\d+)\s*학년(?!도)|(\d+)\s*반/g, (_, g, n, whole, part) => {
    if (whole) {
      grade = whole
      grades.add(grade)
    } else {
      grade = g ?? grade
      if (!grade) throw new Error()
      classes.add(grade + '-' + (n ?? part))
    }
    return ' '
  })
  const query = plain(withoutClass)
  const date = query.match(/(?:(\d{4})년)?(\d{1,2})월(?:(\d{1,2})일)?/)
  const semester = query.match(/(\d+)학기/)
  const period = query.match(/(\d+)교시/)
  const schoolYear = query.match(/(\d{4})학년도/)
  if ((schoolYear && Number(schoolYear[1]) !== report.year) || (semester && !['1', '2'].includes(semester[1])) ||
      (period && (Number(period[1]) < 1 || Number(period[1]) > maxPeriod))) throw new Error()
  if (/\d+일부터|\d+월부터|\d+일[~-]|\d+월[~-]|\d+월.*\d+월|\d+교시.*\d+교시|\d+학기.*\d+학기|\d+[~∼]\d+교시/.test(query)) throw new Error()
  let prefix = ''
  const relative = query.match(/어제|오늘|내일|모레/g)
  if (relative) {
    if (date || relative.length > 1) throw new Error()
    prefix = addDays(report.today, ['어제', '오늘', '내일', '모레'].indexOf(relative[0]) - 1)
  } else if (date) {
    const month = Number(date[2])
    const year = report.year + Number(month < 3)
    if (date[1] && Number(date[1]) !== year) throw new Error()
    prefix = year + '-' + date[2].padStart(2, '0') + (date[3] ? '-' + date[3].padStart(2, '0') : '')
    iso(date[3] ? prefix : prefix + '-01')
  }
  const known = [...new Set(report.items.map(item => item.subject))].sort((a, b) => b.length - a.length)
  // '중국어'를 '국어'로 읽지 않도록 단어 시작과 학기·날짜·접속사 뒤에서만 과목을 찾는다.
  let rest = withoutClass.normalize('NFC').replace(/[·ㆍ]/g, '').replace(/\s+/g,' ').replace(/(시수|수업|과목|시간표)\s*정보/g, '$1')
  const subjects = known.filter(name => {
    for (const label of [name.replace(/[·ㆍ]/g, ' '), plain(name)]) {
      if (!label) continue
      const at = rest.indexOf(label)
      if (at < 0) continue
      const prefix = rest.slice(0, at)
      if (/[가-힣]$/.test(prefix) && !/(학기|교시|오늘|어제|내일|모레|월|일|과|와|랑|하고|및|남은|학급별|전체)$/.test(prefix)) continue
      rest = rest.replaceAll(label, ' ')
      return true
    }
    return false
  })
  const accepts = (c: string, subject: string) => (!classes.size && !grades.size || classes.has(c) || grades.has(c.split('-')[0])) &&
    (!subjects.length || subjects.includes(subject))
  return { query, classes, grades, subjects, accepts, prefix, semester: Number(semester?.[1] ?? 0), period: Number(period?.[1] ?? 0) }
}

// 이 질문은 현재 보고서 안에서만 계산한다. 외부 AI 호출이나 변경 명령으로 연결하지 않는다.
export function askHours(report: HoursReport, question: string): string {
  if (typeof question !== 'string' || !question.trim() || question.length > 500) return howToAsk
  if (!report.coverageEnd) return '조회할 시간표가 없습니다. 나이스 자료를 먼저 확인하세요.'
  let scope
  try { scope = scopeOf(report, question) } catch {
    return `${report.year}학년도 학급과 날짜를 확인해 주세요. 한 번에 한 학기, 한 달 또는 하루를 조회할 수 있습니다.`
  }
  const { query, classes, grades, subjects, accepts, prefix, semester, period } = scope
  if (/저장|실행|확정|바꿔|취소|삭제|등록|적용해|반영해|교체해|교환해/.test(query)) {
    return '여기서는 시수와 조정 후보만 조회합니다. 시간표는 변경되지 않았습니다.'
  }
  if (/선생님|교사별|담당자|누가/.test(query)) return '학급별 교과 시수만 조회합니다. 교사별 실적은 확인할 수 없습니다.'
  const coverage = `나이스 편성표 ${report.coverageStart} ~ ${report.coverageEnd} · ${report.cutoff}까지 누계, 이후 예정`
  if (prefix && (prefix < report.coverageStart.slice(0, prefix.length) || prefix > report.coverageEnd)) return '조회 기간 밖입니다. ' + coverage
  const shortage = /부족|미달|모자라|모자란|보강/.test(query)
  const surplus = /초과|넘치/.test(query)
  const unset = /미입력|미설정|목표없/.test(query)
  const suggest = /보강|해소|추천|제안|맞교환|교체|앞당/.test(query)
  const exams = /고사|시험|지필평가/.test(query)
  if (/자기주도학습/.test(query) || (exams && (suggest || /포함|제외|인정|산입|교환/.test(query)))) {
    return '집계 교과가 있는 지필고사는 해당 교과 시수에 포함합니다. 자기주도학습은 제외합니다. 고사 교시는 보강이나 교환 대상으로 쓸 수 없습니다.'
  }
  const topic = query.match(/^([가-힣]+?)(?:은|는|이|가|의)?(?:몇시간|몇차시|시수|수업|보강|부족|초과)/)?.[1]
  if (topic && !subjects.length && !/^(?:(?:지필)?(?:고사|시험)|지필평가)$/.test(topic) &&
      !/전체|총|모든|남은|예정|이수|학급|현재|연간|예상|합계|목표|과목|교과|학년|이번|누적|누계|부족|초과|우리|지금|오늘|내일|모레|어제/.test(topic)) {
    return '과목명을 확인하지 못했습니다. ' + howToAsk
  }
  if (!exams && !classes.size && !grades.size && !subjects.length && !prefix && !period && !semester && !shortage && !surplus && !unset &&
      !/전체|학급별|과목별|교과별/.test(query)) return howToAsk
  const items = report.items.filter(item => accepts(item.className, item.subject))
  if (!items.length) return '조건에 맞는 학급과 과목이 없습니다. ' + howToAsk

  const showDates = /언제|몇교시/.test(query)
  const onlyFuture = /앞으로|남은수업|남은시수/.test(query) || (showDates && !prefix && !semester && !/지난|이전/.test(query))
  if (exams || prefix || semester || period || showDates || (onlyFuture && !shortage && !surplus && !unset && !suggest)) {
    if (shortage || surplus || unset || suggest) return '부족·초과와 보강 후보는 학년도 전체로 계산합니다. 기간과 교시를 빼고 질문해 주세요.'
    const rows = report.rows.filter(([date, term, c, slot, , s, kind]) => (!exams || kind==='고사') && accepts(c, s) && date.startsWith(prefix) &&
      (!semester || term === semester) && (!period || slot === period) && (!onlyFuture || upcoming(report, date)))
    if (!rows.length) return '해당 조건에 집계된 수업이 없습니다. ' + coverage
    const past = rows.filter(row => row[0] <= report.cutoff).length
    const header = (exams ? '교과 고사 ' : '') + `합계 ${rows.length}시간 · 누계 ${past}시간 · 예정 ${rows.length - past}시간`
    if (prefix.length === 10 || showDates) {
      return [header, ...displays(rows.map(row => row[2] + ' ' + when(row))), coverage].join('\n')
    }
    const counts = new Map<string, number>()
    for (const row of rows) {
      const label = row[2] + ' ' + row[5]
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    return [header, ...displays([...counts].map(([label, count]) => label + ' ' + count + '시간')), coverage].join('\n')
  }

  const minHours = Number(query.match(/(\d+)(?:차시|시간)이상/)?.[1] ?? 1)
  const missing = items.filter(i => i.delta === null).length
  const filtered = items.filter(i => {
    if (unset) return i.status === 'unset'
    if (!shortage && !surplus) return true
    return i.delta !== null && Math.abs(i.delta) >= minHours && (shortage && i.delta < 0 || surplus && i.delta > 0)
  })
  const lines: string[] = []
  // 과목별 답변을 줄여 보여 주더라도 부족은 전체 질문 범위에서 계산한다.
  if (items.length > 1 && filtered.length && !unset) {
    const totals=hoursTotals(filtered)
    if (totals.count) {
      const extra=filtered.reduce((sum,i)=>sum+Math.max(i.delta??0,0),0)
      const stats=[`목표 적용 ${totals.count}건 · 누계 ${totals.current}시간 · 예상 ${totals.projected}시간 · 목표 ${totals.target}시간`]
      if (!surplus || shortage) stats.push(`부족 ${totals.short}건 · ${totals.missing}시간`)
      if (!shortage || surplus) stats.push(`초과 ${extra}시간`)
      lines.push(stats.join(' / '))
    }
  }
  if (!filtered.length && !missing) lines.push('조건에 맞는 과목이 없습니다.')
  if (missing && (shortage || surplus)) {
    if (items.length === 1) lines.push(`${items[0].className} ${items[0].subject} · 예상 ${items[0].projected}시간`)
    lines.push(`목표 미설정 ${missing}건은 부족·초과 판단을 보류했습니다.`)
  }
  if (filtered.length > 1) {
    const sum = filtered.reduce((n, i) => n + i.projected, 0)
    const diff = filtered.every(i => i.subject === filtered[0].subject)
      ? Math.max(...filtered.map(i => i.projected)) - Math.min(...filtered.map(i => i.projected)) : null
    lines.push(`${filtered.length}건 · 예상 합계 ${sum}시간` + (diff === null ? '' : ` · 학급 간 최대 차이 ${diff}시간`))
  }
  lines.push(...displays(filtered.map(i =>
    `${i.className} ${i.subject} · 누계 ${i.completed}시간 + 예정 ${i.remaining}시간 = 예상 ${i.projected}시간 · ${statusText(i)}`)))
  if (suggest && filtered.length === 1) lines.push(...makeSuggestions(report, filtered[0]).map(s => s.text))
  if (suggest && filtered.length > 1) lines.push('보강 후보는 한 학급과 한 과목을 골라 질문해 주세요.')
  return [...lines, coverage].join('\n')
}
