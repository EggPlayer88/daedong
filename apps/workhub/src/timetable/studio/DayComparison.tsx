import { useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../../contracts'
import { range, type Lesson, type Snapshot } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import type { SupabaseConnection } from '../../connection/supabase-connection'
import { createPublishedRosterServer, type Published } from '../../teacher-roster/published'
import { compareDay, download, type Register } from './register'

type Props = { register:Register; day:string; onDate:(v:string)=>void; member: Membership; server:NeisServer; connection:SupabaseConnection; onOpenExchange:(v:string)=>void; today:string }
export function DayComparison({register,day,onDate,server,member,connection,onOpenExchange,today}:Props) {
  const published = useMemo(()=>createPublishedRosterServer(connection),[connection])
  const [plan,setPlan] = useState<Published>(), [live,setLive] = useState<Snapshot>()
  const [issue,setIssue] = useState(''), [busy,pending] = useState(false), [all,setAll] = useState(false)
  const [reload,retry] = useState(0), generation=useRef(0)
  const period = range('schedule',register.year+'-03-01')
  useEffect(()=>{
    const seq=++generation.current
    setIssue('');setPlan(undefined);setLive(undefined);pending(true)
    void published.get(member.id,day).then(value=>{ if(seq===generation.current)setPlan(value) }).catch(()=>{
      if(seq===generation.current)setIssue('확정 기본표를 불러오지 못했습니다.')
    }).finally(()=>{if(seq===generation.current)pending(false)})
    return ()=>{generation.current++}
  },[member.id,day,published,reload])
  async function refresh() {
    const id=generation.current
    setIssue('');pending(true)
    try {
      const span = {kind:'timetable' as const,year:register.year,from:day,to:day}
      const next=await server.refresh(member,span)
      if(id!==generation.current)return
      if (!next.configured||!next.canManage||next.errorCode||!next.fetchedAt) throw new Error()
      setLive(next)
    } catch {if(id===generation.current)setIssue('최신 나이스 조회에 실패했습니다. 표에는 직전 비교 결과가 남아 있습니다.')}
    finally {if(id===generation.current)pending(false)}
  }
  const data = plan?.date===day ? plan : undefined
  const latest = live?.from===day ? live : undefined
  const rows = data ? compareDay(day,register.rows,data,latest?.rows as Lesson[] | undefined) : []
  const visible = rows.filter(r=>all||r.status!=='일치'||(latest&&r.saved!==r.neis))
  const changes = rows.filter(x=>x.status==='교과 차이').length, matches = rows.filter(x=>x.status==='일치').length
  const canCompare = data?.available && data.plans.length>0
  return <section className="hr-card" aria-label="나이스와 확정 기본표 비교">
    <header className="hr-line"><div><h3>확정 기본표와 나이스</h3>
      <small>{latest?'나이스 확인 '+new Date(latest.fetchedAt!).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'기준 자료로 비교'} · 교환·휴업으로 달라질 수 있습니다.</small></div>
      <div className="hr-controls">
        <input aria-label="비교 날짜" type="date" min={period.from} max={period.to} value={day}
          onChange={e=>{const v=e.target.value;if(v>=period.from&&v<=period.to)onDate(v)}}/>
        <button type="button" disabled={busy||!data} onClick={refresh}>최신 나이스 비교</button>
      </div>
    </header>
    {issue&&<p role="alert">{issue} {!data&&<button type="button" onClick={()=>retry(n=>n+1)}>다시 확인</button>}</p>}
    {busy&&<p role="status">선택한 날짜의 시간표 확인 중…</p>}
    {data&&<>
      {!canCompare&&<p role="status">이 날짜에 적용된 확정 기본표가 없습니다. 나이스 자료만 표시합니다.</p>}
      <div className="hr-line"><div className="hr-controls">
        <strong>일치 {matches} · 교과 차이 {changes} · 확인 필요 {rows.length-changes-matches}</strong>
        <button type="button" aria-pressed={all} onClick={()=>setAll(!all)}>{all?'차이만 보기':'일치 포함'}</button></div>
        <div className="hr-controls">
          <button type="button" disabled={!visible.length} onClick={()=>download(day+'_시간표비교',[
            ['날짜','학급','교시','확정 기본표','나이스 기준',...(latest?['나이스 최신']:[]),'결과'],
            ...visible.map(r=>[day,r.group,r.period,r.published,r.saved,...(latest?[r.neis]:[]),r.status])
          ])}>비교 CSV</button>
          {canCompare&&day>=today&&<button type="button" className="hr-primary" onClick={()=>onOpenExchange(day)}>교환·변경 검토 →</button>}
        </div></div>
      {visible.length?<div className="hr-scroll" tabIndex={0} aria-label="비교한 교시">
        <table><thead><tr><th>학급</th><th>교시</th><th>확정 기본표</th><th>나이스 기준</th>{latest&&<th>나이스 최신</th>}<th>비교 결과</th></tr></thead>
        <tbody>{visible.map(r=><tr key={r.group+'/'+r.period}><th scope="row">{r.group}</th><td>{r.period}</td>
          <td>{r.published||'—'}</td><td>{r.saved||'—'}</td>{latest&&<td className={r.saved!==r.neis?'hr-attention':''}>{r.neis||'—'}</td>}
          <td className={r.status==='교과 차이'?'hr-attention':''}>{r.status}</td>
        </tr>)}</tbody></table>
      </div>:<p role="status">{rows.length?'확인할 차이가 없습니다.':'이 날짜에는 비교할 교시가 없습니다.'}</p>}
      {latest&&<small>최신 비교는 연간 시수와 확정 기본표를 변경하지 않습니다.</small>}
    </>}
  </section>
}
