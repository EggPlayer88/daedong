import { useEffect, useMemo, useRef, useState } from 'react'
import type { BrowserCandidate } from '../../../../packages/timetable/src/browser-portfolio'
import { TimetableBoard } from './TimetableBoard'
import { CandidateImpact } from './CandidateImpact'
import { candidateImpact } from './candidate-impact'
import { timetableLabels } from './display-labels'
import type { TimetableBasis } from './contracts'

type Props = {
  basis: TimetableBasis
  candidates: (BrowserCandidate | Pick<BrowserCandidate, 'placements'>)[]
  disabled: boolean
  hasDraft: boolean
  onAdopt(index: number): void
  onDismiss(): void
}

const measures: [string, (entry: BrowserCandidate) => number, string][] = [
  ['균형 벌점', x => x.quality.totalPenalty, '점'],
  ['전체 중간 공강', x => x.gaps, '교시'],
  ['개인 최다 공강', x => x.maxGaps, '교시'],
  ['최대 연속 수업', x => x.longest, '교시'],
  ['4교시 이상 연속', x => x.runs, '건'],
  ['하루 3교시 이상 몰림', x => x.triples, '건'],
  ['이웃한 요일 수업', x => x.quality.courseAdjacency, '쌍'],
  ['선호 벌점', x => x.quality.preferencePenalty, '점'],
]

export function TimetableBrowserCandidates({ basis, candidates, disabled, hasDraft, onAdopt, onDismiss }: Props) {
  const [choice, setChoice] = useState({ candidates, index: 0 })
  const [against, setAgainst] = useState(0)
  const [resource, setResource] = useState(() => basis.resources.find(r => r.kind === 'class')?.id ?? '')
  const [compare, setCompare] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const labels = useMemo(() => timetableLabels(basis.resources), [basis])
  const index = choice.candidates === candidates ? choice.index : 0
  const selected = candidates[index]
  const prior = candidates[against] && against !== index ? against : index === 0 ? 1 : 0
  const baseline = candidates[prior]
  const impact = useMemo(() => compare && baseline && selected
    ? candidateImpact(basis, baseline.placements, selected.placements) : null,
    [compare, basis, baseline, selected])
  useEffect(() => { heading.current?.focus() }, [candidates])
  if (!selected) return null
  const title = `${index + 1}안`
  const measured = candidates.filter((row): row is BrowserCandidate => 'quality' in row)
  return <section className="tt-browser-candidates" aria-label="배치 후보 검토">
    <h3 tabIndex={-1} ref={heading} className="timetable-editor-heading">
      필수 조건을 통과한 후보 {candidates.length}개
    </h3>
    {candidates.length < 3 && <p>이번 계산에서 확인한 후보만 표시합니다. 다른 배치가 불가능하다는 뜻은 아닙니다.</p>}
    {measured.length === candidates.length ? <>
    <p className="timetable-muted">균형 벌점이 낮을수록 좋습니다. {baseline && '후보 번호를 누르면 아래에서 학급별·교사별 시간표를 확인할 수 있습니다.'}</p>
    <div className="tt-browser-table" role="region" aria-label="배치 후보 비교표" tabIndex={0}>
      <table>
        <thead><tr><th scope="col">비교 항목</th>{candidates.map((_, i) =>
          <th scope="col" key={i}><button type="button" className="secondary" aria-pressed={index === i}
            onClick={() => setChoice({ candidates, index: i })}>{i + 1}안</button></th>)}</tr></thead>
        <tbody>{measures.map(([name, value, suffix]) => (
          <tr key={name}><th scope="row">{name}</th>{measured.map((row, i) =>
            <td key={i} className={i === index ? 'tt-active-candidate' : undefined}>{value(row).toLocaleString('ko-KR')}{suffix}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
    <p className="timetable-muted">
      공강은 첫 수업과 마지막 수업 사이 빈 교시입니다. 4교시 이상 연속은 교사별 해당 일수를 합산하고, 몰림은 같은 학급·강좌에서 하루 3교시 이상인 날을 셉니다.
    </p>
    </> : <p>추가 비교 없이 필수 조건을 통과한 한 안을 먼저 보여 드립니다. 배치를 확인한 뒤 직접 반영해 주세요.</p>}
    {baseline && <details onToggle={event => setCompare(event.currentTarget.open)}>
      <summary>후보 간 교사·학급별 차이 확인</summary>
      <label>비교 기준
        <select aria-label="비교 기준" value={prior} onChange={event => setAgainst(Number(event.target.value))}>
          {candidates.map((_, i) => i !== index && <option key={i} value={i}>{i + 1}안</option>)}
        </select>
      </label>
      <p>{prior + 1}안 → {title}</p>
      {impact && <CandidateImpact impact={impact} />}
    </details>}
    <label>{title}에서 볼 대상
      <select aria-label={`${title}에서 볼 대상`} value={resource} onChange={event => setResource(event.target.value)}>
        <option value="">전체 수업</option>
        {basis.resources.map(row => <option key={row.id} value={row.id}>{labels.get(row.id)}</option>)}
      </select>
    </label>
    <TimetableBoard basis={basis} placements={selected.placements} filterResourceId={resource}
      previewName={`${title} 미리보기 · ${labels.get(resource) ?? '전체 수업'}`} disabled onSelect={() => {}} />
    <p>{hasDraft ? '선택한 안을 반영하면 기존 작업 배치가 바뀝니다.' : '선택한 안을 반영해야 편집을 시작할 수 있습니다.'}
      {' '}서버에 저장하거나 교사에게 공개하지 않습니다.</p>
    <div className="timetable-actions">
      <button type="button" disabled={disabled} onClick={() => onAdopt(index)}>{title}을 작업 초안에 반영</button>
      <button type="button" className="secondary" disabled={disabled} onClick={onDismiss}>후보 비교 닫기</button>
    </div>
  </section>
}
