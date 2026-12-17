import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'

// 로그인, 두 학교 파일과 저장 응답을 합성한다. 비교와 확정은 실제 관리실에서 수행한다.
const root=fileURLToPath(new URL('../../',import.meta.url))
const bundle=await build({stdin:{loader:'tsx',resolveDir:root,contents:`
  import {createRoot} from 'react-dom/client'
  import {HoursWorkspace} from './apps/workhub/src/timetable/studio/HoursWorkspace'
  const member={id:'m',schoolId:'s',userId:'u',name:'관리자',role:'school_admin',active:true,
    validFrom:'2026-03-01',validThrough:'2027-02-28'}
  const connection={
    info:()=>({basisDate:'2026-12-17',memberships:[member],schools:[{id:member.schoolId,name:'시험중학교'}]}),
    getIdentity:async()=>({userId:'u',approved:true,profile:{role:'superadmin',is_active:true,id:'u'}}),
    rpcVerified:async(name,params)=>{
      if(name!=='workhub_timetable_course_hours')throw Error(name)
      return {contract:'timetable-interventions.v1',schoolId:'s',memberId:'m',
        data:{year:params.p_year,conflicts:0,rows:[]}}
    }
  }
  const root=createRoot(document.getElementById('root'))
  window.render=revision=>root.render(<HoursWorkspace connection={connection} member={member} date="2026-12-17"
    revision={revision} onNavigationLockChange={locked=>window.locked=locked} onOpenExchange={()=>{}}/>)
  window.render(0)
`},bundle:true,jsx:'automatic',format:'iife',loader:{'.css':'text'},write:false,plugins:[
  {name:'합성-세션',setup(b){b.onLoad({filter:/legacy-client\.ts$/},()=>({
    contents:"export const legacyServices={getSession:async()=>({user:{id:'u'},access_token:'synthetic'})}",
  }))}},
]})
const browser=await launchBrowser()
const page=await browser.newPage({viewport:{width:1180,height:930}})
page.setDefaultTimeout(8000)
const urls=[],faults=[],bodies=[]
page.on('pageerror',e=>faults.push(e.message))
const ranges=[{semester:1,from:'2026-03-09',to:'2026-03-13',count:287},{semester:2,from:'2026-11-23',to:'2026-11-27',count:288}]
const changes=[['2026-03-10','3-1',1,'수학','도덕','수학'],['2026-03-10','2-3',7,'영어','','영어'],
  ['2026-11-26','1-3',1,'국어','국어','미술']]
