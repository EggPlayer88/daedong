import libraryStyles from '../documents/library-ui.css?inline'
import {useEffect,useId,useMemo,useRef,useState} from 'react'
import type {Membership} from '../contracts'
import type {SupabaseConnection} from '../connection/supabase-connection'
import {useEditDraft} from '../app/edit-drafts'
import {recoveryScope,usePendingRequest} from '../app/pending-requests'
import type {WorkflowResultListener} from '../app/workflow-results'
import { ServiceError } from '../services/service-values'
import {requestBlobDownload} from '../files/download'
import {createKnowledgeImportService,type KnowledgeImportService} from './import-adapter'
import {omissionLabels,extractedInput,importCommit,type ImportCommit,type ImportResult} from './import-contracts'
import {SOURCE_KINDS,sourceInput,sourceLabels,knowledgeReceipt,type SourceInput} from './contracts'
import {reportKnowledgeResult} from './workflow-results'
import {HwpIntake} from './HwpIntake'
import styles from '../documents/documents.css?inline'
type Pending={kind:'file';key:string;extractKey:string;file:File}|{kind:'commit';key:string;input:ImportCommit}
type Memory={result:ImportResult|null;input:SourceInput|null;pending:Pending|null;reviewed:boolean;folded:boolean}
interface Props{connection:SupabaseConnection;member:Membership;date:string;onCreated:(receipt:{id:string;version:number})=>void;onClose:()=>void;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener;service?:KnowledgeImportService}
export function KnowledgeImport(props:Props){return <ImportScope key={recoveryScope(props.member)} {...props}/>}
function ImportScope({connection,member,date,onCreated,onClose,onNavigationLockChange,onWorkflowResult,service:provided}:Props){
 const service=useMemo(()=>provided??createKnowledgeImportService(connection),[connection,provided]),memory=useEditDraft<Memory>(member,'knowledge-import'),recovery=usePendingRequest(member,'knowledgeImport'),id=useId()
 const[saved]=useState(memory.initial),[result,setResult]=useState<ImportResult|null>(saved?.result??null),[input,setInput]=useState<SourceInput|null>(saved?.input??null),[pending,setPending]=useState<Pending|null>((recovery.request?.command as Pending|undefined)??saved?.pending??null),[reviewed,setReviewed]=useState(saved?.reviewed??false),[folded,setFolded]=useState(saved?.folded??false),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[ready,setReady]=useState(false),[formats,setFormats]=useState<string[]>(['hwpx']),[error,setError]=useState(''),[notice,setNotice]=useState(''),[discard,setDiscard]=useState(false),[denied,setDenied]=useState(false)
 const alive=useRef(true),writing=useRef(false),epoch=useRef(0),lifetime=useRef({service,date}),locked=busy||Boolean(pending),dirty=Boolean(result||input||pending)
 if(lifetime.current.service!==service||lifetime.current.date!==date){lifetime.current={service,date};epoch.current++}
 useEffect(()=>{alive.current=true;writing.current=false;setBusy(false);return()=>{alive.current=false;epoch.current++}},[service,date])
 useEffect(()=>{onNavigationLockChange?.(busy||(!folded&&dirty));return()=>onNavigationLockChange?.(false)},[busy,dirty,folded,onNavigationLockChange])
 useEffect(()=>{memory.save(dirty?{result,input,pending,reviewed,folded}:undefined,dirty)},[result,input,pending,reviewed,folded,dirty,memory])
 useEffect(()=>{setReviewed(false)},[input])
 async function connect(){const started=epoch.current,current=()=>alive.current&&started===epoch.current;setLoading(true);setError('');try{const value=service.formats?await service.formats(member.id):{available:await service.ready(member.id),extensions:['hwpx']};if(current()){setReady(value.available);setFormats(value.extensions);setDenied(false)}}catch(error){if(current()){setReady(false);setError(error instanceof ServiceError?error.message:'자료 가져오기 연결을 확인하지 못했습니다.')}}finally{if(current())setLoading(false)}}
 useEffect(()=>{void connect()},[service,member.id,date])
 function fail(error:unknown){if(!alive.current)return;const problem=error instanceof ServiceError?error:new ServiceError('RESULT_UNKNOWN');setError(problem.message);if(['FORBIDDEN','INACTIVE_MEMBERSHIP'].includes(problem.code)){setDenied(true);setReady(false)}}
 async function execute(next:Pending,retry=false){
  if(writing.current||denied)return
  if(next.kind==='commit')try{next={...next,input:importCommit(next.input)}}catch(error){fail(error);return}
  const started=epoch.current,report=onWorkflowResult,current=()=>alive.current&&started===epoch.current
  writing.current=true;setBusy(true);setError('');setPending(next);recovery.put({key:next.key,command:next})
  try{
   if(next.kind==='file'){
    const reserved=await service.prepare(member.id,next.file,next.key,retry&&!ready);if(!current())return
    if(!reserved.uploaded&&ready){await service.upload(member.id,reserved.fileId,next.file);if(!current())return}
    const value=await service.extract(member.id,reserved.fileId,next.extractKey,retry&&!ready);if(!current())return
    setResult(value);setInput(extractedInput(value,date));setReviewed(false);setNotice('실제 문단을 가져왔습니다. 파일에서 읽지 못한 부분과 적용 기간을 확인한 뒤 초안으로 저장해 주세요.');setPending(null);recovery.remove(next.key)
   }else{
    const receipt=knowledgeReceipt(await service.commit(member.id,next.input,next.key,retry&&!ready),next.key,{kind:'create',input:next.input.input})
    if(receipt.version!==1)throw new ServiceError('RESULT_UNKNOWN')
    if(!current())return
    setPending(null);recovery.remove(next.key);setResult(null);setInput(null);memory.remove();setNotice('자료 초안 저장을 확인했습니다. 게시 검토는 별도로 진행해 주세요.')
    reportKnowledgeResult(report,member,'import',receipt)
    try{onCreated(receipt)}catch{/* 후속 화면 오류가 접수된 초안을 다시 만들게 하지 않는다. */}
   }
  }catch(error){if(!current())return;const problem=error instanceof ServiceError?error:new ServiceError('RESULT_UNKNOWN');if(['INVALID_INPUT','NOT_FOUND','FORBIDDEN','INACTIVE_MEMBERSHIP','CONFLICT'].includes(problem.code)){setPending(null);recovery.remove(next.key)}fail(problem)}
  finally{if(current()){writing.current=false;setBusy(false)}}
 }
 function save(){try{if(!result||!input||!reviewed||!ready)return;const checked=importCommit({fileId:result.fileId,fileVersion:result.fileVersion,extractionSha256:result.extraction.extractionSha256,input:sourceInput(input)});void execute({kind:'commit',key:`source-${crypto.randomUUID()}`,input:checked})}catch{setError('제목·자료 종류·근거 위치·적용 기간과 확인한 본문을 점검해 주세요.')}}
 function close(){if(locked)return;if(dirty&&!discard){setDiscard(true);return}memory.remove();onClose()}
 return <section className="documents-workspace document-library-ui" aria-label="HWPX 학교자료 가져오기"><style>{styles}</style><style>{libraryStyles}</style><header className="documents-header"><div><h3>{formats.includes('xlsx')?'파일에서 학교 자료 가져오기':'HWPX에서 학교 자료 가져오기'}</h3><p className="documents-muted">원본 파일은 비공개로 보존합니다. 읽어 온 문단을 확인해 초안을 만들고, 게시 여부는 별도로 결정합니다.</p></div><button type="button" disabled={locked} onClick={close}>{discard?'입력 버리고 닫기':'가져오기 닫기'}</button></header>{error&&<p role="alert" className="documents-status">{error}</p>}{notice&&<p role="status" className="documents-status">{notice}</p>}{discard&&<p role="status">다시 닫기를 누르면 현재 입력만 버립니다. 이미 업로드한 원본은 자동 삭제하지 않습니다.</p>}
  {pending&&<section className="documents-status" aria-label="원문 가져오기 결과 확인"><p>원본과 입력, 기존 요청 번호를 현재 탭에 보관했습니다.</p><button type="button" disabled={busy||denied} onClick={()=>void execute(pending,true)}>원래 가져오기 요청 다시 확인</button></section>}
  {loading?<p role="status">원문 가져오기 연결을 확인하는 중…</p>:!ready?<section className="documents-status"><p>원문 저장소와 읽기 기능을 준비 중입니다. 연결된 것으로 표시하지 않습니다.</p><button type="button" disabled={busy} onClick={()=>void connect()}>가져오기 연결 다시 확인</button></section>:null}
  {denied?<p role="alert">현재 학교의 자료 등록 권한을 다시 확인해 주세요.</p>:folded?<button type="button" onClick={()=>setFolded(false)}>보관한 원문 입력 계속하기</button>:<>
   {!result&&!pending&&<HwpIntake disabled={!ready||locked||loading} onImport={file=>void execute({kind:'file',file,key:`knowledge-${crypto.randomUUID()}`,extractKey:`extract-${crypto.randomUUID()}`})}/>}
   {!result&&<p className="documents-muted">이미 HWPX나 지원되는 Excel 파일이 있으면 아래에서 선택하세요. 선택 즉시 파일을 서버에 올립니다.</p>}
   <ol className="library-import-progress" aria-label="학교 자료 가져오기 순서"><li aria-current={!result?'step':undefined}>{formats.includes('xlsx')?'HWPX·Excel 선택':'HWPX 선택'}</li><li aria-current={result&&!reviewed?'step':undefined}>본문·누락 확인</li><li aria-current={result&&reviewed?'step':undefined}>초안 저장</li></ol>{!result&&<label htmlFor={`${id}-file`}>{formats.includes('xlsx')?'읽어 올 HWPX·Excel 파일':'읽어 올 HWPX 파일'}<input id={`${id}-file`} type="file" accept={formats.map(value=>'.'+value).join(',')} disabled={!ready||locked||loading} onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file){const ext=file.name.split('.').at(-1)?.toLowerCase();if(ext==='hwp'){setError('위의 변환할 HWP 선택에서 먼저 변환해 주세요.');return}if(ext==='xls'){setError('구형 Excel 파일은 Excel에서 .xlsx로 다시 저장한 뒤 올려 주세요.');return}if(!ext||!formats.includes(ext)){setError('현재 가져올 수 있는 파일 형식이 아닙니다.');return}void execute({kind:'file',file,key:`knowledge-${crypto.randomUUID()}`,extractKey:`extract-${crypto.randomUUID()}`})}}}/></label>}
   {result&&input&&<form className="documents-editor" aria-label="가져온 학교자료 확인" onSubmit={event=>{event.preventDefault();save()}}><h4>{result.name} · 원본 v{result.fileVersion}</h4>{result.extraction.profile==='xlsx_text_v1'?<div className="documents-status"><p>시트·셀 위치가 있는 {result.extraction.blocks.length}개 행을 읽었습니다. 수식을 계산하지 않았으며, 저장된 계산값 {result.extraction.cachedFormulas}개를 사용했습니다. 날짜·숫자의 표시 서식은 원본과 함께 확인해 주세요.</p><p>제외한 항목: {Object.entries(result.extraction.omissions??{}).filter(([,n])=>n>0).map(([key,n])=>`${omissionLabels[key]} ${n}개`).join(', ')||'없음'}</p></div>:<p className="documents-muted">실제 문단 {result.extraction.blocks.length}개를 읽었습니다. 그림·수식 등 추출하지 않은 항목 {result.extraction.omittedObjects}개는 원본에서 확인해 주세요. OCR이나 빠진 내용 추정은 하지 않습니다.</p>}<details><summary>추출한 원문과 위치 확인</summary><ol className="documents-source-list">{result.extraction.blocks.map(block=><li key={block.id}><strong>{block.locator}</strong><p className="documents-body">{block.text}</p></li>)}</ol></details><fieldset disabled={locked||!ready}><div className="library-metadata"><label htmlFor={`${id}-title`}>자료 제목<input id={`${id}-title`} required maxLength={200} value={input.title} onChange={e=>{setInput({...input,title:e.target.value});setReviewed(false)}}/></label><label htmlFor={`${id}-kind`}>자료 종류<select aria-label="자료 종류" id={`${id}-kind`} value={input.kind} onChange={e=>{setInput({...input,kind:e.target.value as SourceInput['kind']});setReviewed(false)}}>{SOURCE_KINDS.map(kind=><option key={kind} value={kind}>{sourceLabels[kind]}</option>)}</select></label><label htmlFor={`${id}-locator`}>근거 위치<input id={`${id}-locator`} required maxLength={500} value={input.locator} onChange={e=>{setInput({...input,locator:e.target.value});setReviewed(false)}}/></label><label htmlFor={`${id}-from`}>적용 시작일<input id={`${id}-from`} type="date" required value={input.effectiveFrom} onChange={e=>{setInput({...input,effectiveFrom:e.target.value});setReviewed(false)}}/></label><label htmlFor={`${id}-through`}>적용 마지막 날 · 무기한이면 비움<input id={`${id}-through`} type="date" min={input.effectiveFrom} value={input.effectiveThrough} onChange={e=>{setInput({...input,effectiveThrough:e.target.value});setReviewed(false)}}/></label></div><div><label htmlFor={`${id}-body`}>확인·정리한 본문</label><textarea id={`${id}-body`} required maxLength={100000} value={input.body} onChange={e=>{setInput({...input,body:e.target.value});setReviewed(false)}}/></div><label className="documents-check"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>원문·누락 항목·적용 기간을 확인했습니다</label></fieldset><button type="submit" className="documents-primary" disabled={locked||!ready||!reviewed}>확인한 내용으로 자료 초안 만들기</button><p className="documents-muted">정리한 본문과 원본 파일·추출문·주소·해시를 구분해 보관합니다. 아직 학교 자료로 게시하지 않습니다.</p></form>}
  </>}{dirty&&!folded&&<button type="button" disabled={busy} onClick={()=>setFolded(true)}>원문 입력 보관하고 접기</button>}
 </section>
}
export function KnowledgeSourceFile({connection,member,sourceId,sourceVersion}:{connection:SupabaseConnection;member:Membership;sourceId:string;sourceVersion:number}){
 const service=useMemo(()=>createKnowledgeImportService(connection),[connection]),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),alive=useRef(true),generation=useRef(0)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++}},[service,member.id,sourceId,sourceVersion])
 async function download(){const current=++generation.current;setBusy(true);setMessage('');try{const result=await service.original(member.id,sourceId,sourceVersion);if(!alive.current||current!==generation.current)return;if(!result){setMessage('이 판에 연결된 원본 파일이 없습니다. 직접 입력한 자료의 본문을 확인해 주세요.');return}requestBlobDownload(result.blob,result.name);setMessage(`연결된 원본 파일 v${result.fileVersion} 내려받기를 요청했습니다.`)}catch(error){if(alive.current&&current===generation.current)setMessage(error instanceof ServiceError?error.message:'원본 파일을 내려받지 못했습니다.')}finally{if(alive.current&&current===generation.current)setBusy(false)}}
 return <div><button type="button" disabled={busy} onClick={()=>void download()}>연결된 원본 확인</button>{message&&<p role="status">{message}</p>}</div>
}
