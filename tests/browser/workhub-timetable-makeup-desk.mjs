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
    import {AutoProposal} from './apps/workhub/src/timetable/studio/AutoProposal'
    import {OperationLedger} from './apps/workhub/src/timetable/studio/OperationLedger'
    import advisor from './apps/workhub/src/timetable/studio/advisor.css?inline'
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
    const root=createRoot(document.getElementById('root'))
    root.render(<Harness/>)
    const groups=['1-1','1-2']
    const report=computeHours([
      row('2026-12-16',1,'과학'),row('2026-12-16',2,'과학').with(2,'1-2'),row('2026-12-17',3,'과학').with(2,'1-2')
    ],groups.flatMap(className=>[{className,subject:'과학',hours:0},{className,subject:'수학',hours:1}]),
      '2026-12-15','2026-12-16')
    const selected=[{className:'1-1',date:'2026-12-16',period:1,from:'과학',to:'수학'}]
    const check=Object.assign(()=>({status:'available',teacherStatus:'available',roomStatus:'available'}),{assignee:()=>1})
    function Compare(){
      const [plan,setPlan]=useState(selected)
      const [options,setOptions]=useState({})
      return <div className="hr-studio">
        <style>{base+advisor}</style>
        <AutoProposal report={report} resources={{check}} allow={true} plan={plan} options={options} onOptions={setOptions}
          onChange={next=>{window.events.push(next.map(p=>[p.className,p.date,p.period]));setPlan(next)}}/>
      </div>
    }
    window.compare=()=>{window.events=[];root.render(<Compare/>)}
    window.ledger=(examConflict=false)=>{
      window.events=[]
      const member={id:'viewer',userId:'local',schoolId:'school',active:true,role:'teacher',validFrom:'2026-03-01',validThrough:'2027-02-28'}
      const date='2026-12-16'
      const term={id:'t',name:'2학기',from:'2026-08-01',until:'2027-03-01'}
      const plan={id:'plan',title:'합성 기본표',termId:term.id,from:term.from,until:term.until,
        teachers:[{id:'t',name:'합성 교사',kind:'person'}],classes:[{id:'c',officialId:'official',name:'1-1',grade:1,number:1}],
        courses:[{id:'a',name:'1-1 과학',subject:'과학',classId:'c',teacherId:'t',weeklyHours:1}],
        slots:[{id:'2',day:3,period:2,start:570,end:615}],lessons:[{id:'s',courseId:'a',slotId:'2'}],homerooms:[]}
      const lesson={id:'l',version:1,label:'1-1 과학',time:{startsAt:'2026-12-16T00:30:00.000Z',endsAt:'2026-12-16T01:15:00.000Z'},
        teachers:[{id:'m',name:'합성 교사'}],groupNames:['1-1'],roomNames:[],canRequest:false,allowedTargets:[],state:'scheduled'}
      const connection={
        info:()=>({basisDate:date,memberships:[member],schools:[{id:member.schoolId}]}),
        getIdentity:async()=>({userId:member.userId,approved:true}),
        async rpcVerified(name,{p_from:from,p_until:until}){
          window.events.push(name)
          const roster=name==='workhub_teacher_roster_get'
          if(name==='workhub_timetable_operations_references')return {contract:'timetable-operations.next.v1',
            schoolId:member.schoolId,memberId:member.id,data:{from,until,asOf:'2026-12-16T07:00:00.000Z',
              lessons:[{lessonId:'l',version:1,groups:[{id:'official',name:'1-1'}],rooms:[]}]}}
          const data=roster?{revision:1,terms:examConflict?[term]:[],teachers:[],classes:[],members:[],
            plans:examConflict?[{plan,state:'published',version:1}]:[],links:[]}:
            {from,until,asOf:'2026-12-16T07:00:00.000Z',timeZone:'Asia/Seoul',canPublish:true,canRequest:true,
              drafts:[],requests:[],publications:examConflict?[{id:'p',title:'운영표',version:1,from:term.from,until:term.until,
                publishedAt:'2026-12-01T07:00:00.000Z'}]:[],lessons:examConflict?[lesson]:[]}
          return {contract:roster?'teacher-roster.v1':'timetable-operations.v1',schoolId:member.schoolId,memberId:member.id,data}
        },
      }
      const register={year:2026,cutoff:date,coverageEnd:'2027-02-28',rows:[
        row(date,1,'과학'),row(date,2,'수학').with(6,'고사'),row('2026-12-17',1,'과학'),
      ]}
      root.render(<div className="hr-studio"><style>{base}</style>
        <OperationLedger key={String(examConflict)} openRequest={1} current connection={connection} member={member} date={date} register={register}
          onCompare={(...args)=>window.events.push(args)} onOpenExchange={day=>window.events.push(day)}
          onAccessLost={()=>window.events.push('권한 없음')}/></div>)
    }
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
  await page.evaluate(()=>window.compare())
  await button(/교사 분산/).focus()
  await page.keyboard.press('Space')
  assert.equal(await button(/교사 분산/).getAttribute('aria-pressed'),'true')
  assert.equal(await button(/부족 우선/).getAttribute('aria-pressed'),'false')
  await page.getByText('12-17 · 3교시').waitFor()
  assert.equal(await page.getByText('변경',{exact:true}).count(),1)
  assert.deepEqual(await page.evaluate(()=>window.events),[])
  await capture('proposals-mobile')
  await page.setViewportSize({width:1180,height:860})
  await capture('proposals-desktop')
  await button('검토안에 1시간 추가').click()
  assert.deepEqual(await page.evaluate(()=>window.events),[[['1-1','2026-12-16',1],['1-2','2026-12-17',3]]])
  await button('자동 추가 취소').click()
  assert.deepEqual(await page.evaluate(()=>window.events.at(-1)),[['1-1','2026-12-16',1]])
  await button('전체 보강안 만들기').click()
  assert.equal(await button(/부족 우선/).getAttribute('aria-pressed'),'true')
  assert.deepEqual(errors,[])
  assert.deepEqual(external,[])
  console.log('  ✓ 보강안 비교 · 교사 분산안만 검토안에 추가하고 수동 선택은 유지')
  await page.evaluate(()=>window.ledger())
  await button('운영표 대조').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.events),[])
  await button('운영표 대조').click()
  const closeout=page.getByRole('group',{name:'마감 교과 필터'})
  await closeout.getByRole('button',{name:'미확인'}).click()
  assert.equal(await button(/마감 교시 보기/).count(),1)
  await button('1-1 과학 마감 교시 보기').click()
  const slots=page.getByLabel('운영 대조 결과')
  assert.equal(await slots.locator('tbody tr').count(),1)
  assert.match(await slots.innerText(),/2026-12-16/)
  await slots.getByRole('button',{name:'나이스'}).click()
  await button('마감 목록으로').click()
  assert.equal(await button('1-1 과학 마감 교시 보기').evaluate(el=>el===document.activeElement),true)
  await page.setViewportSize({width:320,height:760})
  await closeout.getByRole('button',{name:'고사 인정'}).click()
  assert.equal(await button(/마감 교시 보기/).count(),1)
  const [full]=await Promise.all([page.waitForEvent('download'),button('마감 CSV').click()])
  assert.equal(readFileSync(await full.path(),'utf8').split('\n').length,3)
  await button('1-1 수학 마감 교시 보기').click()
  assert.match(await slots.innerText(),/고사 인정/)
  assert.ok(await slots.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  assert.ok(await page.getByLabel('학급별 마감 차이').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await slots.getByRole('button',{name:'운영'}).click()
  await capture('closeout-mobile')
  assert.deepEqual(await page.evaluate(()=>window.events),['workhub_teacher_roster_get','workhub_timetable_operations_get',
    'workhub_teacher_roster_get',['2026-12-16','1-1',1],'2026-12-16'])
  await page.evaluate(()=>window.ledger(true))
  await slots.waitFor({state:'hidden'})
  await button('운영표 대조').click()
  await page.getByText(/고사 운영 충돌 1교시/).waitFor()
  await button(/^고사 운영 충돌 1$/).click()
  assert.equal(await slots.locator('tbody tr').count(),1)
  assert.match(await slots.innerText(),/고사 운영 충돌 · 교과 차이/)
  await closeout.getByRole('button',{name:'미확인'}).click()
  const rows=page.getByLabel('학급별 마감 차이')
  assert.equal(await rows.locator('tbody tr').count(),2)
  assert.equal(await rows.getByText('보류',{exact:true}).count(),2)
  await button('1-1 수학 마감 교시 보기').click()
  assert.match(await slots.innerText(),/과학/)
  await capture('exam-conflict-mobile')
  assert.equal(await page.evaluate(()=>window.events.includes('workhub_timetable_execution_get')),false)
  console.log('  ✓ 320px 고사 운영 충돌 · 과학과 수학 마감 보류 및 실시 원장 자동 조회 방지')
  assert.deepEqual(errors,[])
  assert.deepEqual(external,[])
  console.log('  ✓ 마감 수동 조회 · 교과별 미확인·고사 교시와 나이스·운영 이동, 목록 복귀, 전체 CSV, 320px')
} finally {
  await browser.close()
}
