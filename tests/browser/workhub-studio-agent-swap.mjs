import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {launchBrowser} from './launch-browser.mjs'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'

// 배정 조회 경계만 합성 자료로 대체한다. 질문 해석·교환 판정·교사 부담·요청서 전달은 실제 화면을 거친다.
const bundle=await build({stdin:{resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx',contents:`
  import {createRoot} from 'react-dom/client'
  import {TimetableAgent} from './apps/workhub/src/timetable/studio/TimetableAgent'
  import {computeHours} from './apps/workhub/src/timetable/studio/analysis'
  import theme from './apps/workhub/src/timetable/studio/hours.css?inline'
  const today='2026-12-15',date='2026-12-16',group={id:'class',name:'1-1'}
  const names=window.cycle?['수학','과학','영어']:['수학','과학']
  const people=names.map((subject,i)=>({id:'m'+i,name:subject+' 선생님'}))
  const rooms=names.map((subject,i)=>({id:'r'+i,name:subject+'실'}))
  const slots=names.map((_,i)=>({id:'s'+i,day:3,period:i+1,start:540+i*55,end:585+i*55}))
  const teachers=people.map((p,i)=>({name:p.name,id:'t'+i,kind:'person'}))
  const courses=names.map((subject,i)=>({id:'c'+i,subject,name:subject,teacherId:teachers[i].id,classId:group.id,weeklyHours:1}))
  const plan={id:'p',termId:'term',from:'2026-09-01',until:'2027-01-01',
    classes:[{...group,grade:1,number:1}],teachers,courses,slots,
    lessons:courses.map((c,i)=>({id:'w'+i,courseId:c.id,slotId:slots[i].id}))}
  const basis={id:'basis',revision:1,termId:'term',sourceFingerprint:'sample',unsupportedFeatures:[],fixed:[],unavailable:[],
    resources:[group,...people,...rooms].map(({id,name})=>({id,label:name,kind:id==='class'?'class':id[0]==='m'?'teacher':'room',capacity:1})),
    slots:slots.map(s=>({id:s.id,day:3,startMinute:s.start,endMinute:s.end,periods:1})),
    lessons:courses.map((c,i)=>({id:'l'+i,courseId:c.id,label:c.name,periods:1,allowedSlotIds:slots.map(s=>s.id),
      resourceIds:[people[i].id,group.id,rooms[i].id]}))}
  const times=slots.map(s=>({startsAt:new Date(Date.parse(date)+(s.start-540)*60000).toISOString(),
    endsAt:new Date(Date.parse(date)+(s.end-540)*60000).toISOString()}))
  const lessons=courses.map((c,i)=>({id:'op'+i,version:i+4,label:c.name,teachers:[people[i]],state:'scheduled',
    time:times[i],allowedTargets:[times[(i+1)%names.length]],canRequest:i===1,roomNames:[rooms[i].name],groupNames:[group.name]}))
  const references=lessons.map((l,i)=>({lessonId:l.id,version:l.version,groups:[group],rooms:[rooms[i]]}))
  const day={roster:{date,available:true,timeZone:'Asia/Seoul',plans:[plan]},members:new Map(teachers.map((t,i)=>[t.id,people[i].id])),
    basis,complete:true,lessons,references,asOf:'2026-12-15T14:00:00.000Z'}
  const rows=courses.map((c,i)=>[date,2,group.name,i+1,c.name,c.subject,'수업·활동'])
  const report=computeHours(rows,[{className:group.name,subject:'수학',hours:4}],today,today)
  const register={year:2026,rows,cutoff:today,coverageEnd:date,internal:{version:1,canConfirm:true},desk:{pending:0}}
  window.calls=[]
  window.reads=0
  window.mockDays=async dates=>{
    window.reads++
    if(dates.join(',')!==date)throw new Error('다른 날짜 조회')
    if(window.hold)await new Promise(resolve=>window.release=resolve)
    if(window.fail)throw new Error('배정 조회 실패')
    const result=structuredClone(day)
    if(window.incomplete)result.references[0].version++
    if(window.multiple)result.lessons.forEach(l=>l.allowedTargets=times)
    if(window.changed){
      result.lessons[0].version++
      result.references[0].version++
    }
    result.pendingLessonIds=new Set(window.block?['op1']:[])
    return new Map([[date,result]])
  }
  const context={connection:{},member:{id:window.viewer??'m1',schoolId:'s'},report,current:true,hoursStatus:'school',
    onAccessLost:()=>window.calls.push('lost'),onOpenExchange:(date,input)=>window.calls.push({date,input})}
  const root=createRoot(document.getElementById('root'))
  root.render(<section className="hr-studio"><style>{theme}</style>
    <TimetableAgent current canConfirm date={today} register={register} report={report} context={context}
      onDesk={intent=>window.calls.push(intent)} onGo={()=>window.calls.push('go')}
      onSonnet={()=>window.calls.push('paid')} onBack={()=>window.calls.push('back')}/>
  </section>)
`},jsx:'automatic',bundle:true,format:'iife',loader:{'.css':'text'},write:false,
plugins:[{name:'synthetic-day',setup(b){
  b.onLoad({filter:/[\\/]studio[\\/]availability-source\.ts$/},()=>({
    contents:'export const loadAvailability=(_connection,_member,dates)=>window.mockDays(dates)'
  }))
}}]})
const browser=await launchBrowser()
try{
  const page=await browser.newPage({viewport:{width:1240,height:880}})
  page.setDefaultTimeout(6000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{errors.push(route.request().url());return route.abort()})
  await page.setContent('<main id="root"></main>')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const ask=page.getByRole('textbox',{name:'시간표 질문'})
  const send=async()=>{await ask.fill('1-1 12월 16일 1교시 교환 후보 찾아줘');await ask.press('Enter')}
  const choices=page.getByRole('region',{name:'교환 후보 비교'})
  const open=choices.getByRole('button',{name:'교환 요청서 열기',exact:true})
  const chainOpen=choices.getByRole('button',{name:'연쇄 교환 요청서 열기',exact:true})
  const reset=page.getByRole('button',{name:'새 대화'})
  const calls=()=>page.evaluate(()=>window.calls)
  await send()
  await open.waitFor()
  assert.match(await choices.innerText(),/하루 최대 수업 1 → 1건/)
  assert.match(await choices.innerText(),/학년 말 시수 유지/)
  if(process.env.WORKHUB_QA_OUTPUT){
    await mkdir(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
    await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'agent-swap.png'),fullPage:true})
  }
  assert.deepEqual(await calls(),[])
  await page.setViewportSize({width:320,height:720})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  await open.click()
  assert.deepEqual(await calls(),[{date:'2026-12-16',input:{kind:'swap',lessonId:'op1',expectedVersion:5,
    otherLessonId:'op0',otherExpectedVersion:4,reason:'1-1 2026-12-16 1교시 ↔ 2026-12-16 2교시 교환'}}])
  await reset.click()
  await page.evaluate(()=>window.block=true)
  await send()
  await choices.getByText(/동의·승인을 기다리는/).waitFor()
  assert.equal(await open.count(),0)
  await choices.getByRole('button',{name:'교환·승인 현황'}).click()
  assert.deepEqual((await calls()).at(-1),{date:'2026-12-16',input:undefined})
  await reset.click()
  await ask.fill('1-1 12월 16일 1교시와 2교시 맞바꿔줘')
  await ask.press('Enter')
  await choices.getByText('교환 불가',{exact:true}).waitFor()
  assert.equal(await open.count(),0)
  assert.equal(await page.getByRole('button',{name:'변경안 검토'}).count(),0)
  await reset.click()
  await page.evaluate(()=>{window.block=false;window.hold=true})
  await send()
  await page.waitForFunction(()=>!!window.release)
  await reset.click()
  await page.evaluate(async()=>{window.release();await new Promise(requestAnimationFrame)})
  assert.equal(await choices.count(),0)
  assert.equal((await calls()).length,2)
  assert.deepEqual(errors,[])
  console.log('✓ 대화로 교환 후보 조회·두 교사와 교실 대조·요청서 전달·승인 대기 차단·늦은 응답·320px')
  await page.goto('about:blank')
  await page.setContent('<main id="root"></main>')
  await page.evaluate(()=>window.cycle=true)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await send()
  await choices.getByText(/교환 가능한 수업을 찾지 못했어요/).waitFor()
  await choices.getByRole('button',{name:'연쇄 교환'}).click()
  const editor=choices.getByRole('button',{name:'주간 편집기에서 검토'})
  await editor.waitFor()
  assert.equal(await choices.getByRole('listitem').count(),3)
  assert.match(await choices.innerText(),/부족 시수 해소 0시간/)
  assert.match(await choices.innerText(),/1과목의 연간 예상 부족 3시간 유지/)
  assert.equal(await open.count(),0)
  await chainOpen.waitFor()
  assert.match(await choices.innerText(),/전원 동의 후 지정 승인자는 본인이 참여한 교환도 승인할 수 있습니다/)
  assert.doesNotMatch(await choices.innerText(),/참여하지 않은 관리자/)
  assert.deepEqual(await calls(),[])
  const beforeRequest=await page.evaluate(()=>window.reads)
  await chainOpen.click()
  await page.waitForFunction(()=>window.calls.length===1)
  assert.equal(await page.evaluate(()=>window.reads),beforeRequest+1)
  assert.deepEqual(await calls(),[{date:'2026-12-16',input:{
    kind:'chain',lessonId:'op1',expectedVersion:5,reason:'1-1 수업 3개 연쇄 교환',
    others:[{lessonId:'op2',expectedVersion:6},{lessonId:'op0',expectedVersion:4}],
  }}])
  await page.evaluate(()=>window.calls=[])
  await page.evaluate(()=>{
    window.copies=[]
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){
      if(!window.allowCopy)throw new Error('복사 차단')
      window.copies.push(text)
    }}})
  })
  await choices.getByText('교사용 협의문',{exact:true}).click()
  const preview=choices.getByLabel('협의문 미리보기')
  const text=await preview.inputValue()
  assert.match(text,/수학 · 12\/16 1교시 → 12\/16 2교시/)
  assert.doesNotMatch(text,/선생님|실|op[0-9]|m[0-9]|r[0-9]|\d\d:\d\d/)
  assert.deepEqual(await page.evaluate(()=>window.copies),[])
  const copy=choices.getByRole('button',{name:'협의문 복사'})
  await copy.click()
  await choices.getByText(/직접 복사해 주세요/).waitFor()
  assert.ok(await preview.evaluate(el=>el.readOnly&&el.selectionStart===0&&el.selectionEnd===el.value.length))
  await page.evaluate(()=>window.allowCopy=true)
  await copy.click()
  await choices.getByText('복사했어요.').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.copies),[text])
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  const verify=choices.getByRole('button',{name:'교사·교실 다시 확인'})
  const reads=await page.evaluate(()=>window.reads)
  await verify.click()
  await choices.getByText(/선택한 안의 교사·교실과 수업 조건이 같아요/).waitFor()
  assert.equal(await page.evaluate(()=>window.reads),reads+1)
  const alternative=choices.getByRole('group',{name:'연쇄 교환 선택'}).getByRole('button')
  const retry=choices.getByRole('button',{name:'배정 다시 확인'})
  for(const destination of [editor,chainOpen]){
    await page.evaluate(()=>window.changed=!window.changed)
    await destination.click()
    await choices.getByRole('alert').waitFor()
    assert.equal(await editor.count(),0)
    assert.equal(await chainOpen.count(),0)
    assert.equal(await preview.count(),0)
    assert.equal(await alternative.getAttribute('aria-pressed'),'false')
    assert.deepEqual(await calls(),[])
    await alternative.click()
    await editor.waitFor()
    await page.evaluate(()=>window.fail=true)
    await destination.click()
    await retry.waitFor()
    assert.equal(await editor.count(),0)
    assert.equal(await chainOpen.count(),0)
    await page.evaluate(()=>window.fail=false)
    await retry.click()
    await editor.waitFor()
    assert.deepEqual(await calls(),[])
  }
  await page.evaluate(()=>window.block=true)
  await chainOpen.click()
  await choices.getByRole('alert').waitFor()
  await choices.getByText(/만족하는 연쇄 교환이 없어요/).waitFor()
  assert.match(await choices.innerText(),/제약 충돌 예시 · 수업 변경 동의·승인을 기다리는/)
  assert.equal(await editor.count(),0)
  assert.equal(await chainOpen.count(),0)
  await page.evaluate(()=>window.block=false)
  await ask.fill('3교시로')
  await ask.press('Enter')
  await choices.getByText(/만족하는 연쇄 교환이 없어요/).waitFor()
  assert.match(await choices.innerText(),/제약 충돌 예시 · 운영표에서 허용되지 않은 교시/)
  assert.equal(await editor.count(),0)
  await reset.click()
  await page.evaluate(()=>{window.incomplete=true;window.multiple=true})
  await send()
  await choices.getByRole('button',{name:'연쇄 교환'}).click()
  await choices.getByText(/자료 부족/).waitFor()
  assert.doesNotMatch(await choices.innerText(),/교환이 없어요|불가능/)
  assert.equal(await editor.count(),0)
  assert.equal(await chainOpen.count(),0)
  await page.evaluate(()=>window.incomplete=false)
  await verify.click()
  await choices.getByText(/확인한 2안/).waitFor()
  assert.equal(await alternative.count(),2)
  assert.match(await alternative.last().innerText(),/쏠림 완화 0명 · 증가 0명/)
  await alternative.last().click()
  assert.equal(await alternative.last().getAttribute('aria-pressed'),'true')
  assert.match(await preview.inputValue(),/수학 · 12\/16 1교시 → 12\/16 3교시/)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  assert.deepEqual(await calls(),[])
  await page.evaluate(()=>window.multiple=false)
  await reset.click()
  for(const destination of [editor,chainOpen]){
    await ask.fill('1-1 12월 16일 1교시를 2교시로 연쇄 교환해줘')
    await ask.press('Enter')
    await editor.waitFor()
    assert.deepEqual(await calls(),[])
    await page.evaluate(()=>{window.hold=true;window.release=undefined})
    await destination.click()
    await page.waitForFunction(()=>!!window.release)
    await reset.click()
    await page.evaluate(async()=>{window.hold=false;window.release();await new Promise(requestAnimationFrame)})
    assert.deepEqual(await calls(),[])
  }
  await ask.fill('1-1 12월 16일 1교시를 2교시로 연쇄 교환해줘')
  await ask.press('Enter')
  await editor.waitFor()
  await page.setViewportSize({width:1240,height:970})
  if(process.env.WORKHUB_QA_OUTPUT)await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'chain.png'),fullPage:true})
  await editor.click()
  await page.waitForFunction(()=>window.calls.length===1)
  const [intent]=await calls()
  assert.equal(intent.tab,'week')
  assert.equal(intent.agentEdits.chain,true)
  assert.deepEqual(intent.agentEdits.edits.map(e=>e.slice(2)).sort(),[[1,'영어'],[2,'수학'],[3,'과학']])
  assert.doesNotMatch(JSON.stringify(intent),/op\d|m\d|r\d|lessonId|expectedVersion/)
  await page.goto('about:blank')
  await page.setContent('<main id="root"></main>')
  await page.evaluate(()=>{window.cycle=true;window.viewer='manager'})
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await ask.fill('1-1 12월 16일 1교시를 2교시로 연쇄 교환해줘')
  await ask.press('Enter')
  await editor.waitFor()
  await choices.getByText(/참여 교사가 직접 신청해야/).waitFor()
  await choices.getByText('교사용 협의문',{exact:true}).click()
  assert.equal(await preview.inputValue(),text)
  assert.equal(await chainOpen.count(),0)
  assert.deepEqual(await calls(),[])
  assert.deepEqual(errors,[])
  console.log('✓ 연쇄 교환 · 시수 유지와 부담 비교 · 자료 부족 복구 · 충돌 사유 · 320px · 본인 요청서 · 대리 신청 차단 · 협의문 · 변경·대기·조회 실패·늦은 응답 차단 · 주간 편집기 전달')
}finally{
  await browser.close()
}
