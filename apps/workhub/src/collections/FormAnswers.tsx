import type { AssistantServer } from '../assistant/contracts'
import { FormAssistant } from './FormAssistant'
import { answerValues, limits, type Plan } from './quick-form'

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
  const values = answerValues(plan, value, unit)
  if (!values) return <p role="alert">저장된 응답 형식이 달라 원문을 유지합니다. 담당자에게 확인해 주세요.</p>
  function update(i: number, v: string) {
    const next = values!.map((val, n) => (i === n ? v : val))
    change(JSON.stringify(next))
  }
  const answered = plan.fields.filter((f, i) => f.kind !== 'unit' && f.required && values[i].trim()).length
  const total = plan.fields.filter((f) => f.kind !== 'unit' && f.required).length
  return (
    <div className="qf-answers">
      <div className="qf-inline">
        <strong>{preview ? '교사 화면 미리보기' : '작성할 항목'}</strong>
        {total > 0 && <small>{preview ? '필수 ' + total + '개' : '필수 ' + answered + ' / ' + total}</small>}
      </div>
      <div className={plan.format === 'xlsx' ? 'qf-grid' : 'qf-stack'}>
        {plan.fields.map((f, i) => {
          const common = {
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
              {ai && f.kind === 'long' && values[i].trim() && !preview && (
                <FormAssistant
                  server={ai}
                  disabled={disabled}
                  memberId={memberId}
                  format={plan.format}
                  fields={[f]}
                  value={values[i]}
                  onApply={(_, body) => {
                    if (body) update(i, body)
                  }}
                />
              )}
            </div>
          )
        })}
      </div>
      {!preview && value.length > limits.maxAnswer && (
        <p role="alert">전체 응답이 깁니다. {value.length - limits.maxAnswer}자 이상 줄여 주세요.</p>
      )}
    </div>
  )
}
