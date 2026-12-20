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
        return ok({schools:[{id:'school',name:'시험 학교'}],basisDate:'2026-12-18',schoolLabels:{school:labels},
          memberships:scenario==='extra'?[member,{...member,id:'other',userId:'other'}]:[scenario==='wrong'?{...member,userId:'other'}:member]})
      case 'workhub_timetable_operations_readiness': return operations({available:true})
      case 'workhub_timetable_operations_get':
        return operations({from:args.p_from,until:args.p_until,timeZone:'Asia/Seoul',asOf:new Date().toISOString(),
          canPublish:false,canRequest:true,drafts:[],lessons:[],requests:[],publications:[]})
      default: window.unexpected.push(name);return missing
    }
  }
  createRoot(document.getElementById('root')).render(<App/>)
`},alias:{'@daedong/shared':fileURLToPath(new URL('../../packages/shared/src/index.js',import.meta.url))},
 bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},
 define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"production"'},logLevel:'silent'})

const browser=await launchBrowser(),page=await browser.newPage(),errors=[],external=[]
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
async function boot(scenario,target=path){
  await page.goto(base+target)
  await page.evaluate(value=>window.scenario=value,scenario)
  await page.addScriptTag({content:bundle.outputFiles[0].text})
}
async function checkHome(){
  await page.waitForURL(base+'/')
  await page.getByRole('heading',{name:'오늘의 업무'}).waitFor()
  assert.equal(await link('시간표 교환').count(),0)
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
  await boot('ready','/')
  await link('시간표 교환').click()
  await heading.waitFor()
  await button('새 요청 작성').waitFor()
  assert.equal(new URL(page.url()).pathname,path)
  assert.equal(await button('새 요청 작성').isEnabled(),true)
  for(const name of ['시간표 확정','대강·휴강·보강','AI 비서','메시지와 알림'])assert.equal(await button(name).count(),0)
  await button('공유 시간표').click()
  assert.deepEqual(await page.evaluate(()=>window.unexpected),[])
  await link('홈').click()
  await link('시간표 교환').waitFor()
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
