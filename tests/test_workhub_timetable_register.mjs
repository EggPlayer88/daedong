// 서버 전용 학급 자료를 독립적으로 펼쳐 웹 파서·연간 집계까지 대조한다. 계정과 HTTP는 합성한다.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/register'
  export {computeHours} from '../apps/workhub/src/timetable/studio/analysis'
  export {createNeisHttp,createNeisServer} from '../apps/workhub/src/neis/server'
  export {csvCell, NeisError} from '../apps/workhub/src/neis/contracts'
`)
const check = async (label, run) => { await run(); console.log('  ✓ ' + label) }
const member = { id:'member', schoolId:'school', userId:'user', name:'합성', active:true, role:'calendar_manager',
  validFrom:'2026-03-01', validThrough:'2027-02-28', departmentIds:[], gradeIds:[], subjectIds:[] }
const identity = { approved:true, userId:member.userId, profile:{id:member.userId,role:'superadmin',is_active:true} }
const connection = () => ({
  info: () => ({memberships:[member], schools:[{id:member.schoolId}], basisDate:'2026-12-15'}),
  getIdentity: async () => identity,
})
const year = 2026, date = '2026-12-15'
const response = {contract:'class-hours.v1', schoolId:member.schoolId, memberId:member.id, year,
  cutoff:'2026-12-14', coverageEnd:'2027-01-06'}
const read = name => JSON.parse(readFileSync(new URL('../apps/main/api/neis/_assets/' + name, import.meta.url), 'utf8'))
const profile = read('class-hours-profile.json'), {days, catalog} = read('class-hours-2026.json')
const rows = []
for (const [day, codes] of days) {
  for (const [index, code] of codes.entries()) {
    if (!code) continue
    const [semester, ...lesson] = catalog[code - 1]
    rows.push([day, semester, profile.classes[Math.floor(index / profile.periods)], index % profile.periods + 1, ...lesson])
  }
}

await check('나이스 연간 조회는 기존 세션과 본인 소속만 보내고 압축 자료 13,206칸을 파싱한다', async () => {
  const sent = []
  const http = m.createNeisHttp({
    getSession: async () => ({user:{id:member.userId}, access_token:'synthetic'}),
    fetch: async (url, init) => {
      sent.push({url, body:JSON.parse(init.body), token:init.headers.Authorization, cache:init.cache})
      return new Response(JSON.stringify({data:{...response, rows}}))
    },
  })
  const raw = await m.createNeisServer(connection(), http).classHours(member, year)
  assert.deepEqual(sent, [{url:'/api/neis/data', body:{kind:'class_hours', memberId:member.id, year, from:'2026-03-01', to:'2027-02-28'},
    token:'Bearer synthetic', cache:'no-store'}])
  const register = m.parseRegister(raw, member, year)
  assert.equal(register.rows.length, 13206)
  assert.deepEqual(register, {year, cutoff:response.cutoff, coverageEnd:response.coverageEnd, rows})
})

await check('학급 시수 9,441 + 예정 654에 교과 고사만 포함하고 9개 학급별 합계와 대조한다', () => {
  const register = m.parseRegister({...response, rows}, member, year)
  const report = m.computeHours(register.rows, [], register.cutoff)
  assert.deepEqual([report.completed, report.remaining, report.projected, report.excluded, report.duplicates],
    [9441, 654, 10095, 3111, 0])
  assert.deepEqual([report.coverageStart, report.coverageEnd, report.yearEnd], ['2026-03-03','2027-01-06','2027-02-28'])
  const exams = report.rows.filter(r => r[6] === '고사')
  assert.equal(exams.length,174)
  assert.ok(exams.every(r=>r[4]===r[5]))
  assert.equal(register.rows.filter(r=>r[6]==='자기주도학습').length,162)
  assert.ok(!report.rows.some(r=>r[4]==='자기주도학습'))
  for (const [subject, completed, remaining] of [['도덕',395,24],['주제선택',249,30],['진로탐색',48,4]]) {
    const items = report.items.filter(i => i.subject === subject)
    assert.equal(items.reduce((sum,i)=>sum+i.completed,0), completed)
    assert.equal(items.reduce((sum,i)=>sum+i.remaining,0), remaining)
  }
  for (const group of profile.classes) {
    const grade = Number(group[0]) - 1
    const items = report.items.filter(i => i.className === group)
    assert.equal(exams.filter(r=>r[2]===group).length, [12,24,22][grade])
    assert.equal(items.reduce((sum,i)=>sum+i.completed,0), [1065,1032,1050][grade])
    assert.equal(items.reduce((sum,i)=>sum+i.remaining,0), [74,78,66][grade])
    assert.ok(items.every(i => i.target === null && i.delta === null && i.status === 'unset'))
  }
})

await check('권한 거부·만료된 소속·조회 중 로그인 전환은 자료를 반환하지 않는다', async () => {
  const cancelled = e => e.code === 'CANCELLED'
  const denied = m.createNeisServer(connection(), async () => { throw new m.NeisError('FORBIDDEN') })
  await assert.rejects(denied.classHours(member, year), e => e.code === 'FORBIDDEN')
  let sent = 0
  for (const c of [
    {...connection(), info:()=>({...connection().info(), basisDate:'2027-03-01'})},
    {...connection(), info:()=>({...connection().info(), schools:[]})},
    {...connection(), getIdentity:async()=>({...identity, approved:false})},
  ]) {
    await assert.rejects(m.createNeisServer(c, async () => { sent++ }).classHours(member, year), cancelled)
  }
  assert.equal(sent, 0)
  const c = connection()
  const server = m.createNeisServer(c, async () => {
    c.getIdentity = async () => ({...identity,userId:'other'})
    return {data:response}
  })
  await assert.rejects(server.classHours(member, year), cancelled)
})

await check('다른 학교·소속·학년도와 잘못된 범위·분류를 거부하고 학기·과목이 달라도 중복 교시를 차단한다', () => {
  const slot = [date,2,'1-1',1,'도덕','도덕','수업·활동']
  const fixture = {...response, coverageEnd:date, rows:[slot]}
  const parse = extra => m.parseRegister({...fixture, ...extra}, member, year)
  assert.deepEqual(parse({}).rows, [slot])
  for (const extra of [
    {schoolId:'other'}, {memberId:'other'}, {year:2025}, {contract:'neis.v1'}, {cutoff:'2026-02-28'},
    {cutoff:'2026-12-16'}, {coverageEnd:'2026-12-16'}, {coverageEnd:'2027-03-01'},
    {rows:[]}, {rows:null}, {rows:[slot,slot]}, {rows:[slot,[date,1,'1-1',1,'국어','국어','수업·활동']]},
    {rows:[slot.concat('기타')]}, {rows:[[date,2,'1-1',1,'고사','','고사']]},
  ]) assert.throws(() => parse(extra))
  for (const [index,value] of [[0,'2026-11-31'],[0,'2026-02-27'],[1,3],[2,'1반'],[3,0],[3,1.5],[3,21],
    [4,'국어\n'],[5,''],[5,' 도덕'],[6,'자기주도학습'],[6,'미분류']]) {
    const bad = [...slot]
    bad[index] = value
    assert.throws(() => parse({rows:[bad, [date,2,'2-2',2,'수학','수학','수업·활동']]}))
  }
})

await check('시수 과목이 없는 구형 고사를 추정하지 않고 자기주도학습을 교과로 올릴 수 없다',()=>{
  const exam=[date,2,'1-1',1,'도덕','도덕','고사']
  const legacy=[date,2,'1-1',2,'수학','','고사']
  const parse=slot=>m.parseRegister({...response,coverageEnd:date,rows:[exam,slot]},member,year)
  assert.deepEqual(parse(legacy).rows,[exam,legacy])
  const report=m.computeHours(parse(legacy).rows,[],date)
  assert.deepEqual(report.rows,[exam])
  assert.equal(report.excluded,1)
  for(const [source,subject,kind] of [['자기주도학습','도덕','고사'],['도덕','자기주도학습','고사'],['고사','고사','고사'],['도덕','수학','행사']]){
    const bad=[date,2,'1-1',2,source,subject,kind]
    assert.throws(()=>parse(bad))
    assert.throws(()=>m.computeHours([bad],[],date))
  }
})

const initial = {'1-1/도덕':'99','1-2/주제선택':'12','2-1/탐구, "국어"':'1','3-3/수학':'120'}
const csv = values => '\ufeff' + m.goalRows(year, values).map(row => row.map(m.csvCell).join(',')).join('\r\n') + '\r\n'
await check('목표 CSV의 따옴표·쉼표·한글 왕복, 빈칸 해제·0시간·누락 유지가 구분된다', () => {
  assert.deepEqual(m.importGoals(csv(initial), year, initial), initial)
  const next = m.importGoals(csv({'1-1/도덕':'', '1-2/주제선택':'0', '2-1/탐구, "국어"':'2000'}), year, initial)
  assert.deepEqual(next, {'1-1/도덕':'','1-2/주제선택':'0','2-1/탐구, "국어"':'2000','3-3/수학':'120'})
  assert.deepEqual(m.targetsOf(next), [
    {className:'1-2',subject:'주제선택',hours:0}, {className:'2-1',subject:'탐구, "국어"',hours:2000},
    {className:'3-3',subject:'수학',hours:120},
  ])
  assert.equal(initial['1-1/도덕'], '99')
  const unquoted = '학년도,학년,반,교과,연간목표\n2026,1,1,도덕,\n2026,3,3,수학,0'
  assert.deepEqual(m.importGoals(unquoted, year, initial), {...initial, '1-1/도덕':'','3-3/수학':'0'})
})

await check('목표 CSV의 중복·연도·교과·열·수식·범위 오류는 전체를 거부하고 기존 값은 보존한다', () => {
  const header = '학년도,학년,반,교과,연간목표\n'
  const row = '2026,1,1,도덕,'
  const prior = {...initial}
  for (const invalid of ['2001','-1','01','3.5','+1','2e1','=1+1','수정']) {
    assert.equal(m.validGoal(invalid), false)
    assert.throws(() => m.targetsOf({...initial,'1-1/도덕':invalid}))
    assert.throws(() => m.importGoals(header+row+invalid, year, initial))
  }
  for (const invalid of ['',header,header+row+'2\n'+row+'3',header+row+'3,4', header+row+'"1',
    header+'2025,1,1,도덕,3',header+'2026,1,3,도덕,3',header+'2026,1,1,물리,2',
    '학년도,학년,반,교과,이수시수\n'+row+'3']) assert.throws(() => m.importGoals(invalid, year, initial))
  assert.deepEqual(initial, prior)
})

await check('한 날짜의 기본표와 나이스 보관본·새 조회를 대조하고 빈 응답·다중 배치를 구분한다', () => {
  const archive = [
    [date,2,'1-1',1,'(자)주제선택활동','주제선택','수업·활동'],
    [date,2,'1-1',2,'기술·가정','기술·가정','수업·활동'],
    [date,2,'1-2',3,'사회','사회','수업·활동'],
    ['2026-12-16',2,'1-1',4,'도덕','도덕','수업·활동'],
  ]
  const plan = {
    classes:[{id:'class',grade:1,number:1}],
    slots:[{id:'A',day:2,period:1},{id:'B',day:2,period:2},{id:'C',day:3,period:4}],
    courses:[{id:'a',classId:'class',subject:'주제선택'},{id:'b',classId:'class',subject:'기술 · 가정'}],
    lessons:[{slotId:'A',courseId:'a'},{slotId:'B',courseId:'b'},{slotId:'C',courseId:'b'}],
  }
  const compare = current => m.compareDay(date, archive, {date, plans:[plan]}, current)
  assert.deepEqual(compare().map(x=>x.status), ['일치','일치','기본표 없음'])
  assert.deepEqual(compare([]).map(x=>x.status), ['나이스 미확인','나이스 미확인','기본표 없음'])
  const lesson = {date,grade:1,className:'01',period:1,subject:'한문'}
  const live = compare([lesson,{...lesson,date:'2026-12-16'}])
  assert.deepEqual(live[0], {group:'1-1', period:1, published:'주제선택', neis:'한문', saved:'(자)주제선택활동', status:'교과 차이'})
  assert.equal(live[1].status, '나이스 미확인')
  assert.equal(compare([lesson, lesson])[0].status, '여러 배치')
  assert.equal(m.compareDay(date, archive, {date,plans:[plan,plan]})[0].status, '여러 배치')
})
