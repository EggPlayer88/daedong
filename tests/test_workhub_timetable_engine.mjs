import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
import { mixedBrowserWeek, syntheticBrowserWeek } from './helpers/timetable-browser-week.mjs'
import { makeQualitySchool } from './helpers/timetable-quality-fixtures.mjs'
const m = await loadBrowserModule(`export * from '../packages/timetable/src/validate';export * from '../packages/timetable/src/solver';export * from '../packages/timetable/src/balanced';export * from '../packages/timetable/src/browser-spread';export * from '../packages/timetable/src/browser-exchange';export * from '../packages/timetable/src/browser-portfolio';export * from '../packages/timetable/src/browser-search';`)
let count = 0
function check(name, fn) { fn(); count++; console.log('  ✓ ' + name) }
const clone = structuredClone
function basis() {
  return { schemaVersion: 1, id: 'basis-1', revision: 1, schoolId: 'school-1', termId: 'term-1', sourceFingerprint: 'a'.repeat(64), schoolLevel: 'middle', unsupportedFeatures: [],
    resources: [{ id: 't1', kind: 'teacher', label: '교사', capacity: 1 }, { id: 'c1', kind: 'class', label: '학급', capacity: 1 }],
    slots: [{ id: 's1', day: 1, label: '월 1', startMinute: 540, endMinute: 585, periods: 1 }, { id: 's2', day: 1, label: '월 2', startMinute: 585, endMinute: 630, periods: 1 }],
    lessons: [{ id: 'l1', courseId: 'course1', label: '국어', periods: 1, resourceIds: ['t1', 'c1'], allowedSlotIds: ['s1', 's2'] }, { id: 'l2', courseId: 'course2', label: '수학', periods: 1, resourceIds: ['t1', 'c1'], allowedSlotIds: ['s1', 's2'] }],
    courseLoads: [{ courseId: 'course1', periods: 1 }, { courseId: 'course2', periods: 1 }], fixed: [], unavailable: [], preferences: [] }
}
const options = { maxMs: 5000, maxNodes: 50000 }
const ok = b => { const r = m.solveTimetable(b, options); assert.equal(r.status, 'feasible', JSON.stringify(r)); assert.equal(m.validatePlacements(b, r.placements).valid, true); return r }
check('두 수강 집단을 겸한 수업도 자원 배열을 뒤집으면 같은 교환과 공강을 얻는다', () => {
  const b = basis()
  b.resources = Object.entries({ X:'teacher', Y:'teacher', Z:'teacher', G1:'student_group', G2:'student_group', G3:'class', R:'room' })
    .map(([id, kind]) => ({ id, kind, label:id, capacity:1 }))
  b.slots = Array.from({length:5}, (_,i) => ({id:'s'+(i+1), label:(i+1)+'교시', day:i===4?2:1, startMinute:540+50*i, endMinute:585+50*i, periods:1}))
  b.lessons = Object.entries({a:['X','G1','G2'], b:['Y','G1','R'], c:['Z','G2','R'], d:['X','G3']})
    .map(([id, resourceIds]) => ({id, resourceIds, courseId:id, label:id, periods:1,
      allowedSlotIds:id==='d'?['s4','s5']:id==='c'?['s1','s3','s4']:['s1','s2','s3']}))
  b.courseLoads = b.lessons.map(({courseId})=>({courseId,periods:1}))
  b.fixed = [{lessonId:'d',slotId:'s4'}]
  const result = ok(b)
  assert.deepEqual(result.placements.map(p => p.slotId), ['s2','s1','s3','s4'])
  for (const lesson of b.lessons) lesson.resourceIds.reverse()
  b.resources.reverse()
  assert.deepEqual(ok(b).placements, result.placements)
})
check('고정 수업의 허용 교시와 공동 교사가 많으면 추가 평가 없이 검증한 첫 안을 유지한다', () => {
  const b = basis()
  b.slots = Array.from({length:600}, (_,i) => ({...b.slots[i%2],id:'s'+(i+1),day:i===599?2:1}))
  for (let i=0; i<500; i++) {
    b.resources.push({id:'extra'+i, label:'협력'+i, kind:'teacher', capacity:1})
    b.lessons[0].resourceIds.push('extra'+i)
  }
  b.lessons[0].allowedSlotIds = b.slots.map(s => s.id)
  b.lessons[1].allowedSlotIds.push('s600')
  b.fixed = [{lessonId:'l1',slotId:'s1'}]
  assert.equal(m.withinBrowserQualityBudget(b), false)
  assert.equal(ok(b).stats.nodes, 2)
})
const invalid = (b, code) => { const r = m.validateBasis(b); assert.equal(r.valid, false); assert.ok(r.issues.some(x => x.code === code), JSON.stringify(r)); assert.equal(m.solveTimetable(b, options).status, 'invalid') }
// 슬롯 이름이나 블록 길이가 달라도 같은 분에 실제로 쓰는 자원 수를 독립 계산한다.
function verifySchoolWeek(b, result, { penalty, preference }) {
  assert.equal(result.status, 'feasible', b.id)
  assert.ok(result.stats.nodes <= options.maxNodes, b.id)
  assert.equal(m.validateSolveResult(b, result), true)
  const slots = new Map(b.slots.map(s => [s.id, s]))
  const assignments = new Map(result.placements.map(p => [p.lessonId, p.slotId]))
  const capacity = new Map(b.resources.map(r => [r.id, r.capacity]))
  const occupied = new Map(), hours = new Map()
  assert.equal(result.placements.length, b.lessons.length)
  assert.equal(assignments.size, b.lessons.length)
  for (const f of b.fixed) assert.equal(assignments.get(f.lessonId), f.slotId, f.lessonId)
  for (const lesson of b.lessons) {
    const slot = slots.get(assignments.get(lesson.id))
    assert.ok(slot && lesson.allowedSlotIds.includes(slot.id), lesson.id)
    assert.equal(slot.periods, lesson.periods, lesson.id)
    hours.set(lesson.courseId, (hours.get(lesson.courseId) ?? 0) + slot.periods)
    for (const id of lesson.resourceIds) {
      const key = id + '/' + slot.day
      if (!occupied.has(key)) occupied.set(key, new Uint16Array(24 * 60))
      const row = occupied.get(key)
      for (let t = slot.startMinute; t < slot.endMinute; t++) assert.ok(++row[t] <= capacity.get(id), key)
    }
  }
  for (const u of b.unavailable) {
    const row = occupied.get(u.resourceId + '/' + u.day)
    if (row) assert.ok(row.subarray(u.startMinute, u.endMinute).every(n => !n), u.resourceId)
  }
  for (const load of b.courseLoads) assert.equal(hours.get(load.courseId), load.periods, load.courseId)
  const score = b.preferences.reduce((sum, p) => sum + (assignments.get(p.lessonId) === p.slotId ? p.weight : 0), 0)
  assert.equal(result.score, score)
  assert.ok(score <= preference, b.id + ' 선호 벌점 ' + score)
  const quality = m.evaluateBalancedQuality(b, result.placements)
  if (penalty !== null) assert.ok(quality.totalPenalty <= penalty, b.id + ' 균형 벌점 ' + quality.totalPenalty)
}
check('모든 수업을 시수에 맞게 배치하고 독립 검증을 통과한다', () => { const b = basis(), original = clone(b), r = ok(b); assert.equal(r.placements.length, 2); assert.equal(r.optimal, false); assert.equal(r.stats.exhausted, false); assert.deepEqual(b, original) })
check('22명·9학급 주 288교시에서 선호·고정·협력교사·공용실을 지키고 첫 유효안보다 분산한다', () => {
  const b = syntheticBrowserWeek(), original = clone(b)
  const initial = m.solveTimetable(b, { ...options, maxNodes: b.lessons.length })
  const chosen = ok(b)
  for (const r of [initial, chosen]) {
    assert.equal(m.validateSolveResult(b, r), true)
    assert.equal(r.placements.length, 288)
    const actual = new Map(r.placements.map(p => [p.lessonId, p.slotId])), occupied = new Set()
    for (const p of b.fixed) assert.equal(actual.get(p.lessonId), p.slotId)
    for (const lesson of b.lessons) for (const id of lesson.resourceIds) {
      const cell = id + ':' + actual.get(lesson.id)
      assert.ok(!occupied.has(cell), cell)
      occupied.add(cell)
    }
  }
  const before = m.evaluateBalancedQuality(b, initial.placements), after = m.evaluateBalancedQuality(b, chosen.placements)
  assert.ok(after.totalPenalty < before.totalPenalty)
  assert.ok(after.preferencePenalty <= before.preferencePenalty)
  assert.ok(after.teacherGapMinutes <= before.teacherGapMinutes)
  assert.ok(after.courseDailyPairs < before.courseDailyPairs)
  assert.ok(after.teacherDailyExcess < before.teacherDailyExcess)
  verifySchoolWeek(b, chosen, { penalty: 5744, preference: 0 })
  assert.ok(after.totalPenalty < 5744 && after.courseDailyPairs < 30)
  assert.ok(after.courseAdjacency <= 158 && after.teacherGapMinutes <= 1800)
  const times = new Map(chosen.placements.map(p => [p.lessonId, b.slots.findIndex(s => s.id === p.slotId)]))
  const calendar = id => b.lessons.filter(l => l.resourceIds.includes(id) || l.courseId === id).map(l => times.get(l.id))
  const days = indices => [1,2,3,4,5].map(day => indices.filter(i => b.slots[i].day === day).sort((a,b) => a-b))
  for (const c of b.courseLoads) assert.ok(days(calendar(c.courseId)).every(day => day.length < 4), c.courseId)
  // #196 각 교사의 공강 교시·최대 연속·하루 최대·요일 편차·일별 초과 제곱합을 개별 대조한다.
  const limits = [
    [2,5,5,1,0],[0,3,3,1,0],[5,3,3,1,0],[2,3,3,1,0],[0,3,3,1,0],[1,3,3,1,0],[1,3,3,1,0],
    [3,5,5,1,0],[2,3,3,2,0],[2,3,3,1,0],[0,3,3,1,0],[1,3,3,1,0],[0,3,3,1,0],[4,3,5,4,5],
    [5,5,5,1,0],[2,3,3,2,0],[1,3,3,1,0],[1,3,3,1,0],[1,3,3,1,0],[1,3,3,2,0],[2,3,4,3,1],[4,2,2,1,0],
  ]
  for (const [i,limit] of limits.entries()) {
    const indices = calendar('t'+i), rows = days(indices), target = Math.ceil(indices.length / rows.length)
    const hours = rows.map(day => day.length), max = Math.max(...hours)
    let peak = 0, gaps = 0
    for (const day of rows) {
      if (!day.length) continue
      gaps += day.at(-1) - day[0] + 1 - day.length
      let run = 0
      for (const [j,slot] of day.entries()) {
        run = slot === day[j-1]+1 ? run+1 : 1
        peak = Math.max(peak,run)
      }
    }
    const actual = [gaps,peak,max,max-Math.min(...hours),hours.reduce((sum,n)=>sum+Math.max(0,n-target)**2,0)]
    assert.ok(actual.every((n,j)=>n<=limit[j]), '교사 '+i+' '+actual+' / '+limit)
  }
  assert.deepEqual(b, original)
})
check('주당 만남과 가능한 요일에 따라 피할 수 있는 이웃 요일만 구분한다', () => {
  const pattern = (...days) => m.coursePattern(days.map(day=>({day})), 0b11111)
  assert.ok(pattern(1,2).spacing > pattern(1,2,4).spacing)
  assert.equal(pattern(1,3,5).spacing,0)
  assert.equal(pattern(1,2,4,5).spacing,0)
  assert.equal(pattern(1,2,3,4).spacing,2)
  assert.equal(pattern(1,2,3,4,5).spacing,0)
  assert.equal(pattern(1,1,1,2).heavy,1)
  assert.equal(m.coursePattern([{day:1,periods:2},{day:2,periods:1}],0b11).spacing,0)
  assert.equal(m.coursePattern([{day:1},{day:7}],0b1000001).adjacent,0)
  assert.equal(m.coursePattern([{day:1},{day:2},{day:6}],0b100011).spacing,0)
})
check('2·3회 강좌의 이웃 수업을 마지막 한 번의 맞교환으로 줄이고 고정·선호를 보호한다', () => {
  const b = basis()
  b.slots = Array.from({length:5},(_,i)=>({...b.slots[0],id:'s'+(i+1),day:i+1}))
  b.lessons = ['a','a','b','b','b'].map((courseId,i)=>({...b.lessons[0],courseId,id:'l'+(i+1),allowedSlotIds:['s1','s2','s3','s4','s5']}))
  b.courseLoads = [{courseId:'a',periods:2},{courseId:'b',periods:3}]
  b.fixed = [2,3,5].map(i=>({lessonId:'l'+i,slotId:'s'+i}))
  const solve = n => m.solveTimetable(b,{...options,maxNodes:n})
  const initial=solve(10), improved=solve(11)
  assert.equal(m.evaluateBalancedQuality(b,initial.placements).courseAdjacency,3)
  assert.equal(improved.stats.nodes,11)
  assert.equal(m.evaluateBalancedQuality(b,improved.placements).courseAdjacency,0)
  assert.equal(m.validateSolveResult(b,improved),true)
  b.preferences=[{lessonId:'l1',slotId:'s4',weight:1}]
  assert.deepEqual(ok(b).placements,initial.placements)
  b.preferences=[]
  b.fixed.push({lessonId:'l1',slotId:'s1'})
  assert.deepEqual(ok(b).placements,initial.placements)
})
check('단일 교시가 없는 묶음 시간이 끼면 교사 공강과 연속을 추정하지 않는다', () => {
  const b=basis()
  const [first,last]=b.slots
  last.startMinute=720;last.endMinute=765
  const grid=m.teachingGrid([first,last,{...first,id:'block',periods:2,startMinute:600,endMinute:710}])
  assert.equal(m.teacherLoad('t1',[first,last],grid,m.balancedContext(b)),null)
})
// #196의 동일 입력과 기존 균형 벌점으로 대조한다. 회전 2는 이전 엔진이 5만 회 한도에서 중단됐다.
const mixedPenalties = [4940, 5291, null, 4918, 5472, 4886]
for (const [rotation, penalty] of mixedPenalties.entries()) {
  check('주 2~5회 혼합 9학급의 고정·공동교사·실험실·시수·선호·품질을 지킨다 · 순서 ' + rotation, () => {
    const b = mixedBrowserWeek(rotation), original = clone(b)
    assert.equal(b.lessons.length, 288)
    assert.equal(b.fixed.length, 9)
    for (const id of ['lab', 't21']) assert.equal(b.lessons.filter(l => l.resourceIds.includes(id)).length, 9)
    if (penalty === null) {
      const interrupted = m.solveTimetable(b, { ...options, maxNodes: b.lessons.length - 1 })
      assert.equal(interrupted.status, 'unknown')
      assert.equal(interrupted.stats.exhausted, false)
      assert.ok(interrupted.stats.nodes < b.lessons.length)
      assert.equal(interrupted.issues[0].code, 'SEARCH_LIMIT')
      assert.deepEqual(interrupted.placements, [])
      assert.deepEqual(b, original)
    }
    verifySchoolWeek(b, m.solveTimetable(b, options), { penalty, preference: rotation === 4 ? 3 : 0 })
    assert.deepEqual(b, original)
  })
}
check('3·6학급의 공동 수업, 학생 집단, 실험실 수용량과 2교시 블록을 부분 동결 전후에 지킨다', () => {
  for (const [classes, full, partial] of [[3, [1810, 2], [1966, 38]], [6, [4468, 7], [4463, 86]]]) {
    const { basis: b, witness } = makeQualitySchool({ classes, complex: true })
    verifySchoolWeek(b, m.solveTimetable(b, options), { penalty: full[0], preference: full[1] })
    const fixed = new Set(b.fixed.map(f => f.lessonId))
    b.fixed.push(...witness.filter((p, i) => i % 5 !== 0 && !fixed.has(p.lessonId)))
    const original = clone(b)
    verifySchoolWeek(b, m.solveTimetable(b, options), { penalty: partial[0], preference: partial[1] })
    assert.deepEqual(b, original)
  }
})
check('교시 이름이 달라도 실제 시각이 겹치면 교사 중복을 거절한다', () => { const b = basis(); b.slots[1].startMinute = 560; b.fixed = [{ lessonId: 'l1', slotId: 's1' }, { lessonId: 'l2', slotId: 's2' }]; const r = m.solveTimetable(b, options); assert.equal(r.status, 'infeasible'); assert.equal(r.stats.exhausted, true); assert.ok(m.validatePlacements(b, b.fixed).issues.some(i => i.code === 'RESOURCE_COLLISION')) })
check('실제 종료와 시작이 같은 경계는 서로 겹치지 않는다', () => { const b = basis(); b.fixed = [{ lessonId: 'l1', slotId: 's1' }, { lessonId: 'l2', slotId: 's2' }]; ok(b); assert.equal(m.overlaps(b.slots[0], b.slots[1]), false) })
check('날짜별 교시 수가 다른 초등 학급도 명시한 활동만 배치한다', () => { const b = basis(); b.schoolLevel = 'primary'; b.resources.push({ id: 'c2', kind: 'class', label: '저학년', capacity: 1 }, { id: 't2', kind: 'teacher', label: '담임2', capacity: 1 }); b.lessons.push({ id: 'l3', courseId: 'course3', label: '저학년 통합', periods: 1, resourceIds: ['t2', 'c2'], allowedSlotIds: ['s1'] }); b.courseLoads.push({ courseId: 'course3', periods: 1 }); const r = ok(b); assert.equal(r.placements.filter(p => p.lessonId === 'l3').length, 1) })
check('학생 수강이 겹치는 선택과목은 학급과 교사가 달라도 충돌한다', () => { const b = basis(); b.schoolLevel = 'high'; b.resources.push({ id: 't2', kind: 'teacher', label: '교사2', capacity: 1 }, { id: 'g', kind: 'student_group', label: '공통 수강 집단', capacity: 1 }); b.lessons[0].resourceIds = ['t1', 'g']; b.lessons[1].resourceIds = ['t2', 'g']; b.lessons.forEach(l => l.allowedSlotIds = ['s1']); assert.equal(m.solveTimetable(b, options).status, 'infeasible') })
check('교사 공동수업은 참여 교사를 모두 점유한다', () => { const b = basis(); b.resources.push({ id: 't2', kind: 'teacher', label: '공동교사', capacity: 1 }, { id: 'c2', kind: 'class', label: '다른반', capacity: 1 }); b.lessons[0].resourceIds.push('t2'); b.lessons[1].resourceIds = ['t2', 'c2']; b.lessons.forEach(l => l.allowedSlotIds = ['s1']); assert.equal(m.solveTimetable(b, options).status, 'infeasible') })
check('수용량 자원은 단순 겹침 개수가 아니라 같은 순간의 사용량으로 검사한다', () => { const b = basis(); b.resources = [{ id: 'room', kind: 'room', label: '체육관', capacity: 2 }]; b.slots = [{ id: 'a', day: 1, label: '전반', startMinute: 540, endMinute: 585, periods: 1 }, { id: 'b', day: 1, label: '후반', startMinute: 585, endMinute: 630, periods: 1 }, { id: 'ab', day: 1, label: '연속', startMinute: 540, endMinute: 630, periods: 2 }]; b.lessons = []; b.courseLoads = []; for (let i = 0; i < 3; i++) { const periods = i === 2 ? 2 : 1; b.resources.push({ id: 't' + i, kind: 'teacher', label: '교사' + i, capacity: 1 }, { id: 'c' + i, kind: 'class', label: '학급' + i, capacity: 1 }); b.lessons.push({ id: 'l' + i, courseId: 'course' + i, label: '수업' + i, periods, resourceIds: ['room', 't' + i, 'c' + i], allowedSlotIds: [b.slots[i].id] }); b.courseLoads.push({ courseId: 'course' + i, periods }) }; ok(b); b.resources[0].capacity = 1; assert.equal(m.solveTimetable(b, options).status, 'infeasible') })
check('장비·실습실 자원의 수용 한도도 초과할 수 없다', () => { for (const kind of ['room', 'equipment']) { const b = basis(); b.resources.push({ id: 'r', kind, label: '공유', capacity: 1 }, { id: 't2', kind: 'teacher', label: '교사2', capacity: 1 }, { id: 'c2', kind: 'class', label: '학급2', capacity: 1 }); b.lessons[0].resourceIds.push('r'); b.lessons[1].resourceIds = ['t2', 'c2', 'r']; b.lessons.forEach(l => l.allowedSlotIds = ['s1']); assert.equal(m.solveTimetable(b, options).status, 'infeasible'); b.resources.find(r => r.id === 'r').capacity = 2; ok(b) } })
check('고정 시간과 출근 불가 시간이 겹치면 그 수업의 원인을 알려준다', () => { const b = basis(); b.fixed = [{ lessonId: 'l1', slotId: 's1' }]; b.unavailable = [{ resourceId: 't1', day: 1, startMinute: 540, endMinute: 550 }]; const r = m.solveTimetable(b, options); assert.equal(r.status, 'infeasible'); assert.equal(r.issues[0].code, 'NO_LEGAL_SLOT'); assert.match(r.issues[0].message, /국어/) })
check('공용 실험실·협력교사를 중복 고정하면 실제로 겹친 자원과 교시를 밝힌다', () => {
  for (const [id,label] of [['lab','공용 실험실'],['t21','교사 22']]) {
    const b = syntheticBrowserWeek()
    for (const lesson of b.lessons.filter(l => l.resourceIds.includes(id)).slice(0,2)) b.fixed.push({lessonId:lesson.id, slotId:'s4'})
    const r = m.solveTimetable(b)
    assert.equal(r.status, 'infeasible')
    assert.equal(m.validateSolveResult(b,r), true)
    assert.equal(r.placements.length,0)
    assert.ok(r.issues[0].message.includes(label))
    assert.ok(r.issues[0].message.includes(id === 'lab' ? '교사 4' : '교사 8'))
    assert.match(r.issues[0].message,/월 5교시/)
  }
})
check('불가 시간의 종료 경계는 다음 수업을 막지 않는다', () => { const b = basis(); b.unavailable = [{ resourceId: 't1', day: 1, startMinute: 500, endMinute: 540 }]; ok(b) })
check('미지원 조건은 누락하지 않고 편성을 중지한다', () => { const b = basis(); b.unsupportedFeatures = ['격주 순환']; assert.equal(m.validateBasis(b).valid, true); assert.equal(m.validatePlacements(b, []).valid, false); const r = m.solveTimetable(b, options); assert.equal(r.status, 'unsupported'); assert.equal(r.placements.length, 0) })
check('시간·탐색 횟수 한도는 불가능과 구별한 unknown이다', () => { const r = m.solveTimetable(basis(), { maxMs: 5000, maxNodes: 1 }); assert.equal(r.status, 'unknown'); assert.equal(r.stats.exhausted, false); assert.equal(r.placements.length, 0); assert.equal(r.stats.nodes, 1) })
check('완전탐색으로 실패한 경우만 exhausted를 표시한다', () => { const b = basis(); b.lessons.forEach(l => l.allowedSlotIds = ['s1']); const r = m.solveTimetable(b, options); assert.equal(r.status, 'infeasible'); assert.equal(r.stats.exhausted, true); assert.equal(r.optimal, false) })
check('편성 한도 값과 숨겨진 옵션은 엄격히 검사한다', () => { for (const value of [null, [], { maxMs: 0 }, { maxMs: NaN }, { maxMs: Infinity }, { maxMs: 10001 }, { maxNodes: 0 }, { maxNodes: 1.2 }, { maxNodes: 500001 }, { relaxHard: true }]) assert.equal(m.solveTimetable(basis(), value).status, 'invalid') })
check('배열·숫자·참조·중복·미지정 항목을 조용히 통과시키지 않는다', () => {
  for (const [edit, code] of [[b => b.lessons = null, 'INVALID_ARRAY'], [b => b.lessons[0].periods = '1', 'INVALID_NUMBER'], [b => b.lessons[0].resourceIds.push('missing'), 'UNKNOWN_RESOURCE'], [b => b.slots.push(clone(b.slots[0])), 'DUPLICATE_ID'], [b => b.lessons[0].allowedSlotIds = ['missing'], 'UNKNOWN_SLOT'], [b => b.lessons[0].resourceIds = ['c1'], 'MISSING_TEACHER'], [b => b.lessons[0].resourceIds = ['t1'], 'MISSING_STUDENTS'], [b => b.schoolLevel = 'college', 'INVALID_SCHOOL_LEVEL'], [b => delete b.unavailable, 'MISSING_FIELD'], [b => b.hiddenHardConstraint = true, 'UNKNOWN_FIELD']]) { const b = basis(); edit(b); invalid(b, code) }
})
check('모든 식별자·참조는 RPC와 같은 영문·숫자·밑줄·하이픈 1~100자다', () => {
  const edits = [b => b.id = '기초판', b => b.schoolId = 's:1', b => b.termId = 'a'.repeat(101), b => b.resources[0].id = '교사', b => b.slots[0].id = '월:1', b => b.lessons[0].id = ' l1', b => b.lessons[0].courseId = '수업', b => b.lessons[0].resourceIds = ['t:1', 'c1'], b => b.lessons[0].allowedSlotIds = ['월1'], b => b.courseLoads[0].courseId = 1, b => b.fixed = [{ lessonId: 'l:1', slotId: 's1' }], b => b.fixed = [{ lessonId: 'l1', slotId: 's:1' }], b => b.preferences = [{ lessonId: 'l1', slotId: '시간', weight: 1 }], b => b.unavailable = [{ resourceId: 't 1', day: 1, startMinute: 1, endMinute: 2 }]]
  for (const edit of edits) { const b = basis(); edit(b); invalid(b, 'INVALID_ID') }
  for (const id of ['', 'a'.repeat(101), null, 123, 'x/y', 'a.b']) { const b = basis(); b.id = id; invalid(b, 'INVALID_ID') }
  const b = basis(); b.id = 'a'.repeat(100); b.schoolId = 'cc8e15fe-a9d7-468a-b7b7-bc1577048f0c'; b.termId = 'term_2026-1'; assert.equal(m.validateBasis(b).valid, true); ok(b)
})
check('표시 이름과 미지원 조건 설명에는 한국어와 문장 기호를 유지한다', () => {
  const b = basis(); b.resources[0].label = '김교사: 공동 수업'; b.slots[0].label = '월요일 1교시'; b.lessons[0].label = '국어·생활 속 읽기'; assert.equal(m.validateBasis(b).valid, true); ok(b)
  b.unsupportedFeatures = ['격주 운영: 홀수 주와 짝수 주']; assert.equal(m.validateBasis(b).valid, true); assert.equal(m.solveTimetable(b, options).status, 'unsupported')
})
check('기준 시수와 블록 시수를 검증하고 합계 불일치를 차단한다', () => { const b = basis(); b.courseLoads[0].periods = 2; invalid(b, 'COURSE_LOAD_MISMATCH'); const b2 = basis(); b2.slots[0].periods = 2; invalid(b2, 'BLOCK_PERIODS_MISMATCH') })
check('교사·학급·학생집단의 동시 수용량을 늘려 충돌을 우회하지 못한다', () => { for (const kind of ['teacher', 'class', 'student_group']) { const b = basis(); b.resources[0].kind = kind; b.resources[0].capacity = 2; invalid(b, 'IDENTITY_CAPACITY') } })
check('중복 고정·선호와 허용되지 않은 고정 시간은 거부한다', () => { const b = basis(); b.fixed = [{ lessonId: 'l1', slotId: 's1' }, { lessonId: 'l1', slotId: 's2' }]; invalid(b, 'DUPLICATE_FIXED'); const c = basis(); c.preferences = [{ lessonId: 'l1', slotId: 's1', weight: 1 }, { lessonId: 'l1', slotId: 's1', weight: 2 }]; invalid(c, 'DUPLICATE_PREFERENCE'); const d = basis(); d.lessons[0].allowedSlotIds = ['s1']; d.fixed = [{ lessonId: 'l1', slotId: 's2' }]; invalid(d, 'SLOT_NOT_ALLOWED') })
check('변조한 후보의 누락·중복·알 수 없는 필드·고정 위반을 재검사한다', () => { const b = basis(), r = ok(b); for (const p of [r.placements.slice(0, 1), [...r.placements, r.placements[0]], [{ ...r.placements[0], teacherId: 'other' }, r.placements[1]], [{ lessonId: 'missing', slotId: 's1' }, r.placements[1]], null]) assert.equal(m.validatePlacements(b, p).valid, false); b.fixed = [{ lessonId: r.placements[0].lessonId, slotId: r.placements[0].slotId === 's1' ? 's2' : 's1' }]; assert.ok(m.validatePlacements(b, r.placements).issues.some(i => i.code === 'FIXED_VIOLATION')) })
check('선호 벌점은 경로 순서와 점수에 반영되며 하드 조건을 완화하지 않는다', () => { const b = basis(); b.preferences = [{ lessonId: 'l1', slotId: 's1', weight: 7 }]; const r = ok(b); assert.equal(r.placements.find(p => p.lessonId === 'l1').slotId, 's2'); assert.equal(r.score, 0); b.fixed = [{ lessonId: 'l1', slotId: 's1' }]; assert.equal(ok(b).score, 7) })
check('입력 배열 순서가 바뀌어도 같은 첫 후보를 반환한다', () => { const b = basis(), first = ok(b), shuffled = clone(b); for (const name of ['resources', 'slots', 'lessons', 'courseLoads']) shuffled[name].reverse(); shuffled.lessons.forEach(l => { l.allowedSlotIds.reverse(); l.resourceIds.reverse() }); assert.deepEqual(ok(shuffled).placements, first.placements) })
check('작업자 응답은 상태·완전탐색·점수·문제 형식과 후보를 다시 검증한다', () => {
  const b = basis(), r = ok(b); assert.equal(m.validateSolveResult(b, r), true)
  for (const patch of [{ status: 'done' }, { optimal: true }, { score: 99 }, { issues: null }, { stats: { ...r.stats, nodes: -1 } }, { stats: { ...r.stats, elapsedMs: Infinity } }, { stats: { ...r.stats, exhausted: true } }, { extra: true }, { placements: [] }]) assert.equal(m.validateSolveResult(b, { ...r, ...patch }), false)
  const unknown = m.solveTimetable(b, { maxNodes: 1, maxMs: 5000 }); assert.equal(m.validateSolveResult(b, unknown), true); assert.equal(m.validateSolveResult(b, { ...unknown, status: 'infeasible' }), false)
  b.lessons.forEach(l => l.allowedSlotIds = ['s1']); const impossible = m.solveTimetable(b, options); assert.equal(m.validateSolveResult(b, impossible), true); assert.equal(m.validateSolveResult(b, { ...impossible, issues: [{ code: 'X', message: {}, path: '' }] }), false)
  b.unsupportedFeatures = ['격주']; assert.equal(m.validateSolveResult(b, m.solveTimetable(b, options)), true)
})
// 독립 완전열거 오라클: 엔진의 검사 함수나 점유 코드를 호출하지 않고 분 단위로 집계한다.
function oracleValid(b, placements) {
  const assignments = new Map(placements.map(p => [p.lessonId, b.slots.find(s => s.id === p.slotId)]))
  for (const l of b.lessons) {
    const s = assignments.get(l.id)
    if (!s || !l.allowedSlotIds.includes(s.id) || s.periods !== l.periods || b.fixed.some(f => f.lessonId === l.id && f.slotId !== s.id)) return false
    for (const u of b.unavailable) if (l.resourceIds.includes(u.resourceId) && s.day === u.day) for (let t = s.startMinute; t < s.endMinute; t++) if (t >= u.startMinute && t < u.endMinute) return false
  }
  for (const r of b.resources) for (let day = 1; day <= 3; day++) for (let t = 0; t < 20; t++) {
    let n = 0
    for (const l of b.lessons) { const s = assignments.get(l.id); if (l.resourceIds.includes(r.id) && s.day === day && s.startMinute <= t && t < s.endMinute) n++ }
    if (n > r.capacity) return false
  }
  return true
}
check('브라우저 전체 편성은 검증한 시간표만 반환하고 학생 시간표가 같은 복제본을 거부한다', () => {
  const b = basis()
  b.slots[1].day = 2
  const before = clone(b)
  const checkpoints = []
  const {result, alternatives} = m.solveBrowserPortfolio(b, x => checkpoints.push(x), 71)
  assert.ok(m.validateSolveResult(b, result))
  assert.ok(checkpoints.length)
  for (const x of checkpoints) assert.ok(m.validateSolveResult(b, x.result))
  assert.deepEqual(b, before)
  const a = result.placements, other = a.map(p => ({...p, slotId:p.slotId==='s1'?'s2':'s1'}))
  assert.equal(m.readBrowserCandidates(b, a, [other]).length, 2)
  assert.equal(m.readBrowserCandidates(b, a, [[...a].reverse()]), null)
  assert.equal(m.readBrowserCandidates(b, a, [other, a]), null)
  assert.equal(m.readBrowserCandidates(b, a, [other, other, other]), null)
  assert.equal(m.readBrowserCandidates(b, a, [other.slice(1)]), null)
  assert.ok(m.readBrowserCandidates(b, a, alternatives))
  b.fixed = [a[0]]
  assert.equal(m.readBrowserCandidates(b, a, [other]), null)
  b.fixed = a
  assert.deepEqual(m.solveBrowserPortfolio(b).alternatives, [])
  b.unavailable = [{resourceId:'t1', day:1, startMinute:540, endMinute:585}]
  assert.equal(m.solveBrowserPortfolio(b).result.status, 'infeasible')
})
check('다른 수업 ID, 같은 강좌 순번 맞교환, 같은 날만 바꾼 안, 과도한 선호 손실은 세 안으로 세지 않는다', () => {
  const b = basis()
  const a = ok(b).placements, swapped = a.map(p => ({...p, slotId:p.slotId==='s1'?'s2':'s1'}))
  assert.equal(m.readBrowserCandidates(b,a,[swapped]),null)
  b.slots[1].day=2
  b.preferences=[{...swapped[0],weight:999}]
  assert.equal(m.readBrowserCandidates(b,a,[swapped]),null)
  b.preferences=[]
  b.lessons[1].courseId='course1'
  b.courseLoads=[{courseId:'course1',periods:2}]
  assert.equal(m.readBrowserCandidates(b,a,[swapped]),null)
  b.slots.push({...b.slots[0],id:'same'})
  assert.equal(m.prepareExchange(b),null)
  assert.equal(m.solveBrowserPortfolio(b).alternatives,undefined)
})
check('같은 교과를 다른 강좌와 교사가 나눠 맡아도 회차 순서만 바꾼 안은 제외한다', () => {
  const b = basis()
  b.slots[1].day = 2
  b.resources.push({ id:'t2', kind:'teacher', label:'두 번째 교사', capacity:1 })
  b.lessons[1].resourceIds[0] = 't2'
  b.lessons[0].label = '국어 1회'
  b.lessons[1].label = '국어 2회'
  const a = ok(b).placements, other = a.map(p => ({...p, slotId:p.slotId==='s1'?'s2':'s1'}))
  assert.ok(m.validatePlacements(b,other).valid)
  assert.equal(m.readBrowserCandidates(b,a,[other]),null)
})
check('주제선택 내부 순환만으로 학생의 과목·요일이 달라졌다고 세지 않는다', () => {
  const b = basis()
  b.slots[1].day = 2
  b.resources.push({ id:'t2', kind:'teacher', label:'다른 담당', capacity:1 })
  b.lessons[1].resourceIds[0] = 't2'
  const a = ok(b).placements, other = a.map(p => ({...p, slotId:p.slotId==='s1'?'s2':'s1'}))
  for (const [left, right] of [['국어(주제) 1회','수학(주제) 2회'], ['사회㈜','주제선택']]) {
    b.lessons[0].label = left
    b.lessons[1].label = right
    assert.ok(m.validatePlacements(b,other).valid)
    assert.equal(m.readBrowserCandidates(b,a,[other]),null)
  }
  b.lessons[0].label = '국어(독서)'
  b.lessons[1].label = '수학(독서)'
  assert.equal(m.readBrowserCandidates(b,a,[other]).length,2)
})
check('두 교시 묶음과 단일 교시가 겹친 날은 실제 세 교시 몰림으로 센다', () => {
  const b=basis()
  b.slots.push({...b.slots[0],id:'end',startMinute:640,endMinute:685},
    {...b.slots[0],id:'block',periods:2,endMinute:630})
  b.lessons[0].periods=2
  b.lessons[0].allowedSlotIds=['block']
  b.lessons[1].allowedSlotIds=['end']
  b.lessons[1].courseId='course1'
  b.courseLoads=[{courseId:'course1',periods:3}]
  const a=ok(b).placements
  const [r]=m.readBrowserCandidates(b,a,[])
  assert.equal(r.longest,3)
  assert.equal(r.triples,1)
  assert.equal(r.quality.courseDailyPairs,1)
})
check('고정·불가·원어민·교실·수업별 선호를 지키고 시간 소진 시 원안을 보존한다', () => {
  const b=syntheticBrowserWeek(), a=ok(b).placements, copy=clone(a)
  const ctx=m.prepareExchange(b)
  assert.ok(ctx)
  const review=m.browserReviewer(b)
  const first=review(a)
  let seed=91
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  for(const polish of [false,true]){
    assert.deepEqual(m.exchangeWeek(ctx,a,random,1000,0,polish),a)
    const next=m.exchangeWeek(ctx,a,random,30000,performance.now()+3000,polish,true)
    assert.ok(m.validatePlacements(b,next).valid)
    assert.deepEqual(a,copy)
    for(const p of b.preferences)if(!a.some(x=>x.lessonId===p.lessonId&&x.slotId===p.slotId)){
      assert.ok(!next.some(x=>x.lessonId===p.lessonId&&x.slotId===p.slotId))
    }
    if(polish)for(const [id,t] of review(next).teachers){
      assert.ok(t.gaps<=first.teachers.get(id).gaps&&t.runs<=first.teachers.get(id).runs)
    }
  }
  const fake=clone(first)
  fake.candidate.quality.totalPenalty--
  assert.ok(m.improvesWeek(first,fake))
  fake.teachers.values().next().value.gaps++
  assert.ok(!m.improvesWeek(first,fake))
  fake.teachers.values().next().value.gaps--
  fake.teachers.values().next().value.runs++
  assert.ok(!m.improvesWeek(first,fake))
})

