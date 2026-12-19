import { useEffect, useMemo, useState } from 'react'
import type { WorkspaceProps } from '../designer-model'
import type { HoursReport, HoursRow } from './analysis'
import { createAvailability, type AvailabilityCheck } from './availability'
import { loadAvailability } from './availability-source'
import { lostAccess } from './comparison'
import type { Correction, Span } from './desk'
import { approvedDifferences, editImpact, publishedDifferences } from './edit-impact'
import type { StaffPreview } from './internal'
import type { MakeupPick } from './makeup-plan'

export type EditContext = {
  connection?:WorkspaceProps['connection']; member:WorkspaceProps['member']; current:boolean
  report?:HoursReport; hoursStatus?:'school'|'custom'|'pending'
  staff?:StaffPreview
  onAccessLost:()=>void; onOpenExchange?:(date:string,proposal?:import('../operations-contracts').ExchangeInput)=>void
}
const position = (row:{date:string;period:number}) => row.date.slice(5).replace('-','/')+' '+row.period+'교시'

// 날짜 두 개까지의 기존 읽기 전용 자료를 재사용한다. 날짜나 학교의 최신 판이 바뀌면 이전 응답을 제외한다.
function useChecks(picks:MakeupPick[], context:EditContext) {
  const {member, connection, report, current, onAccessLost, staff} = context
  const days = [...new Set(picks.filter(p => p.from && p.to && report && p.date >= report.today).map(p=>p.date))].sort().join(',')
  const [attempt, retry] = useState(0)
  const request = useMemo(() => days && current && connection && report
    ? {connection,member,days:days.split(','),staff,report} : undefined, [days,current,connection,member,report,staff,attempt])
  const [result, set] = useState<{request:typeof request; check?:AvailabilityCheck}>()
  useEffect(() => {
    if (!request) return
    let active = true
    void loadAvailability(request.connection, request.member, request.days, () => active).then(data => {
      if (active) set({request, check:data ? createAvailability(data,request.staff,request.report) : undefined})
    }).catch(error => {
      if (!active) return
      if (lostAccess(error)) onAccessLost()
      else set({request})
    })
    return () => {active = false}
  }, [request])
  if (!request || request !== result?.request) return {busy:!!request}
  return {check:result.check, retry:() => retry(v => v+1)}
}

function ResourceLine({pick, peers, check}:{pick:MakeupPick; peers:MakeupPick[]; check:AvailabilityCheck}) {
  const result = check(pick, peers)
  const weekly = result.status === 'unknown' && check.weekly?.(pick,peers)
  const reference = weekly && check.excel?.(pick) ? '엑셀 담당 대조' : '기본표상 공강'
  const teacher = result.teacherStatus === 'unknown' ? '교사 미확인' : result.teacher
  const room = result.roomStatus === 'unknown' ? '교실 미확인' : result.room
  return <div>
    <p className={result.status === 'conflict' ? 'hr-attention' : result.status === 'available' ? 'hr-met' : ''}>
      {position(pick)} · {weekly ? reference+' · 운영표 미확인' : teacher+' · '+room}
    </p>
    {!weekly && result.reason && <small>{result.reason}</small>}
  </div>
}

export function useEditImpact(rows:HoursRow[], plan:Correction|undefined, context:EditContext, hoursOnly=false) {
  const {report,hoursStatus,current} = context
  const impact = useMemo(() => plan && current && report && hoursStatus !== 'pending'
    ? editImpact(report,rows,plan) : undefined,[rows,report,plan,current,hoursStatus])
  const picks = hoursOnly ? [] : impact?.picks ?? []
  const {busy,check,retry} = useChecks(picks,context)
  if (!plan || !report || !plan.rows.some(r=>r[3]!==r[4])) return null
  if (!impact || impact.error) return <p className="hr-attention">{impact?.error ?? '승인 내역 확인 전 · 변경 후 시수 미산출'}</p>
  const changes = impact.changes
  return <section className="hr-detail" aria-label="변경 후 시수와 배정">
    <div className="hr-line"><strong>{changes.length?'변경 후 시수':'시수 변동 없음'}</strong>
      <small>{!!impact.matched && '승인 반영됨 '+impact.matched+'칸 · '}{hoursStatus==='custom'?'개인 목표':'학교 기준'}</small></div>
    {changes.length>0 && <div className="hr-scroll" tabIndex={0}>
      <table aria-label="학급별 시수 변화"><thead>
        <tr><th>학급 · 교과</th><th>편성 누계</th><th>학년 말</th><th>목표</th><th>목표 대비</th></tr>
      </thead>
      <tbody>{changes.map(c => <tr key={c.group+'/'+c.subject}>
        <th scope="row">{c.group} · {c.subject}</th>
        <td>{c.completed===c.current ? c.completed : c.completed+' → '+c.current}</td>
        <td>{c.before===c.after ? c.before : c.before+' → '+c.after}</td>
        <td>{c.target??'—'}</td>
        <td className={c.target!==null && c.after<c.target?'hr-attention':''}>{c.target===null?'미설정':
          c.target>c.after?(c.target-c.after)+' 부족':c.target===c.after?'충족':'+'+(c.after-c.target)}</td>
      </tr>)}</tbody></table></div>}
    {picks.length>0 && <div className="hr-line" role="status">
      {picks.map(p => <div key={p.date+'/'+p.period}>
        {p.date < report.today ? <small>{position(p)} · 지난 수업</small> :
          !p.from || !p.to ? <small>{position(p)} · {p.to?'신규 배정 필요':'기존 배정 확인 필요'}</small> :
          check ? <ResourceLine pick={p} peers={picks.filter(q=>q!==p)} check={check}/> :
            <small>{position(p)} · {busy?'교사·교실 확인 중…':'교사·교실 미확인'}</small>}
      </div>)}
      {retry && <button type="button" onClick={retry}>배정 다시 확인</button>}
    </div>}
  </section>
}

export function PublicationWarning({rows,span,context}:{rows:HoursRow[]; span:Span; context:EditContext}) {
  const {report,current,hoursStatus} = context
  const differences = useMemo(()=>report && current ? approvedDifferences(rows,report) : [],[rows,report,current])
  if (!report) return null
  if (!current || hoursStatus==='pending') return <p className="hr-attention">승인한 수업과의 차이 미확인</p>
  const list = publishedDifferences(differences,span)
  return list.length ? <details>
    <summary><span className="hr-attention">승인한 교과와 {list.length}칸 차이 · 학급표 기준으로 공개</span></summary>
    <div className="hr-scroll" tabIndex={0}>{list.map(r=>
      <p key={[r.date,r.group,r.period].join('/')}>{position(r)} · {r.group}반 · 공개 {r.before || '빈칸'} / 승인 {r.subject}</p>)}</div>
  </details> : null
}
