import type { Membership } from '../contracts'
import type { CollectionServer } from '../collections/contracts'
import type { CollectionOperationsServer } from '../collections/operations'
import { operationsState } from '../collections/operations'
import { collectionList } from '../collections/validation'
import type { CollectionRequest } from '../workflows/types'
import { activeAt } from '../domain'
import { taskListResponse } from '../tasks/validation'
import { isOpenTask, compareTasks } from '../tasks/presentation'

export interface FollowupSources {
  server: Pick<CollectionServer, 'list'>
  operations: Pick<CollectionOperationsServer, 'get'>
  canMessage?: boolean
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

type Source = Pick<CollectionRequest, 'id' | 'title' | 'dueDate' | 'reviewMode'> & { manager: boolean; reviewer: boolean }
interface Entry {
  id: string
  title: string
  dueDate: string
  role: string
  status: string
  next: string
  late: boolean
}
interface Batch {
  queue: Source[]
  seen: Set<string>
  cursors: Set<string>
  cursor: string | null
  items: Entry[]
  failed: number
}

// 수합 원문·응답·첨부·명단은 목록에 보관하지 않는다. 맡은 수합과 내게 허용된 제출 단위만 구분한다.
function report(source: Source, raw: unknown, member: Membership, date: string, canMessage: boolean): Entry | undefined {
  const state = operationsState(raw, source.id)
  if (source.manager !== state.canManage || state.dueDate !== source.dueDate || !state.totals.total)
    throw new Error('수합 상태 재확인 필요')
  if (state.phase === 'archived') return
  const { missing, changesRequested, submitted } = state.totals
  // 마감 뒤 보완 기한이 남을 수 있다. 일반 수합 기한만으로 보완의 지연·가능 여부를 판정하지 않는다.
  const open = state.phase === 'open'
  const pending = source.reviewMode === 'required' && submitted > 0
  if (!changesRequested && !pending && (!open || !missing)) return
  const late = open && missing > 0 && state.dueDate < date
  const recipients = source.manager && canMessage && open
    ? new Set(state.units.filter(unit => unit.state === 'missing' && unit.responsibleMemberId !== member.id)
        .map(unit => unit.responsibleMemberId)).size : 0
  const status = [!open && '마감됨', open && missing > 0 && '미제출 ' + missing + '건',
    changesRequested > 0 && '보완 ' + changesRequested + '건', pending && '검토 대기 ' + submitted + '건']
    .filter(Boolean).join(' · ')
  return {
    id: source.id, title: source.title, dueDate: state.dueDate, late, status,
    role: source.manager ? '담당' : source.reviewer ? '검토' : '참여',
    next: recipients ? '안내 대상 확인 · ' + recipients + '명' : changesRequested ? '보완 확인' :
      pending && source.reviewer ? '제출물 검토' : '제출 현황 보기',
  }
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
      if (manager || reviewer || item.units.some(unit => unit.responsibleMemberId === member.id ||
          unit.contributorMemberIds.includes(member.id))) batch.queue.push({ id, title, dueDate, reviewMode, manager, reviewer })
    }
  }
  for (let i = 0; i < 3 && batch.queue.length; i++) {
    if (!live()) return
    const results = await Promise.allSettled(batch.queue.splice(0, 2).map(async source => {
      const raw = await sources.operations.get(member.id, source.id)
      return report(source, raw, member, date, sources.canMessage === true)
    }))
    if (!live()) return
    for (const result of results) {
      if (result.status === 'rejected') batch.failed++
      else if (result.value) batch.items.push(result.value)
    }
  }
  batch.items.sort((a, b) => Number(b.late) - Number(a.late) || a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title))
  return batch
}
