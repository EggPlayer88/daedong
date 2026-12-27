import { useRef, useState } from 'react'
import { download } from './register'
import type { closeout } from './ledger-closeout'
import { filterNames, reviewFilters, type Review, type ReviewFilter } from './ledger-review'

type Summary = ReturnType<typeof closeout>
const signed = (n: number | null) => n === null ? '보류' : n > 0 ? '+' + n : String(n)

type Props = {
  summary: Summary; busy: boolean
  onInspect: (review: Review, button: HTMLButtonElement) => void
  onFilter: () => void
}

export function LedgerCloseout({ summary, busy, onInspect, onFilter }: Props) {
  const [filter, choose] = useState<ReviewFilter>('전체')
  const list = useRef<HTMLDetailsElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const { from, to, rows, planned, completed, exams, missed, unknown, gaps, unclear } = summary
  if (from > to) return <small>선택 기간은 편성 누계 기준일 이후입니다.</small>
  const visible = rows.filter(reviewFilters[filter])
  function pick(name: ReviewFilter) {
    choose(name)
    onFilter()
    if (list.current) list.current.open = true
    scroll.current?.scrollTo(0, 0)
  }
  return <section className="hr-detail hr-closeout" aria-label="시수 마감 대조">
    <div className="hr-line">
      <strong>시수 마감 · {from} ~ {to}</strong>
      <small>선택 범위 · 승인 반영 {planned} · 실시 {completed} · 고사 인정 {exams}</small>
    </div>
    <div className="hr-controls">
      <span className={missed ? 'hr-attention' : ''}>미실시 {missed}교시</span>
      <span className={unknown ? 'hr-attention' : ''}>미확인 {unknown}교시</span>
      {!!gaps && <span className="hr-attention">학급·교시 미연결 {gaps}건 · 전체 차이 보류</span>}
      {!!unclear && <span className="hr-attention">교과 불명확 {unclear}개 반 · 해당 반 차이 보류</span>}
    </div>
    {summary.examConflicts > 0 && <p className="hr-attention" role="status">
      고사 운영 충돌 {summary.examConflicts}교시 · 고사 인정과 관련 교과의 마감 차이를 보류했습니다.
      미확인 목록에서 해당 교시를 열어 시험 연기·휴업 여부와 운영 수업을 확인하세요.
    </p>}
    {!rows.length ? <small>선택한 범위에 대조할 교과가 없습니다.</small> : <>
    <div className="hr-controls hr-ledger-filter" role="group" aria-label="마감 교과 필터">
      {filterNames.map(name => <button key={name} type="button" disabled={busy}
        aria-label={name} aria-pressed={filter === name} onClick={() => pick(name)}>
        {name}<b>{rows.filter(reviewFilters[name]).length}개</b>
      </button>)}
    </div>
    <details ref={list}>
      <summary>학급·교과별 마감 차이 · {visible.length}개</summary>
      <div className="hr-line">
        <small>차이 = 실시 + 고사 인정 − 승인 반영 · 편성 누계 유지</small>
        <button type="button" disabled={busy} title="마감 교과 필터 적용 전 전체" onClick={() => download(from+'_'+to+'_시수마감', [
          ['학급','교과','원본','승인 반영','운영','실시','고사 인정','미실시','미확인','실시와 고사 합계 − 승인 반영'],
          ...rows.map(c => [c.group,c.subject,c.original,c.planned,c.operational,c.completed,c.exams,c.missed,c.waiting,c.difference ?? '보류']),
        ])}>마감 CSV</button>
      </div>
      {!visible.length ? <small role="status">해당하는 학급·교과가 없습니다.</small> :
      <div ref={scroll} className="hr-scroll hr-ledger-rows" tabIndex={0} aria-label="학급별 마감 차이">
        <table><thead><tr><th>학급 · 교과</th><th>차이</th><th>원본</th><th>승인 반영</th><th>운영</th><th>실시</th><th>고사 인정</th><th>미실시</th><th>미확인</th></tr></thead>
          <tbody>{visible.map(c => <tr key={c.group+'/'+c.subject}><th scope="row">
            <button type="button" disabled={busy} aria-label={c.group+' '+c.subject+' 마감 교시 보기'}
              onClick={e => onInspect({ group:c.group, subject:c.subject, filter }, e.currentTarget)}>
              {c.group} · {c.subject} <span aria-hidden="true">›</span>
            </button></th>
            <td data-label="차이" className={c.difference !== 0 ? 'hr-attention' : ''}>{signed(c.difference)}</td>
            <td data-label="원본">{c.original}</td><td data-label="승인 반영">{c.planned}</td><td data-label="운영">{c.operational}</td>
            <td data-label="실시">{c.completed}</td><td data-label="고사 인정">{c.exams}</td>
            <td data-label="미실시">{c.missed}</td><td data-label="미확인">{c.waiting}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </details></>}
  </section>
}
