// 운영 연결 없이 실제 날짜별 기본표 어댑터와 비교 화면을 검증한다.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'

const root = fileURLToPath(new URL('../../',import.meta.url))
const bundle = await build({stdin:{loader:'tsx',resolveDir:root,contents:`
  import {createRoot} from 'react-dom/client'
  import {useState} from 'react'
  import {DayComparison} from './apps/workhub/src/timetable/studio/DayComparison'
  import styles from './apps/workhub/src/timetable/studio/hours.css?inline'
  const day='2026-12-15'
  const member={id:'m',userId:'u',schoolId:'s',name:'시험',role:'school_admin',active:true,
    validFrom:'2026-03-01',validThrough:'2027-02-28',gradeIds:[],departmentIds:[],subjectIds:[]}
  const register={year:2026,cutoff:'2026-12-14',coverageEnd:'2027-01-06',rows:[
    [day,2,'1-1',1,'국어','국어','수업·활동'],
    [day,2,'1-1',2,'과학','과학','고사'],
    [day,2,'1-1',3,'자기주도학습','','자기주도학습'],
    [day,2,'1-2',1,'사회','사회','수업·활동'],
    ['2026-12-16',2,'1-1',1,'영어','영어','수업·활동'],
    ['2027-01-06',2,'1-1',1,'종업식','','행사'],
  ]}
  function publication(date){
    const weekday = new Date(date).getUTCDay()||7
    const subject=date>day?'영어':'수학'
    const plan={id:'p',termId:'t',title:'기본표',from:'2026-08-13',until:'2027-02-28',
      teachers:[{id:'x',name:'합성 교사',kind:'person'}],classes:[{id:'a',grade:1,number:1,name:'1반',officialId:null}],
      courses:[{id:'b',name:'교과',subject,teacherId:'x',classId:'a',weeklyHours:2}],
      slots:[1,2].map(i=>({id:'c'+i,day:weekday,period:i,start:500+i*50,end:545+i*50})),
      lessons:[1,2].map(i=>({id:'l'+i,slotId:'c'+i,courseId:'b'})),homerooms:[]}
    return {contract:'teacher-roster.v1',schoolId:'s',memberId:'m',data:{date,timeZone:'Asia/Seoul',available:true,plans:[plan],myTeacherIds:[]}}
  }
  window.calls=[]; window.refreshes=[]; window.peak=0; let pending=0
  const connection={
    info:()=>({basisDate:day,memberships:[member],schools:[{id:'s'}]}),
    getIdentity:async()=>({userId:'u',approved:true,profile:{role:'superadmin',is_active:true,id:'u'}}),
    rpcVerified:async(name,params)=>{
      if(name!=='workhub_teacher_roster_published'||params.p_member_id!=='m')throw Error(name)
      window.calls.push(params.p_date)
      window.peak=Math.max(window.peak,++pending)
      await new Promise(done=>setTimeout(done,4))
      pending--
      return publication(params.p_date)
    }
  }
  const server={refresh:async(member,range)=>{
    window.refreshes.push(range)
    if(window.pause) await new Promise(done=>window.release=done)
    if(window.reject) throw Object.assign(Error(),{code:window.reject})
    return {...range,memberId:'m',schoolId:'s',configured:true,canManage:true,fetchedAt:'2026-12-15T04:30:00Z',rows:[
      {grade:1,className:'1',subject:'사회',period:1,date:day},
      {grade:1,className:'1',subject:'과학',period:2,date:day},
    ]}
  }}
  function App(){
    const [date,setDate]=useState(day)
    return <main className="hr-studio"><style>{styles}</style>
      <DayComparison day={date} onDate={setDate} today={day} register={register} member={member}
        server={server} connection={connection} onOpenExchange={v=>window.opened=v}
        initialGroup="1-1" initialPeriod={1} onWeek={(d,g)=>window.week=[d,g]}/>
    </main>
  }
  createRoot(document.getElementById('root')).render(<App/>)
`},bundle:true,jsx:'automatic',format:'iife',loader:{'.css':'text'},write:false})

