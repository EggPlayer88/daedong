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

export const CHAIN_WEEK_REQUIRED = '연쇄 교환 수업이 모두 보이도록 해당 주 전체를 다시 조회해 주세요.'

/** 연쇄 요청은 서버가 신청 당시의 허용 목록까지 다시 구성한다. 일반 이동·맞교환은 목적지만 대조한다. */
export function exchangeRestriction(request: ExchangeRequestView, view: OperationsView) {
  const chain = request.kind === 'chain'
  if (!view.exchangeRules && !chain) return
  let scope: string | undefined
  let incomplete = false
  for (const { before, after } of request.changes) {
    const lesson = view.lessons.find(row => row.id === after.id)
    if (!lesson) {
      if (chain && view.exchangeRules) incomplete = true
      continue
    }
    const rule = view.exchangeRules?.[lesson.id]
    if (view.exchangeRules && (!rule || rule.locked)) return '고정 수업이 있거나 편성 기준을 확인해야 합니다.'
    if (!before || lesson.version !== before.version || lesson.state !== 'scheduled' ||
        !lesson.allowedTargets.some(t => t.startsAt === after.time.startsAt && t.endsAt === after.time.endsAt)) {
      return '수업 판이나 이동할 수 있는 교시가 달라졌습니다.'
    }
    if (!chain) continue
    if (scope && rule?.scope !== scope) return '함께 확정한 같은 학급의 수업만 연쇄 교환할 수 있습니다.'
    scope = rule?.scope
    // TC1은 배열 순서까지 검증한다. 선택한 이동처가 남아 있어도 다른 후보가 달라지면 다시 동의를 받는다.
    if (before.allowedTargets.length !== lesson.allowedTargets.length || before.allowedTargets.some((time, index) =>
      time.startsAt !== lesson.allowedTargets[index].startsAt || time.endsAt !== lesson.allowedTargets[index].endsAt)) {
      return '신청할 때와 연쇄 교환에 허용된 교시 목록이 달라졌습니다. 선택하지 않은 교시가 바뀌어도 다시 동의해야 합니다.'
    }
  }
  if (incomplete) return CHAIN_WEEK_REQUIRED
}
