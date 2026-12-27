import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchBrowser } from './launch-browser.mjs'
const bundle=buildSync({stdin:{contents:`
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import{TimetableWorkspacePanel}from'./apps/workhub/src/timetable/TimetableWorkspace';
import{createTimetableServer}from'./apps/workhub/src/timetable/server';
import{timetablePracticeSnapshot}from'./apps/workhub/src/timetable/sample';
import{startTimetableSolve}from'./apps/workhub/src/timetable/worker-client';
import{browserReviewer,readBrowserCandidates}from'./packages/timetable/src/browser-portfolio';
import{solveTimetable}from'./packages/timetable/src/solver';
import{validatePlacements}from'./packages/timetable/src/validate';
import{EditDraftsProvider,createEditDrafts}from'./apps/workhub/src/app/edit-drafts';
import{PendingRequestsProvider,createPendingRequests}from'./apps/workhub/src/app/pending-requests';
const member={id:'m',schoolId:'s',userId:'u',name:'합성교사',role:'teacher',active:true,validFrom:'2026-01-01',validThrough:'2026-12-31',departmentIds:[],gradeIds:[],subjectIds:[]};
window.calls=[];window.failRead=false;window.failOnce=false;window.recoverDenied=false;window.saved=0;window.pending=createPendingRequests();window.drafts=createEditDrafts();window.snapshot=timetablePracticeSnapshot('2026-10-16');window.snapshot.basis.schoolId='s';window.snapshot.canSave=true;window.snapshot.lessons=[{id:'actual-lesson',version:1,date:'2026-10-15',startMinute:540,endMinute:585,label:'합성 공개 수업',teacherNames:['합성교사'],classNames:['합성 1반'],roomNames:['합성 교실'],status:'changed'}];window.receipts={};
const envelope=data=>({contract:'timetable.v1',schoolId:'s',memberId:'m',data}),failure=code=>({contract:'timetable.v1',schoolId:'s',memberId:'m',error:{code}});
const connection={info:()=>({memberships:[member],schools:[{id:'s'}],basisDate:'2026-10-16'}),getIdentity:async()=>({userId:'u',approved:true}),rpcVerified:async(name,args)=>{window.calls.push({name,args:structuredClone(args)});if(name.endsWith('_readiness')){if(window.mode==='missing')throw {code:'QUERY_FAILED'};return envelope(window.mode==='notready'?{available:false,reason:'not_installed'}:{available:true})};if(name.endsWith('_get')){if(window.failRead)throw {code:'QUERY_FAILED'};return envelope(structuredClone(window.snapshot))};if(name.endsWith('_save_draft')){if(args.p_recover_only){if(window.recoverDenied)return failure('FORBIDDEN');return window.receipts[args.p_request_key]?envelope(window.receipts[args.p_request_key]):failure('NOT_FOUND')};if(!window.receipts[args.p_request_key]){window.saved++;window.receipts[args.p_request_key]={requestKey:args.p_request_key,draftId:'saved-'+window.saved,version:1,basisRevision:args.p_input.basisRevision}};if(window.failOnce){window.failOnce=false;throw {code:'QUERY_FAILED'}};return envelope(window.receipts[args.p_request_key])};throw Error('unexpected rpc')}};
const runSolver=(basis,options)=>{
  window.lastBasis=structuredClone(basis);
  window.requestedPortfolio=options?.portfolio;
  if(window.realWorker){
    const task=startTimetableSolve(basis,options);
    window.task=task;return task;
  }
  window.lastResult=solveTimetable(basis);
  if(window.loadSlots&&options?.portfolio){
    const [first,...others]=window.loadSlots.map(order=>basis.lessons.map((l,i)=>({lessonId:l.id,slotId:order[i]})));
    const candidates=readBrowserCandidates(basis,first,others);
    if(!candidates)throw Error('합성 연속 수업 후보 검증 실패');
    return {promise:Promise.resolve({...window.lastResult,placements:first}),candidates,cancel(){}};
  }
  if(window.badResult)window.lastResult={...window.lastResult,status:'infeasible',stats:{...window.lastResult.stats,exhausted:false}};
  const task={promise:Promise.resolve(window.lastResult),cancel(){}};
  if(window.singlePreview&&options?.portfolio){task.singlePreview=true;return task}
  if(window.candidateCount&&options?.portfolio){
    const review=browserReviewer(basis);
    task.candidates=Array.from({length:window.candidateCount},(_,index)=>{
      const placements=window.lastResult.placements.map(p=>{
        const slot=basis.slots.findIndex(s=>s.id===p.slotId);
        return {...p,slotId:basis.slots[(slot+3*index)%basis.slots.length].id};
      });
      return review(placements).candidate;
    });
    if(window.corrupt)task.candidates.at(-1).placements.pop();
    if(window.hold)task.promise=new Promise(resolve=>window.resume=()=>resolve(window.lastResult));
  }
  return task;
};
window.validMove=(lessonId)=>window.lastBasis.slots.find(slot=>slot.id!==window.lastResult.placements.find(p=>p.lessonId===lessonId)?.slotId&&validatePlacements(window.lastBasis,window.lastResult.placements.map(p=>p.lessonId===lessonId?{lessonId,slotId:slot.id}:p)).valid)?.id;
function Harness(){const[revision,refresh]=useState(0),[server]=useState(()=>createTimetableServer(connection));window.refresh=()=>refresh(x=>x+1);return <EditDraftsProvider store={window.drafts}><PendingRequestsProvider store={window.pending}><TimetableWorkspacePanel server={server} member={member} date="2026-10-16" revision={revision} runSolver={runSolver} onNavigationLockChange={value=>window.locked=value}/></PendingRequestsProvider></EditDraftsProvider>};window.mount=(clear=false)=>{if(clear)window.drafts=createEditDrafts();window.root=createRoot(document.getElementById('root'));window.root.render(<Harness/>)};window.mount();
`,loader:'tsx',resolveDir:fileURLToPath(new URL('../../',import.meta.url))},bundle:true,format:'iife',write:false,jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.url':'"http://127.0.0.1:5179/worker-client.ts"','import.meta.env':'{}','process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const fontData=readFileSync(new URL('../../apps/workhub/src/assets/fonts/PretendardVariable.woff2',import.meta.url)).toString('base64')
const html=`<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:Pretendard;src:url(data:font/woff2;base64,${fontData}) format('woff2');font-weight:45 920;font-display:swap}body{font-family:Pretendard,sans-serif;margin:0;padding:16px}*{box-sizing:border-box}</style><div id="root"></div></html>`
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage(),passed=[],errors=[],external=[]
page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:5179/'))external.push(r.url())});page.setDefaultTimeout(10000)
await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:html}))
async function start(mode='ready'){await page.goto('http://127.0.0.1:5179/timetable');await page.evaluate(value=>window.mode=value,mode);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.evaluate(()=>document.fonts.ready);await page.getByRole('heading',{name:'시간표',exact:true}).waitFor();if(mode==='ready')await page.getByText('합성 공개 수업',{exact:false}).waitFor()}
async function check(name,run,mode='ready'){await start(mode);await run();passed.push(name);console.log('  ✓ '+name)}
async function design(){await page.getByRole('button',{name:'시간표 만들기',exact:true}).click()}
async function compose(){await design();await page.getByRole('button',{name:/배치·비교/}).click();await page.getByRole('button',{name:'배치 만들기',exact:true}).click();await page.getByText('전체 필수 조건 검사 통과 · 교사·학생 집단·공간·시수 확인',{exact:true}).waitFor()}
async function saveReady(){await compose();await page.getByRole('button',{name:'초안 저장·공개 검토',exact:true}).click();await page.getByLabel('초안 이름',{exact:true}).fill('보존할 합성 시간표')}
try {
await check('미설치 RPC 오류도 가짜 시간표 없이 명시적인 편성 연습으로 이어진다',async()=>{await page.getByRole('heading',{name:'시간표 연결을 다시 확인해 주세요',exact:true}).waitFor();assert.equal(await page.locator('table').count(),0);assert.equal(await page.getByText('예시 교사 가',{exact:true}).count(),0);await page.getByRole('button',{name:'예시로 편성 연습',exact:true}).click();await page.getByText('가상 자료로 편성 연습 중',{exact:true}).waitFor();await page.getByRole('button',{name:/배치·비교/}).click();await page.getByRole('button',{name:'배치 만들기',exact:true}).click();await page.getByText('전체 필수 조건 검사 통과 · 교사·학생 집단·공간·시수 확인',{exact:true}).waitFor();await page.getByRole('button',{name:'초안 저장·공개 검토'}).click();assert.equal(await page.getByRole('button',{name:'새 초안으로 서버에 저장'}).count(),0);assert.equal(await page.evaluate(()=>window.saved),0)},'missing')
await check('내 수업은 날짜와 변경 상태만 보여 주고 실제 시각은 숨긴다',async()=>{assert.match(await page.locator('body').innerText(),/2026-10-15/);assert.doesNotMatch(await page.locator('.timetable-day-list').innerText(),/09:00|09:45/);await page.getByText('변경됨',{exact:true}).waitFor();assert.equal(await page.locator('table').count(),0);assert.equal(await page.getByRole('button',{name:'수업 교환 신청',exact:true}).count(),0)})
await check('필수 조건은 추가 전에 검사하고 중복 고정 조건을 거부한다',async()=>{await design();await page.getByRole('button',{name:/조건 정리$/}).click();await page.getByLabel('조건 수업',{exact:true}).selectOption('practice-lesson-a1');await page.getByLabel('조건 시간',{exact:true}).selectOption('practice-1-1');await page.getByRole('button',{name:'조건 추가',exact:true}).click();await page.getByRole('heading',{name:'반드시 이 시간에 · 1건',exact:true}).waitFor();await page.getByLabel('조건 수업',{exact:true}).selectOption('practice-lesson-a1');await page.getByLabel('조건 시간',{exact:true}).selectOption('practice-1-2');await page.getByRole('button',{name:'조건 추가',exact:true}).click();await page.getByText('같은 수업을 두 번 고정할 수 없습니다.',{exact:false}).waitFor();assert.equal(await page.getByRole('heading',{name:'반드시 이 시간에 · 2건',exact:true}).count(),0)})
await check('학교 확정 조건은 담당자 조건 목록에서도 삭제할 수 없다',async()=>{await page.evaluate(()=>{window.snapshot.basis.fixed=[{lessonId:'practice-lesson-a1',slotId:'practice-1-1'}];window.snapshot.basis.revision=2;window.snapshot.basis.sourceFingerprint='b'.repeat(64);window.refresh()});await design();await page.getByRole('button',{name:'기존 초안 입력 버리고 새 기준으로 시작',exact:true}).click();await page.getByRole('button',{name:/조건 정리$/}).click();await page.getByText('학교가 확정한 조건',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:/조건 삭제/}).first().isDisabled(),true)})
await check('키보드로 수업을 골라 이동하고 충돌은 반영 전에 차단한다',async()=>{await compose();await page.getByLabel('표에서 볼 대상',{exact:true}).selectOption('');const before=await page.evaluate(()=>window.lastResult.placements);const from=before.find(p=>p.lessonId==='practice-lesson-a2'),other=before.find(p=>p.lessonId==='practice-lesson-a1');const button=page.getByRole('button',{name:/^예시 1반 과학 2회 · .*이동할 수업 선택$/});await button.focus();await page.keyboard.press('Enter');await page.getByLabel('이동할 시간',{exact:true}).selectOption(other.slotId);assert.equal(await page.getByRole('button',{name:'검사한 위치로 이동',exact:true}).isDisabled(),true);await page.getByText('예시 교사 가: 실제 시각이 겹치거나 수용 한도를 넘었습니다.',{exact:false}).waitFor();const valid=await page.evaluate(()=>window.validMove('practice-lesson-a2'));assert.ok(valid);await page.getByLabel('이동할 시간',{exact:true}).selectOption(valid);await page.getByRole('button',{name:'검사한 위치로 이동',exact:true}).click();await page.getByText('이동 후 전체 배치를 다시 검사했습니다. 이전 배치는 되돌릴 수 있습니다.',{exact:true}).waitFor();await page.getByRole('button',{name:'직전 배치로 되돌리기',exact:true}).click();const slot=await page.evaluate(slotId=>window.snapshot.basis.slots.find(s=>s.id===slotId),from.slotId);assert.match(await button.getAttribute('aria-label'),new RegExp(slot.label));assert.equal(await page.evaluate(()=>window.saved),0)})
await check('조건을 바꾸면 기존 배치를 저장하지 못하고 다시 계산한다',async()=>{await compose();await page.getByRole('button',{name:/조건 정리$/}).click();await page.getByLabel('조건 종류',{exact:true}).selectOption('preferences');await page.getByLabel('조건 수업',{exact:true}).selectOption('practice-lesson-a1');await page.getByLabel('조건 시간',{exact:true}).selectOption('practice-1-1');await page.getByLabel('피하고 싶은 정도',{exact:true}).fill('3');await page.getByRole('button',{name:'조건 추가',exact:true}).click();await page.getByRole('button',{name:/배치·비교/}).click();assert.equal(await page.locator('table').count(),0);await page.getByRole('button',{name:'공개 검토',exact:true}).click();assert.equal(await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).isDisabled(),true)})
await check('아직 추가하지 않은 조건을 무시하고 계산·저장하지 않으며 저장한 같은 초안은 다시 만들지 않는다',async()=>{await saveReady();await page.getByRole('button',{name:/조건 정리$/}).click();await page.getByLabel('조건 수업',{exact:true}).selectOption('practice-lesson-a1');await page.getByRole('button',{name:/배치·비교/}).click();assert.equal(await page.getByRole('button',{name:'다시 계산',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'공개 검토',exact:true}).click();assert.equal(await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'입력 중인 조건 비우기',exact:true}).click();await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).click();await page.getByText('학교 서버에 새 초안을 저장했습니다. 교사에게 공개된 시간표는 바뀌지 않았습니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.saved),1)})
await check('응답이 끊긴 저장은 입력·요청번호를 보존하고 재연결 후 원장 조회만 한다',async()=>{await saveReady();await page.evaluate(()=>window.failOnce=true);await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 저장 결과 확인',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.getByLabel('초안 이름',{exact:true}).inputValue(),'보존할 합성 시간표');await page.evaluate(()=>{window.root.unmount();window.mount(true)});await page.getByRole('button',{name:'같은 요청으로 저장 결과 확인',exact:true}).click();await page.getByText('학교 서버에 새 초안을 저장했습니다. 교사에게 공개된 시간표는 바뀌지 않았습니다.',{exact:true}).waitFor();const calls=await page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_save_draft')));assert.equal(calls.length,2);assert.equal(calls[0].args.p_recover_only,false);assert.equal(calls[1].args.p_recover_only,true);assert.equal(calls[0].args.p_request_key,calls[1].args.p_request_key);assert.deepEqual(calls[0].args.p_input,calls[1].args.p_input);assert.equal(await page.evaluate(()=>window.saved),1);assert.equal(await page.evaluate(()=>window.pending.count()),0)})
await check('결과 조회 권한 오류는 이미 저장됐을 수 있는 요청 번호를 지우지 않는다',async()=>{await saveReady();await page.evaluate(()=>window.failOnce=true);await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 저장 결과 확인',exact:true}).waitFor();await page.evaluate(()=>window.recoverDenied=true);await page.getByRole('button',{name:'같은 요청으로 저장 결과 확인',exact:true}).click();await page.getByRole('alert').filter({hasText:'현재 계정으로'}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).count(),0);await page.evaluate(()=>window.recoverDenied=false);await page.getByRole('button',{name:'같은 요청으로 저장 결과 확인',exact:true}).click();await page.getByText('학교 서버에 새 초안을 저장했습니다. 교사에게 공개된 시간표는 바뀌지 않았습니다.',{exact:true}).waitFor()})
await check('담당 권한 회수는 편성 자료를 숨기고 미확정 저장이 없으면 메뉴 잠금을 풀 수 있다',async()=>{await saveReady();await page.evaluate(()=>{window.savedBasis=window.snapshot.basis;window.snapshot.basis=null;window.snapshot.canDesign=false;window.snapshot.canSave=false;window.refresh()});await page.getByRole('heading',{name:'이번 주 내 수업',exact:true}).waitFor();assert.equal(await page.getByLabel('초안 이름',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'시간표 만들기',exact:true}).count(),0);await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).waitFor();await page.evaluate(()=>{window.snapshot.basis=window.savedBasis;window.snapshot.canDesign=true;window.snapshot.canSave=true;window.refresh()});await page.getByRole('button',{name:'시간표 만들기',exact:true}).click();await page.getByLabel('초안 이름',{exact:true}).waitFor();assert.equal(await page.getByLabel('초안 이름',{exact:true}).inputValue(),'보존할 합성 시간표');await page.evaluate(()=>{window.snapshot.basis=null;window.snapshot.canDesign=false;window.snapshot.canSave=false;window.refresh()});await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).click();await page.getByRole('button',{name:'입력 버리고 메뉴 잠금 해제',exact:true}).click();await page.waitForFunction(()=>window.locked===false)})
await check('기초 판 변경은 원래 제목을 보존하고 재계산·저장을 막는다',async()=>{await saveReady();await page.evaluate(()=>{window.snapshot.basis.revision=2;window.snapshot.basis.sourceFingerprint='b'.repeat(64);window.refresh()});await page.getByText('기초 자료가 바뀌었습니다',{exact:true}).waitFor();assert.equal(await page.getByLabel('초안 이름',{exact:true}).inputValue(),'보존할 합성 시간표');assert.equal(await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.saved),0)})
await check('조회 실패 시 입력을 숨기고 재확인 후 복구하며 필요하면 두 단계로 정리한다',async()=>{await saveReady();await page.evaluate(()=>{window.failRead=true;window.refresh()});await page.getByRole('heading',{name:'시간표 연결을 다시 확인해 주세요',exact:true}).waitFor();assert.equal(await page.getByLabel('초안 이름',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.locked),true);await page.evaluate(()=>window.failRead=false);await page.getByRole('button',{name:'시간표 연결 다시 확인',exact:true}).click();await page.getByLabel('초안 이름',{exact:true}).waitFor();assert.equal(await page.getByLabel('초안 이름',{exact:true}).inputValue(),'보존할 합성 시간표');await page.evaluate(()=>{window.failRead=true;window.refresh()});await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).click();await page.getByRole('button',{name:'입력 버리고 메뉴 잠금 해제',exact:true}).click();await page.waitForFunction(()=>window.locked===false)})
await check('AI 요청은 배경 재연결에서도 보존되고 자동 전송·조건 변경되지 않는다',async()=>{await design();await page.getByText('Claude에게 조건 정리를 부탁하려면',{exact:true}).click();await page.getByLabel('정리하고 싶은 요청',{exact:true}).fill('수요일 오후 회의 시간을 먼저 확인해 주세요');await page.getByRole('button',{name:'Claude 전달용 요청서 정리',exact:true}).click();assert.match(await page.getByLabel('Claude 전달용 요청서',{exact:true}).inputValue(),/수요일 오후/);await page.evaluate(()=>{window.root.unmount();window.mount()});await page.getByRole('button',{name:'시간표 만들기',exact:true}).click();await page.getByText('Claude에게 조건 정리를 부탁하려면',{exact:true}).click();assert.equal(await page.getByLabel('정리하고 싶은 요청',{exact:true}).inputValue(),'수요일 오후 회의 시간을 먼저 확인해 주세요');assert.equal(await page.evaluate(()=>window.calls.some(c=>c.name.includes('assistant'))),false);assert.equal(await page.evaluate(()=>window.saved),0)})
await check('깨진 작업자 결과는 불가능 판정이나 배치로 채택하지 않는다',async()=>{await design();await page.evaluate(()=>window.badResult=true);await page.getByRole('button',{name:/배치·비교/}).click();await page.getByRole('button',{name:'배치 만들기',exact:true}).click();await page.getByRole('alert').filter({hasText:'계산 응답의 형식'}).waitFor();assert.equal(await page.locator('table').count(),0);assert.equal(await page.getByText('현재 지원 범위의 조건을 모두 탐색했지만 가능한 배치가 없습니다.',{exact:false}).count(),0)})

