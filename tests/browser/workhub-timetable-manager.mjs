// 실제 라우터와 관리실을 합성 일반 교사로 확인한다. 운영·유료 요청은 전부 차단한다.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { join } from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'

const root = fileURLToPath(new URL('../../',import.meta.url))
const bundle = buildSync({ stdin:{resolveDir:root,loader:'jsx',contents:`
 import {createRoot} from 'react-dom/client'
 import App from './apps/main/src/App.jsx'
 import {supabase} from './packages/shared/src/index.js'
 const {scenario}=window
 const member={id:'member',userId:'teacher',schoolId:'school',name:'담당 교사',role:'teacher',active:true,
   departmentIds:[],gradeIds:[],subjectIds:[],validFrom:'2026-03-01',validThrough:'2099-12-31'}
 const profile={id:member.userId,name:member.name,email:'teacher@example.invalid',role:'teacher',is_active:true,department_id:null,extra_permissions:[]}
 window.calls=[]
 window.allowed=scenario!=='denied'
 supabase.auth.getSession=async()=>({data:{session:{user:{id:profile.id},access_token:'synthetic'}},error:null})
 supabase.auth.onAuthStateChange=()=>({data:{subscription:{unsubscribe(){}}}})
 supabase.from=()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:profile,error:null})})
 const ok=data=>({data,error:null})
 const unavailable={data:null,error:{code:'PGRST202'}}
 const envelope=(contract,data)=>ok({contract,schoolId:'school',memberId:'member',data})
 supabase.rpc=async(name,args)=>{
   window.calls.push(name)
   switch(name){
     case 'site_seasonal_status': return ok({contract:'site.seasonal.v1',feature:'assessment-plan',enabled:false,version:1,updatedAt:null,canManage:false})
     case 'workhub_participant_access':
     case 'workhub_timetable_exchange_access':
     case 'workhub_messaging_pilot_access': return unavailable
     case 'workhub_timetable_manager_access':
       if(scenario==='missing')return unavailable
       return ok({contract:'workhub.timetable-manager.v1',userId:member.userId,schoolId:'school',memberId:'member',allowed:window.allowed,revision:1})
     case 'workhub_timetable_manager_context':
       return ok({schools:[{id:'school',name:'시험 학교'}],basisDate:'2026-12-18',
         memberships:[scenario==='other'?{...member,userId:'another'}:scenario==='expired'?{...member,validThrough:'2026-12-17'}:member],
         schoolLabels:{school:{departmentIds:[],gradeIds:[],subjectIds:[]}}})
     case 'workhub_timetable_readiness':return envelope('timetable.v1',scenario==='noDesign'?{available:false,reason:'not_allowed'}:{available:true})
     case 'workhub_timetable_import_get':return unavailable
     case 'workhub_timetable_course_hours':return envelope('timetable-interventions.v1',{year:2026,rows:[],conflicts:0})
     case 'workhub_teacher_roster_get':return envelope('teacher-roster.v1',{revision:1,terms:[],teachers:[],members:[],classes:[],plans:[],links:[]})
     case 'workhub_teacher_roster_published':return envelope('teacher-roster.v1',{date:args.p_date,timeZone:'Asia/Seoul',available:true,plans:[],myTeacherIds:[]})
     default:window.unexpected.push(name);return unavailable
   }
 }
 window.unexpected=[]
 createRoot(document.getElementById('root')).render(<App/>)
`},alias:{'@daedong/shared':fileURLToPath(new URL('../../packages/shared/src/index.js',import.meta.url))},
 bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},
 define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"production"'},logLevel:'silent'})

const browser=await launchBrowser(),page=await browser.newPage(),errors=[],paid=[],other=[]
const output=process.env.WORKHUB_QA_OUTPUT
if(output)mkdirSync(output,{recursive:true})
const subjects=['국어','수학','역사','영어','체육','과학','음악','사회','도덕','미술']
const rows=[6,7,6,7,6].flatMap((periods,d)=>Array.from({length:9},(_,i)=>
  Array.from({length:periods},(_,p)=>{
    const subject=subjects[(i+d*3+p)%subjects.length]
    return ['2026-12-'+(14+d),2,(1+Math.floor(i/3))+'-'+(1+i%3),p+1,subject,subject,'수업·활동']
  })).flat())
const base='http://127.0.0.1:5176',routePath='/workhub/timetable'
page.setDefaultTimeout(12000)
page.on('pageerror',e=>errors.push(e.message))
await page.route('**/*',r=>{
  const url=new URL(r.request().url())
  if(url.origin===base){
    const font=url.pathname.match(/(PretendardVariable|TossFaceFontMac-0[789])\.woff2$/)
    if(font)return r.fulfill({contentType:'font/woff2',body:readFileSync(join(root,'apps/workhub/src/assets/fonts',font[1].startsWith('Toss')?'tossface':'',font[0]))})
    if(r.request().isNavigationRequest())return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div></html>'})
    if(url.pathname==='/api/neis/data'&&r.request().postDataJSON().kind==='class_hours'){
      return r.fulfill({json:{data:{contract:'class-hours.v1',schoolId:'school',memberId:'member',year:2026,
        cutoff:'2026-12-18',coverageEnd:'2026-12-18',rows,
        internal:{version:1,canConfirm:true,confirmedAt:null,ranges:[]},desk:{pending:0,receivedAt:null,publishedAt:null}}}})
    }
    if(url.pathname==='/api/neis/data'&&r.request().postDataJSON().kind==='desk'&&r.request().postDataJSON().action==='inspect'){
      const {from,to}=r.request().postDataJSON().body
      return r.fulfill({json:{data:{contract:'desk.v1',schoolId:'school',memberId:'member',year:2026,
        from,to,version:1,token:'a'.repeat(64),refreshStatus:'none',fetchedAt:null,publishedAt:null,
        approvedCount:0,published:[],changes:[],subjects}}})
    }
    if(url.pathname==='/api/workhub-ai/chat'){
      const {action}=r.request().postDataJSON()
      if(action!=='hoursBudget')paid.push(action)
      return r.fulfill({json:{contract:'assistant.v1',schoolId:'school',memberId:'member',
        data:{month:'2026-12',limitMicroUsd:5000000,usedMicroUsd:0,reservedMicroUsd:0}}})
    }
  }
  other.push(url.pathname)
  return r.abort()
})
async function boot(scenario,path=routePath) {
  await page.goto(base+path)
  await page.addStyleTag({content:['apps/main/src/styles.css','apps/workhub/src/typography.css'].map(file=>readFileSync(join(root,file),'utf8')).join('\n')})
  await page.evaluate(s=>window.scenario=s,scenario)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
}
const heading=page.getByRole('heading',{name:'시간표 관리실',exact:true})
const button=name=>page.getByRole('button',{name,exact:true})
async function openAssignmentTools(){
  await page.getByRole('table',{name:'전체 학급 주간 시간표'}).waitFor()
  assert.equal(await button('전교 주간표').getAttribute('aria-pressed'),'true')
  const tools=button('자료·배정')
  assert.equal(await tools.getAttribute('aria-expanded'),'false')
  assert.equal(await button('교사 배정').count(),0)
  await tools.click()
  assert.equal(await tools.getAttribute('aria-expanded'),'true')
  await button('교사 배정').waitFor()
}
try{
  for(const scenario of ['denied','missing']){
    await boot(scenario)
    await page.waitForURL(base+'/')
    assert.equal(await page.evaluate(()=>window.calls.includes('workhub_timetable_manager_context')),false)
  }
  for(const scenario of ['other','expired']){
    await boot(scenario)
    await page.getByText('시간표 관리 권한과 학교 소속을 확인하지 못했습니다.').waitFor()
    assert.equal(await page.evaluate(()=>window.calls.includes('workhub_timetable_readiness')),false)
  }
  console.log('  ✓ 미허용·미설치·소속 불일치·재직 만료 차단')
  await boot('noDesign')
  await page.getByText('현재 학교의 시간표 관리 권한이 필요합니다.').waitFor()
  assert.equal(await button('교사 명부').count(),0)
  assert.equal(await button('자료·배정').count(),0)
  assert.equal(await button('교사 배정').count(),0)
  assert.equal(await page.getByRole('table',{name:'전체 학급 주간 시간표'}).count(),0)
  assert.equal(await button('AI 도움').count(),0)
  assert.equal(await button('시수 AI').count(),0)
  await boot('ready','/')
  await page.getByRole('link',{name:'시간표 관리실',exact:true}).first().click()
  await heading.waitFor()
  const school=page.getByRole('table',{name:'전체 학급 주간 시간표'})
  await school.waitFor()
  assert.equal(await school.locator('[data-cell]').count(),288)
  assert.equal(await school.locator('tbody tr').count(),9)
  const weekdays=page.getByRole('group',{name:'전교표 요일 바로가기'})
  const date=page.getByLabel('전교표 날짜')
  for(const size of [{width:1440,height:900},{width:1280,height:720},{width:390,height:844},{width:320,height:680}]){
    await page.setViewportSize(size)
    await page.evaluate(()=>window.scrollTo(0,0))
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
    await page.evaluate(()=>document.fonts.ready)
    if(size.width>=1280){
      await weekdays.waitFor({state:'hidden'})
      const box=await school.boundingBox()
      assert.ok(box.y+box.height<=size.height,'PC에서 전교표 9개 행을 한 번에 확인')
      assert.ok(await school.evaluate(t=>t.parentElement.scrollWidth<=t.parentElement.clientWidth+1))
    }else {
      await weekdays.getByText('좌우로 밀기').waitFor()
      const box=await school.boundingBox()
      assert.ok(box.y+120<size.height,'모바일에서 첫 학급 노출')
      const selectedVisible=await school.evaluate(async table=>{
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
        const area=table.parentElement.getBoundingClientRect()
        const selected=table.querySelector('th[scope=colgroup][data-selected=true]').getBoundingClientRect()
        return selected.right<=area.right+1 && selected.left>=area.left
      })
      assert.ok(selectedVisible,'창 너비가 달라져도 선택일이 표 안에 보인다')
    }
    if(output)await page.screenshot({path:join(output,'manager-'+size.width+'.png')})
  }
  for(const size of [{width:390,height:844},{width:320,height:680}]){
    await page.setViewportSize(size)
    assert.equal(await button('전교표 이전 주').innerText(),'이전 주')
    assert.equal(await button('전교표 다음 주').innerText(),'다음 주')
    await button('12/14 월요일로 이동').click()
    assert.equal(await date.inputValue(),'2026-12-14')
    assert.equal(await school.evaluate(t=>t.parentElement.scrollLeft),0)
    await school.evaluate(t=>{t.parentElement.scrollLeft=t.parentElement.scrollWidth})
    await button('12/14 월요일로 이동').click()
    assert.equal(await school.evaluate(t=>t.parentElement.scrollLeft),0,'같은 요일도 처음부터 다시 보기')
    await button('넓게 보기').click()
    await button('12/18 금요일로 이동').click()
    assert.equal(await date.inputValue(),'2026-12-18')
    assert.equal(await button('12/18 금요일로 이동').getAttribute('aria-pressed'),'true')
    await button('넓게 보기 닫기').click()
    assert.equal(await date.inputValue(),'2026-12-18')
    // 모바일 하단 메뉴가 있는 실제 셸에서 편집기 복귀와 같은 방식으로 선택 칸에 맞춘다.
    const cell=school.locator('[data-cell="30-7"]')
    await cell.click()
    await button('상세 닫기').click()
    await page.getByRole('dialog',{name:'선택 교시 상세'}).waitFor({state:'hidden'})
    assert.equal(await cell.getAttribute('aria-current'),'true')
    const visible=await cell.evaluate(async el=>{
      window.scrollTo(0,0)
      el.scrollIntoView({block:'nearest',inline:'nearest'})
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      const rect=el.getBoundingClientRect()
      const hit=el.getRootNode().elementFromPoint(rect.x+rect.width/2,rect.bottom-2)
      return el.contains(hit)
    })
    assert.ok(visible,'선택 교시가 하단 고정 메뉴 위에 온전히 보여야 한다')
    await cell.click()
    await button('이 교시 편집').click()
    const editor=page.getByRole('table',{name:'3-2반 편집 시간표'})
    const subject=page.getByLabel('새 과목',{exact:true})
    const inView=el=>{
      const box=el.getBoundingClientRect()
      return [box.y+2,box.bottom-2].every(y=>el.contains(el.getRootNode().elementFromPoint(box.x+box.width/2,y)))
    }
    await subject.waitFor()
    assert.ok(await subject.evaluate(inView),'전교표에서 편집을 시작하면 선택 과목 설정이 보인다')
    if(output)await page.screenshot({path:join(output,'manager-detail-'+size.width+'.png')})
    await button('선택한 칸으로').click()
    const selected=editor.locator('[data-x="4"][data-y="5"]')
    const focused=el=>el===el.getRootNode().activeElement
    assert.ok(await selected.evaluate(focused))
    assert.ok(await selected.evaluate(inView))
    const otherCell=editor.locator('[data-x="3"][data-y="5"]')
    await otherCell.click()
    assert.ok(await otherCell.evaluate(focused),'교환 대상을 고르는 동안 표에서 벗어나지 않는다')
    await button('두 칸 비교').click()
    assert.ok(await button('다른 교시 선택').evaluate(inView))
    await button('다른 교시 선택').click()
    await button('과목 변경').click()
    assert.ok(await subject.evaluate(inView))
    assert.equal(await button('↶ 되돌리기').isDisabled(),true)
    await button('전교 주간표로 돌아가기').click()
    await cell.waitFor()
    assert.ok(await cell.evaluate(focused))
    assert.ok(await cell.evaluate(inView))
  }
  console.log('  ✓ 전교표 9학급·288칸, 요일 이동·넓게 보기, 선택 교시 편집·비교와 원래 칸 복귀')
  await button('편성·학기 설정').click()
  await button('시간표 가져오기').waitFor()
  assert.equal(await page.locator('.tt-studio-header').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
  await button('편성·학기 설정').click()
  await page.setViewportSize({width:1280,height:900})
  await openAssignmentTools()
  assert.equal(new URL(page.url()).pathname,routePath)
  assert.equal(await button('AI 비서').count(),0)
  assert.equal(await button('편성·학기 설정').getAttribute('aria-expanded'),'false')
  await button('AI 도움').click()
  await button('시간표 AI 수업 찾기·변경안 준비').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await button('AI 도움').getAttribute('aria-expanded'),'false')
  await button('AI 도움').click()
  await button('시수 AI 과목별 과부족·보강 상담').click()
  await page.getByText(/2026-12 · 사용/).waitFor()
  await button('교사 배정').click()
  await page.getByRole('button',{name:'새 편성'}).waitFor()
  assert.equal(await page.getByText('가입 후 담당 연결').count(),0)
  assert.equal(await page.getByRole('button',{name:'담당 연결 미리보기'}).count(),0)
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  console.log('  ✓ 홈에서 관리실·시수 AI 예산·교사 배정 진입, 학교 관리와 계정 연결 및 일반 AI 미노출')
  await page.evaluate(()=>{window.allowed=false;window.dispatchEvent(new Event('focus'))})
  await page.waitForURL(base+'/')
  assert.equal(await heading.count(),0)
  await boot('ready',routePath+'?view=schoolAdmin')
  await openAssignmentTools()
  assert.equal(new URL(page.url()).search,'')
  await button('편성·학기 설정').click()
  await button('시간표 가져오기').click()
  await page.getByRole('heading',{name:'실제 시간표 가져오기'}).waitFor()
  assert.equal(await button('교사·학급 관리').count(),0)
  assert.equal(await button('수업·학생 정정').count(),0)
  assert.equal(await page.getByText('학교 자료 정정',{exact:true}).count(),0)
  await button('교사 명부').click()
  await button('새 편성').waitFor()
  await page.setViewportSize({width:390,height:844})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  assert.deepEqual(paid,[])
  assert.deepEqual(other,[])
  assert.deepEqual(errors,[])
  console.log('  ✓ 위임 회수 후 화면 종료, 다른 메뉴 주소 무시, 외부·유료·쓰기 요청 없음')
}catch(error){
  console.error(await page.evaluate(()=>({calls:window.calls,unexpected:window.unexpected,
    text:Array.from(document.querySelectorAll('*'),n=>n.shadowRoot?.textContent?.slice(-500)).filter(Boolean)})),errors,other)
  throw error
}finally{await browser.close()}
