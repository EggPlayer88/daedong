import type { CalendarEvent, Membership } from '../contracts'
import { activeAt, canRead } from '../domain'
import type { CollectionRequest } from '../workflows/types'
import type { CollectionServer } from '../collections/contracts'
import type { CollectionOperationsServer, CollectionOperationsState } from '../collections/operations'
import { buildAssistantCalendarDraft } from '../calendar/assistant-draft'
import { normalizeTaskInput } from '../tasks/validation'
import type { MessageWorkDraft } from './message-work'
import type { PersonalTask, TaskAdapter } from '../tasks/contracts'

// 연결에는 화면에서 확인한 제목과 날짜만 사용한다. 원문·제출자·대상·파일은 옮기지 않는다.
export type WorkOrigin = { id: string; schoolId: string; version: number; title: string; day: string } & (
  | { kind: 'calendar' }
  | { kind: 'tasks' }
  | { kind: 'collections'; operationVersion: number }
)
export type WorkTarget = 'calendar' | 'tasks'
export interface OriginReaders {
  tasks: Pick<TaskAdapter, 'get'>
  calendar: { get(memberId: string, id: string): Promise<CalendarEvent> }
  collections: Pick<CollectionServer, 'detail'>
  operations: Pick<CollectionOperationsServer, 'get'>
}
function validDay(value: string) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000') &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value
}
function validOrigin(item: CollectionRequest | CalendarEvent | PersonalTask, member: Membership, today: string) {
  return item && item.schoolId === member.schoolId && validDay(today) && activeAt(member, today) &&
    typeof item.id === 'string' && item.id.trim() && Number.isSafeInteger(item.version) && item.version > 0 &&
    typeof item.title === 'string' && item.title.trim() && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(item.title)
}

export function taskOrigin(task: PersonalTask, member: Membership, today: string): WorkOrigin | undefined {
  if (!validOrigin(task, member, today) || task.ownerMemberId !== member.id ||
    !['todo', 'doing', 'waiting'].includes(task.status) || !validDay(task.dueDate) || task.dueDate < today) return
  return { kind: 'tasks', schoolId: task.schoolId, id: task.id, version: task.version,
    title: task.title, day: task.dueDate }
}

export function collectionOrigin(request: CollectionRequest, state: CollectionOperationsState | undefined,
  member: Membership, today: string): WorkOrigin | undefined {
  if (!validOrigin(request, member, today) || request.status !== 'published' ||
      !state || state.requestId !== request.id || state.phase !== 'open' ||
      !Number.isSafeInteger(state.version) || state.version < 1 || request.dueDate !== state.dueDate ||
      !validDay(request.dueDate) || request.dueDate < today) return
  return { kind: 'collections', schoolId: request.schoolId, id: request.id, version: request.version,
    title: request.title, day: request.dueDate, operationVersion: state.version }
}

export function eventOrigin(event: CalendarEvent, member: Membership, today: string): WorkOrigin | undefined {
  if (!validOrigin(event, member, today) || !validDay(event.startDate) ||
      (event.status !== undefined && event.status !== 'active') || !canRead(event, member, today)) return
  return { kind: 'calendar', schoolId: event.schoolId, id: event.id, version: event.version,
    title: event.title, day: event.startDate }
}

// 세션 안의 복귀·결과 표시는 같은 원본과 판에만 연결한다. 식별자를 URL이나 브라우저 저장소에 넣지 않는다.
export function originKey(item: WorkOrigin) {
  return JSON.stringify([item.kind, item.schoolId, item.id, item.version, item.day,
    item.kind === 'collections' ? item.operationVersion : null])
}

export async function verifyOrigin(item: WorkOrigin, member: Membership, today: string, readers: OriginReaders) {
  if (item.schoolId !== member.schoolId || !activeAt(member, today)) return false
  let latest: WorkOrigin | undefined
  if (item.kind === 'collections') {
    const [detail, state] = await Promise.all([
      readers.collections.detail(member.id, item.id), readers.operations.get(member.id, item.id),
    ])
    latest = collectionOrigin(detail.request, state, member, today)
  } else if (item.kind === 'tasks') {
    latest = taskOrigin(await readers.tasks.get(member.id, item.id), member, today)
  } else {
    latest = eventOrigin(await readers.calendar.get(member.id, item.id), member, today)
  }
  return Boolean(latest && originKey(latest) === originKey(item) && latest.title === item.title)
}

export function followupDraft(item: WorkOrigin, target: WorkTarget, member: Membership,
  today: string, key: string): MessageWorkDraft {
  if (item.schoolId !== member.schoolId || !activeAt(member, today) || !validDay(item.day) ||
      (item.kind !== 'calendar' && item.day < today)) throw Error('원본을 다시 확인해 주세요.')
  const scope = { schoolId: member.schoolId, memberId: member.id }
  if (target === 'tasks') {
    if (item.kind === 'tasks') throw Error('연결할 업무를 확인해 주세요.')
    // 지난 행사의 후속 업무에는 지난 날짜를 기한으로 넣지 않는다.
    const input = normalizeTaskInput({ title: item.title, notes: '', dueDate: item.day >= today ? item.day : '' })
    return { destination: target, clipped: false, request: { ...scope, key, basisDate: today, input } }
  }
  if ((item.kind !== 'collections' && item.kind !== 'tasks') || target !== 'calendar') throw Error('연결할 업무를 확인해 주세요.')
  const title = /마감$/.test(item.title.trim()) ? item.title.trim() : item.title.trim() + ' 마감'
  const chars = Array.from(title)
  const draft = buildAssistantCalendarDraft({ title: chars.length <= 100 ? title : chars.slice(0, 96).join('') + '… 마감',
    date: item.day, allDay: true, startTime: null, endTime: null }, member, today)
  return { destination: target, clipped: chars.length > 100, request: { ...scope, id: key, draft,
    origin: item.kind === 'tasks' ? 'task' : 'collection' } }
}
