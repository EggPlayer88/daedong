import { useMemo, useState } from 'react'
import { days } from './designer-model'
import { draftFairness } from './draft-fairness'
import type { Placement, TimetableBasis } from './contracts'

type Review = NonNullable<ReturnType<typeof draftFairness>>
type Row = Review['teachers'][number] | Review['classes'][number]
type Props = {
  basis: TimetableBasis; placements: Placement[]; locks: string[]; disabled: boolean
  onInspect(resourceId: string, lessonId: string): void
}

function Details({ rows, teacher, disabled, onInspect }: Pick<Props, 'disabled' | 'onInspect'> & {
  rows: Row[]; teacher?: boolean
}) {
  const [query, setQuery] = useState('')
  const name = teacher ? '교사' : '학급'
  const title = teacher ? '교사별 수업 부담과 요일 분포' : '학급별 과목 분산'
  const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase('ko')
  const shown = rows.filter(row => normalize(row.label).includes(normalize(query)))
  return <details>
    <summary>{title} · {rows.length}{teacher ? '명' : '개'}</summary>
    <p className="timetable-muted">{teacher
      ? '점심을 포함한 4연속 일수, 오전 1~4교시, 최대 연속, 공강 순으로 봅니다. 공강은 첫 수업과 마지막 수업 사이의 빈 교시입니다.'
      : '3차시 몰림은 같은 과목이 하루 3차시 이상인 건수입니다. 별도 수업이 같은 날 두 번 이상이면 반복으로 세고, 한 블록은 한 번으로 봅니다. 이웃한 요일은 수업일 수에 따라 불가피할 수 있습니다.'}</p>
    <label>{name} 찾기<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
    {shown.length ? <div className="tt-browser-table" tabIndex={0} role="region" aria-label={title}>
      <table>
        <thead><tr><th scope="col">{name}</th>
          {teacher ? <><th scope="col">4연속</th><th scope="col">오전</th><th scope="col">최대 연속</th><th scope="col">공강</th></>
            : <><th scope="col">3차시 몰림</th><th scope="col">하루 반복</th><th scope="col">이웃한 요일</th></>}
          <th scope="col">주간 시수</th><th scope="col">요일별 시수</th><th scope="col">먼저 살펴볼 수업</th></tr></thead>
        <tbody>{shown.map(row => <tr key={row.id}>
          <th scope="row">{row.label}</th>
          {'runs' in row ? <><td>{row.runs}일</td><td>{row.morningRuns}일</td><td>{row.peak}교시</td><td>{row.gaps}교시</td></>
            : <><td>{row.triples}건</td><td>{row.repeats}건</td><td>{row.adjacent}쌍</td></>}
          <td>{row.hours}차시</td>
          <td>{row.daily.map(d => days[d.day - 1] + ' ' + d.periods).join(' · ')}</td>
          <td>{row.pick ? <button className="secondary" type="button" disabled={disabled}
            aria-label={row.label + ' · ' + row.pick.label + ' 조정 검토'}
            onClick={() => onInspect(row.id, row.pick!.lessonId)}>
            <small>{row.pick.reason}</small>{row.pick.label} 조정 검토
          </button> : '추천 보류'}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p role="status">{teacher ? '일치하는 교사가 없습니다.' : '일치하는 학급이 없습니다.'}</p>}
  </details>
}

export function TimetableDraftFairness({ basis, placements, locks, disabled, onInspect }: Props) {
  const result = useMemo(() => draftFairness(basis, placements, locks), [basis, placements, JSON.stringify(locks)])
  if (!result) return <p className="timetable-muted">세부 형평성 계산을 보류합니다. 필수 조건과 교시 구분, 자료 규모를 확인하세요.</p>
  const { candidate, teachers, classes } = result
  const first = [teachers.find(t => t.pick), classes.find(c => c.pick && c.repeats)].filter(row => !!row)
  return <section className="tt-draft-fairness" aria-label="교사별·학급별 형평성">
    <h3>교사별·학급별 형평성</h3>
    <p role="status">균형 벌점 {candidate.quality.totalPenalty}점 · 4연속 주 3일 이상 {candidate.frequentTeachers}명 · 오전 4연속 {candidate.morningRuns}건 ·
      {' '}개인 최다 공강 {candidate.maxGaps}교시 · 같은 과목 3차시 몰림 {candidate.triples}건</p>
    {first.length > 0 && <div className="tt-browser-staff">
      {first.map(row => <button key={row.id} type="button" className="secondary" disabled={disabled}
        onClick={() => onInspect(row.id, row.pick!.lessonId)}>
        <small>{row.label} · {row.pick!.reason}</small>{row.pick!.label} 조정 검토
      </button>)}
    </div>}
    <p className="timetable-muted">배정된 수업 기준입니다. 고정 수업은 추천에서 뺍니다. 조정 검토를 누르면 이동·맞교환 가능 여부를 확인할 수 있습니다. 초안은 그대로 유지됩니다.</p>
    <Details rows={teachers} teacher disabled={disabled} onInspect={onInspect} />
    <Details rows={classes} disabled={disabled} onInspect={onInspect} />
  </section>
}

export function DraftBurdenChanges({ basis, before, after }: {
  basis: TimetableBasis; before: Placement[]; after: Placement[]
}) {
  const a = useMemo(() => draftFairness(basis, before), [basis, before])
  const b = useMemo(() => draftFairness(basis, after), [basis, after])
  if (!a || !b) return null
  const change = (name: string, x: number, y: number) => x === y ? '' : name + ' ' + x + ' → ' + y
  const updates = [...b.teachers, ...b.classes].map(row => {
    const old = 'runs' in row ? a.teachers.find(t => t.id === row.id) : a.classes.find(c => c.id === row.id)
    if (!old) return null
    const parts = 'runs' in row && 'runs' in old ? [
      change('4연속 일수', old.runs, row.runs), change('오전 4연속 일수', old.morningRuns, row.morningRuns),
      change('최대 연속 교시', old.peak, row.peak), change('중간 공강', old.gaps, row.gaps), change('요일 시수 편차', old.range, row.range),
    ] : 'triples' in row && 'triples' in old ? [
      change('3차시 몰림', old.triples, row.triples), change('하루 반복', old.repeats, row.repeats),
      change('이웃한 요일', old.adjacent, row.adjacent),
    ] : []
    return parts.some(Boolean) ? <div key={row.id}><b>{row.label}</b>{parts.filter(Boolean).join(' · ')}</div> : null
  })
  return <div className="tte-impact" role="group" aria-label="형평성 변화">
    <strong>교사·학급별 부담 변화</strong>
    {updates.some(Boolean) ? updates : <p>연속 수업·공강·요일 시수 편차와 과목 분산 지표는 같습니다.</p>}
    <p>균형 벌점 {a.candidate.quality.totalPenalty} → {b.candidate.quality.totalPenalty}점 · 낮을수록 좋습니다.</p>
  </div>
}
