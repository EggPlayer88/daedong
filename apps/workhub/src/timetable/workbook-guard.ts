import type { Placement, TimetableBasis } from './contracts'
import type { TimetableWorkbookDraft } from './workbook'
import { canonical } from '../services/service-values'
import { reviewProtectedPlacements } from './adjustments'

export function workbookSourceKey(basis: TimetableBasis, current: TimetableWorkbookDraft, locks: string[] = []) {
  return canonical([basis, current.title, current.conditions, current.placements, [...locks].sort()])
}

// 미배정이 섞인 엑셀도 이어서 편집할 수 있다. 현재 작업 고정이 걸린 수업은
// 이동·미배정하거나 새 필수 조건과 충돌하게 만들 수 없다.
export function workbookPreservesLocks(basis: TimetableBasis, current: Placement[], locks: string[], draft: TimetableWorkbookDraft) {
  if (!locks.length) return true
  const pinned = new Set(locks)
  const before = current.filter(row => pinned.has(row.lessonId))
  const after = draft.placements.filter(row => pinned.has(row.lessonId))
  return reviewProtectedPlacements({ ...basis, ...draft.conditions }, before, after, locks).valid
}
