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
  import {useState} from 'react'
  import {HoursWorkspace} from './apps/workhub/src/timetable/studio/HoursWorkspace'
  import {TimetableStudioHeader} from './apps/workhub/src/timetable/TimetableEntryNavigation'
  import theme from './apps/workhub/src/timetable/timetable-theme.css?inline'
  const {member}=window,root=createRoot(document.getElementById('root'))
  const connection={
    info:()=>({basisDate:'2026-12-15',memberships:[member],schools:[{id:member.schoolId}]}),
    getIdentity:async()=>({userId:member.userId,approved:true,profile:{role:'superadmin',is_active:true,id:'u'}}),
    rpcVerified:async(name,params)=>{
      if(name==='workhub_timetable_course_hours'){
        window.hourReads.push({...params})
        if(window.failHours)throw Error('승인 조회 중단')
        if(window.gateReason)return {contract:'timetable-interventions.v1',schoolId:member.schoolId,memberId:member.id,
          error:{code:'NOT_READY'}}
        return {contract:'timetable-interventions.v1',schoolId:member.schoolId,memberId:member.id,
          data:{year:params.p_year,conflicts:0,rows:window.approvedHours||[]}}
      }
      if(name==='workhub_timetable_interventions_readiness'){
        window.gateReads.push({...params})
        if(window.gateReason==='failed')throw Error('승인 조건 조회 중단')
        return {contract:'timetable-interventions.v1',schoolId:member.schoolId,memberId:member.id,
          data:{available:!window.gateReason,reason:window.gateReason||null}}
      }
      window.calls.push(name)
      if(name!=='workhub_teacher_roster_published')throw Error(name)
      return {contract:'teacher-roster.v1',schoolId:'school',memberId:'teacher',data:{date:params.p_date,timeZone:'Asia/Seoul',available:true,plans:[],myTeacherIds:[]}}
    }
  }
  window.calls=[]
  window.hourReads=[]
  window.gateReads=[]
  const memory={current:null}
  window.leave=()=>root.render(null)
  function Studio({revision}){
    const [requested,request]=useState(false),[locked,lock]=useState(false)
    return <><style>{theme}</style><TimetableStudioHeader mode="hours" locked={locked} onOpenAdvisor={()=>request(true)} onOpenCore={()=>{}} onNavigate={()=>{}}/>
      <HoursWorkspace memory={memory} connection={connection} member={{...member}} date={window.basisDay} revision={revision}
        advisorRequested={requested} onAdvisorOpened={()=>request(false)}
        onNavigationLockChange={v=>{window.locked=v;lock(v)}} onOpenExchange={d=>window.opened=d}/></>
  }
  window.render=revision=>root.render(<Studio revision={revision}/>)
  window.render(0)
