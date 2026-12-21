import { useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../../contracts'
import { NeisError } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import type { HoursReport } from './analysis'
import { encodeFile, internalReview, invalidFiles, localTime, matchesRegister, staffPreview, type StaffPreview } from './internal'
import { keyOf, type Register } from './register'
import { readShared, type SharedChange, type SharedState, type SharedTarget } from './shared'
import { simulateMakeup, type MakeupPick } from './makeup-plan'
import { Coverage } from './InternalTimetable'
import styles from './shared.css?inline'

const titles={targets:'학급별 목표',plan:'보강 검토안',staff:'엑셀 담당',history:'변경 이력'}
export type SharedTab=keyof typeof titles
type Props={
  tab:SharedTab; data:SharedState; register:Register; member:Membership; server:NeisServer; current:boolean
  report:HoursReport; plan:MakeupPick[]; onLoad:(p:MakeupPick[])=>void; canPlan:boolean; personal:boolean
  onChange:(next:SharedState)=>void; onBack:()=>void; onAccessLost:()=>void; onLock:(v:boolean)=>void
  onRefresh:()=>void
}
const fmt=(n:number)=>n.toLocaleString('ko-KR')
const weekly=(s:string)=>/^(0|[1-9]\d?)$/.test(s)&&Number(s)<=40
type Edited=Record<string,[string,string]>
type Review={change:SharedChange;title:string;details:string[]}
const pickText=(p:MakeupPick)=>p.className+'반 · '+p.date.slice(5).replace('-','/')+' '+p.period+'교시 · '+p.from+' → '+p.to

export function SharedDesk(props:Props){
  const {register,data,member,server}=props
  const [tab,open]=useState(props.tab)
  const [base,update]=useState(data)
  const [review,confirm]=useState<Review>(),[busy,wait]=useState(false),[issue,warn]=useState(''),[notice,say]=useState('')
  const [blocked,block]=useState(false),[dirty,edit]=useState(false)
  const [overwrite,replace]=useState(false)
  const generation=useRef(0),writing=useRef(false)
  const lock=useRef(props.onLock)
  lock.current=props.onLock
  const stale=blocked||base.version!==data.version||base.deskVersion!==data.deskVersion
  const disabled=!props.current||busy||stale
  useEffect(()=>()=>{generation.current++;lock.current(false)},[])
  useEffect(()=>{
    lock.current(busy||!!review||dirty)
    if(!busy&&!review&&!dirty)return
    const before=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',before)
    return ()=>window.removeEventListener('beforeunload',before)
  },[busy,review,dirty])
  function error(e:unknown,write:boolean){
    const code=e instanceof NeisError?e.code:''
    if(['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP','UNAUTHENTICATED'].includes(code))return props.onAccessLost()
    if(code==='INVALID_INPUT')return warn(tab==='staff'?'시간표 양식과 학교 명부에 있는 담당 교사를 확인하세요.':'교과와 입력값을 확인하세요.')
    if(write||code==='CONFLICT'){
      block(true)
      warn(code==='CONFLICT'?'다른 관리자가 먼저 저장했거나 시간표가 바뀌었습니다.':'저장 결과를 확인하지 못했습니다. 최신 변경 이력을 확인하세요.')
    }else warn('파일을 비교하지 못했습니다. 다시 시도하세요.')
  }
  async function inspect(files:File[]){
    if(disabled||writing.current||!files.length)return
    warn('');say('')
    if(invalidFiles(files))return warn('학기별 엑셀을 선택하세요. 파일당 최대 1MB입니다.')
    const n=++generation.current
    wait(true)
    try{
      const bytes=await Promise.all(files.map(encodeFile))
      if(n!==generation.current)return
      const raw=await server.previewInternal(member,register.year,bytes,true)
      if(n!==generation.current)return
      const result=internalReview(raw,member,register.year,files.length)
      const preview=staffPreview(result)
      if(!preview)return warn('담당 교사 표기가 없습니다.')
      if(!result.locked||!matchesRegister(preview,register.rows,register.internal))return warn('확정한 학급표와 일치하지 않습니다. 내부 시간표에서 차이를 먼저 확인하세요.')
      confirm({title:'명부와 일치하는 담당만 공유',change:{section:'staff',value:bytes},
        details:[preview.ranges.map(r=>r.semester+'학기').join(' · ')+' 담당 자료 갱신',
          '엑셀에 담당 표기 '+fmt(preview.rows.filter(r=>r[4].length).length)+'칸 · 동명이인과 명부에 없는 교사는 제외']})
    }catch(e){if(n===generation.current)error(e,false)}
    finally{if(n===generation.current)wait(false)}
  }
  async function save(){
    if(!review||disabled||writing.current||review.change.section==='plan'&&review.change.value.length&&!props.canPlan)return
    writing.current=true
    const n=++generation.current
    warn('');say('');wait(true)
    try{
      const raw=await server.desk(member,register.year,'share',{version:base.version,deskVersion:base.deskVersion,...review.change})
      if(n!==generation.current)return
      const next=readShared(raw,member,register)
      if(next.version!==base.version+1||!next.history[0]?.mine||next.history[0].section!==review.change.section)throw new Error()
      props.onChange(next);update(next);edit(false);confirm(undefined)
      say(titles[review.change.section]+' 저장 완료 · '+next.version+'판')
    }catch(e){if(n===generation.current)error(e,true)}
    finally{if(n===generation.current){wait(false);writing.current=false}}
  }
  const sim=useMemo(()=>simulateMakeup(props.report,props.plan),[props.report,props.plan])
  const prior=useMemo(()=>simulateMakeup(props.report,base.plan),[props.report,base.plan])
  const priorOK=props.canPlan&&base.planCurrent&&!prior.errors.size
  const equal=props.plan.length===base.plan.length&&props.plan.every((p,i)=>{
    const q=base.plan[i]
    return p.date===q.date&&p.period===q.period&&p.className===q.className&&p.from===q.from&&p.to===q.to
  })
  const close=()=>{confirm(undefined);warn('');say('');replace(false);edit(false)}
  const back=()=>{close();props.onBack()}
  return <section className="hr-card hr-shared" aria-label="관리자 공동 자료">
    <style>{styles}</style>
    <header className="hr-line">
      <div><h2>공동 자료</h2><small>{register.year}학년도 · 시간표 관리자 전용{base.version?' · '+base.version+'판':''}</small></div>
      <button type="button" disabled={busy} onClick={back}>{dirty||review?'편집 취소하고 돌아가기':'시수표로 돌아가기'}</button>
    </header>
    <div className="hr-controls hr-nav">
      {(Object.keys(titles) as SharedTab[]).map(t=><button key={t} type="button" disabled={busy||!!review||dirty}
        aria-pressed={tab===t} onClick={()=>{close();open(t)}}>{titles[t]}</button>)}
    </div>
    {issue&&<p role="alert">{issue}</p>}
    {stale&&<div className="hr-line"><strong>최신판 확인 필요</strong>
      <button type="button" disabled={busy} onClick={props.onRefresh}>편집 취소 · 최신판 확인</button></div>}
    {busy&&<p role="status">{writing.current?'공동 자료 저장 중…':'담당 교시 비교 중…'}</p>}
    {notice&&<p role="status" className="hr-met">{notice}</p>}
    {review&&<div className="hr-share-review">
      <h3>{review.title}</h3><ul>{review.details.map((text,i)=><li key={i}>{text}</li>)}</ul>
      <small>관리실에서만 사용합니다. 수업·교사 공개본은 그대로 유지됩니다.</small>
      <div className="hr-controls">
        <button type="button" disabled={busy} onClick={()=>{confirm(undefined);warn('')}}>다시 검토</button>
        <button type="button" className="hr-primary" disabled={disabled||review.change.section==='plan'&&!!review.change.value.length&&!props.canPlan}
          onClick={()=>void save()}>공동 자료 확정</button>
      </div>
    </div>}
    <fieldset disabled={disabled||!!review} hidden={!!review}>
      {tab==='targets'&&<Targets key={base.version} groupList={Array.from(new Set(register.rows.map(r=>r[2]))).sort()}
        data={base} register={register} onDirty={edit} onReview={confirm}/>}
      {tab==='staff'&&<>
        <div className="hr-line">
          <div><h3>운영 수업·보강 담당</h3><small>확정한 학기의 전체 시간표 · 명부에 있는 가입 전 교사도 포함</small></div>
          <label className="hr-file">담당 엑셀 선택<input type="file" aria-label="공동 담당 엑셀 선택" accept=".xlsx" multiple
            onChange={e=>{void inspect(Array.from(e.target.files??[]));e.target.value=''}}/></label>
        </div>
        {!base.staffCurrent?<p role="alert">시간표나 명부가 바뀌었습니다. 해당 학기 엑셀을 다시 선택하세요.</p>:
          base.staff?<Staff key={base.version} staff={base.staff}/>:<p>공유한 담당이 없습니다.</p>}
        {(base.staff||!base.staffCurrent)&&<button type="button" onClick={()=>confirm({title:'공동 담당 해제',change:{section:'staff',value:[]},
          details:['전체 학기의 공동 담당 자료를 해제합니다.']})}>공동 담당 해제</button>}
      </>}
      {tab==='plan'&&<>
        {props.personal&&<p>내 설정으로 비교 중입니다. 학교 기준으로 복귀한 뒤 검토하세요.</p>}
        <div className="hr-line"><h3>공동 검토안 · {base.plan.length}교시</h3>
          {base.plan.length>0&&<div className="hr-controls">
            <button type="button" disabled={!priorOK||equal} onClick={()=>{
              if(props.plan.length&&!overwrite){replace(true);return}
              props.onLoad([...base.plan])
            }}>{overwrite?'내 선택을 바꾸고 불러오기':'보강 추천으로 불러오기'}</button>
            <button type="button" onClick={()=>confirm({title:'검토안 비우기',change:{section:'plan',value:[]},
              details:['공동 검토안 '+base.plan.length+'교시 해제']})}>비우기</button>
          </div>}
        </div>
        {!!base.plan.length&&(!base.planCurrent||!!prior.errors.size)&&<strong>기준 변경 · 보강 추천에서 다시 검토하세요.</strong>}
        <ul>{base.plan.map((p,i)=><li key={i}>{pickText(p)} {prior.errors.get(i)}</li>)}</ul>
        <div className="hr-line"><div><h3>내 선택 · {props.plan.length}교시</h3>
          <small>{props.plan.length?'담당자 동의와 운영 승인은 별도입니다.':'보강 추천에서 교시를 먼저 담으세요.'}</small></div>
          <button type="button" disabled={!props.canPlan||!props.plan.length||!!sim.errors.size||equal&&base.planCurrent}
            onClick={()=>confirm({title:base.plan.length?'공동 검토안 교체':'보강 검토안 공유',
              change:{section:'plan',value:props.plan},details:props.plan.map(pickText)})}>내 선택 공유</button>
        </div>
        <ul>{props.plan.map((p,i)=><li key={i}>{pickText(p)} {sim.errors.get(i)}</li>)}</ul>
      </>}
      {tab==='history'&&(base.history.length?<div className="hr-scroll"><table aria-label="공동 자료 변경 이력">
        <thead><tr><th>판</th><th>변경일</th><th>관리자</th><th>저장 항목</th><th>저장 수</th></tr></thead>
        <tbody>{base.history.map(h=><tr key={h.version}><th>{h.version}</th><td>{localTime(h.at)}</td>
          <td>{h.mine?'나':'다른 관리자'}</td><td>{titles[h.section]}</td><td>{fmt(h.count)}</td></tr>)}</tbody>
      </table></div>:<p>아직 공유한 자료가 없습니다.</p>)}
    </fieldset>
  </section>
}

function Targets({register,data,groupList,onDirty,onReview}:{
  register:Register;data:SharedState;groupList:string[];onDirty:(v:boolean)=>void;onReview:(v:Review)=>void
}){
  const [group,pick]=useState(groupList[0]),[edits,change]=useState<Edited>({})
  const weeks=register.curriculum?.termWeeks
  const rows=groupList.flatMap(c=>register.curriculum?.rows.filter(r=>String(r.grade)===c.split('-')[0]).map(r=>{
    const id=keyOf(c,r.subject), prior=data.targets.find(t=>t[0]===c&&t[1]===r.subject)
    const before=[String(prior?.[2]??r.firstWeekly),String(prior?.[3]??r.weekly)]
    const [a,b]=edits[id]??before
    return {c,r,id,a,b,prior,before,valid:weekly(a)&&weekly(b),dirty:a!==before[0]||b!==before[1]}
  })??[])
  const diff=rows.filter(row=>row.dirty)
  useEffect(()=>onDirty(!!diff.length),[diff.length,onDirty])
  if(!weeks)return <p>학기별 시수표가 필요합니다.</p>
  const values=rows.filter(({a,b,r})=>Number(a)!==r.firstWeekly||Number(b)!==r.weekly)
    .map(({c,r,a,b}):SharedTarget=>[c,r.subject,Number(a),Number(b)])
  const annual=(a:string,b:string)=>(Number(a)+Number(b))*weeks
  return <>
    <div className="hr-line"><div className="hr-controls">
      <select aria-label="공동 목표 학급" value={group} onChange={e=>pick(e.target.value)}>
        {groupList.map(c=><option key={c} value={c}>{c}반</option>)}
      </select><small>학기별 주당 시수 × {weeks}주</small></div>
      <div className="hr-controls"><button type="button" disabled={!diff.length} onClick={()=>change({})}>변경 취소</button>
        <button type="button" className="hr-primary" disabled={!diff.length||diff.some(d=>!d.valid)}
          onClick={()=>onReview({change:{section:'targets',value:values},title:'공동 목표 변경',
            details:diff.map(({c,r,a,b,before})=>c+' '+r.subject+' · 주당 '+before.join('/')+' → '+a+'/'+b+' · 연간 '+annual(before[0],before[1])+' → '+annual(a,b)+'시간')})}>
          변경 검토 {diff.length}건</button></div>
    </div>
    {diff.some(r=>!r.valid)&&<p role="alert">주당 0~40 사이 정수를 입력하세요.</p>}
    <div className="hr-scroll"><table aria-label="공동 목표 주당 시수">
      <thead><tr><th>교과</th><th>1학기</th><th>2학기</th><th>연간</th><th>기준</th></tr></thead>
      <tbody>{rows.filter(r=>r.c===group).map(({id,r,a,b,valid,dirty,prior})=>
        <tr key={id} data-edited={dirty}><th scope="row">{r.subject}</th>
          {[a,b].map((v,i)=><td key={i}><input aria-label={group+' '+r.subject+' '+(i+1)+'학기 주당'} inputMode="numeric" maxLength={2}
            value={v} aria-invalid={!weekly(v)} onChange={e=>change({...edits,[id]:i?[a,e.target.value]:[e.target.value,b]})}/></td>)}
          <td>{valid?annual(a,b):'—'}</td>
          <td>{prior||dirty?<button type="button" aria-label={group+' '+r.subject+' 원래 기준으로'} onClick={()=>
            change({...edits,[id]:[String(r.firstWeekly),String(r.weekly)]})}>원래대로</button>:'시수표'}</td>
        </tr>)}</tbody>
    </table></div>
  </>
}

function Staff({staff}:{staff:StaffPreview}){
  const [day,pick]=useState(staff.rows[0]?.[0]??'')
  const rows=staff.rows.filter(r=>r[0]===day&&r[3])
  const lessons=staff.rows.filter(r=>r[3])
  const matched=lessons.filter(r=>r[4].length).length
  const dates=Array.from(new Set(staff.rows.map(r=>r[0]))).sort()
  const groups=Array.from(new Set(rows.map(r=>r[1]))).sort()
  const map=new Map(rows.map(r=>[r[1]+'/'+r[2],r]))
  return <>
    <Coverage ranges={staff.ranges}/>
    <div className="hr-line"><select aria-label="공동 담당 날짜" value={day} onChange={e=>pick(e.target.value)}>
      {dates.map(d=><option key={d}>{d}</option>)}
    </select><small>전체 · 명부 일치 {fmt(matched)}칸 · 담당 미확인 {fmt(lessons.length-matched)}칸</small></div>
    {rows.length?<div className="hr-scroll"><table aria-label="교시별 공동 담당"><thead><tr><th>교시</th>
      {groups.map(g=><th key={g}>{g}</th>)}</tr></thead>
      <tbody>{Array.from(new Set(rows.map(r=>r[2]))).sort((a,b)=>a-b).map(p=><tr key={p}><th>{p}</th>
        {groups.map(g=>{const r=map.get(g+'/'+p)
          return <td key={g}>{r?<>{r[3]}<small>{r[4].join(' · ')||'미확인'}</small></>:'—'}</td>})}
      </tr>)}</tbody>
    </table></div>:<p>이 날짜의 담당 수업이 없습니다.</p>}
  </>
}
