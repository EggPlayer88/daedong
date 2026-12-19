import { useEffect, useMemo, useRef, useState } from 'react'
import { recoveryScope, usePendingRequest } from '../../app/pending-requests'
import { canonical, ServiceError } from '../../services/service-values'
import type { WorkspaceProps } from '../designer-model'
import { createTimetableInterventionsServer } from '../interventions-server'
import { interventionCommand, interventionInputProblem, interventionStateLabels, interventionSubmit } from '../interventions-domain'
import type { InterventionPreview } from '../interventions-contracts'
import { timetableDateOffset } from '../operations-calendar'
import type { HoursReport } from './analysis'
import { createAvailability, replacementInput } from './availability'
import { loadAvailability } from './availability-source'
import { simulateMakeup, type MakeupPick } from './makeup-plan'
import { loadReplacements, mergeReplacements } from './replacements'
import type { ResourceReview } from './useAvailability'

type Props = Pick<WorkspaceProps,'connection'|'member'> & {
  report:HoursReport; plan:MakeupPick[]; resources?:ResourceReview; focusPick?:MakeupPick
  onRequested?:(pick:MakeupPick)=>void
  onOpenExchange:(date:string)=>void; onLockChange?:(locked:boolean)=>void; onAccessLost:()=>void
}
const describe=(p:MakeupPick)=>`${p.className} · ${p.date} ${p.period}교시 · ${p.from} → ${p.to}`
type Checked={preview:InterventionPreview;pick:MakeupPick;context:string;check?:ResourceReview['check']}
export function PlanApproval(props:Props) {
  return <Approval key={recoveryScope(props.member)} {...props}/>
}

