import { useEffect, useMemo, useRef, useState } from 'react'
import type { EditContext } from './EditImpact'
import type { Desk, Span } from './desk'
import { parseRegister, type Register } from './register'
import { effectiveRegister, loadReplacements, mergeReplacements } from './replacements'
import type { NeisServer } from '../../neis/server'
import { recoveryScope } from '../../services/recovery-scope'
import { loadComparisonLedger } from './operation-ledger-source'
import type { Ledger } from './operation-ledger'
import { compareOperatingSlots } from './sync-operations'

type Props = Pick<EditContext,'connection'|'member'|'onAccessLost'> & {
  server: Pick<NeisServer,'classHours'>
  register: Register; desk: Desk; span: Span; disabled: boolean
}

// 나이스를 다시 호출하지 않고 방금 받은 범위만 날짜별 실제 운영 수업과 맞춘다.
export function SyncOperations({ connection, member, register, desk, span, disabled, server, onAccessLost }: Props) {
  const scope = recoveryScope(member)
  const source = useMemo(() => ({ connection, scope, register, desk, from:span.from, to:span.to }),
    [connection, scope, register, desk, span.from, span.to])
  const [result, set] = useState<{ source: typeof source; ledger?: Ledger; status: string; busy: boolean }>()
  const [limit, more] = useState(20)
  const reading = useRef(false)
  const epoch = useRef(0)
  useEffect(() => () => { epoch.current++; reading.current = false }, [source])
  const current = source === result?.source ? result : undefined
  const comparison = useMemo(() => current?.ledger && compareOperatingSlots(current.ledger, desk),
    [current?.ledger, desk])
  if (!connection || !desk.apiSlots) return null
  async function inspect() {
    if (!source.connection || disabled || reading.current) return
    reading.current = true
    const token = ++epoch.current
    const active = () => token === epoch.current
    more(20)
    set({source, status:'교환이 반영된 운영 수업 확인 중…', busy:true})
    try {
      // 수신 중 다른 담당자가 수정했을 수 있어 대조를 시작한 판과 승인 결과를 다시 확인한다.
      const raw = await server.classHours(member, register.year)
      if (!active()) return
      const live = parseRegister(raw, member, register.year)
      if (!live.internal?.canConfirm) { onAccessLost(); return }
      if (live.internal.version !== desk.version || live.desk?.sharedVersion !== register.desk?.sharedVersion) {
        set({source, status:'시수표가 변경되었습니다. 최신 시수표를 연 뒤 다시 대조하세요.', busy:false})
        return
      }
      const approved = mergeReplacements(live, await loadReplacements(source.connection, member.id, live.year))
      if (!active()) return
      if (approved.conflicts) {
        set({source, status:'시수표와 승인된 교과가 다릅니다. 보강 승인 내역부터 확인하세요.', busy:false})
        return
      }
      const ledger = await loadComparisonLedger({connection:source.connection, member, active,
        progress:(n,total) => { if(active()) set({source, status:`운영표 확인 중 ${n}/${total}`, busy:true}) },
      }, span, effectiveRegister(live,approved.rows), live)
      if (active() && ledger) set({source, ledger, status:'', busy:false})
    } catch (error) {
      if (active() && error && typeof error === 'object' && 'code' in error &&
          ['CANCELLED','FORBIDDEN','INACTIVE_MEMBERSHIP','UNAUTHENTICATED'].includes(String(error.code))) {
        onAccessLost()
        return
      }
      if (active()) set({source, status:'운영표를 확인하지 못했습니다. 학교 연결과 날짜 범위를 확인한 뒤 다시 대조하세요.', busy:false})
    } finally { if (active()) reading.current = false }
  }
  return <section aria-label="나이스와 확정 운영표 대조">
    <button type="button" disabled={disabled || current?.busy} onClick={() => void inspect()}>교환 반영 운영표와 대조</button>
    <p>나이스 수신분과 학교의 날짜별 수업을 비교합니다. 시수표에서 나이스를 선택해도 교사 배정과 교환은 바뀌지 않습니다. 수업 자체를 바꾸려면 확정·학사 변경에서 검토하세요.</p>
    {current?.status && <p role="status">{current.status}</p>}
    {comparison && current?.ledger && <>
      <p role="status">{span.from} ~ {span.to} · 일치 {comparison.matched}칸 · 확인 필요 {comparison.rows.length}칸</p>
      {comparison.excluded > 0 && <p>집계 제외 내역 일치 {comparison.excluded}칸은 수업 수에 포함하지 않습니다.</p>}
      {current.ledger.coverageEnd && span.to > current.ledger.coverageEnd && <p className="hr-attention">
        시수표에 입력된 마지막 날짜는 {current.ledger.coverageEnd}입니다. 이후의 운영 수업과 나이스 수신분은 추가 일자 검토용이며 시수에 반영하지 않았습니다.
      </p>}
      {current.ledger.gaps.length > 0 && <details open><summary>연결 보류 수업이 있어 전체 일치를 판단할 수 없습니다</summary>
        <ul>{current.ledger.gaps.map(g => <li key={g.date+g.reason}>{g.date} · {g.reason} {g.count}건</li>)}</ul>
      </details>}
      {comparison.incomplete > 0 && <p>미수신·일부 수신·보호일 {comparison.incomplete}일은 기존 자료를 유지하고 별도로 확인하세요.</p>}
      {comparison.rows.length > 0 && <><div className="hr-scroll" tabIndex={0} aria-label="수업별 대조 결과">
        <table><thead><tr><th>날짜 · 학급 · 교시</th><th>확정 운영표</th><th>시수표</th><th>나이스</th><th>다음 확인</th></tr></thead>
          <tbody>{comparison.rows.slice(0,limit).map(r => <tr key={r.key}><th scope="row">{r.date} · {r.group} · {r.period}교시</th>
            <td>{r.actual || '미확인'} {r.exchange}</td><td>{r.planned || '—'}</td><td>{r.api || '미수신'}</td><td>{r.advice}</td></tr>)}</tbody>
        </table></div>
        {limit < comparison.rows.length && <button type="button" onClick={() => more(limit + 20)}>대조 결과 더 보기</button>}</>}
    </>}
  </section>
}
