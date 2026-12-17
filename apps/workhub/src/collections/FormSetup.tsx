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
  onFileCheck: (check?: { key: string; waiting: boolean }) => void
  onQuestions: (input: CollectionInput) => void
  ai?: AssistantServer
  change: (input: CollectionInput) => void
}
export function FormSetup({
  editor,
  disabled,
  server,
  memberId,
  ai,
  change,
  onSource,
  onFileCheck,
  onQuestions,
}: Props) {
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
  const [accepted, setAccepted] = useState('')
  const [fillName, setFillName] = useState('')
  const [selection, setSelection] = useState({ key: '', line: 0 })
  const lines = source?.tableLines
  const lineIndex = selection.key === key ? selection.line : 0
  const line = lines?.[lineIndex]
  const rawWarning = !!file && !!source?.headings && !quick && total === 1 && accepted !== key
  const waiting = rawWarning || (!!file && !quick && total === 1 && analysis?.key !== key)
  useEffect(() => {
    onFileCheck({ key, waiting })
    return () => onFileCheck(undefined)
  }, [key, waiting, onFileCheck])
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
    if (rawWarning && source?.headings) {
      const fields = source.headings
      const names = fields.filter((f) => new RegExp(limits.nameHint).test(f.label))
      return (
        <section className="qf-callout" aria-label="기존 내용 확인">
          <strong>이미 작성된 칸이 있습니다</strong>
          <p>항목만 가져오면 명단과 이전 답변을 올리지 않습니다. 새 답변은 별도 엑셀로 받습니다.</p>
          <p className="qf-preview">{fields.map((f) => f.label).join(' · ')}</p>
          {!input.textLabel && !input.numberLabel && names.length === 1 && (
            <label className="qf-name">
              <input
                type="checkbox"
                checked={fillName === key}
                onChange={(event) => setFillName(event.target.checked ? key : '')}
              />
              {names[0].label}은 제출 단위 이름으로 자동 입력
            </label>
          )}
          {!input.textLabel && !input.numberLabel && (
            <button
              type="button"
              className="cs-primary"
              onClick={() => {
                onQuestions(
                  withPlan(input, {
                    format: 'form',
                    hash: '',
                    fields: fields.map((f) =>
                      fillName === key && f === names[0] ? { ...f, kind: 'unit' } : f,
                    ),
                    rows: [],
                  }),
                )
              }}
            >
              항목만 가져와 새로 받기
            </button>
          )}
          <details>
            <summary>기존 내용이 있는 원본 사용</summary>
            <p>제출 대상이 원본 전체를 내려받을 수 있습니다. 공유해도 되는 내용인지 확인하세요.</p>
            <button type="button" onClick={() => setAccepted(key)}>
              공유할 내용 확인 후 원본 사용
            </button>
          </details>
        </section>
      )
    }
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
        <div className="qf-callout" role="status">
          {analysis?.key === key ? (
            <>
              <strong>작성한 파일로 받기</strong>
              <p>{analysis.message}</p>
              <small>교사는 원본을 내려받아 작성하고 파일을 첨부합니다.</small>
            </>
          ) : (
            '입력칸을 찾고 있습니다…'
          )}
        </div>
      )
    if (lines && line) {
      const tables = [...new Set(lines.map((l) => l.table))]
      const selected = selection.key === key || tables.length === 1
      return (
        <section className="qf-callout" aria-label="한글 표 선택">
          <strong>여러 항목이 있는 한글 문서입니다</strong>
          <p>전체 문서를 작성해야 하면 파일로 받으세요. 한 줄만 필요하면 아래에서 위치를 선택하세요.</p>
          <button type="button" onClick={() => setKeepFile(key)}>
            작성한 파일로 받기
          </button>
          <div className="qf-location">
            <label>
              작성할 표
              <select
                aria-label="작성할 표"
                value={selected ? line.table : ''}
                onChange={(e) =>
                  setSelection({ key, line: lines.findIndex((l) => l.table === Number(e.target.value)) })
                }
              >
                {!selected && (
                  <option value="" disabled>
                    입력할 표를 선택하세요
                  </option>
                )}
                {tables.map((t) => {
                  const head = lines.find((l) => l.table === t)!
                  return (
                    <option key={t} value={t}>
                      {t}번째 표 ·{' '}
                      {head.title ||
                        head.fields
                          .slice(0, 2)
                          .map((f) => f.label)
                          .join(' / ')}
                    </option>
                  )
                })}
              </select>
            </label>
            <label>
              채울 행
              <select
                aria-label="채울 행"
                disabled={!selected}
                value={selected ? lineIndex : ''}
                onChange={(e) => setSelection({ key, line: Number(e.target.value) })}
              >
                {!selected && <option value="">—</option>}
                {lines.map(
                  (l, i) =>
                    l.table === line.table && (
                      <option key={i} value={i}>
                        {l.row}행
                      </option>
                    ),
                )}
              </select>
            </label>
          </div>
          {selected && (
            <>
              <p>
                {line.title && <strong>{line.title} · </strong>}
                {line.row}행
              </p>
              <p>{line.fields.map((f) => f.label).join(' · ')}</p>
            </>
          )}
          <button
            type="button"
            className="cs-primary"
            disabled={!selected}
            onClick={() => start({ ...source, fields: line.fields })}
          >
            이 행만 간편 작성으로 받기
          </button>
        </section>
      )
    }
    if (!source.fields.length)
      return <p className="cs-muted">공통으로 비어 있는 열이 없습니다. 작성한 파일로 받습니다.</p>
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
  const chosen =
    lines?.find((l) => plan.fields.length && plan.fields.every((f) => l.fields.some((c) => c.id === f.id))) ??
    line
  const candidates = chosen?.fields ?? source?.fields
  const remaining = candidates?.filter((f) => !plan.fields.some((a) => a.id === f.id)) ?? []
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
          ? '원본은 보내지 않습니다. 답변은 새 엑셀 또는 CSV로 받습니다.'
          : (source?.note ??
            (analysis?.key === key ? analysis.message : '원본의 입력 위치를 확인하고 있습니다.'))}
      </p>
      {chosen && (
        <div className="qf-inline">
          <strong>
            {chosen.title && chosen.title + ' · '}
            {chosen.table}번째 표 · {chosen.row}행
          </strong>
          <button
            type="button"
            onClick={() => {
              setKeepFile('')
              update(null)
            }}
          >
            다른 위치 선택
          </button>
        </div>
      )}
      {plan.fields.map((f, i) => (
        <div className="qf-question" key={f.id}>
          <label>
            <small>
              {manual
                ? '질문 ' + (i + 1)
                : plan.format === 'xlsx'
                  ? f.id + '열 · ' + (candidates?.find((c) => c.id === f.id)?.label ?? '항목')
                  : chosen
                    ? '원본 · ' + candidates?.find((c) => c.id === f.id)?.label
                    : '원본 · ' +
                      (candidates?.find((c) => c.id === f.id)?.label ?? '빈 문단') +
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
      {ai && ask.length > 0 && !fieldError(ask) && (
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
