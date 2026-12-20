import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { createAvailability, computeHours, simulateMakeup, makeupRows, replacementInput, simulateWeekly, optimizeMakeup } = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/availability'
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/makeup-plan'
  export * from '../apps/workhub/src/timetable/studio/optimizer'
`)
const date = '2026-12-16'
const pick = { date, className: '1-1', period: 1, from: '과학', to: '도덕' }
const otherPick = { ...pick, className: '1-2' }
const stamp = time => date + 'T' + time + '.000Z'
const named = id => ({ id, name: '동일한 이름' })
function addLesson(day, id, group, teacher, rooms, start='00:00:00', end='00:45:00', state='scheduled') {
  const time = { startsAt: stamp(start), endsAt: stamp(end) }
  day.lessons.push({ id, version: 1, label: '과학', time, teachers: [named(teacher)], state,
    groupNames: [named(group).name], roomNames: rooms.map(r => named(r).name), canRequest: false, allowedTargets: [] })
  day.references.push({ lessonId: id, version: 1, groups: [named(group)], rooms: rooms.map(named) })
}
function sample() {
  const plan = {
    id: 'published', termId: 'term', title: '검증용', from: '2026-09-01', until: '2027-01-01',
    teachers: ['a','b','c','d'].map(id => ({ ...named(id), kind: 'person' })),
    classes: [], courses: [], homerooms: [], lessons: [],
    slots: [{ id: 's', day: 3, period: 1, start: 540, end: 585 }, { id: 't', day: 4, period: 1, start: 540, end: 585 }],
  }
  const basis = {
    schemaVersion: 1, id: 'basis', revision: 1, schoolId: 'school', termId: 'term', sourceFingerprint: 'fixture',
    schoolLevel: 'middle', unsupportedFeatures: [], unavailable: [], preferences: [], fixed: [],
    resources: [{ id: 'room', kind: 'room', capacity: 1, label: '합성 실습실' }], lessons: [], courseLoads: [],
    slots: plan.slots.map(s => ({ id: s.id, day: s.day, label: '1교시', periods: 1, startMinute: s.start, endMinute: s.end })),
  }
  const day = {
    roster: { date, available: true, timeZone: 'Asia/Seoul', plans: [plan], myTeacherIds: [] },
    members: new Map(plan.teachers.map(t => [t.id, 'm' + t.id])), basis,
    complete: true, lessons: [], references: [], asOf: '2026-12-15T23:00:00.000Z',
  }
  for (const [n, donor, teacher] of [[1,'a','b'], [2,'c','d']]) {
    const group = 'official' + n, classId = 'local' + n
    plan.classes.push({ id: classId, grade: 1, number: n, name: n+'반', officialId: group })
    basis.resources.push({ id: group, kind: 'class', label: n+'반', capacity: 1 })
    for (const [subject, teacherId, slotId] of [['과학',donor,'s'], ['도덕',teacher,'t']]) {
      const id = 'course' + teacherId
      plan.courses.push({ id, name: subject, subject, teacherId, classId, weeklyHours: 1 })
      plan.lessons.push({ id: 'week' + id, courseId: id, slotId })
      basis.resources.push({ id: 'm' + teacherId, kind: 'teacher', label: '동일한 이름', capacity: 1 })
      basis.courseLoads.push({ courseId: id, periods: 1 })
      basis.lessons.push({ id: 'lesson' + id, courseId: id, label: subject + ' 1회', periods: 1,
        resourceIds: ['m' + teacherId, group, slotId === 's' ? 'room' + n : 'room'], allowedSlotIds: ['s','t'] })
    }
    basis.resources.push({ id: 'room' + n, kind: 'room', label: '동일한 이름', capacity: 1 })
    addLesson(day, 'op' + n, group, 'm' + donor, ['room' + n])
  }
  return day
}
{
  const day = sample()
  day.pendingLessonIds=new Set(['op1'])
  const pending=createAvailability(new Map([[date,day]]))(pick,[])
  assert.equal(pending.status,'conflict')
  assert.match(pending.reason,/승인/)
  assert.ok(!replacementInput(day,pick))
  console.log('  ✓ 교환 동의·승인 중인 교시는 보강 추천과 요청에서 제외')
  day.pendingLessonIds.clear()
  const pendingRoom={id:'op2',start:stamp('00:00:00'),end:stamp('00:45:00'),rooms:['room'],teachers:['x']}
  day.pendingReservations=[pendingRoom]
  assert.equal(replacementInput(day,pick),undefined)
  day.basis.resources[0].capacity=2
  assert.ok(replacementInput(day,pick))
  day.pendingReservations.push({...pendingRoom,id:'op3'})
  assert.equal(replacementInput(day,pick),undefined)
  day.pendingReservations=[]
  day.basis.resources[0].capacity=1
  console.log('  ✓ 승인 대기 중인 다른 수업의 교실도 시간과 동시 사용 한도에 따라 판단')
  const proposal = replacementInput(day, pick)
  assert.deepEqual(proposal, {
    kind: 'replace_course', lessonId: 'op1', expectedVersion: 1, courseId: 'courseb',
    teacherId: 'mb', roomIds: ['room'], pick,
    reason: '교과 시수 보강 · 1-1 2026-12-16 1교시 과학 → 도덕',
  })
  assert.equal(replacementInput(day, { ...pick, date: '2026-12-17' }), undefined)
  assert.equal(replacementInput({ ...day, complete: false }, pick), undefined)
  addLesson(day, 'other', 'else', 'mx', ['room'])
  assert.equal(replacementInput(day, pick), undefined)
  console.log('  ✓ 승인 요청은 실제 한 교시·담당·교실만 전달하고 불완전·불일치·중복 상태 제외')
}
const lookup = day => createAvailability(new Map([[date, day]]))
const result = day => lookup(day)(pick, [])
let count = 0
function check(name, test) {
  const day = sample()
  test(day, day.roster.plans[0], day.basis)
  console.log('  ✓ ' + name)
  count++
}

check('확정 기본표·운영표·편성 기준의 ID를 대조하고 동명이인과 같은 이름의 다른 교실을 구별한다', day => {
  const before = structuredClone(day)
  const review = result(day)
  assert.equal(review.status, 'available')
  assert.equal(review.teacherStatus, 'available')
  assert.equal(review.roomStatus, 'available')
  assert.doesNotMatch(JSON.stringify(review), /동일한 이름|공식|official|room1|합성 실습실/)
  assert.deepEqual(day, before)
})
check('운영표의 초 단위 겹침은 막고, 시간 경계가 맞닿는 수업과 취소한 수업은 뺀다', day => {
  addLesson(day, 'extra', 'different', 'mb', ['room'], '00:45:00', '01:00:00')
  assert.equal(result(day).status, 'available')
  day.lessons.at(-1).time.startsAt = stamp('00:44:59')
  assert.equal(result(day).teacherStatus, 'conflict')
  assert.equal(result(day).roomStatus, 'conflict')
  day.lessons.at(-1).state = 'cancelled'
  assert.equal(result(day).status, 'available')
  day.lessons.at(-1).state = 'performed'
  assert.equal(result(day).status, 'conflict')
})
check('교실의 동시 사용 한도는 겹친 수업 수의 최댓값으로 계산한다', (day, _, basis) => {
  basis.resources[0].capacity = 2
  addLesson(day, 'extra1', 'different1', 'mx', ['room'], '00:00:00', '00:24:15')
  addLesson(day, 'extra2', 'different2', 'my', ['room'], '00:24:15', '00:46:00')
  assert.equal(result(day).status, 'available')
  day.lessons.at(-1).time.startsAt = stamp('00:24:14')
  assert.equal(result(day).roomStatus, 'conflict')
  basis.resources[0].capacity = null
  assert.equal(result(day).roomStatus, 'unknown')
})
check('대체하는 기존 수업의 교사·교실은 두 번 세지 않고 합반은 보류한다', (day, plan, basis) => {
  plan.courses[0].teacherId = 'b'
  basis.lessons[0].resourceIds = ['mb','official1','room']
  day.lessons[0].teachers = [named('mb')]
  day.references[0].rooms = [named('room')]
  assert.equal(result(day).status, 'available')
  assert.match(result(day).teacher, /기존 교사/)
  assert.ok(replacementInput(day,pick))
  day.references[0].groups.push(named('third'))
  assert.equal(result(day).status, 'unknown')
})
check('공동수업·대강·원 담당 미확인은 보강 추천과 승인에서 제외하고 수업 판만 달라지면 허용한다', day => {
  const report = computeHours([[date,2,'1-1',1,'과학','과학','수업·활동']], [
    { className:'1-1', subject:'과학', hours:0 }, { className:'1-1', subject:'도덕', hours:1 },
  ], '2026-12-15', date)
  day.lessons[0].version = day.references[0].version = 2
  assert.deepEqual(optimizeMakeup(report, [], lookup(day)).added, [pick])
  assert.equal(replacementInput(day,pick).expectedVersion, 2)
  for (const [status, mutate] of [
    ['conflict', d => d.lessons[0].teachers.push(named('mx'))],
    ['conflict', d => d.lessons[0].teachers = [named('mx')]],
    ['conflict', d => d.lessons[0].teachers = [named('mb')]],
    ['unknown', d => d.lessons[0].teachers = []],
    ['unknown', d => d.members.delete('a')],
    ['unknown', d => d.roster.plans[0].teachers[0].kind = 'vacancy'],
  ]) {
    const changed = structuredClone(day)
    mutate(changed)
    const evaluate = lookup(changed)
    assert.equal(evaluate(pick, []).status, status, String(mutate))
    const result = optimizeMakeup(report, [], evaluate)
    assert.deepEqual(result.added, [])
    assert.equal(result.remaining, 1)
    assert.equal(replacementInput(changed,pick), undefined)
    if (status === 'conflict') assert.equal(simulateMakeup(report, [pick], evaluate).selected.size, 0)
  }
  day.members.delete('a')
  addLesson(day, 'extra', 'different', 'mb', ['room'])
  assert.equal(result(day).teacherStatus, 'conflict')
  assert.equal(result(day).roomStatus, 'conflict')
})
check('담당 교사·교실·학급 불가 시간과 교과 허용 교시를 확인한다', (day, _, basis) => {
  for (const resourceId of ['mb','room','official1']) {
    basis.unavailable = [{ resourceId, day: 3, startMinute: 584, endMinute: 615 }]
    assert.equal(result(day).status, 'conflict')
    basis.unavailable[0].startMinute = 585
    assert.equal(result(day).status, 'available')
  }
  basis.lessons[1].allowedSlotIds = ['t']
  assert.match(result(day).reason, /허용 교시/)
  basis.lessons[1].allowedSlotIds.push('s')
  basis.fixed.push({ lessonId: 'lessoncoursea', slotId: 's' })
  assert.match(result(day).reason, /고정/)
})
check('명부에서 새로 만든 학급은 확정 때 쓰는 ID가 운영표와 편성 기준에도 있어야 한다', (day, plan, basis) => {
  plan.classes[0].officialId = null
  assert.equal(result(day).status, 'unknown')
  day.references[0].groups[0].id = 'local1'
  assert.equal(result(day).status, 'unknown')
  basis.resources.find(r => r.id === 'official1').id = 'local1'
  basis.lessons[1].resourceIds[1] = 'local1'
  assert.equal(result(day).status, 'available')
})
check('다른 학급의 운영 수업 누락·교실 미배정·명시한 취소를 구분한다', day => {
  day.references[1].rooms = []
  day.lessons[1].roomNames = []
  assert.equal(result(day).teacherStatus, 'available')
  assert.equal(result(day).roomStatus, 'unknown')
  day.lessons[1].state = 'cancelled'
  assert.equal(result(day).status, 'available')
  day.lessons.pop()
  day.references.pop()
  assert.equal(result(day).status, 'unknown')
})
check('다른 학급이 별도 공간을 사용하지 않는다는 근거가 있으면 보강 교실의 공실을 확인한다', (day, _, basis) => {
  basis.lessons[2].resourceIds.pop()
  day.references[1].rooms = []
  day.lessons[1].roomNames = []
  assert.equal(result(day).status, 'available')
  day.lessons[1].label = '체육'
  assert.equal(result(day).roomStatus, 'unknown')
})
check('선택한 보강끼리의 교실 동시 사용을 양방향으로 다시 계산한다', day => {
  const check = lookup(day)
  assert.equal(check(pick, [otherPick]).roomStatus, 'conflict')
  assert.equal(check(otherPick, [pick]).roomStatus, 'conflict')
  assert.equal(check(pick, [pick]).status, 'available')
  assert.equal(check(pick, [{ ...otherPick, date: '2026-12-23' }]).status, 'available')
  assert.equal(check(pick, []).status, 'available')
})
check('보강 검토안에 담은 교실은 다른 학급의 추천·시수에서 빼고 충돌 선택의 CSV 출력을 막는다', day => {
  const classes = ['1-1','1-2']
  const rows = classes.map(c => [date,2,c,1,'과학','과학','수업·활동'])
  const goals = classes.flatMap(className => [
    { className, subject:'과학', hours:0 }, { className, subject:'도덕', hours:1 },
  ])
  const report = computeHours(rows, goals, '2026-12-15', date)
  const evaluate = lookup(day)
  const before = simulateMakeup(report, [], evaluate)
  assert.deepEqual(before.candidates(before.totals.get('1-2/도덕')).spread, [otherPick])
  const after = simulateMakeup(report, [pick, otherPick], evaluate)
  assert.deepEqual(after.candidates(after.totals.get('1-2/도덕')).spread, [])
  assert.equal(after.remaining, 1)
  assert.match(after.errors.get(1), /교실/)
  assert.throws(() => makeupRows(report, [pick, otherPick], evaluate))
  const [header, selected] = makeupRows(report, [pick], evaluate)
  assert.equal(header.length, selected.length)
  assert.match(selected.join(' '), /교사 공강/)
  assert.doesNotMatch(selected.join(' '), /동일한 이름|official|합성 실습실/)
  const partial = simulateMakeup(report, [], lookup({ ...day, basis:null }))
  assert.deepEqual(partial.candidates(partial.totals.get('1-1/도덕')).spread, [])
})
check('교실 사용 한도가 남아 있어도 같은 교사를 동시에 선택할 수 없다', (day, plan, basis) => {
  basis.resources[0].capacity = 2
  assert.equal(lookup(day)(pick, [otherPick]).status, 'available')
  plan.courses[3].teacherId = 'b'
  basis.lessons[3].resourceIds[0] = 'mb'
  const review = lookup(day)(pick, [otherPick])
  assert.equal(review.teacherStatus, 'conflict')
  assert.match(review.reason, /다른 보강/)
})
check('이미 시작한 교시와 실시 기록은 막고 취소한 기존 수업은 대조를 요구한다', day => {
  assert.equal(result({ ...day, asOf: stamp('00:00:00') }).status, 'conflict')
  day.lessons[0].state = 'performed'
  assert.equal(result(day).status, 'conflict')
  day.lessons[0].state = 'cancelled'
  assert.equal(result(day).status, 'unknown')
})
check('기본표만 있으면 공강은 참고용으로만, 실제로 겹친 기본표 수업은 충돌로 표시한다', (day, plan) => {
  day.complete = false
  const partial = result(day)
  assert.equal(partial.status, 'unknown')
  assert.equal(partial.teacherStatus, 'unknown')
  assert.match(partial.teacher, /기본표상/)
  plan.courses[2].teacherId = 'b'
  assert.equal(result(day).teacherStatus, 'conflict')
})
check('교실 정보가 없어도 운영표의 교사 충돌은 막는다', day => {
  day.basis = null
  assert.equal(result(day).roomStatus, 'unknown')
  assert.equal(result(day).teacherStatus, 'available')
  addLesson(day, 'extra', 'distinct', 'mb', [])
  assert.equal(result(day).status, 'conflict')
})
check('날짜·학기·연결·공간·참조 판이 맞지 않거나 자료가 깨지면 가능으로 판정하지 않는다', () => {
  for (const mutate of [
    d => d.roster.date = '2026-12-17', d => d.roster.plans[0].until = date, d => d.roster.plans = null,
    d => d.roster.plans[0].classes[0].officialId = null, d => d.roster.plans[0].teachers[1].kind = 'vacancy',
    d => d.roster.plans[0].courses.push({ ...d.roster.plans[0].courses[1], id: 'another' }),
    d => d.roster.plans[0].courses[0].subject = '수학', d => d.members.delete('b'),
    d => d.basis.termId = 'other', d => d.basis.lessons[1].resourceIds.pop(), d => d.basis.lessons[1].resourceIds[0] = 'ma',
    d => d.basis.lessons.push({ ...d.basis.lessons[1], id: 'another', resourceIds: ['mb','official1','room2'] }),
    d => d.references[1].version++, d => d.references.pop(), d => d.lessons[0].label = '수학',
    d => d.lessons[0].time.endsAt = stamp('00:43:00'), d => d.lessons[1].time.startsAt = 'invalid',
  ]) {
    const day = sample()
    mutate(day)
    assert.equal(result(day).status, 'unknown', String(mutate))
  }
  assert.equal(createAvailability(new Map())(pick, []).status, 'unknown')
})
check('공개 판 식별이 안 되는 고정·수업 불가 조건은 추천을 보류한다', day => {
  day.draftConditions={fixed:[],unavailable:[]}
  assert.equal(result(day).status, 'available')
  assert.match(result(day).detail,/동시 사용 한도 1학급/)
  for (const resourceId of ['mb','room','official1']) {
    day.draftConditions.unavailable=[{resourceId,day:3,startMinute:584,endMinute:615}]
    assert.equal(result(day).status,'unknown')
    if(resourceId==='mb')assert.equal(result(day).teacherStatus,'unknown')
    day.draftConditions.unavailable[0].startMinute=585
    assert.equal(result(day).status,'available')
  }
  day.draftConditions.fixed=[{lessonId:'lessoncoursea',slotId:'s'}]
  assert.equal(result(day).status,'unknown')
  day.draftConditions.fixed[0].slotId='t'
  assert.equal(result(day).status,'available')
})
function emptyOperations(day) {
  return { ...day, complete:false, weeklyOnly:true, lessons:[], references:[], asOf:'2026-12-15T12:00:00.000Z' }
}
check('기본표 참고 판정은 완전 조회된 빈 날에만 가능하며 운영 배정·승인 판정을 바꾸지 않는다', day => {
  const empty = emptyOperations(day)
  const check = lookup(empty)
  assert.equal(check.weekly(pick, []), true)
  assert.equal(check(pick, []).status, 'unknown')
  assert.equal(replacementInput(empty, pick), undefined)
  for (const invalid of [day, {...empty,weeklyOnly:false}, {...empty,weeklyOnly:undefined},
    {...empty,asOf:'2026-12-15T15:00:00.000Z'}, {...empty,asOf:undefined},
    {...empty,lessons:day.lessons.slice(0,1)}, {...empty,references:day.references.slice(0,1)},
    {...empty,references:undefined}, {...empty,lessons:[{...day.lessons[0],state:'cancelled'}]}]) {
    assert.equal(lookup(invalid).weekly(pick,[]),false)
  }
  for (const candidate of [{...pick,period:2}, {...pick,from:'국어'}, {...pick,className:'1-9'}]) {
    assert.equal(check.weekly(candidate, []), false)
  }
})
check('기본표는 담당 교사 한 명과 공강을 확인한다. 운영 소속이 없어도 교사 명부로 대조한다', day => {
  const empty = {...emptyOperations(day),basis:null,members:new Map()}
  assert.equal(lookup(empty).weekly(pick, []),true)
  for (const change of [
    p => p.teachers[1].kind='vacancy',
    p => p.courses.push({...p.courses[1],id:'duplicate',teacherId:'c'}),
    p => p.courses[2].teacherId='b',
    p => p.slots[1].day=3,
    p => {p.slots[1].day=3;p.slots[1].start=600;p.slots[1].end=645;p.slots[1].period=2},
  ]) {
    const changed=structuredClone(empty)
    change(changed.roster.plans[0])
    assert.equal(lookup(changed).weekly(pick, []),false,String(change))
  }
  empty.roster.plans[0].courses[3].teacherId='b'
  assert.equal(lookup(empty).weekly(otherPick, []),true)
  assert.equal(lookup(empty).weekly(otherPick, [pick]),false)
})
check('기본표 참고안도 교실 동시 정원·정규 배정·고정 수업·교사·교실 불가 조건을 넘지 않는다', day => {
  const empty=emptyOperations(day)
  assert.equal(lookup(empty).weekly(otherPick, [pick]),false)
  empty.basis.resources[0].capacity=2
  assert.equal(lookup(empty).weekly(otherPick, [pick]),true)
  empty.basis.resources[0].capacity=1
  for (const change of [
    d=>d.basis.lessons[2].resourceIds[2]='room',
    d=>d.basis.lessons[1].allowedSlotIds=['t'],
    d=>d.basis.fixed.push({slotId:'s',lessonId:'lessoncoursea'}),
    d=>d.draftConditions={fixed:[{slotId:'s',lessonId:'lessoncoursea'}],unavailable:[]},
    ...['mb','room','official1'].flatMap(resourceId=>{
      const item={day:3,startMinute:539,endMinute:541,resourceId}
      return [d=>d.basis.unavailable.push(item),d=>d.draftConditions={fixed:[],unavailable:[item]}]
    }),
  ]) {
    const changed=structuredClone(empty)
    change(changed)
    assert.equal(lookup(changed).weekly(pick, []),false,String(change))
  }
})

const excelPick = { ...pick, from:'디지털 리터러시', to:'진로탐색' }
function excelSample() {
  const day = emptyOperations(sample())
  const plan = day.roster.plans[0]
  plan.teachers.forEach(t => { t.name = '합성' + t.id })
  plan.courses[0].subject = '리터'
  plan.courses[1].subject = '진로주'
  const rows = [
    [date,'1-1',1,excelPick.from,['합성a']],
    [date,'1-2',1,'과학',['합성c']],
    ['2026-12-10','1-1',1,excelPick.to,['합성b']],
  ]
  const report = computeHours(rows.map(([d,c,p,s])=>[d,2,c,p,s,s,'수업·활동']), [
    {className:'1-1',subject:excelPick.from,hours:0}, {className:'1-1',subject:excelPick.to,hours:2},
  ],'2026-12-14','2026-12-15')
  return {day, plan, rows, report}
}
const fromExcel = ({ day, rows, report }) => createAvailability(new Map([[date, day]]), {version:1,rows}, report)

check('약칭과 같은 학기 담당을 맞춘 내부 참고안은 승인용 판정과 교시 자료에 이름을 남기지 않는다', () => {
  const input = excelSample()
  const { day, report } = input
  const evaluate = fromExcel(input)
  assert.deepEqual(evaluate.excel(excelPick), {from:'합성a', to:'합성b'})
  assert.deepEqual(simulateWeekly(report, evaluate), [excelPick])
  assert.equal(lookup(day).weekly(excelPick, []), true)
  assert.equal(evaluate(excelPick, []).status, 'unknown')
  assert.deepEqual(optimizeMakeup(report, [], evaluate).added, [])
  assert.equal(replacementInput(day,excelPick), undefined)
  assert.doesNotMatch(JSON.stringify(makeupRows(report,[excelPick],evaluate)), /합성/)
  const published = sample()
  day.complete = true
  day.weeklyOnly = false
  day.lessons = published.lessons
  day.references = published.references
  assert.equal(fromExcel(input).excel(excelPick), undefined)
  assert.equal(replacementInput(day,excelPick), undefined)
})
check('타 학급의 공동 수업·원교사 중복·빈 배정·행사·교과 불일치·동명이인·학기 혼합을 공강으로 보지 않는다', () => {
  for (const change of [
    ({rows}) => rows[1][4].push('합성b'),
    ({rows}) => rows[1][4].push('합성a'),
    ({rows}) => rows[1][4] = [],
    ({rows}) => rows[1][3] = '',
    ({rows}) => rows[1][3] = '국어',
    ({rows}) => rows.splice(1,1),
    ({rows}) => rows.push(rows[0]),
    ({rows}) => rows.push([date,'2-1',1,'국어',['합성e']]),
    ({rows}) => rows[0][4].push('합성c'),
    ({rows}) => rows[0][4] = ['합성d'],
    ({rows}) => rows[2][4] = ['합성d'],
    ({rows}) => rows[2][4].push('합성c'),
    ({rows}) => rows.pop(),
    ({report}) => report.rows[0][1] = 1,
    ({plan}) => plan.courses[1].subject = '진로',
    ({plan}) => plan.teachers[3].name = '합성b',
    ({plan}) => plan.courses[2].teacherId = 'b',
    ({day}) => day.asOf = date+'T00:00:00.000Z',
    ({day}) => day.weeklyOnly = false,
    ({day}) => day.complete = true,
    ({day}) => day.basis.unavailable.push({resourceId:'mb', day:3, startMinute:540, endMinute:585}),
  ]) {
    const input = excelSample()
    change(input)
    const evaluate = fromExcel(input)
    assert.equal(evaluate.weekly(excelPick,[]), false, String(change))
    assert.equal(evaluate.excel(excelPick), undefined, String(change))
  }
})
check('엑셀에서 다른 반이 보강 교실로 옮긴 경우와 원래 예약을 함께 세되 같은 반을 중복으로 세지 않는다', () => {
  const input = excelSample()
  const {day, rows, report} = input
  rows[1] = [date,'1-2',1,'도덕',['합성d']]
  report.rows[2] = [date,2,'1-2',1,'도덕','도덕','수업·활동']
  assert.equal(fromExcel(input).weekly(excelPick,[]), false)
  day.basis.resources[0].capacity = 2
  day.basis.lessons[2].resourceIds[2] = 'room'
  assert.equal(fromExcel(input).weekly(excelPick,[]), true)
  day.basis.resources[0].capacity = 1
  day.basis.lessons[3].resourceIds[2] = 'room2'
  assert.equal(fromExcel(input).weekly(excelPick,[]), false)
})
console.log('보강 교사·교실 대조 ' + count + '건 전부 통과')
