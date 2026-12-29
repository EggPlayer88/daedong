import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { searchAssistantWorkspace, searchCommand, parseWorkspaceCommand, continueSearch, renderResults } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { WorkspaceCommandResult } from '../apps/workhub/src/assistant/WorkspaceCommandResult'
  export { continueSearch } from '../apps/workhub/src/assistant/search-continuation'
  export const renderResults = props => renderToStaticMarkup(<WorkspaceCommandResult {...props} />)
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
const result = { items: [item(), item({id:'source-two', version:1, locator:'6쪽'})], hasMore:false, coverage:[] }
const follow = (prompt, prior = result) => continueSearch(prompt, prior, 'knowledge')
await test('검색어를 먼저 말해도 범위를 지키고 한 건으로 좁힌 결과만 다시 연다', () => {
  assert.deepEqual(parse('교사 연수 자료 문서함에서 좀 찾아줄래?'), {kind:'search',query:'교사 연수 자료',kinds:['document']})
  assert.deepEqual(parse('출장 규정을 학교 자료에서 찾아 주세요'), {kind:'search',query:'출장 규정',kinds:['knowledge']})
  assert.equal(parse('출장 규정을 학교 자료에서 말고 문서함에서 찾아줘').kind, 'clarify')
  assert.equal(parse('교사 연수 자료를 공개해 주고 문서함에서 찾아줘').kind, 'clarify')
  assert.equal(parse('비가 오면 연수 계획서 문서함에서 찾아줘').kind, 'clarify')
  const one = { ...result, items: [result.items[0]] }
  for (const prompt of ['아까 그거 다시 열어줘','방금 찾은 결과 중 그거 다시 보여줘']) {
    assert.equal(follow(prompt, one).item, one.items[0], prompt)
    assert.equal(follow(prompt).kind, 'clarify', prompt)
    assert.equal(follow(prompt,{...one,hasMore:true}).kind, 'clarify', prompt)
    assert.equal(continueSearch(prompt, undefined, 'knowledge').kind, 'clarify', prompt)
  }
})
await test('표시 순서의 번호로만 열고 같은 제목의 다른 원문·판·위치를 섞지 않는다', () => {
  for (const prompt of ['2번 열어줘','그중 두 번째 보여 줄래요?', '검색 결과 중 2번째 자료를 열어 주세요.']) {
    const selection = follow(prompt)
    assert.equal(selection.kind, 'openResult', prompt)
    assert.equal(selection.number, 2)
    assert.equal(selection.item, result.items[1])
  }
  for (const prompt of ['0번 열어줘','3번 보여줘','그거 열어줘','9999999999999999999번 보여줘'])
    assert.equal(follow(prompt).kind, 'clarify', prompt)
  const one = { ...result, items: [result.items[0]] }
  assert.equal(follow('그거 열어줘', one).item, one.items[0])
  assert.equal(follow('그거 열어줘', { ...one, hasMore:true }).kind, 'clarify')
  assert.equal(follow('1번 열어줘', { ...one, hasMore:true }).item, one.items[0])
  assert.equal(continueSearch('1번 열어줘', result, 'document').kind, 'clarify')
  for (const prior of [undefined, null, {}, {items:null}, {items:'가'}, {items:[]}, {items:[null]}])
    assert.equal(continueSearch('1번 열어줘', prior, 'knowledge').kind, 'clarify')
})
await test('새 검색어는 본문을 가져오지 않고 직전 범위에서만 찾는다', () => {
  for (const prompt of ['검색어를 연수로 바꿔줘', '그럼 “연수”로 다시 찾아 주세요', '연수로 다시 검색해 줄래요?', '검색어만 연수로 변경해줘'])
    assert.deepEqual(follow(prompt), { kind:'search', query:'연수', kinds:['knowledge'] }, prompt)
  assert.deepEqual(follow('검색어를 “출장 규정을”로 바꿔줘'), {kind:'search',query:'출장 규정을',kinds:['knowledge']})
  assert.deepEqual(continueSearch('검색어를 교직원 연수로 바꿔줘', {...result,items:[]}, 'document'),
    {kind:'search',query:'교직원 연수',kinds:['document']})
  for (const prompt of ['1번 열어줘','검색어를 연수로 바꿔줘']) {
    for (const source of [undefined, null, [], 'menu', 'fake'])
      assert.equal(continueSearch(prompt, result, source).kind,'clarify')
  }
  for (const prompt of ['검색어를 학생명으로 바꿔줘','검색어를 ' + '가'.repeat(201) + '로 바꿔줘',
      '문서함으로 다시 찾아줘','검색어를 문서함에서 회의로 바꿔줘','검색어를 행사 말고 연수로 바꿔줘','검색어를 “연수로 바꿔줘'])
    assert.equal(follow(prompt).kind,'clarify',prompt)
  for (const prompt of ['“1번 열어줘”', '1번 열지 마', '첫 번째 업무 준비해줘', '2번', '첫 번째 제목 요약해 줘',
      '문서함에서 연수로 다시 찾아줘','학교 자료 검색: 연수로 다시 찾아줘', '메시지 초안: 연수로 다시 찾아줘'])
    assert.equal(follow(prompt),undefined,prompt)
})
await test('재검색 실패 뒤 범위만 남았으면 검색어 교체만 가능하며 이전 번호는 열지 않는다', () => {
  assert.deepEqual(continueSearch('검색어를 연수로 바꿔줘', undefined, 'knowledge'),
    {kind:'search',query:'연수',kinds:['knowledge']})
  for (const request of ['1번 열어줘', '그거 보여줘']) {
    assert.equal(continueSearch(request, undefined, 'knowledge').kind, 'clarify')
  }
  for (const source of [undefined, 'menu', 'fake'])
    assert.equal(continueSearch('검색어를 연수로 바꿔줘', undefined, source).kind, 'clarify')
})
await test('응답이 손상되거나 다른 범위의 자료가 섞이면 원문과 대체 검색을 모두 차단한다', async () => {
  for (const broken of [null, {...result,items:[null]}, {...result,items:[item({kind:'document'})]},
    {...result,items:[],hasMore:undefined}, {...result,items:[],coverage:'잘못된 범위'}]) {
    let calls = 0
    await assert.rejects(searchCommand({search:async () => {calls++;return broken}},
      parse('학교 자료에서 출장 규정을 찾아줘'), new AbortController().signal), /검색 결과를 확인하지 못했습니다/)
    assert.equal(calls, 1)
  }
})
await test('일반 검색 결과에만 번호와 이어서 요청하는 방법을 표시한다', () => {
  const props = { prompt:'학교 자료에서 출장 찾아줘', query:'출장', result, canContinue:true }
  const html = renderResults(props)
  assert.match(html,/1번 · 학교 자료/)
  assert.match(html,/2번 · 학교 자료/)
  assert.match(html,/검색어를 연수로 바꿔줘/)
  for (const patch of [{canContinue:false}, {taskChange:{}}])
    assert.doesNotMatch(renderResults({...props,...patch}),/번 · 학교 자료|검색어를 연수로 바꿔줘/)
  for (const invalid of [null, {items:'오류'}, {...result, items:[null, item()]}, {...result, coverage:null}])
    assert.match(renderResults({...props,result:invalid}), /검색 결과를 확인하지 못했습니다/)
})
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
