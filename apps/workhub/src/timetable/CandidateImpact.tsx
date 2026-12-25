import { useState } from 'react'
import type { CandidateImpactData } from './candidate-impact'

type Teacher = CandidateImpactData['teachers'][number]
type Course = CandidateImpactData['classes'][number]

function Delta({ from, to }: { from: number | null; to: number | null }) {
  if (from === null || to === null) return <>확인 필요</>
  if (from === to) return <>{from} <small>유지</small></>
  return <>{from} → {to} <strong>{to < from ? '감소' : '증가'}</strong></>
}

function Effect({ days, row }: { days: string[]; row: Teacher | Course }) {
  const loads = row.before.loads.map((load, i) => days[i] + ' ' + (load === row.after.loads[i] ? load : load + '→' + row.after.loads[i]))
  return <>
    <td>{loads.join(' · ')}</td>
    <td>{row.moves.length ? <>
      <span>{row.moves[0].label} · {row.moves[0].from} → {row.moves[0].to}</span>
      {row.moves.length > 1 && <details><summary>나머지 {row.moves.length - 1}개</summary>
        {row.moves.slice(1).map(move => <div key={move.id}>{move.label} · {move.from} → {move.to}</div>)}
      </details>}
    </> : '이동 없음'}</td>
  </>
}

export function CandidateImpact({ impact }: { impact: CandidateImpactData }) {
  const [filter, setFilter] = useState('moved'), [query, setQuery] = useState('')
  const { before, after, days } = impact
  const match = (row: Teacher | Course, pairs: (number | null)[][]) => {
    const needle = query.trim().toLocaleLowerCase('ko')
    if (needle && !row.label.toLocaleLowerCase('ko').includes(needle) && !row.moves.some(m => m.label.toLocaleLowerCase('ko').includes(needle))) return false
    if (filter === 'all') return true
    if (filter === 'moved') return row.moves.length > 0
    return pairs.some(([a, b]) => a !== null && b !== null && (filter === 'up' ? a < b : a > b))
  }
  const teachers = impact.teachers.filter(r => match(r, [[r.before.peak, r.after.peak], [r.before.gaps, r.after.gaps], [r.before.range, r.after.range]]))
  const classes = impact.classes.filter(r => match(r, [[r.before.pairs, r.after.pairs], [r.before.adjacent, r.after.adjacent]]))
  return <section aria-label="같은 조건의 후보 영향">
    <dl className="timetable-summary">
      <div><dt>주간 부족 시수</dt><dd>{before.missing} → {after.missing}차시</dd></div>
      {before.quality && after.quality ? <>
        <div><dt>균형 벌점</dt><dd>{before.quality.totalPenalty} → {after.quality.totalPenalty}</dd></div>
        <div><dt>교사 공강 합계</dt><dd>{before.quality.teacherGapMinutes} → {after.quality.teacherGapMinutes}분</dd></div>
        <div><dt>같은 날 강좌 중복</dt><dd>{before.quality.courseDailyPairs} → {after.quality.courseDailyPairs}쌍</dd></div>
        <div><dt>이웃한 요일 수업</dt><dd>{before.quality.courseAdjacency} → {after.quality.courseAdjacency}쌍</dd></div>
      </> : <div><dt>균형 벌점</dt><dd>계산량 한도로 생략</dd></div>}
    </dl>
    <p className="timetable-muted">비교 기준 → 선택 후보 순입니다. 주간 부족은 편성 기준 시수에서 배정 시수를 뺀 값입니다. 연간 부족은 시수 관리에서 확인하세요.</p>
    <details><summary>교사·학급별 영향과 이동 교시</summary>
      <div className="timetable-grid">
        <label>영향 검색<input value={query} placeholder="교사·학급·수업 이름" onChange={e => setQuery(e.target.value)} /></label>
        <label>영향 범위<select value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="moved">이동한 수업만</option><option value="up">부담 증가 포함</option>
          <option value="down">부담 감소 포함</option><option value="all">전체 수업</option>
        </select></label>
      </div>
      <p className="timetable-muted">한 항목이라도 늘거나 줄면 해당 목록에 나옵니다. 요일 편차는 수업이 없는 날을 포함한 최다·최소 차이입니다. 중간 공강은 첫 수업과 끝 수업 사이 빈 교시입니다. 교시 구분이 모호하면 확인이 필요합니다. 균형 벌점의 공강 합계는 수업이 가능한 시간만 분 단위로 셉니다.</p>
      {teachers.length ? <div className="timetable-foundation-table" role="region" aria-label="교사 부담 비교표" tabIndex={0}>
        <table><caption>교사 {teachers.length}명 · 차시 기준</caption><thead><tr>
          {['교사', '최대 연속', '중간 공강', '요일 편차', '요일별 시수', '이동 교시'].map(h => <th key={h} scope="col">{h}</th>)}
        </tr></thead><tbody>{teachers.map(r => <tr key={r.id}><th scope="row">{r.label}</th>
          <td><Delta from={r.before.peak} to={r.after.peak} /></td><td><Delta from={r.before.gaps} to={r.after.gaps} /></td>
          <td><Delta from={r.before.range} to={r.after.range} /></td><Effect days={days} row={r} /></tr>)}</tbody></table>
      </div> : <p>조건에 맞는 교사가 없습니다.</p>}
      <p className="timetable-muted">같은 학급·수강 집단의 같은 강좌를 비교합니다. 하루에 두 수업이면 중복 한 쌍이고, 연속 블록 하나는 한 수업입니다. 강좌가 다른 동명 과목은 따로 셉니다.</p>
      {classes.length ? <div className="timetable-foundation-table" role="region" aria-label="학급 강좌 비교표" tabIndex={0}>
        <table><caption>학급·강좌 {classes.length}개</caption><thead><tr>
          {['학급·강좌', '같은 날 중복', '이웃한 요일', '요일별 시수', '이동 교시'].map(h => <th key={h} scope="col">{h}</th>)}
        </tr></thead><tbody>{classes.map(r => <tr key={r.id}><th scope="row">{r.label}</th>
          <td><Delta from={r.before.pairs} to={r.after.pairs} /></td><td><Delta from={r.before.adjacent} to={r.after.adjacent} /></td>
          <Effect days={days} row={r} /></tr>)}</tbody></table>
      </div> : <p>조건에 맞는 학급·강좌가 없습니다.</p>}
    </details>
  </section>
}
