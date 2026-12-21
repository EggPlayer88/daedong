import { createSupabaseConnection } from '../connection/supabase-connection'
import type { Membership } from '../contracts'
import { activeAt } from '../domain'
import { identifier } from '../services/service-values'
import { exchangeAttention, exchangeDeadline } from '../timetable/exchange-inbox'
import limits from '../timetable/operations-api-limits.json'
import { timetableDateOffset, timetableLocalDate } from '../timetable/operations-calendar'
import type { OperationsView } from '../timetable/operations-contracts'
import { createTimetableOperationsServer } from '../timetable/operations-server'
import type { TimetableAccess } from './TimetableSession'

type Choice = { requestId: string; date: string; expires: number }
type Target = Choice & TimetableAccess

// 원문·신청자·전체 시간표는 홈에 보관하지 않는다. 내 응답이 필요한 건 중 가장 먼저 닫히는 건을 연다.
export function consentChoices(view: OperationsView, memberId: string) {
  const choices: Choice[] = []
  for (const request of view.requests) {
    if (!exchangeAttention(request, Date.parse(view.asOf)).consent) continue
    const dates = request.changes.flatMap(({ before, after }) =>
      before?.teachers.some(teacher => teacher.id === memberId)
        ? [before.time.startsAt, after.time.startsAt].map(at => timetableLocalDate(at, view.timeZone))
        : [],
    )
    const date = dates.find(day => day >= view.from && day < view.until)
    if (date) choices.push({ requestId: request.id, date, expires: Date.parse(request.expiresAt) })
  }
  return choices.sort((a, b) => a.expires - b.expires || a.requestId.localeCompare(b.requestId))
}

export function consentNotice(choices: Choice[], access: TimetableAccess, now: number) {
  const waiting = choices.filter(row => row.expires > now)
  const first = waiting[0]
  return {
    days: limits.listDays, count: waiting.length,
    deadline: first && exchangeDeadline(first.expires, now),
    target: first && { ...access, ...first },
  }
}

// 교환 화면과 같은 계정·학교·재직 및 응답 검사를 거친다. 조회 기간은 학교의 서버 기준일에서 시작한다.
export async function loadConsentChoices(access: TimetableAccess, current: () => boolean,
  connection = createSupabaseConnection(undefined, { timetableExchange: true })) {
  const context = await connection.loadContext(access.schoolId)
  const member = context.memberships[0]
  if (!current() || context.schools.length !== 1 || context.schools[0].id !== access.schoolId ||
    context.memberships.length !== 1 || member.id !== access.memberId || member.schoolId !== access.schoolId ||
    member.userId !== access.userId || member.role !== 'teacher' || !activeAt(member, context.basisDate)) return
  const identity = await connection.getIdentity()
  if (!current() || !identity?.approved || identity.userId !== access.userId || identity.profile?.role !== 'teacher') return
  const from = context.basisDate, until = timetableDateOffset(from, limits.listDays)
  const view = await createTimetableOperationsServer(connection).get(member.id, from, until)
  if (!current() || timetableLocalDate(view.asOf, view.timeZone) !== from) return
  return consentChoices(view, member.id)
}

// 이동 정보는 권한이 아니다. 현재 소속과 기간이 같을 때만 넘기고 실제 요청은 열린 화면에서 다시 찾는다.
export function consentDestination(value: unknown, member: Membership, basisDate: string, now = Date.now()) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const target = value as Partial<Target>
  if (target.userId !== member.userId || target.schoolId !== member.schoolId || target.memberId !== member.id ||
    typeof target.date !== 'string' || typeof target.expires !== 'number' || !Number.isFinite(target.expires) || target.expires <= now) return
  try {
    const initialDate = timetableDateOffset(target.date, 0)
    if (initialDate < basisDate || initialDate >= timetableDateOffset(basisDate, limits.listDays)) return
    return { initialDate, initialRequestId: identifier(target.requestId) }
  } catch { return }
}
