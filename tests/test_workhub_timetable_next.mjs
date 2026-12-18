import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m = await loadBrowserModule(`
import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
export * from '../apps/workhub/src/timetable/operations-next-server';
export * from '../apps/workhub/src/timetable/operations-calendar';
export {canonical} from '../apps/workhub/src/services/scoped-rpc';
import {PublishedTimetableBoard} from '../apps/workhub/src/timetable/PublishedTimetableBoard';
import {SchoolDayChangePanel} from '../apps/workhub/src/timetable/SchoolDayChangePanel';
export const renderBoard=props=>renderToStaticMarkup(React.createElement(PublishedTimetableBoard,props));
export const renderSchoolDay=props=>renderToStaticMarkup(React.createElement(SchoolDayChangePanel,props));
`)
const copy = value => structuredClone(value), hash = value => createHash('sha256').update(m.canonical(value)).digest('hex')
const now = Date.parse('2026-10-16T00:00:00.000Z'), a = {id:'m',name:'교사 갑'}, b = {id:'other',name:'교사 을'}
const time = day => ({startsAt:`2026-10-${day}T00:00:00.000Z`,endsAt:`2026-10-${day}T00:45:00.000Z`})
const lesson = (id, teacher, day) => ({id,version:1,label:id==='one'?'국어':'수학',time:time(day),teachers:[teacher],groupNames:['1학년 1반'],roomNames:['본관'],state:'scheduled',canRequest:teacher.id==='m',allowedTargets:[time(19),time(20),time(21)]})
const view = {asOf:new Date(now).toISOString(),timeZone:'Asia/Seoul',from:'2026-10-16',until:'2026-11-13',canPublish:true,canRequest:true,drafts:[{id:'draft',version:1,title:'학기 초안'}],lessons:[lesson('one',a,19),lesson('two',b,20)],requests:[],publications:[]}
const refs = {asOf:view.asOf,from:view.from,until:view.until,lessons:view.lessons.map(l=>({lessonId:l.id,version:l.version,groups:[{id:'g',name:l.groupNames[0]}],rooms:[{id:'r',name:'본관'}]}))}
const member={id:'m',schoolId:'s',userId:'u',name:'교사 갑',role:'teacher',active:true,validFrom:'2026-01-01',validThrough:'2027-12-31',departmentIds:[],gradeIds:[],subjectIds:[]}
const input={lessonId:'one',expectedVersion:1,reason:'연수 참석',from:view.from,until:view.until}
const swap={kind:'swap',lessonId:'one',expectedVersion:1,otherLessonId:'two',otherExpectedVersion:1,reason:input.reason}
const preview={previewId:'p',previewHash:'a'.repeat(64),createdAt:view.asOf,expiresAt:new Date(now+600000).toISOString(),input:swap,complete:true,changes:[{before:copy(view.lessons[0]),after:{...copy(view.lessons[0]),version:2,time:time(20)}},{before:copy(view.lessons[1]),after:{...copy(view.lessons[1]),version:2,time:time(19)}}],participants:[a,b],blockers:[]}
const recommendation={input,sourceAsOf:view.asOf,coverage:{from:input.from,until:input.until,complete:true},status:'candidates',explanations:[],candidates:[{id:'c',explanation:'두 수업만 교환합니다.',input:swap,preview}]}
let n=0
async function check(name,run){await run();n++;console.log('  ✓ '+name)}
await check('홈 수업은 지금·다음을 먼저 표시하고 지난 시각과 취소·실시를 구분한다',()=>{
 const items=['performed','scheduled','cancelled','scheduled','scheduled'].map((state,id)=>({state,id,startsAt:new Date(now+id*3600000).toISOString(),endsAt:new Date(now+id*3600000+2700000).toISOString()}))
 const during=m.homeLessonPreview(items,now+3600000)
 assert.deepEqual(during,{visible:[items[1],items[3]],current:1,next:3,remaining:3,cancelled:1})
 const gap=m.homeLessonPreview(items,now+3600000+2700000)
 assert.equal(gap.current,undefined);assert.equal(gap.next,3);assert.equal(gap.remaining,2)
 const past=m.homeLessonPreview(items,now+86400000)
 assert.equal(past.remaining,0);assert.equal(past.next,undefined);assert.equal(past.visible[1].state,'scheduled')
 const allOff=m.homeLessonPreview([items[0],items[2]],now)
 assert.equal(allOff.remaining,0);assert.equal(allOff.cancelled,1);assert.equal(allOff.current,undefined)
})
const invalid=fn=>assert.throws(fn,error=>error.code==='INVALID_RESPONSE')
await check('학급·공간 참조는 원래 수업 판과 이름을 모두 대조한다',()=>assert.deepEqual(m.parseOperationReferences(refs,view),refs))
for(const [name,modify] of [
 ['이전 조회 지문',v=>v.asOf='2026-10-15T00:00:00.000Z'],['다른 조회 범위',v=>v.from='2026-10-15'],['누락 수업',v=>v.lessons.pop()],['중복 수업',v=>v.lessons[1]=copy(v.lessons[0])],['다른 판',v=>v.lessons[0].version=2],['이름 불일치',v=>v.lessons[0].groups[0].name='다른 반'],['같은 ID 다른 이름',v=>{v.lessons[1].groups[0].name='다른 반';}],['추가 권한 필드',v=>v.studentIds=['private']],
]) await check('참조 거부: '+name,()=>{const raw=copy(refs);modify(raw);invalid(()=>m.parseOperationReferences(raw,view))})
await check('동명 학급은 다른 ID로 보존한다',()=>{const raw=copy(refs);raw.lessons[1].groups[0].id='second-g';assert.equal(m.parseOperationReferences(raw,view).lessons[1].groups[0].id,'second-g')})
await check('추천은 원본 수업·판·사유와 변경 전체를 일치시켜 받는다',()=>assert.deepEqual(m.parseExchangeRecommendations(recommendation,input,view,now),recommendation))
for(const [name,modify] of [
 ['다른 원본',v=>v.candidates[0].input.lessonId='two'],['사유 변조',v=>v.candidates[0].input.reason='임의 사유'],['부분 범위',v=>v.coverage.complete=false],['현재판 변경',v=>v.candidates[0].preview.changes[0].before.version=2],['막힌 후보',v=>v.candidates[0].preview.blockers=[{code:'BUSY',message:'충돌',lessonIds:['one']}]],['후보 중복',v=>v.candidates.push({...copy(v.candidates[0]),id:'other-c'})],['잘못된 상태',v=>v.status='none_found'],['기한 만료',v=>v.candidates[0].preview.expiresAt=view.asOf],['다른 조회',v=>v.sourceAsOf='2026-10-15T00:00:00.000Z'],['추가 AI 자동전송',v=>v.autoSubmit=true],
]) await check('추천 거부: '+name,()=>{const raw=copy(recommendation);modify(raw);invalid(()=>m.parseExchangeRecommendations(raw,input,view,now))})
await check('시간 제한과 후보 없음은 불가능 판정으로 바꾸지 않는다',()=>{for(const status of ['none_found','search_limited']){const result=m.parseExchangeRecommendations({...copy(recommendation),status,candidates:[],explanations:['이 범위에서 찾지 못했습니다.']},input,view,now);assert.equal(result.status,status)}})
const pubInput={draftId:'draft',draftVersion:1,from:'2026-10-19',until:'2026-10-25'}, changes=copy(preview.changes)
const unsigned={previewId:'pub',previewHash:'b'.repeat(64),input:pubInput,timeZone:'Asia/Seoul',createdAt:view.asOf,expiresAt:new Date(now+600000).toISOString(),basisFingerprint:'c'.repeat(64),totalChanges:2,pageSize:200,pageHashes:[hash(changes)],blockerCount:0,complete:true,preserved:{pastRecords:true,outsideRange:true,existingChanges:'retained'}}
const manifest={...unsigned,manifestHash:hash(unsigned)}
await check('전체 목록 지문과 페이지 지문을 각각 검증한다',async()=>{const parsed=await m.parsePublicationManifest(manifest,pubInput,now);const page={previewId:'pub',manifestHash:manifest.manifestHash,index:0,pageHash:manifest.pageHashes[0],changes};assert.deepEqual(await m.parsePublicationPage(page,parsed,0),page)})
for(const [name,modify] of [
 ['전체 건수 변조',v=>v.totalChanges=1],['페이지 누락',v=>v.pageHashes.pop()],['중복 페이지',v=>v.pageHashes[1]=v.pageHashes[0]],['전체가 아닌 목록',v=>v.complete=false],['과거기록 보존 누락',v=>v.preserved.pastRecords=false],['기준지문 변경',v=>v.basisFingerprint='d'.repeat(64)],['기한 만료',v=>v.expiresAt=view.asOf],
]) await check('manifest 거부: '+name,async()=>{const raw=copy(manifest);modify(raw);await assert.rejects(()=>m.parsePublicationManifest(raw,pubInput,now),e=>e.code==='INVALID_RESPONSE')})
for(const [name,modify] of [['다른 목록',v=>v.manifestHash='e'.repeat(64)],['다른 페이지',v=>v.index=1],['페이지 내용 변조',v=>v.changes[0].after.label='변조'],['빈 상세',v=>v.changes=[]]]) await check('상세 거부: '+name,async()=>{const page={previewId:'pub',manifestHash:manifest.manifestHash,index:0,pageHash:manifest.pageHashes[0],changes:copy(changes)};modify(page);await assert.rejects(()=>m.parsePublicationPage(page,manifest,0),e=>e.code==='INVALID_RESPONSE')})
await check('해시를 다시 만든 잘못된 적용 범위도 거부한다',async()=>{const changed=copy(changes[0]);changed.after.time=time(26);const page={previewId:'pub',manifestHash:manifest.manifestHash,index:0,pageHash:hash([changed]),changes:[changed]};await assert.rejects(()=>m.parsePublicationPage(page,{...manifest,pageHashes:[page.pageHash,...manifest.pageHashes.slice(1)]},0),e=>e.code==='INVALID_RESPONSE')})
await check('13,001회차는 전체 행을 응답에 싣지 않고 200행 페이지와 마지막 1행을 검증한다',async()=>{const pages=Array.from({length:66},(_,page)=>Array.from({length:Math.min(200,13001-page*200)},(_,index)=>({before:null,after:{...copy(view.lessons[0]),id:'bulk-'+(page*200+index),version:1}})));const raw={...unsigned,totalChanges:13001,pageSize:200,pageHashes:pages.map(hash)};const total=await m.parsePublicationManifest({...raw,manifestHash:hash(raw)},pubInput,now);assert.equal(total.pageHashes.length,66);for(const index of [0,65]){const received=await m.parsePublicationPage({previewId:total.previewId,manifestHash:total.manifestHash,index,pageHash:total.pageHashes[index],changes:pages[index]},total,index);assert.equal(received.changes.length,index===0?200:1)}assert.ok(JSON.stringify(total).length<6000)})
const dayInput={kind:'closure',date:'2026-10-19',groupIds:['g'],reason:'학사 행사',bells:[]}
await check('휴업 초안은 실제 일정 미변경을 응답으로 고정한다',()=>{const raw={input:dayInput,sourceAsOf:view.asOf,previewId:'day',previewHash:'a'.repeat(64),expiresAt:preview.expiresAt,complete:true,affectedLessons:[{lessonId:'one',version:1}],blockers:[],pendingRequests:0,changesActualSchedule:false};assert.deepEqual(m.parseSchoolDayPreview(raw,dayInput,view,refs,now),raw);invalid(()=>m.parseSchoolDayPreview({...raw,changesActualSchedule:true},dayInput,view,refs,now));invalid(()=>m.parseSchoolDayPreview({...raw,affectedLessons:[{lessonId:'two',version:1}]},dayInput,view,refs,now))})
await check('학사 영향 complete 표기만으로 빠진 수업을 수용하지 않는다',()=>{const raw={input:dayInput,sourceAsOf:view.asOf,previewId:'day',previewHash:'a'.repeat(64),expiresAt:preview.expiresAt,complete:true,affectedLessons:[],blockers:[],pendingRequests:0,changesActualSchedule:false};invalid(()=>m.parseSchoolDayPreview(raw,dayInput,view,refs,now))})
await check('특별일과는 중복 교시·겹친 시각·빈 시간표를 거부한다',()=>{const input={...dayInput,kind:'special_bells',bells:[{periodId:'p1',time:time(19)}]};assert.equal(m.parseSchoolDayInput(input).bells.length,1);for(const bells of [[],[...input.bells,...input.bells],[...input.bells,{periodId:'p2',time:time(19)}]])assert.throws(()=>m.parseSchoolDayInput({...input,bells}),e=>e.code==='INVALID_INPUT')})
await check('수업 일정 projection은 원본 ID·판·현지시각·취소상태를 보존한다',()=>{const before=copy(view), result=m.projectTimetableCalendar({...view,lessons:[...view.lessons,{...copy(view.lessons[0]),id:'cancelled',state:'cancelled'}]},'m');assert.equal(result.length,2);assert.equal(result[0].sourceModule,'timetable');assert.equal(result[0].readOnly,true);assert.equal(result.find(i=>i.lessonId==='one').startTime,'09:00');assert.equal(result.find(i=>i.lessonId==='cancelled').state,'cancelled');assert.deepEqual(view,before);assert.deepEqual(m.projectTimetableCalendar(view,'unknown'),[])})
await check('주간 날짜는 연말·윤년·일요일을 정확히 처리한다',()=>{assert.equal(m.timetableWeekStart('2026-10-18'),'2026-10-12');assert.equal(m.timetableDateOffset('2028-02-28',1),'2028-02-29');assert.equal(m.timetableDateOffset('2026-12-31',1),'2027-01-01');assert.throws(()=>m.timetableWeekStart('2026-02-30'))})
await check('보드 SSR은 내 수업 기본값과 실제 주간표·모바일 목록·클릭 선택을 제공한다',()=>{const html=m.renderBoard({view,memberId:'m',date:'2026-10-19',locked:false,references:refs,onRequest:()=>{},onRangeChange:()=>{}});for(const value of ['주간 시간표','하루 목록','순서','내 시간표','학급으로 보기','국어'])assert.ok(html.includes(value),value);assert.ok(!html.includes('<strong>수학</strong>'));assert.doesNotMatch(html,/09:00|09:45/);assert.match(html,/<table>/);assert.match(html,/scope="row"/);assert.match(html,/aria-pressed="false"/);assert.match(html,/교사·학급·날짜 선택/)})
await check('학급 식별정보 미연결은 동명 학급을 추정해 묶지 않는다',()=>{const html=m.renderBoard({view,memberId:'m',date:'2026-10-19',locked:false,onRequest:()=>{},onRangeChange:()=>{}});assert.match(html,/<select aria-label="학급으로 보기" disabled/);assert.match(html,/같은 이름의 학급을 임의로 합치지 않습니다/)})
await check('보존된 학급 필터를 확인할 수 없으면 빈 시간표로 오해시키지 않는다',()=>{const html=m.renderBoard({view,memberId:'m',date:'2026-10-19',initialFilter:{teacher:'',group:'g'},locked:false,onRequest:()=>{},onRangeChange:()=>{}});assert.match(html,/선택한 학급의 연결을 다시 확인/);assert.doesNotMatch(html,/이 주에 확인할 수 있는 수업이 없습니다|<table>/)})
await check('학교 전체 1,000수업은 조용히 자르거나 천 개 버튼으로 펼치지 않는다',()=>{const large={...view,lessons:Array.from({length:1000},(_,index)=>({...copy(view.lessons[0]),id:'large-'+index}))};const html=m.renderBoard({view:large,memberId:'m',date:'2026-10-19',locked:false,onRequest:()=>{},onRangeChange:()=>{}});assert.match(html,/수업 1,000건/);assert.match(html,/일부 수업만 표시하지 않습니다/);assert.doesNotMatch(html,/<table>|class="ttboard-lesson /)})
await check('학사 변경 서버가 없으면 준비 상태만 보이고 반영 버튼은 없다',()=>{const html=m.renderSchoolDay({member,view,locked:false,onDirtyChange:()=>{}});assert.match(html,/학사 변경 서버 연결을 준비 중/);assert.doesNotMatch(html,/승인하고 반영|변경 완료/)})
await check('추천 어댑터는 직접 전송 없이 읽기 전용 RPC만 보낸다',async()=>{const calls=[];const live=copy(view);live.asOf=new Date().toISOString();live.lessons=live.lessons.map((l,i)=>({...l,time:{startsAt:new Date(Date.now()+86400000*(i+1)).toISOString(),endsAt:new Date(Date.now()+86400000*(i+1)+2700000).toISOString()}}));const conn={info:()=>({memberships:[member],schools:[{id:'s'}],basisDate:'2026-10-16'}),getIdentity:async()=>({userId:'u',approved:true}),rpcVerified:async(name,args)=>{calls.push({name,args});return{contract:'timetable-operations.next.v1',schoolId:'s',memberId:'m',data:{input:args.p_input,sourceAsOf:live.asOf,coverage:{from:input.from,until:input.until,complete:true},status:'search_limited',explanations:['확인 범위에서 찾지 못했습니다.'],candidates:[]}}}};const service=m.createTimetableOperationsExtensions(conn);await service.recommendations('m',input,live);assert.equal(calls.length,1);assert.equal(calls[0].name,'workhub_timetable_operations_recommend');assert.ok(!Object.hasOwn(calls[0].args,'p_request_key'));await assert.rejects(async()=>service.recommendations('m',input,{...live,canRequest:false}),e=>e.code==='FORBIDDEN');assert.equal(calls.length,1)})
await check('명세 pageSize는 200 고정이며 해시를 다시 만든 1·199·201도 거부한다', async () => {
  for (const pageSize of [1, 199, 201]) {
    const content = { ...unsigned, pageSize, pageHashes: pageSize === 1 ? changes.map(change => hash([change])) : [hash(changes)] }
    await assert.rejects(() => m.parsePublicationManifest({ ...content, manifestHash: hash(content) }, pubInput, now), e => e.code === 'INVALID_RESPONSE')
  }
})
await check('실제 어댑터는 범위 거절과 손상·위조된 명세 응답을 구분하고 쓰기를 보내지 않는다', async () => {
  const calls = [], live = { ...unsigned, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600000).toISOString() }
  let raw = { contract: 'timetable-operations.next.v1', schoolId: 's', memberId: 'm', error: { code: 'INVALID_INPUT' } }
  const connection = { info: () => ({ memberships: [member], schools: [{ id: 's' }], basisDate: '2026-10-16' }), getIdentity: async () => ({ userId: 'u', approved: true }), rpcVerified: async (name, args) => { calls.push({ name, args }); return raw } }
  const service = m.createTimetableOperationsExtensions(connection)
  await assert.rejects(() => service.publicationManifest('m', pubInput), e => e.code === 'INVALID_INPUT')
  for (const patch of [{ totalChanges: 100001 }, { pageSize: 1 }, { manifestHash: 'f'.repeat(64) }, { complete: false }]) {
    const content = { ...live, ...patch }, data = { ...content, manifestHash: hash(content), ...('manifestHash' in patch ? { manifestHash: patch.manifestHash } : {}) }
    raw = { contract: 'timetable-operations.next.v1', schoolId: 's', memberId: 'm', data }
    await assert.rejects(() => service.publicationManifest('m', pubInput), e => e.code === 'INVALID_RESPONSE')
  }
  raw = { contract: 'timetable-operations.next.v1', schoolId: 'other', memberId: 'm', error: { code: 'INVALID_INPUT' } }
  await assert.rejects(() => service.publicationManifest('m', pubInput), e => e.code === 'INVALID_RESPONSE')
  raw = { contract: 'timetable-operations.next.v1', schoolId: 's', memberId: 'm', error: { code: 'INVALID_INPUT', admin: true } }
  await assert.rejects(() => service.publicationManifest('m', pubInput), e => e.code === 'INVALID_RESPONSE')
  assert.equal(calls.length, 7); assert.ok(calls.every(call => call.name === 'workhub_timetable_operations_publish_manifest' && !Object.hasOwn(call.args, 'p_request_key')))
})
console.log(`시간표 운영 확장·주간표 검사: ${n}개 통과`)
