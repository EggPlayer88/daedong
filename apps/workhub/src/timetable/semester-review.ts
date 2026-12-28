import type { TimetableSnapshot } from './contracts'
import type { PublishDraftChoice, PublishPreview } from './operations-contracts'
import type { TargetSnapshot, TargetTerm } from './target'
import { dateOffset, operationDate } from './OperationChangeList'

export type Semester = Pick<TargetTerm,'id'|'label'|'firstDay'|'lastDay'|'schoolYear'>

// 확정 목록에는 학기 식별자가 없다. 제목이나 오늘 날짜만으로 학기를 추측하지 않는다.
export function draftSemester(snapshot:TimetableSnapshot, target:TargetSnapshot, choice:PublishDraftChoice): Semester | undefined {
  const basis = snapshot.basis
  if (!basis || !snapshot.canDesign || basis.termId !== target.termId) return
  if (!snapshot.drafts.some(row => row.id === choice.id && row.version === choice.version &&
    row.basisId === basis.id && row.basisRevision === basis.revision && row.sourceFingerprint === basis.sourceFingerprint)) return
  return target.terms.find(t => t.id === basis.termId && t.hasBasis)
}

export function remainingSemester(term:Semester, today:string) {
  const from = today < term.firstDay ? term.firstDay : dateOffset(today,1)
  if (from && from <= term.lastDay) return {from, lastDay:term.lastDay}
}

// 충돌한 수업의 원래 날짜와 바뀌는 날짜가 다른 경우 두 날짜가 속한 주를 모두 지킨다.
export function conflictReview(preview:PublishPreview, zone:string) {
  const byId = new Map(preview.changes.map(c => [c.after.id,c]))
  const dates = new Set<string>()
  const items = preview.blockers.map(blocker => {
    const lessons = blocker.lessonIds.flatMap(id => {
      const change = byId.get(id)
      if (!change) return []
      for (const lesson of [change.before,change.after]) {
        if (lesson) dates.add(operationDate(lesson.time.startsAt,zone))
      }
      return [change]
    })
    const action = blocker.code === 'EXISTING_REQUEST' ? '교환·변경 요청에서 처리 상태를 확인한 뒤 다시 검토하세요.'
      : blocker.code === 'FINAL_CONSTRAINT' ? '불가 시간이나 고정 조건과 충돌하는 교환은 먼저 다시 조정하세요. 경계에 걸린 주는 온전히 포함하거나 제외하세요.'
      : blocker.code === 'REPLACED_WEEK' ? '해당 주에 남는 수업과 새 수업의 교과·연속수업 길이·교환을 확인하고 적용 기간에 한 주 전체를 포함하거나 해당 주를 제외하세요.'
      : blocker.code === 'INCOMPLETE_WEEK' ? '기존 수업만 취소되지 않도록 다음 주부터 적용하거나 초안을 조정하세요.'
      : blocker.code === 'RESOURCE_CONFLICT' || blocker.code === 'PINNED_WEEK'
      ? '교환을 유지하려면 충돌한 주를 제외하거나 편성 관리에서 해당 수업을 조정하세요.'
      : ''
    return { ...blocker, action, lessons }
  })
  const sorted = [...dates].sort()
  const last = sorted.at(-1)
  // 연결된 수업을 모르는 차단 사유가 하나라도 있으면 임의로 해결 기간을 제안하지 않는다.
  if (!last || items.some(item => !item.lessons.length || !item.action)) return {items}
  const next = dateOffset(last,8 - (new Date(last+'T00:00:00Z').getUTCDay() || 7))
  return {items, next:next > preview.input.from && next < preview.input.until ? next : undefined}
}
