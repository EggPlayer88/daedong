import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {launchBrowser} from './launch-browser.mjs'

// 교시·승인·분석을 모두 기록용 콜백으로 대체한다. 실제 서비스로는 요청을 보낼 수 없다.
const root=fileURLToPath(new URL('../../',import.meta.url))
const bundle=await build({stdin:{resolveDir:root,loader:'tsx',contents:`
  import {createRoot} from 'react-dom/client'
  import {TimetableAgent} from './apps/workhub/src/timetable/studio/TimetableAgent'
  import {computeHours} from './apps/workhub/src/timetable/studio/analysis'
  import theme from './apps/workhub/src/timetable/studio/hours.css?inline'
  const today='2026-12-17', day='2026-12-18'
  const rows=[[day,2,'1-1',1,'수학','수학','수업·활동'],[day,2,'1-1',2,'국어','국어','수업·활동']]
  const report=computeHours(rows,[{className:'1-1',subject:'수학',hours:5}],today,today)
  const register={year:2026,rows,cutoff:today,coverageEnd:day}
  const root=createRoot(document.getElementById('root'))
  window.calls=[]
  window.draw=(current=true,canConfirm=true)=>root.render(
    <section className="hr-studio"><style>{theme}</style><TimetableAgent
      current={current} canConfirm={canConfirm} report={report} date={today} register={register}
      onGo={(page,date,group)=>window.calls.push({page,date,group})} onDesk={v=>window.calls.push(v)}
      onSonnet={question=>window.calls.push({question})} onBack={()=>window.calls.push('back')}/></section>)
  window.draw()
`},jsx:'automatic',bundle:true,format:'iife',loader:{'.css':'text'},write:false})
const browser=await launchBrowser()
try {
  const page=await browser.newPage({viewport:{width:1240,height:860}})
  page.setDefaultTimeout(5000)
  const forbidden=[]
  page.on('pageerror',e=>forbidden.push(e.message))
  await page.route('**/*',route=>{forbidden.push(route.request().url());return route.abort()})
  await page.setContent('<main id="root"></main>')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  const btn=name=>page.getByRole('button',{name,exact:true})
  const ask=page.getByRole('textbox',{name:'시간표 질문'})
  const send=async question=>{await ask.fill(question);await ask.press('Enter')}
  const calls=()=>page.evaluate(()=>window.calls)
  const fits=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await btn('과목 바꾸기').click()
  await send('내일 1-1 1교시')
  await page.getByText('필요한 정보는 바꿀 과목입니다.').waitFor()
  await send('국어로')
  await page.getByText(/수학 → 국어/).waitFor()
  assert.deepEqual(await calls(),[])
  await btn('변경안 검토').click()
  assert.deepEqual(await calls(),[{tab:'edit',action:'change',date:'2026-12-18',group:'1-1',period:1,subject:'국어'}])
  await send('교환 승인 목록')
  assert.equal(await btn('변경안 검토').count(),0)
  await btn('교환 요청·승인').click()
  assert.equal((await calls()).at(-1).page,'exchange')
  await send('1-1 수학 시수')
  await page.getByText(/4시간 부족/).waitFor()
  assert.equal((await calls()).length,2)
  await btn('Sonnet에 질문 옮기기').click()
  assert.deepEqual((await calls()).at(-1),{question:'1-1 수학 시수'})
  await btn('새 대화').click()
  await page.setViewportSize({width:320,height:690})
  await fits()
  await send('1-1 내일 1교시와 2교시 맞바꿔줘')
  await btn('변경안 검토').waitFor()
  await fits()
  await page.evaluate(()=>window.draw(false))
  await ask.waitFor({state:'hidden'})
  await page.evaluate(()=>window.draw(true,false))
  await send('내일 1-1 2교시 수학으로 바꿔줘')
  await page.getByText(/권한이 필요해요/).waitFor()
  assert.equal(await btn('변경안 검토').count(),0)
  assert.equal((await calls()).length,3)
  assert.deepEqual(forbidden,[])
  console.log('✓ 시간표 대화 보완·확인 전 변경 0·승인 이동·유료 질문 분리·320px·권한 재확인 통과')
} finally {
  await browser.close()
}
