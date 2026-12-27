import type { Snapshot, Plan, ClassRow } from '../../teacher-roster/contracts'
import type { OperationLesson, OperationsView } from '../operations-contracts'
import type { OperationReferenceView } from '../operations-next-contracts'
import type { ExecutionOutcome } from '../execution-records'
import { ServiceError } from '../../services/service-values'
import { slotKey } from './comparison'
import { subjectKey } from './subject-aliases'
import { keyOf, type Register } from './register'

export type Span = { from: string; to: string }
type RecordKey = { id: string; version: number; startsAt: string; endsAt: string; zone: string }
type State = '일치' | '교과 차이' | '학급표 없음' | '운영 미확인' | '교과 미확인' | '중복 배치' | '취소' | '고사 인정' | '고사 과목 미확인' | '고사 운영 충돌' | '집계 제외'
type Result = '예정' | '미조회' | '미기록' | '실시' | '미실시' | '재확인'
const exchangeNames = { move:'이동', swap:'교환', chain:'연쇄 교환' } as const
export type RecordCheck = { outcome: ExecutionOutcome; corrected: boolean }
export type LedgerSlot = {
  date: string; group: string; period: number; original: string; planned: string; actual: string
  examReason?: '운영 취소' | '중복 배치' | '교과 미확인' | '교과 차이' | '미실시' | '재확인'
  state: State; result?: Result; corrected?: boolean; exchange?: typeof exchangeNames[keyof typeof exchangeNames]; record?: RecordKey
}
type Gap = { date: string; reason: string; count: number }
export type Ledger = { slots: LedgerSlot[]; gaps: Gap[]
  exclusions?: ReadonlyMap<string, string>; coverageEnd?: string }
type CourseSlot = { subject: string; cancelled: boolean; record?: RecordKey; exchange?: LedgerSlot['exchange'] }
type Group = { plan: Plan; row: ClassRow; name: string }
const active = (span: { from: string; until: string }, date: string) => span.from <= date && date < span.until
const order = new Intl.Collator('ko', { numeric: true })

// 운영표의 학급·일자·교시가 일치할 때만 대조한다. 이름이 같은 수강집단은 학급으로 간주하지 않는다.
function groupsByDate(roster: Snapshot, date: string) {
  const byId = new Map<string, Group | null>(), names = new Set<string>(), repeated = new Set<string>()
  for (const { plan, state } of roster.plans) {
    if (state !== 'published' || !active(plan, date) ||
        !roster.terms.some(term => term.id === plan.termId && active(term, date))) continue
    for (const row of plan.classes) {
      const name = row.grade + '-' + row.number
      const id = row.officialId ?? row.id
      if (names.has(name)) repeated.add(name)
      names.add(name)
      byId.set(id, byId.has(id) ? null : { plan, row, name })
    }
  }
  for (const [id, group] of byId) if (group && repeated.has(group.name)) byId.set(id, null)
  return byId
}

// 편성기의 회차 접미사 이외에는 부분 문자열로 추정하지 않는다. 동명 수업도 교과가 하나여야 한다.
function courseOf({ plan, row }: Group, label: string) {
  const clean = label.normalize('NFC').replace(/\s+[1-9]\d*회$/, '')
  const subjects = new Set(plan.courses.filter(c => c.classId === row.id &&
    (c.name.normalize('NFC') === clean || c.name === label || subjectKey(c.subject) === subjectKey(clean)))
    .map(c => subjectKey(c.subject)))
  return subjects.size === 1 ? [...subjects][0] : ''
}

export function schoolClock(zone: string) {
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
    year: 'numeric', month: '2-digit', day: '2-digit',
  })
  return (instant: string, end = false) => {
    // 자정 종료는 전날 마지막 분까지로 계산한다.
    const parts = Object.fromEntries(format.formatToParts(Date.parse(instant) - (end ? 1000 : 0)).map(p => [p.type, p.value]))
    return { date: [parts.year, parts.month, parts.day].join('-'),
      minute: +parts.hour * 60 + +parts.minute + (+parts.second + Number(end)) / 60 }
  }
}

