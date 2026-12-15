import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {mkdirSync, readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {launchBrowser} from './launch-browser.mjs'

// 실제 관리실 컴포넌트와 비식별 학급 자료를 사용한다. 학교·관리자·응답은 모두 이 시험 안에만 있다.
const root=fileURLToPath(new URL('../../',import.meta.url))
const read=name=>JSON.parse(readFileSync(join(root,'apps/main/api/neis/_assets',name+'.json'),'utf8'))
const profile=read('class-hours-profile'), archive=read('class-hours-2026')
const rows=archive.days.flatMap(([day,codes])=>codes.flatMap((code,i)=>{
  if(!code)return []
  const [semester,...lesson]=archive.catalog[code-1]
  return [[day,semester,profile.classes[Math.floor(i/profile.periods)],i%profile.periods+1,...lesson]]
}))
const member={id:'teacher',userId:'u',schoolId:'school',name:'시험',role:'school_admin',active:true,validFrom:'2026-03-01',validThrough:'2027-02-28',gradeIds:[],departmentIds:[],subjectIds:[]}
const data={schoolId:member.schoolId,memberId:member.id,contract:'class-hours.v1',year:profile.year,cutoff:profile.cutoff,coverageEnd:profile.coverageEnd,rows}
const bundle=await build({stdin:{loader:'tsx',resolveDir:root,contents:`
  import {createRoot} from 'react-dom/client'
  import {HoursWorkspace} from './apps/workhub/src/timetable/studio/HoursWorkspace'
  import {TimetableStudioHeader} from './apps/workhub/src/timetable/TimetableEntryNavigation'
  import theme from './apps/workhub/src/timetable/timetable-theme.css?inline'
  const {member}=window,root=createRoot(document.getElementById('root'))
  const connection={
    info:()=>({basisDate:'2026-12-15',memberships:[member],schools:[{id:member.schoolId}]}),
    getIdentity:async()=>({userId:member.userId,approved:true,profile:{role:'superadmin',is_active:true,id:'u'}}),
    rpcVerified:async(name,params)=>{
      window.calls.push(name)
      if(name!=='workhub_teacher_roster_published')throw Error(name)
      return {contract:'teacher-roster.v1',schoolId:'school',memberId:'teacher',data:{date:params.p_date,timeZone:'Asia/Seoul',available:true,plans:[],myTeacherIds:[]}}
    }
  }
  window.calls=[]
  window.render=revision=>root.render(<><style>{theme}</style><TimetableStudioHeader mode="hours" locked={false} onOpenCore={()=>{}} onNavigate={()=>{}}/>
    <HoursWorkspace connection={connection} member={{...member}} date="2026-12-15" revision={revision}
      onNavigationLockChange={v=>window.locked=v} onOpenExchange={d=>window.opened=d}/></>)
  window.render(0)
`},bundle:true,jsx:'automatic',format:'iife',loader:{'.css':'text'},write:false,plugins:[
  {name:'합성-로그인',setup(build){
    build.onLoad({filter:/legacy-client\.ts$/},()=>({contents:"export const legacyServices={getSession:async()=>({user:{id:'u'},access_token:'synthetic'})}"}))
  }}
]})
const output=process.env.WORKHUB_QA_OUTPUT
if(output)mkdirSync(output,{recursive:true})
const browser=await launchBrowser()
const page=await browser.newPage({viewport:{width:1240,height:1040}})
const calls=[],errors=[]
page.setDefaultTimeout(10000)
page.on('pageerror',e=>errors.push(e.message))
let forbidden=false, disconnect=false
await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;padding:clamp(8px,2vw,24px);background:#f6f8fb;font-family:Pretendard,Malgun Gothic,sans-serif;color:#142235}#root{max-width:1160px;margin:auto}</style><div id="root"></div></html>'})
  if(url.pathname==='/api/neis/data'){
    const body=request.postDataJSON()
    calls.push(body.kind)
    if(disconnect)return route.abort()
    if(body.kind==='timetable'&&body.from==='2026-04-08'&&body.to===body.from){
      return route.fulfill({json:{data:{...body,contract:'neis.v1',schoolId:member.schoolId,memberId:member.id,today:'2026-12-15',
        canManage:true,configured:true,source:{officeCode:'K10',schoolCode:'1111111',schoolName:'합성'},
        version:1,fetchedAt:'2026-12-15T00:00:00Z',errorCode:null,rows:[
          {className:'1',grade:1,date:body.from,identity:'a'.repeat(64),contentHash:'b'.repeat(64),loadedOn:'2026-12-15',session:'주간',semester:1,period:1,subject:'합성 비교 교과'}
        ]}}})
    }
    if(body.kind==='class_hours')return route.fulfill(forbidden?{status:403,json:{error:{code:'FORBIDDEN'}}}:{json:{data}})
  }
  errors.push(url.pathname)
  return route.abort()
})
const button=name=>page.getByRole('button',{name,exact:true}).first()
const visible=text=>page.getByText(text,{exact:true}).first().waitFor()
const screenshot=async(name,fullPage=false)=>{if(output)await page.screenshot({path:join(output,name+'.png'),fullPage})}
const width=async w=>{
  await page.setViewportSize({width:w,height:950})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'화면 넘침 '+w)
}
const start=async()=>{
  await page.goto('http://127.0.0.1:5188/')
  await page.evaluate(m=>window.member=m,member)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
}
try{
  await start()
  await visible('9,267');await visible('+654');await visible('9,921')
  await screenshot('01-hours')
  await page.getByLabel('시수 도우미').fill('1학년 1반 도덕 몇 시간?')
  await button('묻기').click()
  await page.locator('.hr-answer').filter({hasText:'누계 66시간'}).waitFor()
  assert.deepEqual(calls,['class_hours'])
  await button('답변 닫기').click()
  console.log('  ✓ 연간 자료·시수 질문은 교사 이름과 유료 호출 없이 계산')
  await button('연간 목표 설정').click()
  const goal=page.getByLabel('1-1 도덕 연간 목표')
  await goal.fill('70')
  await button('1학년 도덕 목표 복사').click()
  await page.waitForFunction(()=>window.locked)
  await page.evaluate(()=>window.render(1))
  await page.waitForFunction(()=>performance.getEntriesByType('resource').filter(x=>x.name.endsWith('/api/neis/data')).length>1)
  assert.equal(await goal.inputValue(),'70')
  assert.equal(await page.getByLabel('1-3 도덕 연간 목표').inputValue(),'70')
  disconnect=true
  await page.evaluate(()=>window.render(2))
  await page.getByText(/재조회에 실패해/).waitFor()
  assert.equal(await goal.inputValue(),'70')
  disconnect=false
  await button('다시 확인').click()
  await page.getByText(/재조회에 실패해/).waitFor({state:'hidden'})
  await page.getByLabel('1-1 국어 연간 목표').fill('0')
  await page.getByLabel('목표 CSV 불러오기').setInputFiles({name:'목표.csv',mimeType:'text/csv',buffer:Buffer.from('학년도,학년,반,교과,연간목표\n2027,1,1,도덕,1')})
  await page.getByRole('alert').waitFor()
  assert.equal(await goal.inputValue(),'70')
  await page.getByLabel('목표 CSV 불러오기').setInputFiles({name:'목표.csv',mimeType:'text/csv',buffer:Buffer.from('학년도,학년,반,교과,연간목표\n2026,1,2,도덕,75')})
  await page.getByText(/학년별로 확인 후 적용/).waitFor()
  await button('목표 적용').click()
  await page.waitForFunction(()=>window.locked===false)
  await page.getByLabel('교과별 학급 비교').selectOption('도덕')
  await button('1-1 · 도덕 ›').click()
  await page.locator('.hr-detail').filter({hasText:'보강 후보'}).waitFor()
  await screenshot('02-forecast')
  await button('교환·변경 검토 →').click()
  assert.match(await page.evaluate(()=>window.opened),/^202(6-12|7-01)-\d\d$/)
  await start()
  await visible('9,267')
  await page.getByLabel('목표 대비 필터').selectOption('short')
  await visible('1 부족')
  await page.getByLabel('목표 대비 필터').selectOption('')
  console.log('  ✓ 목표 CSV·학년 일괄 설정·편집 잠금 및 재조회·예상 부족과 교환 검토 연결')
  await width(375)
  await screenshot('03-mobile')
  await width(320)
  await button('주간 시간표').click()
  await page.getByLabel('주간 시간표 날짜').fill('2026-04-08')
  await page.getByLabel('원본 구분').selectOption('excluded')
  await page.getByText('연간 기록 펼치기').click()
  await page.locator('.hr-card details tbody tr').first().waitFor()
  await width(320)
  await page.getByLabel('원본 구분').selectOption('all')
  await width(1240)
  await page.getByText('연간 기록 펼치기').click()
  await screenshot('04-week',true)
  await button('2026-04-08 기본표 비교').click()
  await page.getByText(/이 날짜에 적용된 확정 기본표가 없습니다/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.calls),['workhub_teacher_roster_published'])
  await button('최신 나이스 비교').click()
  await visible('합성 비교 교과')
  await visible('9,921')
  await width(320)
  const downloading=page.waitForEvent('download')
  await button('비교 CSV').click()
  assert.match((await downloading).suggestedFilename(),/2026-04-08.*csv/)
  forbidden=true
  await page.evaluate(()=>window.render(2))
  await page.getByText(/현재 권한으로/).first().waitFor()
  assert.equal(await page.locator('.hr-metrics').count(),0)
  assert.deepEqual(calls.filter(k=>k!=='class_hours'),['timetable'])
  assert.deepEqual(errors,[])
  console.log('  ✓ 과거 주간표·고사 제외·날짜별 대조·내려받기·권한 회수·320px 및 375px')
}finally{await browser.close()}
