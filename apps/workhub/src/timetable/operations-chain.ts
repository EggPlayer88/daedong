import { timetableLocalDate, timetableWeekStart } from './operations-calendar'
import type { OperationLesson } from './operations-contracts'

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
export function isChainSequence(lessons: readonly OperationLesson[], timeZone: string, complete = true): boolean {
  if (lessons.length < (complete ? CHAIN_MIN : 1) || lessons.length > CHAIN_MAX) return false
  const first = lessons[0]
  const duration = Date.parse(first.time.endsAt) - Date.parse(first.time.startsAt)
  if (!(duration > 0)) return false
  for (const [i, lesson] of lessons.entries()) {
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