type Match = Pick<LedgerSlot,'state'|'actual'|'examReason'|'record'|'exchange'|'result'>
function matchSlot(planned: string, kind: string, candidates: CourseSlot[]): Match {
  const live = candidates.filter(c => !c.cancelled)
  if (kind === '고사') {
    if (!planned) return { state: '고사 과목 미확인', actual: '' }
    // 고사는 운영 수업 없이도 인정한다. 취소 이력은 같은 칸에 유효 수업이 없을 때만 본다.
    if (!live.length) return candidates.length
      ? { state: '고사 운영 충돌', examReason: '운영 취소', actual: '' }
      : { state: '고사 인정', actual: '' }
    if (live.length > 1) return { state: '고사 운영 충돌', examReason: '중복 배치', actual: '' }
    const { subject, record, exchange } = live[0]
    if (!subject) return { state: '고사 운영 충돌', examReason: '교과 미확인', actual: '', exchange }
    const check = record ? { record, result: '미조회' as const } : {}
    if (subjectKey(planned) !== subject) return {
      state: '고사 운영 충돌', examReason: '교과 차이', actual: subject, exchange, result: '예정', ...check,
    }
    // 동일 교과의 실시 기록은 고사 인정분과 중복 가산하지 않는다.
    return { state: '고사 인정', actual: '', exchange, ...check }
  }
  if (live.length > 1) return { state: '중복 배치' as const, actual: '' }
  if (!live.length) return { actual: '', state: !planned ? '집계 제외' as const
    : candidates.length ? '취소' as const : '운영 미확인' as const }
  const { subject, record, exchange } = live[0]
  if (!subject) return { state: '교과 미확인' as const, actual: '' }
  const state: State = !planned ? '학급표 없음' : subjectKey(planned) === subject ? '일치' : '교과 차이'
  return { state, actual: state === '일치' ? planned : subject, record, exchange, result: record ? '미조회' as const : '예정' as const }
}

export function createLedger(register: Register, original: Register, roster: Snapshot, span: Span) {
  const before = new Map(original.rows.map(r => [slotKey(r[0],r[2],r[3]), r[5]]))
  const rows = new Map<string, Pick<LedgerSlot, 'date'|'group'|'period'|'planned'> & { kind: string; entries: CourseSlot[] }>()
  const labels = new Map<string, string | null>()
  const exclusions = new Map<string,string>()
  for (const [date,, group, period, raw, planned, kind] of register.rows) {
    if (planned) {
      const key = keyOf(group, subjectKey(planned))
      labels.set(key, labels.has(key) && labels.get(key) !== planned ? null : planned)
    }
    if (date < span.from || date > span.to) continue
    const key = slotKey(date, group, period)
    rows.set(key, { date, group, period, planned, kind, entries: [] })
    // 집계에서 뺀 행사라도 나이스 원문과 비교할 때는 학급표의 근거가 필요하다.
    if (!planned && kind !== '고사') exclusions.set(key,raw)
  }
  const gaps = new Map<string, Gap>()
  const seen = new Set<string>()
  function include(view: OperationsView, refs: OperationReferenceView, part: Span) {
    const clock = schoolClock(view.timeZone)
    const mapping = new Map(refs.lessons.map(r => [r.lessonId, r]))
    // 후속 변경 또는 원상복귀 전의 과거 승인으로 현재 교시를 설명하지 않는다.
    const exchanges = new Map(view.requests.filter(r => r.state === 'applied').flatMap(r =>
      r.changes.map(({ after }) => [after.id + '/' + after.version, { time: after.time, kind: r.kind }] as const)))
    const groups = new Map<string, ReturnType<typeof groupsByDate>>()
    for (const lesson of view.lessons) {
      const from = clock(lesson.time.startsAt), to = clock(lesson.time.endsAt, true)
      const date = from.date
      if (date < part.from || date > part.to) continue
      const ref = mapping.get(lesson.id)
      if (!ref || ref.version !== lesson.version || seen.has(lesson.id)) throw new ServiceError('CONFLICT')
      seen.add(lesson.id)
      // 조건만 갱신한 판은 서버가 이력으로 확인한 마지막 교환 판과 실제 시각을 모두 대조한다.
      const applied = exchanges.get(lesson.id + '/' + (view.exchangeRules?.[lesson.id]?.exchangeVersion ?? lesson.version))
      const exchange = applied && applied.time.startsAt === lesson.time.startsAt && applied.time.endsAt === lesson.time.endsAt
        ? exchangeNames[applied.kind] : undefined
      if (!groups.has(date)) groups.set(date, groupsByDate(roster, date))
      const day = new Date(date + 'T00:00:00Z').getUTCDay() || 7
      for (const resource of ref.groups) {
        const group = groups.get(date)!.get(resource.id)
        const slots = group?.plan.slots.filter(s => s.day === day && s.start === from.minute && s.end === to.minute)
        if (!group || !slots || slots.length !== 1 || from.date !== to.date ||
            !view.publications.some(p => active(p, date))) {
          if (lesson.state !== 'cancelled') {
            const reason = !group ? '학급·기본표 미연결' : slots?.length !== 1 || from.date !== to.date ? '교시 미확인' : '공개 이력 미확인'
            const id = date + '/' + reason
            gaps.set(id, { date, reason, count: (gaps.get(id)?.count ?? 0) + 1 })
          }
          continue
        }
        const period = slots[0].period, key = slotKey(date, group.name, period)
        const keySubject = courseOf(group, lesson.label)
        const subject = labels.get(keyOf(group.name, keySubject)) === null ? '' : keySubject
        if (!rows.has(key)) rows.set(key, { date, group: group.name, period, planned: '', kind: '', entries: [] })
        rows.get(key)!.entries.push({ subject, cancelled: lesson.state === 'cancelled', exchange, record: recordKey(lesson, view) })
      }
    }
  }
  function finish(): Ledger {
    const slots: LedgerSlot[] = []
    for (const [key, { entries, kind, ...item }] of rows) {
      const matched = matchSlot(item.planned, kind, entries)
      if (matched.state === '집계 제외') continue
      const actual = labels.get(keyOf(item.group, matched.actual)) ?? matched.actual
      slots.push({ ...item, ...matched, original: register.beforeApproval?.get(key)?.[5] ?? before.get(key) ?? '', actual })
    }
    slots.sort((a,b) => a.date.localeCompare(b.date) || order.compare(a.group,b.group) || a.period - b.period)
    return { slots, gaps: [...gaps.values()], exclusions, coverageEnd: register.coverageEnd }
  }
  return { include, finish }
}

