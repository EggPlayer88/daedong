import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { createSwapChecker, computeHours } = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/swap-check'
  export * from '../apps/workhub/src/timetable/studio/analysis'
`)
const date = '2026-12-16', today = '2026-12-15'
const stamp = time => date + 'T' + time + '.000Z'
const time = (from,to) => ({startsAt:stamp(from), endsAt:stamp(to)})
const studentGroup = { id:'official', name:'1-1' }
const check = (title,fn) => {
  const f = sample()
  fn(f)
  console.log('  ✓ '+title)
}
function sample() {
  const slots = [1,2].map((period,i)=>({id:'s'+period, day:3, period, start:540+i*55, end:585+i*55}))
  const teachers = ['학급교사','교과교사'].map((name,i)=>({id:'teacher'+i, name, kind:'person'}))
  const courses = ['수학','과학'].map((subject,i)=>({id:'c'+i, subject, name:subject, teacherId:teachers[i].id, classId:'group', weeklyHours:1}))
  const plan = {id:'p',title:'합성 기본표',termId:'term',from:'2026-09-01',until:'2027-01-01',
    classes:[{id:'group',grade:1,number:1,name:'1-1',officialId:studentGroup.id}],teachers,courses,slots,homerooms:[],
    lessons:courses.map((c,i)=>({id:'w'+i, courseId:c.id, slotId:slots[i].id}))}
  const rooms = ['수학교실','과학실'].map((name,i)=>({id:'r'+i,name}))
  const members = teachers.map(({name},i)=>({id:'m'+i,name}))
  const basis = {
    id:'basis',revision:1,termId:'term',sourceFingerprint:'fixture',unsupportedFeatures:[],unavailable:[],fixed:[],
    resources:[studentGroup,...rooms,...members].map(({id,name})=>({id,label:name,kind:id==='official'?'class':id[0]==='m'?'teacher':'room',capacity:1})),
    slots:slots.map(s=>({id:s.id,day:3,startMinute:s.start,endMinute:s.end,periods:1})),
    lessons:courses.map((c,i)=>({id:'l'+i,courseId:c.id,label:c.name,periods:1,
      resourceIds:[members[i].id,studentGroup.id,rooms[i].id],allowedSlotIds:['s1','s2']})),
  }
  const times = [time('00:00:00','00:45:00'),time('00:55:00','01:40:00')]
  const lessons = courses.map((c,i)=>({id:'op'+i,version:i+4,label:c.name,teachers:[members[i]],state:'scheduled',
    time:times[i],allowedTargets:[times[1-i]],canRequest:i===1,roomNames:[rooms[i].name],groupNames:['1-1']}))
  const references = lessons.map((l,i)=>({lessonId:l.id,version:l.version,groups:[studentGroup],rooms:[rooms[i]]}))
  const day = {
    roster:{date,available:true,timeZone:'Asia/Seoul',plans:[plan],myTeacherIds:[]},
    members:new Map(teachers.map((t,i)=>[t.id,members[i].id])),basis,
    complete:true,lessons,references,asOf:'2026-12-15T14:00:00.000Z',
  }
  const rows = courses.map((c,i)=>[date,2,'1-1',i+1,c.name,c.subject,'수업·활동'])
  const report = computeHours(rows,[],today)
  const excel = {version:1,rows:rows.map((r,i)=>[date,'1-1',r[3],r[5],[teachers[i].name]])}
  const run = (edits=[],staff)=>createSwapChecker(new Map([[date,day]]),report,staff)(rows[0],rows[1],edits)
  function other(start,end,teacher,room) {
    const id = 'other'+lessons.length
    lessons.push({...lessons[0],id,teachers:[members[teacher]??{id:'outside',name:'다른 교사'}],time:time(start,end)})
    references.push({...references[0],lessonId:id,rooms:[rooms[room]],groups:[{id:'other',name:'1-2'}]})
  }
  return {day,rows,report,basis,plan,lessons,references,run,excel,other}
}

check('교환 뒤 양쪽 교사·교실을 각각 확인하고 요청할 수 있는 교사 기준으로 초안을 만든다', ({run,day})=>{
  const initial = structuredClone(day), result = run()
  assert.equal(result.status,'confirmed')
  assert.deepEqual(result.sides.map(s=>[s.lessonId,s.version,s.teacher,s.room]),[
    ['op0',4,'학급교사','수학교실'],['op1',5,'교과교사','과학실'],
  ])
  assert.deepEqual(result.input,{kind:'swap',lessonId:'op1',expectedVersion:5,otherLessonId:'op0',otherExpectedVersion:4,
    reason:'1-1 2026-12-16 1교시 ↔ 2026-12-16 2교시 교환'})
  assert.deepEqual(day,initial)
})
check('분담 교과는 정확한 출발 교시에서 담당을 찾고 같은 교시의 중복 배정은 확인이 필요하다', ({run,plan})=>{
  plan.courses.push({...plan.courses[0],id:'split',teacherId:plan.teachers[1].id})
  plan.slots.push({...plan.slots[0],id:'extra',day:4})
  plan.lessons.push({id:'split-hour',slotId:'extra',courseId:'split'})
  assert.equal(run().sides[0].teacher,'학급교사')
  assert.equal(run().status,'confirmed')
  plan.lessons.at(-1).slotId='s1'
  assert.equal(run().status,'unknown')
})
check('다른 날짜도 각 날짜의 교사 연결과 시간 조건을 대조한다', ({day,rows,report,plan,basis,lessons,references})=>{
  const later='2026-12-17'
  rows[1][0]=later
  report.rows[1][0]=later
  basis.slots[1].day=4
  plan.slots[1].day=4
  const lesson=lessons.pop()
  lesson.time={startsAt:later+'T00:55:00.000Z',endsAt:later+'T01:40:00.000Z'}
  lessons[0].allowedTargets=[lesson.time]
  const next={...day, roster:{...day.roster,date:later}, lessons:[lesson], references:[references.pop()]}
  const run=()=>createSwapChecker(new Map([[date,day],[later,next]]),report)(...rows)
  assert.equal(run().status,'confirmed')
  next.members=new Map(day.members)
  next.members.delete('teacher0')
  assert.equal(run().status,'unknown')
  next.members=day.members
  next.asOf='2026-12-15T14:02:00.000Z'
  assert.equal(run().status,'unknown')
})
check('같은 교사·교실이 두 교시에 모두 배정되어도 비워지는 원수업을 충돌로 세지 않는다', f=>{
  f.plan.courses[1].teacherId=f.plan.courses[0].teacherId
  f.lessons[1].teachers=f.lessons[0].teachers
  f.lessons[1].roomNames=f.lessons[0].roomNames
  f.references[1].rooms=f.references[0].rooms
  f.basis.lessons[1].resourceIds=f.basis.lessons[0].resourceIds
  assert.equal(f.run().status,'confirmed')
})
check('원 수업의 교실은 비우고 실제로 겹치는 다른 수업의 교사와 교실은 양방향으로 차단한다', f=>{
  f.other('01:40:00','02:00:00',0,0)
  assert.equal(f.run().status,'confirmed')
  f.lessons[2].time.startsAt = stamp('01:39:59')
  assert.match(f.run().sides[0].reason,/교사/)
  f.lessons[2].state='cancelled'
  f.other('00:00:00','00:45:00',null,1)
  assert.match(f.run().sides[1].reason,/교실/)
  f.basis.resources[2].capacity=2
  assert.equal(f.run().status,'confirmed')
  f.other('00:00:00','00:15:00',null,1)
  assert.equal(f.run().status,'blocked')
})
check('허용 시각·진행 중 요청·고정 수업·담당자 불가 시간·실시 기록을 한 쪽만 어겨도 교환하지 않는다', ()=>{
  for (const change of [
    f=>f.lessons[0].allowedTargets=[],
    f=>f.day.pendingLessonIds=new Set(['op1']),
    f=>f.basis.fixed=[{lessonId:'l0',slotId:'s1'}],
    f=>f.basis.unavailable=[{resourceId:'m1',day:3,startMinute:540,endMinute:560}],
    f=>f.basis.unavailable=[{resourceId:'r0',day:3,startMinute:595,endMinute:630}],
    f=>f.lessons[1].state='performed',
    f=>f.day.asOf=stamp('00:00:00'),
    f=>f.rows[1][6]='고사',
    f=>f.report.rows.push([date,2,'1-1',3,'방학','','휴업·방학']),
  ]) {
    const f=sample()
    change(f)
    assert.equal(f.run().status,'blocked',String(change))
    assert.equal(f.run().input,undefined)
  }
})
check('운영표 판·담당자·교실·학급·초안 조건·집계가 불확실하면 가능으로 표시하지 않는다', ()=>{
  for (const change of [
    f=>f.references[0].version++,
    f=>f.references[0].rooms=[f.references[1].rooms[0]],
    f=>f.references[1].groups.push({id:'other',name:'다른 반'}),
    f=>f.lessons[1].teachers=[{id:'another',name:'교과교사'}],
    f=>f.day.draftConditions={fixed:[{lessonId:'l0',slotId:'s1'}],unavailable:[]},
    f=>f.report.rows[1][5]='국어',
    f=>f.day.members.delete('teacher0'),
    f=>f.day.basis=null,
    f=>f.day.asOf=undefined,
    f=>f.day.roster.plans=null,
  ]) {
    const f=sample()
    change(f)
    assert.equal(f.run().status,'unknown',String(change))
    assert.equal(f.run().input,undefined)
  }
})
check('담당 교사의 요청 권한이 없거나 이미 바꾼 교시인 경우 초안을 넘기지 않는다', f=>{
  assert.equal(f.run([[date,'1-1',2,'국어']]).status,'unknown')
  assert.equal(f.run([[date,'1-1',3,'체육']]).status,'confirmed')
  f.lessons[1].canRequest=false
  assert.equal(f.run().status,'reference')
  assert.equal(f.run().input,undefined)
})
check('운영표가 없는 미래에는 같은 날 교환도 기본표·엑셀을 대조해 참고만 허용한다', f=>{
  Object.assign(f.day,{complete:false,weeklyOnly:true,lessons:[],references:[]})
  assert.equal(f.run().status,'reference')
  assert.equal(f.run([],f.excel).status,'reference')
  assert.equal(f.run([],f.excel).input,undefined)
  f.excel.rows[0][4]=['다른 교사']
  assert.equal(f.run([],f.excel).status,'unknown')
  f.day.weeklyOnly=false
  assert.equal(f.run().status,'unknown')
})
