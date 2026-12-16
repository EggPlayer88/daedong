import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { render, computeHours, askHours, readCurriculum, fillSchoolGoals, targetsOf, defaults, sliceHours, hoursTotals, signed } =
  await loadBrowserModule(`
    import { renderToStaticMarkup } from 'react-dom/server'
    import { HoursOverview } from '../apps/workhub/src/timetable/studio/HoursOverview'
    export { signed } from '../apps/workhub/src/timetable/studio/HoursOverview'
    export { computeHours, askHours, hoursTotals } from '../apps/workhub/src/timetable/studio/analysis'
    export { readCurriculum, fillSchoolGoals } from '../apps/workhub/src/timetable/studio/curriculum'
    export { targetsOf } from '../apps/workhub/src/timetable/studio/register'
    export { defaults, sliceHours } from '../apps/workhub/src/timetable/studio/grid'
    export const render = props => renderToStaticMarkup(<HoursOverview {...props} onInspect={()=>{}}/>)
  `)
const check = (name, fn) => { fn(); console.log('  ✓ ' + name) }
const classes = ['1-1','1-2','1-3','2-1']
const curriculum = readCurriculum({
  year:2026, source:'합성 편제표', weeklySource:'합성 시수표', termWeeks:17, rows:[
    {grade:1,subject:'수학',firstWeekly:3,weekly:4,annual:119},
    {grade:1,subject:'과학',firstWeekly:0,weekly:0,annual:0},
  ],
}, 2026, new Set([1,2]))
const goals = targetsOf(fillSchoolGoals({
  '1-1/수학':'', '1-2/수학':'', '1-3/수학':'', '1-1/과학':'', '2-1/동아리활동':'',
}, curriculum))
// 학기별 17주간 수학을 편성하고 마지막 주의 수업만 반별로 다르게 한다.
const rows = [
  ['2026-03-02',1,'1-1',4,'과학','과학','수업·활동'],
  ['2026-03-02',1,'2-1',1,'동아리활동','동아리활동','수업·활동'],
]
for (const [term,start] of [[1,'2026-03-02'],[2,'2026-08-17']]) {
  for (let week=0; week<17; week++) {
    const day = new Date(Date.parse(start)+week*7*86400000).toISOString().slice(0,10)
    for (const [group,last] of [['1-1',2],['1-2',6],['1-3',4]]) {
      const count = term===1 ? 3 : week===16 ? last : 4
      for (let period=1; period<=count; period++) rows.push([day,term,group,period,'수학','수학','수업·활동'])
    }
  }
}
const report = computeHours(rows,goals,'2026-12-06','2026-12-07')
const view = (filters={},selected) => {
  const {items,columns} = sliceHours(report,classes,{...defaults,...filters})
  return render({classes:columns,items,curriculum,selected})
}
const table = (html,group) => {
  const match = html.match(new RegExp('<table aria-label="'+group+' 교과별 누계와 목표">([\\s\\S]*?)</table>'))
  assert.ok(match,group+' 표가 없습니다.')
  return [...match[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(row=>
    [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map(cell=>cell[1].replace(/<[^>]+>/g,'')))
}

check('기본 화면에서 반별 누계·학년 말 예상·학교 목표·부호 있는 차이와 산식을 함께 보여 준다',()=>{
  assert.equal(defaults.overview,true)
  const html = view({}, report.items.find(i=>i.className==='1-1'&&i.subject==='수학'))
  assert.equal((html.match(/<table /g)??[]).length,4)
  assert.deepEqual(table(html,'1학년 1반'),[
    ['교과','누계','학년 말','목표','차이'],
    ['수학','115','117','119','-2'],
    ['과학','1','1','0','+1'],
  ])
  assert.deepEqual(table(html,'1학년 2반')[1],['수학','115','121','119','+2'])
  assert.deepEqual(table(html,'1학년 3반')[1],['수학','115','119','119','0'])
  assert.match(html,/1학기 3 × 17 \+ 2학기 4 × 17 = 119시간/)
  assert.match(html,/1-1 수학 누계 115시간, 학년 말 예상 117시간, 목표 119시간, 차이 -2시간 상세/)
  assert.equal((html.match(/aria-expanded="true"/g)??[]).length,1)
})

check('다른 반·교과의 초과분을 상계하지 않고 목표 등록 교과만 합산한다',()=>{
  assert.deepEqual(hoursTotals(report.items),{ count:4, current:346, projected:358, target:357, missing:2, short:1 })
  const math = report.items.filter(i=>i.subject==='수학')
  assert.deepEqual(hoursTotals(math),{ count:3, current:345, projected:357, target:357, missing:2, short:1 })
  const html = view()
  assert.match(html,/부족 2시간/)
  assert.equal((html.match(/비교 교과 충족/g)??[]).length,2)
})

check('목표가 0인 교과와 미설정 교과를 구분하고 미설정에는 부족·초과 부호를 붙이지 않는다',()=>{
  assert.deepEqual([null,0,-2,2].map(signed),['—','0','-2','+2'])
  const html = view({status:'unset'})
  assert.deepEqual(table(html,'2학년 1반')[1],['동아리활동','1','1','—','—'])
  assert.match(html,/목표 미설정/)
  assert.doesNotMatch(html,/1학년 시수 현황|부족 \d+시간/)
  assert.match(view({subject:'과학'}),/목표 0시간, 차이 \+1시간 상세/)
})

check('학급·교과·부족 필터에서 해당 행만 남기고 결과 없는 학년은 숨긴다',()=>{
  const html = view({scope:'1',subject:'수학',status:'short'})
  assert.equal((html.match(/<table /g)??[]).length,1)
  assert.deepEqual(table(html,'1학년 1반').slice(1),[['수학','115','117','119','-2']])
  assert.doesNotMatch(html,/2학년 시수 현황|1학년 2반|과학/)
  assert.deepEqual(table(view({scope:'1-2'}),'1학년 2반')[1],['수학','115','121','119','+2'])
  assert.doesNotMatch(view({scope:'2',status:'short'}),/<table /)
})

check('도우미가 표와 같은 기준으로 반별 부족과 초과를 따로 집계한다',()=>{
  const result=askHours(report,'1학년 수학 비교')
  assert.match(result,/누계 345시간 · 예상 357시간 · 목표 357시간/)
  assert.match(result,/부족 1건 · 2시간 .*초과 2시간/)
  const short=askHours(report,'부족한 과목')
  assert.match(short,/부족 1건 · 2시간/)
  assert.doesNotMatch(short,/1-2 수학|1-3 수학|초과 2시간/)
})