// 'scheduled'는 실시 기록을 저장해도 바뀌지 않는다. 끝난 수업만 명시적으로 최신 원장을 조회한다.
function recordKey(lesson: OperationLesson, view: OperationsView): RecordKey | undefined {
  if (lesson.time.endsAt > view.asOf) return
  return { id: lesson.id, version: lesson.version, ...lesson.time, zone: view.timeZone }
}

export const changed = (s: LedgerSlot) => s.original !== s.planned || s.result === '미실시' ||
  s.state === '고사 운영 충돌' || s.state === '교과 차이' || s.state === '취소' || s.state === '학급표 없음'
export const uncertain = (s: LedgerSlot) => ['운영 미확인','중복 배치','교과 미확인','고사 과목 미확인','고사 운영 충돌'].includes(s.state) || s.result === '재확인'
export const includesSubject = (s: LedgerSlot, subject: string) => !subject || [s.original, s.planned, s.actual].includes(subject)
export function withOutcomes(ledger: Ledger, outcomes: ReadonlyMap<string, RecordCheck | null>): Ledger {
  const labels = { completed: '실시', needs_review: '재확인', not_performed: '미실시' } as const
  return { ...ledger, slots: ledger.slots.map(s => {
    if (!s.record || !outcomes.has(s.record.id)) return s
    const entry = outcomes.get(s.record.id)
    const result = entry ? labels[entry.outcome] : '미기록'
    if (s.state === '고사 인정' || s.examReason === '미실시' || s.examReason === '재확인') {
      const examReason = result === '미실시' || result === '재확인' ? result : undefined
      return { ...s, state: examReason ? '고사 운영 충돌' : '고사 인정', examReason, result, corrected: !!entry?.corrected }
    }
    return { ...s, result, corrected: !!entry?.corrected }
  }) }
}

export function summarizeLedger(slots: LedgerSlot[]) {
  type Count = { group: string; subject: string; original: number; planned: number; exams: number; operational: number
    completed: number; missed: number; unknown: number; future: number }
  const totals = new Map<string, Count>()
  function item(group: string, subject: string) {
    const key = keyOf(group, subject)
    if (!totals.has(key)) totals.set(key, { group, subject, original: 0, planned: 0, exams: 0, operational: 0, completed: 0, missed: 0, unknown: 0, future: 0 })
    return totals.get(key)!
  }
  for (const s of slots) {
    if (s.original) item(s.group, s.original).original++
    if (s.planned) {
      const count = item(s.group, s.planned)
      count.planned++
      if (s.state === '고사 인정') count.exams++
      else if (s.state === '고사 운영 충돌' || (!s.actual && s.state !== '취소')) count.unknown++
    }
    if (!s.actual) continue
    const count = item(s.group, s.actual)
    count.operational++
    if (s.result === '실시') count.completed++
    else if (s.result === '미실시') count.missed++
    else if (s.result === '예정') count.future++
    else count.unknown++
  }
  return [...totals.values()].sort((a,b) => order.compare(a.group,b.group) || order.compare(a.subject,b.subject))
}