const button = name => page.getByRole('button',{name,exact:true})
const preview = page.getByRole('region',{name:'배치 후보 검토'})
const generate = async count => {
  await page.evaluate(n=>window.candidateCount=n,count)
  await design()
  await page.getByRole('button',{name:/배치·비교/}).click()
  await button('배치 만들기').click()
}
await check('필수 조건을 통과한 후보를 좁은 화면에서 비교하고 명시 반영한 배치만 편집 이력에 남긴다',async()=>{
  await page.setViewportSize({width:320,height:720})
  await page.evaluate(()=>{
    document.documentElement.style.fontSize='20px'
    document.body.style.cssText='margin:0;padding:16px;background:#141b25;--ui-text:#fff;--ui-surface:#141b25;--ui-surface-muted:#263240;--ui-muted:#ced8e5;--ui-accent:#609ce3;--ui-accent-soft:#223044'
  })
  await generate(3)
  await preview.getByText('필수 조건을 통과한 후보 3개',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.requestedPortfolio),true)
  assert.equal(await page.locator('.tte-editor').count(),0)
  assert.equal(await preview.locator('button.timetable-lesson').count(),0)
  await button('2안').click()
  await preview.getByText('후보 간 교사·학급별 차이 확인').click()
  await preview.getByText('교사·학급별 영향과 이동 교시').click()
  await preview.getByRole('region',{name:'교사 부담 비교표'}).waitFor()
  await preview.getByLabel('비교 기준',{exact:true}).selectOption('2')
  await preview.getByText('3안 → 2안',{exact:true}).waitFor()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await preview.getByLabel('2안에서 볼 대상',{exact:true}).selectOption('practice-teacher-a')
  const viewed = await preview.locator('.timetable-board tbody').innerText()
  await button('2안을 작업 초안에 반영').click()
  await page.getByText('전체 필수 조건 검사 통과 · 교사·학생 집단·공간·시수 확인',{exact:true}).waitFor()
  const board=page.locator('.tte-editor .timetable-board tbody')
  assert.equal(await board.innerText(),viewed)
  assert.equal(await button('직전 배치로 되돌리기').isDisabled(),true)
  await button('다시 계산').click()
  await button('1안을 작업 초안에 반영').click()
  assert.notEqual(await board.innerText(),viewed)
  await button('직전 배치로 되돌리기').click()
  assert.equal(await board.innerText(),viewed)
  await button('선택 대상만 다시 계산').click()
  await page.getByText(/선택 대상만 다시 계산했습니다/).waitFor()
  assert.equal(await page.evaluate(()=>window.requestedPortfolio),false)
  assert.equal(await preview.count(),0)
  assert.equal(await page.evaluate(()=>window.saved),0)
  await page.setViewportSize({width:1280,height:900})
})
await check('오전 4연속과 개인별 반복 부담을 구분하고 추천·교사 조회로 초안을 바꾸지 않는다',async()=>{
  await page.setViewportSize({width:320,height:720})
  await page.evaluate(()=>{
    document.documentElement.style.fontSize='20px'
    document.body.style.cssText='margin:0;padding:16px;background:#141b25;--ui-text:#fff;--ui-surface:#141b25;--ui-surface-muted:#263240;--ui-muted:#ced8e5;--ui-accent:#609ce3;--ui-accent-soft:#223044'
    const b=window.snapshot.basis
    b.slots=[1,2,3,4,5].flatMap(day=>[525,580,635,690,785].map((startMinute,i)=>({
      id:'day'+day+'p'+(i+1),day,label:(i+1)+'교시',periods:1,startMinute,endMinute:startMinute+45,
    })))
    b.resources=b.resources.filter(r=>r.kind==='teacher'||r.id==='practice-class-a')
    b.resources.filter(r=>r.kind==='teacher').forEach((r,i)=>{r.id=(i?'b':'a').repeat(32);r.label='가상 교사'})
    b.lessons=Array.from({length:16},(_,i)=>({id:'l'+i,courseId:'c'+i,label:'과목 '+i,periods:1,
      allowedSlotIds:b.slots.map(s=>s.id),resourceIds:['a'.repeat(32),'practice-class-a']}))
    b.courseLoads=b.lessons.map(({courseId,periods})=>({courseId,periods}))
    // 1안은 오전 4연속이 없어도 한 교사에게 주 3일이 몰린다. 같은 주 2일이면 오전이 적은 3안을 앞세운다.
    window.loadSlots=[
      ['2345','2345','2345','12','12'],
      ['1234','1234','123','123','12'],
      ['2345','1234','123','123','12'],
    ].map((week,i)=>{
      const order=week.flatMap((row,d)=>[...row].map(p=>'day'+(d+1)+'p'+p))
      return order.slice(i*4).concat(order.slice(0,i*4))
    })
    window.root.unmount()
    window.mount(true)
  })
  await generate(3)
  await preview.getByText('4연속 부담을 우선하면 3안을 살펴보세요.',{exact:true}).waitFor()
  const values=label=>preview.getByRole('rowheader',{name:label,exact:true}).locator('..').locator('td').allTextContents()
  assert.deepEqual(await values('개인 최다 4연속'),['3일','2일','2일'])
  assert.deepEqual(await values('4연속 주 3일 이상'),['1명','0명','0명'])
  assert.deepEqual(await values('오전 1~4교시 연속'),['0건','2건','1건'])
  assert.equal(await button('1안').getAttribute('aria-pressed'),'true')
  await preview.getByText('1안에서 4연속 수업이 있는 교사 1명',{exact:true}).click()
  await button('가상 교사 (1) · 주 3일 (오전 0일)').click()
  assert.equal(await preview.getByLabel('1안에서 볼 대상',{exact:true}).inputValue(),'a'.repeat(32))
  await button('3안').click()
  await preview.getByText('가상 교사 (1) · 주 2일 (오전 1일)',{exact:true}).waitFor()
  assert.equal(await preview.locator('.timetable-lesson').count(),16)
  assert.ok(!(await preview.innerText()).includes('a'.repeat(32)))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await button('후보 비교 닫기').click()
  await page.evaluate(()=>{
    const order=window.loadSlots[1]
    window.loadSlots=[0,4,8].map(offset=>order.slice(offset).concat(order.slice(0,offset)))
  })
  await button('배치 만들기').click()
  await preview.getByText('모든 후보의 4연속 지표와 균형 벌점이 같습니다.',{exact:true}).waitFor()
  assert.equal(await page.locator('.tte-editor').count(),0)
  assert.equal(await page.evaluate(()=>window.saved),0)
  await page.setViewportSize({width:1280,height:900})
})
await check('한 안도 확인 후 반영하며 중지·지연 응답·잘못된 후보·자료 변경에서 기존 입력과 배치를 지킨다',async()=>{
  await generate(1)
  await preview.getByText('필수 조건을 통과한 후보 1개',{exact:true}).waitFor()
  await button('후보 비교 닫기').click()
  assert.equal(await page.locator('.tte-editor').count(),0)
  await page.evaluate(()=>window.singlePreview=true)
  await button('배치 만들기').click()
  await preview.getByText(/추가 비교 없이/).waitFor()
  assert.equal(await preview.getByRole('region',{name:'배치 후보 비교표'}).count(),0)
  await button('후보 비교 닫기').click()
  await page.evaluate(()=>{window.singlePreview=false;window.candidateCount=3;window.corrupt=true})
  await button('배치 만들기').click()
  await page.getByRole('alert').filter({hasText:'계산 후보가 필수 조건'}).waitFor()
  assert.equal(await preview.count(),0)
  await page.evaluate(()=>{window.corrupt=false;window.hold=true})
  await button('배치 만들기').click()
  await button('계산 중지').click()
  await page.getByRole('alert').filter({hasText:'계산을 중지'}).waitFor()
  await page.evaluate(()=>{window.resume();window.hold=false})
  assert.equal(await preview.count(),0)
  await button('배치 만들기').click()
  await preview.waitFor()
  await page.evaluate(()=>{window.snapshot.basis.revision++;window.refresh()})
  await page.getByText('기초 자료가 바뀌었습니다',{exact:true}).waitFor()
  assert.equal(await preview.count(),0)
  assert.equal(await page.evaluate(()=>window.saved),0)
})

