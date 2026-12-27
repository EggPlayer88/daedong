import { canonical } from '../services/service-values'
import { localPlan, type Plan, type SavedPlan } from './contracts'

const sorted = <T>(rows: T[], key: (row: T) => string) => [...rows].sort((a, b) => key(a).localeCompare(key(b)))
const identities = (p: Plan) => ({
  teachers: sorted(p.teachers, r => r.id), classes: sorted(p.classes, r => r.id),
  courses: sorted(p.courses, r => r.id), homerooms: sorted(p.homerooms, r => r.classId),
})

// 포함 시작일과 제외 종료일이 자르는 두 주만 검산한다. 휴업은 날짜별 연결에서 따로 처리한다.
function boundaryProblems(old: Plan, next: Plan): string[] {
  const oneDay = 86400000
  const first = Date.parse(next.from), end = Date.parse(next.until)
  const monday = (day: number) => day - ((new Date(day).getUTCDay() + 6) % 7) * oneDay
  const firstWeek = monday(first), lastWeek = monday(end - oneDay)
  const classes = new Map(old.classes.map(c => [c.id, c.name]))
  const issues: string[] = []
  for (const week of new Set([firstWeek, lastWeek])) {
    const from = Math.max(week, first), until = Math.min(end, week + 7 * oneDay)
    if (until - from === 7 * oneDay) continue
    const count = (p: Plan) => {
      const dates = new Map(p.slots.map(s => [s.id, week + (s.day - 1) * oneDay]))
      const totals = new Map<string, number>()
      for (const l of p.lessons) {
        const day = dates.get(l.slotId)!
        if (day >= from && day < until) totals.set(l.courseId, (totals.get(l.courseId) ?? 0) + 1)
      }
      return totals
    }
    const before = count(old), after = count(next)
    const date = (at: number) => new Date(at).toISOString().slice(0, 10)
    const changes = old.courses.flatMap(c => {
      const a = before.get(c.id) ?? 0, b = after.get(c.id) ?? 0
      if (a === b) return []
      return [`${classes.get(c.classId)} ${c.subject}(${c.name}) ${a}→${b}교시 (${b > a ? '+' : ''}${b - a})`]
    })
    if (changes.length) {
      const rest = changes.length > 6 ? ` 외 ${changes.length - 6}건` : ''
      issues.push(`${week === firstWeek ? '전환' : '마지막'} 주 ${date(from)}~${date(until - oneDay)} 배정이 달라집니다. ${changes.slice(0, 6).join(' · ')}${rest}. 적용일 또는 교시 배치를 조정해 주세요.`)
    }
  }
  return issues
}

// 서버 검증을 대신하지 않는다. 입력 단계에서 기존 배정 변경과 날짜 실수를 먼저 알려 준다.
export function transitionProblems(previous: SavedPlan | undefined, next: Plan, today: string): string[] {
  if (!previous || previous.state !== 'published') return ['전환할 기존 확정 기본표를 선택하세요.']
  const old = previous.plan, result: string[] = []
  try { localPlan(next); localPlan(old) } catch { return ['기본표 입력과 적용 기간을 확인하세요.'] }
  if (next.id === old.id) result.push('기존 확정표를 복사해 새 기본표로 준비하세요.')
  if (next.termId !== old.termId || next.until !== old.until) result.push('같은 학기와 기존 종료일을 유지해 주세요.')
  if (next.from <= today || next.from <= old.from || next.from >= old.until) result.push('내일 이후이며 기존 기본표 기간 안인 적용일을 선택하세요.')
  if (canonical(identities(next)) !== canonical(identities(old))) result.push('전환에서는 교사·학급·담임·수업·주당 시수를 유지합니다. 기존 배정과 달라진 항목을 확인하세요.')
  if (!result.length) result.push(...boundaryProblems(old, next))
  return result
}

export function prepareTransition(previous: SavedPlan, id: string, effectiveFrom: string, today: string): Plan {
  const next = structuredClone({ ...previous.plan, id, from: effectiveFrom })
  const problems = transitionProblems(previous, next, today)
  if (problems.length) throw new Error(problems[0])
  return next
}
