import type { Membership } from '../contracts'
import type { CollectionRequest } from '../workflows/types'
import type { CollectionDetail, CollectionList, CollectionServer } from './contracts'
import { operationsState, type CollectionOperationsServer } from './operations'
import type { HomeOverview } from '../home/overview'
import { boundedReads } from '../assistant/bounded-reads'

// 직접 누른 한 묶음에서만 읽는다. 단위별 이름과 제출 내용은 목록 상태에 넣지 않는다.
const batchSize = 6
export async function managerProgress(operations: CollectionOperationsServer, managerId: string,
  requests: CollectionRequest[], live: () => boolean) {
  const rows = requests.filter(r => r.status === 'published' && r.managerMemberId === managerId).slice(0, batchSize)
  const results = await boundedReads(rows, 2, live, async request => {
    const state = operationsState(await operations.get(managerId, request.id), request.id)
    const { total, missing, changesRequested } = state.totals
    // 수합 판과 운영 판은 서로 다른 번호다. 담당 권한·제출 단위·기한을 다시 확인한다.
    if (!state.canManage || !total || state.dueDate !== request.dueDate || total !== request.units.length)
      throw new Error('수합 현황 확인 필요')
    return { total, received: total - missing, changesRequested }
  })
  return results?.map((result, i) => ({ id: rows[i].id, progress: result.ok ? result.value : null }))
}

export type HomeFilterKind = 'collection' | 'supplement'
type Row = { id: string; title: string; dueDate: string | null }
export interface HomeRows {
  kind: HomeFilterKind
  total: number
  items: Row[]
  pending: { id: string; version: number }[]
  next: string | null
  visited: string[]
  failed: number
}

function candidates(page: CollectionList, known: Row[], memberId: string) {
  return page.items.filter(r => r.status === 'published' && !known.some(row => row.id === r.id) &&
    r.units.some(u => u.responsibleMemberId === memberId || u.contributorMemberIds.includes(memberId)))
    .map(({ id, version }) => ({ id, version }))
}

export function homeRows(kind: HomeFilterKind, data: HomeOverview, page: CollectionList, memberId: string): HomeRows {
  const total = data.counts[kind]
  if (total === null) throw new Error('조회 불가')
  const items = data.items.filter(item => item.kind === kind).map(({ sourceId: id, title, dueDate }) => ({ id, title, dueDate }))
  return { kind, total, items, pending: candidates(page, items, memberId), next: page.nextCursor, visited: [], failed: 0 }
}

// 홈 원본이 8건을 넘을 때만 추가 조회. P7 홈과 같이 내 제출 단위에서 열린 보완을 미제출보다 먼저 판단한다.
function matchingDueDate(detail: CollectionDetail, member: Membership, kind: HomeFilterKind, closed: boolean, today: string) {
  const deadlines: string[] = []
  for (const unit of detail.units) {
    if (!unit.members.some(m => m.id === member.id && m.userId === member.userId)) continue
    const due = detail.supplements.filter(s => s.unitId === unit.id && s.fulfilledSubmissionId === null)
      .map(s => s.dueDate).sort()[0]
    if (due && kind === 'supplement' && (!closed || due >= today)) deadlines.push(due)
    if (!due && kind === 'collection' && !closed && !unit.currentSubmissionId) return detail.request.dueDate
  }
  return deadlines.sort()[0]
}

export async function moreHomeRows(server: CollectionServer, member: Membership, prior: HomeRows,
  live: () => boolean): Promise<HomeRows | undefined> {
  if (!live() || !server.statuses || prior.items.length >= prior.total) return
  const batch = { ...prior, pending: [...prior.pending], items: [...prior.items], visited: [...prior.visited] }
  if (!batch.pending.length && batch.next) {
    const page = await server.list(member.id, batch.next)
    if (!live()) return
    batch.visited.push(batch.next)
    if (page.nextCursor && batch.visited.includes(page.nextCursor)) throw new Error('목록 변경')
    batch.next = page.nextCursor
    batch.pending = candidates(page, batch.items, member.id)
  }
  const rows = batch.pending.splice(0, batchSize)
  if (!rows.length) return batch
  const statuses = await server.statuses(member.id, rows.map(row => row.id))
  if (!live()) return
  const results = await boundedReads(rows, 2, live, async row => {
    const state = statuses.items.find(s => s.requestId === row.id && s.version === row.version)
    if (!state || state.status !== 'published') throw new Error('수합 변경')
    if (state.phase === 'archived' || (state.phase === 'closed' && prior.kind === 'collection')) return
    const detail = await server.detail(member.id, row.id)
    const { id, title, version, status, schoolId } = detail.request
    if (id !== row.id || version !== row.version || schoolId !== member.schoolId || status !== 'published')
      throw new Error('수합 변경')
    const dueDate = matchingDueDate(detail, member, prior.kind, state.phase === 'closed', statuses.today)
    if (dueDate) return { id, title, dueDate }
  })
  if (!results || !live()) return
  for (const result of results) {
    if (!result.ok) batch.failed++
    else if (result.value) batch.items.push(result.value)
  }
  if (batch.items.length > batch.total) throw new Error('목록 변경')
  return batch
}
