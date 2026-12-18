import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/shared'
  export * from '../apps/workhub/src/timetable/studio/curriculum'
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/replacements'
  export * from '../apps/workhub/src/timetable/studio/comparison'
  export * from '../apps/workhub/src/timetable/studio/agent'
`)
const date='2026-12-17', year=2026, member={id:'m',schoolId:'s'}
const register={year,cutoff:'2026-12-16',coverageEnd:date,internal:{version:7,canConfirm:true,confirmedAt:'2026-12-16T02:00:00Z',
  ranges:[{semester:2,from:date,to:date,count:3}]},desk:{sharedVersion:0,pending:0},
  rows:[[date,2,'1-1',1,'수학','수학','수업·활동'],[date,2,'1-1',2,'기술·가정','기술·가정','수업·활동'],[date,2,'1-2',1,'수학','수학','고사']],
  curriculum:{termWeeks:17,year,rows:[{grade:1,subject:'수학',firstWeekly:3,weekly:3,annual:102}]}}
const saved={...m.emptyShared(7),contract:'desk.shared.v1',schoolId:'s',memberId:'m',year,version:1,targets:[['1-1','수학',3,4]],
  history:[{version:1,section:'targets',count:1,mine:false,at:'2026-12-17T00:00:00Z'}]}
const read=(input={})=>m.readShared({...saved,...input},member,register)
const targets=m.sharedCurriculum(register.curriculum,read().targets)
assert.deepEqual(m.fillSchoolGoals({'1-1/수학':'','1-2/수학':''},targets),{'1-1/수학':'119','1-2/수학':'102'})
assert.equal(m.schoolRow(targets,'1-1','수학').weekly,4)
assert.equal(m.schoolRow(register.curriculum,'1-1','수학').weekly,3)
assert.equal(m.schoolRow(m.sharedCurriculum(register.curriculum,read({targets:[['1-1','수학',0,0]]}).targets),'1-1','수학').annual,0)
console.log('  ✓ 학급별 수정·다른 반과 교육과정 보존·주당 0과 미입력 구분')

for(const invalid of [{schoolId:'x'},{memberId:'x'},{year:2025},{deskVersion:8},{targets:[['1-1','수학',-1,5]]},
  {targets:[...saved.targets,...saved.targets]},{targets:[['2-1','수학',2,5]]},{targets:[['1-2','과학',1,3]]},
  {targets:[['1-1','수학',0,41]]},{plan:[{className:'1-1',date:'2027-03-01',period:1,from:'수학',to:'미술'}]},
  {history:[]},{history:[{...saved.history[0],version:2}]},{version:0}])assert.throws(()=>read(invalid))
assert.throws(()=>m.readShared(saved,member,{...register,internal:{...register.internal,canConfirm:false}}))
console.log('  ✓ 다른 학교·학년도·소속·판·교과·목표 범위·권한 검증')

const staff={version:7,ranges:register.internal.ranges,rows:register.rows.map(r=>[r[0],r[2],r[3],r[5],['가교사']])}
assert.deepEqual(read({staff}).staff,staff)
assert.throws(()=>read({staff,staffCurrent:false}))
assert.throws(()=>read({staff:{...staff,version:6}}))
assert.throws(()=>read({staff:{...staff,rows:staff.rows.slice(1)}}))
assert.throws(()=>read({staff:{...staff,rows:staff.rows.map(r=>[...r.slice(0,3),'미술',r[4]])}}))
console.log('  ✓ 담당 교시는 확정 기간·과목·판·누락 검산 후 사용')

const pick={date,className:'1-1',period:1,from:'수학',to:'기가'}
const before=structuredClone(register)
const applied=m.mergeReplacements(register,{year,conflicts:0,rows:[pick]})
const current=m.effectiveRegister(register,applied.rows)
const report=m.computeHours(applied.rows,[],register.cutoff,date,year)
assert.equal(report.projected,3)
assert.equal(report.items.find(i=>i.className==='1-1'&&i.subject==='기술·가정').projected,2)
assert.equal(report.items.find(i=>i.className==='1-2').projected,1)
assert.equal(current.beforeApproval.get([date,'1-1',1].join('/'))[4],'수학')
assert.equal(current.rows[0][4],'기술·가정')
assert.equal(m.compareRange(current,[{date,plans:[]}])[0].saved,'기술·가정')
const ctx={date,report,register:current,current:true,canConfirm:true}
assert.match(m.answerAgent(ctx,'1-1 12월 17일 1교시 무슨 수업이야?').text,/기술·가정/)
assert.equal(m.mergeReplacements(current,{year,conflicts:0,rows:[pick]}).applied,0)
assert.deepEqual(register,before)
console.log('  ✓ 승인 보강 별칭 정리·주간표·나이스 대조·AI 조회 일치·고사 및 원문 유지')
