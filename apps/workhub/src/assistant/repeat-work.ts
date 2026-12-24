import type { Membership } from '../contracts'
import { activeAt } from '../domain'
import type { CollectionServer } from '../collections/contracts'
import { collectionList } from '../collections/validation'
import { validCollectionComposeText } from '../collections/compose-text'
import type { TaskAdapter } from '../tasks/contracts'
import { normalizeTaskInput, taskListResponse, taskResponse } from '../tasks/validation'
import { isOpenTask } from '../tasks/presentation'

export interface RepeatSources {
  tasks?: Pick<TaskAdapter, 'list' | 'get'>
  collections?: Pick<CollectionServer, 'list'>
  original: (id: string) => boolean
  prepare: (request: RepeatDraft) => boolean
}
export interface RepeatDraft {
  kind: 'tasks' | 'collections'
  title: string
  notes: string
  dueDate: string
}
export interface Example extends RepeatDraft {
  id: string
  version: number
  cursor?: string
  formCount?: number
  review?: boolean
}
type Match = Pick<RepeatDraft, 'kind' | 'title' | 'dueDate'>
export interface Examples {
  rows: Example[]
  open: Match[]
  next?: string
}
const scope = (member: Membership, date: string) => {
  if (!activeAt(member, date)) throw Error()
  return { schoolId: member.schoolId, memberId: member.id, userId: member.userId }
}
const compact = (text: string) => text.replace(/\s/g, '').toLowerCase()
export function similarOpen(rows: Match[], draft: RepeatDraft) {
  return rows.some(row => row.kind === draft.kind && compact(row.title) === compact(draft.title) &&
    (!draft.dueDate || !row.dueDate || draft.dueDate === row.dueDate))
}

// 지난 결과·제출물·파일·대상자는 보관하지 않는다. 본인이 처리한 요청의 문구만 편집 후보로 쓴다.
export async function taskExamples(adapter: NonNullable<RepeatSources['tasks']>, member: Membership, date: string): Promise<Examples> {
  const expected = scope(member, date)
  const tasks = taskListResponse(await adapter.list(member.id), expected)
  const rows: Example[] = []
  const open: Match[] = []
  for (const { id, version, title, dueDate, status, notes } of tasks) {
    if (status === 'done') rows.push({ kind: 'tasks', id, version, title, notes, dueDate })
  }
  for (const item of tasks.filter(isOpenTask)) open.push({ kind: 'tasks', title: item.title, dueDate: item.dueDate })
  return { rows: rows.sort((a, b) => b.dueDate.localeCompare(a.dueDate)), open }
}
export async function collectionExamples(server: NonNullable<RepeatSources['collections']>, member: Membership,
  date: string, cursor?: string): Promise<Examples> {
  const expected = scope(member, date)
  const page = collectionList(await server.list(member.id, cursor), expected)
  if (page.nextCursor && (!page.items.length || page.nextCursor === cursor)) throw Error()
  const rows: Example[] = []
  const open: Match[] = []
  for (const request of page.items) {
    if (request.managerMemberId !== member.id) continue
    const { id, version, title, instructions, dueDate } = request
    if (request.status === 'draft') {
      open.push({ kind: 'collections', title, dueDate })
      continue
    }
    rows.push({ kind: 'collections', id, version, title, notes: instructions, dueDate, cursor,
      review: request.reviewMode === 'required', formCount: request.fileCollection?.templates.length ?? 0 })
  }
  return { rows, open, next: page.nextCursor ?? undefined }
}
export function matchingExamples(rows: readonly Example[], query: string) {
  const term = compact(query)
  return rows.filter(item => compact(item.title).includes(term))
}
export function repeatInput(draft: RepeatDraft, date: string): RepeatDraft {
  const { kind, title, notes, dueDate } = draft
  if (typeof dueDate !== 'string' || dueDate && (dueDate < date || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
      !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0, 10) !== dueDate)) throw Error()
  if (kind === 'tasks') return { kind, ...normalizeTaskInput({ title, notes, dueDate }) }
  if (kind !== 'collections' || !validCollectionComposeText(title, notes)) throw Error()
  return { kind, title: title.trim(), notes: notes.trim(), dueDate }
}

// 상세 제출물까지 읽지 않고 처음 선택한 목록에서 학교·담당·공개 상태·판·본문을 재확인한다.
export async function currentExample(sources: RepeatSources, member: Membership, date: string, before: Example) {
  const expected = scope(member, date)
  if (before.kind === 'tasks' && sources.tasks) {
    const task = taskResponse(await sources.tasks.get(member.id, before.id), expected, before.id)
    return task.status === 'done' && task.version === before.version && task.title === before.title &&
      task.notes === before.notes && task.dueDate === before.dueDate
  }
  if (before.kind !== 'collections' || !sources.collections) return false
  const fresh = await collectionExamples(sources.collections, member, date, before.cursor)
  return fresh.rows.some(item => item.id === before.id && item.version === before.version && item.title === before.title &&
    item.notes === before.notes && item.dueDate === before.dueDate && item.review === before.review && item.formCount === before.formCount)
}