const browser=await launchBrowser()
const page=await browser.newPage({viewport:{width:1120,height:900}})
const errors=[]
page.setDefaultTimeout(8000)
page.on('pageerror',e=>errors.push(e.message))
await page.route('**/*',route=>{errors.push('예상 밖 네트워크');return route.abort()})
const button=name=>page.getByRole('button',{name,exact:true})
const reason=page.getByLabel('대조 사유')
const group=page.getByLabel('대조 학급')
const row=(day,g,p)=>button(day+' '+g+' '+p+'교시 상세')
const date='2026-12-15'
try {
  await page.setContent('<!doctype html><html lang="ko"><meta charset="utf-8"><div id="root"></div></html>')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.getByLabel('교시 상세',{exact:true}).waitFor()
  assert.equal(await group.inputValue(),'1-1')
  await button('학급 주간표').click()
  await button('교환·변경 검토 →').click()
  assert.deepEqual(await page.evaluate(()=>[window.week,window.opened,window.calls]),[[date,'1-1'],date,[date]])
  await button('고사 1').click()
  assert.equal(await reason.inputValue(),'고사')
  assert.equal(await button('교환·변경 검토 →').count(),0)
  await row(date,'1-1',2).click()
  await page.getByText('고사 · 교과 시수 포함 · 교환·변경 불가').waitFor()
  assert.equal(await button('교환·변경 검토 →').count(),0)
  await button('집계 제외 1').click()
  assert.equal(await reason.inputValue(),'집계 제외')
  await row(date,'1-1',3).click()
  await page.getByText('자기주도학습 · 시수 제외').waitFor()
  assert.equal(await button('교환·변경 검토 →').count(),0)
  await group.selectOption('1-2')
  await reason.selectOption('기본표 없음')
  await row(date,'1-2',1).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.calls),[date])
  console.log('  ✓ 지정 학급·교시 상세 열기, 조회 없이 사유별 필터와 주간표·변경 검토 이동')

  await group.selectOption('')
  await button('주간 비교').click()
  await reason.waitFor()
  const week=await page.evaluate(()=>window.calls.slice(1).sort())
  assert.deepEqual(week,['2026-12-14',date,'2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20'])
  assert.ok(await page.evaluate(()=>window.peak<=2))
  await reason.selectOption('일치')
  await row('2026-12-16','1-1',1).waitFor()
  assert.equal(await page.locator('tbody tr').count(),1)
  await button('최신 나이스 비교').click()
  await page.getByText(/나이스 확인 /).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.refreshes),[{kind:'timetable',year:2026,from:week[0],to:week.at(-1)}])
  await reason.selectOption('교과 차이')
  assert.equal(await page.locator('tbody tr').count(),1)
  const downloaded=page.waitForEvent('download')
  await button('비교 CSV').click()
  const csv=await downloaded
  assert.match(csv.suggestedFilename(),/2026-12-14_2026-12-20.*csv$/)
  const parts=[]
  for await (const part of await csv.createReadStream())parts.push(part)
  const lines=Buffer.concat(parts).toString('utf8').split('\r\n')
  assert.equal(lines.length,2)
  assert.match(lines[1],/2026-12-15.*수학.*국어.*사회.*교과 차이/)
  for (const width of [375,320]) {
    await page.setViewportSize({width,height:850})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  console.log('  ✓ 주간 7일 날짜별 판, 최신 나이스 1회, 필터 CSV 내용과 320·375px 폭')

  await page.evaluate(()=>window.pause=true)
  await button('최신 나이스 비교').click()
  await page.waitForFunction(()=>!!window.release)
  await button('하루').click()
  await page.getByLabel('비교 날짜').fill('2027-01-07')
  await page.getByText(/이후에는 기준 자료가 없어/).waitFor()
  await page.evaluate(()=>{window.pause=false;window.release()})
  await reason.selectOption('나이스 미확인')
  await row('2027-01-07','1-1',1).waitFor()
  assert.equal(await page.getByText(/나이스 확인 /).count(),0)
  await page.evaluate(()=>window.reject='QUERY_FAILED')
  await button('최신 나이스 비교').click()
  await page.getByText(/직전 비교 결과/).waitFor()
  await row('2027-01-07','1-1',1).waitFor()
  await page.evaluate(()=>window.reject='FORBIDDEN')
  await button('최신 나이스 비교').click()
  await page.getByText(/조회 권한이나 소속이 바뀌었습니다/).waitFor()
  assert.equal(await page.locator('tbody tr').count(),0)
  assert.equal(await button('비교 CSV').count(),0)
  assert.deepEqual(errors,[])
  console.log('  ✓ 조회 중 날짜 변경·응답 지연, 연간 자료 종료 이후, 연결 오류와 권한 철회를 분리')
} finally { await browser.close() }
