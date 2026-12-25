import type { CalendarEvent, Membership } from '../contracts'
import { applyIssue, comparedFields, comparison, type Schedule, type Selection } from './contracts'

export const reviewLabels = { added: '신규', changed: '변경', kept: '유지', held: '판단 보류' }
const names = { title: '제목', description: '설명', startDate: '시작일', endDate: '종료일' }

export function scheduleReview(row: Schedule, member: Membership, target = row.current, baseline = row.baseline) {
  const diff = comparison(row, target, baseline)
  const issue = applyIssue(row.data, member)
  const unavailable = !!row.eventId && (!target || target.status === 'cancelled')
  const blocked = !row.present || !!issue || unavailable
  const category = blocked || row.dismissed || diff.conflicts.length ? 'held'
    : !target ? 'added' : diff.changes.length ? 'changed' : 'kept'
  const fields = comparedFields.flatMap(key => {
    const edited = !!baseline && !!target && baseline[key] !== target[key]
    if (!target || (!edited && !diff.changes.includes(key))) return []
    return [{ key, label: names[key], edited, conflict: diff.conflicts.includes(key),
      baseline: baseline?.[key], current: target[key], incoming: diff.proposed[key],
      keep: !diff.changes.includes(key) }]
  })
  return { ...diff, issue, unavailable, blocked, category, fields } as const
}

export function retainSelections(chosen: Record<string, Selection>, rows: Schedule[], events: CalendarEvent[], member: Membership) {
  const retained: Record<string, Selection> = {}
  const sources = new Map(rows.map(row => [row.id, row]))
  const targets = new Map(events.map(event => [event.id, event]))
  for (const choice of Object.values(chosen)) {
    const row = sources.get(choice.id)
    if (!row || row.version !== choice.version) continue
    const target = choice.eventId ? targets.get(choice.eventId) : null
    if (choice.eventId && (!target || target.version !== choice.eventVersion || target.status === 'cancelled')) continue
    if (row.eventId && (row.eventId !== choice.eventId || row.current?.version !== choice.eventVersion)) continue
    // 다른 원본이 같은 행사에 새로 연결됐으면 제목·날짜·행사 판이 같아도 이전 선택을 쓰지 않는다.
    if (choice.eventId && rows.some(other => other.id !== choice.id && other.eventId === choice.eventId &&
        (other.present || other.id !== choice.replaces))) continue
    if (choice.replaces) {
      const previous = sources.get(choice.replaces)
      if (!previous || previous.present || previous.eventId !== choice.eventId) continue
    }
    const review = scheduleReview(row, member)
    if (review.state === 'same' || review.unavailable || (choice.decision === 'apply' && review.blocked)) continue
    // 선택은 유지하되 충돌 교체 동의와 최종 확인은 새 비교에서 다시 받는다.
    retained[choice.id] = { ...choice, overwrite: false }
  }
  return retained
}
