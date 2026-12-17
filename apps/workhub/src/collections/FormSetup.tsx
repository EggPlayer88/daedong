import { useEffect, useState } from 'react'
import type { CollectionServer } from './contracts'
import type { Editor } from './collection-editor-model'
import type { CollectionInput } from '../workflows/types'
import type { AssistantServer } from '../assistant/contracts'
import { FormAssistant } from './FormAssistant'
import {
  fieldError,
  isQuick,
  kinds,
  limits,
  makeField,
  planError,
  readPlan,
  withPlan,
  type Field,
  type Plan,
  type QuestionSource,
} from './quick-form'
import guided from '../../../main/api/workhub-documents/_assets/guided-limits.json'
import { inspectForm } from './form-package'

interface Props {
  editor: Editor
  disabled: boolean
  server: CollectionServer
  memberId: string
  onSource: (source?: QuestionSource) => void
  ai?: AssistantServer
  change: (input: CollectionInput) => void
}
export function FormSetup({ editor, disabled, server, memberId, ai, change, onSource }: Props) {
  const input = editor.input,
    quick = isQuick(input),
    plan = readPlan(input)
  const templates = input.fileCollection?.templates ?? [],
    staged = editor.staged ?? []
  const total = templates.length + staged.length
  const file = staged[0]?.file,
    ref = templates[0],
    original = editor.original
  const [analysis, setAnalysis] = useState<{ key: string; source?: QuestionSource; message?: string }>()
  const key = staged[0]?.id ?? ref?.id ?? ''
  const source = analysis?.key === key ? analysis.source : undefined
  useEffect(() => {
    onSource(source)
    return () => onSource(undefined)
  }, [source, onSource])
  const [requested, setRequested] = useState('')
  const [keepFile, setKeepFile] = useState('')
  useEffect(() => {
    if (!key || total !== 1 || editor.saving || (!file && requested !== key && !quick)) return
    let current = true
    async function load() {
      const blob =
        file ??
        (await server.download(
          memberId,
          { kind: 'template', requestId: original!.id, version: original!.version },
          ref,
        ))
      const { source } = await inspectForm(blob, /\.xlsx$/i.test(file?.name ?? ref.name) ? 'xlsx' : 'hwpx')
      if (!file && ref.sha256 !== source.hash) throw Error()
      if (current) setAnalysis({ key, source })
    }
    void load().catch((e) => {
      if (current)
        setAnalysis({
          key,
          message:
            e instanceof Error && /^[가-힣]/.test(e.message)
              ? e.message
              : '자동으로 입력칸을 찾기 어렵습니다. 파일로 받으세요.',
        })
    })
    return () => {
      current = false
    }
  }, [key, total, editor.saving, requested, quick, memberId, server, original?.id, original?.version])
  const manual = plan?.format === 'form'
  function update(p: Plan | null) {
    if (p?.format === 'xlsx' && source?.hash === p.hash)
      p = { ...p, names: p.rows.map((row) => source.rows.find((r) => r.id === row)?.label ?? '') }
    change(withPlan(input, p))
  }
  function start(s: QuestionSource) {
    const rows =
      s.format === 'xlsx'
        ? input.units.map((u) => {
            const matches = s.rows.filter((r) => r.label === u.label)
            return matches.length === 1 ? matches[0].id : 0
          })
        : []
    update({ hash: s.hash, format: s.format, fields: s.fields, rows })
  }
  function add() {
    const current = plan?.fields ?? []
    const f = makeField('q' + crypto.randomUUID(), '')
    update({ format: 'form', hash: '', fields: [...current, f], rows: [] })
  }
  function field(id: string, patch: Partial<Field>) {
    if (plan) update({ ...plan, fields: plan.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) })
  }
  const reason = planError(input, !!staged.length)
  if (!quick) {
    if (input.textLabel || input.numberLabel || total > 1)
      return (
        <p className="cs-muted">
          파일 제출 · {total > 1 ? '여러 양식은 작성한 파일로 받습니다.' : '추가 응답을 함께 받습니다.'}
        </p>
      )
    if (!total)
      return (
        <div className="qf-inline">
          <span>파일을 나눠 주지 않고 답만 받고 싶다면</span>
          <button type="button" onClick={add}>
            파일 없이 질문 만들기
          </button>
        </div>
      )
    if (!file && requested !== key)
      return (
        <button type="button" onClick={() => setRequested(key)}>
          저장한 양식에서 입력칸 찾기
        </button>
      )
    if (keepFile === key)
      return (
        <div className="qf-inline">
          <strong>파일 제출 · 작성한 원본으로 받습니다</strong>
          <button type="button" onClick={() => setKeepFile('')}>
            받는 방식 다시 선택
          </button>
        </div>
      )
    if (!source)
      return (
        <p className="cs-muted" role="status">
          {analysis?.key === key ? analysis.message : '입력칸을 찾고 있습니다…'}
        </p>
      )
    return (
      <div className="qf-callout" role="status">
        <strong>{source.fields.length}개 항목을 화면에서 받을 수 있어요</strong>
        <p>{source.fields.map((f) => f.label).join(' · ')}</p>
        <p>{source.note}</p>
        <div className="cs-actions">
          <button type="button" className="cs-primary" onClick={() => start(source)}>
            간편 작성으로 받기
          </button>
          <button type="button" onClick={() => setKeepFile(key)}>
            작성한 파일로 받기
          </button>
        </div>
        {ai && (
          <FormAssistant
            key={source.hash}
            memberId={memberId}
            server={ai}
            fields={source.fields}
            format={source.format}
            disabled={disabled}
            onApply={(fields) => (fields.length ? start({ ...source, fields }) : setKeepFile(key))}
          />
        )}
      </div>
    )
  }
  if (!plan)
    return (
      <p role="alert">
        설정을 읽지 못했습니다.{' '}
        <button type="button" onClick={() => update(null)}>
          파일 제출로 변경
        </button>
      </p>
    )
  const remaining = source?.fields.filter((f) => !plan.fields.some((a) => a.id === f.id)) ?? []
  const ask = plan.fields.filter((f) => !['unit', 'choice'].includes(f.kind))
  return (
    <section className="qf-panel" aria-label="간편 작성 설정">
      <div className="qf-inline">
        <strong>
          간편 작성 · {manual ? '응답표' : plan.format === 'xlsx' ? '엑셀 한 장' : '제출자별 HWPX'}
        </strong>
        <button
          type="button"
          onClick={() => {
            if (!manual) setKeepFile(key)
            update(null)
          }}
        >
          {manual ? '질문지 취소' : '파일 제출로 변경'}
        </button>
      </div>
      <p className="cs-muted">
        {manual
          ? '선생님은 화면에서 답변만 작성합니다.'
          : (source?.note ??
            (analysis?.key === key ? analysis.message : '원본의 입력 위치를 확인하고 있습니다.'))}
      </p>
      {plan.fields.map((f, i) => (
        <div className="qf-question" key={f.id}>
          <label>
            <small>
              {manual
                ? '질문 ' + (i + 1)
                : plan.format === 'xlsx'
                  ? f.id + '열 · ' + (source?.fields.find((c) => c.id === f.id)?.label ?? '항목')
                  : '원본 · ' +
                    (source?.fields.find((c) => c.id === f.id)?.label ?? '빈 문단') +
                    ' (' +
                    (Number(f.id.split('_')[1]) + 1) +
                    '번째 문단)'}
            </small>
            <input
              aria-label={'질문 ' + (i + 1)}
              value={f.label}
              placeholder="무엇을 작성해야 하나요?"
              maxLength={limits.labelLength}
              onChange={(e) => field(f.id, { label: e.target.value })}
            />
          </label>
          <select
            aria-label={'답변 형식 ' + (i + 1)}
            value={f.kind}
            onChange={(e) =>
              field(f.id, {
                kind: e.target.value as Field['kind'],
                choices: e.target.value === 'choice' ? [] : undefined,
              })
            }
          >
            {Object.entries(kinds).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          {f.kind !== 'unit' && (
            <label className="qf-check">
              <input
                type="checkbox"
                checked={f.required}
                onChange={(e) => field(f.id, { required: e.target.checked })}
              />
              필수
            </label>
          )}
          <button
            type="button"
            aria-label={f.label + ' 항목 제외'}
            onClick={() => update({ ...plan, fields: plan.fields.filter((x) => x.id !== f.id) })}
          >
            제외
          </button>
          {f.kind === 'choice' && (
            <input
              className="qf-wide"
              aria-label={'선택지 ' + (i + 1)}
              value={f.choices?.join(',') ?? ''}
              placeholder="선택지 예시  희망, 미희망"
              onChange={(e) => field(f.id, { choices: e.target.value.split(',') })}
            />
          )}
        </div>
      ))}
      {manual && plan.fields.length < guided.maxQuestions && (
        <button type="button" onClick={add}>
          ＋ 질문 추가
        </button>
      )}
      {remaining.map((f) => (
        <button type="button" key={f.id} onClick={() => update({ ...plan, fields: [...plan.fields, f] })}>
          ＋ {f.label} 다시 포함
        </button>
      ))}
      {ai && !manual && ask.length > 0 && !fieldError(ask) && (
        <FormAssistant
          key={plan.hash}
          memberId={memberId}
          server={ai}
          fields={ask}
          format={plan.format}
          disabled={disabled}
          onApply={(fields) =>
            update(
              fields.length
                ? {
                    ...plan,
                    fields: plan.fields.flatMap((f) =>
                      ask.includes(f) ? fields.filter((a) => a.id === f.id) : [f],
                    ),
                  }
                : null,
            )
          }
        />
      )}
      {reason && plan.format !== 'xlsx' && (
        <p className="cs-warning" role="alert">
          {reason}
        </p>
      )}
      {!manual && (
        <small>
          배포할 원본은 대상 교사도 받을 수 있습니다. 다른 사람의 답변이나 개인정보가 없는 양식을 사용하세요.
        </small>
      )}
    </section>
  )
}

