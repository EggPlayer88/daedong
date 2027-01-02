import type { Anchor } from './guided-contracts'
import { GUIDED_LIMITS } from './guided-contracts'
import type { GuidedCandidate } from './guided-suggestions'
import { guidedLocation } from './GuidedAnchorPicker'

const kinds = {
  text: '짧은 글',
  longtext: '여러 줄 글',
  number: '숫자',
  date: '날짜',
  select: '선택 항목',
}

interface Props {
  id: string
  number: number
  anchor: Anchor
  row: GuidedCandidate
  recommended: boolean
  selected: boolean
  locked: boolean
  onChoose: (chosen: boolean) => void
  onChange: (patch: Partial<GuidedCandidate>) => void
}

export function GuidedCandidateRow({
  id, number, anchor, row, recommended, selected, locked, onChoose, onChange,
}: Props) {
  return (
    <fieldset className="guided-candidate" disabled={locked} aria-labelledby={`${id}-position`}>
      <label className="documents-check">
        <input
          type="checkbox"
          aria-label={`제안 선택 ${number}`}
          aria-describedby={`${id}-position ${id}-context`}
          checked={selected}
          onChange={event => onChoose(event.target.checked)}
        />
        <span id={`${id}-position`}>
          <strong>{recommended ? '추천' : '직접 확인'} {number}</strong>
          <span className="documents-muted">{guidedLocation(anchor)}</span>
        </span>
      </label>
      <div>
        <label htmlFor={`${id}-label`} id={`${id}-context`} className="documents-muted">
          {row.context.trim() ? `앞 문단 · ${row.context}` : '앞 문단 정보 없음'}
        </label>
        <input
          type="text"
          id={`${id}-label`}
          aria-label={`제안 질문 ${number}`}
          aria-describedby={`${id}-position ${id}-context`}
          placeholder="질문 입력"
          value={row.label}
          maxLength={200}
          onChange={event => onChange({ label: event.target.value })}
        />
        <details>
          <summary>
            답변 형식 · {kinds[row.kind]}{row.required ? ' · 필수' : ' · 선택'}
          </summary>
          <div className="guided-candidate-options">
            <label>
              답변 형식
              <select
                aria-label={`제안 답변 형식 ${number}`}
                value={row.kind}
                onChange={event => onChange({
                  kind: event.target.value as GuidedCandidate['kind'],
                  options: event.target.value === 'select' ? [''] : [],
                })}
              >
                {Object.entries(kinds).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label>
              최대 글자 수
              <input
                aria-label={`제안 최대 글자 수 ${number}`}
                type="number"
                min={1}
                max={GUIDED_LIMITS.maxAnswerCharacters}
                value={row.maxLength}
                onChange={event => onChange({ maxLength: Number(event.target.value) })}
              />
            </label>
            <label className="documents-check">
              <input
                type="checkbox"
                checked={row.required}
                onChange={event => onChange({ required: event.target.checked })}
              />
              필수 답변
            </label>
            {row.kind === 'select' && (
              <label>
                선택 항목 · 한 줄에 하나
                <textarea
                  aria-label={`제안 선택 항목 ${number}`}
                  value={row.options.join('\n')}
                  onChange={event => onChange({ options: event.target.value.split('\n') })}
                />
              </label>
            )}
          </div>
        </details>
      </div>
    </fieldset>
  )
}
