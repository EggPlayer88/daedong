import libraryStyles from '../documents/library-ui.css?inline'
import { useCallback,useEffect,useMemo,useRef,useState } from 'react'
import type {Membership} from '../contracts'
import type {SupabaseConnection} from '../connection/supabase-connection'
import {useEditDraft} from '../app/edit-drafts'
import {recoveryScope,usePendingRequest} from '../app/pending-requests'
import type {WorkflowResultListener} from '../app/workflow-results'
import { ServiceError } from '../services/service-values'
import {createKnowledgeService} from './adapter'
import {blankSource,knowledgeCommand,knowledgeReceipt,sourceEffective,sourceInput,sourceLabels,SOURCE_KINDS,type KnowledgeCommand,type KnowledgeList,type KnowledgeSource,type SourceInput} from './contracts'
import {reportKnowledgeResult} from './workflow-results'
import styles from './knowledge.css?inline'
import {KnowledgeImport,KnowledgeSourceFile} from './KnowledgeImport'
import {KnowledgeCitationPanel} from './KnowledgeCitationPanel'
import {KnowledgeHistoryPanel} from './KnowledgeHistoryPanel'
import {KnowledgeComparison} from './KnowledgeComparison'
import {KnowledgeIntake,PublicationReview} from './KnowledgeIntake'
import {KnowledgeBody} from './KnowledgeBody'
import {applicationLabel,sameTitleNote} from './evidence'
import {knowledgeAssistantRequest,validKnowledgeOpenRequest,type KnowledgeAssistantRequest,type KnowledgeOpenRequest} from './assistant-links'
interface SourceAction{source:KnowledgeSource;kind:'publish'|'retire';reason:string}
interface Draft{base?:{id:string;version:number};recoveredAction?:Extract<KnowledgeCommand,{reason:string}>;input:SourceInput;original?:KnowledgeSource;action?:SourceAction;pending?:{command:KnowledgeCommand;key:string}}
export interface KnowledgeWorkspaceProps{connection:SupabaseConnection;member:Membership;date:string;revision?:number;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener;onAskAssistant?:(request:KnowledgeAssistantRequest)=>void|Promise<void>;openRequest?:KnowledgeOpenRequest;onReturnToSource?:()=>void;returnLabel?:string}
type Props=KnowledgeWorkspaceProps
export function KnowledgeWorkspace(props:Props){return <ScopedKnowledgeWorkspace key={recoveryScope(props.member)} {...props}/> }
function ScopedKnowledgeWorkspace({connection,member,date,revision=0,onNavigationLockChange,onWorkflowResult,onAskAssistant,openRequest,onReturnToSource,returnLabel}:Props){
 const service=useMemo(()=>createKnowledgeService(connection),[connection]),memory=useEditDraft<Draft>(member,'knowledge-editor'),importMemory=useEditDraft<unknown>(member,'knowledge-import')
 const recovery=usePendingRequest(member,'knowledge'),importRecovery=usePendingRequest(member,'knowledgeImport')
 const[importing,setImporting]=useState(Boolean(importRecovery.request||importMemory.dirty)),[importLocked,setImportLocked]=useState(false)
 const[importedSource,setImportedSource]=useState<string>(),importedHeading=useRef<HTMLHeadingElement>(null)
 const onImportLock=useCallback((locked:boolean)=>setImportLocked(locked),[])
 const[draft,setDraftState]=useState<Draft|undefined>(()=>{if(memory.initial)return memory.initial;try{if(recovery.request){const command=knowledgeCommand(recovery.request.command);return {input:'input'in command?command.input:blankSource(),base:command.kind==='update'?{id:command.id,version:command.expectedVersion}:undefined,recoveredAction:'reason'in command?command:undefined,pending:{command,key:recovery.request.key}}}}catch{}return undefined}),[response,setResponse]=useState<{key:object;value:KnowledgeList}>(),[query,setQuery]=useState(''),[applied,setApplied]=useState(''),[cursor,setCursor]=useState<string|null>(null),[history,setHistory]=useState<(string|null)[]>([])
 const[reload,setReload]=useState(0),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const[handing,setHanding]=useState<string>(),handoff=useRef(false)
 const[historySource,setHistorySource]=useState<string>()
 // 거절된 판을 재시도하지 않고 목록·비교·이력만 새 응답으로 교체한다.
 const[readRefresh,setReadRefresh]=useState(0)
 const refreshResults=useCallback(()=>{setLoading(true);setResponse(undefined);setReadRefresh(value=>value+1)},[])
 // 이력에서 열었던 원문은 이력 갱신 시 선택이 해제된다. 함께 열어 둔 별도 인용도 다시 조회한다.
 const refreshFromHistory=useCallback(()=>{setLoading(true);setResponse(undefined);setReload(value=>value+1);setNotice('선택한 판을 열 수 없어 목록과 이력을 다시 확인합니다.')},[])
 const epoch=useRef(0),writing=useRef(false),heading=useRef<HTMLHeadingElement>(null),lifetime=useRef({service,date})
 // 새 연결·기준일이 렌더된 순간부터 이전 저장 응답과 결과 전달을 분리한다.
 if(lifetime.current.service!==service||lifetime.current.date!==date){lifetime.current={service,date};epoch.current++}
 const setDraft=(value:Draft|undefined)=>{memory.save(value);setDraftState(value)}
 const action=draft?.action
 // 연결이나 조회 범위가 바뀐 첫 렌더에서 이전 비교 원문이 남지 않도록 한다.
 const listKey=useMemo(()=>({}),[service,member.id,date,applied,cursor,reload,revision,readRefresh])
 const data=response?.key===listKey?response.value:undefined
 const draftSourceId=draft?.original?.id??draft?.base?.id
 const draftAllowed=!!data&&!loading&&(!draftSourceId||data.items.some(x=>x.id===draftSourceId&&x.status==='draft'&&(data.canManage||x.authorMemberId===member.id)))&&(!action||(data.canManage&&data.items.some(x=>x.id===action.source.id)))
 const setAction=(value:SourceAction|undefined)=>setDraft(value?{input:blankSource(),action:value}:undefined)
 useEffect(()=>{writing.current=false;setBusy(false);handoff.current=false;setHanding(undefined);return()=>{epoch.current++}},[service,member.id,date])
 useEffect(()=>{onNavigationLockChange?.(!!draft||busy||!!action||importLocked);return()=>onNavigationLockChange?.(false)},[draft,busy,action,importLocked,onNavigationLockChange])
 useEffect(()=>{let live=true;setLoading(true);setError('');setResponse(undefined);void service.list(member.id,applied,cursor).then(value=>{if(live)setResponse({key:listKey,value})}).catch(failure=>{if(live)setError(failure instanceof ServiceError?failure.message:'학교 자료를 불러오지 못했습니다.')}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[listKey])
 useEffect(()=>{if(draft)heading.current?.focus()},[!!draft])
 useEffect(()=>{if(!importing&&!loading&&data?.items.some(source=>source.id===importedSource))importedHeading.current?.focus()},[importing,loading,data,importedSource])
 async function save(command:KnowledgeCommand,key:string=crypto.randomUUID()){
  if(writing.current||(!draft?.pending&&(!draftAllowed||draft?.recoveredAction)))return
  try{command=knowledgeCommand(command)}catch(failure){setError(failure instanceof ServiceError?failure.message:'저장할 입력을 다시 확인해 주세요.');return}
  const snapshot={...draft,input:draft?.input??('input'in command?command.input:blankSource()),original:draft?.original,pending:{command,key}}
  recovery.put({command,key});writing.current=true;setBusy(true);setError('');setNotice('');setDraft(snapshot);const started=epoch.current,report=onWorkflowResult
  try{const receipt=knowledgeReceipt(await service.mutate(member.id,command,key),key,command);if(command.kind==='create'&&receipt.version!==1)throw new ServiceError('RESULT_UNKNOWN');if(started!==epoch.current)return;recovery.remove(key);setDraft(undefined);setNotice(`서버에 ${receipt.version}판으로 저장했습니다.`);reportKnowledgeResult(report,member,command.kind,receipt);setReload(value=>value+1)}
  catch(failure){if(started!==epoch.current)return;if(failure instanceof ServiceError&&['CANCELLED','FORBIDDEN','INACTIVE_MEMBERSHIP'].includes(failure.code))setResponse(undefined);setError(failure instanceof ServiceError?failure.message:'저장 결과를 확인하지 못했습니다. 원래 요청으로 다시 확인해 주세요.');if(failure instanceof ServiceError&&['INVALID_INPUT','CONFLICT','FORBIDDEN','NOT_FOUND','INACTIVE_MEMBERSHIP'].includes(failure.code)){recovery.remove(key);setDraft({...snapshot,pending:undefined})}}
  finally{if(started===epoch.current){writing.current=false;setBusy(false)}}
 }
 function edit(source?:KnowledgeSource){setAction(undefined);setError('');setNotice('');setDraft({input:source?{title:source.title,kind:source.kind,body:source.body,locator:source.locator,effectiveFrom:source.effectiveFrom,effectiveThrough:source.effectiveThrough}:{...blankSource(),effectiveFrom:date},original:source})}
 async function askAbout(source:KnowledgeSource){
  if(!onAskAssistant||draft||busy||loading||importLocked||handoff.current||!data?.items.some(item=>item.id===source.id&&item.version===source.version))return
  const started=epoch.current;handoff.current=true;setHanding(source.id);setError('')
  try{await onAskAssistant(knowledgeAssistantRequest(source,member,date))}
  catch{if(started===epoch.current)setError('이 자료를 비서에게 전달하지 못했습니다. 게시 상태와 적용 기간을 다시 확인해 주세요.')}
  finally{if(started===epoch.current){handoff.current=false;setHanding(undefined)}}
 }
 if(importing)return <section className="knowledge document-library-ui"><style>{styles}</style><style>{libraryStyles}</style><KnowledgeImport onWorkflowResult={onWorkflowResult} connection={connection} member={member} date={date} onNavigationLockChange={onImportLock} onClose={()=>setImporting(false)} onCreated={receipt=>{setQuery('');setApplied('');setCursor(null);setHistory([]);setHistorySource(undefined);setImportedSource(receipt.id);setImporting(false);setNotice(`원본을 연결한 자료 초안을 ${receipt.version}판으로 만들었습니다. 게시 검토는 별도로 진행해 주세요.`);setReload(value=>value+1)}}/></section>
 return <section className="knowledge document-library-ui" aria-label="학교 지식 자료"><style>{styles}</style><style>{libraryStyles}</style>
 <header className="ws-page-intro"><div><h2>학교 자료</h2></div><div className="knowledge-actions"><button type="button" className="knowledge-primary" disabled={busy||!!draft||!!action} onClick={()=>setImporting(true)}>파일에서 자료 가져오기</button><button type="button" disabled={busy||!!draft||!!action||!data} onClick={()=>edit()}>자료 초안 등록</button></div></header>
 {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {openRequest&&(draft||busy||importLocked)?<section className="knowledge-citation" role="status"><p>{validKnowledgeOpenRequest(openRequest,member)?'비서 답변에서 선택한 인용 원문 확인을 기다리고 있습니다. 작성 중인 입력과 기존 요청 번호를 먼저 마무리해 주세요.':'현재 계정·학교와 맞지 않는 인용 요청은 열지 않습니다.'}</p></section>:openRequest&&<KnowledgeCitationPanel connection={connection} member={member} date={date} revision={revision+reload} request={openRequest} onReadDenied={refreshResults} onAskAssistant={onAskAssistant} onReturnToSource={onReturnToSource} returnLabel={returnLabel}/>}
 {historySource&&!draft&&!busy&&!importLocked&&<KnowledgeHistoryPanel connection={connection} member={member} date={date} revision={revision+reload+readRefresh} sourceId={historySource} title={data?.items.find(item=>item.id===historySource)?.title} onReadDenied={refreshFromHistory} onClose={()=>setHistorySource(undefined)} onAskAssistant={onAskAssistant}/>}
 {draft?.pending&&<section role="status"><p>이전 요청의 결과를 먼저 확인합니다. 같은 요청으로 재확인하며 새 저장을 만들지 않습니다.</p><button disabled={busy} onClick={()=>void save(draft.pending!.command,draft.pending!.key)}>원래 요청 결과 확인</button></section>}
 {draft&&!draftAllowed&&<section role="status"><p>현재 권한과 자료를 다시 확인할 때까지 편집 내용을 숨겼습니다. 입력과 이전 요청 번호는 이 탭에 보관됩니다.</p><button disabled={loading||busy} onClick={()=>setReload(value=>value+1)}>연결 다시 확인</button>{!draft.pending&&<button disabled={busy} onClick={()=>setDraft(undefined)}>작성 취소</button>}</section>}
 {draft?.recoveredAction&&!draft.pending&&draftAllowed&&<section role="status"><p>이전 변경 요청은 처리되지 않았습니다. 보관한 사유: {draft.recoveredAction.reason}</p><button onClick={()=>setDraft(undefined)}>최신 자료에서 다시 검토</button></section>}
 {draft&&draftAllowed&&!action&&!draft.recoveredAction&&<form aria-label="학교 자료 작성" onSubmit={event=>{event.preventDefault();if(busy||draft.pending||!draftAllowed)return;try{const input=sourceInput(draft.input);const base=draft.original??draft.base;void save(base?{kind:'update',id:base.id,expectedVersion:base.version,input}:{kind:'create',input})}catch{setError('제목·본문·근거 위치와 적용 기간을 확인해 주세요.')}}}>
 <h3 ref={heading} tabIndex={-1}>{draft.original||draft.base?'자료 수정':'자료 초안'}</h3><fieldset className="library-source-fields" disabled={busy||!!draft.pending}>
 <label>제목<input required maxLength={200} value={draft.input.title} onChange={e=>setDraft({...draft,input:{...draft.input,title:e.target.value}})}/></label>
 <label>종류<select aria-label="종류" value={draft.input.kind} onChange={e=>setDraft({...draft,input:{...draft.input,kind:e.target.value as SourceInput['kind']}})}>{SOURCE_KINDS.map(kind=><option key={kind} value={kind}>{sourceLabels[kind]}</option>)}</select></label>
 <label>근거 위치<input required maxLength={500} placeholder="예: 학교 규정 제3조, 연간 계획 12쪽" value={draft.input.locator} onChange={e=>setDraft({...draft,input:{...draft.input,locator:e.target.value}})}/></label>
 <label>적용 시작일<input required type="date" value={draft.input.effectiveFrom} onChange={e=>setDraft({...draft,input:{...draft.input,effectiveFrom:e.target.value}})}/></label>
 <label>적용 마지막 날 · 무기한이면 비움<input type="date" min={draft.input.effectiveFrom} value={draft.input.effectiveThrough} onChange={e=>setDraft({...draft,input:{...draft.input,effectiveThrough:e.target.value}})}/></label>
 <label className="library-wide">확인한 원문<textarea aria-label="확인한 원문" required maxLength={100000} value={draft.input.body} onChange={e=>setDraft({...draft,input:{...draft.input,body:e.target.value}})}/></label>
 <p className="knowledge-muted">초안 저장 후 담당자가 게시합니다. 이전 판은 이력에 남습니다.</p>
 </fieldset><div className="knowledge-actions"><button className="knowledge-primary" disabled={busy||!!draft.pending}>초안 저장</button><button type="button" disabled={busy||!!draft.pending} onClick={()=>{setDraft(undefined);setError('')}}>작성 취소</button></div></form>}
 {action?.kind==='publish'&&draftAllowed&&data&&<PublicationReview draft={action.source} items={data.items} date={date}/>}
 {action&&draftAllowed&&<form aria-label="자료 게시 상태 변경" onSubmit={event=>{event.preventDefault();if(busy||draft?.pending||!draftAllowed)return;void save({kind:action.kind,id:action.source.id,expectedVersion:action.source.version,reason:action.reason})}}><h3>{action.source.title} · {action.kind==='publish'?'게시 확인':'게시 종료'}</h3><p>확인한 {action.source.version}판에 적용합니다. 최신 판이 다르면 변경을 멈춥니다.</p><label>확인 근거 또는 사유<textarea aria-label="확인 근거 또는 사유" required maxLength={1000} disabled={busy||!!draft?.pending} value={action.reason} onChange={e=>setAction({...action,reason:e.target.value})}/></label><div className="knowledge-actions"><button className="knowledge-primary" disabled={busy||!!draft?.pending}>확인한 변경 적용</button><button type="button" disabled={busy||!!draft?.pending} onClick={()=>setAction(undefined)}>취소</button></div></form>}
 {!draft&&!action&&<><form role="search" onSubmit={event=>{event.preventDefault();setApplied(query.trim());setCursor(null);setHistory([])}}><label>학교 자료 검색<input type="search" placeholder="규정·업무 안내 검색" maxLength={200} value={query} onChange={e=>setQuery(e.target.value)}/></label><button>검색</button></form>
 {loading?<p role="status">학교 자료를 불러오는 중…</p>:data?<><div className="library-list-heading"><h3>학교 자료 목록</h3><span>{date} 기준 · <span>현재 쪽 {data.items.length}개</span></span></div>
 <KnowledgeIntake/>
 <KnowledgeComparison items={data.items} date={date}/>
 <div className="knowledge-list">{data.items.map(source=>{const note=sameTitleNote(source,data.items,date);return <article key={source.id}><header><div><h3 ref={source.id===importedSource?importedHeading:undefined} tabIndex={source.id===importedSource?-1:undefined}>{source.title}</h3><p className="knowledge-muted">{sourceLabels[source.kind]} · {applicationLabel(source,date)} · {source.version}판</p></div>{source.status==='published'&&<span className="knowledge-published">게시 중</span>}</header>
 {note&&<p className="knowledge-note">{note}</p>}
 <div className="library-source-meta"><span>근거 · {source.locator}</span><span>적용 · {source.effectiveFrom}~{source.effectiveThrough||'종료일 없음'}</span></div><details><summary>원문 확인</summary><p className="knowledge-muted">저장된 {source.version}판 본문입니다. 연결된 원본 파일은 아래에서 따로 확인할 수 있습니다.</p><KnowledgeBody source={source}/></details><KnowledgeSourceFile key={`${source.id}:${source.version}`} connection={connection} member={member} sourceId={source.id} sourceVersion={source.version}/><div className="knowledge-actions library-source-actions">
 {onAskAssistant&&<button className="knowledge-primary" type="button" disabled={!!handing||!sourceEffective(source,date)} onClick={()=>void askAbout(source)}>{handing===source.id?'자료 전달 중…':'이 자료로 질문'}</button>}
 {(data.canManage||source.authorMemberId===member.id)&&source.status==='draft'&&<button onClick={()=>edit(source)}>초안 수정</button>}
 {data.canManage&&source.status==='draft'&&<button onClick={()=>setAction({source,kind:'publish',reason:''})}>게시 검토</button>}
 <details className="library-more-actions knowledge-more-actions"><summary>자료 더보기</summary><div className="knowledge-actions">
  <button type="button" onClick={()=>setHistorySource(source.id)}>이전 판 보기</button>
  {data.canManage&&source.status==='published'&&<button className="knowledge-retire" onClick={()=>setAction({source,kind:'retire',reason:''})}>게시 종료</button>}
 </div></details>
 {onAskAssistant&&source.status==='draft'&&<p className="knowledge-draft-note" role="status">초안은 AI 근거로 보내지 않습니다. 담당자의 게시 검토를 마친 자료로 질문해 주세요.</p>}
 </div></article>})}{!data.items.length&&<p>검색 조건에 맞는 학교 자료가 없습니다.</p>}</div><nav aria-label="학교 자료 페이지"><button disabled={!history.length} onClick={()=>{setCursor(history.at(-1)!);setHistory(history.slice(0,-1))}}>이전</button><span>{history.length+1}쪽</span><button disabled={!data.nextCursor} onClick={()=>{setHistory([...history,cursor]);setCursor(data.nextCursor)}}>다음</button></nav></>:<button onClick={()=>setReload(value=>value+1)}>연결 다시 확인</button>}</>}
 </section>
}
