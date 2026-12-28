import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import type {CalendarEvent,Membership} from '../contracts'
import {useEditDraft} from '../app/edit-drafts'
import {recoveryScope,usePendingRequest} from '../app/pending-requests'
import type {NeisServer} from './server'
import {academicYear,range,type Snapshot,type Schedule,type Selection,NeisError} from './contracts'
import {checkedScheduleRows, overlappingReplacement, reviewLabels, scheduleReview, retainSelections} from './schedule-review'
import './neis.css'
import {message,Updated} from './shared'
const useBrowserLayoutEffect=typeof window==='undefined'?useEffect:useLayoutEffect
type Props={server:NeisServer;member:Membership;date:string;onLock?:(v:boolean)=>void;onUpdated?:()=>void}
type ReviewMemory={year:number;chosen:Record<string,Selection>;filter:string;page:number}
export function NeisCalendar(props:Props){
 return <SchedulePanel key={recoveryScope(props.member)} {...props}/>
}
function SchedulePanel({server,member,date,onLock,onUpdated}:Props){
 const memory=useEditDraft<ReviewMemory>(member,'neis-schedule-selection')
 const[year,setYear]=useState(memory.initial?.year??academicYear(date)),[data,setData]=useState<Snapshot>(),[events,setEvents]=useState<CalendarEvent[]>([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
 const[chosen,setChosen]=useState<Record<string,Selection>>(memory.initial?.chosen??{}),[confirmed,setConfirmed]=useState(false),[filter,setFilter]=useState(memory.initial?.filter??'pending'),[page,setPage]=useState(memory.initial?.page??0)
 const currentSelection=useRef(chosen)
 useBrowserLayoutEffect(()=>{
  currentSelection.current=chosen
  if(!Object.keys(chosen).length){memory.remove();return}
  const retained=Object.fromEntries(Object.entries(chosen).map(([id,item])=>[id,{...item,overwrite:false}]))
  memory.save({year,chosen:retained,filter,page},false)
 },[memory,year,chosen,filter,page])
 const[stale,setStale]=useState(false)
 const pending=usePendingRequest(member,'neis'),running=useRef(false),alive=useRef(true),generation=useRef(0)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++}},[])
 const hideDenied=useCallback((e:unknown)=>{
  if(!(e instanceof NeisError)||!['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP'].includes(e.code))return
  setData(undefined);setEvents([]);setChosen({});setConfirmed(false);setNotice('');setStale(true)
 },[])
 const load=useCallback(async(refresh=false, previous?:Record<string,Selection>)=>{
  const token=++generation.current;setBusy(true);setError('')
  try{const r=range('schedule',date,year)
   const read=async()=>{
    if(refresh)return server.refresh(member,r)
    const cached=await server.read(member,r)
    // 정기 수신 전 첫 연결 때만 보충한다. 선택한 일정은 수신으로 변경하지 않는다.
    if(alive.current && token===generation.current && cached.configured && cached.canManage && !cached.fetchedAt && !cached.errorCode && year===academicYear(date)){
     try{return await server.refresh(member,r)}
     catch(e){
      if(e instanceof NeisError && ['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP'].includes(e.code))throw e
      if(alive.current&&token===generation.current)setError(message(e))
     }
    }
    return cached
   }
   const [value,calendar]=await Promise.all([read(),server.events(member)])
   if(alive.current&&token===generation.current){
    const rows=checkedScheduleRows(value.rows as Schedule[],calendar)
    setData({...value,rows});setEvents(calendar.filter(event=>event.status!=='cancelled'));setStale(false);setConfirmed(false)
    if(previous&&Object.keys(previous).length){
     const kept=value.configured&&value.canManage?retainSelections(previous,rows,calendar,member):{}
     setChosen(kept)
     setNotice('선택 유지 '+Object.keys(kept).length+'건 · 원본이나 연결이 달라져 선택 해제 '+(Object.keys(previous).length-Object.keys(kept).length)+'건. 비교 결과와 충돌을 다시 확인해 주세요.')
    }else setChosen({})
   }
  }catch(e){if(alive.current&&token===generation.current){hideDenied(e);setStale(true);setConfirmed(false);setError(message(e))}}
  finally{if(alive.current&&token===generation.current)setBusy(false)}
 },[server,member,date,year,hideDenied])
 // 창 복귀 시 같은 소속의 새 회원 객체가 전달돼도 직접 선택한 행만 다시 대조한다.
 useEffect(()=>{
  if(running.current)return
  setData(undefined);setEvents([]);setConfirmed(false)
  void load(false,currentSelection.current)
 },[load])
 const locked=busy||!!pending.request||Object.keys(chosen).length>0
 useEffect(()=>{onLock?.(locked);return()=>onLock?.(false)},[onLock,locked])
 const rows=useMemo(()=>(data?.rows??[]) as Schedule[],[data])
 const review=useMemo(()=>new Map(rows.map(s=>[s.id,scheduleReview(s,member)])),[rows,member])
 const visible=rows.filter(s=>filter==='all'||filter==='pending'&&!['same','ignored'].includes(review.get(s.id)!.state)||filter==='missing'&&!s.present||filter==='selected'&&chosen[s.id]||filter===review.get(s.id)!.category)
 const currentPage=Math.min(page,Math.max(0,Math.ceil(visible.length/20)-1))
 const selections=Object.values(chosen)
 const targets=selections.filter(c=>c.decision==='apply'&&c.eventId).map(c=>c.eventId)
 const duplicate=new Set(targets).size!==targets.length
 const overlapping=overlappingReplacement(selections)
 const needsCheck=stale||duplicate||overlapping||selections.some(c=>{
  const row=rows.find(r=>r.id===c.id)
  if(!row||row.version!==c.version)return true
  if(review.get(row.id)?.unavailable)return true
  if(c.decision==='ignore')return false
  if(c.replaces&&!rows.some(r=>r.id===c.replaces&&!r.present&&r.eventId===c.eventId&&r.current?.version===c.eventVersion))return true
  const target=events.find(e=>e.id===c.eventId)??null
  if(c.eventId&&(!target||target.version!==c.eventVersion))return true
  const diff=scheduleReview(row,member,target,rows.find(r=>r.id===c.replaces)?.baseline??row.baseline)
  return diff.blocked||!!diff.conflicts.length&&!c.overwrite
 })
 const labels:Record<string,string>={new:'새 일정',changed:'변경 있음',same:'반영됨',missing:'원본에서 빠짐',ignored:'이번 변경 보류',unavailable:'기존 일정 확인 필요'}
 function select(s:Schedule,patch:Partial<Selection>={}){
  setConfirmed(false);setChosen(old=>({...old,[s.id]:{...(old[s.id]??{id:s.id,version:s.version,decision:'apply',eventId:s.eventId,eventVersion:s.current?.version??null,replaces:null,overwrite:false}),...patch}}))
 }
 async function close(){
  const original=pending.request;if(!original||running.current)return
  running.current=true;setBusy(true);setError('')
  try{const result=await server.close(member,original.command as Selection[],original.key);if(!alive.current)return;pending.remove(original.key);setChosen({});setConfirmed(false);setNotice(result.outcome==='applied'?'이미 반영된 요청입니다.':'이 요청을 닫았습니다. 늦게 도착한 원 요청도 반영되지 않습니다.');onUpdated?.();await load()}
  catch(e){if(alive.current){hideDenied(e);setError(message(e))}}
  finally{running.current=false;if(alive.current)setBusy(false)}
 }
 async function apply(recover=false){
  if(running.current)return
  const original=recover?pending.request:undefined
  if(recover&&!original)return
  const command=original?original.command as Selection[]:Object.values(chosen)
  if(!command.length||command.length>50||!recover&&(!confirmed||needsCheck||pending.request))return
  const key=original?.key??crypto.randomUUID()
  running.current=true;setBusy(true);setError('');setNotice('');pending.put({key,command})
  try{
   const result=await server.apply(member,command,key)
   if(!alive.current)return
   pending.remove(key);setChosen({});setConfirmed(false);setNotice(result.items.filter(x=>x.decision==='applied').length+'건 반영 · '+result.items.filter(x=>x.decision==='ignored').length+'건 보류')
   onUpdated?.();await load()
  }catch(e){if(alive.current){hideDenied(e);setError(message(e));if(!recover&&e instanceof NeisError&&e.code==='CONFLICT'){setConfirmed(false);setStale(true)}if(!recover&&e instanceof NeisError&&['CONFLICT','INVALID_INPUT','FORBIDDEN','INACTIVE_MEMBERSHIP','IDEMPOTENCY_CONFLICT','NOT_READY'].includes(e.code))pending.remove(key)}}
  finally{running.current=false;if(alive.current)setBusy(false)}
 }
 return <div aria-busy={busy}>
 <div className="neis-tools"><label>학년도 <input type="number" min={2020} max={2100} value={year} disabled={locked} onChange={e=>{const y=Number(e.target.value);if(y>=2020&&y<=2100){setYear(y);setPage(0)}}}/></label>
 <button disabled={busy||!!pending.request} onClick={()=>load(true,chosen)}>나이스 최신 자료 가져오기</button><button disabled={busy||!!pending.request} onClick={()=>load(false,chosen)}>비교 다시 확인</button></div>
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {pending.request&&<div className="neis-recovery"><p>반영 결과를 확인할 요청이 있습니다. 내용과 요청 번호는 보존했습니다.</p><button disabled={busy} onClick={()=>apply(true)}>같은 요청의 결과 확인</button><button disabled={busy} onClick={close}>이 요청 닫기</button></div>}
 {!data&&!busy&&!pending.request&&selections.length>0&&<button onClick={()=>setChosen({})}>선택 비우기</button>}
 {data&&!data.configured&&<p role="status">학교 연결 등록 후 학사일정을 가져올 수 있습니다.</p>}
 {data?.configured&&<><Updated data={data}/>{!data.canManage?<p>일정 관리 권한이 필요합니다.</p>:<>
 <div className="neis-review-counts" aria-label="수신 자료 분류">{Object.entries(reviewLabels).map(([key,label])=><span key={key}>{label} <strong>{rows.filter(s=>review.get(s.id)?.category===key).length}건</strong></span>)}</div>
 <p className="neis-meta">같은 제목도 원본별로 구분합니다. 다시 비교하면 원본과 연결 판이 같은 선택만 남고, 교체 동의는 초기화됩니다.</p>
 {stale&&<p className="neis-warning">이전 비교 결과입니다. 다시 확인한 뒤 반영할 수 있습니다.</p>}
 <div className="neis-tools"><label>보기 <select value={filter} disabled={busy||!!pending.request} onChange={e=>{setFilter(e.target.value);setPage(0)}}><option value="pending">확인할 변경</option><option value="all">전체</option><option value="selected">선택한 일정</option>{Object.entries(reviewLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}<option value="missing">원본에서 빠진 일정</option></select></label><span>{visible.length}건 · 선택 {Object.keys(chosen).length}/50건</span>
 <button disabled={busy||!!pending.request||!Object.keys(chosen).length} onClick={()=>{setChosen({});setConfirmed(false)}}>선택 비우기</button></div>
 {!visible.length&&<p>확인할 변경이 없습니다.</p>}
 <div className="neis-schedules">{visible.slice(currentPage*20,currentPage*20+20).map(s=>{
  const selection=chosen[s.id],target=selection?.eventId?events.find(e=>e.id===selection.eventId)??null:s.current
  const previous=selection?.replaces?rows.find(x=>x.id===selection.replaces):undefined,diff=scheduleReview(s,member,target,previous?.baseline??s.baseline),issue=diff.issue
  return <article key={s.id} className="neis-schedule"><header><label><input type="checkbox" checked={!!selection} disabled={busy||!!pending.request||!selection&&Object.keys(chosen).length>=50||diff.state==='same'||diff.unavailable} onChange={e=>{if(e.target.checked)select(s,{decision:!diff.blocked?'apply':'ignore'});else{setChosen(old=>{const next={...old};delete next[s.id];return next});setConfirmed(false)}}}/><strong>{s.data.title}</strong></label><span className="neis-badge">{reviewLabels[diff.category]} · {labels[diff.state]}</span></header>
  <p>{s.data.date} · {s.data.grades.length?s.data.grades.join('·')+'학년':'학년 미지정'} · {s.data.dayKind}</p>
  {issue&&<p className="neis-warning">{issue} 원문을 줄이지 않고 보존합니다. 이번 변경을 보류한 뒤 일정 화면에서 따로 작성해 주세요.</p>}
  {!s.present&&<p className="neis-warning">이번 수신에서 빠졌습니다. 일부만 수신했을 수 있어 취소로 보지 않습니다. 기존 일정은 유지됩니다.</p>}
  {diff.unavailable&&<p className="neis-warning">기존 일정이 취소됐거나 원본을 확인할 수 없어 반영할 수 없습니다.</p>}
  {s.present&&target&&<p>현재 {target.startDate}{target.endDate!==target.startDate?' ~ '+target.endDate:''} → 수신 {s.data.date}</p>}
  <details open={!!selection}><summary>원본·기존 일정 비교</summary>
   <div className="neis-comparison"><div><h4>{s.present?'나이스 원본':'이전 수신 원본'}</h4><p>{s.data.title} · {s.data.date}</p><p className="neis-pre">{s.data.content||'추가 내용 없음'}</p></div><div><h4>사이트 일정</h4>{target?<><p>{target.title} · {target.startDate} ~ {target.endDate}</p><p className="neis-pre">{target.description||'추가 내용 없음'}</p><p>{target.allDay?'종일':target.startTime+' ~ '+target.endTime} · {target.location||'장소 미지정'} · {target.visibility==='school'?'학교 전체':target.visibility==='private'?'개인':'선택 대상'}</p></>:<p>연결된 일정 없음</p>}</div></div>
   {s.present&&diff.fields.map(f=><div className="neis-field-diff" key={f.key}>
    <strong>{f.label} · {f.conflict?'교체 확인 필요':f.keep?'현재 값 유지':'수신 값 반영 후보'}{f.edited?' · 사이트 직접 수정':''}</strong>
    <dl>{f.baseline!==undefined&&<><dt>이전 반영</dt><dd>{f.baseline||'비어 있음'}</dd></>}<dt>현재</dt><dd>{f.current||'비어 있음'}</dd><dt>수신</dt><dd>{f.incoming||'비어 있음'}</dd></dl>
   </div>)}
   {selection&&<fieldset disabled={busy||!!pending.request}><legend>이 변경의 처리</legend><select aria-label={s.data.title+' 처리'} value={selection.decision} onChange={e=>select(s,{decision:e.target.value as 'apply'|'ignore',overwrite:false})}><option value="apply" disabled={diff.blocked}>일정에 반영</option><option value="ignore">이번 변경 보류</option></select>
    {selection.decision==='apply'&&!s.eventId&&<label>연결할 기존 일정 <select aria-label={s.data.title+' 기존 일정'} value={selection.eventId??''} onChange={e=>{const t=events.find(x=>x.id===e.target.value),old=rows.find(x=>x.eventId===t?.id);select(s,{eventId:t?.id??null,eventVersion:t?.version??null,replaces:old?.id??null,overwrite:false})}}><option value="">새 학교 일정으로 등록</option>{events.filter(e=>e.startDate>=year+'-03-01'&&e.startDate<(year+1)+'-03-01').map(e=>{const linked=rows.find(x=>x.eventId===e.id);return<option key={e.id} value={e.id} disabled={!!linked&&(linked.present||!linked.current)}>{e.startDate} · {e.title}{linked?.present?' (이미 연결됨)':linked&&!linked.current?' (원본 확인 필요)':''}</option>})}</select></label>}
    {selection.decision==='apply'&&diff.conflicts.length>0&&<label className="neis-warning"><input type="checkbox" checked={selection.overwrite} onChange={e=>select(s,{overwrite:e.target.checked})}/>충돌한 제목·설명·날짜를 나이스 값으로 바꾸는 것을 확인했습니다.</label>}
    {selection.decision==='apply'&&<p className="neis-meta">{target?'기존 시간·장소·공개 범위·대상은 유지됩니다.':'종일 · 학교 전체 일정으로 등록됩니다.'} 수업 취소·이동은 이 작업에 포함되지 않습니다.</p>}
   </fieldset>}
  </details></article>
 })}
 </div><div className="neis-tools"><button disabled={currentPage===0||busy||!!pending.request} onClick={()=>setPage(currentPage-1)}>이전</button><span>{currentPage+1} / {Math.max(1,Math.ceil(visible.length/20))}</span><button disabled={(currentPage+1)*20>=visible.length||busy||!!pending.request} onClick={()=>setPage(currentPage+1)}>다음</button></div>
 {overlapping&&<p role="alert">연결을 옮길 때는 이전 원본을 함께 보류할 수 없습니다. 원본에서 빠진 일정의 선택을 해제해 주세요.</p>}
 {duplicate&&<p role="alert">한 사이트 일정에 여러 원본을 연결할 수 없습니다. 선택한 일정을 확인해 주세요.</p>}
 {selections.length>0&&<div className="neis-confirm"><span>전체 선택 중 반영 {selections.filter(c=>c.decision==='apply').length}건 · 보류 {selections.filter(c=>c.decision==='ignore').length}건</span><label><input type="checkbox" checked={confirmed} disabled={busy||!!pending.request} onChange={e=>setConfirmed(e.target.checked)}/>선택한 변경과 공개 범위를 확인했습니다.</label><button className="primary" disabled={!confirmed||busy||!!pending.request||needsCheck} onClick={()=>apply()}>선택 {Object.keys(chosen).length}건 반영·보류</button></div>}
 </>}</>}
 </div>
}