`},bundle:true,jsx:'automatic',format:'iife',loader:{'.css':'text'},write:false,plugins:[
  {name:'합성-로그인',setup(build){
    // 서버 조회만 대체한다. 화면·교사·교실 판정과 검토안 계산은 실제 구현을 거친다.
    build.onLoad({filter:/availability-source\.ts$/},()=>({contents:`
      export async function loadAvailability(connection,member,dates,active){
        if(window.blockReview)throw {code:'FORBIDDEN'}
        if(window.noResponse)throw Error('조회 중단')
        const days=new Map()
        for(const [date,period] of [['2026-12-15',1],['2026-12-17',4],['2026-12-18',1]]){
          if(!dates.includes(date))continue
          const day=new Date(date).getUTCDay()
          const plan={from:'2026-08-01',until:'2027-02-01',termId:'term',
            classes:[{id:'local',grade:1,number:1,officialId:'class'}],teachers:[{id:'teacher',kind:'person'},{id:'other',kind:'person'}],
            slots:[{id:'period',day,period,start:540,end:585}],
            courses:[{id:'from',classId:'local',name:'국어',subject:'국어',teacherId:'other'},
                     {id:'to',classId:'local',name:'도덕',subject:'도덕',teacherId:'teacher'}],
            lessons:[{slotId:'period',courseId:'from'}]}
          const blocked=window.allBusy||date==='2026-12-18'
          days.set(date,{complete:true,roster:{available:true,timeZone:'Asia/Seoul',plans:[plan],date},
            pendingCourses:window.pendingChange?[window.pendingChange]:[],
            members:new Map([['teacher','linked'],['other','another']]),basis:{termId:'term',unsupportedFeatures:[],fixed:[],
              slots:[{id:'slot',day,periods:1,startMinute:540,endMinute:585}],
              resources:[{id:'room',kind:'room',capacity:1,label:'교실'},{id:'class',kind:'class'},{id:'linked',kind:'teacher',label:'시험 교사 B'}],
              unavailable:blocked?[{resourceId:'room',day,startMinute:530,endMinute:550}]:[],
              lessons:[{courseId:'to',periods:1,allowedSlotIds:['slot'],resourceIds:['room','class','linked']}]},
            lessons:[{id:'source',version:1,label:'국어',teachers:[{id:'another',name:'시험 교사 A'}],state:'scheduled',
              time:{startsAt:date+'T00:00:00.000Z',endsAt:date+'T00:45:00.000Z'}}],
            references:[{lessonId:'source',version:1,groups:[{id:'class'}],rooms:[]}]})
          if(window.weeklyOnly)Object.assign(days.get(date),{weeklyOnly:true,complete:false,lessons:[],references:[],asOf:'2026-12-15T01:00:00.000Z'})
        }
        return active()?days:undefined
      }`}))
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
      if(forbidden)return route.fulfill({status:403,json:{error:{code:'FORBIDDEN'}}})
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
const start=async(basisDay="2026-12-15")=>{
  await page.goto('http://127.0.0.1:5188/')
  await page.evaluate(({m,basisDay})=>{window.member=m;window.basisDay=basisDay},{m:member,basisDay})
  await page.addScriptTag({content:bundle.outputFiles[0].text})
}
try{
  await start()
  await visible('9,441');await visible('+654');await visible('10,095')
  await screenshot('01-hours')
  await button('빠른 계산').click()
  await page.getByLabel('시수 도우미').fill('1학년 1반 도덕 몇 시간?')
  await button('묻기').click()
  await page.locator('.hr-answer').filter({hasText:'누계 67시간'}).waitFor()
  await page.getByLabel('시수 도우미').fill('시험 시수')
  await button('묻기').click()
  await page.locator('.hr-answer').filter({hasText:'교과 고사 합계 174시간'}).waitFor()
  assert.deepEqual(calls,['class_hours'])
  await button('답변 닫기').click()
  console.log('  ✓ 연간 자료·시수 질문은 교사 이름과 유료 호출 없이 계산')
  await button('비교표').click()
  const matrix=page.locator('.hr-matrix')
  assert.equal(await matrix.locator('thead tr th').count(),11)
  await button('반별 차이 큰 순').click()
  const gaps=await matrix.locator('tbody tr > td:last-child').allTextContents()
  assert.deepEqual(gaps,gaps.slice().sort((a,b)=>(Number(b)||0)-(Number(a)||0)))
  await button('반별 차이 큰 순').click()
  await page.getByLabel('시수 학급').selectOption('1')
  assert.equal(await matrix.locator('thead tr th').count(),5)
  await page.getByLabel('비교할 시수').selectOption('completed')
  await button('1-1 도덕 누계 67시간 상세').click()
  const pastExams=rows.filter(([d,,group,,,subject,kind])=>group==='1-1'&&subject==='도덕'&&kind==='고사'&&d<='2026-12-14').length
  await page.getByText('지필고사 1시간 포함 (누계 '+pastExams+' · 예정 '+(1-pastExams)+')').waitFor()
  await page.locator('.hr-months button').first().click()
  await page.locator('.hr-slots').getByRole('button',{name:'주간표'}).first().click()
  await page.getByLabel('도덕 강조 해제').waitFor()
  await page.locator('.hr-week .hr-highlight button').first().click()
  await button('시수 분석').click()
  await page.locator('.hr-detail').filter({hasText:'1-1 · 도덕'}).waitFor()
  await button('목표 설정').click()
  const goal=page.getByLabel('1-1 도덕 연간 목표')
  await goal.waitFor()
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='1-1 도덕 연간 목표')
  const paste=async text=>goal.evaluate((el,value)=>{
    const clipboardData=new DataTransfer()
    clipboardData.setData('text/plain',value)
    el.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}))
  },text)
  await paste('70\t71\t72\r\n')
  const last=page.getByLabel('1-3 도덕 연간 목표')
  assert.equal(await last.inputValue(),'72')
  await paste('75\t=10+5')
  await page.getByRole('alert').waitFor()
  assert.equal(await goal.inputValue(),'70')
  await button('실행 취소').click()
  assert.equal(await last.inputValue(),'')
  await button('다시 실행').click()
  assert.equal(await last.inputValue(),'72')
  await button('수정 취소').click()
  await button('상세 닫기').click()
  console.log('  ✓ 학년별 비교표 → 월별 교시 → 주간표 → 교과 목표, 엑셀 붙여넣기와 일괄 복구')
  await button('연간 목표 설정').click()
  await goal.fill('71')
  await button('1학년 도덕 목표 복사').click()
  await page.waitForFunction(()=>window.locked)
  assert.equal(await button('AI 도움').isDisabled(),true)
  await page.evaluate(()=>window.render(1))
  await page.waitForFunction(()=>performance.getEntriesByType('resource').filter(x=>x.name.endsWith('/api/neis/data')).length>1)
  assert.equal(await goal.inputValue(),'71')
  assert.equal(await page.getByLabel('1-3 도덕 연간 목표').inputValue(),'71')
  disconnect=true
  await page.evaluate(()=>window.render(2))
  await page.getByText(/재조회에 실패해/).waitFor()
  assert.equal(await goal.inputValue(),'71')
  disconnect=false
  await button('다시 확인').click()
  await page.getByText(/재조회에 실패해/).waitFor({state:'hidden'})
  await page.getByLabel('1-1 국어 연간 목표').fill('0')
  await page.getByLabel('목표 CSV 불러오기').setInputFiles({name:'목표.csv',mimeType:'text/csv',buffer:Buffer.from('학년도,학년,반,교과,연간목표\n2027,1,1,도덕,1')})
  await page.getByRole('alert').waitFor()
  assert.equal(await goal.inputValue(),'71')
  await page.getByLabel('목표 CSV 불러오기').setInputFiles({name:'목표.csv',mimeType:'text/csv',buffer:Buffer.from('학년도,학년,반,교과,연간목표\n2026,1,2,도덕,75')})
  await page.getByText(/학년별로 확인 후 적용/).waitFor()
  await button('목표 적용').click()
  await page.waitForFunction(()=>window.locked===false)
  await page.getByLabel('교과별 학급 비교').selectOption('도덕')
  await button('상세 목록').click()
  await button('1-1 · 도덕 ›').click()
  await page.locator('.hr-detail').filter({hasText:'보강 후보'}).waitFor()
  await screenshot('02-forecast')
  await button('교환·변경 검토 →').click()
  assert.match(await page.evaluate(()=>window.opened),/^202(6-12|7-01)-\d\d$/)
  await button('보강 후보 비교').click()
  const choice=page.locator('.hr-makeup input[type=checkbox]').first()
  await button('배정 가능 2').waitFor()
  await button('충돌 1').click()
  assert.equal(await choice.isDisabled(),true)
  await visible('교실 사용 불가 시간입니다.')
  await button('확인 필요 7').click()
  assert.equal(await page.getByRole('button',{name:/분산 추천/}).count(),0)
  await button('전체 10').click()
  await button('전체 보강안 만들기').click()
  await button('검토안에 1시간 추가').waitFor()
  await width(320)
  await width(1240)
  await screenshot('10-auto')
  await button('검토안에 1시간 추가').click()
  assert.equal(await button('승인 조건 확인').count(),0,'개인 목표에서는 운영 요청을 열지 않는다')
  await button('자동 추가 취소').click()
  await page.evaluate(()=>window.weeklyOnly=true)
  await button('교사·교실 다시 확인').click()
  await button('전체 보강안 만들기').click()
  const tentative=page.getByRole('region',{name:'기본표 참고안'})
  await tentative.getByText('12-17 · 4교시',{exact:true}).waitFor()
  assert.equal(await tentative.locator('button').count(),0)
  assert.equal(await page.getByRole('button',{name:/검토안에 .*시간 추가/}).count(),0)
  assert.equal(await page.getByRole('button',{name:/승인 조건 확인/}).count(),0)
  await width(320)
  await width(1240)
  await screenshot('12-weekly')
  await button('미리보기 닫기').click()
  // 기존 운영표가 없고 승인 담당자 수만 부족할 때만 기본표 기준으로 별도 조회한다.
  await page.evaluate(()=>{window.gateReason='approvers_missing';window.render(730)})
  await page.getByText(/승인 담당자/).first().waitFor()
  await button('기본표 참고안 만들기').click()
  await visible('기본표 참고안 · 1교시')
  await tentative.getByText('12-17 · 4교시',{exact:true}).waitFor()
  assert.equal(await tentative.locator('button').count(),0)
  assert.equal(await page.getByRole('button',{name:/검토안에 .*시간 추가|승인 조건 확인/}).count(),0)
  assert.equal(await page.getByLabel('선택한 보강 검토안').count(),0)
  await button('미리보기 닫기').click()
  for(const [revision,reason] of [[731,'not_allowed'],[732,'failed']]){
    await page.evaluate(({revision,reason})=>{window.gateReason=reason;window.render(revision)},{revision,reason})
    await page.waitForFunction(n=>window.gateReads.length===n,revision-729)
    await button('승인 내역 다시 확인').waitFor()
    await button('전체 보강안 만들기').waitFor()
    assert.equal(await button('전체 보강안 만들기').isDisabled(),true)
    assert.equal(await button('기본표 참고안 만들기').count(),0)
    assert.equal(await tentative.count(),0)
  }
  assert.deepEqual(await page.evaluate(()=>window.gateReads.map(p=>p.p_member_id)),['teacher','teacher','teacher'])
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(n=>n!=='workhub_teacher_roster_published')),[])
  await page.evaluate(()=>{window.gateReason=null;window.render(733)})
  await button('승인 내역 다시 확인').waitFor({state:'hidden'})
  console.log('  ✓ 승인 담당자 부족만 기본표 참고 허용·교사 미허용과 조회 실패 시 차단·실제 쓰기 0건')
  await page.evaluate(()=>window.weeklyOnly=false)
  await button('교사·교실 다시 확인').click()
  await button('배정 가능 2').waitFor()
  await choice.check()
  await page.getByLabel('선택한 보강 검토안').waitFor()
  await page.evaluate(()=>window.leave())
  await page.locator('.hr-studio').waitFor({state:'detached'})
  await page.evaluate(()=>window.render(3))
  await page.getByLabel('선택한 보강 검토안').waitFor()
  await screenshot('05-makeup',true)
  await button('교과별 시수').click()
  await page.locator('.hr-detail').filter({hasText:'1-1 · 도덕'}).waitFor()
  await button('보강 추천 (1)').click()
  await button('선택 해제').click()
  assert.equal(await page.getByLabel('선택한 보강 검토안').count(),0)
  await button('분산 추천 1시간 담기').click()
  await page.getByLabel('선택한 보강 검토안').waitFor()
  await page.evaluate(()=>window.allBusy=true)
  await button('교사·교실 다시 확인').click()
  await page.getByText(/다시 확인할 선택 1건/).waitFor()
  assert.equal(await button('검토안 CSV 받기').isDisabled(),true)
  await page.evaluate(()=>{window.allBusy=false;window.noResponse=true})
  await button('교사·교실 다시 확인').click()
  await page.getByText(/교사·교실 조회 실패/).waitFor()
  assert.equal(await page.getByRole('button',{name:/분산 추천/}).count(),0)
  await page.evaluate(()=>window.noResponse=false)
  await button('교사·교실 다시 확인').click()
  await button('배정 가능 2').waitFor()
  await width(320)
  await width(1240)
  await button('추천 담기 취소').click()
  assert.equal(await page.getByLabel('선택한 보강 검토안').count(),0)
  console.log('  ✓ 교환 검토 전후 보강 선택과 학급별 상세 복원')
  await button('연간 목표 수정').click()
  await goal.fill('73')
  await page.evaluate(()=>{
    const key=Object.keys(localStorage).find(k=>k.startsWith('workhub.class-hours.v1'))
    const values=JSON.parse(localStorage.getItem(key))
    localStorage.setItem(key,JSON.stringify({...values,'1-1/도덕':'72'}))
  })
  await button('목표 적용').click()
  await page.getByRole('alert').filter({hasText:'다른 창'}).waitFor()
  assert.equal(await goal.inputValue(),'73')
  await button('수정 취소').click()
  await start()
  await button('비교표').click()
  await button('1-1 도덕 예상 합계 70시간 상세').click()
  await button('목표 72시간 수정').waitFor()
  await button('상세 닫기').click()
  await page.getByLabel('목표 대비 필터').selectOption('short')
  await visible('1 부족')
  await page.getByLabel('목표 대비 필터').selectOption('')
  console.log('  ✓ 목표 CSV·학년 일괄 설정·편집 잠금 및 재조회·예상 부족과 교환 검토 연결')
  await width(375)
  await screenshot('03-mobile')
  await width(320)
  await button('주간 시간표').click()
  await page.getByLabel('주간 시간표 날짜').fill('2026-04-28')
  await button('2026-04-28 1-1 2교시 도덕 고사').click()
  await page.getByText('나이스 원문 도덕 · 고사 · 누계').waitFor()
  await button('2026-04-28 1-1 1교시 자기주도학습').click()
  await page.getByText('나이스 원문 자기주도학습 · 집계 제외').waitFor()
  await page.getByLabel('원본 구분').selectOption('exam')
  await visible('12칸')
  await page.getByLabel('원본 구분').selectOption('all')
  await page.getByLabel('주간 시간표 날짜').fill('2026-04-08')
  await button('다음 주').click()
  assert.equal(await page.getByLabel('주간 시간표 날짜').inputValue(),'2026-04-15')
  await button('이전 주').click()
  await page.locator('.hr-week td button').first().click()
  await page.getByLabel('선택한 교시').waitFor()
  await page.keyboard.press('Escape')
  await page.getByLabel('선택한 교시').waitFor({state:'hidden'})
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
  await page.getByText('집계 기준',{exact:true}).click()
  await page.getByText(/전체 편성 9,441.*654.*10,095.*지필고사 174시간.*자기주도학습.*3,111칸/).waitFor()
  await width(320)
  const downloading=page.waitForEvent('download')
  await button('비교 CSV').click()
  assert.match((await downloading).suggestedFilename(),/2026-04-08.*csv/)
  forbidden=true
  await button('최신 나이스 비교').click()
  await page.getByText(/조회 권한이나 소속이 바뀌었습니다/).waitFor()
  assert.equal(await button('시수 CSV').count(),0)
  assert.equal(await button('비교 CSV').count(),0)
  await button('시수 다시 확인').click()
  await page.getByText(/현재 권한으로/).first().waitFor()
  assert.equal(calls.at(-1),'class_hours')
  assert.deepEqual(await page.evaluate(()=>window.calls),['workhub_teacher_roster_published'])
  forbidden=false
  await button('시수 다시 확인').click()
  await page.locator('.hr-metrics').waitFor()
  forbidden=true
  await page.evaluate(()=>window.render(2))
  await page.getByText(/현재 권한으로/).first().waitFor()
  assert.equal(await page.locator('.hr-metrics').count(),0)
  assert.deepEqual(calls.filter(k=>k!=='class_hours'),['timetable','timetable'])
  assert.deepEqual(errors,[])
  console.log('  ✓ 과거 주간표·지필고사 산입·자기주도학습 제외·날짜별 대조·내려받기·권한 회수·320px 및 375px')
  forbidden=false
  const {schoolCode,...curriculum}=read('class-targets-2026')
  data.curriculum={...curriculum,rows:curriculum.rows.map(r=>({...r,annual:(r.firstWeekly+r.weekly)*curriculum.termWeeks}))}
  await start('2026-12-16')
  await width(1240)
  await visible('9,180')
  await button('내 설정으로 비교').click()
  const myMath=page.locator('.hr-overview').getByRole('button',{name:/1-1 수학 누계/})
  assert.match(await myMath.getAttribute('title'),/내 설정 · 목표 미설정 .*학교 목표 .*153시간/)
  await button('학교 기준으로 복귀').click()
  await visible('9,180')
  await page.getByText('집계 기준',{exact:true}).click()
  await button('학교 기준과 비교').click()
  assert.equal(await goal.inputValue(),'72')
  const math=page.getByLabel('1-1 수학 연간 목표')
  assert.equal(await math.inputValue(),'')
  await page.getByRole('button',{name:/학교 기준으로 빈칸 채우기/}).click()
  assert.equal(await math.inputValue(),'153')
  assert.equal(await goal.inputValue(),'72')
  assert.equal(await page.getByLabel('1-1 국어 연간 목표').inputValue(),'0')
  await button('실행 취소').click()
  assert.equal(await math.inputValue(),'')
  await page.evaluate(()=>localStorage.clear())
  await start('2026-12-16')
  await page.locator('.hr-overview').waitFor()
  const overview=page.locator('.hr-overview')
  assert.equal(await overview.locator('table').count(),9)
  assert.deepEqual(await overview.locator('thead').first().locator('th').allTextContents(),
    ['교과','현재 누계','학년 말 예상','연간 목표','예상 과부족'])
  await overview.getByText('학급 편성 기준 · 교사별 실적과 별도').waitFor()
  await overview.getByText('인정 지필고사 포함 · 집계 교과 공란 제외').waitFor()
  await overview.getByText('예상 과부족 = 학년 말 예상 − 연간 목표').waitFor()
  assert.equal(await overview.locator('tbody tr').count(),144)
  assert.equal(await overview.locator('tr[data-status=short]').count(),7)
  assert.equal(await overview.locator('tr[data-status=met]').count(),54)
  assert.equal(await overview.locator('tr[data-status=surplus]').count(),53)
  assert.equal(await overview.locator('tr[data-status=unset]').count(),30)
  assert.deepEqual(await page.locator('.hr-metrics strong').allTextContents(),['8,747','9,298','9,180','7시간'])
  const row=(group,name)=>page.getByRole('table',{name:group+' 교과별 누계와 목표'}).getByRole('row').filter({has:page.getByRole('button',{name})})
  const example=row('1학년 1반',/1-1 수학 누계/)
  assert.deepEqual(await example.locator('td').allTextContents(),['150','158','153','+5'])
  await screenshot('07-overview')
  const priority=page.getByRole('group',{name:'시수 바로가기'})
  assert.equal(await priority.getByRole('button',{name:/부족 상세/}).count(),3)
  await priority.getByRole('button',{name:/부족 상세/}).first().click()
  await button('상세 닫기').click()
  await button('부족 전체 7건').click()
  assert.equal(await overview.locator('tbody tr').count(),7)
  await button('부족만 보기').click()
  assert.equal(await overview.locator('table').count(),9)
  await example.getByRole('button').click()
  await visible('학교 목표 · 1학기 5 × 17 + 2학기 4 × 17 = 153시간')
  await button('상세 닫기').click()
  await button('부족만 보기').click()
  assert.equal(await overview.locator('tbody tr').count(),7)
  const short=row('2학년 1반',/2-1 역사 누계/)
  assert.deepEqual((await short.locator('td').allTextContents()).slice(-3),['101','102','-1'])
  await screenshot('08-shortage')
  await short.getByRole('button').click()
  await visible('학교 목표 · 1학기 3 × 17 + 2학기 3 × 17 = 102시간')
  await button('상세 닫기').click()
  await button('부족만 보기').click()
  await width(375)
  await screenshot('09-overview-mobile')
  assert.equal(await page.getByLabel('시수 학급').isVisible(),false)
  await button('필터').click()
  assert.equal(await page.getByLabel('시수 학급').isVisible(),true)
  await button('필터').click()
  await width(320)
  assert.equal(await overview.locator('table').evaluateAll(t=>t.every(el=>el.scrollWidth<=el.clientWidth+1)),true)
  // 합성 응답 한 칸만 바꿨다 복구해 9학급의 모든 표시값을 대조한다.
  const snapshot=()=>overview.locator('tbody tr').evaluateAll(list=>list.map(tr=>
    [tr.closest('table').getAttribute('aria-label'),...Array.from(tr.cells,cell=>cell.textContent)]))
  const original=await snapshot()
  const cell=rows.find(([d,,group,,,subject,kind])=>d<'2026-12-16'&&group==='2-1'&&subject==='수학'&&kind==='수업·활동')
  assert.ok(cell)
  data.rows=rows.map(r=>r===cell?[...r.slice(0,4),'역사','역사','수업·활동']:r)
  await start('2026-12-16')
  await overview.waitFor()
  const expected=structuredClone(original)
  for(const [subject,change] of [['수학',-1],['역사',1]]){
    const item=expected.find(([table,s])=>table==='2학년 1반 교과별 누계와 목표'&&s===subject)
    assert.ok(item)
    item[2]=String(Number(item[2])+change)
    item[3]=String(Number(item[3])+change)
    const delta=Number(item[3])-Number(item[4])
    item[5]=(delta>0?'+':'')+delta
  }
  assert.deepEqual(await snapshot(),expected)
  data.rows=rows
  await start('2026-12-16')
  await overview.waitFor()
  assert.deepEqual(await snapshot(),original)
  console.log('  ✓ 320px에서 2-1 수학 한 칸을 역사로 바꿔 누계·학년 말·과부족 각각 −1·+1 및 원상 복구 확인')
  await width(1240)
  await page.getByText('집계 기준',{exact:true}).click()
  await page.getByText(/114개 목표 적용 중/).waitFor()
  await page.getByText(/전체 편성 9,504.*591.*10,095/).waitFor()
  console.log('  ✓ 9학급 144개 행의 네 수치·학기별 산식·부족 상계 금지·학교 기준과 내 설정 분리')
  await button('학교 기준과 비교').click()
  assert.equal(await goal.inputValue(),'68')
  assert.equal(await math.inputValue(),'153')
  await screenshot('06-school-goals',true)
  await button('3학년').click()
  assert.equal(await page.getByLabel('3-1 영어 연간 목표').inputValue(),'136')
  await width(320)
  await button('닫기').click()
  await width(1240)
  const ai=[]
  await page.route('**/api/workhub-ai/chat',async route=>{
    const body=route.request().postDataJSON()
    ai.push(body)
    const {requestKey}=body
    const payload=body.action==='hoursBudget'?{month:'2026-12',limitMicroUsd:5000000,usedMicroUsd:0,reservedMicroUsd:0}:
      body.action==='hoursAsk'?{requestKey,state:'pending',reason:'in_progress'}:
      {requestKey,state:'completed',thread:{id:'thread-1',mode:'school',version:1,title:'시수 분석',nextCursor:null,
        exchanges:[{id:'exchange',requestKey,intent:'school_advice',prompt:'[시수 도우미] '+body.question,
          segments:body.question.includes('지정 보강')?[{text:'수업과 교실을 확인해 주세요.',citations:[]},
            {text:'시간표 초안\n보강 · 1-1 · 2026-12-17 · 4교시 · 도덕',citations:[]}]:
            [{text:'국어 시수가 부족한 반부터 확인할게요. 금요일은 제외했습니다.',citations:[]},
            {text:'변경안 조건\n교과 · 국어\n제외 요일 · 5',citations:[]}],createdAt:'2026-12-16T00:00:00Z',
          studentContext:null,proposal:null,execution:{quality:'review',reviewOf:null,model:'claude-sonnet-5-5'}}]}}
    return route.fulfill({json:{contract:'assistant.v1',schoolId:'school',memberId:'teacher',data:payload}})
  })
  await button('빠른 계산').click()
  await page.getByLabel('시수 도우미').fill('무료 계산용 검색어')
  async function openHoursAdvisor(){
    await button('AI 도움').click()
    await button('시수 AI 과목별 과부족·보강 상담').click()
    assert.equal(await button('AI 도움').getAttribute('aria-expanded'),'false')
  }
  await openHoursAdvisor()
  const aiInput=page.getByLabel('시수 AI 질문')
  await aiInput.waitFor()
  assert.equal(await aiInput.inputValue(),'')
  await button('도우미 닫기').click()
  await short.getByRole('button').click()
  await button('AI로 보강 검토').click()
  assert.match(await aiInput.inputValue(),/^2-1 역사 /)
  await button('도우미 닫기').click()
  await row('2학년 2반',/2-2 국어 누계/).getByRole('button').click()
  await button('AI로 보강 검토').click()
  assert.match(await aiInput.inputValue(),/^2-2 국어 /)
  await aiInput.fill('내가 쓰던 질문')
  await button('도우미 닫기').click()
  await short.getByRole('button').click()
  await button('AI로 보강 검토').click()
  assert.equal(await aiInput.inputValue(),'내가 쓰던 질문')
  await aiInput.fill('')
  await button('상세 닫기').click()
  await button('보강안 만들기').click()
  assert.match(await aiInput.inputValue(),/교사 공강과 교실/)
  await button('무료 계산').click()
  assert.equal(await page.getByLabel('시수 도우미').inputValue(),'무료 계산용 검색어')
  await openHoursAdvisor()
  assert.match(await aiInput.inputValue(),/교사 공강과 교실/)
  await aiInput.fill('')
  await width(320)
  await width(1240)
  await page.evaluate(()=>window.scrollTo(0,0))
  await screenshot('13-hours-ai')
  assert.equal(ai.filter(a=>a.action!=='hoursBudget').length,0)
  await page.getByLabel('시수 AI 질문').fill('금요일은 제외하고 국어 보강을 잡아 줘')
  await button('Sonnet 분석 요청').click()
  await button('이전 답변 확인').click()
  await button('조건대로 변경안 보기').waitFor()
  assert.deepEqual(ai.filter(a=>a.action!=='hoursBudget').map(b=>b.action),['hoursAsk','hoursRecover'])
  const ask=ai.find(a=>a.action==='hoursAsk')
  assert.equal(ask.snapshot.rows.length,144)
  assert.deepEqual(ai.find(a=>a.action==='hoursRecover'),{...ask,action:'hoursRecover'})
  assert.doesNotMatch(JSON.stringify(ask.snapshot),/teacher|room|linked|another|schoolId|userId/)
  await width(320)
  await width(1240)
  await screenshot('11-advisor')
  // 이미 받은 AI 답변을 읽기 전용 조건으로 전환해도 유료 요청을 다시 보내지 않는다.
  await page.evaluate(()=>{window.gateReason='approvers_missing';window.render(918)})
  await button('조건대로 참고안 보기').waitFor()
  assert.equal(await button('조건대로 변경안 보기').count(),0)
  await button('조건대로 참고안 보기').click()
  await page.locator('.ha-proposal').filter({hasText:'국어 · 금요일 제외'}).waitFor()
  assert.equal(await page.getByRole('button',{name:/검토안에 .*시간 추가|승인 조건 확인/}).count(),0)
  await button('미리보기 닫기').click()
  await button('교과별 시수').click()
  await openHoursAdvisor()
  await button('조건대로 참고안 보기').waitFor()
  await page.evaluate(()=>{window.gateReason=null;window.render(919)})
  await button('조건대로 참고안 보기').waitFor({state:'hidden'})
  assert.deepEqual(ai.filter(a=>a.action!=='hoursBudget').map(b=>b.action),['hoursAsk','hoursRecover'])
  await button('조건대로 변경안 보기').click()
  await page.locator('.ha-proposal').filter({hasText:'국어 · 금요일 제외'}).waitFor()
  assert.equal(await page.getByLabel('선택한 보강 검토안').count(),0)
  assert.equal(ai.filter(a=>a.action==='hoursAsk').length,1)
  await button('교과별 시수').click()
  await page.evaluate(()=>{window.failHours=true; window.render(923)})
  await button('승인 내역 다시 확인').waitFor()
  await button('보강 추천').click()
  await button('미리보기 닫기').click()
  assert.equal(await button('전체 보강안 만들기').isDisabled(),true)
  await page.evaluate(()=>window.failHours=false)
  await button('승인 내역 다시 확인').click()
  await button('교과별 시수').click()
  disconnect=true
  await page.evaluate(()=>window.render(924))
  await page.getByText(/최신 시수 확인 전까지/).waitFor()
  await button('보강 추천').click()
  assert.equal(await button('전체 보강안 만들기').isDisabled(),true)
  await button('교과별 시수').click()
  disconnect=false
  await button('다시 확인').click()
  await page.getByText(/최신 시수 확인 전까지/).waitFor({state:'hidden'})
  console.log('  ✓ 여러 반 보강안·유료 요청 분리·원번호 조회·조건 전달·승인 이력 조회 실패 시 배정 차단')
  await page.evaluate(()=>window.blockReview=true)
  await button('보강 추천').click()
  await page.getByText(/조회 권한이나 소속이 바뀌었습니다/).waitFor()
  assert.equal(await button('시수 CSV').count(),0)
  assert.deepEqual(errors,[])
  console.log('  ✓ 보강 충돌 제외·재조회·조회 실패·권한 회수 및 학교 기준 114건·직접 입력·0 보존')
  // 같은 운영 수업 모형과 작은 합성 학교 목표만 사용해 대화부터 승인 화면 직전까지 확인한다.
  const callsBefore=ai.length
  Object.assign(data,{
    cutoff:'2026-12-14',coverageEnd:'2026-12-18',
    rows:[['2026-12-15',1],['2026-12-17',4],['2026-12-18',1]].map(([day,p])=>[day,2,'1-1',p,'국어','국어','수업·활동']),
    internal:{version:3,confirmedAt:null,ranges:[],canConfirm:true},
    desk:{pending:0,unpublished:0,receivedAt:null,publishedAt:null},
    curriculum:{year:2026,termWeeks:17,source:'합성 시수',weeklySource:'합성 배정',rows:[
      {grade:1,subject:'국어',firstWeekly:0,weekly:0,annual:0},
      {grade:1,subject:'도덕',firstWeekly:0,weekly:1,annual:17},
    ]},
  })
  await start()
  await button('시간표 AI').click()
  const input=page.getByLabel('시간표 질문',{exact:true})
  await input.fill('교사 부담을 분산해서 보강안 만들어줘')
  await input.press('Enter')
  const review=page.getByRole('region',{name:'보강안 검토'})
  await review.getByText('학교 전체 부족 17 → 15시간').waitFor()
  await review.getByText('교사별 하루 수업 · 운영표와 비교').click()
  await review.getByText('0 → 1교시').first().waitFor()
  assert.doesNotMatch(await review.innerText(),/12\/18|linked|another/)
  await width(320)
  await page.setViewportSize({width:1240,height:1340})
  await screenshot('14-agent-makeup')
  await input.fill('금요일과 1교시 제외')
  await input.press('Enter')
  await review.getByText('학교 전체 부족 17 → 16시간').waitFor()
  assert.doesNotMatch(await review.innerText(),/12\/15|12\/18/)
  await review.getByRole('button',{name:'보강 승인 화면 열기'}).click()
  const selected=page.getByLabel('승인 요청할 보강 교시')
  await selected.waitFor()
  assert.deepEqual(await selected.locator('option').allTextContents(),['1-1 · 2026-12-17 4교시 · 국어 → 도덕'])
  await button('시간표 AI').click()
  await input.fill('1-1 도덕 보강안 한 시간 추천해줘')
  await input.press('Enter')
  await review.getByText('학교 전체 부족 16 → 15시간').waitFor()
  await review.getByRole('button',{name:'보강 승인 화면 열기'}).click()
  await selected.waitFor()
  assert.deepEqual(await selected.locator('option').allTextContents(),[
    '1-1 · 2026-12-17 4교시 · 국어 → 도덕','1-1 · 2026-12-15 1교시 · 국어 → 도덕',
  ])
  await page.waitForFunction(()=>document.querySelector('[aria-label="승인 요청할 보강 교시"]')?.selectedIndex===1)
  assert.equal(await button('승인 조건 확인').isEnabled(),true)
  assert.equal(await button('보강 승인 요청 보내기').count(),0)
  assert.equal(ai.length,callsBefore)
  assert.deepEqual(errors,[])
  console.log('  ✓ 시간표 AI → 부족·교사 부담 비교 → 두 교시만 승인 화면에 전달, 자동 요청·유료 호출 없음')
  await page.evaluate(()=>window.pendingChange={date:'2026-12-15',className:'1-1',period:1,from:'국어',to:'도덕'})
  await button('교사·교실 다시 확인').click()
  await page.getByText(/후보일 동의·승인 대기 1교시/).waitFor()
  await visible('이미 접수·승인된 1교시를 검토안에서 제외했습니다.')
  assert.deepEqual(await selected.locator('option').allTextContents(),['1-1 · 2026-12-17 4교시 · 국어 → 도덕'])
  assert.equal(await button('승인 조건 확인').isDisabled(),true)
  await page.evaluate(()=>window.pendingChange=undefined)
  await button('교사·교실 다시 확인').click()
  await page.getByText(/후보일 동의·승인 대기 0교시/).waitFor()
  assert.equal(await button('승인 조건 확인').isEnabled(),true)
  assert.deepEqual(await selected.locator('option').allTextContents(),['1-1 · 2026-12-17 4교시 · 국어 → 도덕'])
  assert.equal(ai.length,callsBefore)
  console.log('  ✓ 대기 중인 보강만 정리하고 다른 날짜의 선택은 보존, 대기 해소 후 해당 과목 승인 가능')
  await start()
  await button('학년 말 조정').click()
  const annual=page.getByRole('region',{name:'학년 말 조정안'})
  const comparison=annual.getByRole('group',{name:'같은 조건의 보강안 비교'})
  await comparison.getByText('부족 2시간 해소 · 15시간 남음').waitFor()
  assert.match(await comparison.innerText(),/같은 교시를 골랐습니다/)
  const initialComparison=await comparison.innerText()
  await annual.getByLabel('학년 말 조정 기준').selectOption('teacher')
  await annual.getByRole('button',{name:'전체 2교시 승인 검토'}).waitFor()
  assert.equal(await comparison.innerText(),initialComparison)
  assert.match(await annual.innerText(),/남은 부족 시수 · 15시간/)
  assert.doesNotMatch(await annual.innerText(),/12\/18|linked|another/)
  await annual.getByText('교과별 예상 시수와 목표').click()
  await width(320)
  assert.equal(await comparison.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
  await page.setViewportSize({width:1240,height:1120})
  await screenshot('15-year-end')
  await input.fill('금요일과 1교시 제외')
  await input.press('Enter')
  await comparison.getByText('부족 1시간 해소 · 16시간 남음').waitFor()
  assert.equal(await button('보강 승인 요청 보내기').count(),0)
  await annual.getByRole('button',{name:'전체 1교시 승인 검토'}).click()
  await selected.waitFor()
  assert.deepEqual(await selected.locator('option').allTextContents(),['1-1 · 2026-12-17 4교시 · 국어 → 도덕'])
  await button('시간표 AI').click()
  await input.fill('전체 학급의 학년 말 시수 조정안을 만들어 줘')
  await input.press('Enter')
  await annual.getByText(/기존 1교시 포함/).waitFor()
  await annual.getByRole('button',{name:'전체 1교시 승인 검토'}).click()
  await selected.waitFor()
  assert.equal(await selected.locator('option').count(),2)
  assert.equal(await button('보강 승인 요청 보내기').count(),0)
  assert.equal(ai.length,callsBefore)
  assert.deepEqual(errors,[])
  console.log('  ✓ 전교 시수 조정·남은 시수와 사유·제외 조건 추가·기존 검토안 유지·자동 전송 및 과금 없음')
  await start()
  await openHoursAdvisor()
  await aiInput.fill('1-1 12월 17일 4교시 도덕 지정 보강')
  await button('Sonnet 분석 요청').click()
  await button('이전 답변 확인').click()
  await button('시수·교사 부담 비교').click()
  await button('보강 승인 검토').waitFor()
  await page.getByRole('table',{name:'학급별 시수 변화'}).getByText('1-1 · 도덕').waitFor()
  await width(320)
  await button('보강 승인 검토').click()
  await selected.waitFor()
  assert.deepEqual(await selected.locator('option').allTextContents(),['1-1 · 2026-12-17 4교시 · 국어 → 도덕'])
  assert.equal(await button('보강 승인 요청 보내기').count(),0)
  assert.deepEqual(ai.slice(callsBefore).filter(r=>r.action!=='hoursBudget').map(r=>r.action),['hoursAsk','hoursRecover'])
  assert.deepEqual(errors,[])
  console.log('  ✓ 모의 Sonnet 지정 보강 조건 복구 → 최신 시수·배정 확인 → 승인 교시 선택')
}finally{await browser.close()}