export function FormRows({
  input,
  source,
  change,
}: {
  input: CollectionInput
  source?: QuestionSource
  change: (input: CollectionInput) => void
}) {
  const plan = readPlan(input)
  if (plan?.format !== 'xlsx' || !input.units.length) return null
  const choices = source?.hash === plan.hash ? source.rows : []
  const free = choices.filter((c) => !plan.rows.includes(c.id))
  const missing = input.units.filter((_, i) => !plan.rows[i]).length
  function assign(rows: number[]) {
    const names = rows.map((id) => choices.find((c) => c.id === id)?.label ?? '')
    change(withPlan(input, { ...plan!, rows, names }))
  }
  return (
    <section className="qf-panel" aria-label="엑셀 행 연결">
      <div className="qf-inline">
        <strong>누구의 답을 어느 행에 넣을까요?</strong>
        {missing > 1 && free.length === missing && (
          <button
            type="button"
            onClick={() => {
              let index = 0
              assign(input.units.map((_, i) => plan.rows[i] || free[index++].id))
            }}
          >
            남은 {missing}개 행을 선택 순서로 연결
          </button>
        )}
      </div>
      {input.units.map((unit, i) => (
        <label className="qf-link" key={i}>
          {unit.label}
          <select
            aria-label={unit.label + ' 엑셀 행'}
            value={plan.rows[i] || 0}
            disabled={!choices.length}
            onChange={(e) =>
              assign(input.units.map((_, j) => (i === j ? Number(e.target.value) : (plan.rows[j] ?? 0))))
            }
          >
            <option value={0}>행 선택</option>
            {!choices.length && !!plan.rows[i] && (
              <option value={plan.rows[i]}>
                {plan.rows[i]}행 {plan.names?.[i]}
              </option>
            )}
            {choices.map((row) => (
              <option
                key={row.id}
                value={row.id}
                disabled={plan.rows.some((id, j) => id === row.id && j !== i)}
              >
                {row.id}행 {row.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {!!choices.length && input.units.length > choices.length && (
        <p role="alert">빈 행보다 제출 대상이 많습니다. 원본에 행을 추가하거나 파일로 받으세요.</p>
      )}
    </section>
  )
}
