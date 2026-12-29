import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../../contracts'
import { addDays, range, type Lesson, type Snapshot } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import type { SupabaseConnection } from '../../connection/supabase-connection'
import { recoveryScope } from '../../services/recovery-scope'
import { createPublishedRosterServer, type Published } from '../../teacher-roster/published'
import { download, type Register } from './register'
import { TeacherCopyCheck } from './TeacherCopyCheck'
import { checkLatest, compareRange, comparisonCsv, comparisonDays, comparisonReasons, loadPlans,
  lostAccess, noteworthy, reviewable, slotKey, type Comparison } from './comparison'
import styles from './comparison.css?inline'

type Props = {
  register:Register; day:string; onDate:(v:string)=>void; member:Membership; server:NeisServer
  connection:SupabaseConnection; onOpenExchange:(v:string)=>void; today:string
  initialGroup?:string; initialPeriod?:number; onWeek?:(day:string,group:string)=>void
  onAccessLost?:()=>void; current?:boolean
}
type Result = { request:object; plans?:Published[]; latest?:Snapshot; busy?:boolean; issue?:string }
const short = (day:string) => day.slice(5).replace('-','/')+' ('+'일월화수목금토'[new Date(day+'T00:00:00Z').getUTCDay()]+')'
const key = (r:Comparison) => slotKey(r.date,r.group,r.period)
const denied = '조회 권한이나 소속이 바뀌었습니다. 다시 확인해 주세요.'

export function DayComparison(props:Props) {
  return <ComparisonPanel key={JSON.stringify([recoveryScope(props.member),props.register.year,props.initialGroup,props.initialPeriod])} {...props}/>
}

