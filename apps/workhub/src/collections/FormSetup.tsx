import { formGuide } from './form-guidance'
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
  rowMatch,
  withPlan,
  type Field,
  type Plan,
  type QuestionSource,
} from './quick-form'
import guided from '../../../main/api/workhub-documents/_assets/guided-limits.json'
import { inspectForm } from './form-package'

type Roster = readonly { id: string; name: string }[]
interface Props {
  members: Roster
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
  members,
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
  const [shortOnly, setShortOnly] = useState(false)
  const [expandedChecks, setExpandedChecks] = useState('')
  const [requested, setRequested] = useState('')
  const [keepFile, setKeepFile] = useState('')
  const [accepted, setAccepted] = useState('')
  const [fillName, setFillName] = useState('')
  const [selection, setSelection] = useState({ key: '', line: 0 })
  const lines = source?.tableLines
  const lineIndex = selection.key === key ? selection.line : 0
  const line = lines?.[lineIndex]
  const guide = formGuide(source?.fields)
  const guidedPlan = formGuide(plan?.fields)
  const rawWarning = !!file && !!source && (!!guide || !!source.exampleRows || !!source.headings || (!!source.fileReason && source.format === 'xlsx')) &&
    !quick && total === 1 && accepted !== key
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
      const { source } = await inspectForm(blob, /\.xlsx$/i.test(file?.name ?? ref.name) ? 'xlsx' : 'hwpx', !file && quick ? 'saved' : 'register', !file && quick ? plan : undefined)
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
      s.format === 'xlsx' ? input.units.map((u) => rowMatch(u, input.units, s, members).id ?? 0) : []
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
    if (guide && source && total === 1 && keepFile !== key) {
      const rows = source.rows
      const examples = source.exampleRows
      const checks = guide.code === 'checks'
      const labels = source.fields.map(f => f.label)
      const marked = source.fields.filter(f => source.starred?.includes(f.id))
      return <section className="qf-callout" aria-label="원본 작성 범위 확인">
        <strong>{guide.title}</strong>
        <p>{guide.note}</p>
        <div className="qf-preview">
          <strong>{source.format === 'xlsx'
            ? rows[0].id + '–' + rows[rows.length-1].id + '행 · 최대 ' + rows.length + '건'
            : '제출자별 한글 파일'} · {labels.length}개 {checks ? '점검' : '항목'}</strong>
          {labels.length > 8 ? <details>
            <summary>전체 항목 보기</summary>
            <ol>{labels.map((label,i) => <li key={i}>{label}</li>)}</ol>
          </details> : <p>{labels.join(' · ')}</p>}
        </div>
        {examples && <strong>기존 {examples.join('·')}행도 원본에 남습니다. 공유해도 되는지 확인하세요.</strong>}
        <small>교사에게 원본 전체가 보입니다. {rows.length ? '한 사람이 여러 건을 작성하면 파일로 받으세요.' : '서명과 첨부가 필요하면 파일로 받으세요.'}</small>
        <div className="cs-actions">
          {!input.textLabel && !input.numberLabel && <button type="button" className="cs-primary"
            onClick={() => { setAccepted(key); start(source) }}>
            {examples ? '공유 확인 후 원본 채우기' : '답변으로 원본 채우기'}
          </button>}
          {!input.textLabel && !input.numberLabel && marked.length > 0 && marked.length < labels.length &&
            <button type="button" onClick={() => { setAccepted(key); start({...source,fields:marked}) }}>
              별표 {marked.length}개만 받기
            </button>}
          <button type="button" onClick={() => { setAccepted(key); setKeepFile(key) }}>작성한 파일로 받기</button>
          {file && !input.textLabel && !input.numberLabel && !checks && <button type="button"
            onClick={() => onQuestions(withPlan(input,{ format:'form', hash:'', rows:[],
              fields:source.fields.map((f,i) => ({...f,id:'q'+i})) }))}>
            원본 공유 없이 질문만 가져오기
          </button>}
        </div>
      </section>
    }
    if (source?.fileReason && total === 1 && accepted !== key) {
      const body = source.headings
      return <section className="qf-callout" aria-label="원본 작성 안내">
        <strong>작성한 파일로 받기 권장</strong>
        <p>{source.fileReason}</p>
        {body && !input.textLabel && !input.numberLabel && <>
          <p className="qf-preview">본문에서 찾은 항목 {body.length}개 · {body.map(f => f.label).join(', ')}</p>
          {file && <small>한 사람당 한 건씩 받을 때는 질문만 가져오세요. 원본은 공유되지 않으며 답변은 새 엑셀로 모입니다.</small>}
        </>}
        {rawWarning && <small>제출 교사에게 원본 전체가 보입니다. 공유할 내용을 확인하세요.</small>}
        <div className="cs-actions">
          {rawWarning && <button type="button" className="cs-primary" onClick={() => setAccepted(key)}>
            확인 후 파일로 받기
          </button>}
          {file && body && !input.textLabel && !input.numberLabel && <button type="button"
            onClick={() => onQuestions(withPlan(input,{ format:'form', hash:'', rows:[], fields:body }))}>
            본문 질문만 가져오기
          </button>}
        </div>
      </section>
    }
    if (source?.fileReason) return <p className="cs-muted">파일 제출 · 작성한 원본으로 받습니다.</p>
    if (rawWarning && source?.exampleRows) {
      const rows = source.exampleRows
      return (
        <section className="qf-callout" aria-label="예시 행 확인">
          <strong>예시 아래 빈 행에 답변을 모을 수 있어요</strong>
          <p>예시 {rows.length === 1 ? rows[0] : rows[0] + '–' + rows[rows.length - 1]}행은 그대로 두고
            {' '}{source.rows[0]?.id}행부터 연결합니다. 교사에게도 원본의 예시가 보입니다.</p>
          <p className="qf-preview">{source.fields.map(f => f.label).join(' · ')}</p>
          <button type="button" className="cs-primary" onClick={() => setAccepted(key)}>
            예시 공유 확인 후 계속
          </button>
        </section>
      )
    }
    if (rawWarning && source?.headings) {
      const fields = source.headings
      const names = fields.filter((f) => new RegExp(limits.nameHint).test(f.label))
      return (
        <section className="qf-callout" aria-label="기존 내용 확인">
          <strong>{source.groupedHeader
            ? '두 줄 제목에서 질문을 찾았습니다' : '이미 작성된 칸이 있습니다'}</strong>
          <p>항목만 가져오면 명단과 이전 답변을 올리지 않습니다. 새 답변은 별도 엑셀로 받습니다.</p>
          {source.reviewNote && <p>{source.reviewNote}</p>}
          <p className="qf-preview">{fields.map(f => f.label).join(', ')}</p>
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
      const block = !line.row
      const tables = [...new Set(lines.map((l) => l.table))]
      const selected = selection.key === key || tables.length === 1
      return (
        <section className="qf-callout" aria-label="한글 표 선택">
          <strong>{block ? '원본에서 채울 빈칸을 확인해 주세요' : '여러 항목이 있는 한글 문서입니다'}</strong>
          <p>{block ? source.note : '전체 문서를 작성해야 하면 파일로 받으세요. 한 줄만 필요하면 아래에서 위치를 선택하세요.'}</p>
          <button type="button" onClick={() => setKeepFile(key)}>
            작성한 파일로 받기
          </button>
          {(!block || tables.length > 1) && <div className="qf-location">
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
            {!block && <label>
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
            </label>}
          </div>}
          {selected && (
            <>
              <p>
                {line.title && <strong>{line.title} · </strong>}
                {block ? line.location ?? line.table + '번째 표 · 빈칸 ' + line.fields.length + '개' : line.row + '행'}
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
            {block ? '확인한 빈칸만 간편 작성으로 받기' : '이 행만 간편 작성으로 받기'}
          </button>
        </section>
      )
    }
    if (!source.fields.length)
      return <p className="cs-muted">공통으로 비어 있는 열이 없습니다. 작성한 파일로 받습니다.</p>
    const editable = source.fields.filter(f => !['unit', 'choice'].includes(f.kind))
    return (
      <div className="qf-callout" role="status">
        <strong>{source.fields.length}개 항목을 화면에서 받을 수 있어요</strong>
        <p>{source.fields.map((f) => f.label).join(' · ')}</p>
        <p>{source.note}</p>
        {source.reviewNote && <small>{source.reviewNote}</small>}
        <div className="cs-actions">
          <button type="button" className="cs-primary" onClick={() => start(source)}>
            간편 작성으로 받기
          </button>
          <button type="button" onClick={() => setKeepFile(key)}>
            작성한 파일로 받기
          </button>
        </div>
        {ai && editable.length > 0 && !fieldError(editable) && (
          <FormAssistant
            key={source.hash}
            memberId={memberId}
            server={ai}
            fields={editable}
            format={source.format}
            disabled={disabled}
            onApply={(fields) => (fields.length ? start({ ...source, fields: source.fields.flatMap(f =>
              editable.includes(f) ? fields.filter(a => a.id === f.id) : [f],
            ) }) : setKeepFile(key))}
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
  const short = manual ? [] : plan.fields.filter(f => f.kind === 'text')
  const canFilter = short.length > 0 && short.length < plan.fields.length && !fieldError(plan.fields)
  const teacherFields = plan.fields.filter(f => !source?.studentOnly?.includes(f.id)).map(f => {
    const original = source?.fields.find(c => c.id === f.id)
    return source?.studentOnly?.length && original?.label === '구분' && f.kind === 'text'
      ? { ...f, label: '신청 구분', kind: 'choice' as const, choices: ['교사'] } : f
  })
  const checklist = guidedPlan?.code === 'checks'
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
            {chosen.location ?? chosen.table + '번째 표 · ' + (chosen.row ? chosen.row + '행' : '빈칸')}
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
      {plan.format==='xlsx' && !!source?.skipped?.length && <details className="ci-format">
        <summary>원본대로 남겨 둘 열 {source.skipped.length}개</summary>
        <p>{source.skipped.join(' · ')} — 모든 대상이 쓸 수 있는 빈칸만 질문으로 만들었습니다. 값과 수식은 유지합니다.</p>
      </details>}
      {plan.format === 'xlsx' && teacherFields.length < plan.fields.length && !fieldError(teacherFields) && (
        <div className="qf-callout">
          <strong>교사 신청만 받으시나요?</strong>
          <p>구분은 ‘교사’로 선택하고 학생용 항목은 원본에 빈칸으로 남깁니다.</p>
          <button type="button" onClick={() => update({ ...plan, fields: teacherFields })}>
            학생용 항목 빼기 · {teacherFields.length}개만 받기
          </button>
        </div>
      )}
      {canFilter && <label className="ci-line">
        <input type="checkbox" checked={shortOnly} onChange={e=>setShortOnly(e.target.checked)} />
        짧은 글로 분류된 문항만 확인 ({short.length}개)
      </label>}
      {checklist && <p className="cs-muted">예·아니오는 원본과 연결됩니다. 해당 기관만 답하는 항목은 필수에서 제외했습니다.</p>}
      {checklist && <button type="button" aria-expanded={expandedChecks === key}
        onClick={() => setExpandedChecks(expandedChecks === key ? '' : key)}>
        {expandedChecks === key ? '점검 항목 접기' : '점검 항목 ' + plan.fields.length + '개 확인·수정'}
      </button>}
      {(!checklist || expandedChecks === key) && plan.fields.map((f, i) => canFilter && shortOnly && f.kind!=='text' ? null : (
        <div className="qf-question" key={f.id}>
          <label>
            <small>
              {manual
                ? '질문 ' + (i + 1)
                : plan.format === 'xlsx'
                  ? (guidedPlan ? f.id.split('_')[1] : f.id) + '열 · ' + (candidates?.find((c) => c.id === f.id)?.label ?? '항목')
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
            disabled={checklist || (plan.format === 'hwpx' && f.id.startsWith('r0_'))}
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
              readOnly={checklist || (plan.format === 'hwpx' && f.id.startsWith('r0_'))}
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
  members,
  change,
}: {
  input: CollectionInput
  source?: QuestionSource
  members: Roster
  change: (input: CollectionInput) => void
}) {
  const [preview, setPreview] = useState('')
  const [mode, setMode] = useState<'all' | 'missing' | 'manual'>('all')
  const plan = readPlan(input)
  if (plan?.format !== 'xlsx' || !input.units.length) return null
  const original = source?.hash === plan.hash ? source : undefined
  const choices = original?.rows ?? []
  const missing = input.units.filter((_, i) => !plan.rows[i]).length
  const people = new Set(
    input.units.flatMap((u) => [u.responsibleMemberId, ...u.contributorMemberIds]).filter(Boolean),
  ).size
  const matches = input.units.map((unit) => original && rowMatch(unit, input.units, original, members))
  const manual = input.units.filter((_, i) => plan.rows[i] && matches[i]?.id !== plan.rows[i]).length
  // 빈 명단에서도 담당자가 행별 미리보기를 직접 확인해야 한다. 이미 지정한 행은 건드리지 않는다.
  const available = choices.filter(c => !plan.rows.includes(c.id))
  const canPreview = !!formGuide(plan.fields) && missing > 1 && available.length >= missing &&
    choices.every(c => !c.label) && input.units.every((u,i) => {
      if (plan.rows[i]) return true
      const teacher = members.find(m => m.id === u.responsibleMemberId)
      return !u.contributorMemberIds.length && teacher && teacher.name === u.label && !!u.label.trim() &&
        members.filter(m => m.name.trim().normalize() === u.label.trim().normalize()).length === 1
    })
  const key = canPreview ? JSON.stringify([plan.hash,input.units,plan.rows,choices]) : ''
  let next = 0
  const proposed = preview && preview === key
    ? input.units.map((_,i) => plan.rows[i] || available[next++].id) : undefined
  function assign(index: number, id: number) {
    if (!plan || (id && (!choices.some((c) => c.id === id) || plan.rows.includes(id)))) return
    const rows = input.units.map((_, j) => (j === index ? id : plan.rows[j] || 0))
    const names = rows.map((n) => choices.find((c) => c.id === n)?.label ?? '')
    change(withPlan(input, { ...plan, rows, names }))
  }
  return (
    <section className="qf-panel qf-mapping" aria-label="엑셀 행 연결">
      <strong>
        엑셀 행 연결 · {people}명 / 제출 {input.units.length}부
      </strong>
      <div className="qf-inline">
        <span role="status">
          {missing ? '직접 연결할 항목 ' + missing + '개' : '모든 제출 단위를 연결했습니다.'}
        </span>
        {mode !== 'all' && (
          <button type="button" onClick={() => setMode('all')}>
            전체 보기
          </button>
        )}
        {mode === 'all' && !!missing && (
          <button type="button" onClick={() => setMode('missing')}>
            미연결만 보기
          </button>
        )}
        {mode === 'all' && !!manual && (
          <button type="button" onClick={() => setMode('manual')}>
            직접 연결 {manual}개 확인
          </button>
        )}
      </div>
      {missing > 0 && (
        <small>
          {choices.some((c) => c.label)
            ? '이름이 한 번만 일치하는 개인 제출만 자동으로 연결합니다.'
            : '원본에 이름이 없습니다.'}{' '}
          원본을 확인하고 행을 선택하세요.
        </small>
      )}
      {canPreview && !proposed && <button type="button" onClick={() => setPreview(key)}>
        빈 행에 순서대로 연결 미리보기
      </button>}
      {proposed && <div className="qf-callout" role="region" aria-label="빈 행 연결 미리보기">
        <strong>아직 연결하지 않았습니다. 이름과 행을 확인하세요.</strong>
        {input.units.map((u,i) => !plan.rows[i] && <span key={i}>{u.label} → {proposed[i]}행</span>)}
        <div className="cs-actions">
          <button type="button" className="cs-primary" onClick={() => {
            change(withPlan(input,{ ...plan,rows:proposed,names:proposed.map(() => '') }))
            setPreview(''); setMode('all')
          }}>확인한 {missing}개 행 연결</button>
          <button type="button" onClick={() => setPreview('')}>취소</button>
        </div>
      </div>}
      <div aria-hidden="true" className="qf-mapping-head">
        <span>제출 단위</span>
        <span>엑셀 행</span>
        <span>원본 이름</span>
      </div>
      {input.units.map((unit, i) => {
        const row = plan.rows[i] || 0
        const match = matches[i]
        if ((mode === 'missing' && row) || (mode === 'manual' && (!row || match?.id === row))) return null
        const reason = row ? (match?.id === row ? '이름 일치' : '직접 연결') : match?.reason || '행 선택 필요'
        return (
          <div className="qf-mapping-row" key={i}>
            <div>
              <small className="qf-key">제출 단위</small>
              <strong>{unit.label}</strong>
              <small>
                {reason}
                {unit.contributorMemberIds.length > 0
                  ? ' · ' + (unit.contributorMemberIds.length + 1) + '명'
                  : ''}
              </small>
            </div>
            <label>
              <small className="qf-key">엑셀 행</small>
              <select
                data-ci-missing={row ? undefined : true}
                aria-label={unit.label + ' 엑셀 행'}
                value={row}
                disabled={!choices.length}
                onChange={(e) => assign(i, Number(e.target.value))}
              >
                <option value={0}>행 선택</option>
                {!choices.length && !!row && <option value={row}>{row}행</option>}
                {choices.map((c) => (
                  <option key={c.id} value={c.id} disabled={plan.rows.some((r, j) => r === c.id && i !== j)}>
                    {c.id}행 · {c.label || '이름 없음'}
                    {c.duplicate ? ' (중복)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <small className="qf-key">원본 이름</small>
              {row ? plan.names?.[i] || '이름 없음' : '미연결'}
            </div>
          </div>
        )
      })}
      {!!choices.length && input.units.length > choices.length && (
        <p role="alert">빈 행보다 제출 대상이 많습니다. 원본에 행을 추가하거나 파일로 받으세요.</p>
      )}
    </section>
  )
}
