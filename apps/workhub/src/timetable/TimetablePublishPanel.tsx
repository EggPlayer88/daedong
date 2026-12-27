import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { conflictReview, remainingSemester, type Semester } from './semester-review'
import type { Membership } from '../contracts'
import { useEditDraft } from '../app/edit-drafts'
import { canonical, ServiceError } from '../services/service-values'
import type { OperationCommand, OperationReceipt, OperationsView, PublishInput, PublishPreview, TimetableOperationsServer } from './operations-contracts'
import { dateOffset, operationDate, OperationChangeList } from './OperationChangeList'
import type { OperationsExtensions } from './operations-next-contracts'
import { PublicationManifestPanel } from './PublicationManifestPanel'
import type { PublicationCommitCommand, PublicationCommitReceipt } from './publication-execution-contracts'

interface PublishForm { draftId: string; draftVersion: number; from: string; lastDay: string; dirty: boolean }
interface Props {
  server: TimetableOperationsServer; member: Membership; view: OperationsView | null; loading: boolean; locked: boolean
  onCommand: (command: OperationCommand) => Promise<OperationReceipt>; onDirtyChange: (dirty: boolean) => void
  initialDraftId?: string; initialDraftVersion?: number; onInitialDraftConsumed?: () => void
  extensions?: OperationsExtensions
  onPublicationCommand?: (command: PublicationCommitCommand) => Promise<PublicationCommitReceipt>
  onPublicationBusyChange?: (busy: boolean) => void
}
const message = (error: unknown) => error instanceof ServiceError ? error.message : '검토 결과를 확인하지 못했습니다. 입력을 보관했습니다.'
const blank = (view: OperationsView | null): PublishForm => ({ draftId: '', draftVersion: 0, from: view?.from ?? '', lastDay: view ? dateOffset(view.until, -1) : '', dirty: false })

