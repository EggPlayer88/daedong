import { download } from './register'
import type { closeout } from './ledger-closeout'

type Summary = ReturnType<typeof closeout>
const signed = (n: number | null) => n === null ? '보류' : n > 0 ? '+' + n : String(n)

export function LedgerCloseout({ summary, busy }: { summary: Summary; busy: boolean }) {
  const { from, to, rows, planned, completed, exams, missed, unknown, gaps, unclear } = summary
  if (from > to) return <small>선택 기간은 편성 누계 기준일 이후입니다.</small>
  return <section className="hr-detail" aria-label="시수 마감 대조">
    <div className="hr-line">
      <strong>시수 마감 · {from} ~ {to}</strong>
      <small>선택 범위 · 승인 반영 {planned} · 실시 {completed} · 고사 인정 {exams}</small>
    </div>
    <div className="hr-controls">
      <span className={missed ? 'hr-attention' : ''}>미실시 {missed}</span>
      <span className={unknown ? 'hr-attention' : ''}>미확인 {unknown}</span>
      {!!gaps && <span className="hr-attention">학급·교시 미연결 {gaps}건 · 전체 차이 보류</span>}
      {!!unclear && <span className="hr-attention">교과 불명확 {unclear}개 반 · 해당 반 차이 보류</span>}
    </div>
    {!rows.length ? <small>선택한 범위에 대조할 교과가 없습니다.</small> : <details>
      <summary>학급·교과별 마감 차이 · {rows.length}개</summary>
      <div className="hr-line">
        <small>차이 = 실시 + 고사 인정 − 승인 반영 · 편성 누계 유지</small>
        <button type="button" disabled={busy} onClick={() => download(from+'_'+to+'_시수마감', [
          ['학급','교과','원본','승인 반영','운영','실시','고사 인정','미실시','미확인','실시와 고사 합계 − 승인 반영'],
          ...rows.map(c => [c.group,c.subject,c.original,c.planned,c.operational,c.completed,c.exams,c.missed,c.waiting,c.difference ?? '보류']),
        ])}>마감 CSV</button>
      </div>
      <div className="hr-scroll" tabIndex={0} aria-label="학급별 마감 차이">
        <table><thead><tr><th>학급 · 교과</th><th>차이</th><th>원본</th><th>승인 반영</th><th>운영</th><th>실시</th><th>고사 인정</th><th>미실시</th><th>미확인</th></tr></thead>
          <tbody>{rows.map(c => <tr key={c.group+'/'+c.subject}><th scope="row">{c.group} · {c.subject}</th>
            <td className={c.difference !== 0 ? 'hr-attention' : ''}>{signed(c.difference)}</td>
            <td>{c.original}</td><td>{c.planned}</td><td>{c.operational}</td><td>{c.completed}</td><td>{c.exams}</td>
            <td>{c.missed}</td><td>{c.waiting}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>}
  </section>
}
