import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {KnowledgeWorkspace} from '../../apps/workhub/src/knowledge/KnowledgeWorkspace'
import {legacyKnowledgeImportPort} from '../../apps/workhub/src/knowledge/import-adapter'
import {knowledgeAssistantContext,knowledgeCitationRequest} from '../../apps/workhub/src/knowledge/assistant-links'
import {AnswerView} from '../../apps/workhub/src/assistant/AssistantPanel'
import {EditDraftsProvider,createEditDrafts} from '../../apps/workhub/src/app/edit-drafts'
import {PendingRequestsProvider,createPendingRequests} from '../../apps/workhub/src/app/pending-requests'

// 학교자료 서비스·해시·파서는 실제 코드다. DB/Storage/AI 응답만 이 페이지의 합성 원장으로 대체한다.
const w=window as any,copy=structuredClone,stamp='2026-12-06T01:00:00Z'
const member:any={id:'member',userId:'user',schoolId:'school',name:'합성 담당자',role:'school_admin',active:true,validFrom:'2026-01-01',validThrough:'2027-12-31',departmentIds:[],gradeIds:[],subjectIds:[]}
const source:any={id:'old-source',schoolId:'school',authorMemberId:'member',title:'이전 공지',kind:'school_guide',body:'이전에 보관한 안내',locator:'공지',effectiveFrom:'2026-01-01',effectiveThrough:'',version:1,status:'published',updatedAt:stamp}
const sources:any[]=[source],receipts=new Map(),reservations=new Map(),extractions=new Map(),originals=new Map(),versions=new Map()
const drafts=createEditDrafts(),pending=createPendingRequests()
const qa=w.qa={calls:[],ports:[],asks:[],contexts:[],results:[],writes:0,uploadCount:0,extractCount:0,queryCount:0,failList:false,extractUnknown:false,writeUnknown:'',badDownload:false,canManage:true,sources}
const envelope=(contract:string,data:any)=>({contract,schoolId:member.schoolId,memberId:member.id,data:copy(data)})
const reject=(contract:string,code:string)=>({contract,schoolId:member.schoolId,memberId:member.id,error:{code}})
const bytes=(seed:any)=>Uint8Array.from(atob(seed.base64),(c:string)=>c.charCodeAt(0))
const connection:any={info:()=>({memberships:[member],schools:[{id:'school'}],basisDate:'2026-12-06'}),getIdentity:async()=>({userId:'user',approved:true}),async rpcVerified(name:string,args:any){
 qa.calls.push(copy({name,args}))
 if(name==='workhub_knowledge_document_readiness')return envelope('knowledge-import.v1',{available:true,extensions:['hwpx','xlsx']})
 if(name==='workhub_knowledge_list'){
  if(qa.failList){qa.failList=false;throw Error('합성 목록 응답 유실')}
  const rows=sources.filter(row=>!args.p_query||row.title.includes(args.p_query)).slice().reverse()
  return envelope('knowledge.v1',{items:rows,nextCursor:null,canManage:qa.canManage})
 }
 if(name==='workhub_knowledge_get'){
  const row=versions.get(args.p_source_id+':'+args.p_source_version)??sources.find(row=>row.id===args.p_source_id&&row.version===args.p_source_version)
  return row?envelope('knowledge.v1',{source:row,isCurrent:sources.some(s=>s.id===row.id&&s.version===row.version),canManage:qa.canManage}):reject('knowledge.v1','NOT_FOUND')
 }
 if(name==='workhub_knowledge_file_prepare'||name==='workhub_knowledge_file_prepare_get'){
  const key=args.p_request_key
  if(!reservations.has(key)){
   if(name.endsWith('_get'))return reject('knowledge-import.v1','NOT_FOUND')
   const extension=args.p_file.name.endsWith('.xlsx')?'xlsx':'hwpx',fileId='file-'+reservations.size
   reservations.set(key,{fileId,fileVersion:1,bucket:'workhub-knowledge-files',path:`school/member/${fileId}/original.${extension}`,name:args.p_file.name,bytes:args.p_file.bytes,sha256:args.p_file.sha256,uploaded:false,extension})
  }
  const {name:_name,extension:_extension,...reservation}=reservations.get(key)
  return envelope('knowledge-import.v1',reservation)
 }
 if(name==='workhub_knowledge_file_extract_get')return envelope('knowledge-import.v1',extractions.get(args.p_request_key))
 if(name==='workhub_knowledge_import_commit'||name==='workhub_knowledge_import_request_get'){
  const key=args.p_request_key
  if(!receipts.has(key)){
   if(name.endsWith('_get'))return reject('knowledge-import.v1','NOT_FOUND')
   const input=args.p_import,row={...source,...copy(input.input),id:'imported-'+(++qa.writes),version:1,status:'draft'}
   sources.push(row);versions.set(row.id+':1',copy(row));originals.set(row.id,[...reservations.values()].find(r=>r.fileId===input.fileId));receipts.set(key,{id:row.id,version:1,requestKey:key,recordedAt:stamp})
   if(qa.failAfterImport){qa.failList=true;qa.failAfterImport=false}
  }
  if(qa.writeUnknown==='import'){qa.writeUnknown='';throw Error('합성 초안 저장 후 응답 유실')}
  return envelope('knowledge-import.v1',receipts.get(key))
 }
 if(name==='workhub_knowledge_mutate'){
  const key=args.p_request_key,command=args.p_command
  if(!receipts.has(key)){
   const row=sources.find(s=>s.id===command.id)
   if(!row||row.version!==command.expectedVersion||command.kind!=='publish'||!qa.canManage)return reject('knowledge.v1','CONFLICT')
   row.status='published';row.version++;qa.writes++;versions.set(row.id+':'+row.version,copy(row));receipts.set(key,{id:row.id,version:row.version,requestKey:key,recordedAt:stamp})
  }
  if(qa.writeUnknown==='publish'){qa.writeUnknown='';throw Error('합성 게시 후 응답 유실')}
  return envelope('knowledge.v1',receipts.get(key))
 }
 if(name==='workhub_knowledge_original_access'){
  const file=originals.get(args.p_source_id)
  if(!file)return envelope('knowledge-import.v1',{available:false})
  return envelope('knowledge-import.v1',{available:true,sourceId:args.p_source_id,sourceVersion:args.p_source_version,fileId:file.fileId,fileVersion:1,ownerMemberId:member.id,bucket:file.bucket,path:file.path,name:file.name,bytes:file.bytes,sha256:file.sha256,extractionSha256:w.seed[file.extension].extraction.extractionSha256})
 }
 throw Error('정의하지 않은 합성 RPC '+name)
}}
Object.assign(legacyKnowledgeImportPort,{
 async upload(path:string,file:File){const reservation=[...reservations.values()].find(r=>r.path===path);if(!reservation||reservation.uploaded)throw Error('원본 중복 업로드');reservation.uploaded=true;qa.uploadCount++;qa.ports.push({kind:'upload',path,size:file.size})},
 async extract(input:any){
  if(!extractions.has(input.requestKey)){
   const file=[...reservations.values()].find(r=>r.fileId===input.fileId),seed=w.seed[file.extension]
   if(!file.uploaded||file.sha256!==seed.extraction.fileSha256)throw Error('합성 원본 불일치')
   extractions.set(input.requestKey,{fileId:file.fileId,fileVersion:1,name:file.name,extraction:copy(seed.extraction)});qa.extractCount++
  }
  if(qa.extractUnknown){qa.extractUnknown=false;throw Error('합성 추출 응답 유실')}
  return envelope('knowledge-import.v1',extractions.get(input.requestKey))
 },
 async download(path:string){qa.ports.push({kind:'download',path});const file=[...reservations.values()].find(r=>r.path===path);return new Blob([qa.badDownload?new Uint8Array([1,2,3]):bytes(w.seed[file.extension])])}
})
function App(){
 const[shown,setShown]=useState(true),[request,setRequest]=useState<any>(),[context,setContext]=useState<any>(),[segments,setSegments]=useState<any>()
 qa.leave=()=>setShown(false);qa.return=()=>setShown(true)
 const ask=(value:any)=>{qa.asks.push(copy(value));const next=knowledgeAssistantContext(value,member);qa.contexts.push(copy(next));setContext(next);setSegments(undefined)}
 return <EditDraftsProvider store={drafts}><PendingRequestsProvider store={pending}>
 {shown&&<KnowledgeWorkspace connection={connection} member={member} date="2026-12-06" onAskAssistant={ask} openRequest={request} onReturnToSource={()=>setRequest(undefined)} onWorkflowResult={value=>qa.results.push(copy(value))}/>}
 {context&&<section aria-label="합성 학교 비서"><textarea aria-label="자료 질문" defaultValue={context.prompt}/><button onClick={()=>{qa.queryCount++;const ref=context.references[0],row=sources.find(s=>s.id===ref.id),file=originals.get(row.id);setSegments([{text:'출장 후 7일 이내에 제출하고 영수증을 첨부합니다.',citations:[{reference:ref,title:row.title,locator:w.seed[file.extension].extraction.blocks[0].locator}]}])}}>합성 답변 확인</button>{segments&&<AnswerView segments={segments} onOpenKnowledgeCitation={citation=>setRequest({key:'citation-'+qa.queryCount,...knowledgeCitationRequest(citation,member)})}/>}</section>}
 </PendingRequestsProvider></EditDraftsProvider>
}
createRoot(document.getElementById('root')!).render(<App/> )
