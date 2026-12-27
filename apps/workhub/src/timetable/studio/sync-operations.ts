import type { Desk } from './desk'
import type { Ledger } from './operation-ledger'
import { subjectKey } from './subject-aliases'
import { slotKey } from './comparison'

// 미수신은 빈 수업으로 간주하지 않는다. 교환 사유나 비공개 신청자 정보는 사용하지 않는다.
export function compareOperatingSlots(ledger: Ledger, desk: Pick<Desk,'apiSlots'|'receiptDays'>) {
  const incoming = new Map((desk.apiSlots ?? []).map(row => [slotKey(row[0],row[1],row[2]), row]))
  const rows = []
  let matched = 0, excluded = 0
  const beyond = (date: string) => !!ledger.coverageEnd && date > ledger.coverageEnd
  const unresolved = new Set(ledger.gaps.map(g => g.date))
  const incomplete = Object.values(desk.receiptDays ?? {}).filter(status => status !== 'updated' && status !== 'recent').length
  for (const slot of ledger.slots) {
    const {date,group,period,planned,actual,exchange,state} = slot
    const key = slotKey(date,group,period)
    const api = incoming.get(key)?.[3] ?? ''
    incoming.delete(key)
    const equal = api && actual && subjectKey(actual) === subjectKey(api)
    if (equal && state === '일치') { matched++; continue }
    const event = ledger.exclusions?.get(key)
    const advice = state === '고사 운영 충돌' ? '고사 운영 충돌 · ' + slot.examReason + ' · 시험 일정과 운영표 확인'
      : state === '고사 인정' ? '고사 인정 기준 유지'
      : state === '고사 과목 미확인' ? '고사 인정 교과 확인'
      : event ? '집계 제외일에 운영 수업 있음 · 행사와 운영표 확인'
      : beyond(date) ? '시수표 범위 밖 · 운영 수업과 추가 일자 확인'
      : !api ? '미수신 · 삭제하지 않고 재조회'
      : !actual ? state + ' · 수업 연결 확인'
      : equal ? '운영표·나이스 일치 · 시수표 검토'
      : exchange ? '교환 보존 · 나이스 반영 시점 확인'
      : '담당 교사와 확인 후 운영표 또는 나이스 정정'
    rows.push({key,date,group,period,planned:event ?? planned,actual,exchange,api,advice})
  }
  for (const [key,[date,group,period,api]] of incoming) {
    // 같은 날짜·학급·교시의 집계 제외 원문만 대조에서 뺀다. 미연결 수업이 있는 날은 숨기지 않는다.
    const event = ledger.exclusions?.get(key)
    if (event && event.normalize('NFC') === api.normalize('NFC') && !unresolved.has(date)) { excluded++; continue }
    const advice = event ? (unresolved.has(date) ? '집계 제외일 · 미연결 수업 확인' : '집계 제외 내역과 나이스 차이 확인')
      : beyond(date) ? '시수표 범위 밖 · 신규 수업 여부 확인'
      : '운영 수업 미확인 · 학급·교시 확인'
    rows.push({key,date,group,period,api,planned:event ?? '',actual:'',exchange:undefined,advice})
  }
  rows.sort((a,b) => a.date.localeCompare(b.date) || a.group.localeCompare(b.group,'ko',{numeric:true}) || a.period-b.period)
  return {matched,rows,incomplete,excluded}
}
