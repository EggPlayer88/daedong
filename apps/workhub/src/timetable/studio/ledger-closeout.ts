import { changed, includesSubject, summarizeLedger, uncertain, type Ledger, type LedgerSlot, type Span } from './operation-ledger'
import { keyOf } from './register'

// 이 대조는 편성 누계를 바꾸지 않는다. 실시 여부를 모르는 교시는 결손으로 계산하지 않는다.
export function needsReview(slot: LedgerSlot, cutoff: string) {
  if (slot.date > cutoff) return false
  return changed(slot) || uncertain(slot) || (slot.state !== '고사 인정' && slot.result !== '실시')
}

export function closeout(ledger: Ledger, span: Span, cutoff: string, group: string, subject: string) {
  const to = span.to < cutoff ? span.to : cutoff
  const inRange = ({ date }: { date: string }) => span.from <= date && date <= to
  const past = ledger.slots.filter(s => inRange(s) && (!group || group === s.group))
  // 미배정 교시는 교과 필터에 가려져도 영향을 받는 반의 차이를 확정할 수 없다.
  const unclear = new Set(past.filter(s => ['중복 배치','교과 미확인','고사 과목 미확인'].includes(s.state) ||
    s.examReason === '중복 배치' || s.examReason === '교과 미확인').map(s => s.group))
  const examConflicts = past.filter(s => s.state === '고사 운영 충돌' && includesSubject(s,subject)).length
  const gaps = ledger.gaps.filter(inRange).reduce((sum, g) => sum + g.count, 0)
  // 수학 → 역사로 운영한 경우, 원장 확인 전에는 수학 −1도 역사 +1도 표시하지 않는다.
  // 확인할 교시는 두 교과 필터 모두에 노출하되 전체 합계에서는 한 번만 센다.
  // 다른 교과의 실시 기록이 있어도 고사 연기·취소가 확인되기 전에는 양쪽 마감 차이를 보류한다.
  const waiting = past.filter(s => s.state === '고사 운영 충돌' ||
    (s.state !== '고사 인정' && s.state !== '취소' && s.result !== '실시' && s.result !== '미실시'))
  const holds = new Map<string, number>()
  for (const s of waiting) {
    for (const name of new Set([s.planned,s.actual].filter(Boolean))) {
      const id = keyOf(s.group,name)
      holds.set(id,(holds.get(id) ?? 0) + 1)
    }
  }
  const rows = summarizeLedger(past).filter(c => !subject || c.subject === subject).map(c => ({
    ...c,
    waiting: holds.get(keyOf(c.group,c.subject)) ?? 0,
    difference: gaps || unclear.has(c.group) || holds.has(keyOf(c.group,c.subject)) ? null : c.completed + c.exams - c.planned,
  }))
  const total = (key: 'planned'|'completed'|'exams'|'missed') => rows.reduce((n,c) => n + c[key], 0)
  return {
    from: span.from, to, rows, gaps, examConflicts, unclear: unclear.size, planned: total('planned'), completed: total('completed'),
    exams: total('exams'), missed: total('missed'), unknown: waiting.filter(s => !subject || s.planned === subject || s.actual === subject).length,
  }
}
