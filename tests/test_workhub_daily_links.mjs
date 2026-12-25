import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { dailyLinks, returnLabel, dailyAllowed, continueDaily } = await loadBrowserModule(`
  export * from '../apps/workhub/src/assistant/daily-links'
  export * from '../apps/workhub/src/assistant/daily-continuation'`)
const date = '2026-12-31'
const actions = { currentPage: 'assistant', availablePages: ['assistant','home','collections','tasks','calendar','timetable'],
  daily: () => assert.fail('표시하는 동안 실행 금지') }
const current = (view, fields = {}) => ({ basisDate: date, key: 'visible', command: {kind:'daily', date, view, ...fields} })
const options = (context, pages) => dailyLinks(context, date, pages ? { ...actions, availablePages: pages } : actions).map(item => item.label)
assert.deepEqual(options(current('overview')), ['수합 진행률','미리 준비할 일'])
assert.deepEqual(options(current('overview'), ['assistant','home','collections','tasks']), ['수합 진행률'])
assert.deepEqual(options(current('upcoming')), [])
assert.deepEqual(options(current('repeat', { repeat:'both' })), [])
assert.deepEqual(options(current('followups', {focus:'progress'})), ['마감 임박만'])
assert.deepEqual(options(current('followups', {focus:'due'})), ['전체 수합'])
console.log('  ✓ 원래 화면에 없는 후속 조회만 허용 메뉴 안에서 제안한다')
for (const context of [current('lessons'),current('meals'),current('overview'),current('followups')]) {
  assert.deepEqual(options({...context,basisDate:'2026-12-30'}), [])
  assert.deepEqual(options({...context,key:''}), [])
  assert.deepEqual(options(context, ['assistant']), [])
  assert.equal(dailyAllowed(context.command, date, { ...actions, currentPage:'home' }), false)
  assert.equal(dailyAllowed(context.command, date, { ...actions, daily:undefined }), false)
}
assert.deepEqual(options(current('meals'), ['home','assistant']), ['전날','다음 날'])
assert.deepEqual(options(current('lessons'), ['timetable','assistant']), ['전날','다음 날'])
assert.deepEqual(options(current('meals',{ date:'2027-01-02' })), ['전날','오늘','다음 날','같은 날 수업'])
assert.deepEqual(options(current('meals',{ date:'2027-02-30' })), [])
assert.deepEqual(options(current('meals',{ date:'2020-02-29' })), [])
assert.deepEqual(options(current('meals',{ date:'2020-03-01' })), ['오늘','다음 날','같은 날 수업'])
assert.deepEqual(options(current('meals',{ date:'2101-02-28' })), ['전날','오늘','같은 날 수업'])
console.log('  ✓ 소속에서 허용하지 않은 메뉴와 만료된 기준일 또는 잘못된 날짜에 이동하지 않는다')
for (const text of ['그날 급식은?', '같은 날 점심도 알려줘', '이날 급식 보여주세요', '그날 점심 메뉴도 알려 주실 수 있을까요?', '같은 날 급식 식단도 좀 보여 줄래요?']) {
  assert.deepEqual(continueDaily(text, current('lessons',{date:'2027-01-05'}),date),{kind:'daily',view:'meals',date:'2027-01-05'})
  assert.equal(continueDaily(text,undefined,date).kind,'clarify')
}
assert.deepEqual(continueDaily('다음 날 시간표는?',current('meals'),date),{kind:'daily',view:'lessons',date:'2027-01-01'})
for(const text of ['그날 수업 메뉴도 보여줘', '전날 수업 바꿔줘','그날 수업은 보지 마','“그날 급식은?”','그날 급식 보고\n일정 잡아줘'])
  assert.equal(continueDaily(text,current('lessons'),date),undefined)
assert.equal(returnLabel(current('followups',{focus:'due'}).command),'마감 임박 수합으로 돌아가기')
assert.equal(returnLabel(current('followups',{focus:'progress'}).command),'수합 진행률로 돌아가기')
assert.equal(returnLabel(current('upcoming').command),'미리 준비할 일로 돌아가기')
console.log('  ✓ 수업과 급식을 선택한 날에 맞춰 전환하고 원본의 복귀 대상을 구분한다')
