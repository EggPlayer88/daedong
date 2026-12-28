import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {launchBrowser} from './launch-browser.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url))
const bundle=buildSync({stdin:{resolveDir:root,loader:'tsx',contents:`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {AnnualPlan} from './apps/workhub/src/neis/AnnualPlan'
import {EventFollowups} from './apps/workhub/src/calendar/EventFollowups'
import {createEventLinks} from './apps/workhub/src/calendar/event-links'
import {incoming,NeisError} from './apps/workhub/src/neis/contracts'
import {readTimetableXlsx,writeTimetableXlsx} from './apps/workhub/src/timetable/xlsx'
const member={id:'me',name:'교사',role:'calendar_manager',userId:'user',schoolId:'school',active:true,validFrom:'2026-01-01',validThrough:'2027-02-28',departmentIds:[]}
const data={title:'운동회',date:'2026-05-20',grades:[1,2],dayKind:'행사',content:'공식 일정'}
const event={...incoming(data),title:'교내 운동회',id:'event',schoolId:'school',version:3}
const row={id:'source',eventId:'event',present:true,version:2,current:event,data,baseline:incoming(data),dismissed:true}
window.requests=[]
const server={
 read:async()=>({rows:[row],fetchedAt:'2026-03-03T00:00:00Z',canManage:true,memberId:'me',schoolId:'school'}),
 annual:async()=>({year:2026,schoolId:'school',memberId:'me',bindings:[],tasks:[],people:[member],departments:[]}),
 events:async()=>[event],
 saveAnnual:async(m,year,plan,key)=>{
  window.requests.push({year,plan,key})
  if(window.requests.length===1)throw new NeisError('RESULT_UNKNOWN')
  return {events:plan.events.length,tasks:plan.tasks.length}
 }
}
window.modify=bytes=>{
 const sheets=readTimetableXlsx(Uint8Array.from(bytes),true)
 const row=sheets[0].rows[1]
 row[2]=row[3]='2026-05-22'
 sheets[1].rows.push(['기안',row[0],'','교사','운동회 안내문','','7','확인'])
 return Array.from(writeTimetableXlsx(sheets))
}
const root=createRoot(document.querySelector('#root'))
window.show=mode=>root.render(<AnnualPlan mode={mode} member={member} server={server} date="2026-04-01" onLock={()=>{}}/>)
window.show('excel')
let links=[]
const task={id:'task',schoolId:'school',ownerMemberId:'me',title:'개인 확인',notes:'메모',status:'todo',dueDate:'2026-05-13'}
const sources={
 tasks:{list:async()=>[task],get:async()=>task},collections:{},
 store:createEventLinks({
   info:()=>({memberships:[member],basisDate:'2026-04-01'}),
   rpcVerified:async(name,{p_event_id,p_version,p_change})=>{
     if(name!=='workhub_event_links'||p_event_id!=='event')throw Error()
     if(p_change)links=p_change.remove?[]:[{eventId:event.id,id:p_change.id,kind:'task',start:event.startDate,end:event.endDate,cancelled:false}]
     return {schoolId:'school',memberId:'me',eventId:p_event_id,version:p_version,links}
   }
 })
}
window.links=version=>root.render(<EventFollowups key={version} event={{...event,version,startDate:version===3?event.startDate:'2026-05-22'}} member={member} sources={sources} date="2026-04-01" remember={()=>{}} onRefresh={()=>{}}/>)

`},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},logLevel:'silent'})
const browser=await launchBrowser()
try {
 const page=await browser.newPage({viewport:{width:390,height:850}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(30000)
 await page.route('**/*',r=>r.request().url()==='http://127.0.0.1:5168/'?r.fulfill({contentType:'text/html',body:'<main></main>'}):r.abort())
 await page.goto('http://127.0.0.1:5168/')
 await page.setContent('<style>body{font:16px system-ui}*{box-sizing:border-box}'+['neis','annual-plan'].map(name=>readFileSync(root+'apps/workhub/src/neis/'+name+'.css','utf8')).join('')+'</style><main id="root"></main>')
 await page.addScriptTag({content:bundle.outputFiles[0].text})
 const button=name=>page.getByRole('button',{name,exact:true})
 const [file]=await Promise.all([page.waitForEvent('download'),button('학사일정 엑셀 다운로드').click()])
 const bytes=await page.evaluate(bytes=>window.modify(bytes),Array.from(readFileSync(await file.path())))
 await page.locator('input[type=file]').setInputFiles({name:'계획.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(bytes)})
 await page.getByText('운동회 안내문').waitFor().catch(async error=>{console.log((await page.locator('body').innerText()).slice(-1200),errors);throw error})
 assert.match(await page.locator('tbody').innerText(),/2026-05-15/)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 const apply=button('확인한 일정과 업무 반영')
 assert.equal(await apply.isDisabled(),true)
 await page.locator('input[type=checkbox]').check()
 await apply.click()
 await button('같은 요청의 결과 확인').click()
 await page.getByText(/배정 1건 완료/).waitFor()
 const requests=await page.evaluate(()=>window.requests)
 assert.equal(requests.length,2)
 assert.deepEqual(requests[0],requests[1])
 await page.evaluate(()=>window.show('differences'))
 await button('사이트 일정 유지').click()
 await page.getByText('사이트 유지 · N:source').waitFor()
 await button('검토 닫기').click()
 await button('나이스 값으로 변경').click()
 await page.getByText('나이스 선택 · N:source').waitFor()
 await page.evaluate(()=>window.links(3))
 await button('내 할 일 고르기').click()
 await button('이 행사에 연결').click()
 await button('연결 해제').waitFor()
 await page.evaluate(()=>window.links(4))
 await page.getByText(/2일 연기/).waitFor()
 assert.match(await page.locator('body').innerText(),/2026-05-13/)
 await button('연결 해제').click()
 await page.getByText('직접 연결한 항목이 없습니다.').waitFor()
 await page.evaluate(()=>window.links(5))
 await page.getByText('내 소속에 연결을 저장합니다.',{exact:false}).waitFor()
 assert.equal(await button('연결 해제').count(),0)
 assert.deepEqual(errors,[])
 console.log('  ✓ 모바일 XLSX 왕복, 연기된 행사 기한, 관리자 선택과 동일 요청 복구')
}finally{await browser.close()}
