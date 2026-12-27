import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { addDays, range } from '../../neis/contracts'
import { recoveryScope } from '../../services/recovery-scope'
import { ServiceError } from '../../services/service-values'
import type { WorkspaceProps } from '../designer-model'
import { timetableWeekStart } from '../operations-calendar'
import { download, type Register } from './register'
import { changed, includesSubject, summarizeLedger, uncertain, withOutcomes, type Ledger, type LedgerSlot, type Span } from './operation-ledger'
import { loadLedger, loadOutcomes, pendingRecords, recordBatchSize } from './operation-ledger-source'
import { closeout, needsReview } from './ledger-closeout'
import { LedgerCloseout } from './LedgerCloseout'
import { reviewSlots, type Review } from './ledger-review'
import styles from './ledger.css?inline'

type Props = Pick<WorkspaceProps, 'connection' | 'member' | 'date'> & {
  register: Register; original?: Register; current: boolean
  openRequest?: number
  onCompare: (date: string, group: string, period: number) => void
  onOpenExchange: (date: string) => void; onAccessLost: () => void
}
const pageSize = 50
const fmt = (n: number) => n.toLocaleString('ko-KR')
const comparison = (s: LedgerSlot) => s.examReason ? s.state + ' · ' + s.examReason : s.state
const outcome = (s: LedgerSlot) => (s.corrected ? '정정 · ' : '') + (s.result ?? '')
function reveal(node?: HTMLElement | null) {
  node?.focus({ preventScroll: true })
  node?.scrollIntoView({ block: 'start' })
}

export function OperationLedger(props: Props) {
  const { member, register, current, openRequest = 0 } = props
  const [expanded, expand] = useState(false)
  const panel = useRef<HTMLDetailsElement>(null)
  const last = useRef(0)
  useEffect(() => {
    const requested = openRequest > last.current
    last.current = openRequest
    if (!requested || !panel.current) return
    panel.current.open = true
    expand(true)
    reveal(panel.current.querySelector('summary'))
  }, [openRequest])
  const scope = recoveryScope(member)
  return <details ref={panel} className="hr-origin hr-ledger" onToggle={event => expand(event.currentTarget.open)}>
    <summary>시수 마감 · 운영표·실시 기록 대조</summary>
    <style>{styles}</style>
    {expanded && (current ? <LedgerPanel key={scope + '/' + register.year} {...props}/> : <small>시수 기준을 확인한 뒤 대조할 수 있습니다.</small>)}
  </details>
}

