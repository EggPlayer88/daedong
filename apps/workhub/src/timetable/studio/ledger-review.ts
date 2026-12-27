import type { closeout } from './ledger-closeout'
import { includesSubject, type LedgerSlot, type Span } from './operation-ledger'

type Row = ReturnType<typeof closeout>['rows'][number]
export const reviewFilters = {
  '전체': () => true,
  '미확인': (row: Row) => row.waiting > 0,
  '차이 있음': (row: Row) => row.difference !== null && row.difference !== 0,
  '미실시': (row: Row) => row.missed > 0,
  '고사 인정': (row: Row) => row.exams > 0,
}
export type ReviewFilter = keyof typeof reviewFilters
export const filterNames = Object.keys(reviewFilters) as ReviewFilter[]
export type Review = Pick<Row,'group'|'subject'> & { filter: ReviewFilter; checked?: ReadonlySet<string> }

// 교과가 바뀐 한 교시는 확인 전에는 양쪽에서, 확인 후에는 실제 증감이 생긴 쪽에서 찾는다.
export function reviewSlots(slots: LedgerSlot[], { from, to }: Span, { group, subject, filter, checked }: Review) {
  return slots.filter(s => {
    if (s.date < from || s.date > to || s.group !== group) return false
    switch (filter) {
      case '전체': return includesSubject(s, subject)
      case '미확인':
        // 방금 확인한 수업을 보여 주되, 선택 밖의 수업까지 다음 묶음에 포함하지 않는다.
        return (s.planned === subject || s.actual === subject) && s.state !== '고사 인정' && s.state !== '취소' &&
          (s.state === '고사 운영 충돌' || (s.result !== '실시' && s.result !== '미실시') || !!(s.record && checked?.has(s.record.id)))
      case '미실시': return s.actual === subject && s.result === '미실시'
      case '고사 인정': return s.planned === subject && s.state === '고사 인정'
      case '차이 있음': return s.state !== '고사 운영 충돌' && s.state !== '고사 인정' && (s.state === '취소' || s.result === '실시' || s.result === '미실시') &&
        (s.planned === subject) !== (s.result === '실시' && s.actual === subject)
    }
  })
}
