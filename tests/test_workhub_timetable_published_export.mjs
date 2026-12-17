import assert from 'node:assert/strict'
import { unzipSync, strFromU8 } from 'fflate'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
import { publishedFixture, publishedInterventionsFixture } from './helpers/published-timetable-fixture.mjs'
const m = await loadBrowserModule(`export * from '../apps/workhub/src/timetable/published-export';import React from 'react';import{renderToStaticMarkup}from'react-dom/server';import{PublishedTimetableExport}from'../apps/workhub/src/timetable/PublishedTimetableExport';export const render=props=>renderToStaticMarkup(React.createElement(PublishedTimetableExport,props));`)
const build = (f = publishedFixture()) => m.buildPublishedExport(f.view, f.references, f.selection, 'teacher-a', f.interventions)
let n = 0; async function check(name, run) { await run(); n++; console.log('  ✓ ' + name) }
await check('현재 주·선택 교사의 실제 날짜별 수업만 순서대로 내보낸다', () => { const r = build(); assert.deepEqual(r.rows.map(x => x.id), ['first', 'cancelled', 'performed']); assert.equal(r.from, '2026-10-19'); assert.equal(r.until, '2026-10-26'); assert.equal(r.rows[0].start, '09:00:30'); assert.equal(r.rows[0].end, '09:45:30'); assert.equal(r.dates.length, 7) })
await check('현재 조회 전체는 14일 범위만 포함하고 학기 전체로 표현하지 않는다', () => { const f = publishedFixture(); f.selection.mode = 'loaded'; const r = build(f); assert.equal(r.rows.length, 4); assert.equal(r.until, '2026-11-02'); assert.match(r.notices.join(' '), /학기 전체 시간표가 아니며/); assert.equal(r.rows.some(x => x.id === 'later'), true) })
await check('동명이인 교사와 같은 이름 학급은 ID별로 분리한다', () => { const f = publishedFixture(); f.selection.teacherId = 'teacher-b'; let r = build(f); assert.deepEqual(r.rows.map(x => x.id), ['second']); assert.match(r.target, /teacher-b/); f.selection.teacherId = ''; f.selection.groupId = 'group-b'; r = build(f); assert.deepEqual(r.rows.map(x => x.id), ['second']); assert.deepEqual(r.rows[0].groups, [{ id: 'group-b', name: '같은 학급' }]); assert.match(r.rows[0].groupLabels[0], /group-b/) })
await check('취소·진행완료를 보존하고 현재 판과 일치하는 임시 이동만 표시한다', () => { const r = build(); assert.equal(r.rows[0].change, '임시 이동 반영'); assert.match(r.rows[0].originalTime, /11:00:30/); assert.equal(r.rows[1].state, '취소'); assert.equal(r.rows[2].state, '진행 완료'); const f = publishedFixture(); f.view.lessons[0].version++; f.references.lessons[0].version++; assert.equal(build(f).rows[0].change, '판 갱신 · 재확정·변경 여부 미확인') })
await check('임시 맞교환의 두 수업을 현재 날짜·시각대로 함께 내보낸다', () => { const f = publishedFixture(), lessons = f.view.lessons.slice(0, 2); lessons.forEach((row, i) => { row.version = 2; row.allowedTargets = [structuredClone(row.time)]; f.references.lessons[i].version = 2 }); const before = lessons.map((row, i) => ({ ...structuredClone(row), version: 1, time: structuredClone(lessons[1 - i].time) })); f.view.requests[0].kind = 'swap'; f.view.requests[0].changes = lessons.map((after, i) => ({ before: before[i], after: structuredClone(after) })); f.view.requests[0].participants.push({ id: 'teacher-b', name: '같은 이름', response: 'accepted', respondedAt: '2026-10-17T01:00:00.000Z' }); f.selection.teacherId = ''; const rows = build(f).rows.slice(0, 2); assert.equal(rows.every(row => row.change === '임시 교환 반영'), true); assert.match(rows[0].originalTime, /10:00:30/); assert.match(rows[1].originalTime, /09:00:30/) })
await check('이동 이력의 시간과 현재 수업이 다르면 이전 판을 덮어씌우지 않는다', () => { const f = publishedFixture(); f.view.lessons[0].time.startsAt = '2026-10-19T00:01:30.000Z'; assert.equal(build(f).rows[0].change, '판 갱신 · 재확정·변경 여부 미확인') })
await check('끝나는 날짜가 다른 실제 수업도 날짜와 초 단위 시각을 보존한다', () => { const f = publishedFixture(); f.view.requests = []; f.view.lessons[0].time = { startsAt: '2026-10-19T14:30:05.000Z', endsAt: '2026-10-19T15:15:05.000Z' }; const r = build(f).rows.find(row => row.id === 'first'); assert.equal(r.date, '2026-10-19'); assert.equal(r.endDate, '2026-10-20'); assert.equal(r.end, '00:15:05'); assert.match(m.publishedLessonState(r), /2026-10-20 종료/); assert.doesNotMatch(m.publishedLessonState(r), /00:15:05/) })
await check('학급 참조가 오래되거나 누락되면 이름으로 대체하지 않고 학급 출력을 막는다', () => { for (const damage of [f => f.references.asOf = '2026-10-17T00:00:00.000Z', f => f.references.lessons.pop(), f => f.references.lessons[0].version = 99]) { const f = publishedFixture(); damage(f); f.selection.teacherId = ''; f.selection.groupId = 'group-a'; assert.throws(() => build(f), /학급 식별 정보/); f.selection.groupId = ''; assert.equal(build(f).referencesAvailable, false) } })
await check('연결되지 않은 학급·교사·조회 밖 날짜와 잘못된 원본은 거부한다', () => { const f = publishedFixture(); f.selection.groupId = 'unknown'; assert.throws(() => build(f)); f.selection.groupId = ''; f.selection.teacherId = 'unknown'; assert.throws(() => build(f)); f.selection.teacherId = ''; f.selection.date = '2026-12-01'; assert.throws(() => build(f), /조회 범위 밖/); f.selection.date = '2026-10-19'; f.view.lessons = null; assert.throws(() => build(f)); assert.throws(() => m.buildPublishedExport(null, null, {}, 'teacher-a')) })
await check('주간 일부만 조회되어 있으면 실제 포함 범위와 누락을 명시한다', () => { const f = publishedFixture(); f.view.from = f.references.from = '2026-10-20'; f.view.lessons = f.view.lessons.filter(x => !['first', 'second'].includes(x.id)); f.references.lessons = f.references.lessons.filter(x => !['first', 'second'].includes(x.lessonId)); f.view.requests = []; const r = build(f); assert.equal(r.from, '2026-10-20'); assert.equal(r.requestedFrom, '2026-10-19'); assert.match(r.notices.join(' '), /실제 조회된 부분만/) })
await check('빈 날짜를 휴업이나 공강으로 추정하지 않는다', () => { const f = publishedFixture(); f.selection.mode = 'day'; f.selection.date = '2026-10-22'; const r = build(f); assert.equal(r.rows.length, 0); assert.equal(r.dates.length, 1); assert.match(r.notices.join(' '), /휴업 또는 공강으로 확정하지/) })
await check('XLSX는 안정된 ID·판·시각을 보존하며 수식이나 개인 사유를 쓰지 않는다', () => { const r = build(), files = unzipSync(m.publishedExportXlsx(r)); const first = strFromU8(files['xl/worksheets/sheet1.xml']), xml = Object.values(files).map(data => strFromU8(data)).join(''); assert.match(first, /teacher-a/); assert.match(first, /group-a/); assert.match(first, /09:00:30/); assert.match(first, /임시 이동 반영/); assert.match(first, /t="inlineStr"/); assert.doesNotMatch(xml, /<f[ >]/); assert.doesNotMatch(xml, /내보내면 안 되는 개인 사유/); assert.match(first, /&lt;script&gt;/); assert.match(strFromU8(files['xl/workbook.xml']), /출력 범위/) })
await check('출력 계산은 원본 자료를 수정하지 않으며 판·범위 변경을 구별한다', () => { const f = publishedFixture(), before = JSON.stringify(f), r = build(f); assert.equal(JSON.stringify(f), before); f.view.asOf = f.references.asOf = '2026-10-18T00:01:00.000Z'; assert.notEqual(build(f).sourceKey, r.sourceKey); f.selection.mode = 'loaded'; assert.notEqual(build(f).sourceKey, r.sourceKey) })
await check('동일 교사 ID의 상충 이름은 잘못된 출력으로 합치지 않는다', () => { const f = publishedFixture(); f.view.lessons[2].teachers[0].name = '다른 이름'; assert.throws(() => build(f), /식별자의 이름/) })
await check('출력 도구는 접혀 시작하고 잠금 중에는 미리보기 실행을 막는다', () => { const f = publishedFixture(), html = m.render({ view: f.view, references: f.references, memberId: 'teacher-a', teacherId: 'teacher-a', groupId: '', date: '2026-10-19', mode: 'week', locked: true }); assert.match(html, /인쇄·PDF·엑셀 내려받기/); assert.doesNotMatch(html, /<details[^>]* open/); assert.match(html, /disabled="">출력 미리보기/); assert.match(html, /학기 전체를 뜻하지 않습니다/) })
await check('학사 변경 뒤 판이 오른 수업은 변경으로 표시하되 원인과 변경 전 시각을 추정하지 않는다', () => { const f=publishedFixture();f.view.requests=[];f.view.lessons[0].version=3;f.references.lessons[0].version=3;f.view.lessons[0].time.startsAt='2026-10-19T00:05:30.000Z';const row=build(f).rows[0];assert.equal(row.change,'판 갱신 · 재확정·변경 여부 미확인');assert.equal(row.originalTime,'');assert.equal(row.start,'09:05:30');assert.doesNotMatch(row.change,/임시|학사/);f.view.lessons[0].version=f.references.lessons[0].version=1;assert.equal(build(f).rows[0].change,'현재 반영본') })
await check('동일한 시각으로 재확정한 판도 실제 시간 변경이라고 단정하지 않는다', () => {
  const f = publishedFixture(); f.view.requests = []; const original = structuredClone(f.view.lessons[0].time); f.view.lessons[0].version = f.references.lessons[0].version = 4
  const report = build(f), row = report.rows[0]; assert.deepEqual(f.view.lessons[0].time, original); assert.equal(row.change, '판 갱신 · 재확정·변경 여부 미확인'); assert.equal(row.originalTime, '')
  assert.match(report.notices.join(' '), /정식 재확정일 수도 있으며 실제 수업 시각 변경 여부와 원인은 추정하지 않습니다/)
})
await check('대강·휴강·보강·휴업 취소는 현재 판과 일치하는 적용 이력만 표시한다', () => {
  const f = publishedInterventionsFixture(), report = build(f), changes = Object.fromEntries(report.rows.map(row => [row.id, row.change]))
  assert.deepEqual(changes, { cancelled: '휴강 반영', first: '대강 반영', reopened: '휴업 취소 반영', makeup: '보강 반영' })
  assert.equal(report.rows.find(row => row.id === 'first').previousTeachers, '같은 이름 [teacher-a]')
  assert.equal(report.rows.find(row => row.id === 'makeup').originalLessonId, 'cancelled')
})
await check('운영 확장 이력의 판·시각·담당·상태가 다르면 이전 이력을 붙이지 않는다', () => {
  for (const damage of [row => row.version++, row => row.time.startsAt = '2026-10-19T00:01:30.000Z', row => row.teachers = [{ id: 'other', name: '다른 교사' }], row => row.state = 'cancelled']) {
    const f = publishedInterventionsFixture(); damage(f.interventions.lessons[0]); const row = build(f).rows.find(row => row.id === 'first')
    assert.equal(row.change, '판 갱신 · 재확정·변경 여부 미확인'); assert.equal(row.previousTeachers, '')
  }
})
await check('조회 기간·시간대·동의자와 조회 실패가 어긋나면 T3 이력을 출력하지 않는다', () => {
  for (const damage of [f => f.interventions.from = '2026-10-20', f => f.interventions.timeZone = 'UTC', f => f.interventions.requests[0].participants.pop(), f => f.interventions.requests = null, f => delete f.interventions]) {
    const f = publishedInterventionsFixture(); damage(f); const report = build(f)
    assert.equal(report.rows.some(row => row.previousTeachers || row.originalLessonId), false); assert.match(report.notices.join(' '), /이력 연결을 확인하지 못했습니다/)
  }
})
await check('대기 요청을 완료 이력처럼 출력하지 않고 권한 플래그 차이는 허용한다', () => {
  const f = publishedInterventionsFixture(); f.interventions.requests[0].state = 'awaiting_approval'; f.interventions.requests[0].expiresAt = '2026-10-19T00:00:00.000Z'
  assert.equal(build(f).rows.find(row => row.id === 'first').previousTeachers, '')
  const g = publishedInterventionsFixture(); g.interventions.lessons[0].canRequest = true; g.interventions.lessons[0].allowedTargets = [g.interventions.lessons[0].time]
  assert.equal(build(g).rows.find(row => row.id === 'first').change, '대강 반영')
})
await check('T3 출력은 개인 사유·동의 정보 없이 원수업과 이전 담당만 포함하고 원본을 보존한다', () => {
  const f = publishedInterventionsFixture(), original = JSON.stringify(f), report = build(f)
  const xml = Object.values(unzipSync(m.publishedExportXlsx(report))).map(value => strFromU8(value)).join('')
  assert.match(xml, /취소 원수업 ID/); assert.match(xml, /대강 반영/); assert.match(xml, /보강 반영/)
  assert.doesNotMatch(xml, /출력하면 안 되는 대강 개인 사유|accepted|proposalHash|intervention-/)
  assert.equal(JSON.stringify(f), original); f.interventions.requests = []; assert.notEqual(build(f).sourceKey, report.sourceKey)
})
console.log(`확정 시간표 출력 검사: ${n}개 통과`)
