import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'

// 계정과 공개 주간 응답만 합성하고 조회 연결·검증·화면은 실제 경로를 사용한다.
const root=fileURLToPath(new URL('../../',import.meta.url))
const bundle=await build({stdin:{loader:'tsx',resolveDir:root,contents:`
  import {createRoot} from 'react-dom/client'
  import {TeacherPublication} from './apps/workhub/src/timetable/studio/TeacherPublication'
  const member={id:'m',schoolId:'s',userId:'u',name:'교사갑',role:'teacher',active:true,
    validFrom:'2026-03-01',validThrough:'2027-02-28'}
  const connection={
    info:()=>({basisDate:'2026-12-17',memberships:[member],schools:[{id:'s',name:'시험학교'}]}),
    getIdentity:async()=>({userId:'u',approved:true,profile:{role:'teacher',is_active:true,id:'u'}}),
  }
  const root=createRoot(document.getElementById('root'))
  window.show=revision=>root.render(<TeacherPublication connection={connection} member={member}
    date="2026-12-17" revision={revision}/>)
  window.show(0)
`},bundle:true,jsx:'automatic',format:'iife',loader:{'.css':'text'},write:false,plugins:[
  {name:'합성-세션',setup(b){b.onLoad({filter:/legacy-client\.ts$/},()=>({
    contents:"export const legacyServices={getSession:async()=>({user:{id:'u'},access_token:'synthetic'})}",
  }))}},
]})
const browser=await launchBrowser()
const page=await browser.newPage({viewport:{width:1080,height:800}})
page.setDefaultTimeout(6500)
const calls=[], unexpected=[],faults=[]
page.on('pageerror',e=>faults.push(e.message))
let denied=false,hold=false,release,finish
const waiting=new Promise(resolve=>{release=resolve})
const held=new Promise(resolve=>{finish=resolve})
await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><style>body{margin:12px}</style><div id="root"></div></html>'})
  if(url.pathname!=='/api/neis/data'){unexpected.push(url.pathname);return route.abort()}
  const body=request.postDataJSON()
  calls.push(body)
  if(body.kind!=='teacher_publication'||request.method()!=='POST'||request.headers().authorization!=='Bearer synthetic'){
    unexpected.push(body.kind);return route.abort()
  }
  if(denied)return route.fulfill({status:403,json:{error:{code:'FORBIDDEN'}}})
  const {from,to,year}=body
  const base={contract:'teacher-publication.v1',schoolId:'s',memberId:'m',from,to,year}
  if(hold&&from==='2026-12-07'){finish();await waiting}
  const week=from==='2026-12-14'
  const rows=week?[
    ['2026-12-14','1-1',2,'국어','수업·활동'],['2026-12-17','1-1',1,'수학','고사'],
    ['2026-12-17','3-1',1,'과학','수업·활동'],['2026-12-17','3-1',2,'디지털 리터러시','수업·활동'],
  ]:[]
  if(from==='2026-12-07')rows.push([from,'3-1',3,'역사','수업·활동'])
  const published=week?[from,'2026-12-16','2026-12-17']:rows.length?[from]:[]
  return route.fulfill({json:{data:{...base,published,rows}}})
})
const by=name=>page.getByRole('button',{name,exact:true})
const text=s=>page.getByText(s,{exact:true})
try{
  await page.goto('http://example.test/')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.getByRole('table',{name:'1학년 1반 주간 시간표'}).waitFor()
  assert.equal(await text('미공개').count(),2)
  await text('고사').waitFor()
  await page.getByLabel('시간표 학급').selectOption('3-1')
  await by('12/17 목요일 일간 보기').click()
  await page.getByRole('table',{name:'3학년 1반 일간 시간표'}).waitFor()
  await text('디지털 리터러시').waitFor()
  await by('이전 날').click()
  await text('공개한 기간에 편성된 수업이 없습니다.').waitFor()
  await by('이전 날').click()
  await text('이 날짜에 공개된 시간표가 없습니다.').waitFor()
  await by('오늘').click()
  await text('과학').waitFor()
  assert.equal(calls.length,1)
  console.log('  ✓ 수업·고사·미공개·공개된 빈날을 구분하고 학급과 요일을 바꿔도 같은 주를 재요청하지 않는다')

  await page.setViewportSize({width:320,height:640})
  const fits=()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)
  assert.ok(await fits())
  await by('주간').click()
  assert.ok(await fits())
  await by('이전 주').click()
  await text('역사').waitFor()
  await by('오늘').click()
  await text('과학').waitFor()
  await by('다음 주').click()
  await text('이 주에 공개된 시간표가 없습니다.').waitFor()
  await Promise.all([page.waitForResponse(r=>r.request().postDataJSON()?.from==='2026-03-01'),
    page.getByLabel('시간표 날짜').fill('2026-03-01')])
  assert.equal(calls.at(-1).to,'2026-03-01')
  assert.ok(await by('이전 주').isDisabled())
  console.log('  ✓ 작은 화면·과거·미래·학년도 시작일에도 요청 범위와 표시가 맞는다')

  await by('오늘').click()
  await text('과학').waitFor()
  hold=true
  await by('이전 주').click()
  await held
  assert.equal(await text('과학').count(),0)
  await by('오늘').click()
  await text('과학').waitFor()
  release()
  denied=true
  await page.evaluate(()=>window.show(1))
  await page.getByRole('alert').waitFor()
  assert.equal(await page.getByRole('table').count(),0)
  denied=false
  await by('다시 확인').click()
  await text('과학').waitFor()
  assert.equal(await text('역사').count(),0)
  assert.ok(calls.every(c=>Object.keys(c).sort().join(',')==='from,kind,memberId,to,year'))
  assert.deepEqual(unexpected,[])
  assert.deepEqual(faults,[])
  console.log('  ✓ 이전 응답과 권한이 취소된 표는 남기지 않고 공개 자료 조회만 요청한다')
}finally{release();await browser.close()}
