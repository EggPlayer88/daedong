import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { loadReplacements, mergeReplacements, parseReplacements, effectiveRegister, computeHours, optimizeMakeup, renderMonth } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { MonthSlots } from '../apps/workhub/src/timetable/studio/HourGrid'
  export const renderMonth = (rows,beforeApproval) => renderToStaticMarkup(
    <MonthSlots month="2026-12" rows={rows} beforeApproval={beforeApproval} onWeek={()=>{}} onCompare={()=>{}}/>)
  export * from '../apps/workhub/src/timetable/studio/replacements'
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/optimizer'
`)
const year=2026, date='2026-12-16'
const approved={date, className:'1-1',period:1,from:'과학',to:'수학'}
const raw={year,conflicts:0,rows:[approved]}
const archive={year,rows:[
  [date,2,'1-1',1,'과학A','과학','수업·활동'],
  [date,2,'1-1',2,'과학B','과학','수업·활동'],
  [date,2,'1-2',1,'과학A','과학','수업·활동'],
  [date,2,'1-2',2,'행사','','행사'],
]}
const merge=(rows,conflicts=0)=>mergeReplacements(archive,parseReplacements({year,conflicts,rows},year))
let n=0
async function check(name,test) {
  await test()
  n++
  console.log('  ✓ '+name)
}

await check('학년·반·날짜·교시·원과목이 일치한 교과만 한 번 변경하고 나이스 원본을 보존한다',()=>{
  const before=structuredClone(archive)
  const updated=merge([approved])
  assert.equal(updated.applied,1)
  assert.equal(updated.conflicts,0)
  assert.equal(updated.rows[0][4],'과학A')
  assert.equal(updated.rows[0][5],'수학')
  assert.deepEqual(updated.rows.slice(1),before.rows.slice(1))
  assert.deepEqual(archive,before)
  const reloaded=mergeReplacements({year, rows: updated.rows},raw)
  assert.equal(reloaded.applied,0)
  assert.equal(reloaded.conflicts,0)
  assert.strictEqual(reloaded.rows,updated.rows)
  assert.deepEqual(merge([approved]),updated)
})

await check('월별 상세는 승인 교과와 변경 전 원문을 구분하고 별칭·고사에는 승인 표시를 붙이지 않는다',()=>{
  const base={year,rows:[...archive.rows,
    [date,2,'1-1',3,'수학','수학','고사'],
    ['2027-01-04',2,'1-1',1,'수학','수학','수업·활동'],
  ]}
  const updated=mergeReplacements(base,raw)
  const current=effectiveRegister(base,updated.rows)
  const report=computeHours(updated.rows,[],'2026-12-15',date,year)
  const detail=(group,subject)=>renderMonth(report.rows.filter(r=>r[2]===group&&r[5]===subject),current.beforeApproval)
  const math=detail('1-1','수학')
  assert.match(math,/12\/16 · 1교시 · 수학 \(승인 · 변경 전 과학A\)/)
  assert.match(math,/12\/16 · 3교시 · 수학 \(고사\)/)
  assert.equal((math.match(/승인/g)??[]).length,1)
  assert.doesNotMatch(math,/01\/04/)
  assert.match(detail('1-1','과학'),/2교시 · 과학B/)
  assert.doesNotMatch(detail('1-1','과학'),/승인|1교시/)
  assert.match(detail('1-2','과학'),/1교시 · 과학A/)
  assert.doesNotMatch(detail('1-2','과학'),/승인/)
})

await check('승인으로 부족이 해소된 동일 교과를 다시 보강하지 않고 전체 편성 수는 보존한다',()=>{
  const goals=[{className:'1-1',subject:'수학',hours:1},{className:'1-1',subject:'과학',hours:1}]
  const report=source=>computeHours(source,goals,'2026-12-15',date,year)
  const free=()=>({status:'available',teacherStatus:'available',roomStatus:'available',reason:''})
  const before=report(archive.rows), after=report(merge([approved]).rows)
  assert.equal(after.projected,before.projected)
  assert.equal(optimizeMakeup(before,[],free).added.length,1)
  assert.equal(optimizeMakeup(after,[],free).added.length,0)
  assert.deepEqual(after.items.filter(i=>i.className==='1-1').map(i=>i.delta),[0,0])
  const closed=computeHours(merge([approved]).rows,goals,date,'2026-12-17',year)
  assert.equal(closed.items.find(i=>i.subject==='수학').completed,1)
})

await check('취소·후속 변경·누락·행사와 같은 교시의 여러 승인은 산입하지 않고 보류 건수를 합산한다',()=>{
  const changed={...approved,from:'미술'}
  for (const picks of [[changed],[{...approved,period:7}],[{...approved,className:'1-2',period:2}],
      [{...approved,date:'2026-12-17'}],[approved,{...approved,to:'도덕'}],[approved,approved]]) {
    const result=merge(picks,2)
    assert.strictEqual(result.rows,archive.rows)
    assert.equal(result.applied,0)
    assert.equal(result.conflicts,3)
  }
  const mixed=merge([approved,{...changed,period:2}],2)
  assert.equal(mixed.applied,1)
  assert.equal(mixed.conflicts,3)
})

await check('학년도 경계·잘못된 과목과 교시·신원과 요청 사유가 포함된 응답을 거절한다',()=>{
  assert.deepEqual(parseReplacements(raw,year),raw)
  assert.equal(parseReplacements({...raw,rows:[{...approved,date:'2027-02-28'}]},year).rows.length,1)
  for (const change of [{date:'2027-03-01'},{date:'2026-02-28'},{date:'2026-11-31'},
      {className:'1-0'},{period:'1'},{period:0},{period:21},{from:'수학'},{to:'\n수학'},{reason:'비공개'},{teacherId:'u'}]) {
    assert.throws(()=>parseReplacements({...raw,rows:[{...approved,...change}]},year))
  }
  for (const bad of [{...raw,year:2025},{...raw,rows:null},{...raw,conflicts:-1},{...raw,conflicts:'0'},{...raw,names:[]}]) {
    assert.throws(()=>parseReplacements(bad,year))
  }
})

function fixture(edit=()=>{}) {
  const member={id:'member',userId:'u',schoolId:'school',role:'school_admin',active:true,
    validFrom:'2026-03-01',validThrough:'2027-02-28'}
  const calls=[]
  const connection={
    info:()=>({basisDate:date,memberships:[member],schools:[{id:'school'}]}),
    getIdentity:async()=>({userId:'u',approved:true,profile:{role:'superadmin',is_active:true}}),
    rpcVerified:async(name,params)=>{
      calls.push([name,params])
      const response={contract:'timetable-interventions.v1',schoolId:'school',memberId:'member',data:structuredClone(raw)}
      edit(member,response)
      return response
    },
  }
  return {calls,read:()=>loadReplacements(connection,'member',year)}
}

await check('연간 승인 내역을 소속과 학년도만 담은 읽기 요청 한 번으로 가져온다',async()=>{
  const {calls,read}=fixture()
  assert.deepEqual(await read(),raw)
  assert.deepEqual(calls,[['workhub_timetable_course_hours',{p_member_id:'member',p_year:year}]])
})

await check('조회 중 권한 철회, 다른 학교·소속 응답, 조회 실패는 빈 승인 목록으로 오인하지 않는다',async()=>{
  await assert.rejects(fixture(m=>{m.active=false}).read(),{code:'CANCELLED'})
  await assert.rejects(fixture(m=>{m.role='teacher'}).read(),{code:'CANCELLED'})
  await assert.rejects(fixture((_,r)=>{r.schoolId='other'}).read(),{code:'INVALID_RESPONSE'})
  await assert.rejects(fixture((_,r)=>{r.memberId='other'}).read(),{code:'INVALID_RESPONSE'})
  await assert.rejects(fixture(()=>{throw Error('통신 중단')}).read(),{code:'QUERY_FAILED'})
  await assert.rejects(fixture((_,r)=>{delete r.data;r.error={code:'NOT_READY'}}).read(),{code:'NOT_READY'})
})

console.log('승인 보강 집계 '+n+'건 전부 통과')
