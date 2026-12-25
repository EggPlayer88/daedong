import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'
const bundle=buildSync({stdin:{contents:`
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{TimetableWorkspacePanel}from'./apps/workhub/src/timetable/TimetableWorkspace';
import{EditDraftsProvider,createEditDrafts}from'./apps/workhub/src/app/edit-drafts';import{recoveryScope}from'./apps/workhub/src/app/pending-requests';
import{solveTimetable}from'./packages/timetable/src/solver';import{timetableWorkbookSheets}from'./apps/workhub/src/timetable/workbook';import{writeTimetableXlsx}from'./apps/workhub/src/timetable/xlsx';
const member={id:'member',schoolId:'school',userId:'user',name:'합성 교사',role:'admin',active:true,validFrom:'2026-01-01',validThrough:'2027-12-31',departmentIds:[],gradeIds:[],subjectIds:[]};
const basis={schemaVersion:1,id:'basis',revision:1,schoolId:'school',termId:'term',sourceFingerprint:'a'.repeat(64),schoolLevel:'middle',unsupportedFeatures:[],resources:[{id:'teacher',kind:'teacher',label:'합성 교사',capacity:1},{id:'class',kind:'class',label:'합성 학급',capacity:1}],slots:Array.from({length:4},(_,i)=>({id:'s'+i,day:1,label:(i+1)+'교시',startMinute:540+i*50,endMinute:585+i*50,periods:1})),lessons:Array.from({length:3},(_,i)=>({id:'l'+i,courseId:'c'+i,label:'합성 수업 '+i,periods:1,resourceIds:['teacher','class'],allowedSlotIds:['s0','s1','s2','s3']})),courseLoads:Array.from({length:3},(_,i)=>({courseId:'c'+i,periods:1})),fixed:window.official?[{lessonId:'l0',slotId:'s0'}]:[],unavailable:[],preferences:[]};
if(window.official==='impact'){
  basis.resources.push({id:'lab',kind:'room',label:'합성 실험실',capacity:1})
  basis.lessons.forEach(lesson=>lesson.resourceIds.push('lab'))
  basis.slots[3].day=2
  basis.preferences=basis.lessons.map(lesson=>({lessonId:lesson.id,slotId:'s3',weight:1}))
}
if(window.official==='week'){
  const subjects=['국어','수학','과학','사회','영어','미술','체육','음악'];
  basis.resources=[{id:'class',kind:'class',label:'1학년 2반',capacity:1},...subjects.map((subject,i)=>({id:'t'+i,kind:'teacher',label:subject+' 담당',capacity:1}))];
  basis.slots=Array.from({length:35},(_,i)=>{
    const period=i%7,startMinute=[525,580,635,690,785,840,895][period]
    return {id:'s'+i,day:1+Math.floor(i/7),label:(period+1)+'교시',startMinute,endMinute:startMinute+45,periods:1}
  });
  basis.lessons=Array.from({length:30},(_,i)=>({id:'l'+i,courseId:'c'+i,label:subjects[i%8],periods:1,resourceIds:['class','t'+(i%8)],allowedSlotIds:basis.slots.map(row=>row.id)}));
  basis.courseLoads=basis.lessons.map(({courseId})=>({courseId,periods:1}));
  basis.fixed=[0,12,22,29].map((n,i)=>({lessonId:'l'+n,slotId:'s'+[0,12,18,32][i]}));
  basis.unavailable=[{resourceId:'t1',day:4,startMinute:580,endMinute:680}];
}
window.snapshot={basis,canDesign:true,canSave:true,drafts:[],weekStart:'2026-10-12',lessons:[]};window.saved=[];window.drafts=createEditDrafts();window.readSession=()=>window.drafts.bind(recoveryScope(member),'timetable-editor').initial;
const server={readiness:async()=>({available:true}),get:async()=>structuredClone(window.snapshot),saveDraft:async(_,input,key)=>{window.saved.push({input,key});return{requestKey:key,draftId:'draft',version:1,basisRevision:1}}};
const runSolver=b=>{
  const result=solveTimetable(b)
  if(!window.behavior)return {promise:Promise.resolve(result),cancel(){}}
  window.scopeInput=structuredClone(b)
  const rows=structuredClone(window.readSession().placements)
  const lesson=id=>rows.find(row=>row.lessonId===id)
  const free=b.slots.find(slot=>!rows.some(row=>row.slotId===slot.id))
  if(window.behavior==='violate')lesson('l1').slotId=free.id
  if(['late','move'].includes(window.behavior))lesson('l2').slotId=free.id
  result.placements=rows
  if(window.behavior==='late')return {promise:new Promise(resolve=>{window.releaseSolve=()=>resolve(result)}),cancel(){window.cancelled=true}}
  return {promise:Promise.resolve(result),cancel(){}}
};
window.workbook=()=>{const session=window.readSession(),s=timetableWorkbookSheets(window.snapshot.basis,{title:session.title,conditions:session.conditions,placements:session.placements});const rows=s.find(row=>row.name==='배치').rows;rows[2][2]='';rows[3][2]='';return Array.from(writeTimetableXlsx(s))};
function Harness(){const[revision,setRevision]=useState(0);window.refresh=()=>setRevision(v=>v+1);return<EditDraftsProvider store={window.drafts}><TimetableWorkspacePanel server={server} member={member} date="2026-10-17" revision={revision} runSolver={runSolver}/></EditDraftsProvider>}
window.root=createRoot(document.getElementById('root'));window.root.render(<Harness/>);
`,resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage(),errors=[]
page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000)
await context.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Arial,sans-serif;margin:0;padding:16px}*{box-sizing:border-box}</style><div id="root"></div></html>'}))
let n=0
async function start(official=false){await page.goto('http://127.0.0.1:5197/adjustments');await page.evaluate(value=>window.official=value,official);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.addStyleTag({content:readFileSync('apps/workhub/src/timetable/timetable.css','utf8')});await page.getByRole('button',{name:'시간표 만들기',exact:true}).click();await page.getByRole('button',{name:/배치·비교/}).click();await page.getByRole('button',{name:'배치 만들기',exact:true}).click();await page.getByText('전체 필수 조건 검사 통과 · 교사·학생 집단·공간·시수 확인',{exact:true}).waitFor()}
async function check(name,run,official=false){await start(official);await run();n++;console.log('  ✓ '+name)}
async function select(id=0){await page.getByRole('button',{name:new RegExp('^합성 수업 '+id+' · .*이동할 수업 선택$')}).click();await page.getByRole('region',{name:'선택한 수업 이동',exact:true}).waitFor()}
const adjustment=()=>page.getByRole('region',{name:'선택한 수업 이동',exact:true})
async function swap(){await select();await page.getByRole('button',{name:'두 수업 맞교환',exact:true}).click();await page.getByLabel('교환할 수업',{exact:true}).selectOption('l1');await page.getByText('두 수업을 함께 바꾸면 전체 필수 조건을 통과합니다.',{exact:true}).waitFor()}
async function partial(){const bytes=Buffer.from(await page.evaluate(()=>window.workbook()));await page.getByText('엑셀로 내려받기·작업 이어가기',{exact:true}).click();await page.getByLabel('편집용 엑셀 가져오기',{exact:true}).setInputFiles({name:'미완성.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:bytes});await page.getByLabel('조건 삭제와 배치 변경을 확인했으며 현재 작업 초안에 반영합니다',{exact:true}).check();await page.getByRole('button',{name:'확인한 초안 가져오기',exact:true}).click();await page.getByRole('button',{name:'보관한 배치 다시 검사',exact:true}).click();await page.getByText('아직 배치하지 않은 수업 2개',{exact:true}).waitFor()}
const editButton=name=>page.getByRole('button',{name,exact:true})
const positions=()=>page.evaluate(()=>window.readSession().placements)
const option=kind=>adjustment().locator('button[data-option="'+kind+'"]')
try{
await check('불가 교시에서 고정 수업과 교실·교사 충돌을 확인하고 요일별 증감을 본 뒤 취소한다',async()=>{
  const before=await positions()
  await select(1)
  await adjustment().getByRole('button',{name:/^월 1교시 · 불가/}).click()
  const preview=page.getByRole('region',{name:'배치 변경 전후',exact:true})
  await preview.getByText('교실 합성 실험실',{exact:false}).waitFor()
  const text=await preview.innerText()
  assert.match(text,/교사 합성 교사[\s\S]*충돌 · 월 1교시 · 합성 학급 · 합성 수업 0 \(고정 수업\)/)
  assert.match(text,/교실 합성 실험실[\s\S]*충돌 · 월 1교시 · 합성 학급 · 합성 수업 0/)
  assert.equal(await editButton('검사한 위치로 이동').isDisabled(),true)
  await option('move').click()
  const hours=preview.getByRole('group',{name:'학급별 시수 변화'})
  assert.match(await hours.innerText(),/주간 3 → 3차시 \(0\)[\s\S]*월 3 → 2차시 \(-1\) · 화 0 → 1차시 \(\+1\)/)
  await page.setViewportSize({width:320,height:740})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await editButton('이동 닫기').click()
  await page.setViewportSize({width:1280,height:900})
  assert.deepEqual(await positions(),before)
  assert.equal(await page.evaluate(()=>window.saved.length),0)
},'impact')
await check('부분 재계산 중지·고정 위반 응답·정상 복구와 동일 배치 재계산 뒤 다시 실행을 검사한다',async()=>{
  const before=await positions()
  await select(1)
  await editButton('이 배치 유지').click()
  const recalc=editButton('선택 대상만 다시 계산')
  await page.getByText('재계산 대상 1개 · 유지 2개',{exact:false}).waitFor()
  async function solve(mode){
    await page.evaluate(value=>window.behavior=value,mode)
    await recalc.click()
  }
  await solve('late')
  await editButton('계산 중지').click()
  await page.getByRole('alert').filter({hasText:'계산을 중지했습니다.'}).waitFor()
  assert.equal(await page.evaluate(()=>window.cancelled),true)
  assert.deepEqual(await page.evaluate(()=>window.scopeInput.fixed.map(row=>row.lessonId).sort()),['l0','l1'])
  await page.evaluate(()=>{window.releaseSolve();return new Promise(resolve=>requestAnimationFrame(()=>resolve()))})
  assert.deepEqual(await positions(),before)
  await solve('violate')
  await page.getByRole('alert').filter({hasText:'고정한 수업 시간이 바뀌었습니다. 이전 배치와 입력은 유지합니다.'}).waitFor()
  assert.deepEqual(await positions(),before)
  await solve('move')
  await page.getByText('선택 대상만 다시 계산했습니다.',{exact:false}).waitFor()
  const after=await positions()
  assert.notDeepEqual(after,before)
  for(const fixed of before.filter(row=>row.lessonId!=='l2'))assert.deepEqual(after.find(row=>row.lessonId===fixed.lessonId),fixed)
  await editButton('직전 배치로 되돌리기').click()
  assert.deepEqual(await positions(),before)
  await solve('same')
  await page.getByText('변경된 수업이 없어 편집 이력을 유지했습니다.',{exact:false}).waitFor()
  await editButton('다시 실행').click()
  assert.deepEqual(await positions(),after)
  await select(2)
  await editButton('이 배치 유지').click()
  assert.equal(await recalc.isDisabled(),true)
  assert.equal(await page.evaluate(()=>window.saved.length),0)
},true)
await check('엑셀 미리보기 뒤 작업 고정 변경은 확인을 취소하고, 고정 수업을 지우는 파일은 거부한다',async()=>{
  const before=await positions()
  const buffer=Buffer.from(await page.evaluate(()=>window.workbook()))
  await page.getByText('엑셀로 내려받기·작업 이어가기',{exact:true}).click()
  const upload=()=>page.getByLabel('편집용 엑셀 가져오기',{exact:true}).setInputFiles({name:'검사.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer})
  await upload()
  await page.getByLabel('조건 삭제와 배치 변경을 확인했으며 현재 작업 초안에 반영합니다',{exact:true}).check()
  await select(1)
  await editButton('이 배치 유지').click()
  await editButton('확인한 초안 가져오기').waitFor({state:'detached'})
  await upload()
  await page.getByText('작업 고정과 엑셀의 배치 또는 조건이 다릅니다.',{exact:false}).waitFor()
  assert.equal(await editButton('확인한 초안 가져오기').count(),0)
  assert.deepEqual(await positions(),before)
  assert.deepEqual(await page.evaluate(()=>window.readSession().lockedLessonIds),['l1'])
  assert.equal(await page.evaluate(()=>window.saved.length),0)
})
await check('호환되는 엑셀은 작업 고정과 미저장 이력을 유지하고 가져오기 직전 배치로 되돌린다',async()=>{
  const start=await positions()
  await select(1)
  await option('move').click()
  await editButton('검사한 위치로 이동').click()
  const before=await positions()
  await select(0)
  await editButton('이 배치 유지').click()
  await partial()
  assert.deepEqual(await page.evaluate(()=>window.readSession().lockedLessonIds),['l0'])
  await editButton('직전 배치로 되돌리기').click()
  assert.deepEqual(await positions(),before)
  await editButton('직전 배치로 되돌리기').click()
  assert.deepEqual(await positions(),start)
  assert.deepEqual(await page.evaluate(()=>window.readSession().lockedLessonIds),['l0'])
  assert.equal(await page.evaluate(()=>window.saved.length),0)
})
await check('필수 조건을 추가한 뒤 작업 고정만 해제해도 새 필수 조건은 유지된다',async()=>{
  await select()
  await editButton('이 배치 유지').click()
  await page.getByRole('button',{name:/조건 정리$/}).click()
  await page.getByLabel('조건 수업',{exact:true}).selectOption('l0')
  await page.getByLabel('조건 시간',{exact:true}).selectOption('s3')
  await editButton('조건 추가').click()
  await page.getByRole('button',{name:/배치·비교/}).click()
  await editButton('보관한 배치 다시 검사').click()
  await select()
  await editButton('작업 고정 해제').click()
  assert.deepEqual(await page.evaluate(()=>window.readSession().lockedLessonIds),[])
  assert.deepEqual(await page.evaluate(()=>window.readSession().conditions.fixed),[{lessonId:'l0',slotId:'s3'}])
  assert.equal(await editButton('필수 조건으로 고정됨').isDisabled(),true)
  assert.equal(await editButton('초안 저장·공개 검토').isDisabled(),true)
  assert.equal(await page.evaluate(()=>window.saved.length),0)
})
await check('주 5일·35교시에서 학급을 전환하고 맞교환·불가·빈 교시를 동시에 확인한다',async()=>{
  await page.getByLabel('표에서 볼 대상').selectOption('class')
  await page.getByRole('button',{name:/^수학 · .*이동할 수업 선택$/}).first().click()
  await page.waitForFunction(()=>document.querySelectorAll('.tte-slot-day button[data-option]').length===35)
  assert.equal(await option('current').count(),1)
  assert.ok(await option('blocked').count()>=6)
  assert.ok(await option('move').count()>0)
  assert.ok(await option('swap').count()>0)
  const first=page.locator('.tte-slot-day').first().getByRole('button').first()
  await first.press('ArrowDown')
  assert.equal(await page.locator('.tte-slot-day').nth(1).getByRole('button').first().evaluate(b=>b===document.activeElement),true)
  await adjustment().getByRole('button',{name:/맞교환 · 과학$/}).first().click()
  await page.getByText('두 수업을 함께 바꾸면 전체 필수 조건을 통과합니다.',{exact:true}).waitFor()
  if(process.env.WORKHUB_QA_OUTPUT){
    mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
    await page.locator('.tte-editor').screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'editor.png')})
    await adjustment().screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'editor-options.png')})
  }
  await page.setViewportSize({width:320,height:740})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await page.setViewportSize({width:1280,height:900})
},'week')
await check('교시별 교환·이동 검토 후 연속 되돌리기·다시 실행·원상복원과 최종 저장을 검증한다',async()=>{
  const before=await positions()
  await select()
  await adjustment().getByRole('button',{name:/맞교환 · 합성 수업 1$/}).click()
  assert.equal(await page.getByLabel('교환할 수업',{exact:true}).inputValue(),'l1')
  assert.deepEqual(await positions(),before)
  await editButton('검사한 두 수업 함께 교환').click()
  const swapped=await positions()
  assert.equal(swapped.find(p=>p.lessonId==='l0').slotId,before.find(p=>p.lessonId==='l1').slotId)
  await select(2)
  await option('move').click()
  assert.deepEqual(await positions(),swapped)
  await editButton('검사한 위치로 이동').click()
  const moved=await positions()
  assert.notDeepEqual(moved,swapped)
  await page.getByText('변경 내역 · 3개 수업',{exact:true}).click()
  assert.equal(await page.locator('.tte-history li').count(),3)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await positions(),swapped)
  await page.keyboard.press('Control+z')
  assert.deepEqual(await positions(),before)
  await page.keyboard.press('Control+Shift+z')
  assert.deepEqual(await positions(),swapped)
  await editButton('다시 실행').click()
  assert.deepEqual(await positions(),moved)
  await editButton('처음 배치로 복원').click()
  assert.deepEqual(await positions(),before)
  await editButton('직전 배치로 되돌리기').click()
  assert.deepEqual(await positions(),moved)
  assert.equal(await page.evaluate(()=>window.saved.length),0)
  await editButton('초안 저장·공개 검토').click()
  await editButton('새 초안으로 서버에 저장').click()
  await page.waitForFunction(()=>window.saved.length===1)
  const input=await page.evaluate(()=>window.saved[0].input)
  assert.deepEqual(input.placements,moved)
  assert.equal('history' in input,false)
})
await check('검색·방향키로 선택하고 필수 고정 사유를 열어도 편집과 저장이 발생하지 않는다',async()=>{
  const before=await positions()
  const search=page.getByRole('searchbox',{name:'학급·교사 찾기'})
  await search.fill('합성 학급')
  await search.press('Enter')
  assert.equal(await page.getByLabel('표에서 볼 대상').inputValue(),'class')
  const buttons=page.locator('.timetable-board .timetable-lesson')
  await buttons.first().press('ArrowDown')
  assert.equal(await buttons.nth(1).evaluate(b=>b===document.activeElement),true)
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  await option('blocked').first().click()
  await adjustment().locator('.tte-slot-detail').filter({hasText:'필수 조건으로 고정된 수업'}).waitFor()
  assert.equal(await editButton('검사한 위치로 이동').isDisabled(),true)
  await page.keyboard.press('Escape')
  assert.equal(await buttons.first().evaluate(b=>b===document.activeElement),true)
  assert.deepEqual(await positions(),before)
  assert.equal(await page.evaluate(()=>window.saved.length),0)
},true)
await check('수정 후 새로 고정한 위치는 실행취소나 최초 배치 복원으로도 옮길 수 없다',async()=>{
  await select()
  await option('move').click()
  await editButton('검사한 위치로 이동').click()
  const moved=await positions()
  await select()
  await editButton('이 배치 유지').click()
  for(const label of ['직전 배치로 되돌리기','처음 배치로 복원']) {
    await editButton(label).click()
    await page.getByText('되돌릴 배치가 현재 조건 또는 작업 고정과 다릅니다.',{exact:false}).waitFor()
    assert.deepEqual(await positions(),moved)
  }
  assert.equal(await page.evaluate(()=>window.saved.length),0)
})
await check('맞교환 전후 두 수업을 보여주고 하나의 반영으로 바꾼 뒤 되돌린다',async()=>{const before=await page.evaluate(()=>window.readSession().placements);await swap();assert.equal(await page.getByRole('region',{name:'배치 변경 전후',exact:true}).locator('li').count(),2);assert.deepEqual(await page.evaluate(()=>window.readSession().placements),before);await page.getByRole('button',{name:'검사한 두 수업 함께 교환',exact:true}).click();await page.getByText('두 수업을 함께 교환하고 전체 필수 조건을 다시 검사했습니다. 직전 배치로 되돌릴 수 있습니다.',{exact:true}).waitFor();const after=await page.evaluate(()=>window.readSession().placements);assert.equal(after.find(p=>p.lessonId==='l0').slotId,before.find(p=>p.lessonId==='l1').slotId);assert.equal(after.find(p=>p.lessonId==='l1').slotId,before.find(p=>p.lessonId==='l0').slotId);assert.deepEqual(after.find(p=>p.lessonId==='l2'),before.find(p=>p.lessonId==='l2'));await page.getByRole('button',{name:'직전 배치로 되돌리기',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.readSession().placements),before);assert.equal(await page.evaluate(()=>window.saved.length),0)})
await check('검색한 추천은 검토에만 넣고 자동 교환하지 않는다',async()=>{await select();await page.getByRole('button',{name:'두 수업 맞교환',exact:true}).click();await page.getByLabel('교환 대상 검색',{exact:true}).fill('수업 1');await page.getByRole('button',{name:'가능한 교환 대상 찾기',exact:true}).click();const candidates=page.getByRole('region',{name:'검사한 교환 후보',exact:true});await candidates.getByText('1/1개 검사 · 가능한 후보 1개',{exact:true}).waitFor();const before=await page.evaluate(()=>window.readSession().placements);await candidates.getByRole('button',{name:'이 교환 검토',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.readSession().placements),before);assert.equal(await page.getByLabel('교환할 수업',{exact:true}).inputValue(),'l1');assert.equal(await page.evaluate(()=>window.saved.length),0)})
await check('학교 필수 고정은 단일 이동과 맞교환 모두 막는다',async()=>{await select();assert.equal(await page.getByRole('button',{name:'필수 조건으로 고정됨',exact:true}).isDisabled(),true);await page.getByLabel('이동할 시간',{exact:true}).selectOption('s3');await adjustment().getByText('고정한 수업 시간이 바뀌었습니다.',{exact:false}).waitFor();assert.equal(await page.getByRole('button',{name:'검사한 위치로 이동',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'두 수업 맞교환',exact:true}).click();await page.getByLabel('교환할 수업',{exact:true}).selectOption('l1');assert.equal(await page.getByRole('button',{name:'검사한 두 수업 함께 교환',exact:true}).isDisabled(),true)},true)
await check('작업 고정된 상대와의 교환도 막고 고정 해제 후 재검토한다',async()=>{await select(1);await page.getByRole('button',{name:'이 배치 유지',exact:true}).click();await select(0);await page.getByRole('button',{name:'두 수업 맞교환',exact:true}).click();await page.getByLabel('교환할 수업',{exact:true}).selectOption('l1');await adjustment().getByText('고정한 수업 시간이 바뀌었습니다.',{exact:false}).waitFor();assert.equal(await page.getByRole('button',{name:'검사한 두 수업 함께 교환',exact:true}).isDisabled(),true);await select(1);await page.getByRole('button',{name:'작업 고정 해제',exact:true}).click();await swap();assert.equal(await page.getByRole('button',{name:'검사한 두 수업 함께 교환',exact:true}).isDisabled(),false)})
await check('실제 XLSX 미완성 가져오기 뒤 수업을 하나씩 채우고 마지막에만 저장 검토가 열린다',async()=>{await partial();assert.equal(await page.getByRole('button',{name:'초안 저장·공개 검토',exact:true}).isDisabled(),true);const remaining=await page.evaluate(()=>window.snapshot.basis.lessons.filter(l=>!window.readSession().placements.some(p=>p.lessonId===l.id)).map(l=>l.id));for(const [i,id]of remaining.entries()){await page.getByRole('button',{name:'합성 수업 '+id.slice(1)+' 미배정 수업 배치',exact:true}).click();const free=await page.evaluate(()=>window.snapshot.basis.slots.find(s=>!window.readSession().placements.some(p=>p.slotId===s.id)).id);await page.getByLabel('배치할 시간',{exact:true}).selectOption(free);await page.getByRole('button',{name:'검사한 시간에 배치',exact:true}).click();await page.waitForFunction(size=>window.readSession().placements.length===size,i+2);assert.equal(await page.getByRole('button',{name:'초안 저장·공개 검토',exact:true}).isDisabled(),i===0)}await page.getByRole('button',{name:'초안 저장·공개 검토',exact:true}).click();await page.getByRole('button',{name:'새 초안으로 서버에 저장',exact:true}).click();await page.getByText('학교 서버에 새 초안을 저장했습니다. 교사에게 공개된 시간표는 바뀌지 않았습니다.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.saved.length),1);assert.equal(await page.evaluate(()=>window.saved[0].input.placements.length),3)})
await check('미배정 수업의 빈칸 채우기도 기존 수업과 충돌하면 반영하지 않는다',async()=>{await partial();await page.getByLabel('미배정 수업 검색',{exact:true}).fill('수업 1');assert.equal(await page.getByRole('button',{name:/미배정 수업 배치$/}).count(),1);await page.getByRole('button',{name:'합성 수업 1 미배정 수업 배치',exact:true}).click();const occupied=await page.evaluate(()=>window.readSession().placements[0].slotId);await page.getByLabel('배치할 시간',{exact:true}).selectOption(occupied);await adjustment().getByRole('alert').waitFor();assert.equal(await page.getByRole('button',{name:'검사한 시간에 배치',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.readSession().placements.length),1)})
await check('미완성 초안의 직전 상태로 되돌려도 전체 통과라고 표시하지 않는다',async()=>{await partial();await page.getByRole('button',{name:'합성 수업 1 미배정 수업 배치',exact:true}).click();const free=await page.evaluate(()=>window.snapshot.basis.slots.find(s=>!window.readSession().placements.some(p=>p.slotId===s.id)).id);await page.getByLabel('배치할 시간',{exact:true}).selectOption(free);await page.getByRole('button',{name:'검사한 시간에 배치',exact:true}).click();await page.waitForFunction(()=>window.readSession().placements.length===2);await page.getByRole('button',{name:'직전 배치로 되돌리기',exact:true}).click();await page.getByText('직전 미완성 배치로 돌아왔습니다. 남은 미배정 2개는 저장 전 마쳐야 합니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'초안 저장·공개 검토',exact:true}).isDisabled(),true)})
await check('미입력 조건이 남아 있으면 이미 검토한 조정도 반영하지 못한다',async()=>{await swap();await page.getByRole('button',{name:/조건 정리$/}).click();await page.getByLabel('조건 수업',{exact:true}).selectOption('l0');await page.getByRole('button',{name:/배치·비교/}).click();assert.equal(await page.getByRole('button',{name:'두 수업 맞교환',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'검사한 위치로 이동',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'직전 배치로 되돌리기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.saved.length),0)})
await check('검토 뒤 원본 판 변경과 권한 상실은 이전 조정 적용을 막는다',async()=>{await swap();const before=await page.evaluate(()=>window.readSession().placements);await page.evaluate(()=>{window.snapshot.basis.revision=2;window.refresh()});await page.getByText('기초 자료가 바뀌었습니다',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'검사한 위치로 이동',exact:true}).count(),0);assert.deepEqual(await page.evaluate(()=>window.readSession().placements),before);await page.evaluate(()=>{window.snapshot.canDesign=false;window.snapshot.basis=null;window.refresh()});await page.getByRole('heading',{name:'이번 주 내 수업',exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'선택한 수업 이동',exact:true}).count(),0)})
await check('320px에서 미배정 검색과 변경 전후를 가로 넘침 없이 확인한다',async()=>{await partial();await page.setViewportSize({width:320,height:740});await page.getByRole('button',{name:'합성 수업 1 미배정 수업 배치',exact:true}).click();await page.getByLabel('배치할 시간',{exact:true}).selectOption('s3');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'adjustment-before-320.png'),fullPage:true})}await page.getByRole('button',{name:'검사한 시간에 배치',exact:true}).focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>window.readSession().placements.length===2);if(process.env.WORKHUB_QA_OUTPUT)await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'adjustment-after-320.png'),fullPage:true});assert.deepEqual(await page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length})),{local:0,session:0});await page.setViewportSize({width:1280,height:900})})
assert.deepEqual(errors,[]);console.log('시간표 맞교환·미배정 이어배치 브라우저 검사: '+n+'개 통과')
}catch(error){console.log(await page.locator('body').innerText());throw error}finally{await browser.close()}
