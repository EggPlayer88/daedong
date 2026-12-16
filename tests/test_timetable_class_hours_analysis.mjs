import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { computeHours, askHours, makeSuggestions } = await loadBrowserModule(
  "export * from '../apps/workhub/src/timetable/studio/analysis'"
)
let count = 0
function check(name, run) {
  run()
  count++
  console.log('  ✓ ' + name)
}
const cutoff = '2026-12-14'
const lesson = (day, group, slot, subject, raw = subject, term = 2) => [day, term, group, slot, raw, subject, '수업·활동']
const rows = [
  lesson('2026-12-18', '1-1', 3, '도덕'),
  lesson('2026-12-15', '1-1', 2, '과학'),
  lesson('2026-12-16', '1-1', 2, '과학'),
  lesson('2026-12-16', '1-2', 2, '도덕'),
  lesson('2026-12-17', '1-1', 2, '미술'),
  lesson('2026-12-14', '1-1', 1, '도덕', '도덕B'),
  lesson('2026-03-03', '1-1', 1, '도덕', '도덕A', 1),
  lesson('2026-03-03', '1-1', 2, '주제선택', '주제선택(도덕)', 1),
  lesson('2026-12-14', '3-1', 3, '수학'),
  lesson('2026-12-14', '3-2', 3, '수학'),
  lesson('2027-01-06', '3-2', 2, '수학'),
  ['2026-08-13', 1, '1-1', 5, '방학', '', '학기 경계'],
  ['2026-12-16', 2, '1-1', 3, '검사', '', '행사'],
  ['2026-12-17', 2, '1-1', 6, '고사', '', '고사'],
]
const goal = (className, subject, hours) => ({ className, subject, hours })
const targets = [goal('1-1','도덕',6), goal('1-1','과학',1), goal('1-2','도덕',0), goal('3-1','수학',2), goal('3-2','수학',2)]
const report = computeHours(rows, targets, cutoff)
const item = (g,s) => report.items.find(i => i.className === g && i.subject === s)
const ask = question => askHours(report, question)
check('학년도 안의 교시만 세고, 기준일 당일 포함 누계와 예정·제외·자료 끝을 구분한다', () => {
  assert.equal(report.year,2026)
  assert.equal(report.yearEnd,'2027-02-28')
  assert.equal(report.coverageStart,'2026-03-03')
  assert.equal(report.coverageEnd,'2027-01-06')
  assert.equal(report.excluded,3)
  assert.equal(report.completed,5)
  assert.equal(report.remaining,6)
  assert.equal(report.projected,11)
  assert.equal(report.rows.length,11)
  assert.deepEqual(report, computeHours([...rows].reverse(), [...targets].reverse(), cutoff))
  assert.equal(rows[0][0],'2026-12-18')
  assert.notEqual(report.rows[0], rows[6])
})
check('교사·과목 원문이 달라도 같은 학급 과목으로 합산하고 주제선택은 별도로 둔다', () => {
  assert.deepEqual(item('1-1','도덕'), {
    className:'1-1', subject:'도덕', completed:2, remaining:1, projected:3, target:6, delta:-3, status:'short',
  })
  assert.equal(item('1-1','주제선택').completed,1)
  assert.equal(item('1-1','주제선택').target,null)
  assert.equal(item('1-1','주제선택').delta,null)
  assert.equal(item('1-1','주제선택').status,'unset')
  assert.equal(item('1-2','도덕').status,'surplus')
  assert.equal(item('3-2','수학').status,'met')
  assert.equal(item('3-1','수학').delta,-1)
})
check('같은 교시의 단순 중복은 한 번만 세고 과목·학기·제외 구분의 충돌은 거절한다', () => {
  const r = computeHours([...rows, rows[1], rows.at(-1), lesson(cutoff,'1-1',1,'도덕','도덕C')], targets, cutoff)
  assert.equal(r.duplicates,3)
  assert.equal(r.projected,report.projected)
  assert.equal(r.excluded,report.excluded)
  for (const extra of [lesson(cutoff,'1-1',1,'과학'), lesson(cutoff,'1-1',1,'도덕','도덕',1), lesson('2026-12-16','1-1',3,'도덕')]) {
    assert.throws(() => computeHours([...rows, extra],targets,cutoff), /서로 다릅니다/)
  }
})
check('아직 편성되지 않은 목표와 목표 미설정을 구분하고 윤년 학년 말도 계산한다', () => {
  const r = computeHours([lesson('2024-02-29','1-1',1,'수학')], [goal('1-1','영어',1)], '2024-01-01')
  assert.equal(r.year,2023)
  assert.equal(r.yearEnd,'2024-02-29')
  assert.equal(r.items.find(i => i.subject === '영어').delta,-1)
  assert.equal(r.items.find(i => i.subject === '수학').delta,null)
  assert.equal(r.remaining,1)
  assert.match(askHours(computeHours([],[],cutoff),'도덕'),/시간표가 없습니다/)
})
check('잘못된 날짜·학년도·학급·교시·학기·과목·음수·중복 목표를 거절한다', () => {
  for (const date of ['2026-02-29','2026-02-27','2027-03-01','2026-12-1','']) {
    assert.throws(() => computeHours([lesson(date,'1-1',1,'도덕')],[],cutoff))
  }
  for (const [index,bad] of [[1,0],[2,'1-0'],[3,0],[3,21],[3,1.5],[4,null],[5,''],[5,' 도덕'],[6,'휴업·방학']]) {
    const row = [...rows[0]]
    row[index] = bad
    assert.throws(() => computeHours([row],[],cutoff))
  }
  for (const hours of [-1,1.5,'10',null,NaN,Infinity,2001]) assert.throws(() => computeHours(rows,[goal('1-1','도덕',hours)],cutoff))
  assert.throws(() => computeHours(rows,[targets[0],targets[0]],cutoff),/중복/)
  assert.throws(() => computeHours(null, [], cutoff))
  assert.throws(() => computeHours([], [], '2026-12-40'))
})
check('보강은 같은 학급의 남은 초과분만 제안하며 맞교환은 양쪽 날짜·교시와 시수 불변을 명시한다', () => {
  const before = structuredClone(report)
  const options = makeSuggestions(report,item('1-1','도덕'))
  assert.deepEqual(options.map(x => x.kind),['makeup','exchange'])
  assert.match(options[0].text,/2026-12-15 2교시 과학 → 도덕 1시간/)
  assert.match(options[0].text,/변경해야 반영/)
  assert.match(options[1].text,/2026-12-15 2교시 과학 ↔ 2026-12-18 3교시 도덕/)
  assert.match(options[1].text,/연간 시수는 그대로/)
  assert.match(options[1].text,/교사·교실/)
  for (const o of options) {
    assert.equal(o.date,'2026-12-15')
    assert.equal(o.period,2)
  }
  assert.equal(makeSuggestions(report,item('1-1','도덕'),1).length,1)
  assert.deepEqual(report,before)
})
check('지필고사는 시수에 포함하고 보강·맞교환의 양쪽 후보에서는 제외한다',()=>{
  const exam=(day,subject)=>[day,2,'1-1',1,subject,subject,'고사']
  const data=[exam('2026-12-15','과학'),exam('2026-12-17','도덕'),lesson(cutoff,'1-1',2,'과학')]
  const r=computeHours(data,targets,cutoff)
  assert.equal(r.items.find(i=>i.className==='1-1'&&i.subject==='과학').delta,1)
  assert.deepEqual(makeSuggestions(r,item('1-1','도덕')).map(s=>s.kind),['review'])
  const earlier=computeHours([...data,lesson('2026-12-16','1-1',3,'과학')],targets,cutoff)
  assert.deepEqual(makeSuggestions(earlier,item('1-1','도덕')).map(s=>s.date),['2026-12-16'])
  assert.match(askHours(r,'1-1 12월 15일'),/과학 \(고사\)/)
  assert.match(askHours(r,'1-1 지필고사 몇 시간?'),/교과 고사 합계 2시간/)
  assert.match(askHours(r,'1-1 과학 고사 몇 시간?'),/교과 고사 합계 1시간/)
  assert.match(askHours(r,'자기주도학습도 포함해?'),/지필고사.*포함.*자기주도학습은 제외/)
})
check('오늘과 자료 기준일을 구분해 지난 예정 수업과 토·일요일을 후보에서 제외한다', () => {
  const data = [...rows,lesson('2026-12-19','1-1',1,'과학'),lesson('2026-12-20','1-1',1,'과학'),lesson('2026-12-21','1-1',2,'도덕')]
  const r = computeHours(data,targets,cutoff,'2026-12-16')
  assert.equal(r.completed,report.completed)
  assert.equal(r.remaining,report.remaining+3)
  const options = makeSuggestions(r,item('1-1','도덕'))
  assert.deepEqual(options.map(o => o.kind),['makeup','exchange'])
  assert.ok(options.every(o => o.date === '2026-12-16' && o.period === 2))
  assert.match(options[1].text,/2026-12-21 2교시 도덕/)
  assert.doesNotMatch(askHours(r,'1-1 남은 과학 언제?'), /2026-12-15/)
  const later = computeHours(data,targets,cutoff,'2026-12-19')
  assert.equal(makeSuggestions(later,item('1-1','도덕'))[0].kind,'review')
  assert.throws(() => computeHours(data,targets,cutoff,'2026-02-31'))
})
check('자료 없는 날짜를 보강일로 채우지 않고 다른 학급의 초과 시수·과거 수업을 쓰지 않는다', () => {
  assert.match(makeSuggestions(report,item('3-1','수학'))[0].text,/후보가 없습니다/)
  assert.match(makeSuggestions(report,item('1-1','미술'))[0].text,/목표 시수를 입력/)
  assert.match(makeSuggestions(report,item('3-2','수학'))[0].text,/보강할 시수가 없습니다/)
  const after = computeHours(rows,targets,'2027-01-06')
  assert.equal(after.remaining,0)
  assert.deepEqual(makeSuggestions(after,item('1-1','도덕')).map(s => s.kind), ['review'])
})
check('한국어 질문에 학급·교과 누계와 예정, 목표 차이, 미설정, 초과 조건을 구분한다', () => {
  assert.match(ask('1학년 1반 도덕 몇 시간?'),/1-1 도덕 · 누계 2시간 \+ 예정 1시간 = 예상 3시간 · 목표 6시간 · 3시간 부족/)
  assert.match(ask('3-1 수학 부족한 수업 찾아줘'),/3-1 수학 .*1시간 부족/)
  assert.match(ask('1-1 도덕 보강 추천'),/시간표를 변경해야 반영/)
  assert.match(ask('미술 부족해?'),/목표 미설정/)
  assert.doesNotMatch(ask('2시간 이상 부족한 과목'),/3-1 수학/)
  assert.match(ask('1학년 초과한 수업'),/1-1 과학 .*1시간 초과/)
  assert.match(ask('3학년 수학 시수 비교'),/학급 간 최대 차이 1시간/)
  assert.match(ask('1학년 1반과 2반 도덕 비교'),/학급 간 최대 차이 2시간/)
  assert.match(ask('1-1 도덕'),/2027-01-06/)
})
check('기간과 교시를 학급 표기와 구분하고 월·학기 조회에는 연간 부족 판정을 섞지 않는다', () => {
  for (const q of ['12월 16일 1-1 2교시', '1학년 1반 2026-12-16 2교시']) {
    assert.match(ask(q), /1-1 2026-12-16 2교시 과학/)
    assert.doesNotMatch(ask(q),/1-2|초과|부족/)
  }
  assert.match(ask('1학년 1반 1학기 도덕 시수'),/1-1 도덕 1시간/)
  assert.match(ask('3-2 1월 6일 수학'),/2027-01-06 2교시 수학/)
  assert.match(ask('1-1 12월 과학'),/1-1 과학 2시간/)
  assert.match(ask('1-1 12월 16일 3교시'),/집계된 수업이 없습니다/)
  assert.match(ask('2월 3일 1-1 수학'),/조회 기간 밖/)
  assert.match(ask('2월 31일 1-1 도덕'),/날짜를 확인/)
})
check('상대 날짜는 조회일에서 계산하고 미등록 과목이나 기간을 다른 자료로 대체하지 않는다', () => {
  const source = computeHours(rows,targets,cutoff,'2026-12-16')
  assert.match(askHours(source,'1학년 1반 오늘 2교시'), /2026-12-16 2교시 과학/)
  assert.match(askHours(source,'내일 1-1 2교시'), /2026-12-17 2교시 미술/)
  assert.match(askHours(source,'1-1 과학 앞으로 몇 시간?'), /합계 1시간/)
  assert.match(askHours(source,'1-1 일본어 몇 시간?'), /과목명을 확인/)
  assert.match(askHours(source,'1-1 1학기와 2학기 도덕'), /한 학기/)
  assert.match(askHours(source,'3-1 내일과 모레 2교시'), /하루/)
})
check('다른 과목명에 들어있는 국어와 일반적인 시수 정보는 과목으로 잘못 읽지 않는다', () => {
  const source = computeHours(['국어','정보','기술·가정','진로와 직업'].map((s,i) => lesson(cutoff,'1-1',i+1,s)),[],cutoff)
  assert.match(askHours(source,'1-1 중국어 몇 시간?'), /과목명을 확인/)
  assert.doesNotMatch(askHours(source,'1-1 국어 시수 정보'), /1-1 정보/)
  assert.match(askHours(source,'1-1 국어와정보 비교'), /1-1 정보/)
  for (const name of ['기술·가정','기술 가정','기술가정']) assert.match(askHours(source,'1-1 '+name+' 몇시간?'), /1-1 기술·가정/)
  assert.match(askHours(source,'1-1 진로와직업 부족해?'), /진로와 직업 · 예상 1시간/)
})
check('글을 입력해도 시간표 변경·교사 실적 추정·외부 호출은 없다', () => {
  const before = structuredClone(report)
  assert.match(ask('1-1 도덕 시간표 바꿔줘'),/변경되지 않았습니다/)
  assert.match(ask('1학년 교사별 도덕 실적'),/교사별 실적은 확인할 수 없습니다/)
  assert.match(ask(''),/학급과 과목/)
  assert.match(ask('9-9 도덕 몇 시간?'),/조건에 맞는/)
  assert.deepEqual(report,before)
})
console.log(`학급 시수 분석 ${count}건 전부 통과`)
