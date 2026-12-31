// 실제 React 화면의 비동기 수합·파일 복구를 합성 서버로 검증한다. 운영 DB에는 연결하지 않는다.
import assert from 'node:assert/strict'
import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchBrowser } from './launch-browser.mjs'

const bundle = buildSync({ stdin: { contents: `
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{CollectionServerPanel}from'./apps/workhub/src/collections/CollectionServerPanel';
import{CollectionServerError}from'./apps/workhub/src/collections/contracts';
import{createEditDrafts,EditDraftsProvider}from'./apps/workhub/src/app/edit-drafts';
import{createPendingRequests,PendingRequestsProvider,recoveryScope}from'./apps/workhub/src/app/pending-requests';
import {inspectForm} from './apps/workhub/src/collections/form-package';
import {rowMatch} from './apps/workhub/src/collections/quick-form';
window.rowMatch=rowMatch;window.inspectForm=inspectForm;window.prompts=[];window.keys=[];
const ai={async ask(member,input,requestKey){
  window.prompts.push(input);
  const writing=input.prompt.includes('교사 답변');
  window.keys.push(requestKey)
  if(window.failAi){window.failAi=false;throw Error('응답 누락')}
  const text=window.proposal|| (input.prompt.startsWith('수합 한 건')?JSON.stringify({title:'체험학습 조사',instructions:'참가 인원을 적어 주세요.',mode:'form',questions:[{label:'참가 학생 수',kind:'count',required:true}]}):
    input.prompt.startsWith('문서 수합 건수')?'마감 전에 대상과 기한을 확인하세요.':writing?'교내 활동을 진행했습니다.':JSON.stringify({mode:'form',reason:'활동을 작성합니다.',questions:input.prompt.startsWith('파일 없이 화면에서') ? [{id:'B',label:'참가 인원',kind:'count',required:true}]:[{id:'p0_1',label:'활동',kind:'long',required:true}]}) );
  return {state:'completed',thread:{exchanges:[{requestKey,prompt:window.invalidExchange?'다른 요청':input.prompt,intent:input.intent,segments:[{text}]}]}}
}};
const clone=value=>structuredClone(value),memory=createEditDrafts(),pending=createPendingRequests();
const members=['담당교사','검토교사','다른학교 교사','공동교사','관리교사'].map((name,index)=>({id:'member-'+index,userId:'user-'+index,schoolId:index===2?'school-other':'school',name,role:'calendar_manager',active:true,validFrom:'2026-01-01',validThrough:'2026-12-31',departmentIds:[],gradeIds:[],subjectIds:[]}));
const policy={extensions:['xlsx','lifecycle','roster'].includes(window.initial)?['hwpx','xlsx']:['hwpx'],maxFileBytes:1024*1024,maxFiles:3},state={request:null,unit:null,draft:null,submissions:[],reviews:[],supplements:[],withdrawals:[]},receipts=new Map(),uploads=new Map(),gates=[];
if(window.initial==='lifecycle'){members[1].role='teacher';members[1].name='일반교사';}
if(window.initial==='roster'){
  members.splice(1)
  for(let id=1;id<=22;id++) members.push({...members[0],role:'teacher',id:'member-'+id,userId:'user-'+id,name:id>20?'공동교사'+id:id<3?'개인동명':'개인'+String(id).padStart(2,'0')})
  window.seedResults=()=>{
    const request=state.request
    state.units=request.units.map(u=>{
      const n=Number(u.responsibleMemberId.slice(7)),id='unit-'+n
      const unit={...state.unit,id,label:u.label,responsibleMemberId:u.responsibleMemberId,members:members.filter(m=>[u.responsibleMemberId,...u.contributorMemberIds].includes(m.id)).map(({id,userId,name})=>({id,userId,name}))}
      for(let revision=1;revision<=(n===1?2:1);revision++){
        const submissionId=id+'-s'+revision
        state.submissions.push({id:submissionId,unitId:id,revision,submittedBy:u.responsibleMemberId,receiptAt:now,receiptDate:'2026-10-15',dueSnapshot:request.dueDate,initiallyLate:false,correctionReason:revision===1?'':'수정',previousSubmissionId:unit.currentSubmissionId,reviewMode:'required',requestKey:'key-'+submissionId,text:JSON.stringify([String(n),revision===1?'활동'+n:'수정본']),number:null,files:[]})
        unit.currentSubmissionId=submissionId
        if(n!==2&&revision===1){
          unit.effectiveSubmissionId=submissionId
          state.reviews.push({id:'r-'+n,unitId:id,submissionId,reviewerMemberId:'member-0',decision:'accepted',note:'',recordedAt:now})
        }
      }
      return unit
    }).reverse()
  }
}
window.mode='normal';window.fileMode='ready';window.calls=[];window.uploadCalls=[];window.applied=0;window.release=()=>{while(gates.length)gates.shift()()};
const wait=()=>new Promise(resolve=>gates.push(resolve));const now='2026-10-15T08:00:00Z';
function seed(){state.request={id:'request-1',schoolId:'school',managerMemberId:'member-0',status:'published',version:2,publishedAt:now,title:'서버 수합',instructions:'안내',dueDate:'2026-10-31',reviewMode:'required',reviewerMemberId:'member-1',textLabel:'',textRequired:false,numberLabel:'',numberRequired:false,units:[{label:'담당교사',responsibleMemberId:'member-0',contributorMemberIds:[]}],fileCollection:{policy:{...policy,maxFiles:1},required:true,templates:[]}};state.unit={id:'unit-1',requestId:'request-1',schoolId:'school',label:'담당교사',responsibleMemberId:'member-0',members:[{id:'member-0',userId:'user-0',name:'담당교사'}],version:1,currentSubmissionId:null,effectiveSubmissionId:null,withdrawnSubmissionIds:[],correctionUntil:'',correctionReason:''}}
window.seedRequest=seed;
if(window.initial==='published'||window.initial==='review'||window.initial==='duplicate'||window.initial==='closed'||window.initial==='archived')seed();
if(window.initial==='review'){const file={id:'file-seed',name:'제출.pdf',extension:'pdf',bytes:17,sha256:'a'.repeat(64)};uploads.set(file.id,{file,parent:{kind:'draft',requestId:'request-1',unitId:'unit-1',version:0},blob:new Blob(['%PDF-1.7\\nresult']),state:'ready'});state.draft={id:'draft-1',unitId:'unit-1',lastEditorMemberId:'member-0',version:1,text:'',number:null,files:[file]};state.unit.currentSubmissionId='submission-1';state.submissions=[{id:'submission-1',unitId:'unit-1',revision:1,submittedBy:'member-0',receiptAt:now,receiptDate:'2026-10-15',dueSnapshot:'2026-10-31',initiallyLate:false,correctionReason:'',previousSubmissionId:null,reviewMode:'required',requestKey:'seed',text:'',number:null,files:[file]}]}
if(window.initial==='duplicate')members[1].name='담당교사';
window.operationPhase=window.initial==='lifecycle'?'open':window.initial;window.state=state;window.members=members;window.draftCalls=0;window.pendingCount=()=>pending.count();window.operationVersion=1;window.operationCalls=[];
const server={
async readiness(){
 if(window.holdRead==='readiness')await wait()
 if(window.holdRead==='failed')throw new CollectionServerError('QUERY_FAILED','readiness')
 return window.readinessReason?{available:false,reason:window.readinessReason,policy:null}:window.initial==='missing'?{available:false,reason:'database_missing',policy:null}:{available:true,reason:'ready',policy}},
async list(member,cursor){
 if(window.holdRead==='list')await wait()
 if(window.holdRead==='list-failed')throw new CollectionServerError('QUERY_FAILED','list')
 if(member==='member-2')return{items:[],nextCursor:null};return{items:state.request?[clone(state.request)]:[],nextCursor:null}},
async detail(member,id){if(window.failDetail)throw new CollectionServerError('QUERY_FAILED','detail-failure');if(window.mode==='read-denied'||member==='member-2')throw new CollectionServerError('FORBIDDEN','private-secret');if(window.mode==='detail-delay')await wait();if(!state.request)throw new CollectionServerError('NOT_FOUND','missing');return clone({request:state.request,units:state.units??(state.unit?[state.unit]:[]),submissions:state.submissions,reviews:state.reviews,supplements:state.supplements,withdrawals:state.withdrawals})},
async draft(){window.draftCalls++;if(window.mode==='draft-denied')throw new CollectionServerError('FORBIDDEN','private-secret');return clone(state.draft)},
async mutate(member,command,key){window.calls.push(clone({member,command,key}));if(window.mode==='delay')await wait();if(window.mode==='idempotency-conflict')throw new CollectionServerError('IDEMPOTENCY_CONFLICT','private-trace');if(window.mode==='not-ready')throw new CollectionServerError('NOT_READY','private-trace');if(receipts.has(key)){if(window.mode==='unknown-always')throw new CollectionServerError('RESULT_UNKNOWN','secret-trace');return clone(receipts.get(key));}if(window.mode==='conflict'){window.mode='normal';state.request={...state.request,version:state.request.version+1,instructions:'다른 교사의 최신 안내'};throw new CollectionServerError('CONFLICT','version');}let version=1,id='request-1';
if(command.kind==='create'){state.request={...clone(command.input),id,schoolId:'school',managerMemberId:member,status:'draft',version:1,publishedAt:null};}
if(command.kind==='update'){if(command.expectedVersion!==state.request.version)throw new CollectionServerError('CONFLICT','version');state.request={...state.request,...clone(command.input),version:state.request.version+1};version=state.request.version;}
if(command.kind==='publish'){state.request={...state.request,status:'published',publishedAt:now,version:state.request.version+1};const source=state.request.units[0];state.unit={id:'unit-1',requestId:'request-1',schoolId:'school',label:source.label,responsibleMemberId:source.responsibleMemberId,members:members.filter(m=>[source.responsibleMemberId,...source.contributorMemberIds].includes(m.id)).map(({id,userId,name})=>({id,userId,name})),version:1,currentSubmissionId:null,effectiveSubmissionId:null,withdrawnSubmissionIds:[],correctionUntil:'',correctionReason:''};version=state.request.version;}
if(command.kind==='save_draft'){if(command.expectedVersion!==(state.draft?.version??0))throw new CollectionServerError('CONFLICT','version');state.draft={...clone(command.input),id:'draft-1',unitId:command.unitId,lastEditorMemberId:member,version:(state.draft?.version??0)+1};id=state.draft.id;version=state.draft.version;}
if(command.kind==='submit'){if(state.submissions.length&&!command.reason.trim())throw new CollectionServerError('INVALID_INPUT','reason');id='submission-'+(state.submissions.length+1);const submission={text:state.draft.text,number:state.draft.number,files:clone(state.draft.files??[]),id,unitId:command.unitId,revision:state.submissions.length+1,submittedBy:member,receiptAt:now,receiptDate:'2026-10-15',dueSnapshot:state.request.dueDate,initiallyLate:false,correctionReason:command.reason,previousSubmissionId:state.unit.currentSubmissionId,reviewMode:state.request.reviewMode,requestKey:key};state.submissions.push(submission);state.unit={...state.unit,version:state.unit.version+1,currentSubmissionId:id,effectiveSubmissionId:state.request.reviewMode==='none'?id:state.unit.effectiveSubmissionId};if(command.correctionRequestId){const supplement=state.supplements.find(value=>value.id===command.correctionRequestId);if(supplement){supplement.fulfilledSubmissionId=id;supplement.fulfilledAt=now;}}version=submission.revision;}
if(command.kind==='review'){if(command.expectedVersion!==state.unit.version||command.submissionId!==state.unit.currentSubmissionId)throw new CollectionServerError('CONFLICT','version');id='review-'+(state.reviews.length+1);state.reviews.push({id,unitId:command.unitId,submissionId:command.submissionId,reviewerMemberId:member,decision:command.decision,note:command.note,recordedAt:now});state.unit.version++;if(command.decision==='changes_requested')state.supplements.push({id:'supplement-1',unitId:command.unitId,submissionId:command.submissionId,dueDate:command.dueDate,fulfilledSubmissionId:null,fulfilledAt:null});else state.unit.effectiveSubmissionId=command.submissionId;id=state.unit.id;version=state.unit.version;}
if(command.kind==='open_correction'){if(command.expectedVersion!==state.unit.version)throw new CollectionServerError('CONFLICT','version');state.unit.correctionUntil=command.dueDate;state.unit.correctionReason=command.reason;state.unit.version++;id=state.unit.id;version=state.unit.version;}
if(command.kind==='withdraw'){if(command.expectedVersion!==state.unit.version||command.submissionId!==state.unit.currentSubmissionId)throw new CollectionServerError('CONFLICT','version');state.unit.withdrawnSubmissionIds.push(command.submissionId);state.withdrawals.push({id:'withdrawal-'+(state.withdrawals.length+1),unitId:command.unitId,submissionId:command.submissionId,actorMemberId:member,reason:command.reason,recordedAt:now});for(const item of state.supplements)if(item.fulfilledSubmissionId===command.submissionId){item.fulfilledSubmissionId=null;item.fulfilledAt=null;}state.unit.currentSubmissionId=state.request.reviewMode==='required'?state.unit.effectiveSubmissionId:null;if(state.request.reviewMode==='none')state.unit.effectiveSubmissionId=null;state.unit.version++;id=state.unit.id;version=state.unit.version;}
window.applied++;const receipt={requestId:'request-1',resourceId:id,resourceVersion:version,recordedAt:now,requestKey:key};receipts.set(key,receipt);if(window.mode==='draft-after-receipt'&&command.kind==='save_draft'){window.mode='normal';state.draft={...state.draft,version:state.draft.version+1,text:'기존 메모',files:[{id:'receipt-race-file',name:'접수 후 다른 교사의 파일.pdf',extension:'pdf',bytes:23,sha256:'d'.repeat(64)}]};}if(window.mode==='unknown'||window.mode==='unknown-always'){if(window.mode==='unknown')window.mode='normal';throw new CollectionServerError('RESULT_UNKNOWN','secret-trace')}return clone(receipt)},
async prepareUpload(member,parent,file,filePolicy,key){window.uploadCalls.push(clone({kind:'prepare',member,parent,policy:filePolicy,key}));if(window.fileMode==='prepare-delay')await wait();let found=[...uploads.values()].find(value=>value.key===key);if(!found){const id='file-'+(uploads.size+1),digest=await crypto.subtle.digest('SHA-256',await file.arrayBuffer()),sha256=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');found={key,parent,file:{id,name:file.name,extension:file.name.split('.').at(-1).toLowerCase(),bytes:file.size,sha256},blob:file,state:'awaiting_upload'};uploads.set(id,found)}return{fileId:found.file.id,bucket:'private',path:found.file.id,expiresAt:'2099-01-01T00:00:00Z',state:found.state}},
async upload(member,intent,file){window.uploadCalls.push({kind:'upload',id:intent.fileId});if(window.fileMode==='upload-failed')throw new CollectionServerError('FILE_FAILED','private-trace');uploads.get(intent.fileId).blob=file},
async completeUpload(member,id,key,extension){window.uploadCalls.push({kind:'complete',id,key,extension});if(extension!==uploads.get(id).file.extension)throw Error('검사 형식 불일치');if(window.fileMode==='reject')throw new CollectionServerError('FILE_FAILED','private-trace');const entry=uploads.get(id);entry.state=window.fileMode==='pending'?'pending_verification':'ready';if(window.fileMode==='unknown'){window.fileMode='ready';throw new CollectionServerError('RESULT_UNKNOWN','private-trace')}return{fileId:id,state:entry.state,file:entry.state==='ready'?clone(entry.file):null}},
async fileStatus(member,id){const entry=uploads.get(id);if(window.fileMode==='ready')entry.state='ready';return{fileId:id,state:entry.state,file:entry.state==='ready'?clone(entry.file):null}},
async download(member,parent,file){window.downloadParent=clone(parent);if(window.delayDownload)await wait();return uploads.get(file.id).blob}
};
const lifecycleOperations={
 async get(member){const unit=state.unit,current=unit?.currentSubmissionId,review=state.reviews.find(r=>r.submissionId===current),status=!current?'missing':unit.effectiveSubmissionId===current?'accepted':review?.decision==='changes_requested'?'changes_requested':'submitted';return {requestId:'request-1',version:window.operationVersion,phase:window.operationPhase,dueDate:state.request.dueDate,canManage:member===state.request.managerMemberId,totals:{total:1,missing:Number(status==='missing'),submitted:Number(status==='submitted'),accepted:Number(status==='accepted'),changesRequested:Number(status==='changes_requested')},units:member===state.request.managerMemberId?[{id:unit.id,label:unit.label,responsibleMemberId:unit.responsibleMemberId,version:unit.version,state:status}]:[]}},
 async mutate(member,command,key){if(member!==state.request.managerMemberId||command.kind!=='close'||command.expectedVersion!==window.operationVersion)throw Error('예상하지 않은 수합 운영 명령');window.operationCalls.push(clone({member,command,key}));window.operationPhase='closed';window.operationVersion++;return {requestKey:key,requestId:'request-1',version:window.operationVersion,recordedAt:now}}
};
function App(){const[visible,setVisible]=useState(true),[actor,setActor]=useState(0),[locked,setLocked]=useState(false),[revision,setRevision]=useState(0);window.refresh=()=>setRevision(value=>value+1);window.setVisible=setVisible;window.setActor=value=>{memory.clear();memory.activate(recoveryScope(members[value]));pending.clear();setActor(value)};return <><output data-lock>{String(locked)}</output><EditDraftsProvider store={memory}><PendingRequestsProvider store={pending}>{visible&&<CollectionServerPanel ai={window.initial==='lifecycle'?ai:undefined} server={server} operations={window.initial==='lifecycle'?lifecycleOperations:['closed','archived'].includes(window.initial)?{get:async()=>({requestId:'request-1',version:2,phase:window.operationPhase,dueDate:'2026-10-31',canManage:true,totals:{total:1,missing:1,submitted:0,accepted:0,changesRequested:0},units:[]} )}:undefined} member={members[actor]} members={members} date="2026-10-15" revision={revision} onNavigationLockChange={setLocked}/>}</PendingRequestsProvider></EditDraftsProvider></>}
createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);
`, resolveDir: fileURLToPath(new URL('../../', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.css': 'text' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' }, logLevel: 'silent' })
const browser = await launchBrowser(), context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true }), page = await context.newPage()
const results = [], errors = [], external = [], output = process.env.WORKHUB_QA_OUTPUT
if (output) mkdirSync(output, { recursive: true })
page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message))
await context.route('**/*', route => {
  if (!route.request().url().startsWith('http://127.0.0.1:5179/')) { external.push(route.request().url()); return route.abort() }
  return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>' })
})
const file = name => ({ name, mimeType: name.endsWith('.xlsx')?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/hwp+zip', buffer: Buffer.from('PK\x03\x04\n' + name + '\n%%EOF') })
async function settle() { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))) }
async function reset(initial = '') {
  await page.goto('http://127.0.0.1:5179/collections'); await page.evaluate(value => { window.initial = value }, initial)
  await page.addScriptTag({ content: bundle.outputFiles[0].text }); await page.getByRole('heading', { name: '문서 수합', exact: true }).waitFor(); await settle()
}
async function test(name, action, initial = '') { if(process.env.COLLECTION_TEST_FILTER&&!name.includes(process.env.COLLECTION_TEST_FILTER))return;await reset(initial); try { await action() } catch (error) { console.error('실패 화면:', await page.locator('body').innerText()); throw error } results.push(name); console.log('  ✓ ' + name) }
async function createInput() { await page.getByRole('button', { name: '새 수합 만들기' }).click(); await page.getByLabel('수합 제목', { exact: true }).fill('학급 운영계획'); await page.getByLabel('제출 기한', { exact: true }).fill('2026-10-31'); await page.getByRole('checkbox', { name: '담당교사', exact: true }).check() }
async function openRequest() { await page.getByRole('button', { name: /서버 수합/ }).click(); await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor() }
async function remount() { await page.evaluate(() => window.setVisible(false)); await settle(); await page.evaluate(() => window.setVisible(true)); await page.getByRole('heading', { name: '문서 수합', exact: true }).waitFor(); await settle() }
function formFile(format) {
  const bytes=values=>Buffer.from(zipSync(Object.fromEntries(Object.entries(values).map(([k,v])=>[k,strToU8(v)]))))
  if(format==='hwpx')return bytes({mimetype:'application/hwp+zip','Contents/content.hpf':'<manifest/>','META-INF/container.xml':'<container/>',
    'Contents/section0.xml':'<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"><hp:p><hp:run><hp:t>활동</hp:t></hp:run></hp:p><hp:p><hp:run><hp:t/></hp:run></hp:p></hs:sec>'})
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const cell=(r,v)=>'<c r="'+r+'" t="inlineStr"><is><t>'+v+'</t></is></c>'
  return bytes({'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="참가" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+ns+'"><sheetData><row r="1">'+cell('A1','학급')+cell('B1','참가')+cell('C1','활동')+'</row><row r="2">'+cell('A2','1반')+'</row><row r="3">'+cell('A3','2반')+'<c r="B3" s="0"/></row><row r="4">'+cell('A4','합계')+'<c r="B4"><f>SUM(B2:B3)</f><v>999</v></c></row></sheetData></worksheet>',
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'})
}
function unzipStored(bytes) {
  const entries=[];let offset=0
  while(offset+30<=bytes.length&&bytes.readUInt32LE(offset)===0x04034b50){
    assert.equal(bytes.readUInt16LE(offset+8),0)
    const size=bytes.readUInt32LE(offset+18),names=bytes.readUInt16LE(offset+26),extra=bytes.readUInt16LE(offset+28),start=offset+30+names+extra
    entries.push({name:bytes.subarray(offset+30,offset+30+names).toString('utf8'),bytes:bytes.subarray(start,start+size)});offset=start+size
  }
  assert.equal(bytes.readUInt32LE(offset),0x02014b50);assert.equal(bytes.readUInt16LE(bytes.length-12),entries.length)
  return entries
}
try {
  await test('간편 수합 기존 답변과 빈 시트가 있는 엑셀은 항목과 선택지만 가져오고 원본을 전송하지 않는다',async()=>{
    const files=unzipSync(formFile('xlsx'))
    const key='xl/worksheets/sheet1.xml'
    const book='xl/workbook.xml',rels='xl/_rels/workbook.xml.rels'
    const sheet=strFromU8(files[key])
    const parts=sheet.replace('학급','이름').replace('1반','과거담당').replace('활동','참석 여부').replace('</row><row r="3">','<c r="C2" t="inlineStr"><is><t>과거 응답</t></is></c></row><row r="3">')
      .replace('</worksheet>','<dataValidations count="1"><dataValidation sqref="C2:C3" type="list"><formula1>"예,아니오"</formula1></dataValidation></dataValidations></worksheet>')
    files[key]=strToU8(parts)
    files[book]=strToU8(strFromU8(files[book]).replace('</sheets>','<sheet name="빈 종이" sheetId="2" r:id="rId2"/></sheets>'))
    files[rels]=strToU8(strFromU8(files[rels]).replace('</Relationships>','<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'))
    files['xl/worksheets/sheet2.xml']=strToU8(sheet.replace(/<sheetData>.*<\/sheetData>/,'<sheetData/>'))
    const button=name=>page.getByRole('button',{name,exact:true})
    const idle=()=>page.waitForFunction(()=>document.querySelector('[data-lock]')?.textContent==='false')
    const actor=async i=>{await idle();await page.evaluate(i=>window.setActor(i),i);await page.getByRole('button',{name:/항목 복사/}).click();await idle()}
    await button('새 수합 만들기').click()
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('항목 복사.xlsx'),buffer:Buffer.from(zipSync(files))})
    await page.getByLabel('제출 기한',{exact:true}).fill('2026-10-31')
    await page.getByRole('checkbox',{name:'일반교사',exact:true}).check()
    await page.getByLabel('안내 내용',{exact:true}).fill('수합 예시')
    await page.getByRole('checkbox',{name:'이름은 제출 단위 이름으로 자동 입력'}).check()
    assert(await button('수합 초안 저장').isDisabled())
    await button('항목만 가져와 새로 받기').click()
    assert.equal(await page.getByLabel('답변 형식 3').inputValue(),'choice')
    await button('AI로 질문 다듬기').click()
    const initial=await page.evaluate(()=>window.prompts.length)
    await button('내용 확인 후 요청').click()
    await button('제안 반영').click()
    const prompts=await page.evaluate(()=>window.prompts.slice(-1))
    assert.equal(await page.evaluate(()=>window.prompts.length),initial+1)
    assert.match(prompts[0].prompt,/참가/)
    assert.doesNotMatch(prompts[0].prompt,/과거담당|과거 응답|일반교사|이름|참석 여부|아니오/)
    assert.equal(await page.getByLabel('답변 형식 1').inputValue(),'unit')
    assert.equal(await page.getByLabel('답변 형식 3').inputValue(),'choice')
    await button('수합 초안 저장').click()
    await button('대상 교사에게 공개').click()
    await button('대상·양식 확인 후 공개').click()
    await actor(1)
    assert.equal(await page.evaluate(()=>window.uploadCalls.length),0)
    assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(window.state.request)),/과거담당|과거 응답/)
    await button('내 답변 작성').click()
    await page.getByText('필수 0 / 2',{exact:true}).waitFor()
    await page.getByLabel('참가 인원',{exact:true}).fill('0')
    await page.getByLabel('참석 여부',{exact:true}).selectOption('아니오')
    await page.getByText('필수 2 / 2',{exact:true}).waitFor()
    await button('저장하고 제출 내용 확인').click()
    await button('확인한 답변 최종 제출').click()
    await actor(0)
    const download=page.waitForEvent('download')
    await button('응답표 엑셀 받기').click()
    const archive=unzipSync(readFileSync(await(await download).path()))
    assert.doesNotMatch(Object.values(archive).map(entry=>strFromU8(entry)).join(''),/과거담당|과거 응답/)
    assert.match(strFromU8(archive[key]),/<v>0<\/v>.*아니오/)
  },'lifecycle')
  await test('간편 수합 한글 반복 표는 과정명과 행을 고르고 선택하지 않은 칸과 원래 글을 남긴다',async()=>{
    const files=unzipSync(formFile('hwpx')),path='Contents/section0.xml'
    const row=(a,b)=>'<hp:tr>'+[a,b].map(v=>'<hp:tc><hp:p><hp:run><hp:t>'+v+'</hp:t></hp:run></hp:p></hp:tc>').join('')+'</hp:tr>'
    const table=body=>'<hp:p><hp:run><hp:tbl>'+body+'</hp:tbl></hp:run></hp:p>'
    const xml=strFromU8(files[path]).replace(/<hp:p>.*<\/hp:p>/,table(row('과정 명','교내 연수'))+table(row('회차','활동 내용')+row('','')+row('','')))
    files[path]=strToU8(xml)
    const data=Array.from(zipSync(files))
    const result=await page.evaluate(async data=>{
      const doc=await window.inspectForm(new Blob([new Uint8Array(data)]),'hwpx')
      const source=doc.source,lines=source.tableLines
      try{doc.render({...source,fields:[lines[0].fields[0],lines[1].fields[1]]},[{row:0,values:['1','2']}]);return null}catch{}
      const payload=doc.render({...source,fields:lines[1].fields},[{row:0,values:['2회','협력 수업']}])
      return {lines,bytes:Array.from(new Uint8Array(await payload.arrayBuffer()))}
    },data)
    assert.ok(result)
    assert.deepEqual(result.lines.map(v=>[v.table,v.row,v.title]),[[2,2,'교내 연수'],[2,3,'교내 연수']])
    const filled=strFromU8(unzipSync(new Uint8Array(result.bytes))[path])
    const lines=filled.split('<hp:tr>')
    assert.match(lines[1],/교내 연수/)
    assert.doesNotMatch(lines[3],/2회|협력 수업/)
    assert.match(lines[4],/2회.*협력 수업/)
    await page.getByRole('button',{name:'새 수합 만들기',exact:true}).click()
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('과정별 운영.hwpx'),buffer:Buffer.from(data)})
    await page.getByLabel('채울 행',{exact:true}).selectOption({label:'3행'})
    await page.getByRole('button',{name:'이 행만 간편 작성으로 받기'}).click()
    assert.equal(await page.getByLabel('질문 2',{exact:true}).inputValue(),'활동 내용')
    await page.getByText('교내 연수 · 2번째 표 · 3행',{exact:true}).waitFor()
    await page.getByRole('button',{name:'다른 위치 선택'}).click()
    assert.equal(await page.getByLabel('채울 행',{exact:true}).inputValue(),'1')
  },'lifecycle')
  await test('간편 수합 두 학급의 0명과 다른 학급의 응답을 구분하고 복잡한 양식과 잘못된 행은 거절한다',async()=>{
    const bytes=formFile('xlsx')
    const files=unzipSync(bytes),name='xl/worksheets/sheet1.xml'
    files[name]=strToU8(strFromU8(files[name]).replace('<sheetData>','<sheetProtection sheet="1"/><sheetData>'))
    const merged=await page.evaluate(async ([valid,invalid])=>{
      const doc=await window.inspectForm(new Blob([new Uint8Array(valid)]),'xlsx')
      const data=[{row:3,values:['0','확인']},{row:2,values:['12','별도 활동']}]
      for(const row of [3,4,1]){
        try{doc.render(doc.source,[data[0],{...data[1],row}]);return null}catch{}
      }
      try{await window.inspectForm(new Blob([new Uint8Array(invalid)]),'xlsx');return null}catch{}
      return Array.from(new Uint8Array(await doc.render(doc.source,data).arrayBuffer()))
    },[Array.from(bytes),Array.from(zipSync(files))])
    assert.ok(merged)
    const content=strFromU8(unzipSync(new Uint8Array(merged))[name])
    assert.match(content,/r="B2" t="n"><v>12<.*별도 활동.*r="B3" s="0" t="n"><v>0<.*확인/)
  },'lifecycle')
  await test('간편 수합 한글 표의 빈 run은 서식을 보존하며 두 줄로 채우고 서명란은 파일로 받는다',async()=>{
    const files=unzipSync(formFile('hwpx')),path='Contents/section0.xml'
    const xml=strFromU8(files[path]).replace(/<hp:p>.*<\/hp:p>/,
      '<hp:p><hp:run><hp:tbl><hp:tr><hp:tc><hp:p><hp:run><hp:t>부서명</hp:t></hp:run></hp:p></hp:tc><hp:tc><hp:p><hp:run charPrIDRef="7"/></hp:p></hp:tc></hp:tr></hp:tbl></hp:run></hp:p>')
    const bytes=value=>Array.from(zipSync({...files,[path]:strToU8(value)}))
    const result=await page.evaluate(async ([valid,signature])=>{
      const inspect=raw=>window.inspectForm(new Blob([new Uint8Array(raw)]),'hwpx')
      try{await inspect(signature);return null}catch{}
      const doc=await inspect(valid)
      return Array.from(new Uint8Array(await doc.render(doc.source,[{row:0,values:['교무부\n교육부']}]).arrayBuffer()))
    },[bytes(xml),bytes(xml.replace('부서명','본인 서명'))])
    assert.ok(result)
    assert.match(strFromU8(unzipSync(new Uint8Array(result))[path]),/charPrIDRef="7"><hp:t>교무부<hp:lineBreak\/>교육부/)
  },'lifecycle')
  await test('간편 수합 인원과 행이 같아도 순서로 연결하지 않고 수동 지정한 행은 중복을 막는다', async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('새 수합 만들기').click()
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('교내 체험.xlsx'),buffer:formFile('xlsx')})
    await button('간편 작성으로 받기').click()
    for(const name of ['일반교사','공동교사'])await page.getByRole('checkbox',{name,exact:true}).check()
    assert.equal(await page.getByRole('button',{name:/선택 순서로 연결/}).count(),0)
    const first=page.getByLabel('일반교사 엑셀 행'),second=page.getByLabel('공동교사 엑셀 행')
    assert.deepEqual([await first.inputValue(),await second.inputValue()],['0','0'])
    await first.selectOption('3');await second.selectOption('2')
    const row=await first.inputValue()
    assert.deepEqual([row,await second.inputValue()].sort(),['2','3'])
    assert.equal(await second.locator('option[value="'+row+'"]').evaluate(option=>option.disabled&&option.matches(':disabled')),true)
    await page.getByRole('checkbox',{name:'공동교사',exact:true}).uncheck()
    assert.equal(await first.inputValue(),row)
  },'lifecycle')
  await test('성명 열에서 작성이 끝난 행과 후보 한도 밖 행까지 동명이인을 확인한다',async()=>{
    const key='xl/worksheets/sheet1.xml'
    const cases=[]
    for(const beyond of [false,true]){
      const files=unzipSync(formFile('xlsx'))
      const line=(i,name,filled=false)=>'<row r="'+i+'"><c r="A'+i+'" t="inlineStr"><is><t>'+name+'</t></is></c><c r="B'+i+'" s="0">'+(filled?'<v>3</v>':'')+'</c></row>'
      const body=beyond?line(2,'김하늘')+Array.from({length:99},(_,i)=>line(i+3,'교사'+i)).join('')+line(102,'김하늘'):line(2,'김하늘',true)+line(3,'김하늘')
      const header='<row r="1"><c r="A1" t="inlineStr"><is><t>성명</t></is></c><c r="B1" t="inlineStr"><is><t>인원</t></is></c></row>'
      files[key]=strToU8(strFromU8(files[key]).replace(/<sheetData>.*<\/sheetData>/,'<sheetData>'+header+body+'</sheetData>'))
      cases.push(Array.from(zipSync(files)))
    }
    const results=await page.evaluate(async cases=>{
      const unit={label:'김하늘',responsibleMemberId:'one',contributorMemberIds:[]}
      return Promise.all(cases.map(async data=>{
        const {source}=await window.inspectForm(new Blob([new Uint8Array(data)]),'xlsx')
        const match=window.rowMatch(unit,[unit],source,[{id:'one',name:unit.label}])
        return [source.rows.length,source.rows[0].id,match.id??null,match.reason]
      }))
    },cases)
    assert.deepEqual(results,[[1,3,null,'동명이인·중복 이름'],[100,2,null,'동명이인·중복 이름']])
  },'lifecycle')
  await test('기존 공개 엑셀은 가운데 안내 행을 배정하지 않고 원본의 2행과 4행만 채운다',async()=>{
    const key='xl/worksheets/sheet1.xml'
    const files=unzipSync(formFile('xlsx'))
    for(const middle of ['<c r="B3" t="inlineStr"><is><t>안내</t></is></c>','<c r="B3" s="0"/>']){
      const name=(n,t)=>'<c r="A'+n+'" t="inlineStr"><is><t>'+t+'</t></is></c>'
      const body='<row r="1">'+name(1,'성명')+'<c r="B1" t="inlineStr"><is><t>인원</t></is></c></row>'+
        '<row r="2">'+name(2,'가상교사1')+'<c r="B2" s="0"/></row>'+
        '<row r="3"><c r="A3" s="0"/>'+middle+'</row>'+
        '<row r="4">'+name(4,'가상교사2')+'<c r="B4" s="0"/></row>'
      files[key]=strToU8(strFromU8(files[key]).replace(/<sheetData>.*<\/sheetData>/,'<sheetData>'+body+'</sheetData>'))
      const result=await page.evaluate(async data=>{
        const doc=await window.inspectForm(new Blob([new Uint8Array(data)]),'xlsx')
        const old={hash:doc.source.hash,format:'xlsx',rows:[2,4],names:['가상교사1','가상교사2'],fields:[{id:'B',label:'인원',kind:'count',required:true}]}
        const answers=[{row:2,values:['3']},{row:4,values:['6']}]
        const rejects=(plan,items)=>{try{doc.render(plan,items);return false}catch{return true}}
        const wrong=rejects({...old,hash:'0'.repeat(64)},answers)
        const overwritten=rejects({...old,fields:[{...old.fields[0],id:'A'}]},answers)
        const protectedRow=rejects(old,[{row:3,values:['9']}])
        const payload=await doc.render(old,answers).arrayBuffer()
        return {wrong,overwritten,protectedRow,rows:doc.source.rows,output:Array.from(new Uint8Array(payload))}
      },Array.from(zipSync(files)))
      const isBlank=middle.includes('s="0"')
      assert(result.wrong&&result.overwritten)
      assert.equal(result.protectedRow,!isBlank)
      assert.equal(result.rows.some(r=>r.id===3),isBlank)
      const xml=strFromU8(unzipSync(new Uint8Array(result.output))[key])
      assert(xml.includes(middle));assert.match(xml,/r="B2" s="0" t="n"><v>3<.*r="B4" s="0" t="n"><v>6</)
    }
  },'lifecycle')
  await test('합성 22명 공동 제출과 뒤섞인 엑셀 21행을 연결하고 판별 결과 파일과 대조한다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    const label=name=>page.getByLabel(name,{exact:true})
    const idle=()=>page.waitForFunction(()=>document.querySelector('[data-lock]').textContent==='false')
    const names=await page.evaluate(()=>window.members.slice(1).map(m=>m.name))
    const ids=Array.from({length:21},(_,i)=>1+(i*8)%21)
    const rows=ids.map((id,i)=>{
      const name=id===3?'':id===4?'전임교사':id===21?'공동부':names[id-1]
      return '<row r="'+(i+2)+'"><c r="A'+(i+2)+'" t="inlineStr"><is><t>'+name+'</t></is></c><c r="B'+(i+2)+'" s="0"/></row>'
    })
    const files=unzipSync(formFile('xlsx')),key='xl/worksheets/sheet1.xml'
    files[key]=strToU8(strFromU8(files[key]).replace('학급','성명').replace(/<row r="2">.*<\/sheetData>/,rows.join('')+'</sheetData>'))
    await page.setViewportSize({width:1200,height:850})
    await button('새 수합 만들기').click()
    await label('양식 파일 선택').setInputFiles({...file('합성 엑셀.xlsx'),buffer:Buffer.from(zipSync(files))})
    await page.getByText('기존 내용이 있는 원본 사용',{exact:true}).click()
    await button('공유할 내용 확인 후 원본 사용').click()
    await button('간편 작성으로 받기').click()
    await label('제출 기한').fill('2026-10-31')
    await label('안내 내용').fill('가상 교사 검증')
    await label('교사 찾기').fill('개인')
    await button('검색 결과 중 20명 추가').click()
    await button('공동 제출 단위 추가').click()
    await label('제출 단위 21 이름').fill('공동부')
    await label('책임 교사 21').selectOption('member-21')
    await label('공동교사22 · 공동 작성자 21').check()
    const panel=page.getByRole('region',{name:'엑셀 행 연결'})
    assert.match(await panel.innerText(),/22명 \/ 제출 21부/)
    assert(await button('수합 초안 저장').isDisabled())
    for(let id=5;id<=20;id++)assert.equal(await label(names[id-1]+' 엑셀 행').inputValue(),String(ids.indexOf(id)+2))
    await button('미연결만 보기').click()
    assert.equal(await panel.locator('select').count(),5)
    await page.setViewportSize({width:320,height:740})
    await page.evaluate(()=>{document.documentElement.style.fontSize='19px';document.documentElement.style.colorScheme='dark'})
    await panel.scrollIntoViewIfNeeded()
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    if(output)await panel.screenshot({path:join(output,'row-check-mobile.png')})
    for(const id of [2,1,3,4,21]){
      const name=id<=2?'개인동명 · 동명이인 '+id:id===21?'공동부':names[id-1]
      await label(name+' 엑셀 행').selectOption(String(ids.indexOf(id)+2))
    }
    assert.equal(await panel.locator('select').count(),0)
    await button('전체 보기').click()
    await page.evaluate(()=>{document.documentElement.style.fontSize='';document.documentElement.style.colorScheme=''})
    await page.setViewportSize({width:1200,height:900})
    await button('직접 연결 5개 확인').click()
    assert.equal(await panel.locator('select').count(),5)
    if(output)await panel.screenshot({path:join(output,'row-check.png')})
    await button('전체 보기').click()
    await page.getByText('제출 후 검토 · 검토 없이 완료',{exact:true}).click()
    await label('제출 후 검토').selectOption('member-0')
    await button('수합 초안 저장').click()
    await button('대상 교사에게 공개').click()
    await button('예시 파일 확인').waitFor()
    await button('대상·양식 확인 후 공개').click();await idle()
    await page.evaluate(()=>{window.seedResults();window.refresh()})
    const review=page.getByRole('region',{name:'내려받기 전 확인'})
    await review.getByText(/검토 완료본 · 전체 22명/).waitFor()
    assert.match(await review.innerText(),/포함 20부 · 제외 1부/)
    await review.locator('summary').click()
    assert.match(await review.innerText(),/이전 완료본 포함/)
    const download=async name=>{const done=page.waitForEvent('download');await button(name).click();return readFileSync(await(await done).path())}
    for (const mode of ['effective','current']){
      await label('받을 응답 기준').selectOption(mode)
      const csv=(await download('응답표 CSV 받기')).toString()
      assert.match(csv,mode==='current'?/최신 제출본/:/검토 완료본/)
      assert.equal(csv.includes('이전 완료본 포함'),mode==='effective')
      const payload=unzipSync(await download('취합 엑셀 받기'))
      const xml=strFromU8(payload[key])
      const result=await page.evaluate(xml=>{
        const parsed=new DOMParser().parseFromString(xml,'application/xml')
        return Object.fromEntries([...parsed.querySelectorAll('c')].map(c=>[c.getAttribute('r'),c.textContent]))
      },xml)
      for(const [index,id] of ids.entries()){
        const missing=mode==='effective'&&id===2
        const answer=id===1&&mode==='current'?'수정본':'활동'+id
        assert.equal(result['C'+(index+2)],missing?undefined:answer)
        assert.equal(result['B'+(index+2)],missing?'':String(id))
        assert.equal(result['A'+(index+2)],id===3?'':id===4?'전임교사':id===21?'공동부':names[id-1])
        if(!missing)assert(csv.includes('"'+answer+'"'))
      }
    }
    const downloads=[]
    const track=file=>downloads.push(file)
    page.on('download',track)
    await page.evaluate(()=>{window.delayDownload=true;window.downloadParent=null})
    await button('취합 엑셀 받기').click()
    await page.waitForFunction(()=>window.downloadParent)
    await page.evaluate(()=>{window.state.units[0].version++;window.release()})
    await page.getByText(/원본이나 제출 상태가 변경/).waitFor()
    assert.equal(downloads.length,0)
    page.off('download',track)
    await page.setViewportSize({width:390,height:844})
  },'roster')
  await test('수합 도우미는 입력을 방해하지 않고 기한과 대상을 미리 보여 주며 한 번에 미저장 초안을 연다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await page.setViewportSize({width:1280,height:860})
    await button('한 문장으로 시작').click()
    const sentence=page.getByLabel('수합 요청 한 문장')
    const open=button('이 내용으로 초안 열기')
    await sentence.fill('일반교사 선생님께 내일까지 체험학습 참가 인원 수합 초안 만들어줘')
    await page.getByText('2026-10-16까지 · 일반교사',{exact:true}).waitFor()
    assert(await sentence.evaluate(node=>node===document.activeElement))
    assert.equal(await button('초안 미리보기').count(),0)
    if(output)await page.screenshot({path:join(output,'intake-direct.png'),style:'[data-lock]{display:none}'})
    await sentence.fill('내일 또는 금요일까지 연수 희망 조사')
    assert.equal(await open.count(),0)
    assert(await button('초안 미리보기').isEnabled())
    await sentence.fill('미제출 현황 확인해줘')
    assert.equal(await open.count(),0)
    assert(await button('수합 찾기').isEnabled())
    await page.setViewportSize({width:320,height:800})
    await sentence.fill('공동교사 선생님께 모레까지 체험학습 불참 사유 수합 초안 만들어줘')
    await page.getByText('2026-10-17까지 · 공동교사',{exact:true}).waitFor()
    assert(await sentence.evaluate(node=>node===document.activeElement))
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await open.click()
    assert.equal(await page.getByLabel('수합 제목',{exact:true}).inputValue(),'체험학습 불참 사유')
    assert.equal(await page.getByLabel('제출 기한',{exact:true}).inputValue(),'2026-10-17')
    assert.equal(await page.getByLabel('질문 1',{exact:true}).inputValue(),'불참 사유')
    const selected=page.getByRole('list',{name:'선택한 제출 대상'})
    assert.match(await selected.innerText(),/공동교사/)
    assert.doesNotMatch(await selected.innerText(),/일반교사/)
    assert(await button('수합 초안 저장').isEnabled())
    assert.deepEqual(await page.evaluate(()=>[window.prompts,window.calls,window.uploadCalls,window.operationCalls]),[[],[],[],[]])
  },'lifecycle')
  await test('수합 도우미 자동 미리보기에서 직접 요청한 제안을 되돌리면 원문과 초점을 유지한다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('한 문장으로 시작').click()
    const phrase='다음 주 금요일까지 체험학습 참가 인원 받아줘'
    const sentence=page.getByLabel('수합 요청 한 문장')
    await sentence.fill(phrase)
    await button('AI로 초안 다듬기').click()
    assert.deepEqual(await page.evaluate(()=>window.prompts),[])
    await button('내용 확인 후 요청').click()
    await button('처음 제안으로').click()
    const preview=page.locator('.ci-preview:focus')
    await preview.getByText('초안 · 체험학습 참가 인원',{exact:true}).waitFor()
    assert.equal(await sentence.inputValue(),phrase)
    assert.equal(await page.evaluate(()=>window.prompts.length),1)
    assert.deepEqual(await page.evaluate(()=>window.calls),[])
  },'lifecycle')
  await test('수합 도우미 한 문장 초안은 승인한 내용만 보내고 재시도해도 대상·날짜와 원문을 보존한다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await page.setViewportSize({width:320,height:800})
    await button('한 문장으로 시작').click()
    const phrase='2학년 담임들한테 다음 주 금요일까지 체험학습 참가 인원 받아줘'
    await page.getByLabel('수합 요청 한 문장').fill(phrase)
    await button('초안 미리보기').click()
    await page.getByText('2026-10-23까지 · 2학년 담임들 · 대상 직접 선택').waitFor()
    await button('AI로 초안 다듬기').click()
    assert.equal(await page.evaluate(()=>window.prompts.length),0)
    await page.evaluate(()=>window.failAi=true)
    await button('내용 확인 후 요청').click()
    await button('원래 요청 확인').click()
    await page.getByText('AI 제안 · 체험학습 조사').waitFor()
    assert.equal(await page.getByLabel('수합 요청 한 문장').inputValue(),phrase)
    const {keys,prompts}=await page.evaluate(()=>({keys:window.keys,prompts:window.prompts}))
    assert.equal(keys.length,2)
    assert.equal(keys[0],keys[1])
    assert.deepEqual(prompts[0],prompts[1])
    assert.doesNotMatch(prompts[0].prompt,/일반교사|담당교사|member-|다른학교/)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    if(output)await page.screenshot({path:join(output,'intake-ai.png'),fullPage:true,style:'[data-lock]{display:none}'})
    await button('이 내용으로 초안 열기').click()
    assert.equal(await page.getByLabel('수합 제목',{exact:true}).inputValue(),'체험학습 조사')
    assert.equal(await page.getByLabel('제출 기한',{exact:true}).inputValue(),'2026-10-23')
    assert.equal(await page.getByLabel('질문 1',{exact:true}).inputValue(),'참가 학생 수')
    assert.equal(await page.getByLabel('답변 형식 1').inputValue(),'count')
    assert.equal(await page.evaluate(()=>window.state.request),null)
    await button('제출 대상 확인').click()
    assert(await page.evaluate(()=>!!document.activeElement.closest('.cs-target-section')))
    await page.getByRole('checkbox',{name:'일반교사',exact:true}).check()
    assert.equal(await page.getByRole('group',{name:'남은 확인 항목'}).count(),0)
    assert(await button('수합 초안 저장').isEnabled())
  },'lifecycle')
  await test('수합 도우미 학교 질문지에서 새 기한으로 이동하고 공개 전 초안으로 시작한다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('내 양식함').click()
    if(output)await page.screenshot({path:join(output,'intake-library.png'),fullPage:true,style:'[data-lock]{display:none}'})
    await button('교직원 연수 희망 조사').click()
    await button('기한 선택').click()
    assert(await page.getByLabel('제출 기한',{exact:true}).evaluate(n=>n===document.activeElement))
    assert.equal(await page.getByLabel('답변 형식 1').inputValue(),'choice')
    assert.equal(await page.getByLabel('답변 형식 2').inputValue(),'date')
    assert.equal(await page.evaluate(()=>window.state.request),null)
  },'lifecycle')
  await test('수합 도우미 미제출 대상은 담당자만 보고 학교 AI에는 건수 외의 정보를 보내지 않는다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await page.evaluate(()=>{window.seedRequest();window.refresh()})
    await page.getByRole('button',{name:/서버 수합/}).waitFor()
    await button('한 문장으로 시작').click()
    await button('아직 안 낸 선생님 누구야?').click()
    await page.getByRole('button',{name:/서버 수합.*현황 보기/}).click()
    await page.getByText('다음 할 일 · 미제출 1부').click()
    const progress=page.getByRole('progressbar',{name:'현재 제출본이 있는 제출 단위'})
    assert.equal(await progress.getAttribute('aria-valuemax'),'1')
    assert.equal(await progress.getAttribute('aria-valuenow'),'0')
    await button('AI로 다음 할 일 정리').click()
    await button('내용 확인 후 요청').click()
    await page.getByText('마감 전에 대상과 기한을 확인하세요.').waitFor()
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    if(output)await page.screenshot({path:join(output,'intake-next.png'),fullPage:true,style:'[data-lock]{display:none}'})
    const [sent]=await page.evaluate(()=>window.prompts)
    assert.match(sent.prompt,/미제출 1부/)
    assert.doesNotMatch(sent.prompt,/일반교사|담당교사|서버 수합|member-|다른학교/)
    assert.deepEqual(await page.evaluate(()=>window.operationCalls),[])
  },'lifecycle')
  await test('수합 도우미 내 양식함에서 원래 기한과 제출 이력을 가져오지 않는다',async()=>{
    await page.getByRole('button',{name:'내 양식함'}).click()
    await page.getByRole('button',{name:/서버 수합.*다시 쓰기/}).click()
    assert.equal(await page.getByLabel('수합 제목',{exact:true}).inputValue(),'서버 수합')
    assert.equal(await page.getByLabel('제출 기한',{exact:true}).inputValue(),'')
    assert.equal(await page.evaluate(()=>window.state.request.dueDate),'2026-10-31')
    await page.setViewportSize({width:390,height:844})
  },'published')
  await test('수합 도우미는 엑셀의 선택 범위와 한글 빈 문단의 글자 모양을 확인한다',async()=>{
    const variant=(format,path,change)=>{
      const files=unzipSync(formFile(format))
      files[path]=strToU8(change(strFromU8(files[path])))
      return Array.from(zipSync(files))
    }
    const excel=(last,extra='')=>variant('xlsx','xl/worksheets/sheet1.xml',xml=>xml.replace('>활동<','>참석 여부<').replace('</worksheet>',
      '<dataValidations><dataValidation type="list" sqref="C2:C'+last+'"><formula1>"예,아니오"</formula1></dataValidation>'+extra+'</dataValidations></worksheet>'))
    const korean=n=>variant('hwpx','Contents/section0.xml',xml=>xml.replace('활동','계획서명').replace('<hp:run><hp:t/>','<hp:run charPrIDRef="3"/><hp:run charPrIDRef="'+n+'"><hp:t/>'))
    const result=await page.evaluate(async ([full,partial,same,mixed,conflict])=>{
      const inspect=(bytes,format)=>window.inspectForm(new Blob([new Uint8Array(bytes)]),format)
      const fields=async bytes=>(await inspect(bytes,'xlsx')).source.fields.find(f=>f.id==='C')
      const doc=await inspect(same,'hwpx')
      const bytes=await doc.render(doc.source,[{row:0,values:['교내 활동']}]).arrayBuffer()
      let denied=false
      try{await inspect(mixed,'hwpx')}catch{denied=true}
      return [await fields(full),await fields(partial),Array.from(new Uint8Array(bytes)),denied,await fields(conflict)]
    },[excel(3),excel(2),korean(3),korean(4),excel(3,'<dataValidation type="list" sqref="C2"/>')])
    assert.deepEqual(result[0].choices,['예','아니오'])
    assert.equal(result[1].kind,'text')
    assert.match(strFromU8(unzipSync(new Uint8Array(result[2]))['Contents/section0.xml']),/charPrIDRef="3"><hp:t>교내 활동/)
    assert(result[3])
    assert.equal(result[4].kind,'text')
  },'lifecycle')
  await test('원본 간편 수합은 병합 제목 아래의 예시와 학생 전용 칸을 남기고 교사 답변만 쓴다',async()=>{
    const files=unzipSync(formFile('xlsx')), key='xl/worksheets/sheet1.xml'
    const create=(extra='')=>{
      const header=['연번','학교명','구분','학년','학급','번호','이름']
      const row=(n,values)=>'<row r="'+n+'">'+header.map((_,i)=>{
        const ref=String.fromCharCode(i+65)+n
        return '<c r="'+ref+'" s="1"'+(values[i]?' t="inlineStr"><is><t>'+values[i]+'</t></is></c>':
          n===3&&i===3&&extra?'>'+extra+'</c>':'/>')
      }).join('')+'</row>'
      files[key]=strToU8('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+
        row(1,header)+row(2,[])+row(3,['1','예시) 가상고','교사','','','','예시교사'])+
        row(4,['2','예시) 가상고','학생','1','3','17','예시학생'])+row(5,['3'])+row(6,['4'])+
        '</sheetData><mergeCells>'+header.map((_,i)=>String.fromCharCode(65+i)).map(c=>'<mergeCell ref="'+c+'1:'+c+'2"/>').join('')+'</mergeCells></worksheet>')
      return Array.from(zipSync(files))
    }
    const bytes=create()
    const result=await page.evaluate(async ([data,unsafe])=>{
      const blob=new Blob([new Uint8Array(data)])
      const {source:s}=await window.inspectForm(blob,'xlsx')
      const fields=s.fields.filter(f=>!s.studentOnly.includes(f.id))
      const plan={format:s.format,hash:s.hash,fields,rows:[6],names:['']}
      const saved=await window.inspectForm(blob,'xlsx','saved',plan)
      const render=(row,hash=plan.hash)=>saved.render({...plan,hash},[{row,values:['가상중','교사','가상제출']}])
      const denied=[]
      for(const run of [()=>render(3),()=>render(6,'f'.repeat(64)),
        ()=>window.inspectForm(new Blob([new Uint8Array(unsafe)]),'xlsx')]){
        try{await run();denied.push(false)}catch{denied.push(true)}
      }
      return {ids:fields.map(f=>f.id),rows:s.rows.map(r=>r.id),examples:s.exampleRows,
        required:s.fields.map(f=>f.required),denied,zip:Array.from(new Uint8Array(await render(6).arrayBuffer()))}
    },[bytes,create('<f t="array" ref="D3:D6">1</f>')])
    assert.deepEqual(result.ids,['B','C','G'])
    assert.deepEqual(result.examples,[3,4])
    assert.deepEqual(result.rows,[5,6])
    assert.deepEqual(result.required,[true,true,false,false,false,true])
    assert.deepEqual(result.denied,[true,true,true])
    const xml=strFromU8(unzipSync(new Uint8Array(result.zip))[key])
    assert.match(xml,/예시교사.*예시학생.*B6.*가상중.*C6.*교사.*D6" s="1"\/>.*F6" s="1"\/>.*G6.*가상제출/)
    const click=name=>page.getByRole('button',{name,exact:true}).click()
    await page.setViewportSize({width:320,height:780})
    await click('새 수합 만들기')
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('교원 연수.xlsx'),buffer:Buffer.from(bytes)})
    await click('예시 공유 확인 후 계속')
    // 같은 이름의 파일로 교체해도 이전 원본에 대한 공유 확인은 이어지지 않는다.
    await page.getByRole('button',{name:'간편 작성으로 받기',exact:true}).waitFor()
    await page.getByLabel('교원 연수.xlsx 변경',{exact:true}).setInputFiles({...file('교원 연수.xlsx'),buffer:Buffer.from(bytes)})
    await click('예시 공유 확인 후 계속')
    await click('간편 작성으로 받기')
    await click('학생용 항목 빼기 · 3개만 받기')
    assert.equal(await page.getByLabel('선택지 2',{exact:true}).inputValue(),'교사')
    assert.equal(await page.getByLabel('질문 3',{exact:true}).inputValue(),'이름')
    assert.equal(await page.getByLabel('질문 4',{exact:true}).count(),0)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await page.setViewportSize({width:390,height:844})
  },'lifecycle')
  await test('원본 간편 수합 한글은 관계 한 칸만 표시하고 병합 범위와 표 밖 항목을 보존한다',async()=>{
    const key='Contents/section0.xml'
    const p=text=>'<hp:p><hp:run charPrIDRef="5">'+(text?'<hp:t>'+text+'</hp:t>':'')+'</hp:run></hp:p>'
    const build=(intro,rows)=>{
      const files=unzipSync(formFile('hwpx'))
      const table=rows.map((row,y)=>{
        let x=0
        return '<hp:tr>'+row.map(([text,w=1,h=1])=>{
          const left=x;x+=w
          return '<hp:tc><hp:subList>'+p(text)+'</hp:subList><hp:cellAddr colAddr="'+left+'" rowAddr="'+y+
            '"/><hp:cellSpan colSpan="'+w+'" rowSpan="'+h+'"/></hp:tc>'
        }).join('')+'</hp:tr>'
      }).join('')
      files[key]=strToU8('<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">'+
        p('검토 의견서')+p('')+intro.map(p).join('')+'<hp:p><hp:run><hp:tbl>'+table+'</hp:tbl></hp:run></hp:p></hs:sec>')
      return Array.from(zipSync(files))
    }
    const role=[['관계'],['학생'],[''],['학부모'],[''],['교직원'],['']]
    const short=[role,[['성명'],['',6]]]
    const lines=[[['조항(필수아님)'],['의견']],[[''],['']],[[''],['']]]
    const docs=[
      build([],short),
      build(['□ 학교 교육주체: 학생(  ), 학부모(  ), 교사(  ) 중 택 ○'],lines),
      build(['○ 성 명:', '○ 연락처:'],lines),
      build([],[[['참석 여부'],['',2]],[['사유'],['',2]]]),
      build(['연락처: 010-'],short),
      build([],[[...role.slice(0,-1),['이미 표시']],[['성명'],['',6]]]),
      build(['□ 개인정보 수집 동의'],short),
      build(['성명(단체명):','주 소 :','연락처:'],[[['의견구분'],['']],[['제출의견'],['(구체적으로 서술식 작성)']],[['비고'],['']]]),
    ]
    const out=await page.evaluate(async docs=>{
      const items=[]
      for(const [i,bytes] of docs.entries()){
        const blob=new Blob([new Uint8Array(bytes)])
        const {source:s}=await window.inspectForm(blob,'hwpx')
        if(i>=4){items.push(!!s.fileReason);continue}
        const fields=s.tableLines?.at(-1)?.fields??s.fields
        const plan={hash:s.hash,format:'hwpx',fields,rows:[]}
        const saved=await window.inspectForm(blob,'hwpx','saved',plan)
        const values=[['교직원','합성교사'],['교사','','두 줄\n의견'],['가상','010-0000-0000','제2조','의견'],['예','기타']][i]
        if(i===3)fields[0].choices=['예','아니오']
        const render=()=>saved.render(plan,[{row:0,values}])
        const zip=Array.from(new Uint8Array(await render().arrayBuffer()))
        let denied=false
        if(i===0){
          fields[0].choices=['합성']
          try{render()}catch{denied=true}
        }
        items.push({zip,labels:fields.map(f=>f.label),optional:!fields[1].required,denied})
      }
      return items
    },docs)
    const xml=i=>strFromU8(unzipSync(new Uint8Array(out[i].zip))[key])
    assert.deepEqual(out[0].labels,['관계','성명'])
    assert(out[0].denied)
    assert.equal(xml(0).match(/>○</g)?.length,1)
    assert.match(xml(0),/교직원.*charPrIDRef="5"><hp:t>○<.*성명.*합성교사/)
    assert(out[1].optional)
    assert.match(xml(1),/학생\(  \), 학부모\(  \), 교사\(○\).*두 줄<hp:lineBreak\/>의견/)
    assert.match(xml(2),/성 명: 가상.*연락처: 010-0000-0000.*rowAddr="1".*제2조.*의견/)
    assert.match(xml(3),/참석 여부.*>예<.*기타/)
    assert.deepEqual(out.slice(4),[true,true,true,true])
  },'lifecycle')
  await test('복합 원본 한글은 체크 표시와 의견만 쓰고 안내문·기존 안건·날인은 건드리지 않는다',async()=>{
    const key='Contents/section0.xml'
    const p=s=>'<hp:p><hp:run charPrIDRef="5"><hp:t>'+s+'</hp:t></hp:run></hp:p>'
    const build=(intro,rows,tail='')=>{
      const files=unzipSync(formFile('hwpx'))
      const content=rows.map((r,y)=>'<hp:tr>'+r.map((v,x)=>'<hp:tc><hp:subList>'+
        (Array.isArray(v)?v:[v]).map(p).join('')+'</hp:subList><hp:cellAddr colAddr="'+x+'" rowAddr="'+y+
        '"/><hp:cellSpan colSpan="1" rowSpan="1"/></hp:tc>').join('')+'</hp:tr>').join('')
      files[key]=strToU8('<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">'+
        intro.map(p).join('')+'<hp:p><hp:run><hp:tbl>'+content+'</hp:tbl></hp:run></hp:p>'+p(tail)+'</hs:sec>')
      return Array.from(zipSync(files))
    }
    const checklist=[['순','확인 사항','예','아니오'],['1','확인했나요?','☐','☐'],['2','(해당 유치원) 준비했나요?','☐','☐']]
    const opinion=[['안건명','기존 안건'],['의견구분',''],['제출의견',['(구체적으로 서술식 작성)','','']],['비고','']]
    const law=[['규정 명','현행','제·개정(안)','의견'],['','','','']]
    const docs=[build(['자체 점검표'],checklist),build(['사전 의견서'],opinion,'주소 :'),
      build(['학칙 제·개정(안) 의견서','소속 :','성명 :'],law,'위원인 : (인)'),
      build(['자체 점검표'],[checklist[0],['1','확인했나요?','■','☐']]),
      build(['사전 의견서'],opinion,'서명 (인)'),build(['사전 의견서'],opinion,'연락처 : 010-0000-0000'),
      build(['사전 의견서'],opinion,'사진 첨부')]
    const result=await page.evaluate(async docs=>{
      const result=[]
      for(const [i,bytes] of docs.entries()){
        const blob=new Blob([new Uint8Array(bytes)])
        try{
          const {source:s}=await window.inspectForm(blob,'hwpx')
          if(i>=3){result.push(!!s.fileReason);continue}
          const plan={fields:s.fields,hash:s.hash,rows:[],format:'hwpx'}
          const saved=await window.inspectForm(blob,'hwpx','saved',plan)
          const values=[['아니오',''],['수정','첫 줄\n다음 줄',''],['연구부','합성가','학칙','현행','변경','검토']][i]
          const render=p=>saved.render(p,[{row:0,values}])
          let denied=false
          if(!i)try{render({...plan,fields:s.fields.map(f=>({...f,choices:['아니오','예']}))})}catch{denied=true}
          result.push({denied,fields:s.fields,zip:Array.from(new Uint8Array(await render(plan).arrayBuffer()))})
        }catch{result.push(true)}
      }
      return result
    },docs)
    const xml=i=>strFromU8(unzipSync(new Uint8Array(result[i].zip))[key])
    assert(result[0].denied)
    assert.deepEqual(result[0].fields.map(f=>f.required),[true,false])
    assert.deepEqual(xml(0).match(/[■☐]/g),['☐','■','☐','☐'])
    assert.match(xml(1),/기존 안건.*수정.*구체적으로 서술식 작성.*첫 줄<hp:lineBreak\/>다음 줄.*주소 :/)
    assert.match(xml(2),/소속 : 연구부.*성명 : 합성가.*변경.*검토.*위원인 : \(인\)/)
    assert.deepEqual(result.slice(3),[true,true,true,true])
  },'lifecycle')
  await test('복합 원본 도서명·병합 용도와 별표를 구분하고 확인 전에는 빈 행을 배정하지 않는다',async()=>{
    const sheet='xl/worksheets/sheet1.xml'
    const book=(unsafe=false)=>{
      const f=unzipSync(formFile('xlsx'))
      const row=(n,values)=>'<row r="'+n+'">'+values.map((v,i)=>'<c r="'+String.fromCharCode(i+65)+n+'" s="0"'+
        (v?' t="inlineStr"><is><t>'+v+'</t></is></c>':'/>')).join('')+'</row>'
      f[sheet]=strToU8('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+
        row(1,['순번','서 명(*)','저자(*)','출판사(*)','ISBN(*)','용도(*)','','가격'])+
        row(2,['1','','','','','',unsafe===true?'기존 값':'',''])+row(3,['2',unsafe==='later'?'기존 도서':'','','','','','',''])+
        row(4,['신청자','(인)'])+'</sheetData><mergeCells>'+
        [1,2,3].map(n=>'<mergeCell ref="F'+n+':G'+n+'"/>').join('')+'</mergeCells></worksheet>')
      return Buffer.from(zipSync(f))
    }
    const checked=await page.evaluate(async docs=>{
      const blob=new Blob([new Uint8Array(docs[0])])
      const {source:s}=await window.inspectForm(blob,'xlsx')
      const plan={format:'xlsx',hash:s.hash,rows:[3],fields:s.fields}
      const saved=await window.inspectForm(blob,'xlsx','saved',plan)
      const render=(row,fields=plan.fields)=>saved.render({...plan,fields},[{row,values:['새 책','글쓴이','가상출판','00001','수업','5000']}])
      const denied=[]
      for(const run of [()=>render(2),()=>render(4),()=>render(3,plan.fields.map(f=>f.id==='book_F'?{...f,id:'book_G'}:f)),
        async()=>{
          const blocked=await window.inspectForm(new Blob([new Uint8Array(docs[1])]),'xlsx')
          await blocked.render({...plan,hash:blocked.source.hash},[{row:3,values:['새 책','글쓴이','가상출판','00001','수업','5000']}])
        }]){
        try{await run();denied.push(false)}catch{denied.push(true)}
      }
      const protectedRows=[]
      for (const doc of docs.slice(1)){
        const {source}=await window.inspectForm(new Blob([new Uint8Array(doc)]),'xlsx')
        protectedRows.push([source.fileReason,source.rows.length,source.fields.length])
      }
      return {protectedRows,denied,rows:s.rows.map(r=>r.id),zip:Array.from(new Uint8Array(await render(3).arrayBuffer()))}
    },[Array.from(book()),Array.from(book(true)),Array.from(book('later'))])
    for(const [reason,rows,fields] of checked.protectedRows){
      assert.match(reason,/작성된 행/)
      assert.equal(rows+fields,0)
    }
    assert.deepEqual(checked.rows,[2,3])
    assert.deepEqual(checked.denied,[true,true,true,true])
    assert.match(strFromU8(unzipSync(new Uint8Array(checked.zip))[sheet]),/새 책.*00001.*F3.*수업.*G3" s="0"\/>.*5000.*신청자.*\(인\)/)
    const button=name=>page.getByRole('button',{name,exact:true})
    await page.setViewportSize({width:320,height:800})
    await button('새 수합 만들기').click()
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('도서 신청.xlsx'),buffer:book()})
    await button('별표 5개만 받기').click()
    assert.equal(await page.getByLabel('질문 1',{exact:true}).inputValue(),'도서명')
    assert.equal(await page.getByLabel('질문 6',{exact:true}).count(),0)
    for(const name of ['일반교사','공동교사'])await page.getByRole('checkbox',{name,exact:true}).check()
    const row=page.getByLabel('일반교사 엑셀 행',{exact:true})
    await button('빈 행에 순서대로 연결 미리보기').click()
    assert.equal(await row.inputValue(),'0')
    await page.getByRole('region',{name:'빈 행 연결 미리보기'}).getByRole('button',{name:'취소'}).click()
    assert.equal(await row.inputValue(),'0')
    await button('빈 행에 순서대로 연결 미리보기').click()
    await button('확인한 2개 행 연결').click()
    assert.equal(await row.inputValue(),'2')
    assert.equal(await page.getByLabel('공동교사 엑셀 행',{exact:true}).inputValue(),'3')
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  },'lifecycle')
  await test('인쇄 영역 안의 예시 아래만 배정하고 좁은 엑셀 답변은 공유 서식을 바꾸지 않고 인쇄한다',async()=>{
    const sheet='xl/worksheets/sheet1.xml',styles='xl/styles.xml',book='xl/workbook.xml'
    const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    const build=(area,protection='selectLockedCells="1"',consent=false)=>{
      const files=unzipSync(formFile('xlsx'))
      const row=(n,values)=>'<row r="'+n+'">'+values.map((v,i)=>
        '<c r="'+String.fromCharCode(65+i)+n+'" s="0"'+(v?' t="inlineStr"><is><t>'+v+'</t></is></c>':'/>')).join('')+'</row>'
      files[book]=strToU8(strFromU8(files[book]).replace('</workbook>',
        '<definedNames><definedName localSheetId="0" name="_xlnm.Print_Area">참가!$A$1:'+area+'</definedName></definedNames></workbook>'))
      files[styles]=strToU8('<styleSheet xmlns="'+ns+'"><cellXfs count="1"><xf fontId="0" borderId="1"><alignment horizontal="center"/></xf></cellXfs></styleSheet>')
      files[sheet]=strToU8('<worksheet xmlns="'+ns+'"><cols><col min="2" max="2" width="10"/></cols><sheetData>'+
        row(1,['번호','부서',consent?'개인정보 제공동의':'참석 여부'])+row(2,['1','(예시)연구부','O'])+
        row(3,['2','',consent?'여':''])+row(4,['3','',''])+row(5,['4'])+row(6,[''])+'</sheetData><sheetProtection '+protection+'/>'+
        '<dataValidations><dataValidation type="list" sqref="C2:C4"><formula1>"O,X"</formula1></dataValidation></dataValidations></worksheet>')
      return Array.from(zipSync(files))
    }
    const out=await page.evaluate(async docs=>{
      const inspect=i=>window.inspectForm(new Blob([new Uint8Array(docs[i])]),'xlsx')
      const {source:s}=await inspect(0)
      const plan={format:'xlsx',hash:s.hash,fields:s.fields,rows:[4,3],names:['','']}
      const saved=await window.inspectForm(new Blob([new Uint8Array(docs[0])]),'xlsx','saved',plan)
      const rows=[{row:4,values:['교육과정연구기획부','O']},{row:3,values:['과학부','X']}]
      const zip=Array.from(new Uint8Array(await saved.render(plan,rows).arrayBuffer()))
      const oldPlan={...plan,rows:[5],names:['']}
      const old=await window.inspectForm(new Blob([new Uint8Array(docs[0])]),'xlsx','saved',oldPlan)
      const legacy=await old.render(oldPlan,[{...rows[0],row:5}]).arrayBuffer()
      const denied=[]
      for(const run of [()=>inspect(1),()=>saved.render(plan,[{...rows[0],row:5}]),()=>saved.render(plan,[{...rows[0],row:2}])]){
        try{await run();denied.push(false)}catch{denied.push(true)}
      }
      return {zip,legacy:Array.from(new Uint8Array(legacy)),rows:s.rows.map(r=>r.id),examples:s.exampleRows,choices:s.fields[1].choices,denied,
        outside:(await inspect(2)).source.fileReason,consent:(await inspect(3)).source.fileReason}
    },[build('$C$4'),build('$C$4','sheet="1"'),build('$B$4'),build('$C$4',undefined,true)])
    assert.deepEqual(out.rows,[3,4])
    assert.deepEqual(out.examples,[2])
    assert.deepEqual(out.choices,['O','X'])
    assert.deepEqual(out.denied,[true,true,true])
    assert.match(out.outside,/인쇄 범위/)
    assert.match(strFromU8(unzipSync(new Uint8Array(out.legacy))[sheet]),/B5.*교육과정연구기획부/)
    assert.match(out.consent,/동의/)
    const files=unzipSync(new Uint8Array(out.zip)),xml=strFromU8(files[sheet])
    assert.match(xml,/\(예시\)연구부.*B3" s="0".*과학부.*B4" s="1".*교육과정연구기획부.*C4" s="0"/)
    assert.match(strFromU8(files[styles]),/count="2".*horizontal="center"\/>.*borderId="1".*horizontal="center" shrinkToFit="1"/)
  },'lifecycle')
  await test('의견서 본문 세 칸과 제출자를 연결하고 예시·인적 사항·중첩 선택표를 구분한다',async()=>{
    const key='Contents/section0.xml'
    const p=s=>'<hp:p><hp:run charPrIDRef="3"><hp:t>'+s+'</hp:t></hp:run></hp:p>'
    const cell=(x,y,content,w=1,h=1)=>'<hp:tc><hp:subList>'+content+'</hp:subList><hp:cellAddr colAddr="'+x+'" rowAddr="'+y+
      '"/><hp:cellSpan colSpan="'+w+'" rowSpan="'+h+'"/></hp:tc>'
    const table=content=>'<hp:p><hp:run><hp:tbl><hp:tr>'+content+'</hp:tr></hp:tbl></hp:run></hp:p>'
    const build=raw=>{
      const files=unzipSync(formFile('hwpx'))
      files[key]=strToU8('<hp:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">'+raw+'</hp:sec>')
      return Array.from(zipSync(files))
    }
    const opinion=table(cell(0,0,p('개정안')+p('예시) 제 ○ 조'),1,2)+cell(1,0,p('검토의견'),2)+
      '</hp:tr><hp:tr>'+cell(1,1,p('수정안'))+cell(2,1,p('사유'))+'</hp:tr><hp:tr>'+
      cell(0,2,p('')+p(''))+cell(1,2,p(''))+cell(2,2,p('')))
    const intro=table(cell(0,0,p('학칙 검토의견')))+['□ 제출자','◦ 소속 :','◦ 직급 :','◦ 성명 :','□ 검토의견'].map(p).join('')
    const docs=[build(intro+opinion),build(p('학부모명 / 자녀명 / 전화번호')+opinion),
      build(table(cell(0,0,opinion))),build(p('▪ PDF로 변환하여 제출')+p('')),
      build(p('출품번호')+p('')+p('작품 제작 동기')+p('')),build(intro+opinion+p('위원인 : (인)'))]
    const result=await page.evaluate(async data=>{
      const out=[]
      for(const [i,bytes] of data.entries()){
        const blob=new Blob([new Uint8Array(bytes)])
        try{
          const {source:s}=await window.inspectForm(blob,'hwpx')
          const item={names:s.fields.map(f=>f.label),review:!!s.tableLines,reason:s.fileReason}
          if(i<2){
            const plan={format:'hwpx',hash:s.hash,rows:[],fields:s.fields}
            const saved=await window.inspectForm(blob,'hwpx','saved',plan)
            const values=['제2조','기한 변경\n사전 안내','준비 시간 확보']
            if(!i)values.unshift('가상중','교사','합성가')
            item.zip=Array.from(new Uint8Array(await saved.render(plan,[{row:0,values}]).arrayBuffer()))
          }
          out.push(item)
        }catch(e){out.push({reason:e.message})}
      }
      return out
    },docs)
    assert.deepEqual(result[0].names,['소속','직급','성명','개정안','수정안','사유'])
    assert.deepEqual(result[1].names,['개정안','수정안','사유'])
    assert.equal(result[1].review,true)
    const xml=i=>strFromU8(unzipSync(new Uint8Array(result[i].zip))[key])
    assert.match(xml(0),/소속 : 가상중.*직급 : 교사.*성명 : 합성가.*예시\) 제 ○ 조.*제2조.*기한 변경<hp:lineBreak\/>사전 안내.*준비 시간 확보/)
    assert.match(xml(1),/학부모명 \/ 자녀명 \/ 전화번호.*제2조/)
    for(const [i,hint] of [/표 안/,/PDF/,/출품번호/,/서명/].entries())assert.match(result[i+2].reason,hint)
  },'lifecycle')
  await test('공개 학교 양식과 같은 구조에서 순번·수식·두 줄 머리글과 본문을 구분한다',async()=>{
    const sheet = 'xl/worksheets/sheet1.xml'
    const build = (format,xml) => {
      const files=unzipSync(formFile(format))
      files[format==='xlsx'?sheet:'Contents/section0.xml']=strToU8(xml)
      return Array.from(zipSync(files))
    }
    const row=(n,cells)=>'<row r="'+n+'">'+cells.map((v,i)=>{
      const id=String.fromCharCode(65+i)+n
      return '<c r="'+id+'"'+(v===null?'/>':v==='='?'><f>1+2</f></c>':' t="inlineStr"><is><t>'+v+'</t></is></c>')
    }).join('')+'</row>'
    const excel=(rows,merges=[])=>build('xlsx','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+
      rows.map((cells,i)=>row(i+1,cells)).join('')+'</sheetData><mergeCells>'+merges.map(ref=>'<mergeCell ref="'+ref+'"/>').join('')+'</mergeCells></worksheet>')
    const p=v=>'<hp:p><hp:run><hp:t>'+v+'</hp:t></hp:run></hp:p>'
    const table=rows=>'<hp:p><hp:run><hp:tbl>'+rows.map(r=>'<hp:tr>'+r.map(c=>'<hp:tc>'+p(c)+'</hp:tc>').join('')+'</hp:tr>').join('')+'</hp:tbl></hp:run></hp:p>'
    const hangul=raw=>build('hwpx','<hp:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">'+raw+'</hp:sec>')
    const examples=[
      excel([['순번','성명','참가 인원','합산 금액'],['1',null,null,'='],['2',null,null,'='],['합 계',null,'=',null]]),
      excel([['연번','학급','참가 인원','계산'],['1','1반','10','='],['2','2반',null,'=']]),
      excel([['학교명','성명','연락처'],['가상학교','가상학생',null],['학교명','성명','교사명'],[null,null,null]]),
      excel([['순번','담당 교사',null,'참여 학생 수',null],[null,'성함','성별','남학생','여학생'],['예시',null,null,null,null],['1',null,null,null,null]],['A1:A2','B1:C1','D1:E1']),
      excel([['순번','담당 교사',null],[null,'성함',null],['1',null,null]],['A1:A2','B1:C1']),
      excel([['□ 제안자','성명:','연락처:'],['순','사업명','소요 예산(원)','사유'],['1',null,null,null]]),
      hangul(table([['학급','학생 수','비고'],['1반','','']])),
      hangul(p('성명 (印)')+p('활동')+p('')),
      hangul(p('서</hp:t></hp:run><hp:run><hp:t> 명')+p('활동')+p('')),
      hangul(p('부서명')+p('')),
      hangul(p('□학부모 □학생')+table([['사 업 명',''],['소요예산(추정액)',''],['기대효과','']])),
      hangul(p('지도 방안 {{PLAN_1}}')+p('')),
      hangul(p('사업명')+p('')+p('신청인 (인)')+p('')),
      hangul(table([['활동명','']])+p('계획서 예시')+table([['활동명','예제']])),
      hangul(table([['○ 의견구분',''],['○ 제출의견','(구체적으로 서술식 작성)'],['○ 비고','']])+p('성명(단체명) :')+p('연 락 처 :')),
      excel([['순번','담임','참가 인원'],['1','가상교사',null]]),
      excel([['순번','교사','참가 인원'],['1','가상교사',null]]),
      excel([['순번','담임','참가 인원'],['1',null,null]]),
    ]
    const data=await page.evaluate(async docs=>{
      const items=[]
      for(const [n,bytes] of docs.entries()){
        const blob=new Blob([new Uint8Array(bytes)])
        const inspect=purpose=>window.inspectForm(blob,n<6||n>=15?'xlsx':'hwpx',purpose)
        try{
          const {source:s}=await inspect()
          const f=s.headings??s.fields
          const item={labels:f.map(x=>x.label),kinds:f.map(x=>x.kind),file:!!s.fileReason,heads:!!s.headings}
          if(n===0){
            const out=await inspect('saved')
            const plan={...s,fields:s.fields}
            item.zip=Array.from(new Uint8Array(await out.render(plan,[{row:2,values:['가상','24']}]).arrayBuffer()))
            let protectedCell=true
            try{out.render({...plan,fields:[{...s.fields[0],id:'D'}]},[{row:2,values:['3']}]);protectedCell=false}catch{}
            item.protectedCell=protectedCell
          }
          if(n===2){
            const old=await inspect('saved')
            item.old=old.source.hash===s.hash
          }
          items.push(item)
        }catch(error){items.push({error:error.message})}
      }
      return items
    },examples)
    assert.equal(data[0].error,undefined)
    assert.deepEqual(data[0].labels,['성명','참가 인원'])
    assert(data[0].protectedCell)
    assert.match(strFromU8(unzipSync(new Uint8Array(data[0].zip))[sheet]),/A2.*>1<.*B2.*가상.*C2.*>24<.*D2.*<f>1\+2<\/f>/)
    assert.deepEqual(data[1].labels,['학급','참가 인원'])
    assert(data[2].file&&data[2].old)
    assert(data[3].heads&&!data[3].file)
    assert.deepEqual(data[3].labels,['담당 교사 · 성함','담당 교사 · 성별','참여 학생 수 · 남학생','참여 학생 수 · 여학생'])
    assert.deepEqual(data[3].kinds.slice(-2),['count','count'])
    assert(data[4].file)
    assert.deepEqual(data[5].labels,['사업명','소요 예산(원)','사유'])
    assert(data[5].file)
    assert.deepEqual(data[6].labels,['학생 수','비고'])
    assert.match(data[7].error,/서명/)
    assert.match(data[8].error,/서명/)
    assert.deepEqual(data[9].labels,['부서명'])
    assert(data[10].file)
    assert.deepEqual(data[10].labels,['사업명','소요예산(추정액)','기대효과'])
    assert(data[11].file&&!data[11].heads)
    assert.match(data[12].error,/서명/)
    assert(data[13].file&&!data[13].heads)
    assert(data[14].file)
    assert.deepEqual(data[14].labels,['의견구분','제출의견','비고'])
    for (const item of data.slice(15,17)) {
      assert.equal(item.heads,true,'작성된 교사 명단은 원본 공유 전 확인')
      assert(!item.labels.includes('가상교사'))
    }
    assert.equal(data[17].heads,false,'순번만 있는 양식은 기존 명단이 아님')
    const btn=name=>page.getByRole('button',{name,exact:true})
    await btn('새 수합 만들기').click()
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('학급.hwpx'),buffer:Buffer.from(examples[10])})
    await page.getByText('작성한 파일로 받기 권장',{exact:true}).waitFor()
    assert.equal(await btn('간편 작성으로 받기').count(),0)
    await btn('본문 질문만 가져오기').click()
    assert.equal(await page.getByLabel('질문 3',{exact:true}).inputValue(),'기대효과')
    assert.equal(await page.getByLabel('답변 형식 2',{exact:true}).inputValue(),'number')
    assert.deepEqual(await page.evaluate(()=>window.prompts),[])
  },'lifecycle')
  await test('첫 사용 담당자는 기한과 대상을 유지하며 제목으로 질문을 제안받고 직접 반영한다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await page.setViewportSize({width:320,height:800})
    await button('한 문장으로 시작').click()
    const sentence=page.getByLabel('수합 요청 한 문장')
    await sentence.fill('연수 희망 여부')
    await sentence.press('Enter')
    assert.equal(await button('이 내용으로 초안 열기').count(),0)
    await sentence.press('Control+Enter')
    await button('이 내용으로 초안 열기').waitFor()
    await button('새 수합 만들기').click()
    await page.getByLabel('수합 제목',{exact:true}).fill('일반교사 체험학습 조사')
    await page.getByLabel('제출 기한',{exact:true}).fill('2026-11-11')
    const selected=page.getByRole('checkbox',{name:'일반교사',exact:true})
    await selected.check()
    await button('AI로 제목에서 질문과 안내 만들기').click()
    assert.equal(await page.evaluate(()=>window.prompts.length),0)
    await button('내용 확인 후 요청').click()
    await button('질문과 안내 반영').waitFor()
    assert.equal(await page.getByLabel('안내 내용',{exact:true}).inputValue(),'')
    assert.doesNotMatch(await page.evaluate(()=>window.prompts[0].prompt),/일반교사|담당교사|member-|2026-11-11/)
    await button('질문과 안내 반영').click()
    assert.equal(await page.getByLabel('수합 제목',{exact:true}).inputValue(),'일반교사 체험학습 조사')
    assert.equal(await page.getByLabel('제출 기한',{exact:true}).inputValue(),'2026-11-11')
    assert(await selected.isChecked())
    assert.equal(await page.getByLabel('질문 1',{exact:true}).inputValue(),'참가 학생 수')
    assert.equal(await page.evaluate(()=>window.state.request),null)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await page.setViewportSize({width:390,height:844})
  },'lifecycle')
  await test('첫 사용 엑셀에서 AI가 빠뜨린 문항을 보존하고 확인하지 못한 응답을 원래 번호로 재확인한다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    await button('새 수합 만들기').click()
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('교육.xlsx'),buffer:formFile('xlsx')})
    await button('AI로 방식과 질문 추천받기').click()
    await page.evaluate(()=>{window.invalidExchange=true;window.proposal=JSON.stringify({mode:'form',reason:'추천',questions:[{id:'B',label:'참가 인원',kind:'count',required:true}]})})
    await button('내용 확인 후 요청').click()
    await button('원래 요청 확인').waitFor()
    await page.evaluate(()=>window.invalidExchange=false)
    await button('원래 요청 확인').click()
    await page.getByText(/그대로 유지 · 활동/).waitFor()
    const keys=await page.evaluate(()=>window.keys)
    assert.equal(keys.length,2)
    assert.equal(keys[0],keys[1])
    await button('제안 반영').click()
    assert.equal(await page.getByLabel('질문 2',{exact:true}).inputValue(),'활동')
    assert.equal(await page.getByLabel('질문 1',{exact:true}).inputValue(),'참가 인원')
  },'lifecycle')
  for(const format of ['xlsx','hwpx','form'])await test('간편 수합 '+format+' 양식에서 교사 답변과 담당자 완성본까지',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    const idle=()=>page.waitForFunction(()=>document.querySelector('[data-lock]')?.textContent==='false')
    const actor=async i=>{await idle();await page.evaluate(i=>window.setActor(i),i);await page.getByRole('button',{name:/교내 체험/}).click();await idle()}
    const capture=async name=>{if(output)await page.screenshot({path:join(output,'quick-'+format+'-'+name+'.png'),fullPage:true,style:'[data-lock]{display:none}'})}
    const answer='=활동 & <확인>'
    await page.setViewportSize({width:1280,height:940})
    await button('새 수합 만들기').click()
    if(format!=='form'){
      await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({...file('교내 체험.'+format),buffer:formFile(format)})
      if(format==='hwpx'){
        await button('AI로 방식과 질문 추천받기').click()
        assert.equal(await page.evaluate(()=>window.prompts.length),0)
        await button('내용 확인 후 요청').click()
        await button('제안 반영').click()
        const prompts=await page.evaluate(()=>window.prompts)
        assert.equal(prompts[0].intent,'guided_collection')
        assert.doesNotMatch(prompts[0].prompt,/일반교사|담당교사|교내 체험/)
      }else{
        await button('작성한 파일로 받기').click()
        await button('받는 방식 다시 선택').click()
        await button('간편 작성으로 받기').click()
      }
    }else{
      await page.getByLabel('수합 제목',{exact:true}).fill('교내 체험')
      await button('파일 없이 질문 만들기').click()
      await page.getByLabel('질문 1',{exact:true}).fill('활동')
      await page.getByLabel('답변 형식 1').selectOption('long')
    }
    await page.getByLabel('제출 기한',{exact:true}).fill('2026-10-31')
    await page.getByLabel('안내 내용',{exact:true}).fill('우리 반만 입력')
    await page.getByRole('checkbox',{name:'일반교사',exact:true}).check()
    if(format==='xlsx'){
      assert(await button('수합 초안 저장').isDisabled())
      await page.getByLabel('일반교사 엑셀 행').selectOption('3')
    }
    await capture('setup')
    await page.setViewportSize({width:320,height:800})
    await capture('mobile-setup')
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await page.setViewportSize({width:1280,height:940})
    await button('수합 초안 저장').click()
    await button('대상 교사에게 공개').click()
    if(format!=='form')await button('예시 파일 확인').waitFor()
    assert.equal(await page.evaluate(()=>window.state.request.status),'draft')
    await capture('publish')
    await button('대상·양식 확인 후 공개').click()
    await actor(1)
    await page.setViewportSize({width:320,height:800})
    assert.equal(await button('같은 양식으로 새 수합').count(),0)
    assert.equal(await button('새 수합 만들기').count(),0)
    await capture('start')
    assert((await button('내 답변 작성').boundingBox()).y < 540)
    await button('내 답변 작성').click()
    assert.equal(await page.getByLabel('제출 파일 선택').count(),0)
    assert.doesNotMatch(await page.locator('body').innerText(),/quick-form|간편 작성 답변/)
    if(format==='xlsx'){
      assert.equal(await page.getByText(/0 이상의 정수|항목을 입력해 주세요/).count(),0)
      await page.getByLabel('참가',{exact:true}).fill('24명')
      await page.getByText('필수 0 / 2').waitFor()
      await button('숫자 24 적용').click()
      await page.getByText('필수 1 / 2').waitFor()
      await page.getByText('참가 · 반영 완료',{exact:true}).waitFor()
      await button('반영 취소').click()
      assert.equal(await page.getByLabel('참가',{exact:true}).inputValue(),'24명')
      await page.getByLabel('참가',{exact:true}).fill('')
      await page.getByLabel('활동',{exact:true}).fill('다른 답변 비공개')
      await page.getByText('메모로 여러 칸 채우기 · AI 도움').click()
      await page.getByLabel('답변 메모',{exact:true}).fill('우리 반은 24명 참가합니다.')
      await button('AI로 문장에서 찾기').click()
      const count=await page.evaluate(()=>window.prompts.length)
      assert.equal(count,0)
      await page.evaluate(()=>window.proposal=JSON.stringify([{id:'B',value:'25'}]))
      await button('내용 확인 후 요청').click()
      await page.getByText(/제안을 읽지 못해/).waitFor()
      assert.equal(await page.getByLabel('참가',{exact:true}).inputValue(),'')
      await page.evaluate(()=>window.proposal=JSON.stringify([{id:'B',value:'24'}]))
      await button('내용 확인 후 요청').click()
      await button('선택한 1개 반영').waitFor()
      assert.equal(await page.getByLabel('참가',{exact:true}).inputValue(),'')
      assert.doesNotMatch(await page.evaluate(()=>window.prompts.at(-1).prompt),/다른 답변 비공개|일반교사|담당교사|교내 체험/)
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
      await button('선택한 1개 반영').click()
      assert.equal(await page.getByLabel('참가',{exact:true}).inputValue(),'24')
      assert.equal(await page.getByLabel('활동',{exact:true}).inputValue(),'다른 답변 비공개')
      assert.equal(await page.evaluate(()=>window.state.submissions.length),0)
      await button('반영 취소').click()
      assert.equal(await page.getByLabel('참가',{exact:true}).inputValue(),'')
      await page.getByLabel('참가',{exact:true}).fill('-5')
      await page.getByText(/0 이상의 정수/).waitFor()
      await page.getByLabel('참가',{exact:true}).fill('0')
    }
    await page.getByLabel('활동',{exact:true}).fill(answer)
    if(format==='hwpx'){
      await button('AI로 문장 다듬기').click()
      await button('내용 확인 후 요청').click()
      await page.getByText('교내 활동을 진행했습니다.',{exact:true}).waitFor()
      assert.equal(await page.getByLabel('활동',{exact:true}).inputValue(),answer)
      await button('제안 반영').click()
      assert.equal(await page.getByLabel('활동',{exact:true}).inputValue(),'교내 활동을 진행했습니다.')
      await button('반영 취소').click()
      assert.equal(await page.getByLabel('활동',{exact:true}).inputValue(),answer)
      await page.getByLabel('활동',{exact:true}).fill(answer)
    }
    await page.getByLabel('활동',{exact:true}).fill('학교 정원에서 봄꽃을 관찰했습니다.')
    await page.getByText('작성 중 · 아직 최종 제출 전입니다').waitFor()
    await capture('answer')
    await page.getByLabel('활동',{exact:true}).fill(answer)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await button('저장하고 제출 내용 확인').click()
    await button('확인한 답변 최종 제출').waitFor()
    await page.getByText('초안 저장됨 · 아래에서 최종 제출하면 접수됩니다.').waitFor()
    await page.getByText(/최종 제출은 아직 하지 않았습니다\. 저장 시각/).waitFor()
    await capture('confirm')
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    await button('답변 수정').click()
    assert.equal(await page.getByLabel('활동',{exact:true}).inputValue(),answer)
    await button('최종 제출 내용 확인').click()
    assert.equal(await page.evaluate(()=>window.state.submissions.length),0)
    await button('확인한 답변 최종 제출').click()
    await idle()
    assert.deepEqual(await page.evaluate(()=>window.state.submissions[0].files),[])
    await page.getByRole('region',{name:'내 답변',exact:true}).getByText(/제출 완료/).waitFor()
    await page.getByRole('region',{name:'내 답변',exact:true}).getByText(/1차 제출 접수/).waitFor()
    await capture('done')
    await actor(0)
    await page.setViewportSize({width:1100,height:900})
    await page.getByText('항목별 답변 보기').click()
    await capture('results')
    const download=page.waitForEvent('download')
    await button(format==='xlsx'?'취합 엑셀 받기':format==='hwpx'?'완성 HWPX 모아 받기':'응답표 CSV 받기').click()
    const result=readFileSync(await(await download).path())
    if(output&&format==='xlsx')writeFileSync(join(output,'quick-result.xlsx'),result)
    if(format==='xlsx'){
      const entries=unzipSync(result)
      const body=strFromU8(entries['xl/worksheets/sheet1.xml'])
      assert.match(body,/r="B3" s="0" t="n"><v>0<\/v>/)
      assert.match(body,/SUM\(B2:B3\)/);assert.doesNotMatch(body,/<v>999<\/v>/)
      assert.match(body,/=활동 &amp; &lt;확인&gt;/)
      assert.equal((body.match(/<f>/g)??[]).length,1)
      assert.equal((body.match(/r="C2"/g)??[]).length,0)
    }else if(format==='hwpx'){
      const item=unzipStored(result).find(v=>v.name.endsWith('.hwpx'))
      if(output)writeFileSync(join(output,'quick-result.hwpx'),item.bytes)
      const files=unzipSync(item.bytes)
      assert.match(strFromU8(files['Contents/section0.xml']),/=활동 &amp; &lt;확인&gt;/)
      assert.equal(strFromU8(files.mimetype),'application/hwp+zip')
    }else assert.match(result.toString(),/'=활동 & <확인>/)
    await button('같은 양식으로 새 수합').click()
    await page.getByLabel('수합 제목',{exact:true}).waitFor()
    assert.equal(await page.getByLabel('제출 기한',{exact:true}).inputValue(),'')
    if(format==='xlsx')assert.equal(await page.getByLabel('일반교사 엑셀 행').inputValue(),'0')
    assert.equal(await page.getByLabel('안내 내용',{exact:true}).inputValue(),'우리 반만 입력')
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command.kind==='create').length),1)
    await page.setViewportSize({width:390,height:844})
  },'lifecycle')

  await test('담당자와 일반 교사가 HWPX·XLSX 양식부터 마감 후 보완·재제출·완료본 ZIP까지 같은 수합을 끝낸다',async()=>{
    const button=name=>page.getByRole('button',{name,exact:true})
    const waitIdle=()=>page.waitForFunction(()=>document.querySelector('[data-lock]')?.textContent==='false')
    const targetTitle='학급 운영 자료 연속 수합'
    const templates=[file('학급 운영계획 양식.hwpx'),file('학급 예산 양식.xlsx')]
    const firstFiles=[file('일반교사 운영계획.hwpx'),file('일반교사 예산 초안.xlsx')]
    const corrected={...firstFiles[1],buffer:Buffer.concat([firstFiles[1].buffer,Buffer.from('합성 보완 내용')])}
    const actor=async value=>{await waitIdle();await page.evaluate(value=>window.setActor(value),value);await page.getByRole('button',{name:new RegExp(targetTitle)}).click();await page.getByRole('region',{name:'수합 상세',exact:true}).waitFor();await waitIdle()}
    await button('새 수합 만들기').click()
    await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles(templates)
    await page.getByLabel('수합 제목',{exact:true}).fill(targetTitle)
    await page.getByLabel('제출 기한',{exact:true}).fill('2026-10-31')
    await page.getByLabel('안내 내용',{exact:true}).fill('운영계획과 예산을 양식에 맞춰 작성해 주세요.')
    await page.getByRole('checkbox',{name:'일반교사',exact:true}).check()
    await page.getByText('제출 후 검토 · 검토 없이 완료',{exact:true}).click()
    await page.getByLabel('제출 후 검토',{exact:true}).selectOption('member-0')
    assert.equal(await page.evaluate(()=>window.calls.length+window.uploadCalls.length),0)
    await button('수합 초안 저장').click();await button('대상 교사에게 공개').waitFor();await waitIdle()
    assert.deepEqual(await page.evaluate(()=>window.state.request.fileCollection.templates.map(f=>f.extension)),['hwpx','xlsx'])
    assert.equal(await page.evaluate(()=>window.state.request.status),'draft')
    assert.equal(await page.evaluate(()=>window.state.request.managerMemberId),'member-0')
    await button('대상 교사에게 공개').click()
    assert.equal(await page.evaluate(()=>window.calls.some(c=>c.command.kind==='publish')),false)
    await button('대상·양식 확인 후 공개').click();await waitIdle()
    await actor(1)
    assert.equal(await page.evaluate(()=>window.members[1].role),'teacher')
    assert.equal(await page.getByText('제출 파일 모아 받기',{exact:true}).count(),0)
    for(const template of templates){const downloading=page.waitForEvent('download');await button(template.name+' 다운로드').click();assert.deepEqual(readFileSync(await(await downloading).path()),template.buffer)}
    await button('내 제출 파일 작성').click()
    for(const incoming of firstFiles){await page.getByLabel('제출 파일 선택',{exact:true}).setInputFiles(incoming);await button(incoming.name+' 제거').waitFor()}
    await button('제출 초안 저장').click();await button('저장한 파일 최종 제출').waitFor()
    assert.equal(await page.evaluate(()=>window.state.submissions.length),0)
    await button('저장한 파일 최종 제출').click();await waitIdle()
    const first=await page.evaluate(()=>structuredClone(window.state.submissions[0]))
    assert.equal(first.submittedBy,'member-1');assert.equal(first.revision,1)
    await actor(0)
    await page.getByText('수합 운영 · 마감과 대상 알림',{exact:true}).click()
    await button('접수 마감').click();await page.getByLabel('변경 사유 또는 알림 내용',{exact:true}).fill('최초 제출 접수 후 보완만 진행합니다.')
    await page.getByLabel('변경 내용과 대상을 확인했습니다',{exact:true}).check();await button('확인한 운영 변경 적용').click();await waitIdle()
    assert.equal(await page.evaluate(()=>window.operationPhase),'closed')
    await button('제출물 검토').click();await page.getByLabel('검토 의견',{exact:true}).fill('예산 산출 근거만 보완해 주세요.')
    await page.getByLabel('보완 기한',{exact:true}).fill('2026-10-20');await button('보완 요청').click();await waitIdle()
    assert.equal(await page.evaluate(()=>window.state.supplements[0].submissionId),first.id)
    await actor(1);await button('내 제출 파일 작성').click()
    assert.equal(await button(firstFiles[0].name+' 제거').count(),1)
    const picker=page.getByLabel('제출 파일 선택',{exact:true})
    const before=await page.evaluate(()=>structuredClone(window.state.draft))
    for(const mode of ['cancel','upload-failed','reject','pending','ready']){
      await page.evaluate(mode=>window.fileMode=mode,mode)
      await picker.setInputFiles(corrected)
      await button('새 파일로 교체').waitFor()
      assert(await button('제출 초안 저장').isDisabled())
      if(mode==='cancel')await button('첨부 선택 취소').click()
      else{
        await button('새 파일로 교체').click()
        if(mode==='pending')await button('첨부 선택 취소').click()
        else if(mode!=='ready')await button('거부된 파일 선택 해제').click()
        else await page.getByText(/새 파일로 바꿨습니다/).waitFor()
      }
      assert.deepEqual(await page.evaluate(()=>window.state.draft),before)
      assert.deepEqual(await page.evaluate(()=>window.state.submissions[0]),first)
      assert.equal(await button(corrected.name+' 제거').count(),1)
      assert.equal(await button(firstFiles[0].name+' 제거').count(),1)
    }
    await page.getByLabel('재제출 사유',{exact:true}).fill('예산 산출 근거를 보완했습니다.')
    await page.getByLabel('응답할 보완 요청',{exact:true}).selectOption('supplement-1')
    await button('제출 초안 저장').click();await button('저장한 파일 다시 제출').waitFor()
    assert.equal(await page.evaluate(()=>window.state.submissions.length),1)
    await page.evaluate(()=>{window.mode='unknown'})
    await button('저장한 파일 다시 제출').click();await button('이전 요청 그대로 다시 확인').waitFor()
    assert.equal(await page.evaluate(()=>window.state.submissions.length),2)
    await button('이전 요청 그대로 다시 확인').click();await waitIdle()
    const recovered=await page.evaluate(()=>({calls:window.calls.filter(c=>c.command.kind==='submit'),state:structuredClone(window.state)}))
    assert.equal(recovered.calls.length,3);assert.deepEqual(recovered.calls[1],recovered.calls[2])
    assert.deepEqual(recovered.state.submissions[0],first)
    assert.equal(recovered.state.supplements[0].fulfilledSubmissionId,recovered.state.submissions[1].id)
    assert.equal(recovered.state.unit.effectiveSubmissionId,null)
    await actor(0);await button('제출물 검토').click();await page.getByLabel('검토 의견',{exact:true}).fill('보완된 예산 근거를 확인했습니다.')
    await button('검토 완료').click();await waitIdle()
    assert.equal(await page.evaluate(()=>window.state.unit.effectiveSubmissionId),recovered.state.submissions[1].id)
    await page.getByText('제출 파일 모아 받기',{exact:true}).click();await button('최신 현황으로 묶음 준비').click();await button('ZIP 내려받기').waitFor()
    const downloading=page.waitForEvent('download');await button('ZIP 내려받기').click();const downloaded=await downloading
    assert.equal(await downloaded.failure(),null)
    const entries=unzipStored(readFileSync(await downloaded.path())),csv=entries.find(e=>e.name.endsWith('제출현황.csv')).bytes.toString('utf8')
    assert.equal(entries.length,3);assert.match(csv,/일반교사/);assert.match(csv,/v2/);assert.match(csv,/검토 완료/)
    for(const expected of [firstFiles[0],corrected]){const entry=entries.find(e=>e.name.endsWith(expected.name));assert.ok(entry);assert.deepEqual(entry.bytes,expected.buffer);assert.ok(csv.includes(entry.name))}
    assert.equal(entries.some(e=>e.bytes.equals(firstFiles[1].buffer)),false)
    assert.notEqual(recovered.state.submissions[1].files[1].id,first.files[1].id)
    assert.deepEqual(await page.evaluate(()=>window.state.submissions[0]),first)
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command.kind==='publish').length),1)
    assert.equal(await page.evaluate(()=>window.pendingCount()),0)
    if(output)await page.screenshot({path:join(output,'mixed-documents-completed-zip.png'),fullPage:true})
  },'lifecycle')

  await test('마감 후 유효한 보완 대상만 파일 저장과 지정 보완 제출을 하고 유실은 같은 번호로 복구한다',async()=>{
    await page.evaluate(()=>{window.state.supplements.push({id:'supplement-1',unitId:'unit-1',submissionId:'previous',dueDate:'2026-10-15',fulfilledSubmissionId:null,fulfilledAt:null})})
    await openRequest();await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).click()
    await page.getByLabel('제출 파일 선택',{exact:true}).setInputFiles(file('마감보완.hwpx'))
    await page.getByRole('button',{name:'제출 초안 저장',exact:true}).click()
    await page.getByText(/초안을 저장했습니다/).waitFor()
    assert.equal(await page.getByRole('button',{name:'저장한 파일 최종 제출',exact:true}).isDisabled(),true)
    await page.getByLabel('응답할 보완 요청',{exact:true}).selectOption('supplement-1')
    await page.evaluate(()=>window.mode='unknown')
    await page.getByRole('button',{name:'저장한 파일 최종 제출',exact:true}).click()
    await page.getByText('이전 저장 결과 확인이 필요합니다',{exact:true}).waitFor()
    const original=await page.evaluate(()=>window.calls.at(-1))
    assert.equal(original.command.correctionRequestId,'supplement-1')
    await page.getByRole('button',{name:'이전 요청 그대로 다시 확인',exact:true}).click()
    await page.waitForFunction(()=>window.pendingCount()===0)
    assert.deepEqual(await page.evaluate(()=>window.calls.at(-1)),original)
    assert.equal(await page.evaluate(()=>window.state.submissions.length),1)
    assert.equal(await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).isDisabled(),true)
    assert.equal(await page.getByRole('button',{name:'제출 철회',exact:true}).isDisabled(),true)
  },'closed')
  for(const invalid of ['expired','fulfilled','other-unit','archived'])await test('마감 보완 예외를 허용하지 않는 경우: '+invalid,async()=>{
    await page.evaluate(kind=>{window.state.supplements.push({id:'supplement-1',unitId:kind==='other-unit'?'other':'unit-1',submissionId:'previous',dueDate:kind==='expired'?'2026-10-14':'2026-10-16',fulfilledSubmissionId:kind==='fulfilled'?'done':null,fulfilledAt:kind==='fulfilled'?'2026-10-15T08:00:00Z':null})},invalid)
    await openRequest();await page.getByText(/기존 제출본은 내려받을 수 있습니다/).waitFor()
    assert.equal(await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).isDisabled(),true)
    assert.equal(await page.evaluate(()=>window.calls.length+window.uploadCalls.length),0)
  },invalid==='archived'?'archived':'closed')
  await test('작성 중 보완 요청이 끝나면 입력을 보존하고 새 저장과 업로드를 막는다',async()=>{
    await page.evaluate(()=>{window.state.supplements.push({id:'supplement-1',unitId:'unit-1',submissionId:'previous',dueDate:'2026-10-16',fulfilledSubmissionId:null,fulfilledAt:null});window.state.request.textLabel='보완 내용'})
    await openRequest();await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).click()
    await page.getByLabel('보완 내용',{exact:true}).fill('보존할 보완 내용')
    await page.evaluate(()=>{window.state.supplements[0].fulfilledSubmissionId='done';window.state.supplements[0].fulfilledAt='2026-10-15T08:00:00Z';window.refresh()})
    await page.getByText(/지금은 새 저장·제출을 할 수 없습니다/).waitFor()
    assert.equal(await page.getByLabel('보완 내용',{exact:true}).inputValue(),'보존할 보완 내용')
    assert.equal(await page.getByRole('button',{name:'제출 초안 저장',exact:true}).isDisabled(),true)
    assert.equal(await page.getByLabel('제출 파일 선택',{exact:true}).isDisabled(),true)
    assert.equal(await page.evaluate(()=>window.calls.length+window.uploadCalls.length),0)
  },'closed')
  await test('마감 뒤 검토는 가능하지만 보관으로 바뀌면 의견을 보존하고 새 검토를 막는다',async()=>{
    await page.evaluate(()=>{const s=window.state;s.unit.currentSubmissionId='submission-1';s.submissions.push({id:'submission-1',unitId:'unit-1',revision:1,submittedBy:'member-0',receiptAt:'2026-10-15T08:00:00Z',receiptDate:'2026-10-15',dueSnapshot:'2026-10-31',initiallyLate:false,correctionReason:'',previousSubmissionId:null,reviewMode:'required',requestKey:'seed',text:'시험',number:null,files:[]});window.setActor(1)})
    await openRequest();await page.getByRole('button',{name:'제출물 검토',exact:true}).click()
    await page.getByLabel('검토 의견',{exact:true}).fill('보존할 검토 의견')
    assert.equal(await page.getByRole('button',{name:'검토 완료',exact:true}).isDisabled(),false)
    await page.evaluate(()=>{window.operationPhase='archived';window.refresh()})
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='검토 완료'&&b.disabled))
    assert.equal(await page.getByLabel('검토 의견',{exact:true}).inputValue(),'보존할 검토 의견')
    assert.equal(await page.getByRole('button',{name:'보완 요청',exact:true}).isDisabled(),true)
    assert.equal(await page.evaluate(()=>window.calls.length),0)
    await page.getByRole('button',{name:'검토 작성 취소',exact:true}).click()
    await page.getByRole('button',{name:'제출물 검토',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'제출물 검토',exact:true}).isDisabled(),true)
  },'closed')
  for(const phase of ['closed','archived'])await test('마감·보관 수합은 정정과 제출을 막고 재개 방법을 안내한다: '+phase,async()=>{
    await openRequest();await page.getByText(/기존 제출본은 내려받을 수 있습니다/).waitFor();
    assert.equal(await page.getByRole('button',{name:'정정 기간 설정',exact:true}).isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.calls.length),0);
    await page.evaluate(()=>{window.operationPhase='open';window.refresh()});
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='정정 기간 설정'&&!b.disabled));
    await page.getByRole('button',{name:'정정 기간 설정',exact:true}).click();
    await page.getByRole('heading',{name:/정정 기간 설정/}).waitFor();
  },phase);
  await test('새 정정은 마감 중 막되 이미 보낸 정정은 원래 번호로 복구한다',async()=>{
    await page.evaluate(()=>window.operationPhase='open');await openRequest();
    await page.getByRole('button',{name:'정정 기간 설정',exact:true}).click();
    await page.getByLabel('정정 허용 사유',{exact:true}).fill('마감 전 보낸 정정');await page.getByLabel('정정 종료일',{exact:true}).fill('2026-10-31');
    await page.getByLabel('대상과 처리 내용을 확인했습니다',{exact:true}).check();await page.evaluate(()=>window.mode='unknown');
    await page.getByRole('button',{name:'정정 기간 저장',exact:true}).click();await page.getByText('이전 저장 결과 확인이 필요합니다',{exact:true}).waitFor();
    const original=await page.evaluate(()=>window.calls[0]);await page.evaluate(()=>{window.operationPhase='closed';window.refresh()});
    await page.getByText(/기존 제출본은 내려받을 수 있습니다/).waitFor();
    await page.getByRole('button',{name:'이전 요청 그대로 다시 확인',exact:true}).click();
    await page.waitForFunction(()=>window.pendingCount()===0);assert.deepEqual(await page.evaluate(()=>window.calls[1]),original);
    assert.equal(await page.evaluate(()=>window.applied),1);
  },'closed');
  await test('기한 경과는 마감으로 오인하지 않고 표시한다',async()=>{
    await page.evaluate(()=>{window.state.request.dueDate='2026-10-14'});await openRequest();
    await page.getByText(/공개됨 · 기한 지남/).waitFor();
    assert.equal(await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).isDisabled(),false);
  },'published');
  await test('첨부 한도에서도 같은 이름은 확인 후 교체하고 다른 파일은 거절한다',async()=>{
    await openRequest();
    await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).click();
    const file={name:'시험.hwpx',mimeType:'application/hwp+zip',buffer:Buffer.from('synthetic-hwpx')};
    await page.getByLabel('제출 파일 선택',{exact:true}).setInputFiles(file);
    await page.waitForFunction(()=>window.uploadCalls.some(c=>c.kind==='complete'));await settle();
    const before=await page.evaluate(()=>window.uploadCalls.length);
    await page.getByLabel('제출 파일 선택',{exact:true}).setInputFiles(file);
    await page.getByText(/같은 이름의 파일이 이미 첨부되어 있습니다/).waitFor();
    assert.equal(await page.evaluate(()=>window.uploadCalls.length),before)
    await page.getByRole('button',{name:'첨부 선택 취소'}).click()
    const picker=page.getByLabel('제출 파일 선택',{exact:true})
    await picker.setInputFiles({...file,name:'추가.hwpx'})
    await page.getByText(/파일은 최대 1개입니다/).waitFor()
    assert.equal(await page.evaluate(()=>window.uploadCalls.length),before)
    await picker.setInputFiles({...file,buffer:Buffer.from('합성 교체 파일')})
    await page.getByRole('button',{name:'새 파일로 교체'}).click()
    await page.getByText(/새 파일로 바꿨습니다/).waitFor()
    assert.equal(await page.getByRole('button',{name:'시험.hwpx 제거'}).count(),1)
  },'published');
  await test('미확정 정정 요청 중 파일을 내려받아도 저장 재시도 중으로 표시하지 않는다',async()=>{
    await openRequest();await page.getByRole('button',{name:'정정 기간 설정',exact:true}).click();
    await page.getByLabel('정정 허용 사유',{exact:true}).fill('동일 요청 복구 시험');await page.getByLabel('정정 종료일',{exact:true}).fill('2026-10-31');
    await page.getByLabel('대상과 처리 내용을 확인했습니다',{exact:true}).check();await page.evaluate(()=>window.mode='unknown');
    await page.getByRole('button',{name:'정정 기간 저장',exact:true}).click();
    await page.getByText('이전 저장 결과 확인이 필요합니다',{exact:true}).waitFor();
    const calls=await page.evaluate(()=>window.calls.length);await page.evaluate(()=>window.delayDownload=true);
    await page.getByRole('button',{name:'제출.pdf 다운로드',exact:true}).first().click();
    await page.getByText('파일을 내려받는 중…',{exact:true}).waitFor();
    assert.equal(await page.getByText('수합 요청을 처리하고 있습니다',{exact:true}).count(),0);
    assert.equal(await page.getByText('이전 저장 결과 확인이 필요합니다',{exact:true}).count(),1);
    assert.equal(await page.evaluate(()=>window.calls.length),calls);await page.evaluate(()=>window.release());
  },'review');
  await test('DB가 없으면 준비 안내를 표시하고 수합 없음·저장 성공으로 바꾸지 않는다', async () => {
    await page.getByRole('heading', { name: '문서 수합 연결 준비가 필요합니다' }).waitFor()
    assert.match(await page.locator('body').innerText(), /DB 함수가 아직 준비/)
    assert.equal(await page.getByRole('button', { name: '새 수합 만들기' }).count(), 0)
    assert.equal(await page.evaluate(() => window.calls.length), 0)
  }, 'missing')
  await test('저장 중 이동을 잠그고 응답 미확정은 같은 내용·요청 번호로 재확인한다', async () => {
    await createInput(); await page.evaluate(() => { window.mode = 'delay' }); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    assert.equal(await page.locator('[data-lock]').innerText(), 'true')
    assert.equal(await page.getByLabel('수합 제목', { exact: true }).isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: '입력 보관하고 다른 메뉴 이용' }).isDisabled(), true)
    await page.evaluate(() => { window.mode = 'unknown'; window.release() }); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).waitFor()
    assert.equal(await page.getByLabel('수합 제목', { exact: true }).inputValue(), '학급 운영계획')
    assert.doesNotMatch(await page.locator('body').innerText(), /secret-trace/)
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click(); await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor()
    const values = await page.evaluate(() => ({ calls: window.calls, applied: window.applied }))
    assert.equal(values.calls.length, 2); assert.deepEqual(values.calls[0], values.calls[1]); assert.equal(values.applied, 1)
  })
  await test('연결 오류로 화면이 교체되어도 미저장 입력과 미확정 요청을 복구한다', async () => {
    await createInput(); await remount(); assert.equal(await page.getByLabel('수합 제목', { exact: true }).inputValue(), '학급 운영계획')
    await page.evaluate(() => { window.mode = 'delay' }); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    await page.evaluate(() => window.setVisible(false)); await settle(); await page.evaluate(() => { window.mode = 'normal'; window.release() }); await settle()
    await page.evaluate(() => window.setVisible(true)); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).waitFor()
    assert.equal(await page.getByLabel('수합 제목', { exact: true }).inputValue(), '학급 운영계획')
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click(); await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.calls[0].key === window.calls[1].key), true)
  })
  await test('준비가 해제돼도 미확정 저장은 같은 요청으로 재확인하고 한 번만 처리한다', async () => {
    await createInput(); await page.evaluate(() => { window.mode = 'unknown' }); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).waitFor(); await page.evaluate(() => { window.readinessReason = 'verification_missing'; window.refresh() })
    await page.getByRole('heading', { name: '문서 수합 연결 준비가 필요합니다' }).waitFor()
    assert.equal(await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).isDisabled(), false)
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click(); await page.waitForFunction(() => window.pendingCount() === 0 && document.querySelector('[data-lock]').textContent === 'false')
    const values = await page.evaluate(() => ({ calls: window.calls, applied: window.applied })); assert.deepEqual(values.calls[0], values.calls[1]); assert.equal(values.applied, 1)
  })
  await test('재확인도 계속 실패하면 입력과 요청을 보관해 다른 메뉴로 나갔다 다시 열 수 있다', async () => {
    await createInput(); await page.getByLabel('안내 내용', { exact: true }).fill('응답이 없어도 남아야 하는 안내')
    await page.evaluate(() => { window.mode = 'unknown-always' }); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).waitFor(); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click()
    await page.waitForFunction(() => window.calls.length === 2); await page.getByRole('button', { name: '입력 보관하고 다른 메뉴 이용' }).click()
    await page.getByRole('region', { name: '보관한 수합 작업', exact: true }).waitFor(); assert.equal(await page.locator('[data-lock]').innerText(), 'false'); assert.equal(await page.evaluate(() => window.pendingCount()), 1)
    assert.equal(await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).count(), 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    if (output) await page.screenshot({ path: join(output, 'collection-recovery-mobile.png'), fullPage: true })
    assert.equal(await page.getByRole('button', { name: '새 수합 만들기' }).count(), 0)
    assert.equal(await page.evaluate(() => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }), true, '보관해도 탭 닫기 전 입력 유실 경고는 유지')
    await remount(); await page.getByRole('region', { name: '보관한 수합 작업', exact: true }).waitFor(); assert.equal(await page.locator('[data-lock]').innerText(), 'false')
    await page.getByRole('button', { name: '보관한 입력과 요청 다시 열기' }).click()
    assert.equal(await page.getByLabel('수합 제목', { exact: true }).inputValue(), '학급 운영계획'); assert.equal(await page.getByLabel('안내 내용', { exact: true }).inputValue(), '응답이 없어도 남아야 하는 안내')
    assert.equal(await page.getByRole('button', { name: '수합 초안 저장', exact: true }).isDisabled(), true)
    await page.evaluate(() => { window.mode = 'normal' }); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click(); await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor()
    const values = await page.evaluate(() => ({ calls: window.calls, applied: window.applied, pending: window.pendingCount() })); assert.equal(values.calls.length, 3); assert.deepEqual(values.calls[0], values.calls[1]); assert.deepEqual(values.calls[0], values.calls[2]); assert.equal(values.applied, 1); assert.equal(values.pending, 0)
  })
  for (const failure of ['not-ready', 'idempotency-conflict']) await test('이전 요청 재확인의 ' + failure + '도 결과를 버리지 않고 보관·재개한다', async () => {
    await createInput(); await page.evaluate(() => { window.mode = 'unknown' }); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).waitFor(); await page.evaluate(value => { window.mode = value; window.readinessReason = 'policy_missing'; window.refresh() }, failure)
    await page.getByRole('heading', { name: '문서 수합 연결 준비가 필요합니다' }).waitFor(); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click(); await page.waitForFunction(() => window.calls.length === 2)
    await page.getByRole('button', { name: '입력 보관하고 다른 메뉴 이용' }).click(); await remount(); assert.equal(await page.evaluate(() => window.pendingCount()), 1); assert.equal(await page.locator('[data-lock]').innerText(), 'false')
    await page.getByRole('button', { name: '보관한 입력과 요청 다시 열기' }).click(); assert.equal(await page.locator('[data-lock]').innerText(), 'true'); assert.equal(await page.getByRole('button', { name: '입력 버리고 닫기' }).count(), 0)
    await page.evaluate(() => { window.mode = 'normal'; window.readinessReason = ''; window.refresh() }); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click(); await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor()
    const values = await page.evaluate(() => ({ calls: window.calls, applied: window.applied })); assert.equal(values.calls.length, 3); assert.deepEqual(values.calls[0], values.calls[1]); assert.deepEqual(values.calls[0], values.calls[2]); assert.equal(values.applied, 1); assert.doesNotMatch(await page.locator('body').innerText(), /private-trace|secret-trace/)
  })
  await test('다른 학교로 바뀌면 보관한 수합 입력과 미확정 요청은 함께 제거한다', async () => {
    await createInput(); await page.evaluate(() => { window.mode = 'unknown-always' }); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    await page.getByRole('button', { name: '입력 보관하고 다른 메뉴 이용' }).click(); await page.evaluate(() => window.setActor(2)); await page.getByText('현재 볼 수 있는 수합이 없습니다.').waitFor()
    assert.equal(await page.evaluate(() => window.pendingCount()), 0); assert.equal(await page.getByRole('region', { name: '보관한 수합 작업', exact: true }).count(), 0); assert.equal(await page.locator('[data-lock]').innerText(), 'false'); assert.doesNotMatch(await page.locator('body').innerText(), /학급 운영계획/)
  })
  await test('동명이인 대상 선택은 구분되고 제출 단위 이름도 구분된다', async () => {
    await page.getByRole('button', { name: '새 수합 만들기' }).click()
    await page.getByRole('checkbox', { name: '담당교사 · 동명이인 1', exact: true }).check(); await page.getByRole('checkbox', { name: '담당교사 · 동명이인 2', exact: true }).check()
    await page.getByLabel('수합 제목', { exact: true }).fill('동명이인 수합'); await page.getByLabel('제출 기한', { exact: true }).fill('2026-10-31'); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.calls.at(-1).command.input.units.map(unit => unit.label)), ['담당교사 · 동명이인 1', '담당교사 · 동명이인 2'])
  }, 'duplicate')
  await test('수합 생성·양식 업로드·공개·파일 초안·최종 제출·다운로드가 이어진다', async () => {
    await createInput(); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '양식 추가·초안 수정' }).click()
    await page.getByLabel('양식 파일 선택', { exact: true }).setInputFiles(file('양식.hwpx')); await page.getByRole('button', { name: '양식.hwpx 제거', exact: true }).waitFor()
    await page.getByRole('button', { name: '수합 초안 변경 저장' }).click(); await page.getByRole('button', { name: '대상 교사에게 공개' }).click(); await page.getByRole('region',{name:'수합 공개 전 확인'}).waitFor(); await page.getByRole('button',{name:'대상·양식 확인 후 공개'}).click(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click()
    await page.getByLabel('제출 파일 선택', { exact: true }).setInputFiles(file('작성본.hwpx')); await page.getByRole('button', { name: '작성본.hwpx 제거', exact: true }).waitFor()
    await page.getByRole('button', { name: '제출 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '저장한 파일 최종 제출' }).waitFor(); await page.getByRole('button', { name: '저장한 파일 최종 제출' }).click()
    const download = page.waitForEvent('download'); await page.getByRole('button', { name: '작성본.hwpx 다운로드', exact: true }).click(); assert.deepEqual(readFileSync(await (await download).path()), file('작성본.hwpx').buffer)
    assert.equal(await page.evaluate(() => window.downloadParent.kind), 'submission'); assert.equal(await page.locator('.cs-unit > .cs-muted time').getAttribute('datetime'), '2026-10-15T08:00:00Z'); assert.match(await page.locator('.cs-unit > .cs-muted time').innerText(), /17:00/)
    assert.equal(await page.locator('[data-lock]').innerText(), 'false')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    if (output) await page.screenshot({ path: join(output, 'connected-collection-mobile.png'), fullPage: true })
  })
  await test('XLSX 양식과 제출본은 기존 공개·제출·다운로드 흐름을 그대로 사용하고 원본을 바꾸지 않는다', async () => {
    await createInput();const picker=page.getByLabel('양식 파일 선택',{exact:true});assert.equal(await picker.getAttribute('accept'),'.hwpx,.xlsx')
    await picker.setInputFiles(file('주간 계획.xlsx'))
    if(output)await page.screenshot({path:join(output,'xlsx-collection-create.png'),fullPage:true})
    await page.getByRole('button',{name:'수합 초안 저장',exact:true}).click();await page.getByRole('button',{name:'대상 교사에게 공개',exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>window.state.request.fileCollection.templates[0].extension),'xlsx')
    await page.getByRole('button',{name:'대상 교사에게 공개',exact:true}).click();await page.getByRole('button',{name:'대상·양식 확인 후 공개',exact:true}).click();await page.getByRole('button',{name:'내 제출 파일 작성',exact:true}).click()
    await page.getByLabel('제출 파일 선택',{exact:true}).setInputFiles(file('담당교사 작성본.xlsx'));await page.getByRole('button',{name:'담당교사 작성본.xlsx 제거',exact:true}).waitFor()
    await page.getByRole('button',{name:'제출 초안 저장',exact:true}).click();await page.getByRole('button',{name:'저장한 파일 최종 제출',exact:true}).click()
    const download=page.waitForEvent('download');await page.getByRole('button',{name:'담당교사 작성본.xlsx 다운로드',exact:true}).click();assert.deepEqual(readFileSync(await(await download).path()),file('담당교사 작성본.xlsx').buffer)
    assert.equal(await page.evaluate(()=>window.uploadCalls.filter(x=>x.kind==='complete').every(x=>x.extension==='xlsx')),true)
  }, 'xlsx')
  await test('구형 XLS를 고르면 다시 저장할 형식을 안내하고 제목·기한·교사 선택은 보존한다', async () => {
    await createInput();await page.getByLabel('양식 파일 선택',{exact:true}).setInputFiles({name:'주간 계획.xls',mimeType:'application/vnd.ms-excel',buffer:Buffer.from('legacy')})
    await page.getByText('이 엑셀 파일을 Excel에서 .xlsx 형식으로 다시 저장한 뒤 선택해 주세요.',{exact:true}).waitFor()
    assert.equal(await page.getByLabel('수합 제목',{exact:true}).inputValue(),'학급 운영계획');assert.equal(await page.getByRole('checkbox',{name:'담당교사',exact:true}).isChecked(),true)
    assert.equal(await page.evaluate(()=>window.calls.length+window.uploadCalls.length),0)
  }, 'xlsx')
  await test('두 번째 첨부 검사 응답이 끊기면 첫 완료 안내만 지우고, 같은 요청으로 두 파일을 복구한다', async () => {
    const button = name => page.getByRole('button', { name, exact: true })
    const picker = page.getByLabel('제출 파일 선택', { exact: true })
    await createInput()
    await button('수합 초안 저장').click()
    await button('대상 교사에게 공개').click()
    await button('대상·양식 확인 후 공개').click()
    await button('내 제출 파일 작성').click()
    await picker.setInputFiles(file('작성본.hwpx'))
    const done = page.getByText(/파일 준비가 완료되었습니다/)
    const retry = button('같은 파일 상태 다시 확인')
    await done.waitFor()
    await page.evaluate(() => { window.fileMode = 'unknown' })
    await picker.setInputFiles(file('확인서.xlsx'))
    await page.getByText(/파일을 다시 선택하지 말고/).waitFor()
    assert.equal(await done.count(), 0)
    assert.equal(await button('작성본.hwpx 제거').isDisabled(), true)
    assert.equal(await button('제출 초안 저장').isDisabled(), true)
    await page.evaluate(() => { window.fileMode = 'pending' })
    await retry.click()
    await page.getByText(/서버에서 파일의 기본 형식을 확인/).waitFor()
    assert.equal(await page.getByText(/파일을 다시 선택하지 말고/).count(), 0)
    await page.evaluate(() => { window.fileMode = 'unknown' })
    await retry.click()
    await page.getByText(/파일을 다시 선택하지 말고/).waitFor()
    assert.equal(await page.getByText(/서버에서 파일의 기본 형식을 확인/).count(), 0)
    await retry.click()
    await button('확인서.xlsx 제거').waitFor()
    assert.equal(await button('작성본.hwpx 제거').isEnabled(), true)
    assert.equal(await button('제출 초안 저장').isEnabled(), true)
    const { calls, draft } = await page.evaluate(() => ({ calls: window.uploadCalls, draft: window.state.draft }))
    assert.equal(draft, null)
    assert.equal(calls.filter(c => c.kind === 'upload').length, 2)
    const checks = calls.filter(c => c.kind === 'complete' && c.extension === 'xlsx')
    assert.equal(checks.length, 4)
    assert.deepEqual(checks, Array(4).fill(checks[0]))
  }, 'xlsx')
  await test('파일 확인 대기는 저장·제출을 막고 확정된 대기는 첨부 선택을 취소할 수 있다', async () => {
    await openRequest(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.evaluate(() => { window.fileMode = 'pending' })
    await page.getByLabel('제출 파일 선택', { exact: true }).setInputFiles(file('확인중.hwpx')); await page.getByRole('button', { name: '첨부 선택 취소' }).waitFor()
    assert.equal(await page.getByRole('button', { name: '제출 초안 저장', exact: true }).isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: '확인중.hwpx 제거', exact: true }).count(), 0)
    assert.equal(await page.evaluate(() => window.uploadCalls.find(call => call.kind === 'prepare').policy.maxFiles), 1, '기본 정책 대신 현재 수합 정책을 사용')
    await page.getByRole('button', { name: '첨부 선택 취소' }).click(); assert.equal(await page.getByRole('button', { name: '제출 초안 저장', exact: true }).isDisabled(), false)
  }, 'published')
  for (const [scenario, description] of [
    ['normal', '업로드 응답 유실은 같은 intent·완료 키로 확인하고 화면 재연결 뒤에도 복구한다'],
    ['readiness', '업로드 응답 유실 후 상세가 먼저 와도 준비 확인 전에는 재시도할 수 없다'],
    ['list', '업로드 응답 유실 후 상세가 먼저 와도 목록 확인 전에는 재시도할 수 없다'],
    ['list-failed', '업로드 응답 유실 후 목록 조회가 실패해도 입력을 보관하고 연결을 다시 확인한다'],
    ['failed', '업로드 응답 유실 후 준비 확인이 계속 실패해도 입력을 보관하고 다시 열어 복구한다'],
  ]) await test(description, async () => {
    const button = name => page.getByRole('button', { name, exact: true })
    const retry = button('같은 파일 상태 다시 확인')
    const remove = button('응답유실.hwpx 제거')
    const note = page.getByLabel('제출 메모', { exact: true })
    await page.evaluate(() => { window.state.request.textLabel = '제출 메모' })
    await openRequest()
    await button('내 제출 파일 작성').click()
    await note.fill('미저장 메모')
    await page.evaluate(() => { window.fileMode = 'unknown' })
    await page.getByLabel('제출 파일 선택', { exact: true }).setInputFiles(file('응답유실.hwpx'))
    await retry.waitFor()
    assert.equal(await button('첨부 선택 취소').count(), 0)
    await page.evaluate(value => { window.holdRead = value }, scenario)
    await remount()
    // 상세와 초안이 먼저 복원된 상태에서만 검사한다. 타이머로 응답 순서를 추정하지 않는다.
    await note.waitFor()
    assert.equal(await note.inputValue(), '미저장 메모')
    if (scenario === 'readiness' || scenario === 'list') {
      await page.getByText('수합 연결과 목록을 확인 중…', { exact: true }).waitFor({ state: 'attached' })
      assert.equal(await retry.isDisabled(), true)
      await page.evaluate(() => { window.holdRead = ''; window.release() })
    }
    if (scenario === 'list-failed') {
      await button('연결과 원본 다시 확인').waitFor()
      assert.equal(await retry.isDisabled(), true)
      assert.equal(await button('입력 보관하고 다른 메뉴 이용').isEnabled(), true)
      await page.evaluate(() => { window.holdRead = '' })
      await button('연결과 원본 다시 확인').click()
    }
    if (scenario === 'failed') {
      await button('준비 상태 다시 확인').waitFor()
      assert.equal(await retry.isDisabled(), true)
      await page.evaluate(() => { window.holdRead = ''; window.readinessReason = 'verification_missing' })
      await button('준비 상태 다시 확인').click()
      await page.getByText('파일 확인 기능이 아직 연결되지 않았습니다.', { exact: true }).waitFor()
      assert.equal(await retry.isDisabled(), true)
      await button('입력 보관하고 다른 메뉴 이용').click()
      await page.getByRole('region', { name: '보관한 수합 작업' }).waitFor()
      assert.equal(await page.locator('[data-lock]').innerText(), 'false')
      await remount()
      await button('보관한 입력과 요청 다시 열기').click()
      await note.waitFor()
      await button('준비 상태 다시 확인').waitFor()
      assert.equal(await note.inputValue(), '미저장 메모')
      assert.equal(await retry.isDisabled(), true)
      await page.evaluate(() => { window.readinessReason = '' })
      await button('준비 상태 다시 확인').click()
    }
    assert.equal(await page.evaluate(() => window.uploadCalls.length), 3)
    await retry.click()
    await remove.waitFor()
    assert.equal(await remove.count(), 1)
    assert.equal(await retry.count(), 0)
    const calls = await page.evaluate(() => window.uploadCalls)
    assert.deepEqual(calls.map(c => c.kind), ['prepare', 'upload', 'complete', 'complete'])
    assert.equal(calls[1].id, calls[2].id)
    assert.ok(calls[2].key)
    assert.deepEqual(calls[2], calls[3])
    assert.equal(await note.inputValue(), '미저장 메모')
    await button('제출 초안 저장').click()
    await button('저장한 파일 최종 제출').waitFor()
    const saved = await page.evaluate(() => ({ files: window.state.draft.files.map(f => f.id), text: window.state.draft.text, saved: window.applied }))
    assert.deepEqual(saved, { files: [calls[1].id], text: '미저장 메모', saved: 1 })
  }, 'published')
  await test('예약 후 서버의 확정 파일 거절은 선택 해제가 가능하며 화면을 잠그지 않는다', async () => {
    await openRequest(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.evaluate(() => { window.fileMode = 'reject' })
    await page.getByLabel('제출 파일 선택', { exact: true }).setInputFiles(file('거절.hwpx')); await page.getByRole('button', { name: '거부된 파일 선택 해제' }).click()
    await page.getByRole('button', { name: '작성 닫기' }).click(); assert.equal(await page.locator('[data-lock]').innerText(), 'false'); assert.doesNotMatch(await page.locator('body').innerText(), /private-trace/)
  }, 'published')
  await test('버전 충돌 때 입력을 유지하고 최신 원본 비교를 확인한 뒤에만 다시 저장한다', async () => {
    await createInput(); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '양식 추가·초안 수정' }).click(); await page.getByLabel('안내 내용', { exact: true }).fill('내가 바꾼 안내')
    await page.evaluate(() => { window.mode = 'conflict' }); await page.getByRole('button', { name: '수합 초안 변경 저장' }).click(); await page.getByRole('button', { name: '최신 원본과 비교' }).click()
    await page.getByText('다른 교사의 최신 안내', { exact: true }).waitFor(); assert.equal(await page.getByLabel('안내 내용', { exact: true }).inputValue(), '내가 바꾼 안내')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    if (output) await page.screenshot({ path: join(output, 'collection-conflict-mobile.png'), fullPage: true })
    assert.equal(await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).isDisabled(), true); await page.getByRole('radio', { name: '안내 내용 · 내 입력 사용', exact: true }).check()
    await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).click(); await page.getByRole('button', { name: '수합 초안 변경 저장' }).click(); await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.calls.at(-1).command.expectedVersion), 2)
  })
  await test('비교를 마친 뒤 서버가 다시 바뀌면 이전 선택을 재사용하지 않고 다시 선택한다', async () => {
    await createInput(); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '양식 추가·초안 수정' }).click(); await page.getByLabel('안내 내용', { exact: true }).fill('내가 작성한 안내')
    await page.evaluate(() => { window.mode = 'conflict' }); await page.getByRole('button', { name: '수합 초안 변경 저장' }).click(); await page.getByRole('button', { name: '최신 원본과 비교' }).click(); await page.getByRole('radio', { name: '안내 내용 · 내 입력 사용', exact: true }).check(); await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).click()
    await page.evaluate(() => { window.state.request.instructions = '비교 뒤 다시 바뀐 안내'; window.state.request.version++ }); await page.getByRole('button', { name: '수합 초안 변경 저장' }).click(); await page.getByRole('button', { name: '최신 원본과 비교' }).click()
    assert.equal(await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).isDisabled(), true); assert.equal(await page.getByRole('radio', { name: '안내 내용 · 내 입력 사용', exact: true }).isChecked(), false)
    await page.getByRole('radio', { name: '안내 내용 · 현재 서버 내용 사용', exact: true }).check(); await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).click(); await page.getByRole('button', { name: '수합 초안 변경 저장' }).click()
    await page.getByRole('button', { name: '양식 추가·초안 수정' }).waitFor(); assert.equal(await page.evaluate(() => window.calls.at(-1).command.expectedVersion), 3); assert.equal(await page.evaluate(() => window.state.request.instructions), '비교 뒤 다시 바뀐 안내')
  })
  await test('내가 바꾸지 않은 답변 조건·검토자·대상·파일 정책은 서버의 최신 변경을 유지한다', async () => {
    await createInput(); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '양식 추가·초안 수정' }).click()
    await page.getByLabel('수합 제목', { exact: true }).fill('내가 수정한 수합 제목')
    await page.evaluate(() => {
      const request = window.state.request; request.version++; request.instructions = '서버의 상세 안내'; request.dueDate = '2026-11-01'; request.reviewMode = 'required'; request.reviewerMemberId = 'member-1'; request.textLabel = '실행 결과 요약'; request.textRequired = true; request.numberLabel = '참여 인원'; request.numberRequired = true
      request.units = [{ label: '공동 계획', responsibleMemberId: 'member-0', contributorMemberIds: ['member-3'] }]
      request.fileCollection = { required: false, policy: { extensions: ['pdf'], maxFileBytes: 524288, maxFiles: 2 }, templates: [{ id: 'latest-template', name: '최신 양식.pdf', extension: 'pdf', bytes: 17, sha256: 'b'.repeat(64) }] }
    })
    await page.getByRole('button', { name: '수합 초안 변경 저장' }).click(); await page.getByRole('button', { name: '최신 원본과 비교' }).click()
    const comparison = page.getByRole('region', { name: '수합 변경 충돌', exact: true })
    for (const label of ['추가 답변 항목 이름', '추가 답변 필수 여부', '숫자 답변 항목 이름', '숫자 답변 필수 여부', '검토 교사', '제출 단위와 교사', '파일 수합 설정과 양식']) await comparison.getByRole('group', { name: label, exact: true }).waitFor()
    assert.match(await comparison.innerText(), /실행 결과 요약/); assert.match(await comparison.innerText(), /참여 인원/); assert.match(await comparison.innerText(), /검토교사/); assert.match(await comparison.innerText(), /공동교사/); assert.match(await comparison.innerText(), /최신 양식.pdf/)
    assert.equal(await comparison.getByRole('radio').count(), 0); assert.equal(await page.getByRole('button', { name: '수합 초안 변경 저장' }).isDisabled(), true)
    await page.setViewportSize({ width: 320, height: 740 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    if (output) await page.screenshot({ path: join(output, 'collection-comparison-all-fields-320.png'), fullPage: true })
    await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).click(); await page.getByRole('button', { name: '수합 초안 변경 저장' }).click(); await page.getByRole('button', { name: '양식 추가·초안 수정' }).waitFor()
    const command = await page.evaluate(() => window.calls.at(-1).command)
    assert.equal(command.expectedVersion, 2); assert.equal(command.input.title, '내가 수정한 수합 제목'); assert.equal(command.input.instructions, '서버의 상세 안내'); assert.equal(command.input.dueDate, '2026-11-01'); assert.equal(command.input.reviewMode, 'required'); assert.equal(command.input.reviewerMemberId, 'member-1')
    assert.equal(command.input.textLabel, '실행 결과 요약'); assert.equal(command.input.textRequired, true); assert.equal(command.input.numberLabel, '참여 인원'); assert.equal(command.input.numberRequired, true)
    assert.deepEqual(command.input.units, [{ label: '공동 계획', responsibleMemberId: 'member-0', contributorMemberIds: ['member-3'] }]); assert.deepEqual(command.input.fileCollection, { required: false, policy: { extensions: ['pdf'], maxFileBytes: 524288, maxFiles: 2 }, templates: [{ id: 'latest-template', name: '최신 양식.pdf', extension: 'pdf', bytes: 17, sha256: 'b'.repeat(64) }] })
    await page.setViewportSize({ width: 390, height: 844 })
  })
  await test('공동 초안의 숫자 충돌은 명시적으로 선택하고 서버가 바꾼 파일과 내 답변은 함께 보존한다', async () => {
    await page.evaluate(() => { window.state.request.textLabel = '수업 메모'; window.state.request.numberLabel = '참여 인원'; window.state.draft.text = '기존 메모'; window.state.draft.number = 10 })
    await openRequest(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.getByLabel('수업 메모', { exact: true }).fill('내가 작성한 메모'); await page.getByLabel('참여 인원', { exact: true }).fill('20')
    await page.evaluate(() => { window.state.draft.version++; window.state.draft.number = 30; window.state.draft.files = [{ id: 'newer-file', name: '다른 교사의 파일.pdf', extension: 'pdf', bytes: 19, sha256: 'c'.repeat(64) }] })
    await page.getByRole('button', { name: '제출 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '최신 원본과 비교' }).click()
    const comparison = page.getByRole('region', { name: '수합 변경 충돌', exact: true }); assert.match(await comparison.getByRole('group', { name: '참여 인원', exact: true }).innerText(), /30/); assert.match(await comparison.getByRole('group', { name: '참여 인원', exact: true }).innerText(), /20/)
    assert.match(await comparison.getByRole('group', { name: '제출 파일', exact: true }).innerText(), /다른 교사의 파일.pdf/); assert.equal(await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).isDisabled(), true)
    await page.getByRole('radio', { name: '참여 인원 · 현재 서버 내용 사용', exact: true }).check(); await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).click()
    assert.equal(await page.getByLabel('수업 메모', { exact: true }).inputValue(), '내가 작성한 메모'); assert.equal(await page.getByLabel('참여 인원', { exact: true }).inputValue(), '30')
    await page.getByRole('button', { name: '제출 초안 저장', exact: true }).click(); await page.waitForFunction(() => window.calls.length === 2 && window.state.draft.version === 3)
    const command = await page.evaluate(() => window.calls.at(-1).command); assert.equal(command.expectedVersion, 2); assert.equal(command.input.text, '내가 작성한 메모'); assert.equal(command.input.number, 30); assert.equal(command.input.files[0].id, 'newer-file')
  }, 'review')
  await test('초안 접수 직후 다른 교사가 되돌린 최신판은 접수된 입력을 기준으로 비교한다', async () => {
    await page.evaluate(() => { window.state.request.textLabel = '수업 메모'; window.state.draft.text = '기존 메모' }); await openRequest(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click()
    await page.getByLabel('수업 메모', { exact: true }).fill('접수된 수정 메모'); await page.evaluate(() => { window.mode = 'draft-after-receipt' }); await page.getByRole('button', { name: '제출 초안 저장', exact: true }).click()
    const comparison = page.getByRole('region', { name: '수합 변경 충돌', exact: true }); await comparison.waitFor(); await comparison.getByRole('group', { name: '수업 메모', exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.calls.length), 1); assert.equal(await page.evaluate(() => window.state.draft.version), 3); assert.equal(await page.evaluate(() => window.pendingCount()), 0)
    const textGroup = comparison.getByRole('group', { name: '수업 메모', exact: true }); await textGroup.getByText('비교 기준 원본', { exact: true }).click()
    assert.equal(await textGroup.locator('details .csc-value').innerText(), '접수된 수정 메모')
    assert.match(await comparison.getByRole('group', { name: '제출 파일', exact: true }).innerText(), /접수 후 다른 교사의 파일.pdf/)
    await page.getByRole('button', { name: '비교한 내용으로 편집 계속' }).click(); assert.equal(await page.getByLabel('수업 메모', { exact: true }).inputValue(), '기존 메모')
    assert.equal(await page.evaluate(() => window.calls.length), 1, '비교만으로 저장하지 않음'); await page.getByRole('button', { name: '제출 초안 저장', exact: true }).click(); await page.waitForFunction(() => window.calls.length === 2 && window.state.draft.version === 4)
    const command = await page.evaluate(() => window.calls.at(-1).command); assert.equal(command.expectedVersion, 3); assert.equal(command.input.text, '기존 메모'); assert.equal(command.input.files[0].id, 'receipt-race-file')
  }, 'review')
  await test('검토 의견은 재연결 후에도 남고 보완 요청→지정 보완 건 재제출이 이어진다', async () => {
    await page.evaluate(() => window.setActor(1)); await openRequest(); await page.getByRole('button', { name: '제출물 검토' }).click(); await page.getByLabel('검토 의견', { exact: true }).fill('근거 자료를 보완해 주세요'); await page.getByLabel('보완 기한', { exact: true }).fill('2026-11-03')
    assert.equal(await page.locator('[data-lock]').innerText(), 'true'); await remount(); assert.equal(await page.getByLabel('검토 의견', { exact: true }).inputValue(), '근거 자료를 보완해 주세요')
    await page.getByRole('button', { name: '보완 요청', exact: true }).click(); await page.getByText(/보완 요청 1건이 있습니다/).waitFor()
    await page.evaluate(() => window.setActor(0)); await openRequest(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.getByLabel('재제출 사유', { exact: true }).fill('근거 자료 보완'); await page.getByLabel('응답할 보완 요청', { exact: true }).selectOption('supplement-1')
    const reminder=page.getByLabel('보완할 내용',{exact:true})
    assert.match(await reminder.innerText(),/근거 자료를 보완해 주세요/)
    assert.match(await reminder.innerText(),/2026-11-03/)
    await page.getByRole('button', { name: '제출 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '저장한 파일 다시 제출' }).waitFor()
    await page.waitForFunction(() => !document.querySelector('form[aria-label="제출 파일 작성"] fieldset').disabled)
    assert.equal(await page.getByLabel('재제출 사유', { exact: true }).inputValue(), '근거 자료 보완'); assert.equal(await page.getByLabel('응답할 보완 요청', { exact: true }).inputValue(), 'supplement-1')
    await page.getByRole('button', { name: '저장한 파일 다시 제출' }).click(); await page.getByText(/2차 접수/).waitFor(); assert.equal(await page.evaluate(() => window.calls.at(-1).command.correctionRequestId), 'supplement-1')
  }, 'review')
  await test('실제 소속 변경은 보관 입력을 제거하고 이전 소속의 늦은 파일 응답을 반영하지 않는다', async () => {
    await openRequest(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.evaluate(() => { window.fileMode = 'prepare-delay' }); await page.getByLabel('제출 파일 선택', { exact: true }).setInputFiles(file('이전학교.hwpx'))
    await page.evaluate(() => window.setActor(2)); await page.getByText('현재 볼 수 있는 수합이 없습니다.').waitFor(); await page.evaluate(() => { window.fileMode = 'ready'; window.release() }); await settle()
    assert.doesNotMatch(await page.locator('body').innerText(), /이전학교.hwpx|서버 수합|제출 준비/); assert.equal(await page.evaluate(() => window.uploadCalls.filter(call => call.kind === 'upload').length), 0)
  }, 'published')
  await test('복원 시 권한이 사라지면 원본과 이전 입력을 표시하지 않는다', async () => {
    await openRequest(); await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.evaluate(() => { window.mode = 'read-denied' }); await remount()
    await page.getByRole('button', { name: '연결과 원본 다시 확인' }).waitFor(); assert.equal(await page.getByRole('form', { name: '제출 파일 작성' }).count(), 0); assert.doesNotMatch(await page.locator('body').innerText(), /private-secret/)
  }, 'published')
  await test('탭 재확인은 최신 원본을 갱신하고 작성 중 입력을 그대로 유지한다', async () => {
    await createInput(); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click(); await page.getByRole('button', { name: '양식 추가·초안 수정' }).click(); await page.getByLabel('안내 내용', { exact: true }).fill('작성하던 안내')
    await page.evaluate(() => { window.state.request.instructions = '서버에 추가된 안내'; window.state.request.version++; window.refresh() })
    await page.waitForFunction(() => { const field = document.querySelector('textarea[aria-label="안내 내용"]'); return field && !field.disabled })
    assert.equal(await page.getByLabel('안내 내용', { exact: true }).inputValue(), '작성하던 안내')
    assert.equal(await page.locator('[data-lock]').innerText(), 'true')
    // 편집 중에는 상세를 중복 표시하지 않는다. 취소 뒤에는 재조회한 최신 원본을 연다.
    assert.equal(await page.getByRole('region', { name: '수합 상세', exact: true }).count(), 0)
    await page.getByRole('button', { name: '작성 취소', exact: true }).click()
    await page.getByRole('region', { name: '수합 상세', exact: true }).getByText('서버에 추가된 안내', { exact: true }).waitFor()
  })
  await test('준비 상태가 해제되어도 미확정 요청 없는 입력은 명시적으로 버리고 이동할 수 있다', async () => {
    await createInput(); if (output) await page.screenshot({ path: join(output, 'connected-collection-create.png'), fullPage: true })
    await page.evaluate(() => { window.readinessReason = 'policy_missing'; window.refresh() }); await page.getByRole('button', { name: '입력 버리고 닫기' }).click()
    assert.equal(await page.locator('[data-lock]').innerText(), 'false'); assert.match(await page.locator('body').innerText(), /학교의 파일 허용 정책/)
  })
  await test('개인별 대상과 공동 제출 단위를 함께 저장하며 중복 이름은 저장 전에 안내한다', async () => {
    await createInput(); await page.getByRole('button', { name: '공동 제출 단위 추가' }).click()
    await page.getByLabel('제출 단위 2 이름', { exact: true }).fill('담당교사'); await page.getByLabel('책임 교사 2', { exact: true }).selectOption('member-0')
    await page.getByRole('checkbox', { name: '공동교사 · 공동 작성자 2', exact: true }).check()
    assert.equal(await page.getByRole('button', { name: '수합 초안 저장', exact: true }).isDisabled(), true)
    await page.getByLabel('제출 단위 2 이름', { exact: true }).fill('1학년 협의회'); await page.getByRole('button', { name: '수합 초안 저장', exact: true }).click()
    await page.getByRole('region', { name: '수합 상세', exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.calls.at(-1).command.input.units), [{ label: '담당교사', responsibleMemberId: 'member-0', contributorMemberIds: [] }, { label: '1학년 협의회', responsibleMemberId: 'member-0', contributorMemberIds: ['member-3'] }])
    await page.getByRole('button', { name: '양식 추가·초안 수정' }).click(); await page.getByText('제출 대상 변경', { exact: true }).click(); assert.equal(await page.getByLabel('제출 단위 2 이름', { exact: true }).inputValue(), '1학년 협의회')
    assert.equal(await page.getByRole('checkbox', { name: '공동교사 · 공동 작성자 2', exact: true }).isChecked(), true)
  })
  await test('명부에서 사라진 공동 작성자는 입력을 보존하고 명시적으로 해제하기 전 저장을 막는다', async () => {
    await createInput(); await page.getByRole('button', { name: '공동 제출 단위 추가' }).click(); await page.getByLabel('책임 교사 2', { exact: true }).selectOption('member-0'); await page.getByRole('checkbox', { name: '공동교사 · 공동 작성자 2', exact: true }).check()
    await page.evaluate(() => { window.members[3].active = false; window.refresh() }); await page.getByRole('checkbox', { name: '명부에 없는 공동 작성자 1 · 제출 단위 2' }).waitFor()
    assert.equal(await page.getByRole('button', { name: '수합 초안 저장', exact: true }).isDisabled(), true)
    await page.getByRole('checkbox', { name: '명부에 없는 공동 작성자 1 · 제출 단위 2' }).click(); assert.equal(await page.getByRole('checkbox', { name: '명부에 없는 공동 작성자 1 · 제출 단위 2' }).count(), 0); assert.equal(await page.getByRole('button', { name: '수합 초안 저장', exact: true }).isDisabled(), false)
    assert.equal(await page.evaluate(() => window.calls.length), 0)
  })
  await test('정정 기간은 확인 뒤 정확한 단위에 저장하고 응답 유실 후 같은 요청을 재확인한다', async () => {
    await openRequest(); await page.getByRole('button', { name: '정정 기간 설정', exact: true }).click()
    await page.getByLabel('정정 허용 사유', { exact: true }).fill('담당자 확인 후 수정 허용'); await page.getByLabel('정정 종료일').fill('2026-11-05')
    assert.equal(await page.getByRole('button', { name: '정정 기간 저장' }).isDisabled(), true)
    await page.getByRole('checkbox', { name: '대상과 처리 내용을 확인했습니다' }).check(); await page.evaluate(() => { window.mode = 'unknown' }); await page.getByRole('button', { name: '정정 기간 저장' }).click()
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).waitFor(); await page.evaluate(() => { window.failDetail = true }); await remount(); await page.getByRole('button', { name: '연결과 원본 다시 확인' }).waitFor(); assert.equal(await page.getByRole('button', { name: '입력 버리고 닫기' }).count(), 0); await page.evaluate(() => { window.failDetail = false }); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click()
    await page.waitForFunction(() => document.querySelector('[data-lock]').textContent === 'false')
    const calls = await page.evaluate(() => window.calls); assert.deepEqual(calls[0], calls[1]); assert.equal(calls[0].command.kind, 'open_correction'); assert.equal(calls[0].command.unitId, 'unit-1'); assert.equal(calls[0].command.expectedVersion, 1)
    assert.equal(await page.evaluate(() => window.applied), 1); assert.equal(await page.evaluate(() => window.state.request.dueDate), '2026-10-31'); assert.equal(await page.evaluate(() => window.state.unit.correctionUntil), '2026-11-05')
  }, 'published')
  await test('무검토 제출 철회는 같은 요청으로 한 번만 처리하고 이력을 남긴 채 사유를 넣어 재제출한다', async () => {
    await page.evaluate(() => { const s = window.state; s.request.reviewMode = 'none'; s.request.reviewerMemberId = ''; s.submissions[0].reviewMode = 'none'; s.unit.effectiveSubmissionId = s.unit.currentSubmissionId })
    await openRequest(); await page.getByRole('button', { name: '제출 철회', exact: true }).click(); await page.getByLabel('철회 사유', { exact: true }).fill('잘못 올린 파일을 정정합니다')
    assert.equal(await page.getByRole('button', { name: '확인한 제출 철회 요청' }).isDisabled(), true); assert.equal(await page.evaluate(() => window.calls.length), 0)
    await page.getByRole('checkbox', { name: '대상과 처리 내용을 확인했습니다' }).check(); await page.evaluate(() => { window.mode = 'unknown' }); await page.getByRole('button', { name: '확인한 제출 철회 요청' }).click()
    await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).waitFor(); await remount(); await page.getByRole('button', { name: '이전 요청 그대로 다시 확인' }).click(); await page.waitForFunction(() => document.querySelector('[data-lock]').textContent === 'false')
    assert.equal(await page.evaluate(() => window.state.unit.currentSubmissionId), null); assert.equal(await page.evaluate(() => window.state.unit.effectiveSubmissionId), null); assert.equal(await page.evaluate(() => window.state.withdrawals.length), 1)
    assert.deepEqual(await page.evaluate(() => window.calls[0]), await page.evaluate(() => window.calls[1]))
    await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.getByLabel('재제출 사유', { exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: '저장한 파일 다시 제출' }).isDisabled(), true)
    await page.getByLabel('재제출 사유', { exact: true }).fill('철회 후 올바른 파일로 재제출'); await page.getByRole('button', { name: '저장한 파일 다시 제출' }).click(); await page.getByText(/2차 접수/).waitFor()
    assert.equal(await page.evaluate(() => window.state.submissions[1].previousSubmissionId), null); assert.equal(await page.evaluate(() => window.state.unit.effectiveSubmissionId), 'submission-2')
  }, 'review')
  await test('검토 중인 수정본을 철회해도 이전 완료본은 유지하며 완료본 직접 철회는 제공하지 않는다', async () => {
    await page.evaluate(() => { const s = window.state; s.reviews.push({ id: 'accepted-1', unitId: 'unit-1', submissionId: 'submission-1', reviewerMemberId: 'member-1', decision: 'accepted', note: '완료 확인', recordedAt: '2026-10-15T08:00:00Z' }); s.submissions.push({ ...structuredClone(s.submissions[0]), id: 'submission-2', revision: 2, previousSubmissionId: 'submission-1', correctionReason: '수정 제출' }); s.unit.currentSubmissionId = 'submission-2'; s.unit.effectiveSubmissionId = 'submission-1'; s.unit.version = 3 })
    await openRequest(); await page.getByText('새 제출의 검토가 끝나기 전에는 완료본 v1이 유지됩니다.').waitFor(); await page.getByRole('button', { name: '제출 철회', exact: true }).click(); await page.getByLabel('철회 사유', { exact: true }).fill('수정본 철회'); await page.getByRole('checkbox', { name: '대상과 처리 내용을 확인했습니다' }).check(); await page.getByRole('button', { name: '확인한 제출 철회 요청' }).click()
    await page.waitForFunction(() => document.querySelector('[data-lock]').textContent === 'false'); assert.equal(await page.evaluate(() => window.state.unit.currentSubmissionId), 'submission-1'); assert.equal(await page.evaluate(() => window.state.unit.effectiveSubmissionId), 'submission-1')
    assert.equal(await page.getByRole('button', { name: '제출 철회', exact: true }).count(), 0)
  }, 'review')
  await test('검토 중 새 제출판이 생기면 이전 의견을 새 제출에 자동 적용하지 않는다', async () => {
    await page.evaluate(() => window.setActor(1)); await openRequest(); await page.getByRole('button', { name: '제출물 검토' }).click(); await page.getByLabel('검토 의견', { exact: true }).fill('이전 제출에 관한 의견')
    await page.evaluate(() => { const s = window.state; s.submissions.push({ ...structuredClone(s.submissions[0]), id: 'submission-2', revision: 2, previousSubmissionId: 'submission-1' }); s.unit.currentSubmissionId = 'submission-2'; s.unit.version++; window.refresh() })
    await page.getByRole('region', { name: '수합 변경 충돌' }).waitFor(); assert.equal(await page.getByRole('button', { name: '최신 버전 확인 · 내 입력 유지' }).count(), 0); assert.equal(await page.getByRole('button', { name: '검토 완료', exact: true }).count(), 0)
    assert.match(await page.getByRole('region', { name: '수합 변경 충돌' }).innerText(), /이전 제출에 관한 의견/); assert.equal(await page.evaluate(() => window.calls.length), 0)
    await page.getByRole('button', { name: '내 변경 버리고 다시 열기' }).click(); await page.getByRole('button', { name: '제출물 검토' }).click(); assert.equal(await page.getByLabel('검토 의견', { exact: true }).inputValue(), '')
  }, 'review')
  await test('같은 제출의 상태판 충돌은 명시적 비교 뒤에만 최신 판으로 검토한다', async () => {
    await page.evaluate(() => window.setActor(1)); await openRequest(); await page.getByRole('button', { name: '제출물 검토' }).click(); await page.getByLabel('검토 의견', { exact: true }).fill('같은 원문 검토')
    await page.evaluate(() => { window.state.unit.version++; window.state.unit.correctionUntil = '2026-11-05'; window.refresh() }); await page.getByRole('button', { name: '최신 버전 확인 · 내 입력 유지' }).click(); await page.getByRole('button', { name: '검토 완료', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('[data-lock]').textContent === 'false'); const command = await page.evaluate(() => window.calls.at(-1).command)
    assert.equal(command.submissionId, 'submission-1'); assert.equal(command.expectedVersion, 2); assert.equal(command.note, '같은 원문 검토')
  }, 'review')
  await test('다른 창에서 이미 검토한 제출은 이전 의견을 유지해 다시 처리하지 않는다', async () => {
    await page.evaluate(() => window.setActor(1)); await openRequest(); await page.getByRole('button', { name: '제출물 검토' }).click(); await page.getByLabel('검토 의견', { exact: true }).fill('아직 보내지 않은 의견')
    await page.evaluate(() => { const s = window.state; s.reviews.push({ id: 'other-review', unitId: 'unit-1', submissionId: 'submission-1', reviewerMemberId: 'member-1', decision: 'accepted', note: '다른 창에서 처리', recordedAt: '2026-10-15T08:30:00Z' }); s.unit.effectiveSubmissionId = 'submission-1'; s.unit.version++; window.refresh() })
    await page.getByRole('region', { name: '수합 변경 충돌' }).waitFor(); assert.equal(await page.getByRole('button', { name: '최신 버전 확인 · 내 입력 유지' }).count(), 0); assert.equal(await page.evaluate(() => window.calls.length), 0)
    await page.getByRole('button', { name: '내 변경 버리고 다시 열기' }).click(); await page.waitForFunction(() => document.querySelector('[data-lock]').textContent === 'false'); assert.equal(await page.getByRole('button', { name: '제출물 검토' }).count(), 0)
  }, 'review')
  await test('철회 작성 중 새 제출판이 나타나면 확인했던 대상을 바꾸지 않고 작성을 멈춘다', async () => {
    await openRequest(); await page.getByRole('button', { name: '제출 철회', exact: true }).click(); await page.getByLabel('철회 사유', { exact: true }).fill('기존 제출 철회'); await page.getByRole('checkbox', { name: '대상과 처리 내용을 확인했습니다' }).check()
    await page.evaluate(() => { const s = window.state; s.submissions.push({ ...structuredClone(s.submissions[0]), id: 'submission-2', revision: 2, previousSubmissionId: 'submission-1' }); s.unit.currentSubmissionId = 'submission-2'; s.unit.version++; window.refresh() })
    await page.getByRole('region', { name: '수합 변경 충돌' }).waitFor(); assert.equal(await page.getByRole('button', { name: '최신 버전 확인 · 내 입력 유지' }).count(), 0); assert.equal(await page.getByRole('button', { name: '확인한 제출 철회 요청' }).isDisabled(), true); assert.equal(await page.evaluate(() => window.calls.length), 0)
  }, 'review')
  await test('정정 관리 권한 회수는 보관한 사유를 폐기하고 이동 잠금을 해제한다', async () => {
    await openRequest(); await page.getByRole('button', { name: '정정 기간 설정', exact: true }).click(); await page.getByLabel('정정 허용 사유', { exact: true }).fill('회수되어야 할 사유')
    await page.evaluate(() => { window.state.request.managerMemberId = 'member-4'; window.refresh() }); await page.getByText('현재 변경 권한을 확인할 수 없어 보관한 관리 입력을 버렸습니다.').waitFor()
    assert.equal(await page.getByRole('form', { name: '제출 관리' }).count(), 0); assert.equal(await page.locator('[data-lock]').innerText(), 'false'); assert.doesNotMatch(await page.locator('body').innerText(), /회수되어야 할 사유/)
  }, 'published')
  await test('공동 작성자는 초안을 저장할 수 있지만 최종 제출과 철회는 책임 교사에게만 보인다', async () => {
    await page.evaluate(() => { window.state.unit.members.push({ id: 'member-3', userId: 'user-3', name: '공동교사' }); window.setActor(3) }); await openRequest(); assert.equal(await page.getByRole('button', { name: '제출 철회', exact: true }).count(), 0)
    await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.getByRole('button', { name: '제출 초안 저장', exact: true }).click(); await page.waitForFunction(() => !document.querySelector('form[aria-label="제출 파일 작성"] fieldset').disabled)
    assert.equal(await page.getByRole('button', { name: /저장한 파일 .*제출/ }).count(), 0); assert.equal(await page.evaluate(() => window.calls.at(-1).command.kind), 'save_draft')
  }, 'review')
  await test('제출 단위 밖의 수합 관리자는 초안을 조회하지 않고 정정 기간만 관리한다', async () => {
    await page.evaluate(() => { window.state.request.managerMemberId = 'member-4'; window.setActor(4) }); await openRequest(); assert.equal(await page.getByRole('button', { name: '내 제출 파일 작성' }).count(), 0); assert.equal(await page.evaluate(() => window.draftCalls), 0)
    await page.getByRole('button', { name: '정정 기간 설정', exact: true }).click(); assert.equal(await page.evaluate(() => window.draftCalls), 0)
  }, 'review')
  await test('과거 제출 다운로드는 선택한 제출판을 전달하고 철회판은 내려받기 버튼을 제공하지 않는다', async () => {
    await page.evaluate(() => { const s = window.state; s.submissions.push({ ...structuredClone(s.submissions[0]), id: 'submission-2', revision: 2, previousSubmissionId: 'submission-1' }); s.unit.currentSubmissionId = 'submission-2'; s.unit.version++ })
    await openRequest(); await page.locator('summary').filter({ hasText: '제출 이력 · 2판' }).click(); const downloaded = page.waitForEvent('download'); await page.getByRole('button', { name: '제출 v1 제출.pdf 내려받기', exact: true }).click(); await downloaded
    assert.deepEqual(await page.evaluate(() => window.downloadParent), { kind: 'submission', requestId: 'request-1', unitId: 'unit-1', submissionId: 'submission-1' })
    await page.getByRole('button', { name: '제출 철회', exact: true }).click(); await page.getByLabel('철회 사유', { exact: true }).fill('새 제출 철회'); await page.getByRole('checkbox', { name: '대상과 처리 내용을 확인했습니다' }).check(); await page.getByRole('button', { name: '확인한 제출 철회 요청' }).click(); await page.waitForFunction(() => document.querySelector('[data-lock]').textContent === 'false')
    const history = page.locator('details.csh-details'); if (!(await history.evaluate(element => element.open))) await history.locator('summary').click()
    await page.getByRole('heading', { name: '제출 v2 · 철회됨', exact: true }).waitFor(); assert.equal(await page.getByRole('button', { name: '제출 v2 제출.pdf 내려받기', exact: true }).count(), 0)
    await page.setViewportSize({ width: 320, height: 740 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    if (output) await page.screenshot({ path: join(output, 'collection-management-history-320.png'), fullPage: true })
  }, 'review')
  await test('상세 조회만 실패해 관리 폼이 숨겨져도 미전송 입력은 버리고 나갈 수 있다', async () => {
    await openRequest(); await page.getByRole('button', { name: '제출 철회', exact: true }).click(); await page.getByLabel('철회 사유', { exact: true }).fill('아직 전송하지 않은 철회 사유')
    await page.evaluate(() => { window.failDetail = true }); await page.getByRole('button', { name: '새로고침', exact: true }).click(); await page.getByRole('button', { name: '입력 버리고 닫기', exact: true }).click()
    assert.equal(await page.locator('[data-lock]').innerText(), 'false'); assert.equal(await page.evaluate(() => window.calls.length), 0); await page.evaluate(() => { window.failDetail = false }); await openRequest(); assert.equal(await page.getByRole('form', { name: '제출 관리' }).count(), 0)
  }, 'review')
  await test('보완 응답판 철회로 현재 제출이 비어도 미완료 보완을 선택해 다시 제출할 수 있다', async () => {
    await page.evaluate(() => { const s = window.state; s.submissions.push({ ...structuredClone(s.submissions[0]), id: 'submission-2', revision: 2, previousSubmissionId: 'submission-1', correctionReason: '보완 응답' }); s.unit.currentSubmissionId = 'submission-2'; s.unit.version = 3; s.reviews.push({ id: 'review-1', unitId: 'unit-1', submissionId: 'submission-1', reviewerMemberId: 'member-1', decision: 'changes_requested', note: '근거 보완', recordedAt: '2026-10-15T08:00:00Z' }); s.supplements.push({ id: 'supplement-1', unitId: 'unit-1', submissionId: 'submission-1', dueDate: '2026-10-14', fulfilledSubmissionId: 'submission-2', fulfilledAt: '2026-10-15T08:00:00Z' }) })
    await openRequest(); await page.getByRole('button', { name: '제출 철회', exact: true }).click(); await page.getByLabel('철회 사유', { exact: true }).fill('보완 파일 교체'); await page.getByRole('checkbox', { name: '대상과 처리 내용을 확인했습니다' }).check(); await page.getByRole('button', { name: '확인한 제출 철회 요청' }).click(); await page.waitForFunction(() => document.querySelector('[data-lock]').textContent === 'false')
    assert.equal(await page.evaluate(() => window.state.unit.currentSubmissionId), null); assert.equal(await page.evaluate(() => window.state.supplements[0].fulfilledSubmissionId), null)
    await page.getByRole('button', { name: '내 제출 파일 작성' }).click(); await page.getByLabel('재제출 사유', { exact: true }).fill('보완 응답 다시 제출'); await page.getByLabel('응답할 보완 요청', { exact: true }).selectOption('supplement-1'); await page.getByRole('button', { name: '저장한 파일 다시 제출' }).click(); await page.getByText(/3차 접수/).waitFor()
    assert.equal(await page.evaluate(() => window.calls.at(-1).command.correctionRequestId), 'supplement-1'); assert.equal(await page.evaluate(() => window.state.supplements[0].fulfilledSubmissionId), 'submission-3')
  }, 'review')
  assert.deepEqual(errors, []); assert.deepEqual(external, [])
  if (output) writeFileSync(join(output, 'results.json'), JSON.stringify({ passed: results, pageErrors: errors, externalRequests: external }, null, 2))
  console.log('서버 문서 수합 브라우저 검사: ' + results.length + '개 통과')
} finally { await browser.close() }
