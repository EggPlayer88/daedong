import type { Membership } from '../contracts'
import type { CollectionServer } from '../collections/contracts'
import type { CollectionOperationsServer } from '../collections/operations'
import { operationsState } from '../collections/operations'
import { collectionList } from '../collections/validation'
import { collectionGuidance, compareGuidance, dueSoon, type CollectionSource, type CollectionAdvice,
  type CollectionFocus } from './collection-guidance'
import { activeAt } from '../domain'
import { taskListResponse } from '../tasks/validation'
import { isOpenTask, compareTasks } from '../tasks/presentation'

export interface FollowupSources {
  server: Pick<CollectionServer, 'list'>
  operations: Pick<CollectionOperationsServer, 'get'>
  canMessage?: boolean
  focus?: CollectionFocus
  open(id: string): boolean
}

export function taskFollowups(raw: unknown, member: Membership, date: string) {
  if (!activeAt(member, date)) throw new Error('소속 확인 필요')
  const tasks = taskListResponse(raw, { schoolId: member.schoolId, memberId: member.id })
  return tasks.filter(task => isOpenTask(task) &&
    (!task.dueDate || task.dueDate <= date || task.status === 'waiting')).sort(compareTasks)
    .map(({ id, title, version, status, dueDate }) => ({
      id, title, version, dueDate,
      reason: !dueDate ? '기한 미정' : dueDate < date ? '기한 지남' : dueDate === date ? '오늘까지' : '대기 중',
      next: status === 'waiting' ? '진행 상황 확인' : !dueDate ? '기한 검토' : '할 일 열기',
    }))
}

interface Batch {
  queue: CollectionSource[]
  seen: Set<string>
  cursors: Set<string>
  cursor: string | null
  items: CollectionAdvice[]
  failed: number
}

// 긴 목록을 한꺼번에 상세 조회하지 않는다. 한 번에 한 페이지, 최대 여섯 수합까지 살피고 남은 범위를 알린다.
export async function checkCollections(sources: Omit<FollowupSources, 'open'>, member: Membership, date: string,
  live: () => boolean, prior?: Batch): Promise<Batch | undefined> {
  if (!activeAt(member, date)) throw new Error('소속 확인 필요')
  const batch: Batch = {
    queue: [...prior?.queue ?? []], seen: new Set(prior?.seen), cursors: new Set(prior?.cursors),
    cursor: prior?.cursor ?? null, items: [...prior?.items ?? []], failed: prior?.failed ?? 0,
  }
  if (!batch.queue.length && (!prior || batch.cursor)) {
    if (!live()) return
    const raw = await sources.server.list(member.id, batch.cursor ?? undefined)
    if (!live()) return
    const page = collectionList(raw, { schoolId: member.schoolId, memberId: member.id, userId: member.userId })
    if (page.nextCursor && (!page.items.length || batch.cursors.has(page.nextCursor))) throw new Error('중복 목록')
    batch.cursor = page.nextCursor
    if (batch.cursor) batch.cursors.add(batch.cursor)
    for (const item of page.items) {
      if (batch.seen.has(item.id)) throw new Error('수합 목록 변경')
      batch.seen.add(item.id)
      if (item.status !== 'published') continue
      const { id, title, reviewMode, dueDate } = item
      const manager = item.managerMemberId === member.id
      const reviewer = reviewMode === 'required' && item.reviewerMemberId === member.id
      if (sources.focus === 'due' && !dueSoon(date, dueDate)) continue
      const responsible = item.units.some(unit => unit.responsibleMemberId === member.id)
      // 원문·명단은 보관하지 않는다. 다음 조회에 필요한 내 역할과 요약만 남긴다.
      if (manager || reviewer || responsible || item.units.some(unit => unit.contributorMemberIds.includes(member.id)))
        batch.queue.push({ id, title, dueDate, reviewMode, manager, reviewer, responsible })
    }
    if (sources.focus) batch.queue.sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  }
  for (let i = 0; i < 3 && batch.queue.length; i++) {
    if (!live()) return
    const results = await Promise.allSettled(batch.queue.splice(0, 2).map(async source => {
      const raw = await sources.operations.get(member.id, source.id)
      return collectionGuidance(source, operationsState(raw, source.id), member.id, date, sources.canMessage === true, sources.focus)
    }))
    if (!live()) return
    for (const result of results) {
      if (result.status === 'rejected') batch.failed++
      else if (result.value) batch.items.push(result.value)
    }
  }
  batch.items.sort(compareGuidance)
  return batch
}