// 같은 교시의 교과·담당·교실을 함께 변경한다. 대강이나 맞교환으로 우회하지 않는다.
function Approval(props:Props) {
  const {member,connection,plan,report,resources,onOpenExchange}=props
  const server=useMemo(()=>createTimetableInterventionsServer(connection),[connection])
  const recovery=usePendingRequest(member,'timetableInterventions')
  const pending=recovery.request
  const [busy,setBusy]=useState(''),[notice,say]=useState(''),[error,warn]=useState('')
  const [checked,setChecked]=useState<Checked>(),[confirmed,confirm]=useState(false),[index,choose]=useState(0)
  const [sent,setSent]=useState<string[]>([]),[now,setNow]=useState(Date.now())
  const generation=useRef(0),running=useRef(false)
  const result=useMemo(()=>simulateMakeup(report,plan,resources?.check),[report,plan,resources?.check])
  const context=canonical([plan,report.cutoff,report.today,result.changes])
  const current=useRef(context); current.current=context
  const selected=plan[index]
  const valid=!!selected && !result.errors.size && !resources?.busy && !resources?.failed &&
    result.conditions.get(selected)?.status==='available' && !sent.includes(canonical(selected))
  const ready=checked&&checked.check===resources?.check&&checked.context===context&&valid&&canonical(checked.pick)===canonical(selected)?checked:undefined
  const preview=ready?.preview
  const expired=!!preview && Date.parse(preview.expiresAt)<=now
  const retry=useMemo(()=>{
    if(!pending)return
    try{
      const c=interventionCommand(pending.command)
      if(c.kind==='submit'&&c.preview.input.kind==='replace_course')return c.preview.input.pick
    }catch{return undefined}
  },[pending])
  useEffect(()=>()=>{generation.current++;running.current=false},[server])
  useEffect(()=>{
    setChecked(undefined);confirm(false);say('');warn('')
    choose(props.focusPick?Math.max(0,plan.indexOf(props.focusPick)):0)
  },[context,props.focusPick])
  useEffect(()=>{props.onLockChange?.(!!busy);return ()=>{props.onLockChange?.(false)}},[busy,props.onLockChange])
  useEffect(()=>{
    if(!preview)return
    const t=setInterval(()=>setNow(Date.now()),1000)
    return ()=>clearInterval(t)
  },[preview])
  async function inspect() {
    if (running.current||pending||!valid)return
    const epoch=++generation.current
    const live=()=>epoch===generation.current&&current.current===context
    running.current=true;setBusy('교사·교실과 승인 조건 확인 중…');warn('');say('');confirm(false);setChecked(undefined)
    try {
      const gate=await server.readiness(member.id)
      if(!live())return
      if(!gate.available)return warn('수업 변경 권한과 별도 승인 담당자 설정을 확인해 주세요.')
      const latest=await loadReplacements(connection,member.id,report.year)
      if(!live())return
      const updated=mergeReplacements(report,latest)
      if(updated.applied||updated.conflicts){
        resources?.refresh()
        return warn('앞서 승인된 변경이 있습니다. 연간 시수를 새로 확인해 주세요.')
      }
      const days=await loadAvailability(connection,member,[...new Set(plan.map(p=>p.date))].sort(),live)
      if(!live())return
      const day=days?.get(selected.date)
      if(!days||!day)return warn('최신 운영표를 다시 확인해 주세요.')
      const fresh=simulateMakeup(report,plan,createAvailability(days))
      const input=replacementInput(day,selected)
      if(!input||fresh.errors.size||fresh.conditions.get(selected)?.status!=='available') {
        resources?.refresh()
        return warn('교사·교실 또는 시수가 바뀌었습니다. 검토안을 다시 확인해 주세요.')
      }
      const src=await server.get(member.id,selected.date,timetableDateOffset(selected.date,1))
      if(!live())return
      const message=interventionInputProblem(input,src)
      if(message)return warn(message)
      if(src.requests.some(r=>(r.state==='awaiting_consent'||r.state==='awaiting_approval')&&r.changes.some(c=>c.after.id===input.lessonId))){
        resources?.refresh()
        return warn('이미 이 교시의 변경을 요청했습니다. 교환·변경에서 진행 상태를 확인하세요.')
      }
      const value=await server.preview(member.id,input,src)
      if(!live())return
      // 첫 조회와 서버의 미리보기 잠금 사이에 다른 창이 승인한 교시도 놓치지 않는다.
      if(!value.blockers.length){
        const result=await loadReplacements(connection,member.id,report.year)
        if(!live())return
        const latest=mergeReplacements(report,result)
        if(latest.applied||latest.conflicts){
          resources?.refresh()
          return warn('검토 중 승인 내역이 달라졌습니다. 연간 시수를 다시 확인해 주세요.')
        }
      }
      setNow(Date.now());setChecked({preview:value,pick:selected,context,check:resources?.check})
    } catch(e) {
      if(!live())return
      if(e instanceof ServiceError && ['INACTIVE_MEMBERSHIP','UNAUTHENTICATED','CANCELLED'].includes(e.code))props.onAccessLost()
      else warn('교과 보강 연결과 원래 공개판의 교사·교실·허용 교시를 확인해 주세요. 요청은 보내지 않았습니다.')
    } finally {if(epoch===generation.current){running.current=false;setBusy('')}}
  }
  async function submit(recover:boolean) {
    if(running.current)return
    if(recover ? !retry||!pending||pending.closeState==='closing' :
      !!pending||!confirmed||!preview||!!preview.blockers.length||!preview.changes.length||Date.parse(preview.expiresAt)<=Date.now())return
    const pick=recover?retry!:selected
    const key=recover?pending!.key:crypto.randomUUID()
    const epoch=++generation.current
    running.current=true;setBusy(recover?'원래 접수 결과 확인 중…':'교사 동의 요청 중…');warn('');say('')
    try {
      const command=recover?interventionCommand(pending!.command):interventionSubmit(preview!)
      if(!recover)recovery.put({command,key})
      const receipt=await (recover?server.recover(member.id,command,key):server.execute(member.id,command,key))
      if(epoch!==generation.current)return
      recovery.remove(key);setChecked(undefined);confirm(false)
      if(props.onRequested)props.onRequested(pick)
      else setSent(old=>[...old,canonical(pick)])
      resources?.refresh()
      say(describe(pick)+' · '+interventionStateLabels[receipt.status])
    } catch(e) {
      if(epoch!==generation.current)return
      if(!recover && e instanceof ServiceError && ['INVALID_INPUT','NOT_READY','NOT_FOUND','FORBIDDEN','CONFLICT','IDEMPOTENCY_CONFLICT','INACTIVE_MEMBERSHIP'].includes(e.code)){
        recovery.remove(key);setChecked(undefined);confirm(false);resources?.refresh()
        warn('수업·권한 또는 승인 조건이 달라졌습니다. 같은 반의 보강 요청과 최신 시수를 확인해 주세요.')
      } else warn('접수 결과를 확인하지 못했습니다. 원래 요청 번호로 확인해 주세요.')
    } finally {if(epoch===generation.current){running.current=false;setBusy('')}}
  }
  if(!plan.length&&!retry)return null
  const row=preview?.changes[0]
  return <section className="hr-card" aria-label="교과 보강 승인 요청">
    <h3>교과 보강 승인 요청</h3>
    <p>교사 동의와 별도 관리자 승인 후 반영됩니다. 같은 반의 같은 교과는 한 건씩 진행하세요.</p>
    {busy&&<p role="status">{busy}</p>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{error}</p>}
    {pending&&!busy?<div>
      <p>{retry&&describe(retry)} · 미확정 요청이 있습니다. 교환·변경에서 원래 요청을 확인할 수 있습니다.</p>
      {retry&&pending.closeState!=='closing'&&<button type="button" onClick={()=>void submit(true)}>원래 접수 결과 확인</button>}
      <button type="button" onClick={()=>onOpenExchange(retry?.date??selected?.date??report.today)}>교환·변경 검토</button>
    </div>:<>
      <div className="hr-controls">
        <select aria-label="승인 요청할 보강 교시" value={index} disabled={!!busy} onChange={e=>{choose(Number(e.target.value));setChecked(undefined);confirm(false);warn('')}}>
          {plan.map((p,i)=><option key={i} value={i}>{describe(p)}{sent.includes(canonical(p))?' · 접수됨':''}</option>)}
        </select>
        <button type="button" onClick={()=>void inspect()} disabled={!valid||!!busy}>승인 조건 확인</button>
      </div>
      {!busy&&!valid&&<p>{selected&&sent.includes(canonical(selected))?'교환·변경에서 진행 상태를 확인하세요.':'시수와 교사·교실 조건을 모두 확인한 교시만 요청할 수 있습니다.'}</p>}
      {!busy&&preview&&<>
        {row&&<p>{row.before?.label} · {row.before?.teachers.map(t=>t.name).join(', ')} → {row.after.label} · {row.after.teachers.map(t=>t.name).join(', ')} · {row.after.roomNames.join(', ')}</p>}
        {!!preview.blockers.length&&<ul>{preview.blockers.map(b=><li key={b.code}>{b.message}</li>)}</ul>}
        {expired?<p role="alert">검토 기한이 지났습니다. 승인 조건을 다시 확인하세요.</p>:!preview.blockers.length&&row&&<div className="hr-controls">
          <label><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>교시·교과·교사·교실을 확인했습니다.</label>
          <button type="button" disabled={!confirmed} onClick={()=>void submit(false)}>보강 승인 요청 보내기</button>
        </div>}
      </>}
    </>}
  </section>
}
