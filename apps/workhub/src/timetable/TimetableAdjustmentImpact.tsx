import { useMemo } from 'react'
import { DraftBurdenChanges } from './TimetableDraftFairness'
import { adjustmentImpact } from './adjustment-impact'
import type { AdjustmentReview } from './adjustments'
import type { Placement, TimetableBasis } from './contracts'
import { days } from './designer-model'
import { timetableLabels } from './display-labels'

const kinds = { teacher: '교사', room: '교실', class: '학급', student_group: '학생 집단', equipment: '기자재' }
const hours = ({ before, after }: { before: number; after: number }) =>
  `${before} → ${after}차시 (${after > before ? '+' : ''}${after - before})`

export function TimetableAdjustmentImpact({ basis, placements, review, locks, slotName }: {
  basis: TimetableBasis; placements: Placement[]; review: AdjustmentReview; locks: string[]
  slotName: (id: string | null) => string
}) {
  const { moves, classes } = useMemo(() => adjustmentImpact(basis, placements, review, locks), [basis, placements, review, locks])
  const names = useMemo(() => timetableLabels(basis.resources), [basis.resources])
  const groups = new Set(basis.resources.filter(row => row.kind === 'class' || row.kind === 'student_group').map(row => row.id))
  if (!moves.length) return null
  return <>
    <ul>{moves.map(({ lesson, participants, fixed, beforeSlotId, afterSlotId }) =>
      <li key={lesson.id}>
        <strong>{lesson.label} · {lesson.periods}차시{fixed && beforeSlotId ? ' · 고정' : ''}</strong>
        <p>{slotName(beforeSlotId)} → {slotName(afterSlotId)}</p>
        {participants.map(({ resource, conflicts, unavailable }) =>
          <div key={resource.id} className={unavailable || conflicts.length ? 'timetable-error' : undefined}>
            {kinds[resource.kind]} {names.get(resource.id)}
            {unavailable && ' · 사용 불가 시간'}
            {!unavailable && !conflicts.length && ' · 충돌 없음'}
            {conflicts.map(row => <p key={row.lesson.id}>
              충돌 · {slotName(row.slot.id)} · {row.lesson.resourceIds.filter(id => groups.has(id)).map(id => names.get(id)).join(' · ')} · {row.lesson.label}
              {row.reserved ? ' (미배정 고정 수업)' : row.fixed ? ' (고정 수업)' : ''}
            </p>)}
          </div>)}
        {!participants.some(row => row.resource.kind === 'room') && <p className="timetable-muted">교실 정보 없음 · 교실 충돌 확인 필요</p>}
      </li>)}</ul>
    <div className="tte-impact" role="group" aria-label="학급별 시수 변화">
      <strong>학급별 시수 · {review.valid ? '반영 전후' : '이동 가정 (반영 불가)'}</strong>
      {classes.map(row => <div key={row.group.id}>
        <b>{names.get(row.group.id)}</b>
        <span>주간 {hours(row)} · 기준 {row.required}차시</span>
        <span>{row.days.map(day => days[day.day - 1] + ' ' + hours(day)).join(' · ')}</span>
      </div>)}
    </div>
    {review.valid && review.complete && <DraftBurdenChanges basis={basis} before={placements} after={review.placements} />}
  </>
}