const base={memberId:'m',schoolId:'s',year:2026}
let version=1,canConfirm=true,scenario='normal',saved=false
const state=()=>({version,confirmedAt:'2026-12-17T05:17:00+00:00',ranges})
await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:14px;background:#f6f8fb;font-family:Pretendard,Malgun Gothic,sans-serif;color:#142235}#root{max-width:1160px;margin:auto}</style><div id="root"></div></html>'})
  if(url.pathname!=='/api/neis/data'){urls.push(url.pathname);return route.abort()}
  const body=request.postDataJSON()
  bodies.push(body)
  const ok=data=>route.fulfill({json:{data}})
  if(body.kind==='class_hours'){
    const title=saved?'도덕':'수학'
    return ok({...base,contract:'class-hours.v1',cutoff:'2026-12-10',coverageEnd:'2026-12-17',
      rows:[['2026-03-10',1,'3-1',1,title,title,'수업·활동'],['2026-12-17',2,'1-3',1,'영어','영어','수업·활동']],
      internal:{...state(),canConfirm}})
  }
  const common={...base,contract:'internal.v1',token:'a'.repeat(64),changes,changed:2,difference:3}
  if(body.kind==='internal_preview')return ok({...common,...state(),locked:saved,...(saved&&{
    changes:changes.map(([d,c,p,,to,api])=>[d,c,p,to,to,api]),changed:0})})
  if(body.kind==='internal_confirm'){
    if(scenario==='conflict')return route.fulfill({status:409,json:{error:{code:'CONFLICT'}}})
    if(scenario==='forbidden')return route.fulfill({status:403,json:{error:{code:'FORBIDDEN'}}})
    version++
    saved=true
    if(scenario==='lost')return route.abort()
    return ok({...common,...state(),locked:true})
  }
  urls.push(body.kind);return route.abort()
})
const by=name=>page.getByRole('button',{name,exact:true})
const start=async()=>{
  await page.goto('http://127.0.0.1:5188/')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.getByText(/내부 시간표 보호 중/).waitFor()
}
const file=n=>({name:'시험용_비공개'+n+'.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('합성'+n)})
const input=page.locator('input[type=file]')
const confirm=by('내부 시간표 확정')
const choose=async()=>{
  await input.setInputFiles([file(1),file(2)])
  await by('차이 비교').click()
  await page.locator('table:visible').waitFor()
}
const send=async()=>{
  await page.getByRole('checkbox').check()
  await confirm.click()
}
const writes=()=>bodies.filter(b=>b.kind==='internal_confirm')
const screenshot=async name=>{
  if(process.env.WORKHUB_QA_OUTPUT){
    mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
    await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,name+'.png'),fullPage:true})
  }
}
try{
  await start()
  await by('내부 시간표').click()
  await page.waitForFunction(()=>window.locked)
  await input.setInputFiles([{...file(1),name:'비공개.xls'}])
  await page.getByRole('alert').waitFor()
  assert.equal(await by('차이 비교').isDisabled(),true)
  assert.deepEqual(bodies.map(b=>b.kind),['class_hours'])
  await choose()
  assert.equal(await confirm.isDisabled(),true)
  assert.equal(writes().length,0)
  assert.equal(await page.locator('.hr-internal tbody tr').count(),2)
  await page.getByLabel('비교 종류').selectOption('api')
  assert.equal(await page.locator('.hr-internal tbody tr').count(),3)
  assert.equal((await page.locator('body').innerText()).includes('비공개'),false)
  await screenshot('neis-internal-review')
  await page.getByLabel('비교 종류').selectOption('removed')
  assert.equal(await page.locator('.hr-internal tbody tr').count(),1)
  await page.setViewportSize({width:350,height:800})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await screenshot('neis-internal-mobile')
  await page.setViewportSize({width:1180,height:930})
  await page.getByRole('checkbox').check()
  await input.setInputFiles([file(1),file(2)])
  assert.equal(await confirm.count(),0)
  await by('차이 비교').click()
  await confirm.waitFor()
  assert.equal(await confirm.isDisabled(),true)
  await send()
  await page.getByText(/시수를 다시 계산했습니다/).waitFor()
  await page.waitForFunction(()=>!window.locked)
  assert.equal(writes().length,1)
  assert.deepEqual(writes()[0],{memberId:'m',year:2026,kind:'internal_confirm',files:[1,2].map(i=>file(i).buffer.toString('base64')),token:'a'.repeat(64)})
  assert.equal(bodies.at(-1).kind,'class_hours')
  console.log('  ✓ 파일 사양, 두 학기 미리보기, 빈칸·공개 대조, 모바일, 비교 후 파일 교체, 명시적 확정과 재조회')
  await by('내부 시간표').click()
  await choose()
  await page.getByText('이미 확정한 시간표입니다').waitFor()
  assert.equal(await confirm.count(),0)
  saved=false;scenario='lost'
  await choose()
  await send()
  await by('확정 여부 확인').click()
  await page.getByText(/시수를 다시 계산했습니다/).waitFor()
  assert.equal(writes().length,2)
  assert.deepEqual(bodies.slice(-3).map(b=>b.kind),['internal_confirm','internal_preview','class_hours'])
  console.log('  ✓ 확정 자료를 다시 올려도 중복 저장하지 않고 통신이 끊기면 미리보기로만 상태를 확인한다')
  saved=false;scenario='conflict'
  await by('내부 시간표').click()
  await choose()
  await send()
  await page.getByText(/비교한 뒤 시간표가 바뀌었습니다/).waitFor()
  assert.equal(await confirm.count(),0)
  await by('시수표로 돌아가기').click()
  await by('내부 시간표').click()
  await choose()
  scenario='forbidden'
  await send()
  await page.getByText(/조회 권한이나 소속이 바뀌었습니다/).waitFor()
  assert.equal(await page.locator('.hr-internal').count(),0)
  canConfirm=false
  await by('시수 다시 확인').click()
  await page.getByText(/내부 시간표 보호 중/).waitFor()
  assert.equal(await by('내부 시간표').count(),0)
  assert.deepEqual(faults,[])
  assert.deepEqual(urls,[])
  console.log('  ✓ 다른 관리자의 변경·권한 철회에 쓰기를 막고 비관리자는 보호 상태만 본다')
}finally{await browser.close()}
