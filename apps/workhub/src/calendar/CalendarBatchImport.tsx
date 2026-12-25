import { useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { useEditDraft } from '../app/edit-drafts'
import { recoveryScope, usePendingRequest } from '../app/pending-requests'
import type { WorkflowResultListener } from '../app/workflow-results'
import { ModuleError, message, uncertain } from '../cooperation/protocol'
import { IMPORT_FIELDS, IMPORT_LIMITS, parseImportTable, suggestImportMapping, unmappedImportColumns, type ImportMapping, type ImportTable } from './import-table'
import { BATCH_LIMIT, batchStateLabels, type CalendarBatchAdapter, type BatchPreview, type BatchReceipt, type BatchCommit } from './batch-contracts'
import { createCalendarBatchAdapter } from './batch-adapter'
import { buildBatchInput, batchCommit, validateBatchCommit, comparisonFields, retainBatchSelection } from './batch-domain'
import type { RelationOptions } from './contracts'
import { batchStyles } from './batch-styles'
import flowStyles from './batch-layout.css?inline'
export interface CalendarBatchImportProps {connection:SupabaseConnection;member:Membership;members:Membership[];date:string;revision?:number;onClose:()=>void;onSaved?:(receipt:BatchReceipt)=>void;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener}
export function CalendarBatchImport({connection,...props}:CalendarBatchImportProps){const adapter=useMemo(()=>createCalendarBatchAdapter(connection),[connection]);return <CalendarBatchImportPanel key={recoveryScope(props.member)} {...props} relationOptions={connection.info().schoolLabels?.[props.member.schoolId]??connection.info().relationLabels} adapter={adapter}/>}
type Draft={denied?:boolean;stale?:boolean;raw:string;sourceKey:string;sourceLabel:string;visibility:'school'|'private';table?:ImportTable;mapping?:ImportMapping;omissionsConfirmed:boolean;preview?:BatchPreview;held:{line:number;sourceId:string;title:string;errors:string[]}[];selected:string[];confirmedConflicts:string[];confirmed:boolean;receipt?:BatchReceipt}
// change는 기존 초안에 병합하므로 완료 뒤 재시작할 때 선택 항목도 명시적으로 비운다.
const emptyDraft=():Draft=>({denied:false,stale:false,raw:'',sourceKey:'',sourceLabel:'',visibility:'private',table:undefined,mapping:undefined,omissionsConfirmed:false,preview:undefined,held:[],selected:[],confirmedConflicts:[],confirmed:false,receipt:undefined})
export function CalendarBatchImportPanel({adapter,member,members,date,relationOptions,onClose,onSaved,onNavigationLockChange,onWorkflowResult}:{relationOptions?:RelationOptions;adapter:CalendarBatchAdapter;member:Membership;members:Membership[];date:string;revision?:number;onClose:()=>void;onSaved?:(receipt:BatchReceipt)=>void;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener}){
 const memory=useEditDraft<Draft>(member,'calendar-batch'),pending=usePendingRequest(member,'calendarBatch'),[draft,setDraft]=useState<Draft>(()=>memory.initial??emptyDraft()),ref=useRef(draft)
 const {stale,denied}=draft
 // 재비교 전에 기존 서버 원문과 교체 동의를 지운다. 재장착 시에도 다시 비교해야 한다.
 function requireComparison(denied=false){change({stale:true,denied,preview:undefined,selected:[],confirmedConflicts:[],confirmed:false})}
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[closing,setClosing]=useState(false)
 const alive=useRef(true),life=useRef(0),generation=useRef(0),sending=useRef(false),heading=useRef<HTMLHeadingElement>(null)
 useEffect(()=>{alive.current=true;sending.current=false;setBusy(false);return()=>{alive.current=false;life.current++;generation.current++}},[adapter,date])
 function change(patch:Partial<Draft>){const value={...ref.current,...patch};ref.current=value;setDraft(value);memory.save(value,!value.receipt&&!!(value.raw||value.sourceKey||value.sourceLabel))}
 function invalidate(patch:Partial<Draft>){change({...patch,stale:false,denied:false,preview:undefined,selected:[],confirmedConflicts:[],held:[],confirmed:false,receipt:undefined});setNotice('');setError('')}
 const locked=busy||!!pending.request,dirty=!draft.receipt&&!!(draft.raw||draft.sourceKey||draft.sourceLabel)
 useEffect(()=>{onNavigationLockChange?.(locked||dirty);return()=>onNavigationLockChange?.(false)},[locked,dirty,onNavigationLockChange])
 const omitted=useMemo(()=>draft.table&&draft.mapping?unmappedImportColumns(draft.table,draft.mapping):[],[draft.table,draft.mapping])
 function columns(){try{const table=parseImportTable(ref.current.raw);invalidate({table,mapping:suggestImportMapping(table.headers),omissionsConfirmed:false});setNotice('열을 연결한 뒤 공개 범위와 원본 묶음 ID를 확인해 주세요.')}catch(e){invalidate({table:undefined,mapping:undefined});setError(e instanceof Error?e.message:'표를 읽지 못했습니다.')}}
 async function file(input?:File){if(!input||locked)return;const attempt=++generation.current;setBusy(true);invalidate({table:undefined,mapping:undefined,omissionsConfirmed:false});try{if(input.size>1000000)throw new Error('UTF-8 CSV·TSV 파일은 1MB 이하로 나누어 주세요.');const raw=new TextDecoder('utf-8',{fatal:true}).decode(await input.arrayBuffer());if(raw.length>IMPORT_LIMITS.text)throw new Error('원본이 너무 큽니다. 일정 범위를 나누어 주세요.');if(alive.current&&attempt===generation.current){invalidate({raw});setNotice('파일을 읽었습니다. 열 연결부터 다시 확인해 주세요.')}}catch(e){if(alive.current&&attempt===generation.current)setError((e instanceof TypeError?'UTF-8로 읽을 수 없습니다.':e instanceof Error?e.message:'파일을 읽지 못했습니다.')+' 이전 원본 텍스트는 유지했으며, 비교 결과와 동의는 해제했습니다.')}finally{if(alive.current&&attempt===generation.current)setBusy(false)}}
 async function prepare(){
  if(locked||!ref.current.mapping)return
  const attempt=++generation.current, previous=ref.current
  setBusy(true);setError('');setNotice('')
  requireComparison(previous.denied)
  try{
   const built=await buildBatchInput({raw:previous.raw,mapping:previous.mapping!,sourceKey:previous.sourceKey,sourceLabel:previous.sourceLabel,visibility:previous.visibility,omissionsConfirmed:previous.omissionsConfirmed,member,members})
   if(!alive.current||attempt!==generation.current)return
   change({held:built.held})
   const preview=await adapter.prepare(member.id,built.input)
   if(!alive.current||attempt!==generation.current)return
   const selected=retainBatchSelection(previous.preview,previous.selected,preview)
   change({preview,selected,confirmedConflicts:[],confirmed:false,stale:false,denied:false})
   setNotice(previous.selected.length?'선택 유지 '+selected.length+'건 · 변경 또는 충돌로 해제 '+(previous.selected.length-selected.length)+'건. 공개 범위와 충돌을 다시 확인하세요.':'서버의 원본 이력과 현재 일정을 비교했습니다. 저장할 행을 직접 선택하세요.')
   heading.current?.focus()
  }catch(e){
   if(alive.current&&attempt===generation.current){
    if(e instanceof ModuleError&&['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP'].includes(e.code))requireComparison(true)
    setError(e instanceof Error?e.message:message(e))
   }
  }finally{if(alive.current&&attempt===generation.current)setBusy(false)}
 }
 async function save(retry=false){if(sending.current||busy)return;let command:BatchCommit,key:string
  try{if(retry){if(!pending.request)return;command=validateBatchCommit(pending.request.command);key=pending.request.key}else{const d=ref.current;if(ref.current.stale||ref.current.denied||pending.request||!d.preview||!d.confirmed||d.receipt)return;if(Date.parse(d.preview.expiresAt)<=Date.now())throw new ModuleError('CONFLICT','비교 유효기간이 지났습니다. 원본을 유지한 채 서버와 다시 비교해 주세요.');command=batchCommit(d.preview,d.selected,d.confirmedConflicts);key=crypto.randomUUID()}}catch(e){setError(message(e));return}
  const epoch=life.current,reportResult=onWorkflowResult,scope=recoveryScope(member),current=()=>alive.current&&epoch===life.current
  sending.current=true;setBusy(true);setError('');pending.put({command,key})
  try{const receipt=await adapter.commit(member.id,command,key);if(!current())return;pending.remove(key);change({receipt,confirmed:false,stale:false,denied:false});setNotice(`${receipt.items.length}개 일정의 저장을 확인했습니다.${receipt.outcome==='replayed'?' 이전 요청 결과이며 중복 등록하지 않았습니다.':''}`)
   try{reportResult?.({kind:'calendar_batch',action:'commit',scope,key:receipt.requestKey,recordedAt:receipt.appliedAt,prepareId:receipt.prepareId,events:receipt.items.map(item=>({eventId:item.eventId,eventVersion:item.version}))})}catch{
    // 결과 목록 오류가 확인한 일괄 저장을 다시 실행하거나 원키 복구를 되돌리지 않는다.
   }
   onSaved?.(receipt)
  }catch(e){if(!current())return;if(e instanceof ModuleError&&e.definitive||!retry&&!uncertain(e))pending.remove(key);if(e instanceof ModuleError&&['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP'].includes(e.code))requireComparison(true);setError(message(e));if(e instanceof ModuleError&&e.definitive&&e.code==='CONFLICT')change({preview:undefined,selected:[],confirmedConflicts:[],confirmed:false})}finally{if(current()){sending.current=false;setBusy(false)}}
 }
 const finish=()=>{memory.remove();onClose()},close=()=>{if(locked)return;if(dirty)setClosing(true);else finish()}
 if(denied)return <section className="calendar-batch"><style>{batchStyles}{flowStyles}</style><h2>일정 연결을 다시 확인해 주세요</h2><p role="alert">{error||'기존 연결을 확인할 수 없습니다.'}</p><p>연결 상태가 확인될 때까지 비교 결과와 보관한 원본을 표시하지 않습니다.</p>{pending.request?<button disabled={busy} onClick={()=>void save(true)}>같은 일괄 요청으로 결과 다시 확인</button>:<><button disabled={busy} onClick={()=>void prepare()}>연결과 원본 다시 확인</button><button disabled={busy} onClick={finish}>저장하지 않은 입력 폐기</button></>}</section>
 return <section className="calendar-batch" aria-labelledby="calendar-batch-title"><style>{batchStyles}{flowStyles}</style><header><div><h2 id="calendar-batch-title" ref={heading} tabIndex={-1}>일정 일괄 가져오기</h2><p>고정된 원본 ID로 신규·중복·변경을 비교합니다.</p></div><button disabled={locked} onClick={close}>검토 마치기</button></header>
 <ol className="batch-progress" aria-label="일정 가져오기 단계">{['원본 입력','열 연결','비교·선택','저장 완료'].map((label,index)=><li key={label} aria-current={index===(draft.receipt?3:draft.preview?2:draft.mapping?1:0)?'step':undefined}><span>{index+1}</span>{label}</li>)}</ol>
 {error&&<div role="alert">{error}</div>}{notice&&<p role="status">{notice}</p>}{busy&&<p role="status">서버와 자료를 확인하고 있습니다.</p>}
 {pending.request&&<aside aria-label="일괄 저장 결과 확인"><p>일부만 저장됐다고 판단해 다시 가져오지 마세요. 기존 요청 번호로 전체 결과를 확인합니다.</p><button disabled={busy} onClick={()=>void save(true)}>같은 일괄 요청으로 결과 다시 확인</button></aside>}
 {closing&&!pending.request&&<aside aria-label="검토 종료 확인"><p>현재 탭에 보관한 원본과 아직 저장하지 않은 선택을 버릴까요?</p><button onClick={finish}>입력 버리고 닫기</button><button onClick={()=>setClosing(false)}>계속 검토</button></aside>}
 {!closing&&<><fieldset className="batch-source" disabled={locked||!!draft.receipt}><legend className="sr-only">가져올 원본과 열 연결</legend><h3>가져올 자료</h3><div className="batch-grid"><label>원본 묶음 ID<input aria-label="원본 묶음 ID" value={draft.sourceKey} maxLength={160} onChange={e=>invalidate({sourceKey:e.target.value})}/></label><label>원본 묶음 이름<input aria-label="원본 묶음 이름" value={draft.sourceLabel} maxLength={160} onChange={e=>invalidate({sourceLabel:e.target.value})}/></label><label>가져올 일정 공개 범위<select aria-label="가져올 일정 공개 범위" value={draft.visibility} onChange={e=>invalidate({visibility:e.target.value as Draft['visibility']})}><option value="private">나만 보기</option><option value="school">학교 공개</option></select></label></div>
 <p>묶음 ID는 예를 들어 annual-events-2026처럼 정하고 같은 자료를 다시 가져올 때 그대로 사용하세요. 행의 원본 ID는 제목이나 날짜가 바뀌어도 유지합니다. 새 묶음 ID를 쓰면 별개의 원본으로 처리합니다.</p>
 <div className="batch-source-inputs"><label>원본 표 붙여넣기<textarea aria-label="원본 표 붙여넣기" rows={7} maxLength={IMPORT_LIMITS.text} spellCheck={false} value={draft.raw} onChange={e=>invalidate({raw:e.target.value,table:undefined,mapping:undefined,omissionsConfirmed:false})}/></label><div className="batch-file-option"><label>일정 CSV·TSV 파일<input aria-label="일정 CSV·TSV 파일" type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" onChange={e=>{const value=e.target.files?.[0];e.target.value='';void file(value)}}/></label><p>열 제목과 일정 행을 함께 넣으세요. 한 번에 최대 {BATCH_LIMIT}개 유효 일정을 비교합니다.</p><button type="button" disabled={!draft.raw.trim()} onClick={columns}>열 연결 확인</button></div></div>
 {draft.table&&draft.mapping&&<><h3>열 연결 확인</h3><div className="batch-grid">{IMPORT_FIELDS.map(field=><label key={field.key}>{field.label}{field.required||field.key==='sourceId'?' · 필수':''}<select aria-label={`일괄 ${field.label} 열`} value={draft.mapping![field.key]} onChange={e=>invalidate({mapping:{...draft.mapping!,[field.key]:Number(e.target.value)},omissionsConfirmed:false})}><option value={-1}>연결하지 않음</option>{draft.table!.headers.map((h,index)=><option key={index} value={index}>{index+1}열 · {h||'열 이름 없음'}</option>)}</select></label>)}</div>{omitted.length>0&&<aside><h3>제외되는 열</h3><ul>{omitted.map(c=><li key={c.index}>{c.label} · {c.count}행 · 예: {c.sample}</li>)}</ul>{omitted.some(c=>c.timeLike)&&<p>시간을 제외하면 종일 일정이 될 수 있습니다. 필요한 시간은 시작·종료 열로 나누어 주세요.</p>}<label className="batch-check"><input type="checkbox" checked={draft.omissionsConfirmed} onChange={e=>invalidate({omissionsConfirmed:e.target.checked})}/>표시된 열을 가져오지 않는 데 동의합니다.</label></aside>}<button type="button" disabled={omitted.length>0&&!draft.omissionsConfirmed} onClick={()=>void prepare()}>서버 원본과 비교</button></>}
 </fieldset>
 {stale&&!busy&&<p role="status">다시 비교가 필요합니다. 입력은 유지하고 이전 선택과 교체 동의는 해제했습니다.</p>}
 {draft.held.length>0&&<aside><h3>입력 보류 {draft.held.length}행</h3><p>아래 행은 서버 비교·저장 대상에 포함하지 않았습니다. 원본을 수정해 다시 가져올 수 있습니다.</p><ul>{draft.held.map(r=><li key={r.line}>원본 {r.line}행 · {r.title||'제목 없음'} · {r.errors.join(' / ')}</li>)}</ul></aside>}
 {draft.preview&&<section aria-label="서버 비교 결과"><h3>저장 전 전체 비교</h3><div className="batch-counts">{Object.entries(batchStateLabels).map(([state,label])=><span key={state}>{label} {draft.preview!.rows.filter(r=>r.state===state).length}행</span>)}</div><p>중복은 유지하고, 충돌·보류는 직접 판단합니다. 이번 파일에 없는 일정은 취소로 보지 않습니다. 현재 CSV에 없는 일정은 삭제하지 않습니다. 변경·충돌을 선택하면 아래 원본의 전체 항목으로 교체합니다. 공개 범위와 대상 조건도 반드시 비교하세요.</p>
 {draft.preview.rows.map(row=><article key={row.key} aria-label={`원본 ${row.line}행 ${row.incoming.title}`}><h4>{row.incoming.title}</h4><p>원본 {row.line}행 · ID {row.sourceId} · {batchStateLabels[row.state]}{row.expectedVersion?' · 현재 버전 '+row.expectedVersion:''}</p>{row.reason&&<p>{row.reason}</p>}
 {row.current&&<p>현재 {row.current.startDate}{row.current.endDate!==row.current.startDate?' ~ '+row.current.endDate:''} → 이번 원본 {row.incoming.startDate}{row.incoming.endDate!==row.incoming.startDate?' ~ '+row.incoming.endDate:''}</p>}
 {row.state==='conflict'&&<p>사이트 직접 수정 · {comparisonFields(row,members,relationOptions).filter(f=>f.current!==f.baseline).map(f=>f.label).join(', ')||'대상 식별 정보 확인 필요'}</p>}<details open={row.state==='conflict'}><summary>전체 항목 비교</summary><div className="batch-comparison">{comparisonFields(row,members,relationOptions).map(f=><div key={f.label}><h5>{f.label}</h5><dl><dt>이전 가져오기</dt><dd>{f.baseline||'비어 있음'}</dd><dt>현재 사이트</dt><dd>{f.current||'비어 있음'}</dd><dt>이번 원본</dt><dd>{f.incoming||'비어 있음'}</dd></dl></div>)}</div></details>{row.state==='conflict'&&<label className="batch-check"><input type="checkbox" disabled={locked||!!draft.receipt} checked={draft.confirmedConflicts.includes(row.key)} onChange={e=>change({confirmedConflicts:e.target.checked?[...draft.confirmedConflicts,row.key]:draft.confirmedConflicts.filter(k=>k!==row.key),selected:draft.selected.filter(k=>k!==row.key),confirmed:false})}/>{row.incoming.title}: 현재 사이트 변경과 공개 범위를 확인했고 이번 원본 전체로 교체합니다.</label>}{!['held','duplicate'].includes(row.state)&&<label className="batch-check"><input type="checkbox" disabled={locked||!!draft.receipt||row.state==='conflict'&&!draft.confirmedConflicts.includes(row.key)} checked={draft.selected.includes(row.key)} onChange={e=>change({selected:e.target.checked?[...draft.selected,row.key]:draft.selected.filter(k=>k!==row.key),confirmed:false})}/>{row.incoming.title} 저장 대상으로 선택</label>}</article>)}
 {!draft.receipt&&<div className="batch-save-footer"><label className="batch-check"><input type="checkbox" disabled={locked||stale||!draft.selected.length} checked={draft.confirmed} onChange={e=>change({confirmed:e.target.checked})}/>선택한 {draft.selected.length}개 일정의 내용·공개 범위와 보류 행을 확인했습니다.</label><div className="batch-actions"><button disabled={locked||stale||!draft.confirmed||!draft.selected.length} onClick={()=>void save()}>선택한 일정 한 번에 저장</button><button disabled={locked} onClick={()=>void prepare()}>서버와 다시 비교</button></div></div>}
 </section>}
 {draft.receipt&&<aside aria-label="일괄 저장 완료"><h3>{draft.receipt.items.length}개 일정 저장 확인</h3><p>서버가 선택한 모든 행의 결과를 반환했습니다. 기존 요청 번호: {draft.receipt.requestKey}</p><button onClick={()=>{change(emptyDraft());setNotice('');setError('')}}>다른 원본 가져오기</button><button onClick={finish}>학교 일정으로 돌아가기</button></aside>}</>}
 </section>
}
