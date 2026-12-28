// 교사 첫 화면·기본표 안내·관리 메뉴는 실제 React/어댑터를 쓰고 서버 응답만 합성한다.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'
const contents=`
import {createRoot} from 'react-dom/client'; import {useState} from 'react';
import {TimetableWorkspace} from '../../apps/workhub/src/timetable/TimetableWorkspace';
import {createEditDrafts,EditDraftsProvider} from '../../apps/workhub/src/app/edit-drafts';
import {createPendingRequests,PendingRequestsProvider,recoveryScope} from '../../apps/workhub/src/app/pending-requests';
import roster from '../fixtures/teacher-roster/nine-classes.json';
const w=window as any; const member:any={id:'teacher',userId:'user',schoolId:'school',name:'시험 교사',role:'teacher',active:true,validFrom:'2026-01-01',validThrough:'2026-12-31',departmentIds:[],gradeIds:[],subjectIds:[]};
w.calls=[];w.manager=Boolean(w.initial?.manager);w.failManagement=Boolean(w.initial?.failManagement);const drafts=createEditDrafts(),pending=createPendingRequests();w.pending=pending;
if(w.initial?.route)drafts.bind(recoveryScope(member),'timetable-entry').save(w.initial.route,false);
if(w.initial?.pending)pending.put(recoveryScope(member),'timetableSetup',{key:'original-key',command:{kind:'space_save',spaceId:null,expectedVersion:null,input:{kind:'room',label:'보존한 교실',capacity:1}}});
const connection:any={info:()=>({memberships:[member],schools:[{id:'school'}],basisDate:'2026-11-16'}),getIdentity:async()=>({userId:'user',approved:true}),rpcVerified:async(name:string,args:any)=>{w.calls.push({name,args});const wrap=(contract:string,data:any)=>({contract,schoolId:'school',memberId:'teacher',data});
if(name==='workhub_timetable_readiness'){if(w.failManagement)throw Error('연결 실패');return wrap('timetable.v1',w.manager?{available:false,reason:'basis_missing'}:{available:false,reason:'not_allowed'})}
if(name==='workhub_timetable_operations_readiness')return wrap('timetable-operations.v1',{available:true});
if(name==='workhub_timetable_operations_get')return wrap('timetable-operations.v1',{asOf:new Date().toISOString(),timeZone:'Asia/Seoul',from:args.p_from,until:args.p_until,canPublish:false,canRequest:false,drafts:[],requests:[],publications:[],lessons:[]});
if(name==='workhub_teacher_roster_published'){
  if(w.initial?.failRoster)throw Error('연결 실패')
  const p=structuredClone(roster.plan),available=p.from<=args.p_date&&args.p_date<p.until
  if(w.initial?.weekend){
    p.slots.push({...p.slots[0],day:6,id:'sat'})
    p.lessons.find(l=>l.slotId==='slot_1_1'&&l.courseId==='course_123')!.slotId='sat'
  }
  return wrap('teacher-roster.v1',{date:args.p_date,timeZone:'Asia/Seoul',available:true,plans:available?[p]:[],myTeacherIds:available&&!w.initial?.unlinked?[p.teachers[0].id]:[]})
}
throw Error('이 시험의 미연결 조회 '+name)}};
function App(){const[revision,setRevision]=useState(0);w.refresh=()=>setRevision(x=>x+1);return <EditDraftsProvider store={drafts}><PendingRequestsProvider store={pending}><TimetableWorkspace connection={connection} member={member} date="2026-11-16" revision={revision}/></PendingRequestsProvider></EditDraftsProvider>};createRoot(document.getElementById('root')!).render(<App/>);`
const bundle=buildSync({stdin:{contents,loader:'tsx',resolveDir:fileURLToPath(new URL('.',import.meta.url))},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},logLevel:'silent'})
const browser=await launchBrowser(),page=await browser.newPage({viewport:{width:1280,height:1000}}),errors=[]
page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message))
await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<html lang="ko"><meta charset="utf-8"><div id="root"></div></html>'}))
async function start(initial={}){await page.goto('http://127.0.0.1:5285/teacher-entry');await page.evaluate(initial=>window.initial=initial,initial);await page.addScriptTag({content:bundle.outputFiles[0].text})}
const button=name=>page.getByRole('button',{name,exact:true})
const basicTable=page.getByRole('table',{name:'2026-11-16 기준 내 기본 주간표',exact:true})
const rosterDates=()=>page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_teacher_roster_published').map(c=>c.args.p_date))
let count=0
async function test(name,run){try{await run()}catch(error){console.error(await page.locator('body').innerText(),await page.evaluate(()=>window.calls));throw error};assert.deepEqual(errors,[]);count++;console.log('  ✓ '+name)}
try{
 await test('일반 교사에게 관리탭을 숨기고 날짜별 공개가 없으면 내 기본표를 바로 안내한다',async()=>{
  await start();const basic=page.getByRole('region',{name:'내 기본 시간표 참고',exact:true});await basicTable.waitFor()
  assert.deepEqual(await basicTable.getByRole('columnheader').allTextContents(),['교시','월','화','수','목','금'])
  assert.equal(await basicTable.getByRole('rowheader').count(),7)
  assert.equal(await basicTable.locator('td').count(),35)
  assert.equal(await basicTable.locator('td strong').count(),15)
  const monday=basicTable.getByRole('rowheader',{name:'1교시'}).locator('..').getByRole('cell').first()
  assert.match(await monday.innerText(),/교과 17\s*3-1/)
  assert.equal(await basicTable.getByRole('cell',{name:'기본 배정 없음'}).count(),17)
  assert.equal(await basicTable.getByRole('cell',{name:'기본 교시 없음'}).count(),3)
  assert.equal(await basicTable.getByRole('button').count(),0)
  assert.deepEqual(await rosterDates(),['2026-11-16'])
  assert.match(await basic.innerText(),/휴업·교환 등 날짜별 변경이 반영되지 않습니다/);
  await page.getByRole('heading',{name:'날짜별 미확정',exact:true}).waitFor();
  assert.equal(await page.locator('.ttboard-week, .ttboard-days, .ttops-publications').count(),0);
  assert.doesNotMatch(await basic.innerText(), /\d{1,2}:\d{2}/);
  assert.equal(await button('편성 관리').count(),0);assert.equal(await page.getByText('시간표 관리 도구',{exact:true}).count(),0);
  await button('다음 주').click();await basic.getByText('2026-11-23',{exact:true}).waitFor();await button('이 날짜의 기본 주간표 보기').click();
  await page.getByLabel('적용 기준일',{exact:true}).waitFor();assert.equal(await page.getByLabel('적용 기준일',{exact:true}).inputValue(),'2026-11-23');
  await page.locator('.rv-week article').first().waitFor();assert.match(await page.locator('.rv-week').innerText(), /\d+교시/);assert.doesNotMatch(await page.locator('.rv-week').innerText(), /\d{1,2}:\d{2}/);
 })
 await test('좁은 화면에서도 내 기본표의 교시·과목을 자르지 않고 빈 하루 목록을 중복해 보이지 않는다',async()=>{
  const viewport=page.viewportSize()
  try{
   await page.setViewportSize({width:320,height:820});await start()
   const basic=page.getByRole('region',{name:'내 기본 시간표 참고',exact:true})
   await basicTable.waitFor()
   assert.equal(await button('주간표').getAttribute('aria-pressed'),'true')
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
   assert.ok(await basicTable.evaluate(el=>el.scrollWidth<=el.parentElement.clientWidth+1))
   await page.setViewportSize({width:360,height:820})
   await button('하루 목록').click()
   await basic.locator('li').first().waitFor()
   assert.match(await basic.locator('.ttagenda-period').first().innerText(),/^\d+교시$/)
   assert.equal(await basicTable.count(),0)
   assert.equal(await page.locator('.ttboard-week, .ttboard-days').count(),0)
   assert.ok(await basic.locator('li').evaluateAll(rows=>rows.every(row=>row.scrollWidth<=row.clientWidth+1)))
   assert.deepEqual(await rosterDates(),['2026-11-16'])
   await button('다음 날').click();await basic.getByText('2026-11-17',{exact:true}).waitFor()
  }finally{await page.setViewportSize(viewport)}
 })
 await test('토요일 배치가 있을 때만 주말 열을 더하고 보기 전환으로 추가 자료를 조회하지 않는다',async()=>{
  await start({weekend:true})
  await basicTable.waitFor()
  assert.deepEqual(await basicTable.getByRole('columnheader').allTextContents(),['교시','월','화','수','목','금','토'])
  assert.match(await basicTable.locator('tbody tr').first().locator('td').last().innerText(),/교과 17\s*3-1/)
  await button('하루 목록').click()
  await page.locator('.ttagenda-basic li').first().waitFor()
  assert.equal(await page.locator('.ttagenda-basic li').count(),3)
  await button('주간표').click()
  await basicTable.waitFor()
  assert.deepEqual(await rosterDates(),['2026-11-16'])
 })
 await test('배정 미연결과 조회 실패는 빈 주간표로 오인하지 않고 복구할 때만 다시 보여 준다',async()=>{
  await start({unlinked:true})
  await page.getByText('이 날짜의 기본 시간표에 내 교사 배정이 연결되어 있지 않습니다.').waitFor()
  assert.equal(await basicTable.count(),0)
  await start({failRoster:true})
  await page.getByText(/기본 시간표를 확인하지 못했습니다/).waitFor()
  assert.equal(await basicTable.count(),0)
  await page.evaluate(()=>{window.initial.failRoster=false})
  await button('기본 시간표 다시 확인').click()
  await basicTable.waitFor()
  assert.deepEqual(await rosterDates(),['2026-11-16','2026-11-16'])
 })
 await test('교사의 오래된 관리탭 경로를 열지 않고 서버가 허용한 관리자에게만 관리탭을 보여준다',async()=>{
  await start({route:'editor'});await page.getByRole('region',{name:'내 기본 시간표 참고',exact:true}).waitFor();assert.equal(await button('편성 관리').count(),0);
  await page.evaluate(()=>{window.manager=true;window.refresh()});await button('편성 관리').waitFor();assert.equal(await page.getByText('시간표 관리 도구',{exact:true}).count(),1);
 })
 await test('관리 권한 조회가 실패하면 권한을 추정하지 않고 재확인만 제공한다',async()=>{
  await start({failManagement:true});await button('관리 도구 권한 다시 확인').waitFor();assert.equal(await button('편성 관리').count(),0);
  await page.evaluate(()=>{window.failManagement=false;window.manager=true});await button('관리 도구 권한 다시 확인').click();await button('편성 관리').waitFor();
 })
 await test('권한이 달라져도 미확정 편성 요청과 원번호 복구 입구를 없애지 않는다',async()=>{
  await start({pending:true});await button('편성 요청 결과 확인').waitFor();
  assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.getByText('시간표 관리 도구',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.calls.some(c=>/execute|save|mutate|publish_commit/.test(c.name))),false);
 })
 console.log('시간표 교사 첫 화면 '+count+'건 통과 · 운영 쓰기·유료 호출 0')
}finally{await browser.close()}
