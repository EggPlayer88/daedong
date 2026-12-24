import type { CalendarEvent, Membership } from '../contracts'
import { activeAt, canRead, matchesAudience, recommendationReason } from '../domain'
import { addDays } from '../calendar/presentation'
import { eventResponse } from '../calendar/event-response'
import { recoveryScope } from '../services/recovery-scope'
import { taskListResponse } from '../tasks/validation'
import { isOpenTask } from '../tasks/presentation'
import { goalPlanCandidate } from './goal-plan'

export interface UpcomingContext {
  member: Membership
  members: Membership[]
  date: string
}

export interface UpcomingItem {
  kind: 'task' | 'calendar'
  item: { id: string; title: string; version: number }
  day: string
  daysLeft: number
  reason: string
  action: string
  preparation?: { prompt: string; updatedAt: string; scope: string; date: string; authorId: string }
}

export interface UpcomingResult {
  items: UpcomingItem[]
  unavailable: ('할 일' | '일정')[]
}

// 오늘부터 14일. 기한이 이미 지났거나 없는 업무는 별도의 지연 업무 조회에서 다룬다.
export const upcomingEnd = (date: string) => addDays(date, 13)
const compact = (value: string) => value.replace(/\s/g, '')

function relatedTo(event: CalendarEvent, member: Membership, date: string) {
  if (!canRead(event, member, date) || !activeAt(member, event.startDate) || !recommendationReason(event, member, date)) return
  if (event.authorMemberId === member.id) return '내가 등록한 일정'
  const { audience } = event
  if (audience.all) return '전체 교사 일정'
  if (audience.includeMemberIds.includes(member.id)) return '직접 지정된 일정'
  // 여러 조건을 모두 충족한 그룹 하나만 표시한다. 공개 범위만으로 담당 여부를 추정하지 않는다.
  const group = audience.groups.find(row => matchesAudience({ ...audience, groups: [row] }, member, event.startDate))
  if (!group) return
  const labels = [group.departmentIds.length && '부서', group.gradeIds.length && '학년', group.subjectIds.length && '교과']
  return '내 ' + labels.filter(Boolean).join('·') + ' 일정'
}

// 학교 일정에 실제로 반영된 행사 제목만 받는다. 원문·대상·날짜는 요청에 옮기지 않는다.
function namedEvent(event: CalendarEvent, date: string) {
  if (event.visibility !== 'school' || event.startDate <= date || !/^[가-힣1-9 ]+$/.test(event.title)) return
  const suffix = ' 서류와 준비물 확인해줘'
  const parsed = goalPlanCandidate(event.title + suffix, date)
  if (!parsed || !('goal' in parsed) || !parsed.hasCheck || parsed.parts.length !== 2 ||
      compact(parsed.goal) !== compact(event.title)) return
  return { prompt: parsed.goal + suffix, task: compact(parsed.goal + ' 준비 사항 확인') }
}

export function upcomingWork({ member, members, date }: UpcomingContext, rawTasks: unknown, rawCalendar: unknown): UpcomingResult {
  const items: UpcomingItem[] = [], unavailable: UpcomingResult['unavailable'] = []
  if (!member || !activeAt(member, date)) return { items, unavailable: ['할 일', '일정'] }
  const end = upcomingEnd(date)
  const daysLeft = (day: string) => (Date.parse(day) - Date.parse(date)) / 86400000
  const known = new Set<string>()
  try {
    const tasks = taskListResponse(rawTasks, { schoolId: member.schoolId, memberId: member.id })
    for (const task of tasks) {
      const { id, title, version, status, dueDate } = task
      if (status !== 'cancelled' && (!dueDate || dueDate >= date)) known.add(compact(title))
      if (!dueDate || dueDate < date || dueDate > end || !activeAt(member, dueDate) || !isOpenTask(task)) continue
      items.push({ kind: 'task', item: { id, title, version }, day: dueDate, daysLeft: daysLeft(dueDate),
        reason: '내 할 일 마감', action: status === 'waiting' ? '대기 사유 확인' : status === 'doing' ? '진행 상황 확인' : '할 일 확인' })
    }
  } catch { unavailable.push('할 일') }
  try {
    if (!Array.isArray(rawCalendar)) throw new Error()
    const events = rawCalendar.map(raw => eventResponse(raw, member.schoolId, members))
    if (new Set(events.map(event => event.id)).size !== events.length) throw new Error()
    const rows: UpcomingItem[] = []
    for (const event of events) {
      const { id, title, version, startDate, updatedAt } = event
      if (event.status === 'cancelled' || startDate < date || startDate > end) continue
      const reason = relatedTo(event, member, date)
      if (!reason) continue
      const goal = namedEvent(event, date)
      const preparation = !unavailable.length && goal && !known.has(goal.task)
        ? { prompt: goal.prompt, updatedAt, scope: recoveryScope(member), date, authorId: event.authorMemberId } : undefined
      rows.push({ kind: 'calendar', item: { id, title, version }, day: startDate, daysLeft: daysLeft(startDate),
        reason, action: '일정 확인', preparation })
    }
    items.push(...rows)
  } catch { unavailable.push('일정') }
  // 같은 날짜는 개인 마감, 관련 일정, 전체 교사 순서로 본다. 같은 제목의 서로 다른 원본은 합치지 않는다.
  const order = (entry: UpcomingItem) => entry.kind === 'task' ? 0 : entry.reason === '전체 교사 일정' ? 2 : 1
  items.sort((a, b) => a.daysLeft - b.daysLeft || order(a) - order(b) || a.item.title.localeCompare(b.item.title, 'ko') ||
    a.item.id.localeCompare(b.item.id))
  return { items, unavailable }
}

// 행사·대상·판이 바뀌거나 같은 준비 업무가 새로 생겼다면 연계를 멈춘다.
export function verifiedPreparation(context: UpcomingContext, entry: UpcomingItem, tasks: unknown, rawEvent: unknown) {
  if (entry.kind !== 'calendar' || !entry.preparation || entry.preparation.date !== context.date ||
      entry.preparation.scope !== recoveryScope(context.member)) return
  const [current] = upcomingWork(context, tasks, [rawEvent]).items.filter(row => row.kind === 'calendar')
  if (current?.preparation && current.item.id === entry.item.id && current.item.version === entry.item.version &&
      current.item.title === entry.item.title && current.day === entry.day && current.reason === entry.reason &&
      current.preparation.authorId === entry.preparation.authorId && current.preparation.updatedAt === entry.preparation.updatedAt &&
      current.preparation.prompt === entry.preparation.prompt)
    return current.preparation.prompt
}