function reliefFixture(morningOnly = false) {
  const b = basis()
  b.resources.push({id:'t2',kind:'teacher',label:'교사 2',capacity:1})
  const days = morningOnly ? [5] : [4, 3]
  b.slots = days.flatMap((size,d)=>Array.from({length:size},(_,j)=>{
    const startMinute=525+j*55+(j>=4?40:0)
    return {id:'d'+d+'p'+j,day:d+1,label:'교시 '+(j+1),periods:1,startMinute,endMinute:startMinute+45}
  }))
  b.lessons=b.slots.map((_,i)=>({id:'l'+i,courseId:'course'+i,label:'강좌 '+i,periods:1,
    resourceIds:['c1',i===b.slots.length-1?'t2':'t1'],allowedSlotIds:b.slots.map(s=>s.id)}))
  b.courseLoads=b.lessons.map(l=>({courseId:l.courseId,periods:1}))
  return {b,placements:b.lessons.map((l,i)=>({lessonId:l.id,slotId:b.slots[i].id}))}
}
check('오전 4연속을 점심 포함 4연속으로 바꾸면 동점도 허용하되 임의 동점은 채택하지 않는다',()=>{
  const {b,placements}=reliefFixture(true), review=m.browserReviewer(b), original=review(placements)
  assert.equal(original.candidate.morningRuns,1)
  assert.ok(!m.improvesWeek(original,clone(original)))
  const [reduced]=m.relieveCandidates(m.prepareExchange(b),[original],review,performance.now()+2000)
  assert.equal(reduced.candidate.morningRuns,0)
  assert.equal(reduced.candidate.runs,1)
  assert.deepEqual(reduced.candidate.quality,original.candidate.quality)
  assert.equal(original.candidate.morningRuns,1)
  assert.deepEqual(reduced.candidate.teacherRuns,[{id:'t1',runs:1,morningRuns:0}])
  for(const k of ['gaps','runs','morningRuns','heavyDays','excess','range','max','peak','minutes']){
    const worse=clone(reduced)
    worse.teachers.get('t2')[k]++
    assert.ok(!m.improvesWeek(original,worse),k)
  }
  const late=clone(b)
  late.slots.forEach(s=>{s.startMinute+=210;s.endMinute+=210})
  const later=m.browserReviewer(late)(placements)
  assert.equal(later.candidate.morningRuns,0)
  assert.equal(later.candidate.runs,1)
})
check('네 교시 연결 교환은 연속 수업과 요일 편차를 줄이고 중단·검증 실패·고정에서는 원안을 보존한다',()=>{
  const {b,placements}=reliefFixture(),rev=m.browserReviewer(b),ctx=m.prepareExchange(b)
  const original=rev(placements),before=clone(original)
  const [next]=m.relieveCandidates(ctx,[original],rev,performance.now()+2000)
  assert.equal(original.candidate.runs,1)
  assert.equal(next.candidate.runs,0)
  assert.equal(next.teachers.get('t1').range,0)
  assert.ok(m.validatePlacements(b,next.candidate.placements).valid)
  assert.ok(m.improvesWeek(original,next))
  assert.equal(m.relieveCandidates(ctx,[original],()=>assert.fail('시간 만료 후 재검사'),0)[0],original)
  let checked=0
  assert.equal(m.relieveCandidates(ctx,[original],()=>{checked++;return null},performance.now()+2000)[0],original)
  assert.ok(checked>0)
  assert.deepEqual(original,before)
  b.fixed=placements.slice(0,4)
  const fixed=m.browserReviewer(b)(placements)
  assert.equal(m.relieveCandidates(m.prepareExchange(b),[fixed],m.browserReviewer(b),performance.now()+2000)[0],fixed)
})
check('오전 4연속을 묶음 교시로 세고 빈 시간대와 수업 없는 요일을 안전하게 건너뛴다',()=>{
  const {b,placements}=reliefFixture(true)
  b.slots.push({...b.slots[0],id:'block',periods:2,endMinute:b.slots[1].endMinute})
  b.lessons[0].periods=2
  b.lessons[0].allowedSlotIds=['block']
  b.courseLoads[0].periods=2
  placements[0].slotId='block'
  for(const list of [b.lessons,b.courseLoads,placements])list.splice(1,1)
  for(const slot of b.slots)slot.day=3
  b.slots.push({id:'empty',day:5,label:'빈 교시',periods:1,startMinute:540,endMinute:585})
  const rev=m.browserReviewer(b),original=rev(placements)
  assert.equal(original.candidate.morningRuns,1)
  assert.equal(original.candidate.maxRuns,1)
  assert.equal(original.candidate.frequentTeachers,0)
  const [next]=m.relieveCandidates(m.prepareExchange(b),[original],rev,performance.now()+2000)
  assert.equal(next.candidate.placements[0].slotId,'block')
  assert.ok(m.validatePlacements(b,next.candidate.placements).valid)
})
let oracleCombinations = 0
function oracle(b, i = 0, acc = []) { if (i === b.lessons.length) { oracleCombinations++; return oracleValid(b, acc) }; let found = false; for (const id of b.lessons[i].allowedSlotIds) found = oracle(b, i + 1, [...acc, { lessonId: b.lessons[i].id, slotId: id }]) || found; return found }
check('고정 시드 96개 작은 문제를 모든 배치의 독립 오라클과 대조한다', () => {
  let seed = 71283; const random = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 13) % n }
  for (let n = 0; n < 96; n++) {
    const b = basis(); b.slots = Array.from({ length: 3 + random(2) }, (_, i) => ({ id: 's' + i, day: 1 + random(2), label: '시간' + i, startMinute: i * 3, endMinute: i * 3 + 4, periods: 1 }));
    b.resources.push({ id: 't2', kind: 'teacher', label: '교사2', capacity: 1 }, { id: 'c2', kind: 'class', label: '학급2', capacity: 1 }, { id: 'r', kind: 'equipment', label: '장비', capacity: 1 + random(2) });
    b.lessons = Array.from({ length: 3 + random(2) }, (_, i) => ({ id: 'l' + i, courseId: 'q' + i, label: '수업' + i, periods: 1, resourceIds: [random(2) ? 't1' : 't2', random(2) ? 'c1' : 'c2', 'r'], allowedSlotIds: b.slots.filter((_, j) => j === 0 || random(2)).map(s => s.id) })); b.courseLoads = b.lessons.map(l => ({ courseId: l.courseId, periods: 1 }));
    if (n % 3 === 0) b.fixed = [{ lessonId: 'l0', slotId: b.lessons[0].allowedSlotIds[0] }]; if (n % 4 === 0) b.unavailable = [{ resourceId: 't1', day: 1, startMinute: 3, endMinute: 6 }];
    const exists = oracle(b), r = m.solveTimetable(b, options); assert.equal(r.status, exists ? 'feasible' : 'infeasible', `case ${n}: ${JSON.stringify(b)}`); if (exists) assert.equal(oracleValid(b, r.placements), true); else assert.equal(r.stats.exhausted, true)
  }
})
console.log(`시간표 엔진 ${count}건 통과, 독립 완전열거 ${oracleCombinations}개 배치 대조`)
