import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { addDays, range } from '../../neis/contracts'
import type { HoursRow } from './analysis'
import { keyAt, validDate, type Correction, type Desk, type Edit, type Span } from './desk'
import { useEditImpact, type EditContext } from './EditImpact'
import { approvedDifferences, editImpact, rawSubject } from './edit-impact'
import type { Register } from './register'
import type { SwapCheck } from './swap-check'
import { useWeekChecks } from './useWeekChecks'
import { editedWeek, maxWeekSteps, pairChange, stageWeek, type WeekState, type WeekChange } from './weekly-edits'
import style from './weekly-editor.css?inline'

type Props={
  state:WeekState; groups:string[]; desk:Desk; periods:number; term:Span; register:Register
  entryCell?:HoursRow
  context:EditContext; today:string; onChange:(w:WeekState)=>void; preview:(plan:Correction,steps:Edit[][])=>void
}
type Cell={id:string;day:string;p:number;row?:HoursRow;lock:string}
const when=(day:string)=>day.slice(5).replace('-','/')+' '+'일월화수목금토'[new Date(day+'T00:00:00Z').getUTCDay()]
const caption=(cell:Cell)=>when(cell.day)+' '+cell.p+'교시 · '+(cell.row?.[4]||'빈칸')
const statuses={confirmed:'교환 가능',blocked:'교환 불가',reference:'참고 후보',unknown:'확인 필요'}
const position=(row:HoursRow)=>when(row[0])+' '+row[3]+'교시'

