import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m = await loadBrowserModule(`export * from '../apps/workhub/src/teacher-roster/contracts'; export * from '../apps/workhub/src/teacher-roster/transition'`)
const original = JSON.parse(readFileSync(new URL('./fixtures/teacher-roster/nine-classes.json', import.meta.url), 'utf8')).plan
const previous = { version: 2, state: 'published', plan: structuredClone(original) }
const today = '2026-12-07', effectiveFrom = '2026-12-15'
const next = () => m.prepareTransition(previous, 'successor-plan', effectiveFrom, today)
let n = 0
async function test(label, fn) { await fn(); n++; console.log('  ✓ '+label) }
await test('복사는 원본 배정·식별자를 보존하고 새 판과 적용일만 생성', () => {
  const p = next(); assert.equal(p.id, 'successor-plan'); assert.equal(p.from, effectiveFrom)
  assert.equal(p.until, original.until)
  for (const key of ['teachers','classes','courses','homerooms','lessons','slots']) assert.deepEqual(p[key], original[key])
  p.lessons[0].slotId = 'edited'; assert.deepEqual(previous.plan, original)
})
await test('배치와 교시 시각 변경은 기존 배정과 별개', () => {
  const p = next(); p.title = '새 기본표'; p.lessons.reverse(); p.slots[0].start++
  assert.deepEqual(m.transitionProblems(previous, p, today), [])
})
function swapped(from, until = original.until) {
  const base = { ...previous, plan: { ...original, until } }
  const p = m.prepareTransition(base, 'successor', from, today)
  const one = p.lessons.find(l => l.id === 'lesson_6'), two = p.lessons.find(l => l.id === 'lesson_20')
  ;[one.slotId, two.slotId] = [two.slotId, one.slotId]
  assert.equal(p.lessons.length, 288)
  assert.equal(p.classes.length, 9)
  assert.equal(p.teachers.length, 22)
  assert.deepEqual(m.findings(p), [])
  return m.transitionProblems(base, p, today)
}
await test('전체 288교시가 맞아도 수요일부터 적용하면 수업별 중복·누락을 함께 표시', () => {
  const issues = swapped('2026-12-16')
  assert.equal(issues.length, 1)
  for (const label of ['전환 주', '2026-12-16~2026-12-20', '교과 14', '교과 24', '(+1)', '(-1)']) assert(issues[0].includes(label), issues[0])
})
await test('같은 배치도 월요일 시작과 주말 시작은 허용', () => {
  assert.deepEqual(swapped('2026-12-14'), [])
  assert.deepEqual(swapped('2026-12-19'), [])
})
await test('마지막 주의 누락을 첫 주의 증가로 상쇄하지 않음', () => {
  const issues = swapped('2026-12-16', '2026-12-23')
  assert.equal(issues.length, 2)
  assert.match(issues[1], /마지막 주 2026-12-21~2026-12-22/)
  assert.deepEqual(swapped('2026-12-16', '2026-12-17'), [])
})
await test('배정 목록 순서만 다른 경우 동일 자료', () => {
  const p = next(); for (const key of ['teachers','classes','courses','homerooms']) p[key].reverse()
  assert.deepEqual(m.transitionProblems(previous, p, today), [])
})
for (const [name, change] of [
  ['교사 이름', p => p.teachers[0].name = '다른 이름'], ['교사 참조', p => p.courses[0].teacherId = p.teachers.at(-1).id],
  ['학급명', p => p.classes[0].name = '다른 반'], ['시수', p => p.courses[0].weeklyHours++],
  ['담임', p => p.homerooms = [{ classId: p.classes[0].id, teacherId: p.teachers[0].id }]],
  ['교과', p => p.courses[0].subject = '다른 교과'], ['학기', p => p.termId = 'other-term'],
  ['종료일', p => p.until = '2027-02-28'], ['같은 표', p => p.id = original.id],
]) await test(name+' 변경을 전환으로 숨기지 않음', () => { const p = next(); change(p); assert(m.transitionProblems(previous,p,today).length) })
for (const date of ['2026-12-07','2026-12-06',original.from,original.until,'2026-02-30']) await test(date+' 적용일 거절', () => assert.throws(() => m.prepareTransition(previous,'successor-plan',date,today)))
await test('미확정 원본과 누락 원본 거절', () => { assert.throws(() => m.prepareTransition({...previous,state:'draft'},'successor-plan',effectiveFrom,today)); assert(m.transitionProblems(undefined,next(),today).length) })
const intent = { kind:'transition', expectedRevision:4, previousPlanId:original.id, previousVersion:2, planId:'successor-plan', version:1, effectiveFrom }
const command = { previewId:'transition-preview',hash:'a'.repeat(64),intent }, key = 'request-transition'
const receipt = { requestKey:key,revision:5,kind:'transition',targetId:'successor-plan' }
await test('전환 명령과 완료 접수증 계약', () => { assert.deepEqual(m.intent(intent),intent); assert.deepEqual(m.command(command),command); assert.deepEqual(m.receipt(receipt,command,key),receipt) })
for (const patch of [{previousPlanId:'successor-plan'},{previousVersion:0},{effectiveFrom:'2026-02-30'},{version:0},{unexpected:true}]) await test('손상 전환 입력 거절 '+Object.keys(patch)[0], () => assert.throws(()=>m.intent({...intent,...patch})))
for (const patch of [{targetId:original.id},{kind:'publish'},{revision:6},{requestKey:'new-key'}]) await test('다른 완료 결과 거절 '+Object.keys(patch)[0], () => assert.throws(()=>m.receipt({...receipt,...patch},command,key)))
await test('전환 닫기도 원래 접수증 또는 닫힘을 확인', () => { assert.deepEqual(m.closeResult({outcome:'applied',receipt},command,key),{outcome:'applied',receipt}); assert.deepEqual(m.closeResult({outcome:'closed',receipt:null},command,key),{outcome:'closed',receipt:null}) })
console.log('기본표 전환 단위',n,'통과')
