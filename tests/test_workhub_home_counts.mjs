import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { rows, empty, labels } = await loadBrowserModule(`export {homeCountRows as rows,homeOverviewEmpty as empty,homeCountLabels as labels} from '../apps/workhub/src/home/counts'`)
const data=()=>({items:[],counts:{collection:0,supplement:0,message:0,student_followup:0,cooperation:0},unavailable:[]})
let n=0;function test(name,action){action();console.log('  ✓ '+name);n++}
test('대표 카드가 없어도 서버에 남은 업무가 있으면 빈 업무가 아니다',()=>{const d=data();d.counts.message=108;assert.equal(empty(d),false);assert.equal(rows(d).find(r=>r.kind==='message').count,108)})
test('확인 중은 0건과 구별하며 전체 확인 0건일 때만 빈 화면이다',()=>{const d=data();assert.equal(empty(d),true);d.counts.collection=null;d.unavailable=['collection'];assert.equal(empty(d),false);assert.equal(rows(d)[0].count,null)})
test('수합·보완은 합산하지 않고 각각 같은 자료 수를 유지한다',()=>{const d=data();d.counts.collection=20;d.counts.supplement=20;assert.deepEqual(rows(d).slice(0,2).map(r=>r.count),[20,20]);assert.equal(rows(d).length,5)})
test('종류별 목적지는 기존 메뉴이며 학생 후속은 수업 건수임을 명시한다',()=>{assert.deepEqual(rows(data()).map(r=>r.page),['collections','collections','messages','students','cooperation']);assert.match(labels.student_followup.label,/수업/);assert.match(labels.message.label,/대화/)})
const { homeRows, moreHomeRows, managerProgress } = await loadBrowserModule(`
  export * from '../apps/workhub/src/collections/list-insights'
`)
async function check(name, action) { await action(); console.log('  ✓ ' + name); n++ }
const member = { id: 'teacher-1', userId: 'user-1', schoolId: 'school-1' }
const items = Array.from({length: 8}, (_, i) => ({
  id: 'request-' + i, status: 'published', version: 2, title: '설문 ' + i, dueDate: '2026-10-20',
  schoolId: member.schoolId, managerMemberId: member.id,
  units: [{ label: '한 부', responsibleMemberId: 'teacher-2', contributorMemberIds: [member.id] }],
}))
await check('추가 확인은 내 공동 제출 단위만 보며 마감된 수합의 보완 기한과 소속을 확인한다', async () => {
  const d = data()
  d.counts.supplement = 2
  d.items.push({ kind: 'supplement', sourceId: items[0].id, title: items[0].title, dueDate: '2026-10-19' })
  const first = homeRows('supplement', d, {items, nextCursor:null}, member.id)
  const called = []
  const next = await moreHomeRows({
    async statuses(_, ids) {
      return { today: '2026-10-19', items: ids.map((requestId, i) => ({
        requestId, version: 2, status: 'published', phase: i === 2 ? 'archived' : 'closed',
      })) }
    },
    async detail(_, id) {
      called.push(id)
      return { request: items.find(item => item.id === id),
        units: [{ id:'unit', members: [{id:member.id, userId:id === 'request-2' ? 'other-user' : member.userId}] }],
        supplements: [{ unitId:'unit', dueDate:id === 'request-4' ? '2026-10-19' : id === 'request-2' ? '2026-10-20' : '2026-10-18',
          fulfilledSubmissionId: null }] }
    },
  }, member, first, () => true)
  assert.deepEqual(next.items.map(item => item.id), ['request-0','request-4'])
  assert.deepEqual(next.pending.map(item => item.id), ['request-7'])
  assert.deepEqual(called.sort(), ['request-1','request-2','request-4','request-5','request-6'])
  d.counts.supplement = null
  assert.throws(() => homeRows('supplement', d, {items, nextCursor:null}, member.id))
})
await check('담당자 조회는 최대 여섯 건·동시 두 건이며 화면을 떠나면 늦은 결과를 버린다', async () => {
  let calls = 0, active = 0, peak = 0, live = true
  const get = async (_, requestId) => {
    calls++
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--
    return { requestId, version: 3, phase:'open', dueDate:'2026-10-20', canManage:true,
      totals:{total:1,submitted:0,accepted:0,missing:0,changesRequested:1},
      units:[{id:'unit',label:'한 부',responsibleMemberId:'teacher-2',state:'changes_requested',version:3}] }
  }
  const extra = [{ ...items[0], status: 'draft' }, { ...items[0], managerMemberId:'teacher-3' }]
  const result = await managerProgress({get}, member.id, [...extra, ...items], () => live)
  assert.equal(peak, 2)
  assert.equal(calls, 6)
  assert.deepEqual(result.map(x => x.id), items.slice(0,6).map(x => x.id))
  assert.deepEqual(result[0].progress, {total:1,received:1,changesRequested:1})
  const delayed = managerProgress({get}, member.id, items, () => live)
  live = false
  assert.equal(await delayed, undefined)
  assert.equal(calls, 8)
})
console.log(n+'건 통과')