export function TimetablePublishPanel({ server, member, view, loading, locked, onCommand, onDirtyChange, extensions, onPublicationCommand, onPublicationBusyChange, initialDraftId, initialDraftVersion, onInitialDraftConsumed }: Props) {
  const id = useId(), memory = useEditDraft<PublishForm>(member, 'timetable-publish')
  const [form, setForm] = useState(() => memory.initial ?? blank(view)), [preview, setPreview] = useState<PublishPreview>()
  const [confirmed, setConfirmed] = useState(false), [previewing, setPreviewing] = useState(false), [error, setError] = useState('')
  const [now, setNow] = useState(Date.now), [discard, setDiscard] = useState(false)
  const [publicationBusy, setPublicationBusy] = useState(false), [linkNotice, setLinkNotice] = useState(''), [sourceNotice, setSourceNotice] = useState('')
  const linkedDraft = useRef('')
  const epoch = useRef(0), requestRunning = useRef(false), current = useRef({ view, form, locked }), feedback = useRef<HTMLDivElement>(null)
  current.current = { view, form, locked }
  const identity = view ? canonical(view) : ''
  const source = useRef(identity)
  const selected = view?.drafts.find(row => row.id === form.draftId && row.version === form.draftVersion)
  const [scope, setScope] = useState<{ key:string; term?:Semester }>()
  const choiceKey = JSON.stringify([member.id, selected?.id, selected?.version, view?.asOf])
  const term = scope?.key === choiceKey ? scope.term : undefined
  const fetching = Boolean(selected && server.semester && scope?.key !== choiceKey)
  const today = view ? operationDate(view.asOf,view.timeZone) : ''
  const remaining = term && remainingSemester(term,today)
  const conflicts = useMemo(() => preview && view ? conflictReview(preview,view.timeZone) : undefined, [preview,view])
  const allowed = Boolean(view?.canPublish && !loading)
  const staleDraft = Boolean(form.draftId && !selected)
  const until = dateOffset(form.lastDay, 1)
  const input: PublishInput = { draftId: form.draftId, draftVersion: form.draftVersion, from: form.from, until }
  const validInput = Boolean(selected && !fetching && dateOffset(form.from, 0) && until && form.from < until &&
    (!term || form.from >= term.firstDay && form.lastDay <= term.lastDay))
  const expired = Boolean(preview && Date.parse(preview.expiresAt) <= now)
  const currentPreview = Boolean(preview && source.current === identity && canonical(preview.input) === canonical(input) && !expired)
  const blocked = Boolean(preview && (preview.blockers.length || preview.preserved.existingChanges === 'blocked'))
  const canCommit = allowed && !locked && !previewing && !publicationBusy && currentPreview && confirmed && !blocked
  function update(next: PublishForm) { setLinkNotice(''); setSourceNotice(''); setForm(next); memory.save(next.dirty ? next : undefined); setPreview(undefined); setConfirmed(false); setError(''); setDiscard(false); epoch.current++ }
  useEffect(() => {
    if (!initialDraftId || !Number.isSafeInteger(initialDraftVersion) || initialDraftVersion! < 1 || !view || loading || locked) return
    const key = JSON.stringify([initialDraftId, initialDraftVersion])
    if (linkedDraft.current === key) return
    linkedDraft.current = key; onInitialDraftConsumed?.()
    if (form.dirty) { setLinkNotice('작성 중인 확정 입력을 보존했습니다. 연결한 초안으로 자동 교체하지 않습니다.'); return }
    if (!view.canPublish || !view.drafts.some(row => row.id === initialDraftId && row.version === initialDraftVersion)) { setLinkNotice('편성 화면에서 연결한 초안의 현재 판이나 확정 권한을 확인할 수 없습니다. 최신 저장 초안을 직접 선택해 주세요.'); return }
    const next = { ...blank(view), ...(server.semester ? {from:'', lastDay:''} : {}), draftId: initialDraftId, draftVersion: initialDraftVersion!, dirty: true }
    setForm(next); memory.save(next, true); setPreview(undefined); setConfirmed(false); setLinkNotice('편성 화면에서 저장한 초안을 선택했습니다. 적용 기간을 정하고 변경 영향을 확인해 주세요. 아직 학교 시간표로 확정하지 않았습니다.')
  }, [initialDraftId, initialDraftVersion, view, loading, locked, form.dirty, onInitialDraftConsumed])
  useEffect(() => {
    if (!allowed || !selected || !server.semester) return
    let active = true
    void server.semester(member.id,selected).then(result => {
      if (!active) return
      setScope({key:choiceKey,term:result})
      const live = current.current.form
      if (live.from || live.lastDay || !result || live.draftId !== selected.id || live.draftVersion !== selected.version) return
      const range = remainingSemester(result,today)
      if (range) {
        const next = {...live,...range}
        setForm(next); memory.save(next,true)
      }
    }).catch(() => { if (active) setScope({key:choiceKey}) })
    return () => { active = false }
  }, [choiceKey, allowed, server])
  useEffect(() => { onDirtyChange(form.dirty || previewing || publicationBusy); return () => onDirtyChange(false) }, [form.dirty, previewing, publicationBusy, onDirtyChange])
  useEffect(() => { if (!form.dirty && view && !initialDraftId) setForm(blank(view)) }, [view, form.dirty, initialDraftId])
  useEffect(() => {
    if (source.current !== identity && form.dirty) setSourceNotice('현재 초안이나 시간표가 갱신되어 이전 검토를 해제했습니다. 선택한 초안과 적용 기간은 보관했습니다. 변경 영향을 다시 확인해 주세요.')
    epoch.current++; setPreview(undefined); setConfirmed(false); setPreviewing(false); requestRunning.current = false; source.current = identity
  }, [identity])
  useEffect(() => () => { epoch.current++; requestRunning.current = false }, [])
  useEffect(() => { if (!preview) return; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [preview])
  useEffect(() => { if (error) feedback.current?.focus() }, [error])
  function change(patch: Partial<PublishForm>) { if (!allowed || locked || previewing || publicationBusy) return; update({ ...form, ...patch, dirty: true }) }
  async function inspect() {
    if (!allowed || locked || publicationBusy || requestRunning.current || !validInput) { if (!validInput) setError('저장된 초안과 올바른 적용 기간을 선택해 주세요.'); return }
    requestRunning.current = true; setPreviewing(true); setError(''); setSourceNotice(''); setPreview(undefined); setConfirmed(false)
    const run = ++epoch.current, requested = structuredClone(input), basis = identity
    try {
      const result = await server.previewPublish(member.id, requested)
      const live = current.current, liveInput = { draftId: live.form.draftId, draftVersion: live.form.draftVersion, from: live.form.from, until: dateOffset(live.form.lastDay, 1) }
      if (run !== epoch.current || !live.view?.canPublish || live.locked || canonical(live.view) !== basis || canonical(liveInput) !== canonical(requested)) return
      if (canonical(result.input) !== canonical(requested)) throw new ServiceError('INVALID_RESPONSE')
      source.current = basis; setPreview(result); setNow(Date.now())
    } catch (failure) { if (run === epoch.current) setError(message(failure)) }
    finally { if (run === epoch.current) { requestRunning.current = false; setPreviewing(false) } }
  }
  async function publish() {
    if (!validInput || !canCommit || !preview || requestRunning.current) return
    if (Date.parse(preview.expiresAt) <= Date.now()) { setNow(Date.now()); setConfirmed(false); return }
    requestRunning.current = true; setError('')
    try {
      await onCommand({ kind: 'publish', preview: { previewId: preview.previewId, previewHash: preview.previewHash, expiresAt: preview.expiresAt, input: structuredClone(preview.input) } })
      update(blank(current.current.view))
    } catch (failure) { setError(message(failure)); setConfirmed(false) }
    finally { requestRunning.current = false }
  }
  if (!allowed) return <section className="ttops-card" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>시간표 확정</h3>
    <p>{loading ? '공개 권한과 저장된 초안을 확인하는 중입니다.' : '시간표 확정 담당 권한과 서버 준비 상태가 확인되어야 초안을 열 수 있습니다.'}</p>
    {linkNotice && <p role="status">{linkNotice}</p>}
    {form.dirty && <p className="ttops-muted">작성 중인 입력은 현재 탭에 보관했습니다. 다시 연결되면 이어서 확인할 수 있습니다.</p>}
  </section>
  return <section className="ttops-card" aria-labelledby={`${id}-title`}>
    <h3 id={`${id}-title`}>저장한 초안을 학교 시간표로 확정</h3>
    <p className="ttops-muted">확정 전까지는 시간표가 바뀌지 않습니다. 첫 편성은 학기 전체에, 학기 중에는 적용일부터 학기 말까지 주간 배치를 반복합니다. 휴업일과 이미 진행한 수업은 보존합니다.</p>
    <p>학기 중 배치를 바꾸려면 편성 관리에서 기존 초안을 불러와 수정하고 새 이름으로 저장하세요. 하루만 바꾸려면 교환·변경 요청을 이용하세요.</p>
    {linkNotice && <p role="status">{linkNotice}</p>}
    {sourceNotice && <p role="status">{sourceNotice}</p>}
    <div ref={feedback} tabIndex={-1}>{error && <p role="alert" className="ttops-error">{error}</p>}</div>
    {!view?.drafts.length && <p role="status">편성 화면에서 초안을 먼저 저장해 주세요.</p>}
    <fieldset disabled={locked || previewing || publicationBusy} className="ttops-fields">
      <legend>1. 초안과 적용 기간</legend>
      <label>확정할 저장 초안<select aria-label="확정할 저장 초안" value={form.draftId ? `${form.draftId}@${form.draftVersion}` : ''} onChange={event => {
        const draft = view!.drafts.find(row => `${row.id}@${row.version}` === event.target.value)
        // 같은 초안의 새 판을 다시 선택하면 직접 정한 기간을 보존하고 검토만 다시 받는다.
        const resetPeriod = server.semester && draft?.id !== form.draftId
        change({ draftId: draft?.id ?? '', draftVersion: draft?.version ?? 0, ...(resetPeriod ? {from:'',lastDay:''} : {}) })
      }}>
        <option value="">초안 선택</option>{staleDraft && <option value={`${form.draftId}@${form.draftVersion}`}>이전 초안 · 현재 판 재확인 필요</option>}{view!.drafts.map(draft => <option key={draft.id} value={`${draft.id}@${draft.version}`}>{draft.title} · {draft.version}판</option>)}
      </select></label>
      {fetching && <p role="status">저장 초안과 대상 학기를 확인하고 있습니다.</p>}
      {selected && server.semester && !fetching && !term && <p role="status">이 초안의 학기 기간을 확인하지 못했습니다. 적용 기간을 직접 입력하세요. 학교 서버에서 학기 범위를 다시 검사합니다.</p>}
      {term && <>
        <p><strong>{term.schoolYear}학년도 {term.label}</strong> · {term.firstDay} ~ {term.lastDay}</p>
        <div className="ttboard-actions">
          <button type="button" className="secondary" onClick={() => change({from:term.firstDay,lastDay:term.lastDay})}>학기 전체 선택</button>
          <button type="button" className="secondary" disabled={!remaining} onClick={() => remaining && change({from:form.from >= remaining.from && form.from <= term.lastDay ? form.from : remaining.from, lastDay:term.lastDay})}>적용일부터 학기 말까지</button>
        </div>
        {today >= term.firstDay && <p>학기 중 변경은 내일 이후의 적용 시작일을 정하세요. 오늘을 포함하면 아직 시작하지 않은 오늘 수업도 바뀔 수 있습니다.</p>}
        {form.from && form.lastDay && !validInput && <p role="alert">시작일과 마지막 날을 해당 학기 안에서 순서대로 정하세요.</p>}
      </>}
      <div className="ttops-form-row"><label>적용 시작일<input aria-label="적용 시작일" type="date" value={form.from} onChange={event => change({ from: event.target.value })} /></label><label>적용 마지막 날<input aria-label="적용 마지막 날" type="date" value={form.lastDay} onChange={event => change({ lastDay: event.target.value })} /></label></div>
      <p className="ttops-muted">마지막 날까지 적용합니다. 학교 시간대: {view!.timeZone}</p>
      {staleDraft && <p role="alert" className="ttops-error">선택한 초안의 판이나 공개 권한이 바뀌었습니다. 최신 초안을 다시 선택해 주세요.</p>}
      <button type="button" disabled={!validInput} onClick={() => void inspect()}>{previewing ? '변경 영향 확인 중…' : '적용 전 변경 영향 확인'}</button>
    </fieldset>
    <PublicationManifestPanel extensions={extensions} memberId={member.id} input={input} sourceKey={identity} timeZone={view!.timeZone} disabled={locked || previewing || !validInput}
      onBusyChange={busy => { setPublicationBusy(busy); onPublicationBusyChange?.(busy) }}
      onCommand={onPublicationCommand ? async command => { const receipt = await onPublicationCommand(command); update(blank(current.current.view)); return receipt } : undefined} />
    {preview && <section className="ttops-preview" aria-labelledby={`${id}-preview`}>
      <h4 id={`${id}-preview`}>2. 적용 전 최종 확인</h4>
      <p><strong>{preview.input.from} ~ {dateOffset(preview.input.until, -1)}</strong>에 적용할 수업 {preview.changes.length}건을 확인했습니다.</p>
      <ul className="ttops-assurances"><li>적용 기간 앞뒤의 수업 보존</li><li>이미 진행한 수업과 연결 기록 보존</li><li>{preview.preserved.existingChanges === 'retained' ? '기존 수업 변경 내역 보존' : '기존 수업 변경 내역과 충돌 · 확정 불가'}</li></ul>
      {preview.blockers.length > 0 && <div className="ttops-error"><strong role="alert">먼저 해결해야 할 항목</strong>
        {conflicts?.items.map((item,index) => <div key={index}><p>{item.message} {item.action}</p>
          {item.lessons.length > 0 && <details><summary>해당 수업 {item.lessons.length}건 확인</summary>
            <OperationChangeList changes={item.lessons} timeZone={view!.timeZone} /></details>}</div>)}
        {conflicts?.next && <><p>시작일을 미루면 그 전까지 모든 학급이 기존 시간표와 교환을 유지합니다. 다시 검토한 뒤에만 확정할 수 있습니다.</p>
          <button type="button" disabled={locked || publicationBusy || expired} onClick={() => change({from:conflicts.next})}>{conflicts.next}부터로 시작일 변경</button></>}
      </div>}
      {preview.excludedDays.length > 0 && <details className="ttops-exclusions"><summary>편성에서 제외된 날짜 {preview.excludedDays.length}일</summary><ul>{preview.excludedDays.map(day => <li key={day.date}>{day.date} · {day.reason}</li>)}</ul></details>}
      <p className="ttops-muted">시각이 같아도 고정·불가 조건 또는 교시 기준이 바뀌면 검토 목록에 포함됩니다. 확정 후에는 교사 공개본과 다시 대조하세요.</p>
      <OperationChangeList changes={preview.changes} timeZone={view!.timeZone} />
      {preview.participants.length > 0 && <details><summary>영향을 받는 교사 {preview.participants.length}명</summary><p>{preview.participants.map(row => row.name).join(' · ')}</p></details>}
      {expired && <p role="alert" className="ttops-error">미리보기 유효 시간이 지났습니다. 변경 영향을 다시 확인해 주세요.</p>}
      {expired && <button type="button" className="secondary" disabled={locked || previewing || publicationBusy || !validInput} onClick={() => void inspect()}>같은 입력으로 변경 영향 다시 확인</button>}
      <label className="ttops-check"><input type="checkbox" checked={confirmed} disabled={locked || publicationBusy || expired || blocked} onChange={event => setConfirmed(event.target.checked)} />적용 기간과 변경 수업을 확인했으며, 학교 시간표로 확정합니다.</label>
      <button type="button" disabled={!validInput || !canCommit} onClick={() => void publish()}>확인한 시간표 확정</button>
      <p className="ttops-muted">시간표 확정과 교사 메시지 발송은 별도입니다.</p>
    </section>}
    {form.dirty && !locked && <div className="ttops-reset">{discard ? <><p>기간과 초안 선택을 비웁니다. 이미 확정한 시간표는 바뀌지 않습니다.</p><button type="button" className="secondary" disabled={publicationBusy || previewing} onClick={() => update(blank(view))}>확정 입력 비우기</button><button type="button" className="secondary" disabled={publicationBusy || previewing} onClick={() => setDiscard(false)}>계속 작성</button></> : <button type="button" className="secondary" disabled={previewing || publicationBusy} onClick={() => setDiscard(true)}>확정 입력 정리</button>}</div>}
  </section>
}
