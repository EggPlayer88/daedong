import { timetableLocalDate, timetableWeekStart } from './operations-calendar'
import type { ExchangeRequestView, ExchangeRules, OperationLesson, OperationsView } from './operations-contracts'

export const CHAIN_MIN = 3
export const CHAIN_MAX = 4

// 후보 하나마다 같은 교시의 학교 날짜를 다시 계산하지 않는다. 소속·교사·수업 정보는 보관하지 않는다.
const dates = new Map<string, string>()
function schoolDate(at: string, zone: string) {
  const key = zone + '/' + at
  const saved = dates.get(key)
  if (saved) return saved
  const date = timetableLocalDate(at, zone)
  if (dates.size >= 256) dates.clear()
  dates.set(key, date)
  return date
}

/** 부분 선택에서는 마지막 교시가 첫 자리로 갈 수 있는지 아직 검사하지 않는다.
 *  승인 가능 여부·학급 ID·다른 수업과의 충돌은 서버가 원본으로 재검사한다. */
export function isChainSequence(lessons: readonly OperationLesson[], timeZone: string, complete = true, rules?: ExchangeRules): boolean {
  if (lessons.length < (complete ? CHAIN_MIN : 1) || lessons.length > CHAIN_MAX) return false
  const first = lessons[0]
  const duration = Date.parse(first.time.endsAt) - Date.parse(first.time.startsAt)
  if (!(duration > 0)) return false
  for (const [i, lesson] of lessons.entries()) {
    if (rules && (!rules[lesson.id]?.scope || rules[lesson.id].locked || rules[lesson.id].scope !== rules[first.id]?.scope)) return false
    if (lesson.state !== 'scheduled' || lesson.teachers.length !== 1 ||
        lesson.groupNames.length !== 1 || lesson.groupNames[0] !== first.groupNames[0]) return false
    const { startsAt, endsAt } = lesson.time
    if (Date.parse(endsAt) - Date.parse(startsAt) !== duration) return false
    if (lessons.slice(0, i).some(other => other.id === lesson.id || other.teachers[0].id === lesson.teachers[0].id ||
        other.time.startsAt < endsAt && startsAt < other.time.endsAt)) return false
    if (complete || i < lessons.length - 1) {
      const target = lessons[(i + 1) % lessons.length].time
      if (!lesson.allowedTargets.some(t => t.startsAt === target.startsAt && t.endsAt === target.endsAt)) return false
    }
  }
  const week = timetableWeekStart(schoolDate(first.time.startsAt, timeZone))
  return lessons.every(({ time }) => {
    const day = schoolDate(time.startsAt, timeZone)
    return timetableWeekStart(day) === week && schoolDate(new Date(Date.parse(time.endsAt) - 1).toISOString(), timeZone) === day
  })
}

/** 동의 후 재편성된 수업을 구별한다. 현재 조회 범위 밖의 수업은 서버가 승인 직전에 다시 검사한다. */
export function exchangeRestriction(request: ExchangeRequestView, view: OperationsView) {
  if (!view.exchangeRules) return
  let scope: string | undefined
  for (const { before, after } of request.changes) {
    const lesson = view.lessons.find(row => row.id === after.id)
    if (!lesson) continue
    const rule = view.exchangeRules[lesson.id]
    if (!rule || rule.locked) return '고정 수업이 있거나 편성 기준을 확인해야 합니다.'
    if (lesson.version !== before?.version || lesson.state !== 'scheduled' ||
        !lesson.allowedTargets.some(t => t.startsAt === after.time.startsAt && t.endsAt === after.time.endsAt)) {
      return '수업 판이나 이동할 수 있는 교시가 달라졌습니다.'
    }
    if (request.kind === 'chain' && scope && rule.scope !== scope) return '함께 확정한 같은 학급의 수업만 연쇄 교환할 수 있습니다.'
    scope = rule.scope
  }
}
