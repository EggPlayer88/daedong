import { isTimetableInternalId } from '../display-labels'
import { timetableLocalDate } from '../operations-calendar'
import type { ExchangeInput, OperationLesson } from '../operations-contracts'
import type { HoursReport, HoursRow } from './analysis'
import { createSwapLookup, type ExcelAllocation } from './availability'
import type { AvailabilitySource } from './availability-source'
import { slotKey } from './comparison'
import { keyAt, type Edit } from './desk'
import { subjectKey } from './subject-aliases'

export type SwapStatus = 'confirmed' | 'reference' | 'blocked' | 'unknown'
export type SwapSide = {
  status: SwapStatus; reason: string; teacher: string; room: string
  lessonId?: string; version?: number
}
export type SwapCheck = {
  status: SwapStatus; reason: string; sides: SwapSide[]
  input?: Extract<ExchangeInput, { kind:'swap' }>
}

const key = (r: HoursRow) => slotKey(r[0], r[2], r[3])
const stop = (reason: string, status: 'unknown'|'blocked' = 'blocked'): SwapCheck => ({status, reason, sides:[]})
const label = (value?: string) => value && !isTimetableInternalId(value) ? value : ''
const permits = (from: OperationLesson, to: OperationLesson) =>
  from.allowedTargets.some(t => t.startsAt === to.time.startsAt && t.endsAt === to.time.endsAt)

