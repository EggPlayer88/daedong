// 실제 Supabase 클라이언트 30개에 로컬 Phoenix 응답만 연결한다. 외부 네트워크와 운영 계정은 쓰지 않는다.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'

const require = createRequire(import.meta.url)
const clients = new Map(), errors = [], sockets = new Set()
const topic = i => 'realtime:wh-msg:' + i.toString(16).padStart(32,'0')
let server, http
if (process.env.MR1_LOCAL_WS) {
  const { WebSocketServer } = require(process.env.MR1_LOCAL_WS)
  http=createServer()
  server = new WebSocketServer({server:http})
  http.listen(0,'127.0.0.1')
  await once(http,'listening')
}
const origin = 'http://127.0.0.1:' + (server?.address().port ?? 5187)
const peers = 30
function connect(socket, onMessage, onClose) {
  sockets.add(socket)
  onClose(() => {
    sockets.delete(socket)
    for (const [id,entry] of clients) if (entry.socket === socket) clients.delete(id)
  })
  onMessage(raw => {
    const message = JSON.parse(String(raw))
    const [join,ref,key,event,data] = message
    if (event === 'phx_join') {
      if (!data.config.private || !key.startsWith('realtime:wh-msg:')) errors.push('공개 채널')
      clients.set(key,{socket,join})
    } else if (event === 'phx_leave' && clients.get(key)?.socket === socket) clients.delete(key)
    if (ref) socket.send(JSON.stringify([join,ref,key,'phx_reply',{status:'ok',response:{}}]))
  })
}
if (server) server.on('connection', s => connect(s, f => s.on('message',f), f => s.on('close',f)))
function wake(i) {
  const key=topic(i), client=clients.get(key)
  assert(client, '연결 누락 '+i)
  client.socket.send(JSON.stringify([client.join,null,key,'broadcast',{type:'broadcast',event:'changed',payload:{}}]))
}
const until = async (condition,msg,ms=16000) => {
  const end=Date.now()+ms
  while(Date.now()<end) { if(await condition())return; await new Promise(resolve=>setTimeout(resolve,45)) }
  throw Error(msg+' / 연결 '+clients.size+' / '+errors.join(','))
}
const bundle=buildSync({
  entryPoints:[fileURLToPath(new URL('./workhub-messaging-live-fixture.tsx',import.meta.url))],
  bundle:true,write:false,jsx:'automatic',format:'iife',loader:{'.css':'text'},
  define:{'import.meta.env':JSON.stringify({VITE_SUPABASE_URL:origin,VITE_SUPABASE_ANON_KEY:'local-fixture',VITE_WORKHUB_MESSAGE_REALTIME:'true'}),'process.env.NODE_ENV':'"production"'},
}).outputFiles[0].text
const browser=await launchBrowser()
try {
  const context=await browser.newContext({viewport:{width:1390,height:960}})
  const reads=new Map()
  await context.exposeFunction('readThrough',(scope,value)=>{
    if(value)reads.set(scope,Math.max(reads.get(scope)??1,value))
    return reads.get(scope)??1
  })
  const page=await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror',error=>errors.push(error.message))
  if (!server) await context.routeWebSocket('**/*', s => connect(s,f=>s.onMessage(f),f=>s.onClose(f)))
  function content(path){
    if(path==='/bundle.js') return {contentType:'application/javascript',body:bundle}
    const body=path==='/'?[1,2,0,...Array.from({length:peers-3},(_,i)=>i+3)].map(i=>'<iframe name="peer'+i+'" width="'+(i===1?920:390)+'" height="900" src="/'+i+'"></iframe>').join(''):
      '<div id="root"></div><script src="/bundle.js"></script>'
    return {contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8">'+body}
  }
  if(http) http.on('request',(req,res)=>{
    const {contentType,body}=content(req.url)
    res.writeHead(200,{'Content-Type':contentType})
    res.end(body)
  })
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin){errors.push('외부 요청');return route.abort()}
    return http?route.continue():route.fulfill(content(url.pathname))
  })
  await page.goto(origin)
  const peer=i=>page.frame({name:'peer'+i})
  const frames=()=>page.evaluate(()=>Array.from(document.querySelectorAll('iframe')).sort((a,b)=>Number(a.name.slice(4))-Number(b.name.slice(4))).map(f=>({
    count:f.contentDocument.querySelector('.wh-live-count')?.textContent??'0', arrived:f.contentWindow.received,
    calls:f.contentWindow.calls.length, connected:f.contentDocument.body.innerText.includes('실시간 수신 중')
  })))
  await until(async()=>clients.size===peers && (await frames()).every(v=>v.connected),'동시 수신 대기')
  assert.equal(sockets.size,30)
  assert((await frames()).every(v=>v.count==='0'&&!v.arrived))
  console.log('  ✓ 독립 브라우저 문서 30개 및 비공개 채널 30개 연결 · '+(server?'localhost WebSocket':'Playwright 모의 소켓'))
  const ui=peer(1), edit=peer(2)
  const button=(frame,name)=>frame.getByRole('button',{name,exact:true})
  await button(ui,'알림음 켜기').click()
  await button(ui,'알림음 끄기').waitFor()
  await edit.getByLabel('현재 업무 입력').fill('보존할 업무')
  const start=await page.evaluate(()=>{
    for(let i=1;i<30;i++)frames['peer'+i].update(2)
    return Date.now()
  })
  for(let i=1;i<peers;i++)wake(i)
  await until(async()=>(await frames()).slice(1).every(v=>v.count==='1'&&v.arrived),'전교 공지')
  const first=await frames()
  assert.equal(first[0].arrived,0)
  assert.equal(await ui.evaluate(()=>window.chimes),2)
  assert.equal(await edit.evaluate(()=>window.chimes),0)
  const elapsed=first.slice(1).map(v=>v.arrived-start).sort((a,b)=>a-b)
  console.log('  ✓ 발신자 제외 29명 알림 · 중앙값 '+elapsed[14]+'ms · p95 '+elapsed[27]+'ms · 최대 '+elapsed[28]+'ms')
  if(server) assert(elapsed[27]<2000,'로컬 알림 지연 목표 초과')
  assert(await button(edit,'대화 열기').isDisabled())
  assert.equal(await edit.getByLabel('현재 업무 입력').inputValue(),'보존할 업무')
  await edit.evaluate(()=>{window.unavailable=true})
  wake(2)
  await edit.getByText('수신 재연결 중',{exact:true}).waitFor()
  assert.equal(await edit.getByLabel('현재 업무 입력').inputValue(),'보존할 업무')
  await edit.evaluate(()=>{window.unavailable=false;window.dispatchEvent(new Event('online'))})
  await edit.getByText('실시간 수신 중',{exact:true}).waitFor()
  console.log('  ✓ 알림음 선택 적용 · 수신 확인 일시 실패와 복구 중에도 업무 입력 유지')
  await edit.evaluate(()=>window.lock(false))
  await button(edit,'알림 닫기').click()
  assert.equal(await edit.locator('.wh-live-count').innerText(),'1')
  console.log('  ✓ 다른 업무 입력과 이동 잠금 유지 · 토스트를 닫아도 미읽음 유지')
  await button(ui,'대화 열기').click()
  await ui.getByText('전달 자료 2',{exact:true}).waitFor()
  await button(ui,'답장').click()
  const input=ui.getByLabel('메시지',{exact:true})
  await input.fill('계속 작성 중')
  await input.evaluate(el=>el.scrollIntoView({block:'center'}))
  // 탭 전환 직후 예약된 복구 조회가 연속 신호의 조회 횟수에 섞이지 않게 한다.
  const prior=await ui.evaluate(()=>{
    const n=window.calls.filter(name=>name==='workhub_message_stream').length
    window.dispatchEvent(new Event('focus'))
    return n
  })
  await ui.waitForFunction(n=>window.calls.filter(name=>name==='workhub_message_stream').length>n,prior)
  const before=await input.evaluate(el=>el.getBoundingClientRect().top)
  const old=await ui.evaluate(()=>{
    const n=window.calls.filter(name=>name==='workhub_message_stream').length
    window.update(20)
    return n
  })
  assert.equal(old,prior+1,'초점 복귀 확인은 신호 발송 전에 한 번 완료')
  for(let i=0;i<30;i++)wake(1)
  await ui.getByText('전달 자료 20',{exact:true}).waitFor()
  const after=await input.evaluate(el=>el.getBoundingClientRect().top)
  assert(Math.abs(before-after)<3,'작성 위치 보존 '+before+' → '+after)
  assert.equal(await input.inputValue(),'계속 작성 중')
  assert(await input.evaluate(el=>el===el.ownerDocument.activeElement))
  assert.equal(await ui.evaluate(()=>window.calls.filter(n=>n==='workhub_message_stream').length),old+1)
  assert.equal(await ui.evaluate(()=>window.calls.includes('workhub_message_mutate')),false)
  assert((await frames()).slice(2).every(v=>v.count==='1'))
  console.log('  ✓ 알림에서 원 대화 열기 · 연속 신호 30회 병합 · 답장·초점 보존 및 자동 읽음 0건')
  await button(ui,'입력 접고 목록 보기').click()
  await button(ui,'화면에 연 메시지까지 읽음 표시').click()
  await ui.locator('.wh-live-count').waitFor({state:'detached'})
  await button(ui,'작성 계속하기').click()
  assert.equal(await input.inputValue(),'계속 작성 중')
  console.log('  ✓ 명시적 읽음 뒤 미읽음 수 갱신 및 답장 복원')
  const race=peer(6)
  await page.locator('iframe[name="peer6"]').scrollIntoViewIfNeeded()
  await race.evaluate(()=>{window.race=true;window.update(4)})
  wake(6)
  await button(race,'대화 열기').click()
  await race.getByText('전달 자료 4',{exact:true}).waitFor()
  await button(race,'화면에 연 메시지까지 읽음 표시').click()
  await race.getByText('전달 자료 5',{exact:true}).waitFor()
  await until(async()=>await race.locator('.wh-live-count').innerText()==='1','읽음 직후 새 글')
  assert.deepEqual(await race.evaluate(()=>window.read),{kind:'read_thread',threadId:'room',throughSequence:4})
  await race.evaluate(()=>{window.burst();window.update(6)})
  wake(6)
  await race.getByText('3개 대화에 새 메시지',{exact:true}).waitFor()
  // 새 대화는 알림을 열기 전에도 표시된다. 필터 갱신과 실제 목록 응답을 각각 기다린다.
  const seen=race.getByText('이미 읽은 대화',{exact:true})
  await seen.waitFor()
  await button(race,'읽지 않은 대화 보기').click()
  await race.getByRole('checkbox',{name:'읽지 않은 항목만',checked:true}).waitFor()
  await seen.waitFor({state:'detached'})
  await race.getByText('합성 대화 third',{exact:true}).waitFor()
  assert(await race.getByRole('checkbox',{name:'읽지 않은 항목만'}).isChecked())
  assert.equal(await race.locator('.messaging-list li').count(),3)
  assert.equal(await race.evaluate(()=>window.calls.filter(n=>n==='workhub_message_mutate').length),1)
  assert.equal(await race.getByText('전달 자료 5',{exact:true}).count(),0)
  console.log('  ✓ 읽음 직후 도착한 글 보존 · 동시 3개 대화 미읽음 목록 이동')
  const lost=clients.get(topic(3)).socket
  if(server) lost.terminate()
  else await lost.close({code:1011,reason:'합성 단절'})
  await peer(3).evaluate(()=>window.update(4))
  await until(async()=>clients.get(topic(3))?.socket!==lost && (await frames())[3].count==='3','재접속',25000)
  assert.equal(clients.size,30)
  console.log('  ✓ 연결 중단 중 누락된 메시지 2개 복구')
  const duplicate=await context.newPage()
  duplicate.on('pageerror',error=>errors.push(error.message))
  await duplicate.goto(origin+'/5')
  await duplicate.getByText('실시간 수신 중',{exact:true}).waitFor()
  assert.equal(clients.size,30)
  const leader=clients.get(topic(5)).socket
  await page.locator('iframe[name="peer5"]').scrollIntoViewIfNeeded()
  await button(peer(5),'알림음 켜기').click()
  await button(peer(5),'알림음 끄기').waitFor()
  await button(duplicate,'알림음 켜기').click()
  await button(duplicate,'알림음 끄기').waitFor()
  const chimes=async()=>await duplicate.evaluate(()=>window.chimes)+await peer(5).evaluate(()=>window.chimes)
  assert.equal(await chimes(),2)
  await duplicate.evaluate(()=>window.update(3))
  await peer(5).evaluate(()=>window.update(3))
  wake(5)
  await duplicate.getByText('2',{exact:true}).waitFor()
  await peer(5).getByText('2',{exact:true}).waitFor()
  assert.equal(await chimes(),3,'같은 소속의 두 탭에서 한 번만 재생')
  const firstTab=peer(5)
  const markTab=button(firstTab,'화면에 연 메시지까지 읽음 표시')
  const markOther=button(duplicate,'화면에 연 메시지까지 읽음 표시')
  const detailsRead=()=>duplicate.evaluate(()=>window.calls.filter(n=>n==='workhub_message_get').length)
  await button(firstTab,'대화 열기').click()
  await firstTab.getByText('전달 자료 3',{exact:true}).waitFor()
  await duplicate.evaluate(()=>{window.latestOnly=true;window.update(4);window.dispatchEvent(new Event('focus'))})
  await duplicate.locator('.wh-live-count').filter({hasText:'3'}).waitFor()
  await button(duplicate,'대화 열기').click()
  await duplicate.locator('.messaging-read-range').waitFor()
  await button(duplicate,'답장').click()
  const draft=duplicate.getByLabel('메시지',{exact:true})
  await draft.fill('다른 탭에서 읽어도 유지할 답장')
  const beforeRead=await detailsRead()
  await firstTab.evaluate(()=>{window.race=true})
  await markTab.click()
  await duplicate.locator('.wh-live-count').filter({hasText:'1'}).waitFor()
  await until(async()=>await detailsRead()===beforeRead+1,'같은 순번에서 미읽음이 줄면 상세 1회 갱신',4000)
  await duplicate.locator('.messaging-read-range').waitFor({state:'detached'})
  await markOther.and(duplicate.locator(':enabled')).waitFor()
  await firstTab.getByText('전달 자료 4',{exact:true}).waitFor()
  await firstTab.evaluate(()=>{window.race=false})
  await markTab.click()
  await duplicate.locator('.wh-live-count').waitFor({state:'detached'})
  await markOther.and(duplicate.locator(':disabled')).waitFor()
  await duplicate.getByText('전달 자료 4',{exact:true}).waitFor()
  wake(5);wake(5)
  await duplicate.waitForTimeout(700)
  assert.equal(await detailsRead(),beforeRead+2,'미읽음 감소·제거마다 한 번씩만 상세 확인')
  assert.equal(await draft.inputValue(),'다른 탭에서 읽어도 유지할 답장')
  assert.equal(await duplicate.evaluate(()=>window.calls.includes('workhub_message_mutate')),false)
  console.log('  ✓ A 탭 읽음 후 B 탭의 이전 미읽음 수·읽음 버튼 갱신, 새 글과 답장 보존, 상세 중복 조회 없음')
  const beforeDelay=await chimes()
  await duplicate.evaluate(()=>{window.delay=true;window.update(5)})
  await firstTab.evaluate(()=>window.update(5))
  wake(5)
  await duplicate.waitForFunction(()=>Boolean(window.release))
  await until(async()=>await chimes()===beforeDelay+1,'담당 탭 알림음')
  await button(firstTab,'알림음 끄기').click()
  await duplicate.waitForFunction(async()=>!(await navigator.locks.query()).pending.some(row=>row.name.startsWith('workhub:chime:')))
  await duplicate.evaluate(()=>window.release())
  await duplicate.getByText('전달 자료 5',{exact:true}).waitFor()
  const beforeHandover=await chimes()
  assert.equal(beforeHandover,beforeDelay+1,'인계 전에 요청한 응답은 새 담당자가 다시 울리지 않는다')
  console.log('  ✓ 먼저 울린 탭이 소리를 끄고 다른 탭의 지연 응답이 도착해도 중복음 없음')
  await peer(5).evaluate(()=>window.closeLive())
  await until(()=>clients.has(topic(5)) && clients.get(topic(5)).socket!==leader,'같은 소속의 다른 탭으로 연결 인계')
  assert.equal(clients.size,30)
  await duplicate.evaluate(()=>window.update(6))
  wake(5)
  await duplicate.locator('.wh-live-count').filter({hasText:'2'}).waitFor()
  assert.equal(await chimes(),beforeHandover+1)
  await duplicate.evaluate(()=>window.closeLive())
  await duplicate.close()
  console.log('  ✓ 실제 탭 2개가 한 채널과 알림음 한 번을 공유하고 담당 탭 종료 시 다른 탭이 인계')
  await peer(4).evaluate(()=>window.revoke())
  await until(()=>!clients.has(topic(4)),'권한 종료')
  assert.equal((await frames())[4].count,'0')
  await page.evaluate(()=>Array.from(document.querySelectorAll('iframe'),f=>f.contentWindow.closeLive()))
  await until(()=>clients.size===0,'로그아웃 정리')
  assert.deepEqual(errors,[])
  console.log('  ✓ 권한 회수·종료 후 구독 0개 · 외부 요청과 페이지 오류 0건')
} finally {
  await browser.close()
  if(server) {for(const s of server.clients)s.terminate();server.close();http.close()}
}
