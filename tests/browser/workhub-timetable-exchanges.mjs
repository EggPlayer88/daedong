import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {launchBrowser} from './launch-browser.mjs'
const bundle=buildSync({entryPoints:[fileURLToPath(new URL('./workhub-timetable-exchanges-fixture.tsx',import.meta.url))],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const font=readFileSync(new URL('../../apps/workhub/src/assets/fonts/PretendardVariable.woff2',import.meta.url)).toString('base64')
const html=`<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:Pretendard;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:45 920;font-display:swap}body{font-family:Pretendard,sans-serif;margin:0;padding:16px}*{box-sizing:border-box}</style><div id="root"></div></html>`
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage(),passed=[],errors=[],external=[]
page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:5187/'))external.push(r.url())});page.setDefaultTimeout(10000)
await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:html}))
async function start(){await page.setViewportSize({width:1280,height:900});await page.goto('http://127.0.0.1:5187/exchanges');await page.addScriptTag({content:bundle.outputFiles[0].text});await page.evaluate(()=>document.fonts.ready);await page.getByRole('heading',{name:'학교가 확정한 수업',exact:true}).waitFor();await page.getByRole('button',{name:/^교환·변경 요청/}).click();await page.getByLabel('변경할 내 수업',{exact:true}).waitFor()}
async function check(name,run){await start();await run();passed.push(name);console.log('  ✓ '+name)}
async function compose(kind='swap'){await page.getByLabel('요청할 변경 종류',{exact:true}).selectOption(kind);await page.getByLabel('변경할 내 수업',{exact:true}).selectOption('one');if(kind==='swap')await page.getByLabel('교환할 상대 수업',{exact:true}).selectOption('two');else await page.getByLabel('이동할 공식 시간',{exact:true}).selectOption({index:2});await page.getByLabel('변경 요청 사유',{exact:true}).fill('학교 연수 일정으로 요청합니다')}
async function preview(){await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).click();await page.getByRole('region',{name:'수업 변경 미리보기',exact:true}).waitFor()}
async function submit(){await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();await page.waitForFunction(()=>window.pending.count()===0&&window.actualWrites>0);await page.getByRole('button',{name:'요청 상태 새로 확인',exact:true}).waitFor()}
async function request(kind){await page.evaluate(kind=>window.addRequest(kind),kind);await page.getByRole('heading',{name:kind==='own'?'내 교사 · 수업 교환':'상대 교사 · 수업 교환',exact:true}).waitFor()}
async function action(label){await page.getByRole('button',{name:label,exact:true}).click();const panel=page.getByRole('region',{name:'변경 요청 응답 확인',exact:true});await panel.getByLabel('현재 수업과 변경 내용을 확인했습니다',{exact:true}).check();await panel.getByRole('button',{name: /^(승인하고 시간표에 반영|확인한 변경에 동의|확인한 요청 철회|확인한 요청 반려)$/}).click();await page.waitForFunction(()=>window.pending.count()===0&&window.actualWrites>0)}
// 관리실 편집기에서 넘어온 두 수업을 최신 운영표와 대조한다. 작성 화면은 자동으로 열려야 한다.
const editorDraft={kind:'swap',lessonId:'one',expectedVersion:3,otherLessonId:'two',otherExpectedVersion:5,reason:'학급표에서 검토한 국어·과학 교환'}
async function openEditorDraft(staleId, draft=editorDraft){
  await page.goto('http://127.0.0.1:5187/exchanges')
  await page.evaluate(()=>{window.deferTimetableFixture=true})
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.evaluate(({draft,staleId})=>{
    window.initialDate=window.future
    window.initialExchangeDraft=draft
    if(draft.kind==='chain')window.setupChain(draft.others.length+1)
    const [one,two]=window.view.lessons
    one.version=3;two.version=5
    if(staleId)window.view.lessons.find(l=>l.id===staleId).version++
    window.mount()
  },{draft,staleId})
  await page.getByLabel('변경할 내 수업',{exact:true}).waitFor()
}
const exchangeCalls=()=>page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_exchange_preview')||c.name.endsWith('_execute')))
const field=name=>page.getByLabel(name,{exact:true})
const button=name=>page.getByRole('button',{name,exact:true})
const chainDraft=count=>({kind:'chain',lessonId:'one',expectedVersion:3,others:[{lessonId:'two',expectedVersion:5},{lessonId:'three',expectedVersion:7},{lessonId:'four',expectedVersion:9}].slice(0,count-1),reason:'학급 연수 시간 조정'})
const orderFields=['둘째 수업','셋째 수업','넷째 수업']
async function composeChain(count){
  await page.evaluate(count=>{window.holdNextRead=true;window.setupChain(count)},count)
  await page.waitForFunction(()=>typeof window.releaseRead==='function')
  await page.evaluate(()=>window.releaseRead())
  await field('요청할 변경 종류').selectOption('chain')
  await field('변경할 내 수업').selectOption('one')
  await field('연쇄 교환 수업 수').selectOption(String(count))
  await field('변경 요청 사유').fill(chainDraft(count).reason)
  for(const [i,row] of chainDraft(count).others.entries()){
    assert.equal(await button('변경 전후 미리보기').isDisabled(),true)
    const select=field(orderFields[i])
    assert.deepEqual(await select.locator('option').evaluateAll(options=>options.map(o=>o.value)),['',row.lessonId])
    await select.selectOption(row.lessonId)
  }
  assert.deepEqual(await exchangeCalls(),[])
}
async function asViewer(id){
  await page.evaluate(id=>window.viewAs(id),id)
  await page.getByRole('heading',{name:'내 교사 · 연쇄 교환',exact:true}).waitFor()
}
async function untouched(){
  assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true)
}
try{
for(const count of [3,4]){
  const draft=chainDraft(count)
  await openEditorDraft(undefined,draft)
  await page.getByRole('list',{name:'연쇄 교환 이동 순서'}).waitFor()
  assert.equal(await field('연쇄 교환 수업 수').inputValue(),String(count))
  for(const [i,row] of draft.others.entries())assert.equal(await field(orderFields[i]).inputValue(),row.lessonId)
  assert.deepEqual(await exchangeCalls(),[])
  await preview()
  assert.deepEqual((await exchangeCalls()).map(c=>c.args.p_input),[draft])
  assert.equal(await button('내 동의와 변경 요청 보내기').isDisabled(),true)
  await openEditorDraft(draft.others.at(-1).lessonId,draft)
  await page.getByRole('alert').filter({hasText:'수업 판이나 허용 시간'}).waitFor()
  assert.equal(await field('변경할 내 수업').inputValue(),'')
  assert.equal(await field('변경 요청 사유').inputValue(),'')
  assert.deepEqual(await exchangeCalls(),[])
  passed.push('편집기의 '+count+'개 수업 순서와 판을 모두 대조하고 마지막 판이 달라지면 초안을 거절한다')
  console.log('  ✓ '+passed.at(-1))
  await check(count+'개 수업 연쇄 교환은 교사 전원 동의 후 별도 담당자의 한 번의 승인으로만 반영한다',async()=>{
    await composeChain(count)
    const sequence=page.getByRole('list',{name:'연쇄 교환 이동 순서'}).getByRole('listitem')
    assert.equal(await sequence.count(),count)
    assert.match(await sequence.first().innerText(),/국어 수업.*내 교사[\s\S]*09:00 → .*10:00/)
    assert.match(await sequence.last().innerText(),/→ .*09:00/)
    await preview()
    const region=page.getByRole('region',{name:'수업 변경 미리보기'})
    assert.equal(await region.locator('.ttops-changes > li').count(),count)
    assert.match(await region.innerText(),/전원 동의 후 지정 승인자는 본인이 참여한 교환도 승인할 수 있습니다/)
    assert.equal(await button('내 동의와 변경 요청 보내기').isDisabled(),true)
    assert.deepEqual((await exchangeCalls()).map(c=>c.args.p_input),[draft])
    await page.setViewportSize({width:320,height:740})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
    await page.setViewportSize({width:1280,height:900})
    await submit()
    await page.getByText('동의 1/'+count+'명 · 응답 대기 '+(count-1)+'명',{exact:true}).waitFor()
    assert.equal(await button('승인하고 시간표에 반영').count(),0)
    await untouched()
    await asViewer('manager')
    assert.equal(await button('승인하고 시간표에 반영').count(),0)
    assert.equal(await button('변경안에 동의').count(),0)
    for(const [i,id] of ['other','teacher3','teacher4'].slice(0,count-1).entries()){
      await asViewer(id)
      await action('변경안에 동의')
      const pending=count-i-2
      await page.getByText('동의 '+(i+2)+'/'+count+'명'+(pending?' · 응답 대기 '+pending+'명':''),{exact:true}).waitFor()
      await page.getByText(pending?'관련 교사 동의 대기':'담당자 승인 대기',{exact:true}).waitFor()
      assert.equal(await button('승인하고 시간표에 반영').count(),0)
      await untouched()
    }
    await asViewer('m')
    assert.equal(await button('승인하고 시간표에 반영').count(),0)
    await page.getByText(/지정 승인자의 최종 승인을 기다리고/).waitFor()
    await asViewer('manager')
    await page.getByText(/변경 전후를 확인하고 승인 또는 반려/).waitFor()
    const approve='승인하고 시간표에 반영'
    await button(approve).click()
    const confirmation=page.getByRole('region',{name:'변경 요청 응답 확인'})
    assert.equal(await confirmation.getByRole('button',{name:approve}).isDisabled(),true)
    await untouched()
    await field('현재 수업과 변경 내용을 확인했습니다').check()
    await confirmation.getByRole('button',{name:approve}).click()
    await page.getByText('시간표 반영 완료',{exact:true}).waitFor()
    const result=await page.evaluate(()=>({after:window.view.lessons,before:window.originalLessons,request:window.view.requests[0],receipts:Object.values(window.receipts)}))
    assert.equal(result.request.version,count+1)
    assert.deepEqual(result.receipts.map(r=>r.changedLessons.length),[...Array(count).fill(0),count])
    for(const [i,lesson] of result.after.entries()){
      assert.deepEqual(lesson.time,result.before[(i+1)%count].time)
      assert.equal(lesson.version,result.before[i].version+1)
      assert.deepEqual(lesson.teachers,result.before[i].teachers)
    }
    const writes=(await exchangeCalls()).filter(c=>c.name.endsWith('_execute')).map(c=>c.args.p_command)
    assert.deepEqual(writes.map(c=>c.action??c.kind),['submit',...Array(count-1).fill('accept'),'approve'])
    assert.deepEqual(writes[0].preview.input,draft)
    assert.deepEqual(writes.slice(1).map(c=>c.expectedVersion),Array.from({length:count},(_,i)=>i+1))
    assert.ok(writes.slice(1).every(c=>c.requestId===result.request.id&&c.proposalHash===result.request.proposalHash))
  })
}
await check('연쇄 교환 참여자는 지정 승인 응답이 있을 때만 승인할 수 있고 수업 변경 시 재검토한다',async()=>{
  await composeChain(3);await preview();await submit()
  await asViewer('other')
  await action('변경안에 동의')
  await page.getByText('동의 2/3명 · 응답 대기 1명',{exact:true}).waitFor()
  assert.equal(await button('승인하고 시간표에 반영').count(),0)
  await asViewer('teacher3')
  await action('변경안에 동의')
  await page.getByText('담당자 승인 대기',{exact:true}).waitFor()
  await asViewer('other')
  await page.getByText(/지정 승인자의 최종 승인을 기다리고/).waitFor()
  assert.equal(await button('승인하고 시간표에 반영').count(),0)
  await page.evaluate(()=>{
    window.view.canPublish=true
    Object.assign(window.view.requests[0],{canSelfApprove:true,actions:['approve','rejectApproval']})
    window.refresh()
  })
  await button('내 승인 1건 보기').waitFor()
  await page.getByText(/내가 참여한 교환도 승인하거나 반려/).waitFor()
  await page.setViewportSize({width:320,height:740})
  assert.equal(await button('승인하고 시간표에 반영').isEnabled(),true)
  assert.equal(await button('승인하지 않음').isEnabled(),true)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await untouched()
  await page.evaluate(()=>{
    const request=window.view.requests[0]
    window.view.lessons[1].version++
    request.state='stale';request.actions=[];delete request.canSelfApprove
    window.refresh()
  })
  await page.getByText('최신 수업으로 재검토 필요',{exact:true}).waitFor()
  await page.getByText(/수업 정보가 달라졌습니다/).waitFor()
  assert.equal(await button('승인하고 시간표에 반영').count(),0)
  assert.equal(await button('승인하지 않음').count(),0)
  assert.equal(await page.evaluate(()=>window.actualWrites),3)
})
await check('연쇄 교환의 다른 허용 교시 변경을 320px 동의·승인 화면에서 안내하고 복구한다',async()=>{
  await composeChain(3);await preview();await submit()
  await page.setViewportSize({width:320,height:740})
  const add=()=>page.evaluate(()=>{
    window.view.exchangeRules=Object.fromEntries(window.view.lessons.map(l=>[l.id,{scope:'a'.repeat(64),locked:false}]))
    window.view.lessons[1].allowedTargets.push(window.view.lessons[0].time)
    window.refresh()
  })
  const restore=()=>page.evaluate(()=>{window.view.lessons[1].allowedTargets.pop();window.refresh()})
  await asViewer('other')
  await add()
  const warning=page.getByText(/선택하지 않은 교시가 바뀌어도/)
  await warning.waitFor()
  assert.equal(await button('변경안에 동의').isDisabled(),true)
  assert.equal(await page.evaluate(()=>window.actualWrites),1)
  await restore()
  await warning.waitFor({state:'detached'})
  await action('변경안에 동의')
  await asViewer('teacher3')
  await action('변경안에 동의')
  await asViewer('manager')
  await add()
  await warning.waitFor()
  assert.equal(await button('승인하고 시간표에 반영').isDisabled(),true)
  assert.equal(await button('승인하지 않음').isEnabled(),true)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await restore()
  await warning.waitFor({state:'detached'})
  assert.equal(await button('승인하고 시간표에 반영').isEnabled(),true)
  assert.equal(await page.evaluate(()=>window.actualWrites),3)
  await untouched()
})
await check('연쇄 교환을 사용할 수 없어도 한 번의 재조회로 입력을 보존하고 맞교환·이동을 이어간다',async()=>{
  await composeChain(3)
  const reads=()=>page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_get')).length)
  const before=await reads()
  await page.evaluate(()=>{window.chainUnavailable=true})
  await button('변경 전후 미리보기').click()
  await page.getByRole('alert').filter({hasText:'현재 연쇄 교환을 사용할 수 없습니다'}).waitFor()
  assert.equal(await reads(),before)
  assert.equal(await field('변경 요청 사유').isDisabled(),false)
  assert.equal(await button('보내지 않은 요청 입력 비우기').isDisabled(),false)
  assert.equal(await button('변경 전후 미리보기').isDisabled(),true)
  await page.evaluate(()=>{
    const [one,two]=window.view.lessons
    // 재조회한 판에서 맞교환과 비어 있는 네 번째 교시로의 이동을 허용한다.
    two.allowedTargets.push(one.time)
    one.allowedTargets.push(Object.fromEntries(Object.entries(one.time).map(([k,v])=>[k,new Date(Date.parse(v)+3*3600000).toISOString()])))
    one.version++
    window.holdNextRead=true
  })
  await button('입력 유지하고 시간표 다시 조회').click()
  await page.waitForFunction(()=>typeof window.releaseRead==='function')
  assert.equal(await field('변경 요청 사유').count(),0)
  await page.evaluate(()=>window.releaseRead())
  await page.getByRole('list',{name:'연쇄 교환 이동 순서'}).waitFor()
  assert.equal(await reads(),before+1)
  assert.equal(await button('입력 유지하고 시간표 다시 조회').count(),0)
  assert.equal(await field('변경 요청 사유').inputValue(),chainDraft(3).reason)
  assert.equal(await field('변경할 내 수업').inputValue(),'one')
  assert.equal(await field('둘째 수업').inputValue(),'two')
  assert.equal(await field('셋째 수업').inputValue(),'three')
  assert.equal((await exchangeCalls()).length,1)
  await field('요청할 변경 종류').selectOption('swap')
  await field('교환할 상대 수업').selectOption('two')
  await preview()
  await field('요청할 변경 종류').selectOption('move')
  await field('이동할 공식 시간').selectOption({index:2})
  await preview()
  const inputs=(await exchangeCalls()).map(c=>c.args.p_input)
  assert.deepEqual(inputs.map(i=>[i.kind,i.expectedVersion]),[['chain',3],['swap',4],['move',4]])
  assert.ok(inputs.every(i=>i.reason===chainDraft(3).reason))
  assert.equal(await button('내 동의와 변경 요청 보내기').isDisabled(),true)
  assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
await check('연쇄 교환의 수업 수를 고치면 기존 미리보기와 동의를 지우고 첫 자리로 못 가는 마지막 수업을 제외한다',async()=>{
  await composeChain(4);await preview()
  await field('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다').check()
  await field('연쇄 교환 수업 수').selectOption('3')
  assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0)
  assert.equal(await button('변경 전후 미리보기').isDisabled(),true)
  await page.getByText(/셋째 수업으로 옮길 수 있는 후보가 없습니다/).waitFor()
  await field('연쇄 교환 수업 수').selectOption('4')
  await field('넷째 수업').selectOption('four')
  await preview()
  assert.equal(await button('내 동의와 변경 요청 보내기').isDisabled(),true)
  assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
await check('교사 중복·공동 수업·다른 학급·다른 주·길이가 다른 후보를 제외하고 재조회 시 선택과 사유를 보관한다',async()=>{
  // 조회 창의 첫 주를 수업 주로 맞춰 요일에 관계없이 다음 주 후보도 서버 계약 범위에 둔다.
  await openEditorDraft(undefined,chainDraft(3))
  await page.getByRole('list',{name:'연쇄 교환 이동 순서'}).waitFor()
  await page.evaluate(()=>{
    const [one,two,three]=window.view.lessons
    const nextWeek=Object.fromEntries(Object.entries(two.time).map(([k,v])=>[k,new Date(Date.parse(v)+7*86400000).toISOString()]))
    const short={...two.time,endsAt:two.time.endsAt.replace(':45:00.',':30:00.')}
    one.allowedTargets.push(nextWeek,short)
    const cases=[{teachers:one.teachers},{teachers:[...two.teachers,...three.teachers]},{groupNames:['2반']},{time:nextWeek},{time:short}]
    cases.forEach((patch,i)=>window.view.lessons.push({...structuredClone(two),...patch,id:'candidate-'+i}))
    three.allowedTargets=[]
    window.refresh()
  })
  await page.getByText(/셋째 수업으로 옮길 수 있는 후보가 없습니다/).waitFor()
  assert.deepEqual(await field('둘째 수업').locator('option').evaluateAll(rows=>rows.map(r=>r.value)),['','two'])
  assert.equal(await field('셋째 수업').locator('option:checked').innerText(),'이전 선택 · 재확인 필요')
  assert.equal(await field('변경 요청 사유').inputValue(),chainDraft(3).reason)
  assert.equal(await button('변경 전후 미리보기').isDisabled(),true)
  assert.deepEqual(await exchangeCalls(),[])
})
for(const decline of [true,false])await check('연쇄 교환 '+(decline?'참여 교사가 거절':'신청자가 철회')+'하면 모든 수업을 원래대로 보존한다',async()=>{
  await composeChain(3);await preview();await submit()
  await page.getByText('관련 교사 동의 대기',{exact:true}).waitFor()
  if(decline)await asViewer('other')
  await action(decline?'동의하지 않음':'요청 철회')
  await page.getByText(decline?'거절됨':'요청 철회',{exact:true}).waitFor()
  await untouched()
  assert.equal(await button('승인하고 시간표에 반영').count(),0)
  assert.equal(await page.evaluate(()=>window.actualWrites),2)
})
await openEditorDraft()
await page.waitForFunction(()=>document.querySelector('[aria-label="교환할 상대 수업"]')?.value==='two')
assert.equal(await page.getByLabel('요청할 변경 종류',{exact:true}).inputValue(),'swap')
assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one')
assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),editorDraft.reason)
assert.deepEqual(await exchangeCalls(),[])
await preview()
assert.deepEqual((await exchangeCalls()).map(c=>c.args.p_input),[editorDraft])
assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true)
assert.equal(await page.evaluate(()=>window.actualWrites),0)
passed.push('학급표 편집기에서 온 두 교시와 사유는 직접 미리보기를 누르기 전까지 입력만 채운다')
console.log('  ✓ '+passed.at(-1))
for(const staleId of ['one','two']){
  await openEditorDraft(staleId)
  await page.getByRole('alert').filter({hasText:'수업 판이나 허용 시간'}).waitFor()
  assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'')
  assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'')
  assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'')
  assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).isDisabled(),true)
  assert.deepEqual(await exchangeCalls(),[])
}
passed.push('편집기에서 고른 두 교시 중 한쪽이라도 판이 달라지면 교환 초안을 채우지 않는다')
console.log('  ✓ '+passed.at(-1))
await check('정상 전송 대기와 응답 유실 안내를 구별하고 같은 번호로만 결과를 복구한다',async()=>{
 await compose('move');await preview();await page.evaluate(()=>{window.holdNextExecute=true;window.failOnce=true});
 await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();
 await page.waitForFunction(()=>typeof window.releaseExecute==='function');
 await page.getByRole('heading',{name:'시간표 요청을 처리하고 있습니다',exact:true}).waitFor();
 assert.equal(await page.getByRole('heading',{name:'원래 요청의 결과 확인이 필요합니다',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'처리 결과 확인 중…',exact:true}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.actualWrites),0);
 await page.evaluate(()=>window.releaseExecute());
 await page.getByRole('heading',{name:'원래 요청의 결과 확인이 필요합니다',exact:true}).waitFor();
 await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).click();
 await page.getByText('담당자 승인 대기',{exact:true}).waitFor();
 const calls=await page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_execute')));
 assert.equal(calls.length,2);assert.equal(calls[0].args.p_request_key,calls[1].args.p_request_key);assert.equal(calls[1].args.p_recover_only,true);
 assert.equal(await page.evaluate(()=>window.actualWrites),1);assert.equal(await page.evaluate(()=>window.pending.count()),0);
});
await check('같은 날 같은 반의 연속 수업은 학교 시각으로 구별하고 상대·이동·미리보기까지 같은 수업을 유지한다',async()=>{
  await page.setViewportSize({width:320,height:740})
  const date=await page.evaluate(()=>{
    const [mine,peer]=window.view.lessons
    const times=['00','01','02','03','04'].map(hour=>({startsAt:window.future+'T'+hour+':00:00.000Z',endsAt:window.future+'T'+hour+':45:00.000Z'}))
    window.view.lessons=[mine,mine,peer,peer].map((row,i)=>({...structuredClone(row),id:crypto.randomUUID(),label:i<2?'수학':'과학',time:times[i],allowedTargets:times}))
    window.refresh()
    return window.future
  })
  const own=field('변경할 내 수업'),other=field('교환할 상대 수업')
  await own.locator('option').filter({hasText:'수학'}).nth(1).waitFor({state:'attached'})
  const options=await own.locator('option').allTextContents()
  const shortDate=date.slice(5).split('-').map(Number).join('/')
  assert.ok(options[1].startsWith(shortDate+'('))
  assert.match(options[1],/09:00–09:45 · 수학 · 1학년 1반/)
  assert.match(options[2],/10:00–10:45 · 수학 · 1학년 1반/)
  assert.doesNotMatch(options.join(' '),/수학 \(\d+\)|\d+교시|[0-9a-f]{8}-[0-9a-f]{4}/)
  await own.selectOption({index:2})
  await page.locator('.tt-exchange-compose .ttops-lesson').filter({hasText:date+' 10:00–10:45'}).waitFor()
  const peers=await other.locator('option').filter({hasText:'과학'}).allTextContents()
  assert.match(peers[0],/11:00–11:45 · 과학 · 1학년 1반/)
  assert.match(peers[1],/12:00–12:45 · 과학 · 1학년 1반/)
  await other.selectOption({label:peers[1]})
  const route=page.getByRole('list',{name:'수업별 변경 전후'}).getByRole('listitem')
  assert.match(await route.first().innerText(),/10:00–10:45[\s\S]*12:00–12:45/)
  assert.match(await route.last().innerText(),/12:00–12:45[\s\S]*10:00–10:45/)
  await field('변경 요청 사유').fill('연속 수업 중 뒤 수업 교환')
  await preview()
  const previewList=page.getByRole('region',{name:'수업 변경 미리보기'}).locator('.ttops-changes > li')
  assert.match(await previewList.first().innerText(),/10:00–10:45[\s\S]*12:00–12:45/)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await field('요청할 변경 종류').selectOption('move')
  await own.selectOption({index:2})
  const move=field('이동할 공식 시간')
  const last=await move.locator('option').last().textContent()
  assert.match(last,/13:00–13:45/)
  await move.selectOption({label:last})
  assert.match(await route.first().innerText(),/10:00–10:45[\s\S]*13:00–13:45/)
  await preview()
  assert.match(await previewList.first().innerText(),/10:00–10:45[\s\S]*13:00–13:45/)
  assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
await check('재조회가 늦어져도 최신 내 수업과 상호 허용되는 미래 교환 후보만 선택한다',async()=>{
  await page.evaluate(()=>{
    const copy=structuredClone(window.view.lessons[1]);copy.id='wrong';copy.label='시간이 맞지 않는 수업';copy.allowedTargets=[];window.view.lessons.push(copy)
    const short=structuredClone(window.view.lessons[1]);short.id='short';short.label='교시 길이가 다른 수업';short.time.endsAt=short.time.endsAt.replace(':45:00.',':30:00.');window.view.lessons[0].allowedTargets.push(structuredClone(short.time));window.view.lessons.push(short)
    const past=structuredClone(window.view.lessons[0]);past.id='past';past.label='지난 수업';const today=new Date().toISOString().slice(0,10);past.time={startsAt:today+'T00:00:00.000Z',endsAt:today+'T00:45:00.000Z'};if(Date.parse(past.time.startsAt)<Date.now())window.view.lessons.push(past)
    window.holdNextRead=true;window.refresh()
  })
  // 응답을 잡아 두어 재조회 중 선택지가 없는 순간을 매번 재현한다. 고정 시간이나 시험 재시도에 기대지 않는다.
  await page.waitForFunction(()=>typeof window.releaseRead==='function')
  await page.getByRole('status').filter({hasText:'시간표 운영 연결을 확인하고 있습니다…'}).waitFor()
  const own=page.getByLabel('변경할 내 수업',{exact:true})
  assert.equal(await own.locator('option').count(),0)
  await page.evaluate(()=>window.releaseRead())
  // 필드의 이전 DOM이 잠깐 보일 수 있으므로 최신 응답의 실제 선택지가 생길 때까지 기다린다.
  await own.locator('option[value="one"]').waitFor({state:'attached'})
  assert.deepEqual(await own.locator('option').evaluateAll(options=>options.map(o=>o.value)),['','one'])
  await own.selectOption('one')
  const other=page.getByLabel('교환할 상대 수업',{exact:true})
  await other.locator('option[value="two"]').waitFor({state:'attached'})
  assert.deepEqual(await other.locator('option').evaluateAll(options=>options.map(o=>o.value)),['','two'])
  await page.getByLabel('요청할 변경 종류',{exact:true}).selectOption('move')
  const targets=page.getByLabel('이동할 공식 시간',{exact:true}).locator('option')
  await targets.nth(2).waitFor({state:'attached'})
  assert.equal(await targets.count(),3)
})
await check('교환 미리보기 뒤 명시 확인을 거쳐 본인 동의와 상대 동의 대기를 기록한다',async()=>{await compose();await preview();const region=page.getByRole('region',{name:'수업 변경 미리보기'});assert.match(await region.innerText(),/국어 수업/);assert.match(await region.innerText(),/과학 수업/);assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);await submit();await page.getByText('관련 교사 동의 대기',{exact:true}).waitFor();const state=await page.evaluate(()=>({request:window.view.requests[0],lessons:window.view.lessons,original:window.originalLessons}));assert.equal(state.request.participants.find(p=>p.id==='m').response,'accepted');assert.equal(state.request.participants.find(p=>p.id==='other').response,'pending');assert.deepEqual(state.lessons,state.original)})
await check('한 교사 수업 이동은 본인 동의 후 담당자 승인 대기이며 실제 수업은 그대로다',async()=>{await compose('move');await preview();await submit();await page.getByText('담당자 승인 대기',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'승인하고 시간표에 반영',exact:true}).count(),0);assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true)})
await check('사유가 달라지면 이전 미리보기와 확인 동의를 폐기한다',async()=>{await compose();await preview();await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByLabel('변경 요청 사유',{exact:true}).fill('수정한 업무상 사유');assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('서버가 행사 충돌을 제시하면 요청 제출을 막고 이유를 보여 준다',async()=>{await compose();await page.evaluate(()=>window.blocked=true);await preview();await page.getByText('학교 행사와 시간이 겹칩니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('상대 요청에 동의해도 담당자 승인 전에는 수업을 바꾸지 않는다',async()=>{await request('incoming');await action('변경안에 동의');await page.getByText('담당자 승인 대기',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true);const call=await page.evaluate(()=>window.calls.find(c=>c.name.endsWith('_execute')).args.p_command);assert.deepEqual(call,{kind:'action',requestId:'request-existing',expectedVersion:1,proposalHash:'a'.repeat(64),action:'accept'})})
await check('동의 거절은 요청만 종료하고 실제 수업은 보존한다',async()=>{await request('incoming');await action('동의하지 않음');await page.getByText('거절됨',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true)})
await check('승인 담당자 최종 확인 뒤 두 수업을 함께 반영한다',async()=>{await request('manager');await action('승인하고 시간표에 반영');await page.getByText('시간표 반영 완료',{exact:true}).waitFor();const rows=await page.evaluate(()=>({actual:window.view.lessons,old:window.originalLessons}));assert.deepEqual(rows.actual[0].time,rows.old[1].time);assert.deepEqual(rows.actual[1].time,rows.old[0].time);assert.deepEqual(rows.actual.map(l=>l.version),[2,2])})
await check('승인 거절과 요청자 철회를 구분하며 본인 최종 승인 버튼은 없다',async()=>{await request('manager');await action('승인하지 않음');await page.getByText('거절됨',{exact:true}).waitFor();await page.evaluate(()=>{window.actualWrites=0;window.addRequest('own')});await page.getByRole('button',{name:'요청 철회',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'승인하고 시간표에 반영',exact:true}).count(),0);await action('요청 철회');await page.getByText('요청 철회',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true)})
await check('요청의 판과 해시가 바뀌면 기존 응답 확인을 다시 사용하지 못한다',async()=>{await request('incoming');await page.getByRole('button',{name:'변경안에 동의',exact:true}).click();await page.getByLabel('현재 수업과 변경 내용을 확인했습니다',{exact:true}).check();await page.evaluate(()=>{window.view.requests[0].version=2;window.view.requests[0].proposalHash='b'.repeat(64);window.refresh()});await page.getByRole('region',{name:'변경 요청 응답 확인'}).waitFor({state:'detached'});await page.getByRole('button',{name:'변경안에 동의',exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'변경 요청 응답 확인'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('배경 조회 오류는 입력을 숨겼다가 복구하며 두 단계 입력 폐기로 이동 잠금을 푼다',async()=>{await compose();await page.evaluate(()=>{window.failRead=true;window.refresh()});await page.getByRole('heading',{name:'시간표 운영 자료를 불러오지 못했습니다',exact:true}).waitFor();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.locked),true);await page.evaluate(()=>window.failRead=false);await page.getByRole('button',{name:'운영 연결 다시 확인',exact:true}).click();await page.getByLabel('변경 요청 사유',{exact:true}).waitFor();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'학교 연수 일정으로 요청합니다');await page.evaluate(()=>{window.failRead=true;window.refresh()});await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).click();await page.getByRole('button',{name:'입력 버리고 메뉴 잠금 해제',exact:true}).click();await page.waitForFunction(()=>window.locked===false)})
await check('응답이 끊긴 요청은 단일 잠금과 원래 키를 보존하고 재연결 후 조회만 한다',async()=>{
// 확정과 교환을 모두 할 수 있는 담당자에게서 두 작업의 공통 잠금을 검사한다.
// 일반 교사에게는 확정 탭 자체가 표시되지 않으므로 먼저 서버 권한을 명시한다.
await page.evaluate(()=>{window.view.canPublish=true;window.refresh()});
const publication=page.getByRole('button',{name:/^시간표 확정/});await publication.waitFor();assert.equal(await publication.isDisabled(),false);
await compose();await preview();await page.evaluate(()=>window.failOnce=true);await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).waitFor();assert.equal(await publication.isDisabled(),true);assert.equal(await page.getByRole('button',{name:'공유 시간표',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).count(),0);
await page.evaluate(()=>{window.root.unmount();window.mount()});await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).waitFor();assert.equal(await publication.isDisabled(),true);await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).click();await page.waitForFunction(()=>window.pending.count()===0);await page.getByText('관련 교사 동의 대기',{exact:true}).waitFor();assert.equal(await publication.isDisabled(),false);
const calls=await page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_execute')));assert.equal(calls.length,2);assert.equal(calls[0].args.p_recover_only,false);assert.equal(calls[1].args.p_recover_only,true);assert.equal(calls[0].args.p_request_key,calls[1].args.p_request_key);assert.deepEqual(calls[0].args.p_command,calls[1].args.p_command);assert.equal(await page.evaluate(()=>window.actualWrites),1)
})
await check('복구 권한 거절은 기존 요청을 지우거나 새 요청을 만들지 않는다',async()=>{await compose();await preview();await page.evaluate(()=>window.failOnce=true);await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).waitFor();await page.evaluate(()=>window.recoverDenied=true);await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).click();await page.getByRole('alert').filter({hasText:'현재 계정으로'}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),1)})
await check('재조회 뒤 늦게 도착한 미리보기는 새 자료에 표시하지 않는다',async()=>{await compose();await page.evaluate(()=>window.delayPreview=true);await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).click();await page.waitForFunction(()=>Boolean(window.releasePreview));await page.evaluate(()=>{window.view.lessons[0].version=2;window.refresh()});await page.getByLabel('변경 요청 사유',{exact:true}).waitFor();await page.evaluate(()=>window.releasePreview());await page.waitForFunction(()=>!document.querySelector('fieldset[disabled]'));assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('교환 가능한 후보가 없으면 이유를 안내하고 미리보기를 비활성화한다',async()=>{await page.evaluate(()=>{window.view.lessons[1].allowedTargets=[];window.refresh()});await page.getByLabel('변경할 내 수업',{exact:true}).selectOption('one');await page.getByText('현재 기간에 시간이 맞는 교환 후보가 없습니다. 조회 기간이나 담당자가 정한 허용 시간을 확인해 주세요.',{exact:true}).waitFor();await page.getByLabel('변경 요청 사유',{exact:true}).fill('연수');assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).isDisabled(),true)})
await check('요청 권한이 회수되면 기존 미리보기와 입력은 숨기고 복귀 뒤에는 다시 검토한다',async()=>{await compose();await preview();await page.evaluate(()=>{window.view.canRequest=false;window.view.lessons[0].canRequest=false;window.refresh()});await page.getByText('새 변경 요청 권한이 없습니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).count(),0);await page.evaluate(()=>{window.view.canRequest=true;window.view.lessons[0].canRequest=true;window.refresh()});await page.getByLabel('변경 요청 사유',{exact:true}).waitFor();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'학교 연수 일정으로 요청합니다');assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('미리보기 확인 기한이 지나면 새 요청을 보내지 못한다',async()=>{await compose();await preview();await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.evaluate(()=>{const future=Date.now()+600001;Date.now=()=>future});await page.getByText('확인 기한이나 입력이 달라졌습니다. 변경 전후를 다시 확인해 주세요.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('만료된 요청은 동의뿐 아니라 거절·철회도 새 명령을 보내지 않는다',async()=>{await request('incoming');await page.getByRole('button',{name:'동의하지 않음',exact:true}).click();await page.getByLabel('현재 수업과 변경 내용을 확인했습니다',{exact:true}).check();await page.evaluate(()=>{const future=Date.now()+600001;Date.now=()=>future});await page.getByText('요청의 판 또는 기한이 바뀌었습니다. 최신 요청을 다시 확인해 주세요.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name: /^(승인하고 시간표에 반영|확인한 변경에 동의|확인한 요청 철회|확인한 요청 반려)$/}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'동의하지 않음',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('요청자 철회 버튼도 확인 기한이 지나면 비활성화한다',async()=>{await request('own');await page.evaluate(()=>{const future=Date.now()+600001;Date.now=()=>future});await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='요청 철회'&&button.disabled));assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('320px에서 전후 비교가 넘치지 않고 입력·요청을 영속 저장하지 않는다',async()=>{await compose();await preview();await page.setViewportSize({width:320,height:740});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(await page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length})),{local:0,session:0});if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'timetable-exchanges-320.png'),fullPage:true});await page.setViewportSize({width:1280,height:900});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'timetable-exchanges-1280.png'),fullPage:true})}})
await check('교환 전용 화면은 관리 기능·학급 연결을 열지 않고 추천 후 직접 요청한다',async()=>{
  await page.evaluate(()=>{
    window.root.unmount()
    window.calls=[];window.exchangeOnly=true;window.enableNext=true;window.initialDate=window.future
    window.mount()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('변경할 내 수업',{exact:true}).waitFor()
  await button('공유 시간표').click()
  await page.locator('.ttboard-lesson').first().click()
  await button('이 수업 변경 요청').waitFor()
  assert.equal(await page.getByLabel('학급 찾기',{exact:true}).count(),0)
  assert.doesNotMatch(await page.locator('body').innerText(),/실시 기록|대강 요청|엑셀|시간표 확정/)
  await button('이 수업 변경 요청').click()
  await page.getByText('시간표에서 선택한 수업으로 변경 요청을 시작합니다.',{exact:true}).waitFor()
  assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one')
  await page.getByLabel('변경 요청 사유',{exact:true}).fill('합성 학교 일정')
  await button('가능한 교환안 추천받기').click()
  await button('후보 1 선택').click()
  await preview();await submit()
  await page.getByText('관련 교사 동의 대기',{exact:true}).waitFor()
  const calls=await page.evaluate(()=>window.calls.map(c=>c.name))
  assert(calls.includes('workhub_timetable_operations_recommend'))
  assert(calls.every(name=>/^workhub_timetable_operations_(readiness|get|recommend|exchange_preview|execute)$/.test(name)))
})
await check('교환 전용 화면에서는 보관된 다른 운영 업무 입력과 원번호를 복구·삭제하지 않는다',async()=>{
  await page.evaluate(()=>{
    window.root.unmount()
    window.exchangeOnly=true;window.view.canPublish=true
    for(const slot of ['timetable-publish','timetable-school-day','timetable-interventions-form']) {
      window.drafts.bind(window.memberScope(),slot).save({description:'유지할 관리 입력'})
    }
    window.mount()
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  await compose()
  assert.equal(await button('시간표 확정').count(),0)
  await button('공유 시간표').click()
  await button('보관한 입력 정리').click()
  await button('입력 버리고 메뉴 잠금 해제').click()
  assert.deepEqual(await page.evaluate(()=>window.drafts.dirtySlots(window.memberScope()).sort()),
    ['timetable-interventions-form','timetable-publish','timetable-school-day'])
  await page.evaluate(()=>{
    window.pending.put(window.memberScope(),'timetableOperations',{key:'other-original-key',command:{kind:'publish'}})
  })
  await page.getByText(/다른 시간표 업무의 처리 결과가 아직 확인되지 않았습니다/).waitFor()
  assert.equal(await button('원래 요청 결과만 다시 확인').count(),0)
  assert.equal(await page.evaluate(()=>window.pending.count()),1)
  assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
for(const [button,expected] of [['승인하고 시간표에 반영','applied'],['승인하지 않음','rejected']]) {
  await check('지정 담당자는 본인 요청도 전원 동의 후 별도로 확인한다 · '+button,async()=>{
    await page.evaluate(()=>{
      window.view.canPublish=true
      window.addRequest('own')
      Object.assign(window.view.requests[0],{canSelfApprove:true,actions:['withdraw','approve','rejectApproval']})
      window.refresh()
    })
    await page.getByRole('button',{name:'내 승인 1건 보기',exact:true}).click()
    await page.getByText(/지정 승인 담당자는 본인이 참여한 변경도/).waitFor()
    assert.equal(await page.getByText(/본인이 요청한 변경은 다른 승인 담당자/).count(),0)
    assert.equal(await page.evaluate(()=>window.actualWrites),0)
    await action(button)
    assert.equal(await page.evaluate(()=>window.view.requests[0].state),expected)
    assert.equal(await page.evaluate(()=>window.actualWrites),1)
    assert.equal(await page.evaluate(()=>window.calls.some(c=>'canSelfApprove' in (c.args.p_command??{}))),false)
  })
}
await check('내 수업·상대 검색은 학급과 식별 번호를 찾고 검색 밖 선택도 보존한다',async()=>{
  await page.evaluate(()=>{const copy=structuredClone(window.view.lessons[0]);copy.id='one-more';copy.groupNames=['2학년 3반'];window.view.lessons.push(copy);window.refresh()})
  await page.getByLabel('변경할 내 수업',{exact:true}).locator('option[value="one-more"]').waitFor({state:'attached'});
  await page.getByLabel('내 수업 찾기',{exact:true}).fill('２학년 one-more');const own=page.getByLabel('변경할 내 수업',{exact:true});assert.deepEqual(await own.locator('option').evaluateAll(rows=>rows.map(row=>row.value)),['','one-more']);assert.match(await own.locator('option[value="one-more"]').innerText(),/국어 수업 \[one-more\].*2학년 3반/)
  await own.selectOption('one-more');await page.getByLabel('내 수업 찾기',{exact:true}).fill('없는학급');assert.equal(await own.inputValue(),'one-more');assert.equal(await own.locator('option[value="one-more"]').count(),1)
  await page.getByLabel('교환할 상대 수업',{exact:true}).selectOption('two');await page.getByLabel('교환 상대 찾기',{exact:true}).fill('없는교사');assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');await page.getByText(/검색 밖의 선택한 수업도 유지합니다/).waitFor();assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
await check('검색 입력은 승인 미리보기와 요청 대상을 바꾸거나 RPC를 보내지 않는다',async()=>{
  await compose();await preview();const before=await page.evaluate(()=>window.calls.length);await page.getByLabel('교환 상대 찾기',{exact:true}).fill('없는사람');await page.getByLabel('내 수업 찾기',{exact:true}).fill('다른날짜');assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one');assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기',exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.calls.length),before)
})
await check('주중 재확정된 시간표에서 연쇄 교환 후보를 같은 판으로 한정하고 같은 판 복구 후 다시 표시한다',async()=>{
  await page.setViewportSize({width:360,height:810})
  await page.evaluate(()=>{
    window.setupChain(3)
    window.view.exchangeRules=Object.fromEntries(window.view.lessons.map(l=>[l.id,{scope:(l.id==='two'?'b':'a').repeat(64),locked:false}]))
  })
  await field('요청할 변경 종류').selectOption('chain')
  await field('변경할 내 수업').selectOption('one')
  await page.getByText(/연쇄 교환에는 같은 시간표로 함께 확정한 수업만/).waitFor()
  assert.equal(await field('둘째 수업').locator('[value=two]').count(),0)
  await page.evaluate(()=>{window.view.exchangeRules.two.scope='a'.repeat(64);window.refresh()})
  await field('둘째 수업').locator('[value=two]').waitFor({state:'attached'})
  assert.equal((await exchangeCalls()).length,0)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
})
await check('동의 후 고정된 수업은 좁은 화면에서도 승인 전 확인하며 반려는 가능하다',async()=>{
  await page.setViewportSize({width:360,height:810})
  await request('manager')
  await page.evaluate(()=>{
    window.view.exchangeRules={one:{scope:'a'.repeat(64),locked:true},two:{scope:'a'.repeat(64),locked:false}}
    Object.assign(window.view.lessons[0],{canRequest:false,allowedTargets:[]})
    window.refresh()
  })
  await page.getByText(/동의와 승인을 보류했습니다/).waitFor()
  assert.equal(await button('승인하고 시간표에 반영').isDisabled(),true)
  assert.equal(await button('승인하지 않음').isEnabled(),true)
  await page.getByText(/고정되었거나 편성 기준 확인이 필요한 내 수업/).click()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false)
  assert.equal((await exchangeCalls()).length,0)
})
await check('교환 상대가 최신 조건에서 사라지면 이전 ID를 표시하고 사유를 보존한다',async()=>{
  await compose();await page.evaluate(()=>{window.view.lessons[1].allowedTargets=[];window.refresh()});await page.getByText('선택했던 상대 수업의 현재 시간·판·허용 조건을 다시 확인해야 합니다. 사유와 기존 선택은 보관했습니다.',{exact:true}).waitFor();assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'학교 연수 일정으로 요청합니다');assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});writeFileSync(join(process.env.WORKHUB_QA_OUTPUT,'timetable-exchanges-results.json'),JSON.stringify({passed,errors,external},null,2))}console.log('시간표 교환 브라우저 검사: '+passed.length+'개 통과')
}catch(error){console.log(await page.locator('body').innerText());throw error}finally{await browser.close()}
