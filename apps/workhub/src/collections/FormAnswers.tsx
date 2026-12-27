import { useId, useRef, useState } from 'react'
import { formGuide } from './form-guidance'
import { AnswerNotes } from './AnswerNotes'
import { revealHelp } from './focus-help'
import type { AssistantServer } from '../assistant/contracts'
import { FormAssistant } from './FormAssistant'
import { answerValues, fieldAnswerError, suggestedNumber, limits, type Plan } from './quick-form'

interface Props {
  plan: Plan
  unit: string
  value: string
  change: (text: string) => void
  ai?: AssistantServer
  memberId: string
  disabled: boolean
  preview?: boolean
}
export function FormAnswers({ plan, unit, value, change, ai, memberId, disabled, preview }: Props) {
  const prefix = useId()
  const [undo, setUndo] = useState<{ before: string; after: string; label: string }>()
  const [visited, setVisited] = useState<number[]>([])
  const container = useRef<HTMLDivElement>(null)
  const values = answerValues(plan, value, unit)
  if (!values) return <p role="alert">저장된 응답 형식이 달라 원문을 유지합니다. 담당자에게 확인해 주세요.</p>
  function apply(next: string[]) {
    const after = JSON.stringify(next)
    if (disabled || preview || after.length > limits.maxAnswer || after === value) return
    const changed = plan.fields.filter((_, i) => values![i] !== next[i])
    const label = changed.length === 1 ? changed[0].label : '답변 ' + changed.length + '개'
    setUndo({ before: value, after, label })
    change(after)
    requestAnimationFrame(() => revealHelp(container.current?.querySelector<HTMLElement>('.ca-undo') ?? null))
  }
  function update(i: number, v: string, suggestion = false) {
    const next = values!.map((val, n) => (i === n ? v : val))
    if (suggestion) apply(next)
    else {
      setUndo(undefined)
      change(JSON.stringify(next))
    }
  }
  const errors = plan.fields.map((f, i) => f.kind === 'unit' ? '' : fieldAnswerError(f, values[i]))
  const answered = plan.fields.filter((f, i) => f.kind !== 'unit' && f.required && !errors[i]).length
  const guide = formGuide(plan.fields)
  const checks = guide?.code === 'checks'
  const review = checks ? values.flatMap((v,i) => v === '아니오' ? [i] : []) : []
  const missing = errors.findIndex(Boolean)
  const multiline = plan.fields.filter(f => f.kind !== 'unit').length > 1
  const total = plan.fields.filter((f) => f.kind !== 'unit' && f.required).length
  return (
    <div className="qf-answers" ref={container}>
      <div className="qf-inline">
        <strong>{preview ? '교사 화면 미리보기' : '작성할 항목'}</strong>
        {total > 0 && <small>{preview ? '필수 ' + total + '개' : '필수 ' + answered + ' / ' + total}</small>}
      </div>
      {guide && <p className="cs-muted">{guide.teacher}</p>}
      {!preview && !checks && multiline && <AnswerNotes fields={plan.fields} values={values}
        memberId={memberId} server={ai} disabled={disabled} apply={apply}/>}
      {!preview && undo?.after === value && <div className="ci-line">
        <span role="status">{undo.label} · 반영 완료</span>
        <button className="ca-undo" type="button" disabled={disabled}
          onClick={() => { change(undo.before); setUndo(undefined) }}>반영 취소</button>
      </div>}
      <div className={plan.format === 'xlsx' ? 'qf-grid' : 'qf-stack'}>
        {plan.fields.map((f, i) => {
          const error = !preview && (values[i] || visited.includes(i)) ? errors[i] : ''
          const correction = error && suggestedNumber(f, values[i])
          if (checks && f.kind === 'choice') return (
            <div key={f.id} role="group" aria-label={f.label} className="qf-inspect">
              <span>{f.label} {!f.required && <small>선택</small>}</span>
              <div className="cs-actions">
                {f.choices?.map((c,n) => <button key={c} type="button"
                  data-answer-index={n === 0 ? i : undefined} aria-pressed={values[i] === c}
                  disabled={disabled || preview}
                  onClick={() => update(i,values[i] === c ? '' : c)}>
                  {values[i] === c && <span aria-hidden="true">✓ </span>}{c}
                </button>)}
              </div>
            </div>
          )
          const common = {
            'data-answer-index': i,
            'aria-invalid': !!error,
            'aria-describedby': error ? prefix + i : undefined,
            onBlur: () => { if (!visited.includes(i)) setVisited([...visited, i]) },
            value: values[i],
            required: f.required,
            disabled: disabled || preview || f.kind === 'unit',
            'aria-label': f.label,
          }
          return (
            <div key={f.id} className={f.kind === 'long' ? 'qf-wide' : ''}>
              <label>
                <span>
                  {f.label} <small>{f.kind === 'unit' ? '자동 입력' : f.required ? '필수' : '선택'}</small>
                </span>
                {f.kind === 'choice' ? (
                  <select {...common} onChange={(e) => update(i, e.target.value)}>
                    <option value="">선택해 주세요</option>
                    {f.choices?.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : f.kind === 'long' ? (
                  <textarea
                    {...common}
                    rows={3}
                    placeholder={!preview && ai ? '핵심만 적어도 AI로 문장을 다듬을 수 있어요.' : undefined}
                    maxLength={limits.maxAnswer}
                    onChange={(e) => update(i, e.target.value)}
                  />
                ) : (
                  <input
                    {...common}
                    type={f.kind === 'date' ? 'date' : 'text'}
                    inputMode={f.kind === 'count' ? 'numeric' : f.kind === 'number' ? 'decimal' : undefined}
                    placeholder={f.kind === 'count' ? '0 이상' : undefined}
                    maxLength={limits.maxAnswer}
                    onChange={(e) => update(i, e.target.value)}
                  />
                )}
              </label>
              {error && <div className="ca-error" id={prefix + i}>
                <small>{error}</small>
                {correction && <button type="button" disabled={disabled}
                  onClick={() => update(i, correction, true)}>숫자 {correction} 적용</button>}
              </div>}
              {ai && f.kind === 'long' && values[i].trim() && !preview && (
                <FormAssistant
                  server={ai}
                  disabled={disabled}
                  memberId={memberId}
                  format={plan.format}
                  fields={[f]}
                  value={values[i]}
                  canApply={body => JSON.stringify(values.map((v, n) => i === n ? body : v)).length <= limits.maxAnswer}
                  onApply={(_, body) => {
                    if (body) update(i, body, true)
                  }}
                />
              )}
            </div>
          )
        })}
      </div>
      {!preview && multiline && missing >= 0 && <div className="ci-line ca-remaining">
        <button type="button" disabled={disabled} onClick={() => {
          const field = container.current?.querySelector<HTMLElement>('[data-answer-index="' + missing + '"]')
          revealHelp(field ?? null)
        }}>다음 확인 · {plan.fields[missing].label}</button>
      </div>}
      {!preview && review.length > 0 && <details className="ci-format">
        <summary>‘아니오’ {review.length}개 다시 확인</summary>
        <p>원본 안내를 확인하세요. 아래 항목을 누르면 답변으로 이동합니다.</p>
        <div className="qf-stack">
          {review.map(i => <button type="button" disabled={disabled} key={i} onClick={() => {
            const group = container.current?.querySelector('[data-answer-index="' + i + '"]')?.closest('[role="group"]')
            revealHelp(group?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? null)
          }}>{plan.fields[i].label}</button>)}
        </div>
      </details>}
      {!preview && value.length > limits.maxAnswer && (
        <p role="alert">전체 응답이 깁니다. {value.length - limits.maxAnswer}자 이상 줄여 주세요.</p>
      )}
    </div>
  )
}
