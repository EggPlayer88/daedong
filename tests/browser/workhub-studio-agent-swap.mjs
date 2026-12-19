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
  const people=['수학 선생님','과학 선생님'].map((name,i)=>({id:'m'+i,name}))
  const rooms=['수학실','과학실'].map((name,i)=>({id:'r'+i,name}))
  const slots=[1,2].map((period,i)=>({id:'s'+i,day:3,period,start:540+i*55,end:585+i*55}))
  const teachers=people.map((p,i)=>({name:p.name,id:'t'+i,kind:'person'}))
  const courses=['수학','과학'].map((subject,i)=>({id:'c'+i,subject,name:subject,teacherId:teachers[i].id,classId:group.id,weeklyHours:1}))
  const plan={id:'p',termId:'term',from:'2026-09-01',until:'2027-01-01',
    classes:[{...group,grade:1,number:1}],teachers,courses,slots,
    lessons:courses.map((c,i)=>({id:'w'+i,courseId:c.id,slotId:slots[i].id}))}
  const basis={id:'basis',revision:1,termId:'term',sourceFingerprint:'sample',unsupportedFeatures:[],fixed:[],unavailable:[],
    resources:[group,...people,...rooms].map(({id,name})=>({id,label:name,kind:id==='class'?'class':id[0]==='m'?'teacher':'room',capacity:1})),
    slots:slots.map(s=>({id:s.id,day:3,startMinute:s.start,endMinute:s.end,periods:1})),
    lessons:courses.map((c,i)=>({id:'l'+i,courseId:c.id,label:c.name,periods:1,allowedSlotIds:['s0','s1'],
      resourceIds:[people[i].id,group.id,rooms[i].id]}))}
  const times=slots.map(s=>({startsAt:new Date(Date.parse(date)+(s.start-540)*60000).toISOString(),
    endsAt:new Date(Date.parse(date)+(s.end-540)*60000).toISOString()}))
  const lessons=courses.map((c,i)=>({id:'op'+i,version:i+4,label:c.name,teachers:[people[i]],state:'scheduled',
    time:times[i],allowedTargets:[times[1-i]],canRequest:i===1,roomNames:[rooms[i].name],groupNames:[group.name]}))
  const references=lessons.map((l,i)=>({lessonId:l.id,version:l.version,groups:[group],rooms:[rooms[i]]}))
  const day={roster:{date,available:true,timeZone:'Asia/Seoul',plans:[plan]},members:new Map(teachers.map((t,i)=>[t.id,people[i].id])),
    basis,complete:true,lessons,references,asOf:'2026-12-15T14:00:00.000Z'}
  const rows=courses.map((c,i)=>[date,2,group.name,i+1,c.name,c.subject,'수업·활동'])
  const report=computeHours(rows,[{className:group.name,subject:'수학',hours:4}],today,today)
  const register={year:2026,rows,cutoff:today,coverageEnd:date,internal:{version:1,canConfirm:true},desk:{pending:0}}
  window.calls=[]
  window.mockDays=async dates=>{
    if(dates.join(',')!==date)throw new Error('다른 날짜 조회')
    if(window.hold)await new Promise(resolve=>window.release=resolve)
    return new Map([[date,{...day,pendingLessonIds:new Set(window.block?['op1']:[])}]])
  }
  const context={connection:{},member:{id:'m1',schoolId:'s'},report,current:true,hoursStatus:'school',
    onAccessLost:()=>window.calls.push('lost'),onOpenExchange:(date,input)=>window.calls.push({date,input})}
  const root=createRoot(document.getElementById('root'))
  root.render(<section className="hr-studio"><style>{theme}</style>
    <TimetableAgent current canConfirm date={today} register={register} report={report} context={context}
      onDesk={()=>window.calls.push('desk')} onGo={()=>window.calls.push('go')}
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
  const open=choices.getByRole('button',{name:'교환 요청서 열기'})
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
}finally{
  await browser.close()
}
