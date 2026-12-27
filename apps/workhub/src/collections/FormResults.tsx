import { useEffect, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import type { CollectionRequest } from '../workflows/types'
import { createStoredZip, requestBlobDownload } from '../files/download'
import { FILE_TECHNICAL_LIMITS } from '../files/contracts'
import type { CollectionDetail, CollectionServer } from './contracts'
import { collectionExportPlan, modeLabel, exportSelection, exportReview, type CollectionExportMode } from './collection-export'
import { DownloadReview } from './ExportReview'
import { inspectForm } from './form-package'
import { answerError, answerValues, planError, readPlan, type Plan } from './quick-form'
import { packTable } from '../files/table-workbook'
import excel from '../../../main/api/collections/_assets/xlsx-structure.json'
import { formGuide } from './form-guidance'
import { FormAnswers } from './FormAnswers'

const stop = (): never => {
  throw new Error('원본이나 제출 상태가 변경되었습니다. 새로 확인한 뒤 다시 준비해 주세요.')
}
async function original(server: CollectionServer, member: string, request: CollectionRequest, plan: Plan) {
  if (plan.format === 'form' || planError(request)) return stop()
  const ref = request.fileCollection!.templates[0]
  const blob = await server.download(
    member,
    { kind: 'template', requestId: request.id, version: request.version },
    ref,
  )
  const document = await inspectForm(blob, plan.format, 'saved', plan)
  if (document.source.hash !== plan.hash || document.source.hash !== ref.sha256) return stop()
  if (
    plan.format === 'xlsx' &&
    plan.rows.some((row, i) => document.source.rows.find((r) => r.id === row)?.label !== plan.names?.[i])
  )
    return stop()
  return document
}

// 공개할 원본에서 표본을 만들 수 있는지 먼저 확인한다. 임의의 교사 답변을 저장하지 않는다.
export function FormProof({
  request,
  server,
  memberId,
  onReady,
}: {
  request: CollectionRequest
  server: CollectionServer
  memberId: string
  onReady: (request?: CollectionRequest) => void
}) {
  const [sample, setSample] = useState<Blob>(),
    [error, setError] = useState(''),
    [attempt, retry] = useState(0)
  const p = readPlan(request)
  useEffect(() => {
    let active = true
    onReady(undefined)
    setSample(undefined)
    setError('')
    async function verify() {
      if (!p || planError(request)) return stop()
      if (p.format !== 'form') {
        const doc = await original(server, memberId, request, p)
        const rows = (p.format === 'xlsx' ? p.rows : [0]).map((row, i) => ({
          row,
          values: p.fields.map((f, index) =>
            f.kind === 'unit'
              ? request.units[i].label
              : f.kind === 'choice'
                ? f.choices![f.id.startsWith('checks_') ? index % 2 : 0]
                : f.kind === 'date'
                  ? request.dueDate
                  : f.kind === 'number' || f.kind === 'count'
                    ? '1'
                    : f.label,
          ),
        }))
        const blob = doc.render(p, rows)
        if (active) setSample(blob)
      }
      if (active) onReady(request)
    }
    void verify().catch(() => {
      if (active) setError('원본과 항목을 확인하지 못했습니다. 다시 시도하거나 초안을 수정해 주세요.')
    })
    return () => {
      active = false
    }
  }, [request, server, memberId, attempt, onReady])
  if (!p) return <p role="alert">간편 작성 설정을 확인해 주세요.</p>
  return (
    <section className="qf-panel">
      <FormAnswers
        plan={p}
        preview
        disabled
        memberId={memberId}
        value=""
        unit={request.units[0]?.label ?? ''}
        change={() => {}}
      />
      {error ? (
        <p role="alert">
          {error}{' '}
          <button type="button" onClick={() => retry((n) => n + 1)}>
            다시 확인
          </button>
        </p>
      ) : (
        p.format !== 'form' &&
        (sample ? (
          <div className="qf-inline">
            <span>{formGuide(p.fields)?.code === 'checks'
              ? '예시 파일에만 예와 아니오를 번갈아 표시했습니다. 교사는 빈 상태에서 시작합니다.'
              : '예시 값으로 채운 양식입니다. 공개 전에 위치를 확인하세요.'}</span>
            <button
              type="button"
              onClick={() => requestBlobDownload(sample, '예시_' + request.title + '.' + p.format)}
            >
              예시 파일 확인
            </button>
          </div>
        ) : (
          <p role="status">예시 파일을 확인하고 있어요…</p>
        ))
      )}
    </section>
  )
}

function rowsOf(detail: CollectionDetail, p: Plan, mode: CollectionExportMode, date: string) {
  return detail.request.units.map((input, i) => {
    const unit = detail.units.find(
      (u) => u.label === input.label && u.responsibleMemberId === input.responsibleMemberId,
    )
    if (!unit) return stop()
    const { selected: submission, line } = exportSelection(detail, unit, date, mode, false)
    const values = submission ? answerValues(p, submission.text, unit.label) : undefined
    const problem = submission ? answerError(p, submission.text, unit.label) : ''
    const status = problem
      ? '응답 확인 필요'
      : [line.revision, line.reason, line.status].filter(Boolean).join(' · ')
    return { unit: unit.label, submission, values, problem, status, line, row: p.rows[i] ?? 0 }
  })
}
function csv(rows: string[][]) {
  const encode = (value: string) =>
    '"' + (/^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"'
  return new Blob(['\ufeff' + rows.map((row) => row.map(encode).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  })
}

export async function prepareAnswerExport(
  server: CollectionServer,
  member: Membership,
  date: string,
  detail: CollectionDetail,
  mode: CollectionExportMode,
  table: boolean,
  signal: AbortSignal,
) {
  const req = detail.request,
    p = readPlan(req)
  if (!p || planError(req)) return stop()
  const base = collectionExportPlan(detail, member, date, mode)
  async function verify() {
    if (signal.aborted) return stop()
    const latest = await server.detail(member.id, req.id)
    if (
      signal.aborted ||
      collectionExportPlan(latest, member, date, mode).fingerprint !== base.fingerprint ||
      JSON.stringify(latest.request.units) !== JSON.stringify(req.units)
    )
      return stop()
  }
  await verify()
  const rows = rowsOf(detail, p, mode, date)
  if (rows.some((r) => r.problem || (r.submission && !r.values)))
    throw new Error('확인이 필요한 응답이 있습니다. 보완 요청 후 다시 받아 주세요.')
  const answers = rows.flatMap((r) => (r.values ? [{ row: r.row, values: r.values, unit: r.unit }] : []))
  if (!answers.length) throw new Error('이 기준으로 받을 수 있는 제출본이 없습니다.')
  const records = [
    [
      '제출 단위',
      '선택한 제출판',
      ...p.fields.map((f) => f.label),
      '다운로드 기준',
      '포함 여부',
      '현재 제출 상태',
    ],
    ...rows.map((r) => [
      r.unit,
      r.line.revision,
      ...(r.values ?? p.fields.map(() => '')),
      modeLabel(mode),
      r.line.reason,
      r.line.status,
    ]),
  ]
  const sheet = csv(records)
  let blob = sheet,
    ext = 'csv'
  if (!table && p.format === 'form') {
    const numeric = new Set(
      p.fields.flatMap((field, i) => (field.kind === 'number' || field.kind === 'count' ? [i + 2] : [])),
    )
    const data = packTable(
      [{ name: '응답표', rows: records }],
      excel.inspection.max_expanded_bytes,
      stop,
      numeric,
    )
    blob = new Blob([new Uint8Array(data)], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    ext = 'xlsx'
  } else if (!table && p.format !== 'form') {
    const doc = await original(server, member.id, req, p)
    if (signal.aborted) return stop()
    if (p.format === 'xlsx') {
      blob = doc.render(p, answers)
      ext = 'xlsx'
    } else {
      const parts = [{ name: '응답표.csv', blob: sheet }]
      let size = sheet.size
      for (const item of answers) {
        if (signal.aborted) return stop()
        const file = doc.render(p, [item])
        size += file.size
        if (size > FILE_TECHNICAL_LIMITS.memoryBytes)
          throw new Error('전체 파일 크기가 큽니다. 응답표를 먼저 내려받으세요.')
        parts.push({ name: item.unit + '_' + req.title + '.hwpx', blob: file })
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      blob = await createStoredZip(parts, signal)
      ext = 'zip'
    }
  }
  await verify()
  return { blob, name: req.title + '_' + modeLabel(mode) + '.' + ext }
}

interface Props {
  server: CollectionServer
  member: Membership
  date: string
  detail: CollectionDetail
  disabled: boolean
  onBusy: (busy: boolean) => void
}
export function FormResults({ server, member, date, detail, disabled, onBusy }: Props) {
  const [mode, setMode] = useState<CollectionExportMode>('effective'),
    [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController>()
  useEffect(
    () => () => {
      if (controller.current) {
        controller.current.abort()
        controller.current = undefined
        onBusy(false)
      }
    },
    [server, member.id, member.schoolId, member.userId, date, detail.request.id, onBusy],
  )
  const p = readPlan(detail.request)
  if (
    !p ||
    planError(detail.request) ||
    member.id !== detail.request.managerMemberId ||
    member.schoolId !== detail.request.schoolId
  )
    return null
  let rows: ReturnType<typeof rowsOf>
  try {
    rows = rowsOf(detail, p, mode, date)
  } catch {
    return <p role="alert">제출 대상 전체를 확인한 후 내려받을 수 있습니다.</p>
  }
  const invalid = rows.some((r) => r.problem || (r.submission && !r.values))
  const count = rows.filter((r) => r.submission && !r.problem).length
  const guide = formGuide(p.fields)
  const review = guide?.code === 'checks' ? rows.flatMap(r => {
    const questions = r.values?.flatMap((v,i) => v === '아니오' ? [p.fields[i].label] : [])
    return !r.problem && questions?.length ? [{ unit:r.unit, questions }] : []
  }) : []
  const multiLine = rows.filter(r => r.values?.some(v => /[\r\n]/.test(v))).length
  async function download(table = false) {
    if (disabled || controller.current) return
    const current = new AbortController()
    controller.current = current
    setBusy(true)
    onBusy(true)
    setMessage('제출판과 원본을 확인하고 있습니다…')
    try {
      const file = await prepareAnswerExport(server, member, date, detail, mode, table, current.signal)
      if (current.signal.aborted) return
      requestBlobDownload(file.blob, file.name)
      setMessage('다운로드를 요청했습니다. ' + file.name +
        (!table && p?.format === 'xlsx' ? ' · 좁은 칸의 긴 답변은 글자가 작아질 수 있으니 인쇄 전에 확인하세요.' : ''))
    } catch (e) {
      if (!current.signal.aborted)
        setMessage(
          e instanceof Error && /^(확인이 필요한|전체 파일|이 기준|원본이나)/.test(e.message)
            ? e.message
            : '완성본을 만들 수 없습니다. 원본과 권한을 다시 확인해 주세요.',
        )
    } finally {
      if (current === controller.current) {
        setBusy(false)
        controller.current = undefined
        onBusy(false)
      }
    }
  }
  return (
    <section className="qf-panel" aria-label="수합 결과">
      <div className="qf-inline">
        <strong>
          수합 결과 · {count} / {rows.length}부
        </strong>
        {detail.request.reviewMode === 'required' && (
          <select
            aria-label="받을 응답 기준"
            disabled={busy}
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as CollectionExportMode)
              setMessage('')
            }}
          >
            <option value="effective">검토 완료본</option>
            <option value="current">최신 제출본</option>
          </select>
        )}
      </div>
      {invalid ? (
        <p role="alert">확인이 필요한 응답이 있습니다. 항목별 답변을 확인한 뒤 보완을 요청하세요.</p>
      ) : (
        <DownloadReview
          mode={mode}
          review={exportReview(
            detail,
            rows.map((r) => r.line),
          )}
        />
      )}
      {detail.request.reviewMode === 'none' && <small>별도 검토가 없어 접수한 제출본이 완료본입니다.</small>}
      {guide && <p className="cs-muted">{guide.note}</p>}
      {!!review.length && <details className="ci-format">
        <summary>‘아니오’가 있는 제출본 {review.length}부 확인</summary>
        {review.map(({unit, questions}) => <div key={unit}>
          <strong>{unit} · {questions.length}개</strong>
          <ul>{questions.map((q,i) => <li key={i}>{q}</li>)}</ul>
        </div>)}
      </details>}
      {p.format !== 'form' && multiLine > 0 && (
        <small>줄바꿈이 포함된 제출본이 {multiLine}부 있습니다. 인쇄 전에 {p.format === 'xlsx'
          ? '행 높이를' : '표의 쪽 나눔을'} 확인하세요. 전체 답변은 CSV에서도 볼 수 있습니다.</small>
      )}
      <details>
        <summary>항목별 답변 보기</summary>
        <div className="qf-table">
          <table>
            <thead>
              <tr>
                <th>제출 단위</th>
                <th>상태</th>
                {p.fields.map((f) => (
                  <th key={f.id}>{f.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.unit}>
                  <th>{r.unit}</th>
                  <td>{r.status}</td>
                  {p.fields.map((f, i) => (
                    <td key={f.id}>{r.values?.[i] || '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <div className="cs-actions">
        <button
          type="button"
          className="cs-primary"
          disabled={!count || invalid || disabled || busy}
          onClick={() => void download()}
        >
          {p.format === 'xlsx'
            ? '취합 엑셀 받기'
            : p.format === 'form'
              ? '응답표 엑셀 받기'
              : guide ? '답변을 채운 HWPX 모아 받기' : '완성 HWPX 모아 받기'}
        </button>
        <button
          type="button"
          disabled={!count || invalid || disabled || busy}
          onClick={() => void download(true)}
        >
          응답표 CSV 받기
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  )
}
