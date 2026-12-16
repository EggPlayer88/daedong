import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { readCurriculum, fillSchoolGoals, currentRegister, parseRegister, computeHours, canReviewPeriod } =
  await loadBrowserModule(`
    export * from '../apps/workhub/src/timetable/studio/curriculum'
    export { parseRegister } from '../apps/workhub/src/timetable/studio/register'
    export { computeHours, canReviewPeriod } from '../apps/workhub/src/timetable/studio/analysis'
  `)
const check = (name, fn) => { fn(); console.log('  ✓ ' + name) }
const math = { grade:1, subject:'수학', firstWeekly:3, weekly:4, annual:119 }
const source = { year:2026, source:'편제표', weeklySource:'시수표' }
const data = { ...source, termWeeks:17, rows:[
  math, { grade:2, subject:'보건', firstWeekly:1, weekly:0, annual:17 },
  { grade:3, subject:'보건', firstWeekly:0, weekly:1, annual:17 },
], activityTotals:{ 1:102, 2:102, 3:114 } }
const parse = input => readCurriculum(input, 2026, new Set([1, 2, 3]))
const member = { id:'m', schoolId:'s' }
const raw = { year:2026, contract:'class-hours.v1', memberId:'m', schoolId:'s', cutoff:'2026-12-14', coverageEnd:'2027-01-06' }
const one = [raw.coverageEnd, 2, '1-1', 1, '수학', '수학', '수업·활동']

check('두 학기 주당 배당을 검산하고 한 학기 0과 기존 직접 입력을 유지한다', () => {
  const result = parse(data)
  assert.deepEqual(result, data)
  const initial = Object.freeze({'1-1/수학':'', '1-2/수학':'105', '1-3/수학':'0', '2-1/보건':'', '3-1/보건':'', '2-2/과학':''})
  assert.deepEqual(fillSchoolGoals(initial,result), {
    '1-1/수학':'119', '1-2/수학':'105', '1-3/수학':'0', '2-1/보건':'17', '3-1/보건':'17', '2-2/과학':'',
  })
})

check('구형 응답은 연간 목표만 받아들이고 주당 시수를 역산하지 않는다', () => {
  const legacy = { ...source, rows:[
    { grade:1, subject:'수학', annual:117, weekly:4 },
    { grade:2, subject:'보건', annual:null, weekly:0 },
    { grade:3, subject:'보건', annual:0, weekly:null },
  ] }
  assert.deepEqual(parse(legacy),legacy)
  assert.deepEqual(fillSchoolGoals({'1-1/수학':'','2-1/보건':'','3-1/보건':''},parse(legacy)),
    {'1-1/수학':'117','2-1/보건':'','3-1/보건':'0'})
  assert.equal(parse({...legacy,termWeeks:17}),undefined)
  assert.equal(parse({...source,rows:[math]}),undefined)
  assert.equal(parse({...source,rows:[{grade:1,subject:'수학',annual:null,weekly:null}]}),undefined)
})

check('목표 오류·주당 누락·학년 중복·다른 연도는 전체 보류하고 시수 원본은 유지한다', () => {
  for (const invalid of [
    null, [], {}, { ...data, year:2025 }, { ...data, schoolCode:'다른 학교' }, { ...data, source:' ' },
    { ...data, rows:[] }, { ...data, rows:[...data.rows,math] },
    { ...data, activityTotals:{1:102} }, { ...data, activityTotals:{1:102,2:-1,3:114} },
    ...[0, -1, 27, '17', 17.5, false, null, undefined].map(termWeeks=>({...data, termWeeks})),
  ]) assert.equal(parse(invalid), undefined)
  for (const change of [
    {annual:120}, {annual:null}, {annual:'119'}, {grade:4}, {grade:'1'}, {subject:'수학/'}, {subject:''}, {extra:0},
    ...['firstWeekly','weekly'].flatMap(k=>[undefined,null,-1,3.5,51,'3',NaN,true].map(x=>({[k]:x}))),
  ]) assert.equal(parse({...data,rows:[data.rows[1],{...math,...change}]}),undefined)
  const invalid = {...source,termWeeks:17,rows:[{...math,annual:0}]}
  const result = parseRegister({...raw,rows:[one],curriculum:invalid},member,2026)
  assert.equal(result.curriculum,undefined)
  assert.deepEqual(result.rows,[one])
})

check('학교 기준일이 바뀌면 전일까지의 편성 누계와 잔여만 바뀌고 보관 자료와 예상은 유지한다', () => {
  const read = name => JSON.parse(readFileSync(new URL('../apps/main/api/neis/_assets/'+name+'.json', import.meta.url),'utf8'))
  const {classes,periods} = read('class-hours-profile')
  const {days,catalog} = read('class-hours-2026')
  const rows = days.flatMap(([day,codes])=>codes.flatMap((code,i)=>
    code ? [[day,catalog[code-1][0],classes[Math.floor(i/periods)],i%periods+1,...catalog[code-1].slice(1)]] : []))
  const archive = Object.freeze(parseRegister({...raw,rows},member,2026))
  for (const [today,expected,completed,remaining] of [
    ['2026-12-15','2026-12-14',9441,654],
    ['2026-12-16','2026-12-15',9504,591],
    ['2026-12-17','2026-12-16',9558,537],
    ['2027-01-05','2027-01-04',10059,36],
    ['2027-04-01','2027-01-06',10095,0],
  ]){
    const active = currentRegister(archive,today)
    assert.equal(active.cutoff,expected)
    assert.equal(archive.cutoff,raw.cutoff)
    assert.equal(active.rows,archive.rows)
    const report = computeHours(active.rows,[{className:'1-1',subject:'수학',hours:153}],active.cutoff,today,active.year)
    assert.deepEqual([report.completed, report.remaining, report.projected],[completed,remaining,10095])
    if(today==='2026-12-16'){
      const item = report.items.find(i=>i.className==='1-1'&&i.subject==='수학')
      assert.deepEqual([item.completed,item.projected,item.target,item.delta],[150,158,153,5])
      assert.equal(canReviewPeriod(report,today),true)
      assert.equal(canReviewPeriod(report,expected),false)
    }
  }
  assert.throws(()=>currentRegister(archive,'2026-02-31'))
})

check('3월 1일 수업이 있는 합성 학년도도 전날을 이전 학년 수업으로 집계하지 않는다', () => {
  for (const [year,before] of [[2026,'2026-02-28'],[2028,'2028-02-29']]){
    const start = year+'-03-01'
    const archive = {year,cutoff:start,coverageEnd:year+'-03-02',rows:[[start,1,...one.slice(2)]]}
    for(const today of [year+'-01-01',start,year+'-03-02']){
      const current = currentRegister(archive,today)
      const report = computeHours(current.rows, [], current.cutoff, today, current.year)
      assert.equal(report.year,year)
      assert.equal(report.cutoff,today>start?start:before)
      assert.equal(report.completed,today>start?1:0)
      assert.equal(report.projected,1)
    }
  }
})
