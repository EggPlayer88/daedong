import { useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { useEditDraft } from '../app/edit-drafts'
import { recoveryScope, usePendingRequest } from '../app/pending-requests'
import { createCooperationAdapter, receiptResponse, validateCooperationCommand } from './adapter'
import type { WorkflowResultListener } from '../app/workflow-results'
import { ModuleError, message, uncertain } from './protocol'
import { allowedActions, statusLabels, actionLabels, historyLabels, historyActorName, type CooperationAdapter, type CooperationCatalog, type CooperationDetail, type CooperationRequest, type CooperationFilter, type CooperationCommand } from './contracts'
import { CooperationEditor, commandFromEdit, type CooperationEdit } from './editors'
import { cooperationHistoryTime } from './presentation'
import styles from './cooperation.css?inline'
import composerStyles from '../app/composer-layout.css?inline'
export interface CooperationWorkspaceProps {connection:SupabaseConnection;member:Membership;date:string;revision?:number;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener;onOpenTask?:(taskId:string)=>void;openRequest?:{key:string;id:string}}
export function CooperationWorkspace({connection,...props}:CooperationWorkspaceProps){const adapter=useMemo(()=>createCooperationAdapter(connection),[connection]);return <CooperationWorkspacePanel key={recoveryScope(props.member)} {...props} adapter={adapter}/>}
type Saved={edit:CooperationEdit|null;selectedId:string;filter:CooperationFilter}
// 본인이 처리할 차례에는 버튼을 우선하고 상대방의 확인이 남은 경우에만 설명을 표시한다.
function nextStep(request: CooperationRequest, member: Membership) {
 const recipient = request.recipientMemberId === member.id
 switch (request.status) {
   case 'requested': return recipient ? null : '받는 선생님의 응답을 기다리고 있습니다.'
   case 'accepted': return recipient ? '요청한 선생님이 확인하면 완료됩니다.' : '받은 선생님이 업무를 진행하고 있습니다.'
   case 'declined': return '처리 이력에서 반려 사유를 확인하세요.'
   case 'completion_requested': return recipient ? '요청한 선생님의 결과 확인을 기다리고 있습니다.' : '처리 이력에서 결과를 확인하세요.'
   default: return null
 }
}
const initialFilter:CooperationFilter={box:'received',status:'all',query:'',cursor:null}
export function CooperationWorkspacePanel({adapter,member,date,revision=0,onNavigationLockChange,onWorkflowResult,onOpenTask,openRequest}:{adapter:CooperationAdapter;member:Membership;date:string;revision?:number;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener;onOpenTask?:(taskId:string)=>void;openRequest?:{key:string;id:string}}){
 const memory=useEditDraft<Saved>(member,'cooperation.editor'),pending=usePendingRequest(member,'cooperation')
 const [saved,setSaved]=useState<Saved>(()=>memory.initial??{edit:null,selectedId:'',filter:initialFilter}),latest=useRef(saved)
 const [catalog,setCatalog]=useState<CooperationCatalog>(),[items,setItems]=useState<CooperationRequest[]>([]),[next,setNext]=useState<string|null>(null),[detail,setDetail]=useState<CooperationDetail>(),[detailBlocked,setDetailBlocked]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[reload,setReload]=useState(0),[conflict,setConflict]=useState(false),[discard,setDiscard]=useState(false),[denied,setDenied]=useState(false)
 const seq=useRef(0),detailSeq=useRef(0),mounted=useRef(true),life=useRef(0),sending=useRef(false),heading=useRef<HTMLHeadingElement>(null)
 const change=(patch:Partial<Saved>)=>{const value={...latest.current,...patch};latest.current=value;setSaved(value);memory.save(value,!!value.edit)}
 useEffect(()=>{mounted.current=true;sending.current=false;setBusy(false);return()=>{mounted.current=false;life.current++}},[adapter,member.id,member.schoolId,member.userId,date])
 function readError(e:unknown){if(e instanceof ModuleError&&['FORBIDDEN','CANCELLED'].includes(e.code)){setDenied(true);setDetail(undefined);setItems([]);setCatalog(undefined)}setError(message(e))}
 const locked=!!saved.edit||!!pending.request||busy
 const openedRequest=useRef('')
 useEffect(()=>{
  if(!openRequest)return
  const token=recoveryScope(member)+':'+openRequest.key
  if(openedRequest.current===token)return
  // 알림 원본을 열어도 작성 중인 내용·미확정 요청을 덮어쓰지 않는다.
  if(locked){setNotice('작성 중인 요청을 마친 뒤 알림의 협업 원본을 엽니다.');return}
  openedRequest.current=token
  change({selectedId:openRequest.id})
  setDetail(undefined);setDetailBlocked(true);setError('');setNotice('알림의 협업 원본을 확인합니다. 알림 읽음과 협업 처리는 별개입니다.')
  // 동일 원본도 알림을 다시 누르면 현재 담당·상태를 새로 확인한다.
  setReload(value=>value+1);heading.current?.focus()
 },[openRequest?.key,openRequest?.id,locked,member])
 useEffect(()=>{onNavigationLockChange?.(locked);return()=>onNavigationLockChange?.(false)},[locked,onNavigationLockChange])
 useEffect(()=>{if(saved.edit)heading.current?.focus()},[!!saved.edit])
 useEffect(()=>{const n=++seq.current;setLoading(true);setError('');Promise.all([adapter.catalog(member.id),adapter.list(member.id,{...saved.filter,cursor:null})]).then(([c,list])=>{if(n!==seq.current||!mounted.current)return;setCatalog(c);setItems(list.items);setNext(list.nextCursor)}).catch(e=>{if(n===seq.current&&mounted.current)readError(e)}).finally(()=>{if(n===seq.current&&mounted.current)setLoading(false)});return()=>{seq.current++}},[adapter,member.id,revision,reload,saved.filter.box,saved.filter.status,saved.filter.query])
 useEffect(()=>{const n=++detailSeq.current;if(!saved.selectedId){setDetail(undefined);setDetailBlocked(false);return}setDetailBlocked(true);setDetail(previous=>previous?.request.id===saved.selectedId?previous:undefined);adapter.detail(member.id,saved.selectedId).then(v=>{if(n===detailSeq.current&&mounted.current){setDetail(v);setDetailBlocked(false)}}).catch(e=>{if(n===detailSeq.current&&mounted.current){setDetail(undefined);setDetailBlocked(true);readError(e)}});return()=>{detailSeq.current++}},[adapter,member.id,saved.selectedId,revision,reload])
 async function restoreAccess(){if(busy)return;setBusy(true);try{const [c,list,opened]=await Promise.all([adapter.catalog(member.id),adapter.list(member.id,{...latest.current.filter,cursor:null}),latest.current.selectedId?adapter.detail(member.id,latest.current.selectedId):Promise.resolve(undefined)]);if(!mounted.current)return;setCatalog(c);setItems(list.items);setNext(list.nextCursor);setDetail(opened);setDetailBlocked(false);setDenied(false);setError('')}catch(e){if(mounted.current)readError(e)}finally{if(mounted.current)setBusy(false)}}
 async function more(){if(!next||busy)return;setBusy(true);try{const page=await adapter.list(member.id,{...saved.filter,cursor:next});if(!mounted.current)return;setItems(old=>[...old,...page.items.filter(r=>!old.some(o=>o.id===r.id))]);setNext(page.nextCursor)}catch(e){if(mounted.current)setError(message(e))}finally{if(mounted.current)setBusy(false)}}
 async function moreTasks(){if(!catalog?.nextTaskCursor||busy)return;setBusy(true);try{const page=await adapter.catalog(member.id,catalog.nextTaskCursor);if(mounted.current)setCatalog(old=>old?{...page,sourceTasks:[...old.sourceTasks,...page.sourceTasks.filter(t=>!old.sourceTasks.some(o=>o.id===t.id))]}:page)}catch(e){if(mounted.current)setError(message(e))}finally{if(mounted.current)setBusy(false)}}
 async function submit(retry=false){if(sending.current)return;let command:CooperationCommand,key:string
  try{if(retry){if(!pending.request)return;command=validateCooperationCommand(pending.request.command);key=pending.request.key}else{if(!latest.current.edit||!latest.current.edit.confirmed||pending.request)return;if(latest.current.edit.kind==='transition'&&detailBlocked)throw new ModuleError('QUERY_FAILED','협업 처리 이력을 다시 확인해 주세요. 입력은 보관했습니다.');command=validateCooperationCommand(commandFromEdit(latest.current.edit));if(command.kind==='transition'&&!allowedActions(latest.current.edit.kind==='transition'?latest.current.edit.request:detail!.request,member).includes(command.action))throw new ModuleError('FORBIDDEN','현재 상태에서 가능한 처리가 아닙니다.');key=crypto.randomUUID()}}catch(e){setError(message(e));return}
  const epoch=life.current,report=onWorkflowResult,current=()=>mounted.current&&life.current===epoch
  sending.current=true;setBusy(true);setError('');setNotice('');pending.put({command,key})
  try{const result=await adapter.mutate(member.id,command,key);if(!current())return;pending.remove(key);change({edit:null,selectedId:result.entityId});setConflict(false);setDiscard(false);setDenied(false);setNotice(result.outcome==='replayed'?'이전 요청이 저장된 것을 확인했습니다.':'서버에 저장했습니다.');setReload(v=>v+1)
   try{const receipt=receiptResponse(result,{schoolId:member.schoolId,memberId:member.id,ownerUserId:member.userId},command,key);report?.({kind:'cooperation',action:command.kind==='create'?'create':command.action,scope:recoveryScope(member),key,recordedAt:receipt.appliedAt,requestId:receipt.entityId,requestVersion:receipt.version})}catch{/* 이력 표시 실패로 접수된 협업을 다시 보내지 않는다. */}
  }catch(e){if(!current())return;if(e instanceof ModuleError&&e.definitive||!retry&&!uncertain(e))pending.remove(key);readError(e);if(e instanceof ModuleError&&e.code==='CONFLICT'&&e.definitive){setConflict(true);setReload(v=>v+1)}}finally{if(current()){sending.current=false;setBusy(false)}}
 }
 function cancel(){if(pending.request||busy)return;setDiscard(true)}
 const d=saved.edit,current=detail?.request.id===saved.selectedId?detail.request:undefined
 const nextHint = current && nextStep(current, member)
 const actions = current ? allowedActions(current, member) : []
 if(denied)return <section className="cooperation-workspace"><style>{styles}{composerStyles}</style><h2>협업 요청 연결을 다시 확인해 주세요</h2><p role="alert">{error}</p><p>현재 접근 상태를 확인하기 전까지 자료와 보관한 입력을 표시하지 않습니다.</p>{pending.request?<button disabled={busy} onClick={()=>void submit(true)}>같은 요청으로 결과 다시 확인</button>:<><button disabled={busy} onClick={()=>void restoreAccess()}>연결과 자료 다시 확인</button>{saved.edit&&<button onClick={()=>{change({edit:null});setDiscard(false)}}>저장하지 않은 입력 폐기</button>}</>}</section>
 return <section className="cooperation-workspace" aria-labelledby="cooperation-title"><style>{styles}{composerStyles}</style><header className="cooperation-header ws-page-intro"><div><h2 id="cooperation-title" ref={heading} tabIndex={-1}>협업 요청</h2></div><button className="cooperation-primary" disabled={locked||!catalog} onClick={()=>{change({edit:{kind:'create',recipientMemberId:'',title:'',description:'',dueDate:'',sourceTaskId:'',sourceTaskVersion:0,confirmed:false}});setNotice('');setConflict(false)}}>새 협업 요청</button></header>
 {notice&&<p role="status">{notice}</p>}{error&&<div role="alert"><p>{error}</p><button disabled={busy} onClick={()=>setReload(v=>v+1)}>자료 다시 불러오기</button></div>}
 {pending.request&&<aside aria-label="보관한 협업 요청"><p>서버 결과가 확인될 때까지 입력과 기존 요청 번호를 유지합니다. 결과 확인 중에는 다른 요청을 보내지 않습니다.</p><button disabled={busy} onClick={()=>void submit(true)}>같은 요청으로 결과 다시 확인</button></aside>}
 {discard&&!pending.request&&<div role="alert"><p>저장하지 않은 입력을 버릴까요?</p><button onClick={()=>{change({edit:null});setDiscard(false);setConflict(false)}}>입력 버리기</button><button onClick={()=>setDiscard(false)}>계속 작성</button></div>}
 {d?<><CooperationEditor moreTasks={d.kind==='create'&&catalog?.nextTaskCursor?<button type="button" disabled={busy||!!pending.request} onClick={()=>void moreTasks()}>내 업무 더 불러오기</button>:undefined} draft={d} catalog={catalog} disabled={busy||!!pending.request} saveDisabled={d.kind==='transition'&&detailBlocked} onChange={edit=>change({edit})} onSave={()=>void submit()} onCancel={cancel}/>{d.kind==='transition'&&detailBlocked&&<p role="status">최신 처리 이력을 확인한 뒤 저장할 수 있습니다. 작성한 입력은 보관합니다.</p>}
 {conflict&&d.kind==='transition'&&current?.id===d.request.id&&<aside aria-label="최신 요청 비교"><h3>최신 요청과 내 입력</h3><p>작성 시작 상태: {statusLabels[d.request.status]} / 버전 {d.request.version}</p><p>최신 상태: {statusLabels[current.status]} / 버전 {current.version}</p><p className="cooperation-pre">{current.description}</p><p>내 처리: {actionLabels[d.action]}</p><p className="cooperation-pre">{d.comment}</p>{allowedActions(current,member).includes(d.action)?<button disabled={busy||!!pending.request} onClick={()=>{change({edit:{...d,request:current,confirmed:false}});setConflict(false);setError('')}}>최신 상태 확인 · 내 입력 다시 검토</button>:<p>최신 상태에서는 이 처리를 할 수 없습니다. 입력을 확인한 후 작성을 취소해 주세요.</p>}</aside>}</>:<>
 <form className="cooperation-filters" onSubmit={e=>{e.preventDefault();const form=new FormData(e.currentTarget),query=String(form.get('query')??'');change({filter:{...saved.filter,query,cursor:null},selectedId:query===saved.filter.query?saved.selectedId:''});setReload(value=>value+1)}}><label>요청함<select aria-label="요청함" disabled={busy||!!pending.request} value={saved.filter.box} onChange={e=>change({filter:{...saved.filter,box:e.target.value as 'received'|'sent',cursor:null},selectedId:''})}><option value="received">받은 요청</option><option value="sent">보낸 요청</option></select></label><label>요청 상태<select aria-label="요청 상태" value={saved.filter.status} disabled={busy||!!pending.request} onChange={e=>change({filter:{...saved.filter,status:e.target.value as CooperationFilter['status'],cursor:null},selectedId:''})}><option value="all">전체</option>{Object.entries(statusLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><label>제목·내용 검색<input aria-label="제목·내용 검색" name="query" defaultValue={saved.filter.query} maxLength={200}/></label><button type="submit" disabled={busy||!!pending.request}>검색</button></form>
 <div className="cooperation-browser"><section className="cooperation-inbox" aria-label="협업 요청 목록"><div className="cooperation-inbox-heading"><h3>{saved.filter.box==='received'?'받은 요청':'보낸 요청'}</h3><span>{loading?'확인 중':error?'확인 필요':items.length+'건'+(next?' · 더 있음':'')}</span></div>{loading&&<p role="status">협업 요청을 확인하고 있습니다.</p>}{!loading&&!items.length&&!error&&<p>조건에 맞는 요청이 없습니다.</p>}<ul className="cooperation-list">{items.map(r=><li key={r.id}><button disabled={busy||!!pending.request} aria-pressed={r.id===saved.selectedId} onClick={()=>change({selectedId:r.id})}><strong>{r.title}</strong>
   <span className="cooperation-row-summary">
     <span>{saved.filter.box==='received'?r.senderName:r.recipientName}</span>
     {r.dueDate&&<time dateTime={r.dueDate}>{r.dueDate}</time>}
     <span className="cooperation-state" data-state={r.status}>{statusLabels[r.status]}</span>
   </span></button></li>)}</ul>{next&&<button disabled={busy||!!pending.request} onClick={()=>void more()}>요청 더 보기</button>}
 </section>
 <div className="cooperation-detail-pane">
   {!current&&<div className="cooperation-empty" role={detailBlocked?'status':undefined}>
     <h3>{detailBlocked?(error?'요청을 확인할 수 없어요':'요청을 확인하고 있어요'):'요청을 선택해 주세요'}</h3>
     {detailBlocked&&error&&<p>위 오류 안내에서 자료를 다시 불러와 주세요.</p>}
   </div>}
   {current&&<article className="cooperation-detail" aria-label="선택한 협업 요청">
     <header className="cooperation-detail-heading">
       <div className="cooperation-row-summary">
         <span className="cooperation-state" data-state={current.status}>{statusLabels[current.status]}</span>
         {current.dueDate&&<time dateTime={current.dueDate}>희망 기한 {current.dueDate}</time>}
       </div>
       <h3>{current.title}</h3>
       <p>{current.senderName} → {current.recipientName}</p>
     </header>
     {current.description&&<p className="cooperation-pre">{current.description}</p>}
     {current.taskLink&&onOpenTask&&<button disabled={locked} onClick={()=>onOpenTask(current.taskLink!.taskId)}>연결된 내 업무 열기</button>}
     {(nextHint||actions.length>0)&&<div className="cooperation-next">
       {nextHint&&<p>{nextHint}</p>}
       {actions.length>0&&<div className="cooperation-actions">{actions.map(action=>
         <button className={['accept','request_completion','confirm_completion'].includes(action)?'cooperation-primary':undefined}
           key={action} disabled={locked||detailBlocked}
           onClick={()=>{change({edit:{kind:'transition',request:current,action,comment:'',confirmed:false}});setConflict(false);setNotice('')}}>
           {actionLabels[action]}
         </button>)}</div>}
     </div>}
     <details className="cooperation-history">
       <summary>처리 이력 {detail!.history.length}건</summary>
       <div className="cooperation-row-summary"><span>한국시간 기준</span><span>버전 {current.version}</span></div>
       <ol>{detail!.history.map(h=><li key={h.id}>
         <strong>{historyLabels[h.action]}</strong> · {historyActorName(current,h)}
         <p><time dateTime={h.recordedAt}>{cooperationHistoryTime(h.recordedAt)}</time></p>
         {h.comment&&<p className="cooperation-pre">{h.comment}</p>}
       </li>)}</ol>
     </details>
   </article>}
 </div></div></>}
 </section>
}
