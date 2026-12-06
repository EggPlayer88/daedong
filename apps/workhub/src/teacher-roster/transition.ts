import { canonical } from '../services/service-values'
import { localPlan, type Plan, type SavedPlan } from './contracts'

const sorted = <T>(rows: T[], key: (row: T) => string) => [...rows].sort((a, b) => key(a).localeCompare(key(b)))
const identities = (p: Plan) => ({
  teachers: sorted(p.teachers, r => r.id), classes: sorted(p.classes, r => r.id),
  courses: sorted(p.courses, r => r.id), homerooms: sorted(p.homerooms, r => r.classId),
})

// 서버 검증을 대신하지 않는다. 입력 단계에서 기존 배정 변경과 날짜 실수를 먼저 알려 준다.
export function transitionProblems(previous: SavedPlan | undefined, next: Plan, today: string): string[] {
  if (!previous || previous.state !== 'published') return ['전환할 기존 확정 기본표를 선택하세요.']
  const old = previous.plan, result: string[] = []
  try { localPlan(next); localPlan(old) } catch { return ['기본표 입력과 적용 기간을 확인하세요.'] }
  if (next.id === old.id) result.push('기존 확정표를 복사해 새 기본표로 준비하세요.')
  if (next.termId !== old.termId || next.until !== old.until) result.push('같은 학기와 기존 종료일을 유지해 주세요.')
  if (next.from <= today || next.from <= old.from || next.from >= old.until) result.push('내일 이후이며 기존 기본표 기간 안인 적용일을 선택하세요.')
  if (canonical(identities(next)) !== canonical(identities(old))) result.push('전환에서는 교사·학급·담임·수업·주당 시수를 유지합니다. 기존 배정과 달라진 항목을 확인하세요.')
  return result
}

export function prepareTransition(previous: SavedPlan, id: string, effectiveFrom: string, today: string): Plan {
  const next = structuredClone({ ...previous.plan, id, from: effectiveFrom })
  const problems = transitionProblems(previous, next, today)
  if (problems.length) throw new Error(problems[0])
  return next
}