function LedgerPanel({ member, connection, register, original, date, onAccessLost, onCompare, onOpenExchange }: Props) {
  const { from: start, to: yearEnd } = range('classes', date, register.year)
  const { cutoff, coverageEnd: end } = register
  const monday = timetableWeekStart(date > end ? end : date < start ? start : date)
  const week = { from: monday < start ? start : monday, to: addDays(monday, 6) > end ? end : addDays(monday, 6) }
  const [span, selectSpan] = useState<Span>(week)
  const [group, selectGroup] = useState(''), [subject, selectSubject] = useState('')
  const [mode, selectMode] = useState('나이스 확인'), [page, selectPage] = useState(0)
  const [review, inspect] = useState<Review>()
  const origin = useRef<HTMLButtonElement | null>(null)
  const picker = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const resultList = useRef<HTMLDivElement>(null)
  const [data, setData] = useState<{ request: object; ledger: Ledger }>()
  const [status, setStatus] = useState(''), [error, warn] = useState('')
  const ticket = useRef(0)
  const request = useMemo(() => ({}), [connection, span, register.rows, register.internal?.version, original?.rows, register.beforeApproval, date, cutoff, end])
  useLayoutEffect(() => {
    setStatus(''); warn(''); setData(undefined); selectPage(0); inspect(undefined)
    return () => { ticket.current++ }
  }, [request])
  const ledger = data?.request === request ? data.ledger : undefined
  const valid = span.from >= start && span.to <= end && span.from <= span.to
  const groups = useMemo(() => [...new Set(ledger?.slots.map(r => r.group))].sort((a,b) => a.localeCompare(b,'ko',{numeric:true})), [ledger])
  const subjects = useMemo(() => [...new Set(ledger?.slots.flatMap(r => [r.planned, r.actual, r.original]).filter(Boolean))]
    .sort((a,b) => a.localeCompare(b,'ko')), [ledger])
  const scoped = useMemo(() => ledger?.slots.filter(r => (!group || group === r.group) && includesSubject(r, subject)) ?? [],
    [group, subject, ledger])
  const counts = useMemo(() => summarizeLedger(scoped).filter(row => !subject || row.subject === subject), [scoped, subject])
  const filters = useMemo<Record<string, (slot: LedgerSlot) => boolean>>(() => ({
    '마감 확인': s => needsReview(s, cutoff), '나이스 확인': changed, '연결 확인': uncertain,
    '고사 운영 충돌': s => s.state === '고사 운영 충돌',
    '정정 기록': s => !!s.corrected, '실시 내역': s => !!s.record, '전체 교시': () => true,
  }), [cutoff])
  const summary = useMemo(() => ledger && closeout(ledger, span, cutoff, group, subject), [ledger, span, cutoff, group, subject])
  const focused = useMemo(() => review && summary && reviewSlots(scoped, summary, review), [scoped, summary, review])
  const filtered = useMemo(() => focused ?? scoped.filter(filters[mode]), [focused, scoped, filters, mode])
  const pending = useMemo(() => pendingRecords(focused ?? scoped).length, [focused, scoped])
  useLayoutEffect(() => {
    if (review) reveal(heading.current)
  }, [review])
  useLayoutEffect(() => { resultList.current?.scrollTo(0,0) }, [page, filtered])
  const busy = !!status
  function resetView() { inspect(undefined); selectPage(0) }
  function back() {
    resetView()
    reveal(origin.current?.isConnected && origin.current.getClientRects().length
      ? origin.current : picker.current?.querySelector<HTMLButtonElement>('button[aria-pressed=true]'))
  }
  function stop() { ticket.current++; setStatus('') }
  async function read(records: boolean) {
    if (busy || !valid || (records && !ledger)) return
    const run = ++ticket.current
    const active = () => run === ticket.current
    const ctx = { connection, member, active, progress: (n: number, total: number) => {
      if (active()) setStatus((records ? '실시 기록 ' : '운영표 ') + n + '/' + total)
    } }
    warn(''); setStatus('불러오는 중…')
    if (!records) { setData(undefined); selectGroup(''); selectSubject(''); resetView() }
    try {
      if (records && ledger) {
        const outcomes = await loadOutcomes(ctx, focused ?? scoped)
        if (active() && outcomes) {
          setData({ request, ledger: withOutcomes(ledger, outcomes) }); selectMode('실시 내역'); selectPage(0)
          if (review) inspect({ ...review, checked: new Set([...(review.checked ?? []), ...outcomes.keys()]) })
        }
      } else {
        const result = await loadLedger(ctx, span, register, original)
        if (active() && result) {
          setData({ request, ledger: result })
          selectMode(result.slots.some(filters['마감 확인']) ? '마감 확인' : result.slots.some(changed) ? '나이스 확인'
            : result.slots.some(uncertain) ? '연결 확인' : '전체 교시')
        }
      }
    } catch (e) {
      if (!active()) return
      const code = e instanceof ServiceError ? e.code : ''
      if (['CANCELLED','FORBIDDEN','INACTIVE_MEMBERSHIP','UNAUTHENTICATED'].includes(code)) return onAccessLost()
      if (code === 'CONFLICT' || code === 'INVALID_RESPONSE') { setData(undefined); resetView() }
      warn(code === 'CONFLICT' ? '자료가 바뀌었습니다. 운영표를 다시 대조해 주세요.' :
        code === 'NOT_READY' ? '운영표 연결 상태를 확인해 주세요.' : '대조하지 못했습니다. 기간을 줄여 다시 시도해 주세요.')
    } finally {
      if (active()) setStatus('')
    }
  }
  const shown = filtered.slice(page * pageSize, (page + 1) * pageSize)
  const check = pending > 0 && <button type="button" disabled={busy} onClick={() => read(true)}>실시 기록 확인 · {Math.min(pending,recordBatchSize)}건{pending > recordBatchSize && ' / '+fmt(pending)+'건'}</button>
  const loading = <div className="hr-controls"><small role="status">{status}</small><button type="button" onClick={stop}>조회 중단</button></div>
  return <section className="hr-card" aria-label="운영표와 실시 기록" style={{ marginTop: 10 }}>
    <div className="hr-line">
      <div className="hr-controls">
        <input aria-label="운영 대조 시작일" type="date" min={start} max={end} disabled={busy} value={span.from}
          onChange={e => selectSpan({ ...span, from: e.target.value })}/>
        <span>~</span>
        <input aria-label="운영 대조 종료일" type="date" min={start} max={end} disabled={busy} value={span.to}
          onChange={e => selectSpan({ ...span, to: e.target.value })}/>
        <button disabled={busy} type="button" onClick={() => selectSpan(week)}>기준 주</button>
        <button disabled={busy || cutoff < start} type="button" onClick={() => selectSpan({ from: start, to: cutoff })}>누계 기간</button>
        <button disabled={busy} type="button" onClick={() => selectSpan({ from: start, to: end })}>전체 기간</button>
      </div>
      {busy && !review ? loading : <button type="button" className="hr-primary" disabled={!valid || busy} onClick={() => read(false)}>운영표 대조</button>}
    </div>
    {!valid && <small>조회 기간을 확인해 주세요.</small>}
    {end < yearEnd && <small>편성 자료 {end}까지 · {addDays(end, 1)} ~ {yearEnd} 별도 확인</small>}
    {error && !(review && ledger) && <p role="alert">{error}</p>}
    {ledger && <>
      {!!ledger.gaps.length && <details>
        <summary><span className="hr-attention">운영표 연결 보류 {fmt(ledger.gaps.reduce((n,g) => n+g.count,0))}건</span></summary>
        <div className="hr-scroll" tabIndex={0}>
          {ledger.gaps.map(g => <div className="hr-controls" key={g.date + g.reason}>
            <button type="button" disabled={busy} onClick={() => onOpenExchange(g.date)}>{g.date} 운영표</button>
            <small>{g.reason} · {g.count}건</small>
          </div>)}
        </div>
      </details>}
      <div className="hr-line">
        <div className="hr-controls">
          <select aria-label="실시 학급" value={group} disabled={busy} onChange={e => { selectGroup(e.target.value); resetView() }}>
            <option value="">전체 학급</option>{groups.map(g => <option key={g}>{g}</option>)}
          </select>
          <select aria-label="실시 교과" value={subject} disabled={busy} onChange={e => { selectSubject(e.target.value); resetView() }}>
            <option value="">전체 교과</option>{subjects.map(s => <option key={s}>{s}</option>)}
          </select>
          <small>편성 {fmt(counts.reduce((n,c) => n+c.planned,0))} · 운영 {fmt(counts.reduce((n,c) => n+c.operational,0))}
            {' · 실시 확인 '}{counts.some(c => c.completed+c.missed) ? fmt(counts.reduce((n,c) => n+c.completed,0)) : '—'}</small>
        </div>
        {!review && check}
      </div>
      {summary && <div ref={picker}><LedgerCloseout key={JSON.stringify([group,subject])} summary={summary} busy={busy}
        onFilter={resetView} onInspect={(selection, button) => { origin.current = button; inspect(selection); selectPage(0) }}/></div>}
      <details>
        <summary>조회 기간 전체 · 학급별 교과 시수 {counts.length}개</summary>
        <small>고사 인정은 편성에 포함합니다. 실시는 확인된 기록만 집계합니다.</small>
        <div className="hr-scroll" tabIndex={0} aria-label="학급별 실시 시수">
          <table><thead><tr><th>학급 · 교과</th><th>편성</th><th>고사 인정</th><th>운영</th><th>실시</th><th>미실시</th><th>미확인</th><th>예정</th></tr></thead>
            <tbody>{counts.map(c => <tr key={c.group+'/'+c.subject}><th scope="row">{c.group} · {c.subject}</th>
              <td>{c.planned}</td><td>{c.exams}</td><td>{c.operational || '—'}</td>
              <td>{c.completed+c.missed ? c.completed : '—'}</td><td>{c.completed+c.missed ? c.missed : '—'}</td>
              <td>{c.unknown || c.operational ? c.unknown : '—'}</td><td>{c.operational ? c.future : '—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </details>
      <div className="hr-line">
        {review ? <div className="hr-controls">
          <button type="button" disabled={busy} onClick={back}>마감 목록으로</button>
          <h3 tabIndex={-1} ref={heading}>{review.group} · {review.subject} · {review.checked ? '대조 내역' : review.filter} {filtered.length}교시</h3>
          {busy ? loading : check}
        </div> : <div className="hr-controls">{Object.entries(filters).map(([name, test]) =>
          <button type="button" key={name} aria-pressed={mode === name} disabled={busy}
            onClick={() => { selectMode(name); selectPage(0) }}>{name} {fmt(scoped.filter(test).length)}</button>)}</div>}
        <button type="button" disabled={busy || !filtered.length} onClick={() => download(span.from+'_'+span.to+'_운영대조', [
          ['날짜','학급','교시','학급표 원본','승인 반영','운영 교과','교환·이동','대조','실시 기록'],
          ...filtered.map(s => [s.date,s.group,s.period,s.original,s.planned,s.actual,s.exchange ?? '',comparison(s),outcome(s)]),
        ])}>대조 CSV</button>
      </div>
      {review && error && <p role="alert">{error}</p>}
      {filtered.length ? <>
        <div className="hr-scroll hr-ledger-slots" ref={resultList} tabIndex={0} aria-label="운영 대조 결과">
          <table><thead><tr><th>학급 · 교시</th><th>날짜</th><th>학급표</th><th>운영표</th><th>대조</th><th>실시 기록</th><th>보기</th></tr></thead>
            <tbody>{shown.map(s => <tr key={s.date+'/'+s.group+'/'+s.period}>
              <th scope="row">{s.group} · {s.period}교시</th><td>{s.date}</td>
              <td data-label="학급표">{s.original !== s.planned && (s.original || '—')+' → '}{s.planned || '—'}</td>
              <td data-label="운영표">{s.exchange && <small>{s.exchange} · </small>}{s.actual || '—'}</td>
              <td data-label="대조" className={changed(s) || uncertain(s) ? 'hr-attention' : ''}>{s.original !== s.planned && '승인 반영 · '}{comparison(s)}</td>
              <td data-label="실시 기록">{outcome(s) || '—'}</td>
              <td><button type="button" disabled={busy} onClick={() => onCompare(s.date,s.group,s.period)}>나이스</button>
                <button type="button" disabled={busy} onClick={() => onOpenExchange(s.date)}>운영</button></td>
            </tr>)}</tbody>
          </table>
        </div>
        {filtered.length > pageSize && <div className="hr-controls">
          <button type="button" disabled={!page} onClick={() => selectPage(page-1)}>이전</button>
          <small>{page+1} / {Math.ceil(filtered.length/pageSize)}</small>
          <button type="button" disabled={(page+1)*pageSize >= filtered.length} onClick={() => selectPage(page+1)}>다음</button>
        </div>}
      </> : <small>{scoped.length ? '해당하는 교시가 없습니다.' : '기간과 학급·교과를 확인해 주세요.'}</small>}
    </>}
  </section>
}
