import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/comparison'
  export {compareDay} from '../apps/workhub/src/timetable/studio/register'
  export {DayComparison} from '../apps/workhub/src/timetable/studio/DayComparison'
  export {renderToStaticMarkup} from 'react-dom/server'
  export {createElement} from 'react'
`)
const check = async (name, run) => { await run(); console.log('  ✓ '+name) }
const date = '2026-12-15'
const member = {id:'m',schoolId:'s',userId:'u',role:'school_admin'}
const register = {year:2026,cutoff:'2026-12-14',coverageEnd:'2027-01-06',rows:[
  [date,2,'1-1',1,'수학','수학','수업·활동'],
  [date,2,'1-1',2,'과학','과학','수업·활동'],
  [date,2,'1-1',3,'영어','','고사'],
  [date,2,'1-1',4,'현장체험학습','','행사'],
  [date,2,'1-1',5,'여름방학','','학기 경계'],
  [date,2,'1-1',6,'대체공휴일','','휴업·방학'],
  [date,2,'1-1',7,'(자)주제선택활동','주제선택','수업·활동'],
  ['2026-12-16',2,'1-1',1,'사회','사회','수업·활동'],
  ['2027-01-06',2,'1-1',1,'졸업식','','행사'],
]}
function published(day, subjects=['수학','수학','영어','국어','국어','미술','주제선택']) {
  return {date:day,available:true,plans:[{
    classes:[{id:'c',grade:1,number:1}],
    slots:subjects.map((_,i)=>({id:'s'+i,day:new Date(day).getUTCDay()||7,period:i+1})),
    courses:subjects.map((subject,i)=>({id:'a'+i,subject,classId:'c'})),
    lessons:subjects.map((_,i)=>({slotId:'s'+i,courseId:'a'+i})),
  }]}
}
const lesson = (subject,period=1,day=date)=>({date:day,grade:1,className:'01',period,subject})

await check('하루와 월~일 선택이 학년도 경계를 넘지 않는다',()=>{
  assert.deepEqual(m.comparisonDays(date,2026,false),[date])
  assert.deepEqual(m.comparisonDays(date,2026,true),['2026-12-14',date,'2026-12-16','2026-12-17','2026-12-18','2026-12-19','2026-12-20'])
  assert.deepEqual(m.comparisonDays('2026-03-01',2026,true),['2026-03-01'])
  assert.equal(m.comparisonDays('2028-02-29',2027,true).at(-1),'2028-02-29')
  assert.throws(()=>m.comparisonDays('2027-03-01',2026,true))
})
await check('주중 확정표 전환은 날짜별로 대조하고 최대 두 날짜씩만 조회한다',async()=>{
  let pending=0, max=0
  const days=m.comparisonDays(date,2026,true)
  const plans=await m.loadPlans(days,async day=>{
    pending++
    max=Math.max(max,pending)
    await Promise.resolve()
    pending--
    return published(day,day<='2026-12-15'?['수학']:['사회'])
  },()=>true)
  assert.equal(max,2)
  assert.deepEqual(plans.map(p=>p.date),days)
  const first=m.compareRange(register,plans).filter(r=>r.period===1 && r.status==='일치')
  assert.deepEqual(first.map(r=>r.published),['수학','사회'])
})
await check('취소·잘못된 적용일·권한 거절 시 다음 날짜를 불러오지 않는다',async()=>{
  const days=m.comparisonDays(date,2026,true)
  let count=0
  assert.equal(await m.loadPlans(days,async day=>{count++;return published(day)},()=>count===0),undefined)
  assert.equal(count,2)
  await assert.rejects(m.loadPlans(days,async()=>published('2026-04-01'),()=>true))
  await assert.rejects(m.loadPlans(days,async()=>{throw new Error('중단')},()=>true))
  assert.throws(()=>m.compareDay(date,register.rows,published('2026-04-01')))
  for (const code of ['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP','NOT_READY']) assert.ok(m.lostAccess({code}))
  assert.equal(m.lostAccess({code:'QUERY_FAILED'}),false)
})
await check('구형 고사·행사·방학·휴업과 주제선택 원문은 과목 변경으로 세지 않는다',()=>{
  const rows=m.compareRange(register,[published(date)])
  assert.equal(rows[0].period,2)
  assert.equal(rows.filter(r=>r.status==='교과 차이').length,1)
  assert.deepEqual(rows.filter(r=>r.status==='집계 제외').map(r=>r.category),['고사','행사','학기 경계','휴업·방학'])
  assert.deepEqual(rows.filter(m.noteworthy).map(r=>r.period),[2])
  assert.deepEqual(rows.filter(r=>m.reviewable(r,date)).map(r=>r.period),[2,1,7])
  assert.equal(rows.filter(r=>m.reviewable(r,'2026-12-16')).length,0)
})
await check('기본표 약칭은 허용된 집계 교과와만 대조하고 진로탐색·진로와 직업·진로활동을 구분한다',()=>{
  const read = path => JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'))
  const aliases = read('../apps/workhub/src/timetable/studio/subject-aliases.json')
  const profile = read('../apps/main/api/neis/_assets/class-hours-profile.json')
  const allowed = new Set([...profile.subjects,...Object.values(profile.aliases)])
  for(const subject of Object.values(aliases)) assert.ok(allowed.has(subject),subject)
  const entries = [
    ['진로주','(자)진로탐색활동'], ['진로','진로와 직업'], ['리터','디지털 리터러시(중)'],
    ['기가','기술·가정'], ['수학㈜','(자)주제선택활동'], ['영원','영어'],
    ['진로','(자)진로탐색활동'], ['진로주','진로와 직업'], ['진로','진로활동'],
    ['한문','(자)주제선택활동'], ['기','기술·가정'],
  ]
  const archive = entries.map(([,raw],i)=>[date,2,'1-1',i+1,raw,profile.aliases[raw]??raw,'수업·활동'])
  const plan = published(date,entries.map(([base])=>base))
  const result = m.compareDay(date,archive,plan)
  assert.deepEqual(result.filter(r=>r.status==='일치').map(r=>r.period),[1,2,3,4,5,6])
  assert.equal(result[0].published,'진로주')
  assert.equal(result[0].neis,'(자)진로탐색활동')
  const live = m.compareRange({...register,rows:archive},[plan],[lesson('진로탐색')]).find(r=>r.period===1)
  assert.equal(live.status,'일치')
  assert.equal(live.changed,true)
})
await check('교과가 있는 고사는 기본표와 달라도 고사로 분리하고 교환·변경을 열지 않는다',()=>{
  const counted={...register,rows:register.rows.map(r=>r[6]==='고사'?[...r.slice(0,5),r[4],r[6]]:r)}
  const plan=published(date,['수학','수학','국어'])
  const exam=latest=>m.compareRange(counted,[plan],latest).find(r=>r.period===3)
  assert.equal(exam().status,'고사')
  assert.equal(m.noteworthy(exam()),false)
  const changed=exam([lesson('국어',3)])
  assert.equal(changed.status,'고사')
  assert.equal(m.noteworthy(changed),true)
  assert.equal(m.reviewable(changed,date),false)
  assert.deepEqual(m.comparisonCsv([changed],true)[1],[date,'1','1',3,'국어','영어','국어','변동','고사',''])
})
await check('최신 비교의 미분류 원문과 미제공 기간은 차이 건수에서 빼고 고사는 보존한다',()=>{
  const original=JSON.stringify(register)
  const live=[lesson('현장체험학습'),lesson('학교행사',2),lesson('수학',3),lesson('수학',7)]
  const rows=m.compareRange(register,[published(date)],live)
  assert.equal(rows.find(r=>r.period===1).status,'집계 제외')
  assert.equal(rows.find(r=>r.period===2).status,'분류 미확인')
  assert.equal(rows.find(r=>r.period===3).status,'집계 제외')
  assert.deepEqual(rows.filter(r=>r.status==='교과 차이').map(r=>r.period),[7])
  const after='2027-01-07'
  assert.equal(m.compareRange(register,[published(after,['사회'])])[0].status,'나이스 미확인')
  assert.equal(m.compareRange(register,[published(after,['사회'])],[lesson('수학',1,after)])[0].status,'분류 미확인')
  assert.equal(JSON.stringify(register),original)
})
await check('최신 원문에서 행사 취소·휴업 변경과 단순 공백 차이를 구분한다',()=>{
  const get=(list,p)=>m.compareRange(register,[published(date)],list).find(i=>i.period===p)
  assert.equal(get([lesson('수학',4)],4).status,'교과 차이')
  assert.equal(get([lesson('수학',4)],4).category,'수업·활동')
  assert.equal(get([lesson('졸업식',6)],6).category,'행사')
  assert.equal(get([lesson('미분류',6)],6).status,'분류 미확인')
  assert.equal(get([],4).status,'나이스 미확인')
  assert.equal(get([],6).status,'나이스 미확인')
  assert.equal(get([lesson('수학',5)],5).status,'집계 제외')
  assert.equal(get([lesson('(자) 주제선택활동',7)],7).status,'일치')
})
await check('최신 조회의 소속·학교·기간·관리 권한·오류 상태를 다시 확인한다',()=>{
  const fresh={configured:true, canManage:true, schoolId:'s',memberId:'m',kind:'timetable',year:2026,
    from:date,to:date,fetchedAt:date+'T06:00:00Z',rows:[lesson('수학')]}
  const parse = extra=>m.checkLatest({...fresh,...extra},member,[date],2026)
  assert.deepEqual(parse({}),fresh)
  for (const bad of [{configured:false},{canManage:false},{schoolId:'other'},{memberId:'other'},
    {from:'2026-12-14'},{to:'2026-12-16'},{year:2025},{kind:'meals'},{errorCode:'ERROR'},{fetchedAt:null},
    {rows:[lesson('')]},{rows:[{...lesson('수학'),className:'A'}]},{rows:[lesson('수학',1,'2026-12-17')]}]) assert.throws(()=>parse(bad))
})
await check('비교 CSV는 필터 결과, 원문 변동과 집계 제외 사유까지 행마다 표시한다',()=>{
  const rows=m.compareRange(register,[published(date)],[lesson('과학'),lesson('과학',2),lesson('국어',3)])
  const filtered=rows.filter(r=>r.period===3)
  assert.deepEqual(m.comparisonCsv(filtered,true)[1],[date,'1','1',3,'영어','영어','국어','변동','집계 제외','고사'])
  assert.equal(m.comparisonCsv(filtered,false)[0].includes('나이스 최신'),false)
})
await check('초기 렌더에서 주간·최신 비교를 제공하고 확인 전에는 다운로드가 없다',()=>{
  const html=m.renderToStaticMarkup(m.createElement(m.DayComparison,{member,register,day:date,today:date,connection:{},server:{}}))
  assert.match(html,/주간 비교/)
  assert.match(html,/최신 나이스 비교/)
  assert.doesNotMatch(html,/비교 CSV/)
})
