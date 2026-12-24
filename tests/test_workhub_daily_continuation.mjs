import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { continueDaily, visibleDaily, dailyChoices } = await loadBrowserModule(
  "export * from '../apps/workhub/src/assistant/daily-continuation'")
const date = '2026-12-31'
const context = (view, more = {}) => ({ key:'one', basisDate:date, command:{ kind:'daily', date, view, ...more } })
const actions = { daily:()=>assert.fail(), currentPage:'assistant', availablePages:['home','assistant','tasks','calendar','collections','timetable'] }
const reply = (text, prior) => continueDaily(text, prior, date)
const plans = context('upcoming')
assert.equal(reply('그중에서 일정만 보여줄래요?', plans).initialKind,'calendar')
assert.equal(reply('할 일만', plans).initialKind,'task')
assert.equal(reply('그중 일정만 보여줘', undefined).kind, 'clarify')
assert.equal(reply('그중 마감 임박한 것만', plans).kind,'clarify')
assert.equal(reply('그중 마감 임박한 것만', context('followups',{focus:'progress'})).focus,'due')
assert.equal(reply('그럼 전체 수합 보여줘', context('followups',{focus:'due'})).focus,'progress')
assert.deepEqual(reply('그중 수합만',context('repeat',{repeat:'both',query:'체험학습'})),
  {kind:'daily',view:'repeat',repeat:'collections',query:'체험학습',date})
console.log('  ✓ 방금 본 목록만 좁혀 보고 이전 제목 검색어를 유지한다')
for (const view of ['meals','lessons']) {
  const prior = context(view,{date:'2027-01-03'})
  assert.deepEqual(reply('그럼 내일은?',prior),{kind:'daily',view,date:'2027-01-01'})
  assert.equal(reply('그 다음 날도 알려줘',prior).date,'2027-01-04')
  assert.equal(reply('전날은?',prior).date,'2027-01-02')
  assert.equal(reply('그럼 2월 30일은?',prior).kind,'clarify')
  assert.equal(reply('그럼 내일은?',{...prior,basisDate:'2026-12-30'}).kind,'clarify')
}
for (const text of ['“그중 일정만 보여줘”','그중 할 일만 삭제해줘','그중 수합만 보여주지 마','내일은? 그리고 메시지도 보내줘','그럼 내일로 바꿔줘','그중 일정만\n수합도 보여줘'])
  assert.equal(reply(text, plans), undefined, text)
console.log('  ✓ 기준일과 열어 둔 날짜를 구분하고 인용·제외·복합 요청을 이어받지 않는다')
const open = { ...actions,currentDaily:plans }
assert.equal(visibleDaily(open,date),plans)
for(const patch of [{currentPage:'home'}, {availablePages:['assistant','tasks']}, {daily:undefined}, {currentDaily:{...plans,key:''}}])
  assert.equal(visibleDaily({...open,...patch},date),undefined)
assert.equal(visibleDaily(open,'2027-01-01'),undefined)
assert.deepEqual(dailyChoices(context('repeat',{repeat:'both'}),date,{...open,availablePages:['assistant','tasks']}).map(x=>x.label),['할 일만'])
assert.deepEqual(dailyChoices(context('meals'),date,open).map(x=>x.label),['전날','다음 날'])
console.log('  ✓ 메뉴·기준일·업무가 바뀌면 이어 묻기와 권한 밖의 바로가기를 거둔다')