// 교환 방향별로 도착 교시의 원 수업만 제외한다. 두 방향의 새 담당·공간을 각 출발 수업과도
// 대조해야 한다. 나이스의 과목명만 같고 운영표에서 다른 교사가 대강 중일 수 있다.
export function createSwapChecker(days: AvailabilitySource, report: HoursReport, excel?: ExcelAllocation) {
  const lookup = createSwapLookup(days, report, excel)
  const rows = new Map(report.rows.map(r => [key(r), r]))
  const closed = new Set(report.rows.filter(r => r[6] === '휴업·방학').map(r => r[0] + '/' + r[2]))
  const asOf = new Map<string, string>()
  const move = (a: HoursRow, b: HoursRow) =>
    lookup({date:b[0], className:b[2], period:b[3], from:b[5], to:a[5]}, {date:a[0], period:a[3]})

  function side(from: HoursRow, to: HoursRow): SwapSide {
    const target = move(from, to)
    const original = move(to, from)
    const source = 'item' in original && original.item.source
    const result: SwapSide = {status:'unknown', reason:'', teacher:'교사 확인 필요', room:'교실 확인 필요'}
    if (source) {
      result.teacher = source.lesson.teachers.map(t => label(t.name)).filter(Boolean).join(' · ') || result.teacher
      result.room = source.lesson.roomNames.map(label).filter(Boolean).join(' · ') || result.room
    }
    if ('status' in target) return {...result, status:target.status === 'conflict' ? 'blocked' : 'unknown', reason:target.reason}
    const {item, review, weeklyFull} = target
    const day = days.get(to[0])!
    if (!source) {
      const teacher = item.plan.teachers.find(t => t.id === item.target.teacherId)
      result.teacher = label(teacher?.name) || result.teacher
      result.room = item.rooms.map(r => label(r.label)).filter(Boolean).join(' · ') || result.room
    }
    if (review.status === 'conflict') return {...result,status:'blocked',reason:review.reason}
    if ('item' in original && item.plan.id !== original.item.plan.id) return {...result,reason:'기본표 적용 기간이 다릅니다.'}
    if (weeklyFull) return {...result,status:'blocked',reason:'기본표에서 교실 사용이 겹칩니다.'}
    if (source && days.get(from[0])?.exchangeRules?.[source.lesson.id]?.locked) {
      return {...result,status:'blocked',reason:'고정 수업이거나 편성 기준을 확인해야 하는 수업입니다.'}
    }
    if (source && item.source && !permits(source.lesson, item.source.lesson)) {
      return {...result,status:'blocked',reason:'운영표에서 허용되지 않은 교시입니다.'}
    }
    if (!day.asOf || !Number.isFinite(Date.parse(day.asOf))) return {...result,reason:'운영표 조회 시점을 확인해 주세요.'}
    if (day.weeklyOnly && !day.complete && !day.lessons.length && day.references?.length === 0) {
      if (!asOf.has(to[0])) asOf.set(to[0], timetableLocalDate(day.asOf, day.roster.timeZone))
      if (to[0] <= asOf.get(to[0])!) return {...result,reason:'당일 운영표를 확인해 주세요.'}
      if (!item.weeklyRooms) return {...result,reason:excel ? '엑셀 배정과 기본표를 대조해 주세요.' : '기본표 배정을 확인해 주세요.'}
      return {...result,status:'reference',reason:item.teachers ? '기본표·엑셀 대조' : '기본표 기준'}
    }
    if (!source || !item.source || review.status !== 'available') {
      return {...result,reason:review.reason || '상대 교시의 운영표를 확인해 주세요.'}
    }
    if (source.lesson.teachers.length !== 1 || source.lesson.teachers[0].id !== item.member ||
        source.rooms.length !== item.rooms.length || item.rooms.some(r => !source.rooms.includes(r.id)) ||
        source.groups[0] !== item.source.groups[0]) {
      return {...result,reason:'운영표의 담당·교실이 기본표와 다릅니다.'}
    }
    return {...result, status:'confirmed',reason:'교사·교실 가능', lessonId:source.lesson.id, version:source.lesson.version}
  }

  return function check(first: HoursRow, second: HoursRow, staged: readonly Edit[] = []): SwapCheck {
    try {
      if (first[2] !== second[2] || first[1] !== second[1]) return stop('같은 학기·학급 안에서 선택해 주세요.')
      if (key(first) === key(second) || subjectKey(first[5]) === subjectKey(second[5])) return stop('서로 다른 과목을 선택해 주세요.')
      for (const row of [first, second]) {
        const before = rows.get(key(row))
        if (closed.has(row[0] + '/' + row[2]) || row[6] !== '수업·활동' || before && before[6] !== '수업·활동') {
          return stop('고사·휴업·행사 교시는 교환할 수 없습니다.')
        }
        if (row[0] < report.today) return stop('지난 수업은 교환할 수 없습니다.')
      }
      for (const row of [first, second]) {
        const before = rows.get(key(row))
        if (staged.some(e => keyAt(e) === key(row) || e[0] === row[0] && e[1] !== row[2])) {
          return stop('편집 중인 배정과 함께 교사·교실을 다시 확인해 주세요.', 'unknown')
        }
        if (!before || before[1] !== row[1] || before[4] !== row[4] || before[5] !== row[5]) {
          return stop('시수에 반영된 수업과 다릅니다.', 'unknown')
        }
      }
      const sides = [side(first, second), side(second, first)]
      for (const status of ['blocked','unknown','reference'] as const) {
        const found = sides.find(s => s.status === status)
        if (found) return {status,reason:found.reason,sides}
      }
      const a = days.get(first[0])!, b = days.get(second[0])!
      const x = a.lessons.find(l => l.id === sides[0].lessonId)!
      const y = b.lessons.find(l => l.id === sides[1].lessonId)!
      if (x.id === y.id || x.time.startsAt < y.time.endsAt && y.time.startsAt < x.time.endsAt ||
          Date.parse(x.time.endsAt) - Date.parse(x.time.startsAt) !== Date.parse(y.time.endsAt) - Date.parse(y.time.startsAt)) {
        return {status:'blocked', reason:'교시가 겹치거나 수업 길이가 다릅니다.',sides}
      }
      if (a.asOf !== b.asOf || a.basis?.id !== b.basis?.id || a.basis?.revision !== b.basis?.revision ||
          a.basis?.sourceFingerprint !== b.basis?.sourceFingerprint) {
        return {status:'unknown',reason:'운영표와 편성 기준을 다시 불러와 주세요.',sides}
      }
      if (!x.canRequest && !y.canRequest) return {status:'reference', reason:'담당 교사만 교환을 요청할 수 있습니다.',sides}
      const [own, other] = x.canRequest ? [x,y] : [y,x]
      return {
        status:'confirmed',reason:'교사·교실 가능',sides,
        input:{kind:'swap',lessonId:own.id,expectedVersion:own.version,otherLessonId:other.id,otherExpectedVersion:other.version,
          reason:`${first[2]} ${first[0]} ${first[3]}교시 ↔ ${second[0]} ${second[3]}교시 교환`},
      }
    } catch {
      return stop('교사·교실 자료를 다시 확인해 주세요.', 'unknown')
    }
  }
}
