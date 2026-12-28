import type { CalendarEvent, Membership } from '../contracts'
import type { TaskAdapter, PersonalTask } from '../tasks/contracts'
import type { CollectionServer } from '../collections/contracts'
import type { CollectionRequest } from '../workflows/types'
import { collectionStateLabel } from '../collections/presentation'
import { isOpenTask, taskStatusLabels } from '../tasks/presentation'

export interface FollowupSources {
  store?: (member: Membership, event: CalendarEvent, change?: Pick<FollowupLink,'kind'|'id'> & {remove:boolean}) => Promise<FollowupLink[]|null>
  tasks: Pick<TaskAdapter, 'list' | 'get'>
  collections: Pick<CollectionServer, 'list' | 'statuses' | 'detail'>
}
type Kind = 'task' | 'collection'
export interface FollowupLink {
  kind: Kind
  id: string
  eventId: string
  start: string
  end: string
  cancelled: boolean
}
export interface FollowupItem {
  kind: Kind
  id: string
  title: string
  dueDate: string
  detail: string
  state: string
  open: boolean
}
export function linkToEvent(event: CalendarEvent, source: Pick<FollowupLink, 'kind' | 'id'>): FollowupLink {
  return { eventId: event.id, start: event.startDate, end: event.endDate,
    cancelled: event.status === 'cancelled', kind: source.kind, id: source.id }
}

const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86400000
export function dateWithDay(iso: string) {
  return iso ? iso + ' (' + '일월화수목금토'[new Date(iso + 'T00:00:00Z').getUTCDay()] + ')' : '기한 없음'
}

// 일정 연기와 주말을 알리되 실제 기한이나 담당자, 업무 상태는 건드리지 않는다.
export function reviewReason(event: CalendarEvent, link: FollowupLink, item: FollowupItem) {
  if (event.id !== link.eventId || link.id !== item.id || link.kind !== item.kind || !item.open) return ''
  if (event.status === 'cancelled') return '행사 취소 · 계속 진행할지 확인'
  if (link.cancelled) return '행사 재개 · 진행 여부와 기한 확인'
  const shift = days(link.start, event.startDate)
  if (!shift && event.endDate === link.end) return ''
  const reason = shift > 0 ? shift + '일 연기' : shift < 0 ? -shift + '일 앞당김' : '종료일 변경'
  return reason + ' · ' + (!item.dueDate ? '기한 미지정' : item.dueDate > event.startDate ? '행사 시작 뒤 기한' : '기한 유지 여부 확인')
}

function taskItem(task: PersonalTask, member: Membership): FollowupItem {
  if (task.schoolId !== member.schoolId || task.ownerMemberId !== member.id || !taskStatusLabels[task.status]) throw Error()
  return { kind: 'task', id: task.id, title: task.title, detail: task.notes.slice(0, 80), dueDate: task.dueDate, state: taskStatusLabels[task.status], open: isOpenTask(task) }
}
function collectionItem(row: CollectionRequest, member: Membership, date: string): FollowupItem {
  if (row.schoolId !== member.schoolId) throw Error()
  return { kind: 'collection', id: row.id, title: row.title, detail: row.instructions.slice(0, 80), dueDate: row.dueDate, state: collectionStateLabel(row.status, row.dueDate, date), open: true }
}
export async function choices(sources: FollowupSources, kind: Kind, member: Membership, date: string, cursor?: string) {
  if (kind === 'task') return { items: (await sources.tasks.list(member.id)).map(row => taskItem(row, member)), nextCursor: null }
  const page = await sources.collections.list(member.id, cursor)
  return { items: page.items.map(row => collectionItem(row, member, date)), nextCursor: page.nextCursor }
}

// 화면에 보이는 행사에 직접 연결한 원본만 순차 조회한다. 제출 내용·파일은 표시하거나 보관하지 않는다.
export async function readFollowups(sources: FollowupSources, links: FollowupLink[], member: Membership, date: string, live: () => boolean) {
  const result: (FollowupItem | null)[] = []
  for (const link of links) {
    if (!live()) return []
    try {
      if (link.kind === 'task') {
        const value = await sources.tasks.get(member.id, link.id)
        if (value.id !== link.id) throw Error()
        result.push(taskItem(value, member))
      } else {
        if (!sources.collections.statuses) throw Error()
        const { request } = await sources.collections.detail(member.id, link.id)
        if (!live()) return []
        const item = collectionItem(request, member, date)
        if (item.id !== link.id) throw Error()
        const status = await sources.collections.statuses(member.id, [link.id])
        const current = status.items[0]
        if (status.today !== date || current?.requestId !== link.id || current.version !== request.version ||
          current.status !== request.status || current.dueDate !== request.dueDate) throw Error()
        result.push({ ...item, state: collectionStateLabel(current.status, current.dueDate, date, current.phase),
          open: current.phase === 'open' })
      }
    } catch { result.push(null) }
  }
  return result
}