function ComparisonPanel({register,day,onDate,server,member,connection,onOpenExchange,today,initialGroup,initialPeriod,onWeek,onAccessLost,current=true}:Props) {
  const published = useMemo(()=>createPublishedRosterServer(connection),[connection])
  const [weekly,setWeekly] = useState(false), [group,pickGroup] = useState(initialGroup ?? '')
  const focus = initialPeriod && initialGroup ? slotKey(day,initialGroup,initialPeriod) : ''
  const [reason,filter] = useState(focus?'전체 교시':'특이사항'), [selected,select] = useState(focus)
  const [reload,retry] = useState(0), generation = useRef(0)
  const [result,setResult] = useState<Result>()
  const term = range('schedule',register.year+'-03-01')
  const days = useMemo(()=>comparisonDays(day, register.year, weekly),[day,register.year,weekly])
  const from = days[0], to = days[days.length-1]
  const request = useMemo(()=>({published,server,days,register,reload}),[published,server,days,register,reload])
  const data = result?.request === request ? result : undefined
  const busy = !data || !!data.busy
  useEffect(()=>{
    const seq=++generation.current
    const active=()=>seq===generation.current
    void loadPlans(days, d=>published.get(member.id,d), active).then(plans=>{
      if(active() && plans) setResult({request,plans})
    }).catch(e=>{
      if(!active())return
      if(lostAccess(e))onAccessLost?.()
      setResult({request, issue:lostAccess(e)?denied:'확정 기본표를 불러오지 못했습니다.'})
    })
    return ()=>{generation.current++}
  },[request])

  async function refresh() {
    if(!current || busy || !data?.plans) return
    const id=generation.current
    setResult({...data,busy:true,issue:''})
    try {
      const next=await server.refresh(member,{kind:'timetable',year:register.year,from,to})
      if(id!==generation.current)return
      const latest=checkLatest(next,member,days,register.year)
      setResult({request,plans:data.plans,latest})
    } catch(e) {
      if(id!==generation.current)return
      if(lostAccess(e))onAccessLost?.()
      setResult(lostAccess(e)?{request,issue:denied}:
        {...data,issue:'최신 나이스 조회에 실패했습니다. 직전 비교 결과를 표시합니다.'})
    }
  }

  const {plans,latest} = data ?? {}
  const rows = useMemo(()=>plans ? compareRange(register,plans,latest?.rows as Lesson[]|undefined) : [],[register,plans,latest])
  const groups = useMemo(()=>[...new Set([...register.rows.map(r=>r[2]),...rows.map(r=>r.group)])]
    .sort((a,b)=>a.localeCompare(b,'ko',{numeric:true})),[register,rows])
  const scope = rows.filter(r=>!group || r.group===group)
  const activeReason = !latest && reason==='원문 변동' ? '특이사항' : reason
  const visible = scope.filter(r=>activeReason==='전체 교시' || (activeReason==='특이사항' ? noteworthy(r) :
    activeReason==='원문 변동' ? r.changed : activeReason==='확인 필요' ? !['교과 차이','일치','집계 제외','고사'].includes(r.status) :
      r.status===activeReason))
  const count = (label:string)=>scope.filter(r=>r.status===label).length
  const differences = count('교과 차이'), matched = count('일치'), excluded = count('집계 제외')
  const exams = count('고사')
  const summary = {'교과 차이':differences, '확인 필요':scope.length-differences-matched-excluded-exams, '집계 제외':excluded, ...(exams && {'고사':exams}), '일치':matched}
  const reviewDay = !weekly && !visible.some(r=>key(r)===selected) &&
    (activeReason==='특이사항'?scope:visible).some(r=>reviewable(r,today))
  const missing = plans?.filter(p=>!p.available || !p.plans.length)
  const shift = (delta:number) => {
    const d=addDays(day,delta*(weekly?7:1))
    select('');if(reason==='원문 변동')filter('특이사항');onDate(d<term.from?term.from:d>term.to?term.to:d)
  }
  function setReason(value:string) {filter(value);select('')}
  function changeSpan(value:boolean) {
    if (weekly===value) return
    setWeekly(value);setReason('특이사항')
  }
  return <section className="hr-card hr-compare" aria-label="나이스와 확정 기본표 비교">
    <style>{styles}</style>
    <header className="hr-line"><div><h3>확정 기본표와 나이스</h3>
      <small>비교 전용 · 시수표와 교사 공개본은 바뀌지 않습니다.</small>
      <small>{latest?'나이스 확인 '+new Date(latest.fetchedAt!).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'기준 자료로 비교'}
        {weekly&&' · '+short(from)+' ~ '+short(to)}</small></div>
      <div className="hr-controls">
        <div className="hr-cmp-mode"><button type="button" aria-pressed={!weekly} onClick={()=>changeSpan(false)}>하루</button>
          <button type="button" aria-pressed={weekly} onClick={()=>changeSpan(true)}>주간 비교</button></div>
        <div className="hr-controls">
          <button type="button" aria-label={weekly?'이전 비교 주':'이전 비교일'} disabled={from<=term.from} onClick={()=>shift(-1)}>‹</button>
          <input aria-label="비교 날짜" type="date" min={term.from} max={term.to} value={day}
            onChange={e=>{const v=e.target.value;if(v>=term.from&&v<=term.to){select('');if(reason==='원문 변동')filter('특이사항');onDate(v)}}}/>
          <button type="button" aria-label={weekly?'다음 비교 주':'다음 비교일'} disabled={to>=term.to} onClick={()=>shift(1)}>›</button>
        </div>
        <button className="hr-primary" type="button" disabled={!current||busy||!plans} onClick={refresh}>최신 나이스 비교</button>
      </div>
    </header>
    {data?.issue&&<p role="alert">{data.issue} {!plans&&data.issue!==denied&&<button type="button" onClick={()=>retry(n=>n+1)}>다시 확인</button>}</p>}
    {busy&&<p role="status">{plans?'나이스 원문을 확인하고 있습니다…':weekly?'날짜별 확정 기본표를 확인하고 있습니다…':'선택한 날짜의 시간표 확인 중…'}</p>}
    {plans&&<>
      {!!missing?.length&&<p role="status">{weekly?'확정 기본표 없음 · '+missing.map(p=>short(p.date)).join(', '):
        '이 날짜에 적용된 확정 기본표가 없습니다. 나이스 자료만 표시합니다.'}</p>}
      {to>register.coverageEnd&&<p className="hr-muted">{register.coverageEnd} 이후에는 기준 자료가 없어 교과 차이를 집계하지 않습니다.</p>}
      <div className="hr-cmp-counts" role="group" aria-label="대조 결과별로 보기">
        {Object.entries(summary).map(([label,n])=><button type="button" key={label} aria-pressed={activeReason===label}
          onClick={()=>setReason(activeReason===label?'특이사항':label)}>{label} <b className={label==='교과 차이'&&n?'hr-attention':''}>{n}</b></button>)}
      </div>
      <div className="hr-line">
        <div className="hr-controls">
          <select aria-label="대조 학급" value={group} onChange={e=>{pickGroup(e.target.value);select('')}}>
            <option value="">모든 학급</option>{groups.map(g=><option key={g} value={g}>{g}반</option>)}</select>
          <select aria-label="대조 사유" value={activeReason} onChange={e=>setReason(e.target.value)}>
            {['특이사항','전체 교시','확인 필요',...(latest?['원문 변동']:[]),...comparisonReasons].map(v=><option key={v}>{v}</option>)}</select>
          <button type="button" onClick={()=>setReason(reason==='전체 교시'?'특이사항':'전체 교시')}>{reason==='전체 교시'?'차이만 보기':'일치 포함'}</button>
          <small>{visible.length}건</small>
        </div>
        <div className="hr-controls"><button type="button" disabled={busy||!visible.length} onClick={()=>download((weekly?from+'_'+to:day)+'_시간표비교',comparisonCsv(visible,!!latest))}>비교 CSV</button>
          {reviewDay&&<button type="button" disabled={busy} onClick={()=>onOpenExchange(day)}>교환·변경 검토 →</button>}</div>
      </div>
      {current&&!busy&&register.internal?.canConfirm&&register.desk&&<TeacherCopyCheck
        days={days} group={group} register={register} member={member} server={server} onAccessLost={onAccessLost}/>}
      {visible.length?<div className="hr-scroll" tabIndex={0} aria-label="비교한 교시">
        <table><thead><tr><th>학급 · 교시</th>{weekly&&<th>날짜</th>}<th>비교 결과</th><th>확정 기본표</th><th>{register.internal?.version?'시수 기준':'나이스 기준'}</th>{latest&&<th>{register.internal?.version?'공개 API 최신':'나이스 최신'}</th>}</tr></thead>
        <tbody>{visible.map(r=>{
          const open=selected===key(r),prior=register.beforeApproval?.get(key(r))
          return <Fragment key={key(r)}><tr data-active={open}>
            <th scope="row"><button type="button" aria-expanded={open} aria-label={r.date+' '+r.group+' '+r.period+'교시 상세'}
              onClick={()=>select(open?'':key(r))}>{r.group} · {r.period}교시 {open?'⌃':'›'}</button></th>
            {weekly&&<td>{short(r.date)}</td>}
            <td><span className={'hr-tag '+(r.status==='교과 차이'?'hr-attention':r.status==='일치'?'hr-met':'')}>{r.status}</span>
              {r.changed&&<small>원문 변동</small>}</td>
            <td>{r.published||'—'}</td><td>{r.saved||'—'}{prior&&<small>승인 · 변경 전 {prior[4]}</small>}</td>{latest&&<td className={r.changed?'hr-attention':''}>{r.neis||'—'}</td>}
          </tr>{open&&<tr><td colSpan={4+Number(weekly)+Number(!!latest)} className="hr-cmp-detail">
            <section aria-label="교시 상세">
              <b>{short(r.date)} · {r.group}반 {r.period}교시</b>
              <span>기본표 {r.published||'—'} · {register.internal?.version?(latest?'공개 API':'시수 기준'):'나이스'} {r.neis||'—'}{r.changed?(register.internal?.version?' · 시수 기준 ':' · 이전 ')+(r.saved||'—'):''}</span>
              {r.status==='집계 제외'&&<span>{r.category} · 시수 제외</span>}
              {r.status==='고사'&&<span>고사 · 교과 시수 포함 · 교환·변경 불가</span>}
              <div className="hr-controls">
                {onWeek&&<button type="button" onClick={()=>onWeek(r.date,r.group)}>학급 주간표</button>}
                {reviewable(r,today)&&<button type="button" disabled={busy} onClick={()=>onOpenExchange(r.date)}>교환·변경 검토 →</button>}
              </div>
            </section>
          </td></tr>}</Fragment>
        })}</tbody></table>
      </div>:<p role="status">{!scope.length?'비교할 교시가 없습니다.':activeReason!=='특이사항'?'선택한 조건에 해당하는 교시가 없습니다.':
        scope.length===excluded?'선택한 교시가 모두 집계 제외 대상입니다.':'확인할 차이가 없습니다.'}</p>}
      {latest&&<small>최신 비교는 연간 시수와 확정 기본표를 변경하지 않습니다.</small>}
    </>}
  </section>
}
