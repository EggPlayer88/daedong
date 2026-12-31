import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
import { publishedFixture } from './helpers/published-timetable-fixture.mjs'
const m = await loadBrowserModule(`export * from '../apps/workhub/src/timetable/board-targets'; export {operationClock} from '../apps/workhub/src/timetable/OperationChangeList'; import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server'; import {PublishedTimetableBoard} from '../apps/workhub/src/timetable/PublishedTimetableBoard'; export const render = props => renderToStaticMarkup(React.createElement(PublishedTimetableBoard, props));`)
let count = 0
function check(name, run) { run(); count++; console.log('  ✓ ' + name) }
const rows = [['first', '김 교사'], ['second', '김 교사'], ['third', '박 교사'], ['ABC-4', '이 교사']]
check('내 수업 없음·공개된 표 없음·이미 시작한 수업을 구별하고 지나간 수업에 빠른 변경을 달지 않는다', () => {
  const fixture = publishedFixture(), { view } = fixture
  view.asOf = view.lessons[0].time.endsAt
  view.lessons[0].canRequest = true
  view.canRequest = true
  const options = { initialMode: 'day' }
  const past = render({ ...options, initialLessonId: 'first' }, fixture)
  assert.match(past, /지난 수업/)
  assert.match(past, /이미 시작된 수업은 교환할 수 없습니다/)
  assert.doesNotMatch(past, /aria-label="[^"]*변경 요청 작성"/)
  view.lessons = []
  assert.match(render(options, fixture), /내게 배정된 수업 없음/)
  view.publications = []
  assert.match(render(options, fixture), /공개된 시간표 없음/)
})
function render(patch = {}, fixture = publishedFixture()) { return m.render({ view: fixture.view, references: fixture.references, memberId: 'teacher-a', date: '2026-10-19', locked: false, onRequest() {}, onRangeChange() {}, ...patch }) }
check('검색은 동명이인을 ID로 분리하며 선택한 다른 대상도 숨기지 않는다', () => { const before = JSON.stringify(rows), result = m.filterBoardTargets(rows, '김', 'third'); assert.equal(result.matches, 2); assert.deepEqual(result.rows.map(row => row[0]), ['first', 'second', 'third']); assert.equal(JSON.stringify(rows), before) })
check('빈 검색과 공백·대소문자·전각 입력을 처리하고 없는 결과에서도 선택을 유지한다', () => { assert.equal(m.filterBoardTargets(rows, ' ', '').matches, 4); assert.deepEqual(m.filterBoardTargets(rows, 'ａｂｃ－４ 이', '').rows, [rows[3]]); assert.deepEqual(m.filterBoardTargets(rows, '없는 교사', 'first'), { matches: 0, rows: [rows[0]] }) })
check('검색 입력과 현재 조회 기간을 표시하고 DB에 없는 학교 전체 명단을 약속하지 않는다', () => { const html = render(); assert.match(html, /교사 찾기/); assert.match(html, /학급 찾기/); assert.match(html, /현재 조회된 수업의 교사만 표시/); assert.match(html, /불러온 기간 2026-10-19 ~ 2026-11-01/) })
check('사라진 교사 선택은 빈 시간표로 단정하지 않고 안정된 선택값을 보존한다', () => { const html = render({ initialFilter: { teacher: 'unknown', group: '' } }); assert.match(html, /value="unknown" selected/); assert.match(html, /선택한 교사는 현재 불러온 수업에서 확인되지/); assert.doesNotMatch(html, /이 주에 확인할 수 있는 수업이 없습니다|<table>/) })
check('조회 밖 날짜는 0건이나 공강으로 표현하지 않는다', () => { const html = render({ initialDate: '2026-12-01', initialMode: 'day' }); assert.match(html, /이 날짜는 아직 불러오지 않았습니다/); assert.doesNotMatch(html, /수업 0건|이 날짜에 확인할 수 있는 수업이 없습니다/) })
check('조회 밖 일부 주와 사라진 직접 연결 수업을 구별해 안내한다', () => { const html = render({ initialDate: '2026-11-03', initialLessonId: 'missing' }); assert.match(html, /이 주의 일부 날짜는 아직 불러오지 않았습니다/); assert.match(html, /연결한 수업을 현재 조회에서 찾지 못했습니다/); assert.doesNotMatch(html, /이 주에 확인할 수 있는 수업이 없습니다/) })
check('다른 교사 수업의 직접 연결 상세는 필터 밖임을 밝히고 날짜만 표시한다', () => { const html = render({ initialLessonId: 'second' }); assert.match(html, /현재 교사·학급 필터와 관계없이/); assert.match(html, /dateTime="2026-10-19">2026-10-19/); assert.doesNotMatch(html, /09:00:30|10:00:30|09:45:30|10:45:30/); assert.match(html, /tabindex="-1" class="ttboard-detail"/); assert.match(html, /aria-labelledby=".*-detail-title"/) })
check('배정된 수업이 없는 본인은 사라진 다른 교사로 잘못 분류하지 않는다', () => { const fixture = publishedFixture(); fixture.view.lessons = fixture.view.lessons.filter(row => row.teachers[0].id !== 'teacher-a'); fixture.references.lessons = fixture.references.lessons.filter(row => row.lessonId === 'second'); const html = render({}, fixture); assert.doesNotMatch(html, /선택한 교사는 현재 불러온 수업에서 확인되지/); assert.match(html, /이 주에 확인할 수 있는 수업이 없습니다/) })
check('변경 비교는 초와 학교 시차를 보존하고 하루 목록과 상세에는 날짜만 표시한다', () => { assert.equal(m.operationClock('2026-10-19T00:00:00.000Z', 'Asia/Seoul'), '09:00'); assert.equal(m.operationClock('2026-10-19T00:00:30.000Z', 'Asia/Seoul'), '09:00:30'); assert.equal(m.operationClock('2026-10-19T15:00:05.000Z', 'Asia/Seoul'), '00:00:05'); const html = render({ initialLessonId: 'first', initialMode: 'day' }); assert.match(html, /dateTime="2026-10-19">2026-10-19/); assert.doesNotMatch(html, /09:00|09:45|00:00:30|00:45:30/) })
check('교시를 추정하지 않고 초까지 구별한 시각 순서로 행을 정렬한다', () => { const fixture = publishedFixture(), original = fixture.view.lessons[0]; fixture.view.lessons = [original, { ...structuredClone(original), id: 'exact-minute', label: '정각 수업', time: { startsAt: '2026-10-20T00:00:00.000Z', endsAt: '2026-10-20T00:45:00.000Z' } }, { ...structuredClone(original), id: 'same-start', label: '같은 시작 수업', time: { startsAt: '2026-10-21T00:00:00.000Z', endsAt: '2026-10-21T00:45:30.000Z' } }]; const html = render({}, fixture), intervals = [...html.matchAll(/<th scope="row"[^>]*>(.*?)<\/th>/g)].map(match => match[1].replace(/<[^>]+>/g, "")); assert.deepEqual(intervals, ['1', '2', '3']); assert.match(html, /정각 수업.*같은 시작 수업.*HYPERLINK/s); assert.doesNotMatch(html, /09:00|09:45|[123]교시/) })
check('단축수업이 섞인 교사 주간표는 같은 시작 시각을 한 줄로 표시하고 종료 시각·공강·다른 교사의 수업을 보존한다', () => {
  const fixture = publishedFixture()
  const make = (id, day, start, end, teacher = 'teacher-a') => ({
    ...fixture.view.lessons[0], id, label: id, teachers: [{ id: teacher, name: teacher }], groupNames: ['3학년 1반'],
    time: { startsAt: '2026-10-' + day + 'T' + start + 'Z', endsAt: '2026-10-' + day + 'T' + end + 'Z' }
  })
  fixture.view.lessons = [
    make('월요일 영어', 19, '00:00:00', '00:45:00'),
    make('화요일 단축', 20, '00:00:00', '00:40:00'),
    make('화요일 과학', 20, '00:50:00', '01:30:00'),
    make('화요일 합반', 20, '00:00:00', '00:42:10', 'teacher-b'),
  ]
  const snapshot = JSON.stringify(fixture)
  const html = render({ participantBoard: true, initialLessonId: '화요일 단축' }, fixture)
  const body = html.split('<tbody>')[1].split('</tbody>')[0].split('</tr>')
  assert.equal(body.length - 1, 2)
  assert.match(body[0], /09:00.*월요일 영어.*09:45 종료.*화요일 단축.*09:40 종료/s)
  assert.match(body[1], /09:50.*<td[^>]*><\/td>.*화요일 과학/s)
  assert.doesNotMatch(html, /화요일 합반|[0-9]교시/)
  assert.match(html, /09:00<\/time>–<time[^>]+>09:40/)
  assert.match(html, /3학년 1반.*ttboard-class-short">3-1/s)
  const all = render({ participantBoard: true, initialFilter: { teacher: '', group: '' } }, fixture)
  assert.match(all, /화요일 합반.*09:42:10 종료/s)
  assert.equal((all.match(/class="ttboard-lesson /g) ?? []).length, 4)
  assert.equal(JSON.stringify(fixture), snapshot)
})
check('교사 표는 평소 시각을 숨기고 합반과 자유 학급명을 축약하지 않는다', () => {
  const fixture = publishedFixture()
  fixture.view.lessons[0].groupNames = ['1학년 2반', '3학년 1반']
  fixture.view.lessons[2].groupNames = ['1학년 2반 방과후']
  const html = render({ participantBoard: true, initialLessonId: 'first' }, fixture)
  assert.match(html, /1학년 2반 · 3학년 1반/)
  assert.match(html, /1학년 2반 방과후/)
  assert.doesNotMatch(html, /09:00|09:45|class="ttboard-class-short"|시작 시각으로 정렬/)
})
console.log(`시간표 조회 사용성 검사: ${count}개 통과`)
