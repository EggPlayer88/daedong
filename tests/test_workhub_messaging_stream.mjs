import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { parseSnapshot, watchMessageStream } = await loadBrowserModule("export * from '../apps/workhub/src/messaging/message-stream'")
const member = { id:'teacher', schoolId:'school', userId:'user' }
const topic = 'wh-msg:' + 'a'.repeat(32)
const row = { threadId:'thread', sequence:3, count:2 }
const snapshot = items => ({ ok:true, contractVersion:1, userId:'user', memberId:'teacher', schoolId:'school', data:{topic,items} })
let count=0
async function check(label, fn) {
  await fn()
  console.log('  ✓ '+label)
  count++
}
await check('미읽음 요약과 수신 중지 응답을 구분한다', () => {
  assert.deepEqual(parseSnapshot(snapshot([row]), member), {topic,items:[row]})
  assert.equal(parseSnapshot(null, member), null)
})
await check('다른 계정·학교·소속과 예상하지 않은 본문 및 채널을 거절한다', () => {
  for (const change of [{schoolId:'else'},{memberId:'else'},{userId:'else'},{data:{topic:'all',items:[]}},
    {data:{topic,items:[{...row,body:'본문'}]}},{data:{topic,items:[row,row]}},{data:{topic,items:[{...row,count:4}]}}])
    assert.throws(()=>parseSnapshot({...snapshot([]),...change}, member))
})
globalThis.window = new EventTarget()
globalThis.document = new EventTarget()
const wait = ms => new Promise(resolve=>setTimeout(resolve,ms))
const until = async fn => { for (let i=0; i<160; i++) { if(fn())return; await wait(25) } assert.fail('수신 검사 대기 시간 초과') }
const arrivals=[], updates=[]
let invalid, closed=0, reads=0, wake, state, pending
let items=[row]
const connection = {
  subscribeInvalidation(fn){invalid=fn;return ()=>{}},
  async rpcVerified(name,args) {
    assert.equal(name,'workhub_message_stream')
    assert.deepEqual(args,{p_member_id:'teacher'})
    reads++
    if (pending) return await pending
    return snapshot(items)
  },
}
const stream=watchMessageStream(connection,member,{
  status(){},update(rows,newest){updates.push(rows); arrivals.push(...newest.map(item=>item.sequence))},
},(t,onSignal,onState)=>{
  assert.equal(t,topic);wake=onSignal;state=onState;state(true)
  return ()=>closed++
})
await check('첫 접속에 기존 글을 울리지 않고 가입 직전 도착분은 보완한다',async()=>{
  await until(()=>wake)
  assert.equal(arrivals.length,0)
  items=[{...row,sequence:4}]
  await until(()=>arrivals.length===1)
  assert.deepEqual(arrivals,[4])
})
await check('연속 신호 30개는 조회 한 번으로 합치고 같은 순번은 다시 울리지 않는다',async()=>{
  const n=reads
  for(let i=0;i<30;i++)wake()
  await until(()=>reads>n)
  assert.equal(reads,n+1)
  assert.deepEqual(arrivals,[4])
})
await check('연결 복귀 뒤 새 순번만 알리고 읽음 감소는 조용히 반영한다',async()=>{
  state(false);items=[{...row,sequence:8}];state(true)
  await until(()=>arrivals.length===2)
  items=[];wake()
  await until(()=>updates.at(-1).length===0)
  assert.deepEqual(arrivals,[4,8])
})
await check('진행 중인 조회에 새 신호가 오면 조회를 마친 다음 따라잡는다',async()=>{
  let resolve
  pending=new Promise(r=>{resolve=r})
  const n=reads;wake()
  await until(()=>reads>n)
  wake();items=[{...row,sequence:12}];pending=undefined;resolve(snapshot([{...row,sequence:11}]))
  await until(()=>arrivals.at(-1)===12)
  assert.deepEqual(arrivals,[4,8,11,12])
})
await check('동시 수신은 모든 대화를 전달하고 감소와 반복 조회는 다시 알리지 않는다',async()=>{
  items=[{...row,sequence:13},{...row,threadId:'second'},{...row,threadId:'third',sequence:9}]
  wake()
  await until(()=>updates.at(-1).length===3)
  assert.deepEqual(arrivals,[4,8,11,12,13,3,9])
  items=[{...items[0],count:1}]
  stream.refresh()
  await until(()=>updates.at(-1).length===1)
  assert.deepEqual(arrivals,[4,8,11,12,13,3,9])
})
await check('소속 무효화 뒤 지연 응답과 과거 신호를 버리고 채널을 한 번만 닫는다',async()=>{
  let resolve
  pending=new Promise(r=>{resolve=r})
  const n=reads;wake()
  await until(()=>reads>n)
  invalid();wake();stream.stop();resolve(snapshot([{...row,sequence:20}]))
  await wait(510)
  assert.equal(closed,1);assert.equal(reads,n+1);assert.deepEqual(updates.at(-1),[]);assert.equal(arrivals.at(-1),9)
})
await check('수신 중 범위가 바뀐 응답은 이전 알림과 구독까지 지운다',async()=>{
  let response=snapshot([row]),last,signal,off=false,stopped=0
  const client={...connection,rpcVerified:async()=>response}
  const current=watchMessageStream(client,member,{
    status(value){off=value==='off'},update(rows){last=rows},
  },(_,fn,ok)=>{signal=fn;ok(true);return ()=>stopped++})
  await until(()=>signal && last?.length===1)
  response={...response,memberId:'someone-else'}
  signal()
  await until(()=>off)
  assert.deepEqual(last,[])
  assert.equal(stopped,1)
  current.stop()
})
console.log('메신저 실시간 수신 '+count+'건 통과')
