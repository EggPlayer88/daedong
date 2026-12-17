import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
import { publishedFixture } from './helpers/published-timetable-fixture.mjs'

const m = await loadBrowserModule(`
  import React from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { PublishedTimetableBoard } from '../apps/workhub/src/timetable/PublishedTimetableBoard'
  import { PlanEditor } from '../apps/workhub/src/teacher-roster/PlanEditor'
  export * from '../apps/workhub/src/timetable/display-labels'
  export { targetTermLabel } from '../apps/workhub/src/timetable/target'
  export { originalLessonLabel } from '../apps/workhub/src/timetable/operation-review'
  export const board = props => renderToStaticMarkup(<PublishedTimetableBoard {...props}/>)
  export const editor = plan => renderToStaticMarkup(<PlanEditor value={plan} snapshot={{ links: [], terms: [], classes: [] }} disabled={false} onChange={() => {}} />)
`)

const first = '11111111-2222-4333-8444-555555555555'
const second = '22222222-3333-4444-8555-666666666666'
const rows = [{ id: second, name: '김교사' }, { id: first, name: '김교사' }, { id: first, name: '김교사' }]
const names = m.timetableLabels(rows)
const slots = [
  { id: 'late', day: 1, label: '2교시 (10:00~10:45)', startMinute: 600, endMinute: 645 },
  { id: 'early', day: 1, label: '2교시', startMinute: 540, endMinute: 585 },
  { id: 'other', day: 2, label: '2교시', startMinute: 570, endMinute: 615 },
  { id: 'csv', day: 2, label: '11:00–11:45', startMinute: 660, endMinute: 705 },
]
const before = structuredClone(slots)
assert.deepEqual([...m.timetablePeriods(slots)], [['early', '2교시 (1)'], ['late', '2교시 (2)'], ['other', '2교시'], ['csv', '순서 2']])
assert.deepEqual(slots, before)
console.log('  ✓ 교시 이름에 붙은 시각과 CSV의 시각을 숨기고 동명 교시는 요일 안에서 구분한다')
assert.equal(names.size, 2)
assert.equal(names.get(first), '김교사 (1)')
assert.equal(names.get(second), '김교사 (2)')
assert.deepEqual(m.timetableLabels([...rows].reverse()), names)
assert.equal(m.timetableLabels(rows.slice(1)).get(first), '김교사')
assert.equal(m.timetableLabels([{ id: first, label: ' ' }]).get(first), '이름 없음')
assert.equal(m.timetableCode('A-101'), ' [A-101]')
assert.equal(m.timetableCode('teacher:' + first), '')
assert.equal(m.timetableCode('x:' + 'f'.repeat(32)), '')
assert.equal(m.timetablePreview('김교사 [' + first + '] · 김교사 [' + second + '] · 국어 [A-101]', names), '김교사 (1) · 김교사 (2) · 국어 [A-101]')
assert.equal(m.targetTermLabel({ id: first, schoolYear: 2026, label: '2학기', firstDay: '2026-08-13', lastDay: '2027-02-28' }), '2026학년도 2학기 (2026-08-13 ~ 2027-02-28)')
console.log('  ✓ 원본 키로 동명이인을 구별하고 화면에서만 UUID를 숨긴다')

const { view, references } = publishedFixture()
for (const lesson of view.lessons) lesson.teachers[0].id = lesson.teachers[0].id === 'teacher-a' ? first : second
const html = m.board({ view, references, memberId: first, date: view.from, locked: false, onRequest() {}, onRangeChange() {} })
assert.ok(html.includes('value="' + second + '"'))
assert.match(html, /같은 이름 \(2\)/)
assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /11111111|22222222/)
assert.equal(m.originalLessonLabel(first, [{ ...view.lessons[0], id: first, label: '국어' }], view.timeZone), '2026-10-19 · 국어 · 같은 학급')
assert.equal(m.originalLessonLabel(first, [], view.timeZone), '조회 범위 밖')
console.log('  ✓ 확정표 선택값은 보존하고 원수업은 날짜·수업·학급으로 표시한다')

const plan = JSON.parse(readFileSync(new URL('./fixtures/teacher-roster/nine-classes.json', import.meta.url), 'utf8')).plan
for (const [index, id] of [first, second].entries()) {
  const teacher = plan.teachers[index]
  for (const row of [...plan.courses, ...plan.homerooms]) if (row.teacherId === teacher.id) row.teacherId = id
  Object.assign(teacher, { id, name: '동명교사' })
}
const markup = m.editor(plan)
assert.ok(markup.includes('value="' + first + '"'))
assert.ok(markup.includes('value="' + second + '"'))
assert.match(markup, /동명교사 \(1\)/)
assert.match(markup, /동명교사 \(2\)/)
assert.doesNotMatch(markup.replace(/<[^>]*>/g, ''), /11111111|22222222/)
console.log('  ✓ 기본표 교사·담임 선택에 UUID 앞 8자 대신 구별되는 이름을 쓴다')
