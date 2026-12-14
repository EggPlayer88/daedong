import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { searchAssistantWorkspace, searchCommand, parseWorkspaceCommand } = await loadBrowserModule(`
  export { searchAssistantWorkspace, searchCommand } from '../apps/workhub/src/assistant/workspace-search.ts'
  export { parseWorkspaceCommand } from '../apps/workhub/src/assistant/workspace-commands.ts'
`)
let passed = 0
async function test(name, action) { await action(); passed++; console.log('  ✓ ' + name) }
const item = (overrides = {}) => ({ id: 'source-one', kind: 'knowledge', title: '출장 규정', description: '학교 출장 절차', meta: '2판', version: 2, locator: '3쪽', ...overrides })
const source = (load, kind = 'knowledge') => ({kind, label: kind === 'knowledge' ? '학교 자료' : '문서함', load})
const search = (sources, query = '출장', kinds = ['knowledge'], controller = new AbortController()) => searchAssistantWorkspace(sources,query,kinds,controller.signal)
const tick = () => new Promise(resolve => setTimeout(resolve,0))
const parse = text => parseWorkspaceCommand(text,'2026-12-14')
await test('학교 자료는 문장의 원문을 먼저 검색하고 없을 때만 같은 범위에서 조사를 뺀다',async()=>{
  const command=parse('학교 자료에서 출장 규정을 찾아줘')
  for(const [title,expected] of [['출장 규정을 찾는 법',['출장 규정을']],['출장 규정',['출장 규정을','출장 규정']]]) {
    const calls=[], controller=new AbortController()
    const actions={search(query,kinds,signal){
      assert.deepEqual(kinds,['knowledge']);assert.equal(signal,controller.signal)
      return searchAssistantWorkspace([source(async options=>{calls.push(options.query);return [item({title})]})],query,kinds,signal)
    }}
    const {result,query}=await searchCommand(actions,command,controller.signal)
    assert.deepEqual(calls,expected);assert.equal(query,expected.at(-1))
    assert.equal(result.items.length,1);assert.equal(result.items[0].version,2);assert.equal(result.items[0].locator,'3쪽')
  }
})
await test('인용 검색어·명시 검색어·다른 종류·명사의 끝글자는 그대로 둔다',async()=>{
  assert.equal(parse('학교 자료에서 출장 절차를 검색해줘').fallbackQuery,'출장 절차')
  for(const text of ['학교 자료에서 “출장 규정을” 찾아줘','학교 자료 검색: 출장 규정을','학교 자료에서 마을 찾아줘','문서함에서 출장 규정을 찾아줘'])
    assert.equal(parse(text)?.fallbackQuery,undefined,text)
  assert.equal(parse('학교 자료에서 “출장 규정”을 찾아줘').query,'출장 규정')
})
await test('조회 실패·취소·추가 페이지는 조사를 뺀 재시도를 하지 않는다',async()=>{
  const command=parse('학교 자료에서 출장 규정을 찾아줘')
  for(const state of ['failed','aborted','partial']) {
    const controller=new AbortController();let calls=0
    const running=searchCommand({async search(){
      calls++
      if(state==='failed') throw Error('조회 실패')
      if(state==='aborted') controller.abort()
      return {items:[],hasMore:state==='partial',coverage:[]}
    }},command,controller.signal)
    if(state==='failed') await assert.rejects(running,/조회 실패/)
    else await running
    assert.equal(calls,1)
  }
})
await test('명시한 자료원만 기존 검색으로 조회하고 원본 ID·판·위치를 보존한다', async () => {
  const calls=[]
  const result=await search([source(async options=>{calls.push(options);return [item({unexpected:'SECRET'})]}),source(async()=>{throw Error('조회하면 안 됨')},'document')])
  assert.equal(calls.length,1); assert.equal(calls[0].query,'출장'); assert.equal(calls[0].cursor,null)
  assert.equal(result.items[0].id,'source-one'); assert.equal(result.items[0].version,2); assert.equal(result.items[0].locator,'3쪽'); assert(!('unexpected' in result.items[0])); assert.equal(result.hasMore,false)
})
await test('첫 쪽과 일부 표시를 전체 결과로 과장하지 않고 다음 쪽을 자동 수집하지 않는다', async () => {
  let calls=0
  const result=await search([source(async()=>{calls++;return {items:Array.from({length:25},(_,i)=>item({id:'s'+i})),nextCursor:'more',coverage:'게시 자료',scanned:25}})])
  assert.equal(calls,1); assert.equal(result.items.length,20); assert.equal(result.hasMore,true)
  assert.match(result.coverage.join(' '),/첫 쪽/); assert.match(result.coverage.join(' '),/25건 중 앞의 20건/)
})
await test('성공한 빈 결과와 전부 조회 실패를 구분한다', async () => {
  assert.deepEqual((await search([source(async()=>[])])).items,[])
  await assert.rejects(search([source(async()=>{throw new Error('network')})]),/확인하지 못했습니다/)
})
await test('일부 실패는 성공한 결과 옆에 실패 범위를 남긴다', async () => {
  const result=await search([source(async()=>[item()]),source(async()=>{throw new Error('network')},'document')],'출장',['knowledge','document'])
  assert.equal(result.items.length,1); assert.equal(result.hasMore,true); assert.match(result.coverage.join(' '),/문서함: 조회 실패/)
})
await test('계정 취소 신호는 이미 읽힌 다른 자료까지 노출하지 않는다', async () => {
  let release
  const delayed = new Promise((_,reject)=>{release=reject})
  const promise=search([source(async()=>[item()]),source(()=>delayed,'document')],'출장',['knowledge','document'])
  await tick(); release({code:'CANCELLED'})
  await assert.rejects(promise,/확인하지 못했습니다/)
})
await test('다른 종류를 섞거나 잘못된 판·커서를 반환한 자료원은 거부한다', async () => {
  for (const result of [[item({kind:'document'})],[item({version:0})],{items:[item()],nextCursor:37,coverage:''}]) {
    await assert.rejects(search([source(async()=>result)]),/확인하지 못했습니다/)
  }
})
await test('조회 중 닫기는 즉시 중단하며 뒤늦은 결과를 다시 반환하지 않는다', async () => {
  const controller=new AbortController();let release, observed
  const promise=search([source(options=>{observed=options.signal;return new Promise(resolve=>{release=resolve})})],'출장',['knowledge'],controller)
  await tick();controller.abort();await assert.rejects(promise,/취소/);assert.equal(observed.aborted,true)
  release([item()]);await tick()
})
await test('이미 취소되었거나 잘못된 입력은 자료를 조회하지 않는다', async () => {
  let calls=0;const sources=[source(async()=>{calls++;return []})]
  const controller=new AbortController();controller.abort()
  await assert.rejects(search(sources,'출장',['knowledge'],controller),/취소/)
  for(const query of ['', ' '.repeat(5), '가'.repeat(201)]) await assert.rejects(search(sources,query),/검색어/)
  await assert.rejects(search(sources,'출장',['invented']),/종류/)
  await assert.rejects(search(sources,'출장',['document']),/조회할 수 없는/)
  assert.equal(calls,0)
})
console.log(`대화 자료 조회 ${passed}건 통과`)