if(['1','matrix'].includes(process.env.WORKHUB_TIMETABLE_UI_BENCH)){
  const {school,auditCandidates}=await import('../helpers/timetable-school-week.mjs')
  const modes=process.env.WORKHUB_TIMETABLE_UI_BENCH==='matrix'
    ? [...Array(5).fill('roster'),'base','tight','art'] : ['roster']
  const worker=buildSync({entryPoints:[fileURLToPath(new URL('../../apps/workhub/src/timetable/worker.ts',import.meta.url))],bundle:true,format:'esm',write:false}).outputFiles[0].text
  await context.route('**/worker.ts',route=>route.fulfill({contentType:'text/javascript',body:worker}))
  for(const [i,mode] of modes.entries())await check('9학급 3안 생성 버튼부터 화면 표시까지 확인한다 · '+mode+' '+(i+1),async()=>{
    const data=school(mode)
    await page.evaluate(basis=>{
      window.realWorker=true
      window.snapshot.basis={...basis,schoolId:window.snapshot.basis.schoolId}
      window.root.unmount()
      window.mount(true)
    },data.basis)
    await design()
    await page.getByRole('button',{name:/배치·비교/}).click()
    await button('배치 만들기').evaluate(node=>{
      // Playwright의 조회 간격을 제외하고 미리보기가 첫 프레임에 그려질 때까지 잰다.
      const observer=new MutationObserver(()=>{
        if(!document.querySelector('.tt-browser-candidates .timetable-board'))return
        observer.disconnect()
        requestAnimationFrame(()=>requestAnimationFrame(()=>{window.renderedMs=performance.now()-started}))
      })
      observer.observe(document.body,{childList:true,subtree:true})
      const started=performance.now()
      node.click()
    })
    await preview.waitFor({timeout:60000})
    await page.waitForFunction(()=>Number.isFinite(window.renderedMs))
    const result=await page.evaluate(()=>({ms:window.renderedMs,candidates:window.task.candidates}))
    const diffs=auditCandidates(data,result.candidates)
    if(process.env.WORKHUB_QA_OUTPUT){
      mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
      writeFileSync(join(process.env.WORKHUB_QA_OUTPUT,'timetable-candidates-'+(i+1)+'.json'),JSON.stringify({mode,...result,pairs:diffs}))
    }
    console.log('UI 생성부터 표시까지',Math.round(result.ms),'ms',result.candidates.map(x=>[x.quality.totalPenalty,x.gaps,x.runs,x.morningRuns,x.frequentTeachers,x.triples]),diffs)
    assert.ok(result.ms<12000,'9학급 3안 버튼 클릭부터 표시까지 12초 이내')
    await button('3안').click()
    await preview.getByLabel('3안에서 볼 대상',{exact:true}).selectOption('native')
    assert.equal(await preview.locator('.timetable-lesson').count(),9)
    await button('3안을 작업 초안에 반영').click()
    await page.getByText('전체 필수 조건 검사 통과 · 교사·학생 집단·공간·시수 확인',{exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>window.saved),0)
  })
}

await check('320px에서도 문서 전체 가로 넘침 없이 표만 스크롤하며 영속 저장하지 않는다',async()=>{await compose();await page.setViewportSize({width:320,height:740});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(await page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length})),{local:0,session:0});if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'timetable-320.png'),fullPage:true});await page.setViewportSize({width:1280,height:900});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'timetable-1280.png'),fullPage:true})}})
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});writeFileSync(join(process.env.WORKHUB_QA_OUTPUT,'timetable-results.json'),JSON.stringify({passed,errors,external},null,2))}console.log('시간표 브라우저 검사: '+passed.length+'개 통과')
} catch(error) {console.log(await page.locator('body').innerText());throw error} finally {await browser.close()}
