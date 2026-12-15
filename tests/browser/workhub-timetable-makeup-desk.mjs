import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { launchBrowser } from './launch-browser.mjs'

const bundle=buildSync({
  stdin:{loader:'tsx',resolveDir:fileURLToPath(new URL('../../',import.meta.url)),contents:`
    import {useState} from 'react'
    import {createRoot} from 'react-dom/client'
    import {computeHours} from './apps/workhub/src/timetable/studio/analysis'
    import {MakeupDesk} from './apps/workhub/src/timetable/studio/MakeupDesk'
    import base from './apps/workhub/src/timetable/studio/hours.css?inline'
    const row = (day,slot,name) => [day,2,'1-1',slot,name,name,'수업·활동']
    const source=[
      row('2026-12-14',1,'국어'),row('2026-12-15',3,'과학'),
      row('2026-12-16',1,'과학'),row('2026-12-17',3,'과학'),
      row('2026-12-18',4,'미술'),row('2026-12-19',2,'체육'),
      row('2026-12-21',5,'미술'),row('2026-12-22',1,'미술'),
    ]
    const goal = (subject,hours) => ({className:'1-1',subject,hours})
    window.events=[]
    function Harness(){
      const [plan,setPlan]=useState([])
      const [show,toggle]=useState(true)
      const [target,setTarget]=useState(3)
      const targets=[goal('국어',target),goal('사회',1),goal('과학',2),goal('미술',1),goal('체육',0)]
      const report=computeHours([...source,...source.map(row=>row.with(2,'2-1'))],[
        ...targets,...targets.map(item=>({...item,className:'2-1',hours:1}))
      ],'2026-12-14','2026-12-16')
      return <div className="hr-studio">
        <style>{base}</style>
        {show?<MakeupDesk report={report} initialKey="1-1/국어" plan={plan} onPlanChange={setPlan}
          onEdit={()=>setTarget(1)} onCompare={(...args)=>{window.events.push(args);toggle(false)}}
          onOpenExchange={day=>window.events.push(day)}/> : <button onClick={()=>toggle(true)}>검토로 복귀</button>}
      </div>
    }
    createRoot(document.getElementById('root')).render(<Harness/>)
  `},
  bundle:true,write:false,jsx:'automatic',loader:{'.css':'text'},logLevel:'silent',
})
const browser=await launchBrowser()
const page=await browser.newPage({viewport:{width:1180,height:860},acceptDownloads:true})
const errors=[],external=[]
page.on('pageerror',e=>errors.push(e.message))
page.on('request',req=>{if(req.url().startsWith('http')) external.push(req.url())})
page.setDefaultTimeout(10000)
const button = name => page.getByRole('button',{name})
const boxes = () => page.getByRole('checkbox')
const plan = () => page.getByRole('region',{name:'선택한 보강 검토안'})
const text = async () => (await page.getByRole('status').innerText()).replace(/\s+/g,'')
async function capture(name) {
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1))
  if (!process.env.WORKHUB_QA_OUTPUT) return
  mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
  await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'makeup-'+name+'.png'),fullPage:true})
}
try {
  await page.setContent('<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:15px system-ui;margin:0;padding:12px;background:#f5f7fa}</style><div id="root"></div></html>')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.getByRole('region',{name:'보강 검토',exact:true}).waitFor()
  assert.equal(await boxes().count(),5)
  assert.equal(await button('검토안 CSV 받기').isDisabled(),true)
  await boxes().first().check()
  assert.equal(await boxes().nth(1).isDisabled(),true)
  await page.getByLabel('보강 대상 학급').selectOption('2-1')
  assert.equal(await button(/^1-1 사회/).count(),0)
  await page.getByLabel('보강 대상 학급').selectOption('1-1')
  assert.equal(await boxes().first().isChecked(),true)
  await button(/^1-1 사회/).click()
  assert.equal(await boxes().first().isDisabled(),true)
  assert.equal(await boxes().first().isChecked(),false)
  await boxes().nth(2).focus()
  await page.keyboard.press('Space')
  assert.equal(await boxes().nth(3).isDisabled(),true)
  assert.match(await text(),/선택2시간남은부족2시간/)
  await button(/^1-1 국어/).click()
  await page.getByLabel('기존 과목').selectOption('미술')
  assert.equal(await boxes().count(),3)
  assert.equal(await boxes().first().isDisabled(),true)
  await boxes().nth(1).check()
  assert.match(await text(),/선택3시간남은부족1시간/)
  assert.equal(await boxes().last().isDisabled(),true)
  assert.equal(await plan().getByRole('button',{name:'날짜 대조'}).count(),3)
  await boxes().nth(1).uncheck()
  assert.match(await text(),/선택2시간남은부족2시간/)
  console.log('  ✓ 같은 교시 중복·초과분 침범·과배정 방지와 과목별 필터·키보드 선택')
  await plan().getByRole('button',{name:'날짜 대조'}).first().click()
  await button('검토로 복귀').click()
  assert.equal(await boxes().first().isChecked(),true)
  await plan().getByRole('button',{name:'교환·변경 검토'}).last().click()
  assert.deepEqual(await page.evaluate(()=>window.events),[['2026-12-16','1-1',1],'2026-12-18'])
  const [file]=await Promise.all([page.waitForEvent('download'),button('검토안 CSV 받기').click()])
  assert.equal(file.suggestedFilename(),'2026_보강검토안.csv')
  const csv=readFileSync(await file.path(),'utf8')
  assert.equal(csv.split('\n').length,3)
  assert.match(csv,/미확정 검토안/)
  assert.match(csv,/2026-12-18/)
  console.log('  ✓ 날짜별 대조·교환 검토 이동, 탭 복귀와 선택한 교시만 CSV 저장')
  await capture('desktop')
  await page.setViewportSize({width:320,height:760})
  await capture('mobile')
  assert.ok(await page.getByLabel('보강 전후 시수').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await button('연간 목표 수정').click()
  await page.getByRole('alert').waitFor()
  assert.match(await text(),/선택1시간남은부족1시간/)
  assert.equal(await button('검토안 CSV 받기').isDisabled(),true)
  await button('제외한 선택만 지우기').click()
  assert.equal(await button('검토안 CSV 받기').isEnabled(),true)
  await button('선택 해제').click()
  assert.equal(await plan().count(),0)
  assert.equal(await button('검토안 CSV 받기').isDisabled(),true)
  assert.deepEqual(errors,[])
  assert.deepEqual(external,[])
  console.log('  ✓ 좁은 화면과 목표 변경 후 무효 선택 검토, 재계산, 외부 요청 없음')
} finally {
  await browser.close()
}
