import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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
  window.show=(revision,key='default',initialDate,initialGroup)=>root.render(<TeacherPublication key={key} connection={connection} member={member}
    date="2026-12-17" revision={revision} initialDate={initialDate} initialGroup={initialGroup}
    onSelection={(date,group)=>window.selected=[date,group]}/>)
  window.show(0)
`},bundle:true,jsx:'automatic',format:'iife',loader:{'.css':'text'},write:false,plugins:[
  {name:'합성-세션',setup(b){b.onLoad({filter:/legacy-client\.ts$/},()=>({
    contents:"export const legacyServices={getSession:async()=>({user:{id:'u'},access_token:'synthetic'})}",
  }))}},
]})
const font=readFileSync(new URL('../../apps/workhub/src/assets/fonts/PretendardVariable.woff2',import.meta.url)).toString('base64')
const browser=await launchBrowser()
const page=await browser.newPage({viewport:{width:1080,height:800}})
page.setDefaultTimeout(6500)
const calls=[], unexpected=[],faults=[]
page.on('pageerror',e=>faults.push(e.message))
let denied=false,hold=false,release,finish,school=false
const waiting=new Promise(resolve=>{release=resolve})
const held=new Promise(resolve=>{finish=resolve})
await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="ko"><meta charset="utf-8"><style>
    @font-face{font-family:Pretendard;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:45 920}
    body{margin:12px}body[data-theme=dark]{background:#101622}</style><body class="ws-shell"><div id="root"></div></body></html>`})
  if(url.pathname!=='/api/neis/data'){unexpected.push(url.pathname);return route.abort()}
  const body=request.postDataJSON()
  calls.push(body)
  if(body.kind!=='teacher_publication'||request.method()!=='POST'||request.headers().authorization!=='Bearer synthetic'){
    unexpected.push(body.kind);return route.abort()
  }
  if(denied)return route.fulfill({status:403,json:{error:{code:'FORBIDDEN'}}})
  const {from,to,year}=body
  const base={contract:'teacher-publication.v1',schoolId:'s',memberId:'m',from,to,year}
  if(school&&from==='2026-12-14'){
    const published=[14,15,16,17,18].map(day=>'2026-12-'+day), rows=[]
    const lessons=['국어','수학','영어','역사','과학','음악','기술·가정','체육','도덕','사회','미술','영어(원어민)']
    for(let c=0;c<9;c++)for(const [day,d] of published.entries()){
      for(let p=1;p<=(day%2?7:6);p++){
        const label=day===3&&p===7?'창체':lessons[(p+c+3*day)%lessons.length]
        rows.push([d,(Math.floor(c/3)+1)+'-'+(1+c%3),p,label,'수업·활동'])
      }
    }
    assert.equal(rows.length,288)
    return route.fulfill({json:{data:{...base,published,rows,publishedAt:'2026-12-13T17:30:00+09:00'}}})
  }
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
async function capture(name){
  if(!process.env.WORKHUB_QA_OUTPUT)return
  mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
  await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'teacher-week-'+name+'.png'),fullPage:true})
}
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
  console.log('  ✓ 이전 응답과 권한이 취소된 표는 남기지 않고 공개 자료 조회만 요청한다')

  school=true
  const before=calls.length
  await page.evaluate(()=>window.show(2,'week','2026-12-19','2-2'))
  await page.getByRole('table',{name:'2학년 2반 주간 시간표'}).waitFor()
  await page.evaluate(()=>document.fonts.ready)
  const shortcuts=page.getByRole('group',{name:'학급 바로 선택'}).getByRole('button')
  assert.equal(await shortcuts.count(),9)
  assert.equal(await page.getByRole('columnheader').count(),6)
  assert.equal(await page.locator('tbody td .tp-subject').count(),32)
  assert.equal(await by('2학년 2반').getAttribute('aria-pressed'),'true')
  const gridFits=()=>page.getByRole('region',{name:'교시별 시간표'}).evaluate(el=>el.scrollWidth<=el.clientWidth)
  assert.ok(await fits()&&await gridFits())
  await by('3학년 3반').click()
  await page.getByRole('table',{name:'3학년 3반 주간 시간표'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.selected),['2026-12-19','3-3'])
  assert.equal(calls.length,before+1)
  await capture('320')
  console.log('  ✓ 9학급 288교시 자료를 320px에서 주간으로 열고 한 번 눌러 반 전환, 빈 주말 제외와 추가 요청 없음')

  await page.evaluate(()=>{document.body.dataset.theme='dark';document.body.dataset.textSize='large'})
  await by('1학년 2반').focus()
  await page.keyboard.press('Enter')
  await page.getByRole('table',{name:'1학년 2반 주간 시간표'}).waitFor()
  assert.ok(await fits()&&await gridFits())
  assert.equal(await shortcuts.evaluateAll(buttons=>buttons.every(b=>b.offsetWidth>=44&&b.offsetHeight>=44)),true)
  assert.equal(await page.locator('thead th').first().evaluate(th=>getComputedStyle(th).position),'sticky')
  await capture('dark')
  await by('12/18 금요일 일간 보기').click()
  assert.deepEqual(await page.evaluate(()=>window.selected),['2026-12-18','1-2'])
  await page.setViewportSize({width:1280,height:800})
  await page.evaluate(()=>{delete document.body.dataset.theme;delete document.body.dataset.textSize;window.show(3,'restore',...window.selected)})
  await page.getByRole('table',{name:'1학년 2반 주간 시간표'}).waitFor()
  assert.equal(await page.getByLabel('시간표 날짜').inputValue(),'2026-12-18')
  assert.ok(await fits()&&await gridFits())
  await capture('1280')
  console.log('  ✓ 큰 글씨·어두운 화면의 키보드 선택, 교시 고정과 선택 날짜·학급 복귀')

  assert.ok(calls.every(c=>Object.keys(c).sort().join(',')==='from,kind,memberId,to,year'))
  assert.deepEqual(unexpected,[])
  assert.deepEqual(faults,[])
}finally{release();await browser.close()}
