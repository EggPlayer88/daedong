// 실제 앱 입구에 합성 세션과 교환 전용 응답만 공급한다. 외부 네트워크는 차단한다.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'

const root = fileURLToPath(new URL('../../',import.meta.url))
const bundle = buildSync({stdin:{resolveDir:root,loader:'jsx',contents:`
  import {createRoot} from 'react-dom/client'
  import App from './apps/main/src/App.jsx'
  import {supabase} from './packages/shared/src/index.js'
  const {scenario}=window
  const labels={departmentIds:[],gradeIds:[],subjectIds:[]}
  const member={id:'member',userId:'teacher',schoolId:'school',name:'교환 교사',role:'teacher',active:true,
    ...labels,validFrom:'2026-03-01',validThrough:scenario==='expired'?'2026-12-17':'2099-12-31'}
  const profile={id:member.userId,name:member.name,email:'teacher@example.invalid',role:'teacher',is_active:true,department_id:null,extra_permissions:[]}
  window.calls=[]
  window.windows=[]
  window.unexpected=[]
  window.allowed=scenario!=='denied'
  const session=()=>({user:{id:profile.id},access_token:'synthetic'})
  supabase.auth.getSession=async()=>({data:{session:session()},error:null})
  supabase.auth.onAuthStateChange=callback=>{
    window.switchAccount=()=>{profile.id='another';callback('SIGNED_IN',session())}
    return {data:{subscription:{unsubscribe(){}}}}
  }
  supabase.from=()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{...profile},error:null})})
  const ok=data=>({data,error:null})
  const missing={data:null,error:{code:'PGRST202'}}
  const scope={schoolId:member.schoolId,memberId:member.id}
  const operations=data=>ok({contract:'timetable-operations.v1',...scope,data})
  function request(id,day,expiresAt,state='awaiting_consent'){
    const teachers=[{id:'peer',name:'신청 교사'},{id:member.id,name:member.name}]
    const times=['00','01'].map(hour=>({startsAt:day+'T'+hour+':00:00.000Z',endsAt:day+'T'+hour+':45:00.000Z'}))
    const changes=teachers.map((teacher,index)=>{
      const before={id:'lesson-'+id+index,version:1,label:'수학',time:times[index],teachers:[teacher],groupNames:['1-1'],
        roomNames:[],state:'scheduled',canRequest:false,allowedTargets:times}
      return {before,after:{...before,version:2,time:times[1-index]}}
    })
    const createdAt='2026-12-16T01:00:00.000Z'
    return {id,version:1,proposalHash:'1'.repeat(64),kind:'swap',state,requester:teachers[0],requesterIsViewer:false,
      createdAt,expiresAt,reason:'사유-'+id,changes,
      participants:[{...teachers[0],response:'accepted',respondedAt:createdAt},{...teachers[1],response:'pending',respondedAt:null}],
      actions:state==='expired'?[]:['accept','reject']}
  }
  supabase.rpc=async(name,args)=>{
    window.calls.push(name)
    switch(name) {
      case 'site_seasonal_status': return ok({contract:'site.seasonal.v1',feature:'assessment-plan',enabled:false,version:1,updatedAt:null,canManage:false})
      case 'workhub_participant_access':
      case 'workhub_messaging_pilot_access': return missing
      case 'workhub_timetable_manager_access':
        return scenario==='manager'?ok({contract:'workhub.timetable-manager.v1',userId:member.userId,allowed:true,revision:1,...scope}):missing
      case 'workhub_timetable_exchange_access': {
        if(scenario==='missing')return missing
        if(scenario==='offline')throw new Error('연결 끊김')
        const grant={contract:'workhub.timetable-exchange.v1',userId:profile.id,allowed:window.allowed&&profile.id===member.userId}
        if(scenario==='delayed'&&grant.allowed)await new Promise(resolve=>window.resumeAccess=resolve)
        return ok(grant.allowed?{...grant,...scope}:grant)
      }
      case 'workhub_timetable_exchange_context':
        return ok({schools:[{id:'school',name:'시험 학교'}],basisDate:window.basisDate??'2026-12-18',schoolLabels:{school:labels},
          memberships:scenario==='extra'?[member,{...member,id:'other',userId:'other'}]:[scenario==='wrong'?{...member,userId:'other'}:member]})
      case 'workhub_timetable_operations_readiness': return operations({available:true})
      case 'workhub_timetable_operations_get': {
        window.windows.push([args.p_member_id,args.p_from,args.p_until])
        if(scenario==='lateNotice')await new Promise(resolve=>window.resumeNotice=resolve)
        const rows=[
          request('expired','2026-12-18','2026-12-17T00:00:00.000Z','expired'),
          scenario.startsWith('distant')?request('later','2026-12-21','2026-12-21T00:00:00.000Z'):request('later','2027-01-11','2027-01-11T00:00:00.000Z'),
          request('earliest','2027-01-07',scenario==='future'?'2027-01-07T00:00:00.000Z':'2026-12-18T02:00:00.000Z'),
        ]
        const requests=(scenario==='ready'?rows.slice(0,1):rows).filter(r=>{
          if(scenario==='distantClosed'&&args.p_from==='2026-12-21'&&r.id==='later')return false
          const day=r.changes[0].before.time.startsAt.slice(0,10)
          return day>=args.p_from&&day<args.p_until
        })
        const result=operations({from:args.p_from,until:args.p_until,timeZone:'Asia/Seoul',asOf:new Date().toISOString(),
          canPublish:false,canRequest:true,drafts:[],lessons:[],requests,publications:[]})
        if(scenario==='wrongScope')result.data.memberId='other'
        return result
      }
      default: window.unexpected.push(name);return missing
    }
  }
  createRoot(document.getElementById('root')).render(<App/>)
`},alias:{'@daedong/shared':fileURLToPath(new URL('../../packages/shared/src/index.js',import.meta.url))},
 bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},
 define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"production"'},logLevel:'silent'})

const browser=await launchBrowser(),page=await browser.newPage(),errors=[],external=[]
await page.clock.setFixedTime(new Date('2026-12-18T00:00:00.000Z'))
const base='http://127.0.0.1:5176',path='/workhub/exchange'
page.setDefaultTimeout(10000)
page.on('pageerror',error=>errors.push(error.message))
await page.route('**/*',route=>{
  if(new URL(route.request().url()).origin===base&&route.request().isNavigationRequest())
    return route.fulfill({contentType:'text/html',body:'<html><meta charset="utf-8"><div id="root"></div></html>'})
  external.push(route.request().url())
  return route.abort()
})
const link=name=>page.getByRole('link',{name,exact:true})
const button=name=>page.getByRole('button',{name,exact:true})
const heading=page.getByRole('heading',{name:'시간표 교환',exact:true})
const exchange=page.getByRole('link',{name:/^시간표 교환/})
async function boot(scenario,target=path){
  await page.goto(base+target)
  await page.evaluate(value=>window.scenario=value,scenario)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
}
async function checkHome(){
  await page.waitForURL(base+'/')
  await page.getByRole('heading',{name:'오늘의 업무'}).waitFor()
  assert.equal(await exchange.count(),0)
  assert.equal(await page.evaluate(()=>window.calls.includes('workhub_timetable_exchange_context')),false)
}
try {
  for(const scenario of ['denied','missing','offline','manager']){
    await boot(scenario)
    await checkHome()
    if(scenario==='manager')await link('시간표 관리실').waitFor()
  }
  await boot('delayed','/')
  await page.waitForFunction(()=>Boolean(window.resumeAccess))
  await checkHome()
  await page.evaluate(()=>{window.switchAccount();window.resumeAccess()})
  await page.waitForFunction(()=>window.calls.filter(name=>name==='workhub_timetable_exchange_access').length>=2)
  await checkHome()
  console.log('  ✓ 미허용·미설치·통신 실패 차단, 기존 관리실·홈 유지, 지연 응답의 계정 변경 차단')
  for(const scenario of ['wrong','expired','extra']){
    await boot(scenario)
    await page.getByText('시간표 교환 권한과 학교 소속을 확인하지 못했습니다.').waitFor()
    assert.equal(await page.evaluate(()=>window.calls.includes('workhub_timetable_operations_readiness')),false)
  }
  console.log('  ✓ 잘못된 계정·재직 만료·제3자 소속 포함 시 시간표 조회 차단')
  await boot('urgent','/')
  await exchange.filter({hasText:'기한 임박'}).waitFor()
  assert.match(await exchange.innerText(),/앞으로 31일 · 내 동의 대기 2건/)
  assert.doesNotMatch(await exchange.innerText(),/사유-|신청 교사/)
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await button('더보기').click()
  const menu=page.getByRole('dialog').getByRole('link',{name:/^시간표 교환/})
  assert.match(await menu.innerText(),/기한 임박/)
  assert.deepEqual(await page.evaluate(()=>window.windows),[['member','2026-12-18','2027-01-18']])
  await menu.click()
  await page.getByText(/알림에서 선택한 요청을 표시/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.windows.at(-1)),['member','2027-01-04','2027-01-18'])
  assert.equal(page.url(),base+path)
  assert.equal(await page.getByText('earliest',{exact:true}).count()>0,true)
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  console.log('  ✓ 홈과 메뉴가 한 번의 조회를 공유, 만료 제외·임박 표시 후 다른 주의 가장 빠른 요청 열기')
  await boot('distant','/')
  await exchange.filter({hasText:'내 동의 대기 2건'}).click()
  await page.getByText(/알림에서 선택한 요청을 표시/).waitFor()
  await page.getByText(/현재 조회 14일 · 2027-01-04 ~ 2027-01-17/).waitFor()
  const other=button('2026-12-21 동의 요청 보기'),back=button('2027-01-07 동의 요청 보기')
  const query=page.getByLabel('변경 요청 검색',{exact:true}),filter=page.getByLabel('요청 상태로 보기',{exact:true})
  await other.waitFor()
  assert.deepEqual(await page.evaluate(()=>window.windows),[['member','2026-12-18','2027-01-18'],['member','2027-01-04','2027-01-18']])
  await button('선택한 요청 표시 닫기').click()
  await query.fill('이미 끝난 요청');await filter.selectOption('finished')
  assert.equal(await page.locator('[data-request-id]').count(),0)
  await button('동의 필요 1건 보기').click()
  assert.equal(await query.inputValue(),'')
  assert.equal(await filter.inputValue(),'consent')
  await page.locator('[data-request-id="earliest"]').waitFor()
  await button('변경안에 동의').click()
  const checked=page.getByLabel('현재 수업과 변경 내용을 확인했습니다',{exact:true})
  await checked.check()
  assert.equal(await other.isDisabled(),true)
  await query.fill('검색 결과 없음');await button('동의 필요 1건 보기').click()
  assert.equal(await checked.isChecked(),true)
  await button('응답 확인 닫기').click()
  await query.fill('남은 검색');await filter.selectOption('finished')
  await page.setViewportSize({width:320,height:740})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  await other.click()
  await page.locator('[data-request-id="later"]:focus').waitFor()
  assert.equal(await query.inputValue(),'')
  assert.equal(await filter.inputValue(),'all')
  assert.equal(await page.locator('[data-request-id]').count(),1)
  assert.deepEqual(await page.evaluate(()=>window.windows.slice(2)),[['member','2026-12-21','2027-01-04']])
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  await back.click()
  await page.locator('[data-request-id="earliest"]:focus').waitFor()
  assert.equal(await page.evaluate(()=>window.windows.length),4)
  await page.setViewportSize({width:1280,height:720})
  console.log('  ✓ 31일 내 2건 중 현재 14일 1건을 표시하고 검색 초기화·확인 보존·선택한 날짜만 왕복 조회')
  await boot('distantClosed','/')
  await exchange.filter({hasText:'내 동의 대기 2건'}).click()
  await other.click()
  await page.getByText(/다른 요청을 대신 열지 않았습니다/).waitFor()
  assert.equal(await page.locator('[data-request-id]').count(),0)
  await back.click()
  await page.locator('[data-request-id="earliest"]:focus').waitFor()
  assert.equal(await other.count(),0)
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  console.log('  ✓ 다른 기간 요청이 사라지면 대체 선택을 막고 이후 안내에서도 제외')
  await boot('future','/')
  await exchange.filter({hasText:'내 동의 대기 2건'}).waitFor()
  assert.doesNotMatch(await exchange.innerText(),/기한 임박/)
  await exchange.click()
  await page.getByText(/알림에서 선택한 요청을 표시/).waitFor()
  assert.equal(await page.getByText('earliest',{exact:true}).count()>0,true)
  await boot('lateNotice','/')
  await page.waitForFunction(()=>Boolean(window.resumeNotice))
  await page.evaluate(()=>{window.switchAccount();window.resumeNotice()})
  await page.waitForFunction(()=>window.calls.filter(name=>name==='workhub_timetable_exchange_access').length>=2)
  await exchange.waitFor({state:'detached'})
  await boot('wrongScope','/')
  await page.waitForFunction(()=>window.windows.length===1)
  await link('시간표 교환').waitFor()
  assert.equal(await page.getByText(/내 동의 대기/).count(),0)
  console.log('  ✓ 홈에서 기한이 먼 요청 직행, 계정 전환·다른 소속 응답은 대기 건수에 미반영')
  await boot('ready','/')
  await exchange.filter({hasText:'내 동의 대기 0건'}).click()
  await heading.waitFor()
  await button('새 요청 작성').waitFor()
  assert.equal(new URL(page.url()).pathname,path)
  assert.equal(await button('새 요청 작성').isEnabled(),true)
  for(const name of ['시간표 확정','대강·휴강·보강','AI 비서','메시지와 알림'])assert.equal(await button(name).count(),0)
  await button('공유 시간표').click()
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  await link('홈').click()
  await exchange.filter({hasText:'내 동의 대기 0건'}).waitFor()
  await page.clock.setFixedTime(new Date('2026-12-19T00:00:00.000Z'))
  await page.evaluate(()=>{window.basisDate='2026-12-19';window.dispatchEvent(new Event('pageshow'))})
  await page.waitForFunction(()=>window.windows.at(-1)?.[1]==='2026-12-19')
  await exchange.filter({hasText:'내 동의 대기 0건'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.windows.at(-1)),['member','2026-12-19','2027-01-19'])
  await page.clock.setFixedTime(new Date('2026-12-18T00:00:00.000Z'))
  console.log('  ✓ 별도 참여가 없는 교사가 홈에서 교환 작성·공유 시간표 진입 후 복귀')
  await page.setViewportSize({width:390,height:844})
  await boot('ready',path+'?view=timetableStudio')
  await button('새 요청 작성').waitFor()
  assert.equal(new URL(page.url()).search,'')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  await page.evaluate(()=>{window.allowed=false;window.dispatchEvent(new Event('focus'))})
  await page.waitForURL(base+'/')
  assert.equal(await heading.count(),0)
  assert.deepEqual(errors,[])
  assert.deepEqual(external,[])
  console.log('  ✓ 모바일 직행·관리실 주소 차단, 재직 권한 해제 시 종료, 외부 요청 없음')
}catch(error){
  console.error(await page.evaluate(()=>({calls:window.calls,unexpected:window.unexpected,text:document.body.innerText.slice(-700)})),errors,external)
  throw error
}finally{await browser.close()}