export function WeeklyEditor({state,groups,desk,periods,term,register,context,today,onChange,preview,entryCell}:Props) {
  const {group,day,cursor,history}=state
  const {report,staff,current,hoursStatus}=context
  const [second,target]=useState(''), [subject,pick]=useState('')
  const [over,hover]=useState('')
  const dragging=useRef('')
  const grid=useRef<HTMLTableElement>(null)
  const sourceButton=useRef<HTMLButtonElement>(null)
  const shortcut=useRef<HTMLButtonElement>(null)
  const detail=useRef<HTMLHeadingElement>(null)
  const start=range('timetable',day).from
  const data=useMemo(()=>editedWeek(register.rows,state),[register.rows,state])
  const {now,plan,steps,changed}=data
  const special=useMemo(()=>{
    const locked=new Map((report?approvedDifferences(register.rows,report):[])
      .map(r=>[keyAt([r.date,r.group,r.period]),r.subject]))
    for(const [id,subject] of report?.approvedCourses??[])locked.set(id,subject??'중복 확인')
    return locked
  },[register.rows,report])
  const names=useMemo(()=>new Map(staff?.rows.map(([d,c,p,s,n])=>[keyAt([d,c,p]),{s,n}])),[staff])
  const days=Array.from({length:7},(_,i)=>addDays(start,i)).filter((d,i)=>validDate(d,term)
    &&(i<5||Array.from({length:periods},(_,p)=>now.has(keyAt([d,group,p+1]))).some(Boolean)))
  const checks=useWeekChecks(context,days.filter(d=>d>=today&&data.open(d)))
  const cells:Cell[]=days.flatMap(d=>Array.from({length:periods},(_,i)=>{
    const p=i+1,id=keyAt([d,group,p]),row=now.get(id)
    const lock=special.has(id)?'승인 '+special.get(id):row&&row[6]!=='수업·활동'?row[6]:!data.open(d)?'수업 없음':''
    return {id,day:d,p,row,lock}
  }))
  // 전교표와 같은 원본 수업이 아직 편집 가능할 때만 강조한다. 수정 이력이나 교환 대상은 만들지 않는다.
  const [first,select]=useState(()=>entryCell&&current&&hoursStatus!=='pending'&&entryCell[0]===day
    ?cells.find(c=>c.row===entryCell&&!c.lock)?.id??'':'')
  const source=cells.find(c=>c.id===first&&!c.lock)
  const destination=cells.find(c=>c.id===second&&!c.lock)
  const original=source?.row
  function jumpTo(node:HTMLElement|null){
    node?.focus({preventScroll:true})
    node?.scrollIntoView({block:'center',inline:'nearest'})
  }
  // 전교표에서 편집을 열면 좁은 화면에서도 과목 선택을 바로 보여 준다.
  // 표 안에서 교환 상대를 고를 때는 사용자가 버튼을 누를 때만 이동한다.
  useLayoutEffect(()=>{
    if(shortcut.current?.getClientRects().length)jumpTo(detail.current)
    else sourceButton.current?.focus()
  },[])
  function pair(c:Cell):SwapCheck|undefined {
    if(!original||c.lock||c.id===first)return
    const stop=(reason:string):SwapCheck=>({status:'blocked',reason,sides:[]})
    if(!desk.subjects.includes(original[4])||c.row&&!desk.subjects.includes(c.row[4]))return stop('교환 대상이 아닌 과목입니다.')
    if(c.day<today||original[0]<today)return stop('지난 수업은 과목 변경으로 정정해 주세요.')
    if(c.row?.[5]===original[5])return stop('다른 과목을 선택해 주세요.')
    if(!c.row)return {status:'unknown',reason:'빈칸 이동 · 교사와 교실 배정 확인 필요',sides:[]}
    if(!checks.ready||!checks.swap)return {status:'unknown',reason:checks.busy?'교사·교실 확인 중…':'교사·교실 미확인',sides:[]}
    return checks.swap(original,c.row,plan.edits)
  }
  const options=new Map(cells.map(c=>[c.id,pair(c)]))
  const result=destination?options.get(destination.id):undefined
  const count=(s:SwapCheck['status'])=>cells.filter(c=>c.row&&options.get(c.id)?.status===s).length
  const nextSubject=subject==='__clear'?'':subject
  const isSingle=!!source&&!destination&&!!subject&&nextSubject!==(original?.[4]??'')
  const next:WeekChange|undefined=source&&original&&destination&&result&&result.status!=='blocked'
    ? pairChange(original,destination.day,destination.p,destination.row)
    :source&&isSingle?{note:!original?'배정':nextSubject?'과목 변경':'비우기',steps:[[[source.day,group,source.p,nextSubject]]]}:undefined
  const limit=!!next&&steps.length+next.steps.length>maxWeekSteps
  const after=useMemo(()=>next&&!limit?editedWeek(register.rows,stageWeek(state,next)).plan:plan,[register.rows,state,plan,first,second,subject,!!next,limit])
  const impact=useEditImpact(register.rows,after,context,true)
  const replacing=original&&isSingle&&original[0]>=today&&nextSubject&&!changed.has(first)&&checks.ready&&checks.replace
    ? checks.replace({date:original[0],className:group,period:original[3],from:original[5],to:rawSubject.get(nextSubject)??nextSubject},[])
    :undefined
  const waiting=checks.busy&&!!next&&!!source&&source.day>=today
  const mismatch=useMemo(()=>report&&plan.rows.length?editImpact(report,register.rows,plan).error:undefined,
    [register.rows,plan,report])
  const pending=hoursStatus==='pending'||!current
  function clear(){select('');target('');pick('');hover('');dragging.current=''}
  function change(update:Partial<WeekState>){clear();onChange({...state,...update})}
  function move(d:string){if(d)change({day:d<term.from?term.from:d>term.to?term.to:d})}
  function choose(c:Cell){
    if(c.lock||!current)return
    pick('')
    if(c.id===first){clear();return}
    if(original){target(second===c.id?'':c.id);return}
    select(c.id);target('')
  }
  function keyboard(e:KeyboardEvent<HTMLButtonElement>,x:number,y:number) {
    const a=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft')
    const b=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp')
    if(!a&&!b)return
    e.preventDefault()
    for(let i=x+a,j=y+b;i>=0&&i<days.length&&j>0&&j<=periods;i+=a,j+=b){
      const node=grid.current?.querySelector<HTMLButtonElement>('[data-x="'+i+'"][data-y="'+j+'"]:not(:disabled)')
      if(node){node.focus();break}
    }
  }
  function cellButton(c:Cell,x:number) {
    const {row,id,lock,p}=c
    const item=names.get(id), name=item&&row&&item.s===row[5]&&!changed.has(id)?item.n.join(' · '):''
    const option=options.get(id)
    const selected=id===first||id===second
    const note=lock||(first===id?'선택':option?(row?statuses[option.status]:option.status==='blocked'?'이동 불가':'이동'):changed.has(id)?'수정':name)
    return <button type="button" ref={source?.id===id?sourceButton:undefined}
      aria-label={caption(c)+(note?' · '+note:'')} aria-pressed={selected} disabled={!!lock}
      data-x={x} data-y={p} data-over={id===over} data-edited={changed.has(id)} data-check={option?.status}
      draggable={!!row&&!lock&&current} title={option?.reason||note||caption(c)}
      onDragStart={e=>{
        if(!current||!row||lock){e.preventDefault();return}
        dragging.current=id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-school-timetable-slot',id)
        select(id);target('');pick('')
      }} onDragOver={e=>{
        if(dragging.current&&id!==dragging.current&&!lock&&current){e.preventDefault();hover(id)}
      }} onDragEnd={()=>{hover('');dragging.current=''}}
      onDrop={e=>{
        e.preventDefault()
        if(!lock&&current&&dragging.current&&dragging.current!==id&&dragging.current===e.dataTransfer.getData('application/x-school-timetable-slot')){
          select(dragging.current);target(id);pick('')
        }
        dragging.current='';hover('')
      }}
      onClick={()=>choose(c)} onKeyDown={e=>keyboard(e,x,p)}>
      <strong>{row?.[4]||'–'}</strong>
      <small>{note==='수업 없음'?'':note}</small>
    </button>
  }
  const ordered=[...options].filter(([,r])=>r?.status==='confirmed'||r?.status==='reference')
    .sort((a,b)=>Number(a[1]?.status!=='confirmed')-Number(b[1]?.status!=='confirmed'))
  return <section className="we" aria-label="주간 편집" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();clear()}}}>
    <style>{style}</style>
    <div className="hr-line">
      <div className="hr-controls we-dates">
        <select aria-label="편집할 학급" value={group} disabled={cursor>0} onChange={e=>change({group:e.target.value,history:[]})}>
          {groups.map(c=><option key={c} value={c}>{c}반</option>)}
        </select>
        <button type="button" aria-label="편집 이전 주" disabled={start<=term.from} onClick={()=>move(addDays(day,-7))}>이전 주</button>
        <input aria-label="편집 기준일" type="date" min={term.from} max={term.to} value={day} onChange={e=>move(e.target.value)}/>
        <button type="button" aria-label="편집 다음 주" disabled={addDays(start,7)>term.to} onClick={()=>move(addDays(day,7))}>다음 주</button>
        {validDate(today,term)&&<button type="button" onClick={()=>move(today)}>오늘</button>}
      </div>
      <div className="hr-controls we-steps">
        <button type="button" disabled={!cursor} onClick={()=>change({cursor:cursor-1})}>↶ 되돌리기</button>
        <button type="button" disabled={cursor===history.length} onClick={()=>change({cursor:cursor+1})}>↷ 다시 실행</button>
        {source&&<button type="button" ref={shortcut} className="we-jump hr-primary" onClick={()=>jumpTo(detail.current)}>
          {destination?'두 칸 비교':original?'과목 변경':'과목 배정'} <span aria-hidden="true">↓</span>
        </button>}
      </div>
    </div>
    <div className="we-layout">
      <div className="we-grid">
        <div className="hr-line">
          <strong>{when(days[0]??day)} – {when(days[days.length-1]??day)}</strong>
          <small role="status">{checks.busy?'배정 확인 중…':original?'교환 가능 '+count('confirmed')+' · 참고 '+count('reference'):staff?'엑셀 담당 표시':'교시를 선택하거나 끌어 놓으세요'}</small>
          {checks.retry&&<button type="button" onClick={checks.retry}>배정 다시 확인</button>}
        </div>
        {days.some(d=>data.open(d))?<div className="we-scroll" tabIndex={0}>
          <table aria-label={group+'반 편집 시간표'} ref={grid}><thead><tr><th scope="col">교시</th>
            {days.map(d=><th scope="col" key={d} data-today={today===d}>{when(d)}</th>)}
          </tr></thead><tbody>{Array.from({length:periods},(_,i)=><tr key={i}><th scope="row">{i+1}</th>
            {days.map((d,x)=><td key={d}>{cellButton(cells[x*periods+i],x)}</td>)}
          </tr>)}</tbody></table>
        </div>:<p className="hr-muted">이번 주에 편집할 정규 수업이 없습니다.</p>}
      </div>
      <aside className="we-detail" aria-label="교시 비교">
        <div className="hr-line"><h3 ref={detail} tabIndex={-1}>{source?caption(source):'교시 선택'}</h3>
          {source&&<div className="hr-controls">
            <button type="button" className="we-jump" onClick={()=>jumpTo(sourceButton.current)}>선택한 칸으로 <span aria-hidden="true">↑</span></button>
            <button type="button" onClick={clear}>선택 해제</button>
          </div>}</div>
        {!source&&<p className="hr-muted">수업 두 칸을 골라 교환하거나 빈칸으로 옮기세요.</p>}
        {source&&!destination&&<>
          <select aria-label="새 과목" value={subject} onChange={e=>pick(e.target.value)}>
            <option value="">{original?'과목 변경':'과목 배정'}</option>
            {desk.subjects.filter(s=>s!==original?.[4]).map(s=><option key={s}>{s}</option>)}
            {original&&<option value="__clear">교시 비우기</option>}
          </select>
          {isSingle&&original&&nextSubject&&original[0]>=today&&<small className={replacing?.status==='conflict'?'hr-attention':''}>
            {replacing?replacing.teacher+' · '+replacing.room:'배정 확인 필요'}</small>}
          {!isSingle&&!!ordered.length&&<div className="we-suggestions">
            <strong>교환 후보</strong>
            {ordered.slice(0,4).map(([id,r])=>{
              const c=cells.find(item=>item.id===id)!
              return <button type="button" key={id} onClick={()=>choose(c)}>{caption(c)} <small>{statuses[r!.status]}</small></button>
            })}
          </div>}
        </>}
        {destination&&result&&<div className="we-pair" aria-live="polite" data-check={result.status}>
          <strong>{destination.row?'↔':'→'} {caption(destination)}</strong>
          <p>{result.reason}</p>
          {result.sides.map((side,i)=><div key={i}>
            <b>{(i?destination.row:original)?.[4]} → {position((i?original:destination.row)!)}</b>
            <p>{side.teacher} · {side.room}</p>
            {side.reason!==result.reason&&<small>{side.reason}</small>}
          </div>)}
          <button type="button" onClick={()=>target('')}>다른 교시 선택</button>
        </div>}
        {result?.input&&context.onOpenExchange&&!cursor&&!pending&&<button type="button" className="hr-primary"
          onClick={()=>context.onOpenExchange?.(day,result.input)}>교환 요청서 열기</button>}
        {next&&<button type="button" className={result?.input&&!cursor?'':'hr-primary'}
          disabled={waiting||pending||limit||replacing?.status==='conflict'} onClick={()=>{clear();onChange(stageWeek(state,next))}}>
          {limit?'편집 한도 도달':waiting?'배정 확인 중…':next.note+' · 편집안에 추가'}
        </button>}
        {next&&<small>편집안은 학급표에만 반영됩니다.</small>}
        <div className="we-history">
          <div className="hr-line"><strong>편집안 {plan.rows.length}칸</strong><small>{steps.length} / {maxWeekSteps}단계</small></div>
          {plan.rows.map(r=><button type="button" key={keyAt(r)} onClick={()=>{move(r[0]);select(keyAt(r))}}>
            {when(r[0])} {r[2]}교시 <b>{r[3]||'빈칸'} → {r[4]||'빈칸'}</b></button>)}
          {pending&&<small>승인 내역 확인 전 · 편집 보류</small>}
          {mismatch&&<small className="hr-attention">{mismatch}</small>}
          <button type="button" className="hr-primary" disabled={!plan.rows.length||pending||!!mismatch||!!next}
            onClick={()=>preview(plan,steps)}>편집안 검토</button>
        </div>
      </aside>
    </div>
    {impact}
  </section>
}
