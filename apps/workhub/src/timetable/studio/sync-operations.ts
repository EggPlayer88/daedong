import type { Desk } from './desk'
import type { Ledger } from './operation-ledger'
import { subjectKey } from './subject-aliases'
import { slotKey } from './comparison'

// 미수신은 빈 수업으로 간주하지 않는다. 교환 사유나 비공개 신청자 정보는 사용하지 않는다.
export function compareOperatingSlots(ledger: Ledger, desk: Pick<Desk,'apiSlots'|'receiptDays'>) {
  const incoming = new Map((desk.apiSlots ?? []).map(row => [slotKey(row[0],row[1],row[2]), row]))
  const rows = []
  let matched = 0
  const incomplete = Object.values(desk.receiptDays ?? {}).filter(status => status !== 'updated' && status !== 'recent').length
  for (const slot of ledger.slots) {
    const {date,group,period,planned,actual,exchange,state} = slot
    const key = slotKey(date,group,period)
    const api = incoming.get(key)?.[3] ?? ''
    incoming.delete(key)
    const equal = api && actual && subjectKey(actual) === subjectKey(api)
    if (equal && state === '일치') { matched++; continue }
    const advice = state === '고사 인정' || state === '고사 과목 미확인' ? '고사 인정 기준 유지'
      : !api ? '미수신 · 삭제하지 않고 재조회'
      : !actual ? state + ' · 수업 연결 확인'
      : equal ? '운영표·나이스 일치 · 시수표 검토'
      : exchange ? '교환 보존 · 나이스 반영 시점 확인'
      : '담당 교사와 확인 후 운영표 또는 나이스 정정'
    rows.push({key,date,group,period,planned,actual,exchange,api,advice})
  }
  for (const [key,[date,group,period,api]] of incoming) {
    rows.push({key,date,group,period,api,planned:'',actual:'',exchange:undefined,advice:'운영 수업 미확인 · 학급·교시 확인'})
  }
  rows.sort((a,b) => a.date.localeCompare(b.date) || a.group.localeCompare(b.group,'ko',{numeric:true}) || a.period-b.period)
  return {matched,rows,incomplete}
}
