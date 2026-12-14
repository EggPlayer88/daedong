import {AnnualContinuityPanel} from './AnnualContinuityPanel'
import {useEffect,useMemo,useRef,useState} from 'react'
import schoolAdminLimits from '../setup/assets/school-admin.json'
import {academicYearStartMatches,ACADEMIC_YEAR_START_MESSAGE} from '../setup/academic-year'
import type {Membership} from '../contracts'
import type {SupabaseConnection} from '../connection/supabase-connection'
import {useEditDraft} from '../app/edit-drafts'
import {recoveryScope,usePendingRequest} from '../app/pending-requests'
import type {WorkflowResultListener} from '../app/workflow-results'
import { ServiceError } from '../services/service-values'
import composerStyles from '../app/composer-layout.css?inline'
import styles from './school-transitions.css?inline'
import {createTransitionService,transitionCommand,transitionPlan,transitionActionAllowed,needsAdminReview,type TransitionCatalog,type TransitionPlan,type TransitionPreview,type TransitionCommand,type TransitionService} from './transitions'
import {handoverRecipients} from './handover-recipients'
interface Draft{recipientLabel?:string;plan?:TransitionPlan;action?:Extract<TransitionCommand,{recordId:string}>;preview?:TransitionPreview;confirmed:boolean;pending?:{command:TransitionCommand;key:string}}
const stateLabels={awaiting_admin:'관리자 확인 대기',pending:'인수 확인 대기',accepted:'인수 완료',rejected:'반려',cancelled:'취소',completed:'처리 완료'}
const actionTitles={admin_confirm:'공식 담당 인계 확인',admin_reject:'공식 담당 인계 반려',accept:'인수 확인',reject:'인계 반려',cancel:'인계 요청 취소'}
interface Props{openRequest?:{key:string;id:string};connection:SupabaseConnection;member:Membership;revision?:number;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener;presentation?:'page'|'assistant'}
function reportTransition(listener:WorkflowResultListener|undefined,scope:string,command:TransitionCommand,receipt:Awaited<ReturnType<TransitionService['mutate']>>){
 if(!listener||receipt.legacyDutyReceipt)return
 try{listener({kind:'transition',action:command.kind,scope,key:receipt.requestKey,recordedAt:receipt.recordedAt,recordId:receipt.recordId,recordVersion:receipt.version,state:receipt.state})}catch{
  // 결과 목록 표시 실패는 검증된 접수 결과나 원래 요청의 복구 상태를 바꾸지 않는다.
 }
}
export function SchoolTransitions(props:Props){return <ScopedSchoolTransitions key={recoveryScope(props.member)} {...props}/> }
function ScopedSchoolTransitions({connection,member,revision=0,onNavigationLockChange,onWorkflowResult,openRequest,presentation='page'}:Props){
 const service=useMemo(()=>createTransitionService(connection),[connection]),memory=useEditDraft<Draft>(member,'school-transitions'),recovery=usePendingRequest(member,'handover')
 const[draft,setState]=useState<Draft|undefined>(()=>{if(memory.initial)return memory.initial;try{if(recovery.request){const command=transitionCommand(recovery.request.command,{recovering:true});return {plan:command.kind==='apply'?command.plan:undefined,action:command.kind!=='apply'?command:undefined,confirmed:false,pending:{command,key:recovery.request.key}}}}catch{}return undefined}),[data,setData]=useState<TransitionCatalog>(),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0),[cursor,setCursor]=useState<string|null>(null),[history,setHistory]=useState<(string|null)[]>([])
 const alive=useRef(true),life=useRef(0),working=useRef(false),latestDraft=useRef(draft),lastData=useRef<TransitionCatalog>(),listGeneration=useRef(0)
 latestDraft.current=draft
 const setDraft=(next:Draft|undefined)=>{latestDraft.current=next;memory.save(next);setState(next)}
 useEffect(()=>{alive.current=true;working.current=false;setBusy(false);return()=>{alive.current=false;life.current++}},[service])
 useEffect(()=>{onNavigationLockChange?.(!!draft||busy);return()=>onNavigationLockChange?.(false)},[draft,busy,onNavigationLockChange])
 useEffect(()=>{let current=true;const sequence=++listGeneration.current;setData(undefined);void service.list(member.id,cursor).then(v=>{if(current&&sequence===listGeneration.current){const previous=lastData.current;lastData.current=v;const currentDraft=latestDraft.current;if(previous&&JSON.stringify(previous)!==JSON.stringify(v)&&currentDraft&&!currentDraft.pending)setDraft({...currentDraft,preview:undefined,confirmed:false});setData(v);setError('')}}).catch(e=>{if(current&&sequence===listGeneration.current)setError(e instanceof ServiceError?e.message:'인계 정보를 확인하지 못했습니다.')});return()=>{current=false}},[service,member.id,revision,reload,cursor])
 const root=useRef<HTMLDetailsElement>(null)
 const[openedKey,setOpenedKey]=useState(''),[highlight,setHighlight]=useState('')
 useEffect(()=>{if(!openRequest||openRequest.key===openedKey||draft||working.current)return;let current=true;listGeneration.current++;working.current=true;setBusy(true);setError('');void service.locate(member.id,openRequest.id).then(result=>{if(!current)return;setOpenedKey(openRequest.key);if(!result.target){setHighlight('');setError('이 인계가 없거나 현재 소속으로 조회할 수 없습니다.');return}setCursor(result.cursor);setHistory([]);setData(result.catalog);setHighlight(result.target.id);setNotice('알림에서 선택한 인계입니다. 현재 상태와 가능한 작업을 확인해 주세요.')}).catch(e=>{if(current){setOpenedKey(openRequest.key);setError(e instanceof ServiceError?e.message:'인계를 확인하지 못했습니다.')}}).finally(()=>{if(current){working.current=false;setBusy(false)}});return()=>{current=false;working.current=false}},[openRequest?.key,service,member.id,draft])
 useEffect(()=>{if(highlight&&data?.records.some(item=>item.id===highlight))root.current?.querySelector<HTMLElement>('[data-transition-id="'+CSS.escape(highlight)+'"]')?.focus()},[highlight,data])
 async function preview(){if(!draft?.plan||!allowed||!recipientReady||draft.pending||working.current)return;if(draft.plan.kind==='new_year'&&!academicYearStartMatches(draft.plan.targetYear,draft.plan.firstDay)){setError(ACADEMIC_YEAR_START_MESSAGE);return}const epoch=life.current;working.current=true;setBusy(true);setError('');try{const plan=transitionPlan(draft.plan),result=await service.preview(member.id,plan);if(alive.current&&epoch===life.current&&draft===latestDraft.current)setDraft({...draft,plan,preview:result,confirmed:false})}catch(e){if(alive.current&&epoch===life.current)setError(e instanceof ServiceError?e.message:'입력 형식을 확인해 주세요.')}finally{if(alive.current&&epoch===life.current){working.current=false;setBusy(false)}}}
 async function commit(command:TransitionCommand,key:string=crypto.randomUUID(),recovering=false){
  if(working.current)return;const epoch=life.current,resultListener=onWorkflowResult,scope=recoveryScope(member);working.current=true;setBusy(true);setError('');const snapshot={...draft!,pending:{command,key}};setDraft(snapshot);recovery.put({command,key})
  try{const receipt=await (recovering?service.recover(member.id,command,key):service.mutate(member.id,command,key));if(!alive.current||epoch!==life.current)return;recovery.remove(key);setDraft(undefined);setNotice(receipt.legacyDutyReceipt?'이전 인계 요청의 접수 결과를 확인했습니다. 현재 관리자 확인·인수 상태는 새로 조회한 기록에서 확인해 주세요.':receipt.state==='awaiting_admin'?'인계 요청을 저장했습니다. 관리자 확인 후 받는 교사가 인수할 수 있습니다.':receipt.state==='pending'?'인계 요청을 저장했습니다. 받는 교사의 인수 확인을 기다립니다.':'확인한 변경을 서버에 반영했습니다.');setReload(x=>x+1);reportTransition(resultListener,scope,command,receipt)}
  catch(e){if(!alive.current||epoch!==life.current)return;setError(e instanceof ServiceError?e.message:'처리 결과를 확인하지 못했습니다.');if(e instanceof ServiceError&&['INVALID_INPUT','CONFLICT','FORBIDDEN','NOT_FOUND','INACTIVE_MEMBERSHIP'].includes(e.code)){recovery.remove(key);setDraft({...snapshot,preview:undefined,confirmed:false,pending:undefined})}}
  finally{if(alive.current&&epoch===life.current){working.current=false;setBusy(false)}}
 }
 function updatePlan(plan:TransitionPlan,recipientLabel=draft?.recipientLabel){setDraft({plan,recipientLabel,confirmed:false})}
 const plan=draft?.plan
 const recipients=useMemo(()=>data?handoverRecipients(data.recipients,member,connection.info()):[],[data,member,connection])
 const selectedRecipient=plan?.kind==='handover'?recipients.find(person=>person.memberId===plan.recipientMemberId):undefined
 const recipientReady=plan?.kind!=='handover'||!!(selectedRecipient&&!selectedRecipient.ambiguous&&
   selectedRecipient.version===plan.recipientVersion&&selectedRecipient.label===draft?.recipientLabel)
 // 명부가 바뀌어 구분이 어려워져도 메모·업무 선택과 이미 전송한 요청 번호는 남긴다.
 useEffect(()=>{
  if(!data||!draft||draft.pending||plan?.kind!=='handover'||!plan.recipientMemberId||recipientReady)return
  updatePlan({...plan,recipientMemberId:'',recipientVersion:1},'')
  setError('인수 교사 정보가 달라졌습니다. 인수 교사를 다시 선택해 주세요.')
 },[data,draft,recipientReady])
 const selectedRecord=data?.records.find(record=>record.id===draft?.action?.recordId)
 const canAct=(record:TransitionCatalog['records'][number],kind:Extract<TransitionCommand,{recordId:string}>['kind'])=>!!data&&transitionActionAllowed(data,{kind,recordId:record.id,expectedVersion:record.version,reason:''})
 const allowed=!!data&&(plan?.kind!=='new_year'||data.canManageYear)&&(!plan||!needsAdminReview(plan)||data.dutyApproval==='admin_review_v1')&&(!draft?.action||transitionActionAllowed(data,draft.action))
 return <details ref={root} className="school-transitions" open={draft||notice||openRequest||presentation==='assistant'?true:undefined}><summary>업무 인계와 새 학년도 준비</summary><style>{styles}{composerStyles}</style>
 <p className="transitions-intro">공식 업무와 학교 구성을 이어갑니다. 개인 메모·상담·DM·학생 기록은 일괄 복사하지 않습니다. 공식 담당 인계는 관리자 확인 후 받는 교사의 수락으로 완료됩니다.</p>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 <div className="transitions-toolbar"><span>{data?'현재 페이지의 인계 기록 '+data.records.length+'건':error?'연결 확인 필요':'인계 정보를 불러오는 중…'}</span><button type="button" disabled={busy} onClick={()=>setReload(x=>x+1)}>{data?'인계 상태 새로 확인':'인계 서버 다시 확인'}</button></div>
 {data&&data.dutyApproval===null&&<p role="status">공식 담당 인계의 새 신청·수락과 관리자 확인 기능을 준비 중입니다. 협업·수합 인계와 기존 요청의 반려·취소는 현재 권한에 따라 계속 처리할 수 있습니다.</p>}
 {data?.canManageYear&&!draft&&<AnnualContinuityPanel connection={connection} member={member}/>}
 {data&&!draft&&<><div className="transitions-start"><section><h3>담당 업무 넘기기</h3><p>공식 업무·수합·협업 중 넘길 범위를 직접 선택합니다.</p><button className="transition-primary" disabled={busy||!data.resources.length||!data.recipients.length} onClick={()=>setDraft({confirmed:false,plan:{kind:'handover',recipientMemberId:'',recipientVersion:1,resources:[],note:''}})}>업무 인계 준비</button>{(!data.resources.length||!data.recipients.length)&&<p className="transition-hint">인계할 업무와 인수 가능한 교사가 있어야 시작할 수 있습니다.</p>}</section>{data.canManageYear&&<section><h3>다음 학년도 준비하기</h3><p>부서·학급·교과 구조와 공식 기간을 확인합니다.</p><button disabled={busy} onClick={()=>setDraft({confirmed:false,plan:{kind:'new_year',sourceYearId:'',targetYear:new Date().getFullYear()+1,firstDay:'',lastDay:'',term1First:'',term1Last:'',term2First:'',term2Last:'',copyStructure:true}})}>새 학년도 준비</button></section>}</div>
 {!data.records.length&&<p className="transitions-empty">이 페이지에 표시할 인계 기록이 없습니다.</p>}<div className="transitions-records">{data.records.map(record=><article key={record.id} id={'transition-'+record.id} data-transition-id={record.id} tabIndex={-1} aria-label={highlight===record.id?'알림에서 선택한 인계':undefined}>
  <header><span className="transition-state" data-state={record.state}>{stateLabels[record.state]}</span><h3 aria-label={`${record.title} · ${stateLabels[record.state]}`}>{record.title}</h3></header>
  <ul>{record.summary.map((line,i)=><li key={i}>{line}</li>)}</ul>
  {record.adminReview&&<section aria-label="관리자 확인 이력"><p>{record.adminReview.name} · {record.adminReview.decision==='confirmed'?'관리자 확인 완료':'관리자 반려'}</p><p><time dateTime={record.adminReview.recordedAt}>{new Date(record.adminReview.recordedAt).toLocaleString('ko-KR')}</time></p><p>{record.adminReview.reason}</p></section>}
  <div className="transitions-actions">{([['admin_confirm','관리자 확인'],['admin_reject','관리자 반려'],['accept','인수 확인'],['reject','반려'],['cancel','인계 요청 취소']] as const).map(([kind,label])=>canAct(record,kind)&&<button className={['admin_confirm','accept'].includes(kind)?'transition-primary':undefined} key={kind} disabled={busy} onClick={()=>setDraft({confirmed:false,action:{kind,recordId:record.id,expectedVersion:record.version,reason:''}})}>{label}</button>)}</div>
 </article>)}</div><nav aria-label="인계 기록 페이지"><button disabled={busy||!history.length} onClick={()=>{setCursor(history.at(-1)!);setHistory(history.slice(0,-1))}}>이전</button><button disabled={busy||!data.nextCursor} onClick={()=>{setHistory([...history,cursor]);setCursor(data.nextCursor)}}>다음</button></nav></>}
 {draft&&!allowed&&<p role="status">현재 인계 권한과 대상을 다시 확인할 때까지 보관한 입력을 숨깁니다.</p>}
 {draft&&allowed&&<form className="wh-composer transitions-composer" aria-label="학교 인계 및 학년도 변경" onSubmit={e=>{e.preventDefault();if(!allowed||!recipientReady||busy||draft.pending||!draft.confirmed)return;if(draft.action)void commit(draft.action);else if(plan&&draft.preview){if(Date.parse(draft.preview.expiresAt)<=Date.now()){setError('미리보기 유효 시간이 지났습니다. 현재 대상을 다시 확인해 주세요.');setDraft({...draft,preview:undefined,confirmed:false});return}void commit({kind:'apply',plan,fingerprint:draft.preview.fingerprint})}}}><header className="wh-compose-heading"><span className="wh-compose-eyebrow">{plan?.kind==='new_year'?'새 학년도':'업무 인계'}</span><h3>{draft.action?actionTitles[draft.action.kind]:plan?.kind==='new_year'?'새 학년도 준비':'넘길 업무와 인수 교사 선택'}</h3>{plan&&<ol className="transitions-steps" aria-label="인계 준비 단계"><li aria-current={!draft.preview?'step':undefined}><span>1</span>대상·내용 입력</li><li aria-current={draft.preview&&!draft.confirmed?'step':undefined}><span>2</span>변경 미리보기</li><li aria-current={draft.preview&&draft.confirmed?'step':undefined}><span>3</span>확인 후 요청</li></ol>}</header><fieldset className="wh-compose-body" disabled={busy||!!draft.pending}>
 {plan?.kind==='handover'&&<><div className="transitions-handover-grid"><div className="transitions-recipient">
  <label>인수 교사<select aria-label="인수 교사" required value={recipientReady?plan.recipientMemberId:''} onChange={e=>{
    const person=recipients.find(x=>!x.ambiguous&&x.memberId===e.target.value)
    setError('')
    updatePlan({...plan,recipientMemberId:person?.memberId??'',recipientVersion:person?.version??1},person?.label??'')
  }}>
   <option value="">선택</option>
   {recipients.map(x=><option key={x.memberId} value={x.memberId} disabled={x.ambiguous}>{x.label}{x.ambiguous?' · 구분 필요':''}</option>)}
  </select></label>
  {recipients.some(x=>x.ambiguous)&&<p role="status">구분할 수 없는 동명이인은 선택할 수 없습니다. 관리자에게 부서·학년·교과 확인을 요청해 주세요.</p>}
  <p className="transition-hint">선택한 업무만 인계합니다. 요청 저장만으로 담당이 바뀌지 않습니다.</p>
 </div><fieldset className="transitions-resources"><legend>인계할 공식 업무</legend>{data?.resources.map(item=><label className="transition-check transition-resource" key={item.kind+item.id}><input type="checkbox" disabled={item.kind==='duty'&&data?.dutyApproval!=='admin_review_v1'} checked={plan.resources.some(x=>x.kind===item.kind&&x.id===item.id)} onChange={e=>updatePlan({...plan,resources:e.target.checked?[...plan.resources,item]:plan.resources.filter(x=>x.kind!==item.kind||x.id!==item.id)})}/>{item.label} · {item.version}판{item.kind==='duty'&&data?.dutyApproval!=='admin_review_v1'?' · 관리자 확인 준비 중':''}</label>)}</fieldset></div><label>인계 내용<textarea aria-label="인계 내용" required rows={4} placeholder="인수할 선생님이 알아야 할 내용을 적어 주세요." maxLength={2000} value={plan.note} onChange={e=>updatePlan({...plan,note:e.target.value})}/></label></>}
 {plan?.kind==='new_year'&&<><div className="transitions-date-grid"><label>기준 학년도<select aria-label="기준 학년도" required value={plan.sourceYearId} onChange={e=>updatePlan({...plan,sourceYearId:e.target.value})}><option value="">선택</option>{data?.years.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></label><label>새 학년도<input aria-label="새 학년도" type="number" min={schoolAdminLimits.schoolYearBounds.min} max={schoolAdminLimits.schoolYearBounds.max} required value={plan.targetYear} onChange={e=>updatePlan({...plan,targetYear:Number(e.target.value)})}/></label></div><div className="transitions-date-grid">{([['firstDay','학년도 시작일'],['lastDay','학년도 마지막 날'],['term1First','1학기 시작일'],['term1Last','1학기 마지막 날'],['term2First','2학기 시작일'],['term2Last','2학기 마지막 날']] as const).map(([key,label])=><label key={key}>{label}<input aria-label={label} type="date" required value={plan[key]} onChange={e=>updatePlan({...plan,[key]:e.target.value})}/></label>)}</div><label className="transition-check"><input type="checkbox" checked={plan.copyStructure} onChange={e=>updatePlan({...plan,copyStructure:e.target.checked})}/>부서·학급·교과 구조를 새 ID로 복사</label><p>학생 진급·교사 배정·성적·누가기록은 복사하지 않습니다. 공식 날짜를 입력하고 미리보기에서 확인하세요. {ACADEMIC_YEAR_START_MESSAGE} 종료일은 다음 해여도 됩니다.</p></>}
 {draft.action&&selectedRecord&&<section className="transitions-review" aria-label="확인할 인계"><h3>{selectedRecord.title}</h3><p>{stateLabels[selectedRecord.state]} · {selectedRecord.version}판</p><ul>{selectedRecord.summary.map((line,index)=><li key={index}>{line}</li>)}</ul>{selectedRecord.adminReview&&<p>관리자 {selectedRecord.adminReview.name} · {selectedRecord.adminReview.decision==='confirmed'?'확인 완료':'반려'} · {selectedRecord.adminReview.reason}</p>}</section>}
 {draft.action&&(draft.action.kind==='admin_confirm'||draft.action.kind==='admin_reject')&&<p>관리자는 인계 대상과 현재 담당을 확인합니다. 확인해도 담당이 바로 바뀌지 않으며, 받는 교사의 수락이 필요합니다.</p>}
 {draft.action&&<label>확인·반려·취소 사유<textarea aria-label="확인·반려·취소 사유" required rows={4} maxLength={1000} value={draft.action.reason} onChange={e=>setDraft({...draft,confirmed:false,action:{...draft.action!,reason:e.target.value}})}/></label>}
 {plan&&<div className="transitions-preview-action"><button type="button" disabled={!recipientReady} onClick={()=>void preview()}>변경 대상 미리보기</button><p className="transition-hint">미리보기에서는 변경을 저장하지 않습니다.</p></div>}
 {draft.preview&&recipientReady&&<section className="transitions-review" aria-label="인계 변경 미리보기"><strong>변경 대상 {draft.preview.affectedCount}건</strong>{selectedRecipient?.sameName&&<p>인수 교사 · {selectedRecipient.label}</p>}<ul>{draft.preview.summary.map((line,i)=><li key={i}>{line}</li>)}</ul><p>이번에 포함하지 않는 자료</p><ul>{draft.preview.excluded.map((line,i)=><li key={i}>{line}</li>)}</ul></section>}
 {(draft.preview&&recipientReady||draft.action)&&<label className="transition-check transition-confirm"><input type="checkbox" checked={draft.confirmed} onChange={e=>setDraft({...draft,confirmed:e.target.checked})}/>현재 대상과 변경 내용을 확인했습니다</label>}
 </fieldset><footer className="wh-compose-footer"><p>{plan&&!draft.preview?'먼저 변경 대상을 미리 확인해 주세요.':'내용을 확인하고 요청 버튼을 눌러야 서버에 반영됩니다.'}</p><div className="transitions-actions"><button type="button" disabled={busy||!!draft.pending} onClick={()=>setDraft(undefined)}>취소</button><button className="transition-primary" disabled={busy||!!draft.pending||!recipientReady||!draft.confirmed||!!plan&&!draft.preview}>확인한 변경 요청</button></div></footer></form>}
 {draft?.pending&&<aside className="transitions-recovery" aria-label="보관한 인계 요청"><strong role="status">{busy?'인계 요청을 처리하고 있습니다':'이전 요청의 결과를 먼저 확인해 주세요'}</strong><p>{busy?'입력과 요청 번호를 보관하고 처리 결과를 기다립니다.':'입력과 요청 번호를 유지합니다. 결과를 확인하기 전에는 새 요청을 보내지 않습니다.'}</p><button className="transition-primary" type="button" disabled={busy} onClick={()=>void commit(draft.pending!.command,draft.pending!.key,true)}>{busy?'처리 결과 확인 중…':'원래 인계 요청 결과 확인'}</button></aside>}
 {draft&&!allowed&&!draft.pending&&<button onClick={()=>setDraft(undefined)}>취소</button>}
 </details>
}
