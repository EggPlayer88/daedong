import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { checkCollections, readFindings } = await loadBrowserModule(`
  export * from '../apps/workhub/src/assistant/missed-work'
  export * from '../apps/workhub/src/assistant/event-completion'
`)
const date = '2026-12-23'
const member = { id:'teacher', userId:'demo', schoolId:'school', active:true,
  validFrom:'2026-03-01', validThrough:'2027-02-28' }
const ids = ['a','b','c','d','e','f']
const delays = [100,10,10,10,10,100]

// 실제 시계나 장비 속도 대신 가상 응답 시각을 순서대로 진행한다.
// 동일한 지연에서 이전 묶음 방식은 수합 100 + 10 + 100, 자료 100 + 100만큼 기다렸다.
async function simulate(run) {
  let elapsed = 0, peak = 0
  const calls = [], queue = []
  function wait(id) {
    calls.push(id)
    return new Promise(resolve => {
      const delay = delays[ids.indexOf(id)]
      assert.ok(delay)
      queue.push({ at:elapsed + delay, resolve })
      peak = Math.max(peak, queue.length)
    })
  }
  const pending = run(wait)
  await tick()
  while (queue.length) {
    queue.sort((a,b) => a.at - b.at)
    const job = queue.shift()
    elapsed = job.at
    job.resolve()
    await tick()
  }
  return { elapsed, peak, calls, result:await pending }
}

const requests = [...ids,'next'].map(id => ({ id, schoolId:member.schoolId, managerMemberId:member.id,
  version:1, dueDate:date, title:'같은 기한의 수합', status:'published', publishedAt:'2026-12-01T10:00:00Z',
  reviewMode:'none', reviewerMemberId:'', instructions:'학교 안내', textLabel:'참여', textRequired:true,
  numberLabel:'', numberRequired:false, units:[{label:'1반',responsibleMemberId:'other',contributorMemberIds:[]}] }))
const server = { list:async () => ({items:requests, nextCursor:null}) }
const state = requestId => ({ requestId, version:1, phase:'open', dueDate:date, canManage:true,
  totals:{ total:1, missing:1, changesRequested:0, submitted:0, accepted:0 },
  units:[{id:'only', label:'1반', responsibleMemberId:'other', version:1, state:'missing'}] })
const progress = (get, live=()=>true) => checkCollections({ server, operations:{ get }, focus:'progress' },member,date,live)
const collections = await simulate(wait => progress(async (_,id) => { await wait(id); return state(id) }))
assert.deepEqual(collections.calls,ids)
assert.equal(collections.peak,2)
assert.equal(collections.elapsed,140)
assert.deepEqual(collections.result.items.map(item => item.id),ids)
assert.deepEqual(collections.result.queue.map(item => item.id),['next'])
console.log('  ✓ 수합 첫 여섯 건만 두 건씩 조회하고 같은 우선순위의 목록 순서를 유지한다')

let live = true
const stopped = await simulate(wait => progress(async (_,id) => {
  await wait(id)
  live = false
  return state(id)
},()=>live))
assert.deepEqual(stopped.calls,['a','b'])
assert.equal(stopped.result,undefined)
const mixed = await simulate(wait => progress(async (_,id) => {
  await wait(id)
  if (id === 'b') throw Error('확인 불가')
  return state(id === 'd' ? 'wrong' : id)
}))
assert.equal(mixed.result.failed,2)
assert.deepEqual(mixed.result.items.map(item => item.id),['a','c','e','f'])
console.log('  ✓ 수합 화면을 떠나면 남은 조회를 시작하지 않고 늦은 응답과 다른 수합의 상태를 거부한다')

const goal = '현장체험학습'
const docs = ids.map(id => ({kind:'knowledge',id,version:2}))
const revision = (id,version) => ({ isCurrent:version===2, canManage:false,
  source:{ id, schoolId:member.schoolId, authorMemberId:'owner', version, title:goal+' 안내',kind:'school_guide',
    effectiveFrom:'2026-03-01',effectiveThrough:'',status:'published',updatedAt:'2026-12-02T00:00:00Z',
    locator:'안내서 3쪽',body:'필수 제출 서류: 학부모 동의서' } })
const controller = new AbortController()
const read = (reader,prior=false) => readFindings(reader,docs,goal,member,date,prior,controller.signal)
const evidence = await simulate(wait => read({get:async (_,id,version) => {
  await wait(id)
  return revision(id,version)
}}))
assert.deepEqual(evidence.calls,ids)
assert.equal(evidence.peak,3)
assert.equal(evidence.elapsed,120)
assert.equal(evidence.result.incomplete,false)
assert.deepEqual(evidence.result.rows.map(row=>row.sourceId),ids)
console.log('  ✓ 행사 근거를 세 건까지 동시에 확인하고 응답 도착 순서와 무관하게 검색 순서를 보존한다')

const calls = []
const reader = {
  get:async (_,id,v) => { calls.push(id+v); return revision(id,id==='b' ? 1 : v) },
  history:async (_,id) => {
    calls.push(id+'판')
    return {items:[{version:1,isCurrent:false,status:'published'}],nextBeforeVersion:null}
  },
}
const partial = await read(reader,true)
assert.equal(partial.incomplete,true)
for (const id of ids) assert.deepEqual(calls.filter(key=>key.startsWith(id)),
  id==='b' ? ['b2'] : [id+'2',id+'판',id+'1'])
calls.length = 0
await assert.rejects(read({ ...reader, get:async (...args) => {
  controller.abort()
  return reader.get(...args)
}},true))
assert.deepEqual(calls,['a2'])
console.log('  ✓ 최신 판이 맞는 문서만 직전 게시본을 읽고 취소 시 추가 조회와 결과 사용을 중단한다')
