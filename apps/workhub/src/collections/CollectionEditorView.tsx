import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ComposeAid } from './ComposeAid'
import { RequestLabel, CorrectionInfo, UnchangedFiles } from './CollectionContext'
import { HomeCollectionList, useManagerProgress } from './CollectionListInsights'
import { FileHelp, IntakeChecks } from './IntakeChecks'
import { IntakeStart, CollectionFollowup } from './IntakeStart'
import { FormRows, FormSetup } from './FormSetup'
import { FormAnswers } from './FormAnswers'
import { FormProof, FormResults } from './FormResults'
import { type QuestionSource, answerError, instructionsOf, isQuick, limits, planError, readPlan, readableAnswer, remapUnits, withPlan } from './quick-form'
import type { CollectionRequest } from '../workflows/types'
import { Glyph } from '../design/Symbol'
import { StatusTag, type Tone } from '../design/Primitives'
import formStyles from './quick-form.css?inline'
import { collectionStateLabel } from './presentation'
import { CollectionOperations } from './CollectionOperations'
import { FollowupActions } from '../app/FollowupActions'
import { collectionOrigin } from '../app/followup-draft'
import { CollectionReminder } from './CollectionReminder'
import { type FilePolicy, type FileReference } from '../files/contracts'
import { formatFileBytes } from '../files/FileControls'
import { collectionDocumentPolicy, collectionFileAccept, collectionFileLabel, COLLECTION_XLSX_MAX_BYTES } from '../files/collection-document-policy'
import { type CollectionCommand, type CollectionFileParent } from './contracts'
import { CollectionTargetPicker } from './CollectionUnitsEditor'
import { AnswerInputComparison, CollectionInputComparison } from './CollectionInputComparison'
import { CollectionSubmissionHistory } from './CollectionSubmissionHistory'
import { CollectionServerExport } from './CollectionServerExport'
import { formatCollectionRecordedTime, summarizeCollectionSubmission } from './submission-summary'
import { CollectionSubmissionGuide } from './CollectionSubmissionGuide'
import { CollectionUnitWorkbench } from './CollectionUnitWorkbench'
import styles from './collection-server.css?inline'
import composerStyles from '../app/composer-layout.css?inline'
import coherentStyles from './collection-coherent.css?inline'
import pageStyles from './collection-page.css?inline'
import { ComposerOptions } from '../app/ComposerOptions'
import { useComposerViewport } from '../app/useComposerViewport'
import { inputOf, same } from './collection-editor-model'
import type { useCollectionEditor } from './useCollectionEditor'

// 접수 여부와 기한은 기존 판정 문구를 그대로 쓰고, 색은 읽기 보조로만 쓴다.
const listTones: Partial<Record<string, Tone>> = {
  '접수 중': 'info',
  '기한 지남 · 접수 중': 'warning',
  '공개됨 · 접수 상태 확인 필요': 'warning',
  '담당자 초안': 'assistant',
}
function ConversationDetails({ enabled, summary, children }: { enabled: boolean; summary: string; children: ReactNode }) {
  return enabled ? <details className="cs-conversation-details"><summary>{summary}</summary>{children}</details> : <>{children}</>
}
export function CollectionEditorView({ model, presentation = 'page' }: { model: ReturnType<typeof useCollectionEditor>; presentation?: 'page' | 'assistant' }) {
  const assistant = presentation === 'assistant'
  const [fileCheck,setFileCheck]=useState<{key:string;waiting:boolean}>()
  const [rowSource,setRowSource]=useState<QuestionSource>()
  const [verified,setVerified]=useState<CollectionRequest>()
  const openedCompose = useRef<string>()
  const reviewedSave = useRef<string>()
  const [submitReview, setSubmitReview] = useState<{
    command: Extract<CollectionCommand, { kind: 'submit' }>
    input: unknown
    label: string
    request: { id: string; version: number; title: string; dueDate: string }
  }>()
  const {
    answerClosed,
    answerSubmitClosed,
    canWriteSubmission,
    submissionArchived,
    allowedMembers,
    attachGenerated,
    blocked,
    busy,
    canRetainAction,
    canShowAnswer,
    canShowEditor,
    canStartEditor,
    canUploadFile,
    offeredCompose,
    finishCompose,
    startEditor,
    chooseFile,
    compareLatest,
    comparison,
    comparisonUnit,
    cursor,
    date,
    detail,
    discardIncomingFile,
    dirty,
    download,
    enabled,
    error,
    exportBusy,
    focusNext,
    hadSubmission,
    hasWork,
    history,
    incomingFile,
    inputBlocked,
    list,
    loading,
    locked,
    managementUnit,
    member,
    memberLabel,
    members,
    mutate,
    newCollectionPolicy,
    notice,
    openAnswer,
    operationState,
    operations,
    panelRef,
    parkEditing,
    parked,
    pending,
    pickerId,
    publishReview,
    readError,
    readiness,
    reload,
    resetEditing,
    restoring,
    resumeEditing,
    retainComparedInput,
    revision,
    saveEditor,
    savedAnswerReview,
    savingRequest,
    selectTemplates,
    selectedId,
    selectedUnit,
    server,
    session,
    setCursor,
    setDetail,
    setError,
    setExportBusy,
    setHistory,
    setNotice,
    setOperationState,
    setOperationsLocked,
    setPublishReview,
    setReload,
    setSession,
    statuses,
    submissionClosed,
    submissionGuide,
    submitManagement,
    unitValidation,
    uploadFile,
  } = model
  useComposerViewport(panelRef)
  const [showAll, setShowAll] = useState(false)
  const filtered = model.homeFilter && !showAll
  const progress = useManagerProgress(model, !assistant && !filtered)
  useEffect(() => {
    // 대화에서 명시적으로 이어 온 초안만 연다. 저장·공개는 하지 않으며 작성 중 입력은 덮지 않는다.
    if (!offeredCompose || (!assistant && offeredCompose.origin !== 'message') || !canStartEditor || openedCompose.current === offeredCompose.id) return
    openedCompose.current = offeredCompose.id
    startEditor(true)
  }, [assistant, offeredCompose?.id, offeredCompose?.origin, canStartEditor, startEditor])
  useEffect(() => { if (!session.answer) setSubmitReview(undefined) }, [session.answer])
  function currentSubmitCommand(): Extract<CollectionCommand, { kind: 'submit' }> | undefined {
    const answer = session.answer
    if (!answer?.original || !selectedUnit || selectedUnit.responsibleMemberId !== member.id) return undefined
    return { kind: 'submit', requestId: answer.requestId, unitId: answer.unitId,
      draftId: answer.original.id, expectedDraftVersion: answer.original.version,
      expectedVersion: selectedUnit.version, reason: answer.reason,
      ...(answer.correctionRequestId ? { correctionRequestId: answer.correctionRequestId } : {}) }
  }
  // 동일한 목록을 사용하되 제출할 일이 보이면 교사가 해당 건부터 열 수 있게 한다.
  const hasOwnSubmission = list?.items.some(request => request.status === 'published' &&
    Array.isArray(request.units) && request.units.some(unit => unit?.responsibleMemberId === member.id ||
      unit?.contributorMemberIds?.includes(member.id)))
  const intakeStart = list && readiness?.available && !hasWork && <IntakeStart key={member.id} paged={Boolean(cursor)} list={list} server={server}
                ai={model.ai} member={member} roster={allowedMembers} date={date}
                disabled={!canStartEditor} onStart={seed=>startEditor(false,seed)}
                onReuse={request=>void model.reuseCollection(request)}
                onOpen={id=>{focusNext('detail');setSession({selectedId:id});setNotice('');setError('')}}/>
  const editingPlan=readPlan(session.editor?.input)
  const quickEdit=isQuick(session.editor?.input)
  const quick=isQuick(detail?.request)
  const activePlan=readPlan(detail?.request)
  const pendingFile=session.editor?.staged?.length===1 && !quickEdit && !session.editor.input.fileCollection?.templates.length
    && (fileCheck?.key!==session.editor.staged[0].id || fileCheck.waiting)
  const issue=session.editor?planError(session.editor.input,Boolean(session.editor.staged?.length)):''
  const answerProblem=quick && detail && session.answer && selectedUnit
    ? planError(detail.request)||(activePlan?answerError(activePlan,session.answer.input.text,selectedUnit.label):'작성 항목을 확인해 주세요.'):''
  const needsReview=assistant||quick
  const formUnit=activePlan && selectedUnit && detail ? detail.request.units.findIndex(u=>u.label===selectedUnit.label&&u.responsibleMemberId===selectedUnit.responsibleMemberId) : -1
  const rowName=activePlan?.format==='xlsx'&&formUnit>=0 ? activePlan.names?.[formUnit] : ''
  const personalQuick = Boolean(quick && detail?.request.status === 'published' && detail.request.managerMemberId !== member.id)
  const personalFile = Boolean(!quick && detail?.request.status==='published' && detail.request.managerMemberId!==member.id && detail.request.fileCollection?.templates.length)
  const myUnits = personalQuick || personalFile ? detail!.units.filter(unit => unit.members.some(person => person.id === member.id)) : []
  const myUnit = myUnits.length === 1 && (personalFile || (activePlan && !planError(detail!.request))) ? myUnits[0] : undefined
  const myRow = myUnit && activePlan?.format === 'xlsx' ? activePlan.names?.[detail!.request.units.findIndex(
    unit => unit.label === myUnit.label && unit.responsibleMemberId === myUnit.responsibleMemberId)] : ''
  const mySummary = myUnit ? summarizeCollectionSubmission(detail!, myUnit, date) : undefined
  const myReview = mySummary?.reviewState==='changes_requested' &&
    mySummary.reviews.find(r=>r.submissionId===mySummary.current?.id && r.decision==='changes_requested')
  const receipt = mySummary && <>
    {myReview && myReview.note && <p className="qf-preserve">수정할 내용 · {myReview.note}</p>}
    {mySummary.pendingSupplements.length>0
      ? <p>보완 기한 · {mySummary.pendingSupplements.map(s=>s.dueDate).join(' / ')}</p>
      : mySummary.current && ['accepted','pending','complete'].includes(mySummary.reviewState) &&
        <p>{mySummary.current.revision}차 제출 접수 · {mySummary.current.receiptDate}</p>}
  </>
  const correction = detail?.supplements.find(s=>s.id===session.answer?.correctionRequestId &&
    s.unitId===selectedUnit?.id && !s.fulfilledSubmissionId)
  const currentSubmitRequest = detail ? { id: detail.request.id, version: detail.request.version, title: detail.request.title, dueDate: detail.request.dueDate } : undefined
  const submitReviewCurrent = Boolean(submitReview && same(submitReview.command, currentSubmitCommand()) &&
    same(submitReview.input, session.answer?.input) && same(submitReview.request, currentSubmitRequest) &&
    submitReview.label === selectedUnit?.label)
  useEffect(() => {
    if (!needsReview || !savedAnswerReview || blocked || answerSubmitClosed || !submissionGuide?.canSubmit ||
        !canShowAnswer || !currentSubmitRequest || !session.answer || !selectedUnit) return
    const command = currentSubmitCommand()
    const saved = savedAnswerReview
    const key = `${saved.requestId}:${saved.unitId}:${saved.draftId}:${saved.version}`
    if (!command || reviewedSave.current === key || command.requestId !== saved.requestId ||
        command.unitId !== saved.unitId || command.draftId !== saved.draftId ||
        command.expectedDraftVersion !== saved.version || !same(session.answer.input, saved.input)) return
    // 접수 판을 다시 읽은 뒤 검토 카드만 보여 준다. 제출은 마지막 버튼을 눌렀을 때만 실행한다.
    reviewedSave.current = key
    setSubmitReview({ command, input: structuredClone(session.answer.input), label: selectedUnit.label, request: currentSubmitRequest })
  }, [needsReview, savedAnswerReview, blocked, answerSubmitClosed, submissionGuide?.canSubmit,
    canShowAnswer, currentSubmitRequest, session.answer, selectedUnit])
  function filesView(
    files: FileReference[],
    parent?: CollectionFileParent,
    remove?: (id: string) => void,
    downloadable?: string[],
  ) {
    return (
      <ul className="cs-files">
        {files.map((file) => (
          <li key={file.id}>
            <span>
              {file.name} <small>{formatFileBytes(file.bytes)}</small>
            </span>
            <div>
              {parent && (!downloadable || downloadable.includes(file.id)) && (
                <button
                  type="button"
                  disabled={!!busy || exportBusy}
                  aria-label={`${file.name} 다운로드`}
                  onClick={() => {
                    void download(parent, file)
                  }}
                >
                  내려받기
                </button>
              )}
              {remove && (
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => remove(file.id)}
                  aria-label={`${file.name} 제거`}
                >
                  제거
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    )
  }
  function picker(label: string, parent: CollectionFileParent, files: FileReference[]) {
    const originalPolicy =
      parent.kind === 'template'
        ? session.editor?.input.fileCollection?.policy
        : detail?.request.fileCollection?.policy
    if (!originalPolicy) return null
    let filePolicy: FilePolicy
    try {
      filePolicy = collectionDocumentPolicy(originalPolicy, readiness?.policy)
    } catch {
      return (
        <p className="cs-warning">
          현재 올릴 수 있는 형식이 없습니다. 담당자에게 파일 규칙 확인을 요청해 주세요. 기존 파일은 내려받을 수 있습니다.
        </p>
      )
    }
    const descriptionId = `${pickerId}-${parent.kind}-file-rule`
    return (
      <label className="cs-file-picker">
        {label}
        <input
          type="file"
          aria-label={label}
          aria-describedby={descriptionId}
          data-cs-focus={parent.kind==='draft'?'draft-picker':undefined}
          disabled={
            blocked ||
            (parent.kind === 'draft' && !canWriteSubmission(parent.unitId)) ||
            (parent.kind === 'template' && files.length >= filePolicy.maxFiles)
          }
          accept={collectionFileAccept(filePolicy)}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            chooseFile(file, parent, files, filePolicy)
          }}
        />
        <small id={descriptionId}>
          {collectionFileLabel(filePolicy)} · 파일당 {formatFileBytes(filePolicy.maxFileBytes)} · 첨부 {files.length}/
          {filePolicy.maxFiles}개
          {filePolicy.extensions.includes('xlsx') && filePolicy.maxFileBytes > COLLECTION_XLSX_MAX_BYTES && ` · Excel은 ${formatFileBytes(COLLECTION_XLSX_MAX_BYTES)}까지`}
          {parent.kind==='draft' && files.length
            ? files.length >= filePolicy.maxFiles
              ? ' · 같은 이름은 검사 후 교체합니다. 다른 이름은 기존 첨부를 제거한 뒤 선택하세요.'
              : ' · 같은 이름의 파일을 선택하면 검사 후 교체할 수 있습니다.'
            : files.length >= filePolicy.maxFiles
            ? ' · 다른 파일을 올리려면 기존 첨부 선택을 먼저 제거해 주세요.'
            : ''}
        </small>
      </label>
    )
  }
  const parkAction = !parked && !pending && readiness?.available && (
    <div className="cs-park-action">
      <span>이 탭에만 보관</span>
      <button type="button" disabled={Boolean(busy || session.upload || exportBusy || savingRequest || restoring)}
        onClick={parkEditing}>입력 보관하고 접기</button>
    </div>
  )
  const teacherName = (id: string) => {
    const teacher = allowedMembers.find(person => person.id === id)
    return teacher ? memberLabel(teacher) : '현재 명부에 없는 교사'
  }
  const publishCurrent = Boolean(publishReview && detail && same(publishReview, detail.request))
  return (
    <section ref={panelRef} className="collection-server collection-coherent" aria-label="서버 문서 수합" data-cs-page={assistant ? undefined : ''}>
      <style>{styles + composerStyles + coherentStyles + formStyles + (assistant ? '' : pageStyles)}</style>
      <header className="cs-heading ws-page-intro">
        <div>
          <h2>{assistant ? '수합 작업' : '문서 수합'}</h2>
        </div>
        {readiness?.available && !parked && (!assistant || !hasWork) && (
          <div className="cs-actions">
            <button
              type="button"
              disabled={!!busy || !!pending || loading || exportBusy}
              onClick={() => setReload((value) => value + 1)}
            >
              새로고침
            </button>
            {!hasWork && !personalQuick && !personalFile && <button
              type="button"
              className={detail ? undefined : 'cs-primary'}
              data-cs-focus="create-button"
              disabled={!canStartEditor}
              onClick={() => startEditor()}
            >
              <Glyph name="add" />새 수합 만들기
            </button>}
          </div>
        )}
      </header>
      {assistant && incomingFile && (
        <section className="cs-notice" aria-label="전달받은 생성 파일">
          <p><strong>{incomingFile.fileName}</strong> · 수합에 첨부할 파일</p>
          <button type="button"
            disabled={Boolean(busy || pending || session.upload || exportBusy || savingRequest)}
            onClick={discardIncomingFile}>전달받은 생성 파일 사용 안 함</button>
          <p className="cs-muted">이 선택을 해제해도 문서함의 생성 원본은 유지됩니다.</p>
        </section>
      )}
      {offeredCompose && (
        <section className="cs-notice" aria-label="전달받은 수합 초안">
          <h3>전달받은 수합 초안</h3>
          {readiness?.available && newCollectionPolicy && list && !readError && (
            <>
              <p>{offeredCompose.title}</p>
              {(offeredCompose.dueDate || Boolean(offeredCompose.targetMemberIds?.length)) && (
                <p>{[offeredCompose.dueDate && `기한 ${offeredCompose.dueDate}`,
                  offeredCompose.targetMemberIds?.length && `개인 제출 ${offeredCompose.targetMemberIds.length}부`].filter(Boolean).join(' · ')}</p>
              )}
            </>
          )}
          <p>{hasWork || parked ? '작성 중인 내용과 미확정 요청을 먼저 마무리해 주세요.'
            : assistant ? '아래에서 기한과 제출 대상을 확인하고 이어갈 수 있어요.' : '작성 화면에서 기한과 제출 대상을 확인하세요.'}</p>
          <div className="cs-actions">
            <button type="button" disabled={!canStartEditor} onClick={() => startEditor(true)}>
              수합 초안 사용
            </button>
            <button type="button" onClick={() => finishCompose(offeredCompose.id)}>
              전달받은 수합 초안 닫기
            </button>
          </div>
        </section>
      )}
      {readiness?.available && !parked && !newCollectionPolicy && (
        <p className="cs-warning">
          파일 수합 규칙을 먼저 연결해야 새 수합을 만들 수 있습니다. 기존 기록은 확인할 수 있습니다.
        </p>
      )}
      {busy && <p role="status">{busy}</p>}
      {notice && (
        <p className="cs-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="cs-error" role="alert">
          {error}
        </p>
      )}
      {/* 원본 재조회가 일시 실패하면 입력을 드러내지 않고도 보관할 수 있게 한다.
          접근 거절로 편집 세션이 삭제된 경우 이 버튼도 남지 않는다. */}
      {(session.review || session.management ||
        (readError && !detail && (session.answer || session.editor?.original))) && parkAction}
      {parked && (
        <section className="cs-notice cs-parked" aria-label="보관한 수합 작업">
          <h3>{pending ? '처리 결과 확인 대기' : '이 탭에 입력 보관 중'}</h3>
          <p>{pending ? '원래 요청 번호로 결과를 확인하세요.' : '접기만으로 서버에 저장되지는 않습니다.'}
            {' '}새로고침하면 파일을 다시 골라야 합니다. 탭 닫기·로그아웃 시 입력이 사라질 수 있습니다.</p>
          <button type="button" disabled={!!busy || exportBusy} onClick={resumeEditing}>
            보관한 입력과 요청 다시 열기
          </button>
        </section>
      )}
      {pending && !parked && (
        <section className="cs-warning" aria-label="수합 저장 결과 확인">
          <h3 role="status">
            {savingRequest ? '수합 요청을 처리하고 있습니다' : '이전 저장 결과 확인이 필요합니다'}
          </h3>
          <p>
            {savingRequest
              ? '입력과 요청 번호를 보관하고 처리 결과를 기다립니다.'
              : '같은 내용과 요청 번호로 다시 확인합니다. 결과를 확인하기 전에는 새 저장을 하지 않습니다. 서버 준비가 해제돼도 이전 요청의 결과는 다시 확인할 수 있습니다.'}
          </p>
          {session.recoveryConflict && (
            <p role="alert">
              기존 요청 기록과 일치하지 않아 자동으로 새 요청을 만들지 않습니다. 보관한 상태로
              관리자에게 확인해 주세요.
            </p>
          )}
          <button
            type="button"
            disabled={!!busy || !enabled}
            onClick={() => {
              void mutate(pending.command, pending.key)
            }}
          >
            {savingRequest ? '처리 결과 확인 중…' : '이전 요청 그대로 다시 확인'}
          </button>
        </section>
      )}
      {!parked && hasWork && (pending || !readiness?.available || (session.upload && readError)) && (
        <section className="cs-warning" aria-label="수합 입력 임시 보관">
          <p>
            입력과 요청 번호를 이 탭에만 보관합니다. 새로고침하면 파일은 다시 골라야 합니다.
          </p>
          <button type="button" disabled={!!busy || exportBusy} onClick={parkEditing}>
            입력 보관하고 다른 메뉴 이용
          </button>
        </section>
      )}
      {readError && (
        <section className="cs-error" role="alert">
          <p>{readError}</p>
          <button type="button" disabled={!!busy} onClick={() => setReload((value) => value + 1)}>
            연결과 원본 다시 확인
          </button>
        </section>
      )}
      {loading && (
        <p className={list || detail || session.editor ? 'cs-sr-only' : undefined} role="status">
          수합 연결과 목록을 확인 중…
        </p>
      )}
      {!loading && !readiness?.available && (
        <section className="cs-empty">
          <h3>문서 수합 연결 준비가 필요합니다</h3>

          <p>
            {!readiness
              ? '현재 연결을 확인하지 못해 원인을 확정할 수 없습니다.'
              : readiness.reason === 'database_missing'
                ? '문서 수합용 DB 함수가 아직 준비되지 않았습니다.'
                : readiness?.reason === 'storage_missing'
                  ? '문서 수합용 파일 저장소 연결이 아직 준비되지 않았습니다.'
                  : readiness?.reason === 'verification_missing'
                    ? '파일 확인 기능이 아직 연결되지 않았습니다.'
                    : '학교의 파일 허용 정책을 먼저 설정해야 합니다.'}
          </p>
          <p>
            새 등록·업로드·제출은 준비 후 이용할 수 있습니다. 기존 자료는 현재 읽기 권한에 따라
            조회하고 내려받을 수 있습니다.
          </p>
          <button type="button" onClick={() => setReload((value) => value + 1)}>
            준비 상태 다시 확인
          </button>
        </section>
      )}
      {!parked &&
        (!readiness?.available || (readError && !detail && !restoring)) &&
        dirty &&
        !pending &&
        (!session.upload || session.upload.cancelable || session.upload.rejected) && (
          <button
            type="button"
            disabled={!!busy}
            onClick={() => {
              resetEditing()
              setNotice('보관한 입력을 버렸습니다. 다른 메뉴로 이동할 수 있습니다.')
            }}
          >
            입력 버리고 닫기
          </button>
        )}
      {enabled && !parked && (
        <>
          {session.conflict && (
            <section className="cs-warning" aria-label="수합 변경 충돌">
              <h3>최신 내용과 내 입력을 비교해 주세요</h3>
              {comparison ? (
                <>
                  {session.editor?.original ? (
                    <CollectionInputComparison
                      base={inputOf(session.editor.original)}
                      latest={inputOf(comparison.detail.request)}
                      mine={session.editor.input}
                      members={members.filter((person) => person.schoolId === member.schoolId)}
                      disabled={!!busy || !!pending}
                      onResolve={(input) => retainComparedInput({ editor: input })}
                    />
                  ) : session.answer ? (
                    <AnswerInputComparison
                      displayText={quick ? text => readableAnswer(comparison.detail.request, text, selectedUnit?.label ?? '') : undefined}
                      base={
                        session.answer.confirmedInput ?? {
                          text: session.answer.original?.text ?? '',
                          number: session.answer.original?.number ?? null,
                          files: session.answer.original?.files ?? [],
                        }
                      }
                      latest={{
                        text: comparison.draft?.text ?? '',
                        number: comparison.draft?.number ?? null,
                        files: comparison.draft?.files ?? [],
                      }}
                      mine={session.answer.input}
                      labels={{
                        text: comparison.detail.request.textLabel,
                        number: comparison.detail.request.numberLabel,
                      }}
                      disabled={!!busy || !!pending}
                      onResolve={(input) => retainComparedInput({ answer: input })}
                    />
                  ) : (
                    <>
                      <div className="cs-comparison">
                        <div>
                          <h4>현재 서버 내용</h4>
                          <p>
                            {comparisonUnit?.label ?? '현재 열람할 수 없는 제출 단위'} · 상태{' '}
                            {comparisonUnit?.version ?? '확인 필요'}판
                          </p>
                          <p>
                            현재 제출:{' '}
                            {comparison.detail.submissions.find(
                              (value) => value.id === comparisonUnit?.currentSubmissionId,
                            )?.revision ?? '없음'}
                            판
                          </p>
                          <p>정정 기한: {comparisonUnit?.correctionUntil || '설정 없음'}</p>
                          <p>{comparisonUnit?.correctionReason}</p>
                        </div>
                        <div>
                          <h4>내 입력</h4>
                          {session.management ? (
                            <>
                              <p>
                                {session.management.kind === 'withdraw' ? '철회' : '정정 허용'}{' '}
                                사유: {session.management.reason}
                              </p>
                              <p>
                                {session.management.dueDate &&
                                  `정정 기한: ${session.management.dueDate}`}
                              </p>
                            </>
                          ) : (
                            <p>검토 의견: {session.review?.note || '없음'}</p>
                          )}
                        </div>
                      </div>
                      {canRetainAction ? (
                        <button
                          type="button"
                          disabled={!!busy}
                          onClick={() => retainComparedInput()}
                        >
                          최신 버전 확인 · 내 입력 유지
                        </button>
                      ) : (
                        <p role="alert">
                          대상 제출 또는 변경 권한이 달라졌습니다. 이 입력을 새 제출에 적용할 수
                          없습니다. 기존 작성을 닫고 최신 제출을 확인해 주세요.
                        </p>
                      )}
                    </>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() => {
                    void compareLatest()
                  }}
                >
                  최신 원본과 비교
                </button>
              )}
              <button
                type="button"
                disabled={!!busy || !!pending}
                onClick={() => {
                  resetEditing(selectedId)
                  setReload((value) => value + 1)
                }}
              >
                내 변경 버리고 다시 열기
              </button>
            </section>
          )}
          {session.upload && (
            <section className="cs-warning" aria-label="서버 파일 확인">
              <h3 tabIndex={-1} data-cs-focus="replace-confirm">{session.upload.file.name}</h3>
              {session.upload.rejected ? (
                <p>{session.upload.replaceId ? '새 파일을 사용할 수 없습니다.' : '이 파일은 사용할 수 없습니다.'}</p>
              ) : loading || restoring ? (
                <p role="status">연결과 파일 제출 준비를 확인하고 있습니다.</p>
              ) : !readiness?.available || readError ? (
                <p>선택한 파일을 보관 중입니다. 위에서 연결 상태를 다시 확인해 주세요.</p>
              ) : session.upload.phase === 'confirm' ? (
                <p>같은 이름의 파일이 이미 첨부되어 있습니다. 새 파일로 교체할까요?</p>
              ) : !busy && error ? (
                <p>{session.upload.phase === 'upload' ? '같은 파일을 다시 전송해 주세요.' : '파일을 다시 선택하지 말고 아래에서 상태를 확인해 주세요.'}</p>
              ) : session.upload.stagedId && session.editor?.saving ? (
                <p>양식 검사가 끝나면 수합 초안을 이어서 저장합니다.</p>
              ) : null}
              {session.upload.replaceId && <p>검사를 통과하기 전에는 기존 첨부가 유지됩니다. 이미 제출한 파일은 바뀌지 않습니다.</p>}
              {session.upload.rejected ? (
                <button
                  type="button"
                  disabled={!!busy}
                  onClick={() =>
                    setSession({
                      ...session,
                      upload: undefined,
                      editor: session.editor
                        ? {
                            ...session.editor,
                            saving: false,
                            staged: session.editor.staged?.filter(
                              (value) => value.id !== session.upload?.stagedId,
                            ),
                          }
                        : undefined,
                    })
                  }
                >
                  거부된 파일 선택 해제
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!canUploadFile(session.upload.parent)}
                    onClick={() => {
                      void uploadFile(session.upload!.phase==='confirm'?{...session.upload!,phase:'prepare'}:session.upload!)
                    }}
                  >
                    {session.upload.phase==='confirm'?'새 파일로 교체':session.upload.phase === 'upload'
                      ? '같은 파일 전송 재시도'
                      : '같은 파일 상태 다시 확인'}
                  </button>
                  {(session.upload.cancelable || session.upload.replaceId) && (
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => {
                        setSession({
                          ...session,
                          upload: undefined,
                          editor: session.editor
                            ? {
                                ...session.editor,
                                saving: false,
                                staged: session.editor.staged?.filter(
                                  (value) => value.id !== session.upload?.stagedId,
                                ),
                              }
                            : undefined,
                        })
                        if (session.upload?.replaceId) focusNext('draft-picker')
                        setNotice('이 파일의 첨부 선택을 취소했습니다.')
                      }}
                    >
                      첨부 선택 취소
                    </button>
                  )}
                </>
              )}
            </section>
          )}
          {canShowEditor && (
            <form
              className="cs-card cs-composer wh-composer"
              data-cs-form="editor"
              aria-label="수합 초안 작성"
              onSubmit={event=>pendingFile?event.preventDefault():saveEditor(event)}
            >
              <div className="cs-composer-heading cs-active-heading wh-compose-heading">
                {/* 첫 입력은 양식 선택이다. 파일 없이 질문만 만들 수도 있다. */}
                {parkAction}
                <h3 tabIndex={-1} data-cs-focus="editor">
                  {session.editor!.original ? '수합 초안 수정' : '새 수합 초안'}
                </h3>
                <span className="cs-draft-badge">공개 전</span>
              </div>
              <fieldset disabled={inputBlocked}>
                <legend className="cs-sr-only">수합 내용</legend>
                <div className="qf-start">
                  <section className="cs-compose-section">
                    <h4>
                      {editingPlan?.format==='form'?'화면에서 답변 받기':<>나눠 줄 양식 <small>선택</small></>}
                    </h4>
                    <p className="cs-muted cs-template-note">
                      {quickEdit ? '파일 없이 화면에서 답변합니다.' : session.editor!.staged !== undefined
                        ? '파일 한 개에서 입력 항목을 찾습니다. 저장할 때 파일을 검사합니다.'
                        : '양식 검사 후 변경 내용을 저장하세요.'}
                    </p>
                    {quickEdit ? <p>{session.editor!.staged?.map(item=>item.file.name).join(', ')}</p> : session.editor!.staged !== undefined ? (
                      <>
                        <label className="cs-file-picker cs-template-picker"
                          onDragOver={event=>event.preventDefault()}
                          onDrop={event=>{event.preventDefault();if(!inputBlocked)selectTemplates(Array.from(event.dataTransfer.files))}}>
                          <span className="cs-template-prompt"><Glyph name="file" />양식 파일 선택 <small>또는 여기에 끌어 놓기</small></span>
                          <input
                            className="cs-sr-only"
                            type="file"
                            aria-label="양식 파일 선택"
                            aria-describedby={`${pickerId}-staged-rule`}
                            accept={collectionFileAccept(collectionDocumentPolicy(session.editor!.input.fileCollection!.policy, readiness?.policy))}
                            multiple
                            onChange={(event) => {
                              const files = Array.from(event.target.files ?? [])
                              event.target.value = ''
                              selectTemplates(files)
                            }}
                          />
                          <small id={`${pickerId}-staged-rule`}>
                            {collectionFileLabel(collectionDocumentPolicy(session.editor!.input.fileCollection!.policy, readiness?.policy))} · 파일당{' '}
                            {formatFileBytes(
                              session.editor!.input.fileCollection!.policy.maxFileBytes,
                            )}{' '}
                            · 최대 {session.editor!.input.fileCollection!.policy.maxFiles}개
                            {session.editor!.input.fileCollection!.policy.extensions.includes('xlsx') && session.editor!.input.fileCollection!.policy.maxFileBytes > COLLECTION_XLSX_MAX_BYTES && ` · Excel은 ${formatFileBytes(COLLECTION_XLSX_MAX_BYTES)}까지`}
                          </small>
                        </label>
                        <ul className="cs-files" aria-label="선택한 양식">
                          {session.editor!.staged.map((item) => (
                            <li key={item.id}>
                              <span>
                                {item.file.name}
                                <small> · {formatFileBytes(item.file.size)} · 저장 대기</small>
                              </span>
                              <button
                                type="button"
                                aria-label={`${item.file.name} 선택 취소`}
                                onClick={() =>
                                  setSession({
                                    ...session,
                                    editor: {
                                      ...session.editor!,
                                      staged: session.editor!.staged!.filter(
                                        (value) => value.id !== item.id,
                                      ),
                                    },
                                  })
                                }
                              >
                                선택 취소
                              </button>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      session.editor!.original &&
                      picker(
                        '양식 파일 선택',
                        {
                          kind: 'template',
                          requestId: session.editor!.original.id,
                          version: session.editor!.original.version,
                        },
                        session.editor!.input.fileCollection?.templates ?? [],
                      )
                    )}
                    {filesView(
                      session.editor!.input.fileCollection?.templates ?? [],
                      session.editor!.original
                        ? {
                            kind: 'template',
                            requestId: session.editor!.original.id,
                            version: session.editor!.original.version,
                          }
                        : undefined,
                      quickEdit ? undefined : (id) =>
                        setSession({
                          ...session,
                          editor: {
                            ...session.editor!,
                            input: {
                              ...session.editor!.input,
                              fileCollection: {
                                ...session.editor!.input.fileCollection!,
                                templates: session.editor!.input.fileCollection!.templates.filter(
                                  (file) => file.id !== id,
                                ),
                              },
                            },
                          },
                        }),
                      session.editor!.original?.fileCollection?.templates.map((file) => file.id) ??
                        [],
                    )}
                    {!quickEdit && (session.editor!.input.title || session.editor!.staged?.length || session.editor!.original
                      ? <FileHelp />
                      : <small className="ci-format">PDF·사진 불가 · HWP·XLS 변환 필요</small>)}
                  </section>
                  <FormSetup members={allowedMembers} onSource={setRowSource} onFileCheck={setFileCheck}
                  onQuestions={input=>setSession({...session,editor:{...session.editor!,input,staged:[]}})} editor={session.editor!} disabled={blocked} server={server} memberId={member.id} ai={model.ai}
                  change={input=>setSession({...session,editor:{...session.editor!,input}})}/>
                </div>
                <div className="cs-compose-columns">
                  <section className="cs-compose-section cs-compose-basics">
                  <h4>수합 내용</h4>
                  <div className="cs-basics">
                    <label>
                      수합 제목
                      <input
                        placeholder="예: 1학기 학급 운영계획"
                        required
                        value={session.editor!.input.title}
                        onChange={(event) =>
                          setSession({
                            ...session,
                            editor: {
                              ...session.editor!,
                              input: { ...session.editor!.input, title: event.target.value },
                            },
                          })
                        }
                      />
                    </label>
                    <label>
                      제출 기한
                      <input
                        type="date"
                        required
                        value={session.editor!.input.dueDate}
                        onChange={(event) =>
                          setSession({
                            ...session,
                            editor: {
                              ...session.editor!,
                              input: { ...session.editor!.input, dueDate: event.target.value },
                            },
                          })
                        }
                      />
                    </label>
                  </div>
                  <label>
                    안내 내용
                    <textarea
                      aria-label="안내 내용"
                      rows={2}
                      placeholder="작성 방법이나 꼭 알려야 할 내용을 적어 주세요."
                      value={instructionsOf(session.editor!.input)}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          editor: {
                            ...session.editor!,
                            input: editingPlan ? withPlan(session.editor!.input,editingPlan,event.target.value) : { ...session.editor!.input, instructions: event.target.value },
                          },
                        })
                      }
                    />
                  </label>
                  {model.ai && !pendingFile && !session.editor!.saving && <ComposeAid
                    server={model.ai} memberId={member.id} members={allowedMembers}
                    input={session.editor!.input} staged={Boolean(session.editor!.staged?.length)}
                    disabled={inputBlocked} change={input=>setSession({...session,editor:{...session.editor!,input}})}/>}
                </section>
                  <CollectionTargetPicker
                    validation={unitValidation}
                    units={session.editor!.input.units}
                    members={allowedMembers}
                    reviewerMemberId={session.editor!.input.reviewerMemberId}
                    disabled={inputBlocked}
                    onChange={(units) =>
                      setSession({
                        ...session,
                        editor: {
                          ...session.editor!,
                          input: remapUnits(session.editor!.input,units,rowSource,allowedMembers),
                        },
                      })
                    }
                  />
                </div>
                {quickEdit&&<FormRows members={allowedMembers} input={session.editor!.input} source={rowSource}
                  change={input=>setSession({...session,editor:{...session.editor!,input}})}/>}
                <ComposerOptions
                  className="cs-optional"
                  initialOpen={session.editor!.input.reviewMode === 'required'}
                  summary={session.editor!.input.reviewMode === 'required'
                    ? '제출 후 검토 · 담당자 확인 필요'
                    : '제출 후 검토 · 검토 없이 완료'}
                >
                  <label>
                    제출 후 검토
                    <select
                      aria-label="제출 후 검토"
                      value={session.editor!.input.reviewerMemberId}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          editor: {
                            ...session.editor!,
                            input: {
                              ...session.editor!.input,
                              reviewerMemberId: event.target.value,
                              reviewMode: event.target.value ? 'required' : 'none',
                            },
                          },
                        })
                      }
                    >
                      <option value="">검토 없이 제출 완료</option>
                      {session.editor!.input.reviewerMemberId &&
                        !allowedMembers.some(
                          (person) => person.id === session.editor!.input.reviewerMemberId,
                        ) && (
                          <option value={session.editor!.input.reviewerMemberId}>
                            기존 검토자 · 현재 명부에 없음
                          </option>
                        )}
                      {allowedMembers
                        .filter(
                          (person) =>
                            person.id === session.editor!.input.reviewerMemberId ||
                            !session.editor!.input.units.some(
                              (unit) => unit.responsibleMemberId === person.id,
                            ),
                        )
                        .map((person) => (
                          <option key={person.id} value={person.id}>
                            {memberLabel(person)} 검토
                          </option>
                        ))}
                    </select>
                  </label>
                </ComposerOptions>
                {!quickEdit&&<ComposerOptions
                  className="cs-optional"
                  initialOpen={Boolean(
                    session.editor!.input.textLabel || session.editor!.input.numberLabel,
                  )}
                  summary="함께 받을 답변 · 글과 숫자"
                >
                  <label>
                    글 응답 질문
                    <input
                      maxLength={120}
                      value={session.editor!.input.textLabel}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          editor: {
                            ...session.editor!,
                            input: {
                              ...session.editor!.input,
                              textLabel: event.target.value,
                              textRequired: event.target.value.trim()
                                ? session.editor!.input.textRequired
                                : false,
                            },
                          },
                        })
                      }
                    />
                  </label>
                  <label className="cs-confirmation">
                    <input
                      type="checkbox"
                      checked={session.editor!.input.textRequired}
                      disabled={!session.editor!.input.textLabel.trim()}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          editor: {
                            ...session.editor!,
                            input: { ...session.editor!.input, textRequired: event.target.checked },
                          },
                        })
                      }
                    />
                    글 응답 필수
                  </label>
                  <label>
                    숫자 응답 질문
                    <input
                      maxLength={120}
                      value={session.editor!.input.numberLabel}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          editor: {
                            ...session.editor!,
                            input: {
                              ...session.editor!.input,
                              numberLabel: event.target.value,
                              numberRequired: event.target.value.trim()
                                ? session.editor!.input.numberRequired
                                : false,
                            },
                          },
                        })
                      }
                    />
                  </label>
                  <label className="cs-confirmation">
                    <input
                      type="checkbox"
                      checked={session.editor!.input.numberRequired}
                      disabled={!session.editor!.input.numberLabel.trim()}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          editor: {
                            ...session.editor!,
                            input: {
                              ...session.editor!.input,
                              numberRequired: event.target.checked,
                            },
                          },
                        })
                      }
                    />
                    숫자 응답 필수 · 0도 유효한 응답
                  </label>
                </ComposerOptions>}
                {/* 첫 글자를 쓰거나 기한을 고를 때 입력란이 밀리지 않도록 저장 동작 옆에 둔다. */}
                <IntakeChecks title={session.editor!.input.title} dueDate={session.editor!.input.dueDate}
                  date={date} targetsValid={Boolean(unitValidation?.valid)} pendingFile={Boolean(pendingFile)}
                  issue={issue} missingRows={editingPlan?.format==='xlsx' ? editingPlan.rows.filter(id=>!id).length : 0} />
              </fieldset>
              <footer className="cs-compose-footer wh-compose-footer">
                <p role="status">
                  {pendingFile?'위에서 파일 사용 방법을 확인해 주세요.':!session.editor!.saving && !unitValidation?.valid ?
                    '제출 대상을 선택하세요. 저장해도 교사에게 공개되지 않습니다.' : issue && readPlan(session.editor!.input)?.format==='xlsx' && !session.editor!.saving ? issue : session.editor!.saving
                    ? session.upload
                      ? '양식을 확인 중입니다. 완료된 파일만 초안에 연결합니다.'
                      : '초안과 양식을 저장 중입니다…'
                    : session.editor!.createdId
                      ? '초안은 만들어졌습니다. 남은 양식을 확인한 뒤 같은 초안에 저장합니다.'
                      : '저장해도 교사에게 공개되지 않습니다.'}
                </p>
                <div className="cs-actions">
                  <button
                    type="submit"
                    className="cs-primary"
                    disabled={blocked || pendingFile || !unitValidation?.valid || Boolean(issue)}
                  >
                    {session.editor!.original ? '수합 초안 변경 저장' : '수합 초안 저장'}
                  </button>
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      focusNext(session.editor?.original ? 'edit-button' : 'create-button')
                      resetEditing(session.editor?.original?.id)
                    }}
                  >
                    작성 취소
                  </button>
                </div>
              </footer>
            </form>
          )}
          {restoring && (
            <p className={detail ? 'cs-sr-only' : undefined} role="status">
              수합 원본과 보관한 입력의 접근 권한을 다시 확인 중…
            </p>
          )}
          {detail && !session.editor && (
            <section className="cs-card cs-detail" aria-label="수합 상세" hidden={Boolean(canShowAnswer && (quick || (personalFile && myUnit)))}>
              {!publishCurrent && <div className="cs-heading">
                <div>
                  <h3 tabIndex={-1} data-cs-focus="detail">
                    {detail.request.title}
                  </h3>
                  <p>
                    <time dateTime={detail.request.dueDate}><Glyph name="clock" />{detail.request.dueDate}까지</time>
                    {' '}<StatusTag tone={detail.request.status === 'draft' ? 'assistant' : submissionClosed ? 'neutral' : detail.request.dueDate < date ? 'warning' : 'info'}>
                      {detail.request.status === 'draft'
                        ? `담당자 초안 · ${detail.request.version}판`
                        : submissionClosed
                          ? operationState?.phase === 'archived' ? '보관' : '마감'
                          : detail.request.dueDate < date ? '공개됨 · 기한 지남' : '공개됨'}
                    </StatusTag>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    if (filtered) focusNext('filtered-list')
                    else focusNext('list-item', detail.request.id)
                    resetEditing()
                    setDetail(undefined)
                  }}
                >
                  <Glyph name="back" />목록으로
                </button>
              </div>}
              {!publishCurrent && <p className="cs-instructions">{instructionsOf(detail.request)}</p>}
              {personalFile && myUnit && mySummary && (
                <section className="qf-callout" aria-label="내 파일 제출">
                  <strong>{myUnit.label} · {mySummary.reviewState==='changes_requested'?'보완 요청':mySummary.current?(mySummary.reviewState==='pending'?'검토 중':'제출 완료'):'파일 제출'}</strong>
                  {receipt}
                  {!mySummary.current&&<p>양식을 작성한 뒤 첨부하세요.</p>}
                  {filesView(detail.request.fileCollection!.templates, {kind:'template',requestId:detail.request.id,version:detail.request.version})}
                  {canWriteSubmission(myUnit.id)&&<button type="button" className={mySummary.current?'':'cs-primary'} data-cs-focus="answer-button" data-cs-key={myUnit.id}
                    disabled={locked||!readiness?.available} onClick={()=>void openAnswer(myUnit.id)}>내 제출 파일 작성</button>}
                </section>
              )}
              {myUnit && activePlan && mySummary && (
                <section className="qf-callout" aria-label="내 답변">
                  <strong>{myRow || myUnit.label} · {mySummary.reviewState==='changes_requested' ? '보완 요청' :
                    mySummary.current ? (mySummary.reviewState==='pending' ? '검토 중' : '제출 완료') :
                    '작성할 항목 '+activePlan.fields.filter(f=>f.kind!=='unit').length+'개'}</strong>
                  {receipt}
                  {!mySummary.current && <p>파일 없이 화면에서 답변하세요.</p>}
                  {canWriteSubmission(myUnit.id) && (
                    <button type="button" className={mySummary.current?'':'cs-primary'} data-cs-focus="answer-button" data-cs-key={myUnit.id}
                      disabled={locked || !readiness?.available} onClick={() => void openAnswer(myUnit.id)}>
                      {mySummary.current?'내 답변 다시 작성':'내 답변 작성'}
                    </button>
                  )}
                </section>
              )}
              {!publishCurrent && activePlan && detail.request.status==='draft'&&<div className="qf-callout">
                <strong>화면에서 답변 받기 · {activePlan.fields.length}개 항목</strong>
                <p>{activePlan.fields.map(f=>f.label).join(' · ')}</p>
                {activePlan.format==='xlsx'&&<p>{detail.request.units.map((u,i)=>u.label+' → '+activePlan.rows[i]+'행 '+(activePlan.names?.[i]??'')).join(' / ')}</p>}
              </div>}
              {!quick && incomingFile?.requestId === detail.request.id && (
                <p className="cs-notice" role="status">
                  문서함에서 만든 {incomingFile.fileName} 파일을 ‘내 제출 파일 작성’에서 첨부하고 최종 제출하세요.
                </p>
              )}
              <div className="cs-followup">
                {!hasWork && <CollectionFollowup detail={detail} member={member} date={date} ai={model.ai} showProgress={!assistant}
                  disabled={locked||blocked} closed={Boolean(submissionClosed)}/>}
                {model.reminder && operations && detail.request.status === 'published' && (
                  <CollectionReminder bridge={model.reminder} server={operations} request={detail.request}
                    member={member} date={date} state={operationState} disabled={locked || blocked}
                    onRefresh={() => setReload(value => value + 1)} />
                )}
              </div>
              <div className="cs-detail-tools">
                {!assistant && !hasWork && !submissionClosed &&
                  <FollowupActions disabled={locked || blocked} item={collectionOrigin(detail.request, operationState, member, date)} />}
                {operations && detail.request.status === 'published' && (
                  <ConversationDetails enabled={assistant} summary="접수 상태·마감 관리">
                    <CollectionOperations
                      key={detail.request.id}
                      server={operations}
                      member={member}
                      requestId={detail.request.id}
                      date={date}
                      disabled={Boolean(
                        busy ||
                          pending ||
                          session.editor ||
                          session.answer ||
                          session.upload ||
                          session.review ||
                          session.management ||
                          session.conflict ||
                          exportBusy,
                      )}
                      revision={reload + revision}
                      onLock={setOperationsLocked}
                      onState={setOperationState}
                      onChanged={() => setReload((value) => value + 1)}
                    />
                  </ConversationDetails>
                )}
                {!publishCurrent && !(personalFile&&myUnit) && (!quick || detail.request.managerMemberId===member.id) && filesView(detail.request.fileCollection?.templates ?? [], {
                  kind: 'template',
                  requestId: detail.request.id,
                  version: detail.request.version,
                })}
                {detail.request.status === 'published' &&
                  detail.request.managerMemberId === member.id &&
                  !session.answer && !publishCurrent && (
                    <div className="qf-reuse">
                      <button type="button" disabled={locked || !readiness?.available} onClick={() => void model.reuseCollection()}>
                        <Glyph name="copy" />같은 양식으로 새 수합
                      </button>
                    </div>
                  )}
                {detail.request.status==='published' && detail.request.managerMemberId===member.id && quick &&
                  <FormResults key={detail.request.id} detail={detail} server={server} member={member} date={date}
                    disabled={Boolean(busy||pending||dirty||restoring||!enabled||exportBusy)} onBusy={setExportBusy}/>}
                {detail.request.status==='published' && detail.request.managerMemberId===member.id && !quick && detail.request.fileCollection && (
                  <ConversationDetails enabled={assistant} summary="담당자 전체 내려받기">
                    <CollectionServerExport
                      server={server}
                      member={member}
                      requestId={detail.request.id}
                      date={date}
                      disabled={Boolean(busy || pending || dirty || restoring || !enabled)}
                      onBusyChange={setExportBusy}
                    />
                  </ConversationDetails>
                )}
              </div>
              {!publishReview && detail.request.status === 'draft' &&
                detail.request.managerMemberId === member.id && (
                  <div className="cs-actions">
                    <button
                      type="button"
                      data-cs-focus="edit-button"
                      disabled={locked || !readiness?.available}
                      onClick={() => {
                        focusNext('editor')
                        setSession({
                          selectedId: detail.request.id,
                          editor: {
                            original: detail.request,
                            input: structuredClone(inputOf(detail.request)),
                          },
                        })
                      }}
                    >
                      양식 추가·초안 수정
                    </button>
                    <button
                      type="button"
                      className="cs-primary"
                      disabled={locked || !readiness?.available}
                      onClick={() => {
                        focusNext('publish-check')
                        setVerified(undefined)
                        setPublishReview(structuredClone(detail.request))
                      }}
                      data-cs-focus="publish-button"
                    >
                      대상 교사에게 공개
                    </button>
                  </div>
                )}
              {submissionClosed && (
                <p className="cs-warning" role="status">
                  {operationState?.phase === 'archived' ? '보관 중인' : '마감된'} 수합입니다. 새
                  제출과 정정 기간 설정은 접수를 재개한 뒤 가능합니다.
                  {!submissionArchived &&
                    (quick?' 보완 요청이 있다면 보완 기한까지 답변을 수정하고 다시 제출할 수 있습니다.':' 다만 보완 요청을 받은 단위는 해당 보완 기한까지 파일을 저장하고, 그 요청을 선택해 다시 제출할 수 있습니다.')}
                  {' '}기존 제출본은 내려받을 수 있습니다.
                </p>
              )}
              {publishReview && (
                <section className="cs-publish-review" aria-label="수합 공개 전 확인">
                  <h3 data-cs-focus="publish-check" tabIndex={-1}>{publishReview.title}</h3>
                  <p>{publishReview.dueDate}까지 · 공개 전 확인 · {publishReview.version}판</p>
                  {instructionsOf(publishReview) && <p className="cs-instructions">{instructionsOf(publishReview)}</p>}
                  {isQuick(publishReview)&&<FormProof request={publishReview} server={server} memberId={member.id} onReady={setVerified}/>}
                  <dl>
                    <dt>제출 {publishReview.units.length}부 · {new Set(publishReview.units.flatMap(u=>[u.responsibleMemberId,...u.contributorMemberIds])).size}명</dt>
                    <dd><ul>
                      {publishReview.units.map((unit, index) => {
                        const teacher = teacherName(unit.responsibleMemberId)
                        return <li key={index}>{unit.label}
                          {activePlan?.format==='xlsx' && <span> · {activePlan.rows[index]}행 · 원본 {activePlan.names?.[index]||'이름 없음'}</span>}
                          {(teacher !== unit.label || unit.contributorMemberIds.length > 0) &&
                            <span> · 책임 {teacher}</span>}
                          {unit.contributorMemberIds.length > 0 &&
                            <span> · 공동 작성 {unit.contributorMemberIds.map(teacherName).join(', ')}</span>}
                        </li>
                      })}
                    </ul></dd>
                    <dt>양식 {publishReview.fileCollection?.templates.length ?? 0}개</dt>
                    <dd>{publishReview.fileCollection?.templates.length
                      ? filesView(publishReview.fileCollection.templates, publishCurrent ? {
                          kind: 'template', requestId: publishReview.id, version: publishReview.version,
                        } : undefined)
                      : '배포 양식 없음'}</dd>
                    <dt>제출 후</dt><dd>{publishReview.reviewerMemberId
                      ? `${teacherName(publishReview.reviewerMemberId)} 검토` : '검토 없이 완료'}</dd>
                  </dl>
                  {!publishCurrent && (
                    <p role="alert">
                      초안이 변경되었습니다. 확인을 닫고 최신 내용을 다시 확인해 주세요.
                    </p>
                  )}
                  <div className="cs-actions">
                    <button
                      type="button"
                      disabled={Boolean(busy || pending)}
                      onClick={() => {
                        focusNext('publish-button')
                        setPublishReview(undefined)
                      }}
                    >
                      공개 취소
                    </button>
                    <button
                      type="button"
                      className="cs-primary"
                      disabled={Boolean(
                        busy ||
                          pending ||
                          loading ||
                          restoring ||
                          readError ||
                          !readiness?.available ||
                          (isQuick(publishReview)&&verified!==publishReview)||
                          !publishCurrent,
                      )}
                      onClick={() => {
                        const request = publishReview
                        setPublishReview(undefined)
                        void mutate({
                          kind: 'publish',
                          requestId: request.id,
                          expectedVersion: request.version,
                        })
                      }}
                    >
                      대상·양식 확인 후 공개
                    </button>
                  </div>
                </section>
              )}
              {detail.request.status === 'published' && (
                <CollectionUnitWorkbench
                  compact={assistant || Boolean(myUnit)}
                  detail={detail}
                  memberId={member.id}
                  date={date}
                  locked={locked}
                  activeUnitId={
                    session.answer?.unitId ?? session.review?.unitId ?? session.management?.unitId
                  }
                >
                  {(unit) => {
                    const submission = detail.submissions.find(
                        (value) => value.id === unit.currentSubmissionId,
                      ),
                      withdrawn = Boolean(
                        submission && unit.withdrawnSubmissionIds.includes(submission.id),
                      )
                    const review =
                        submission &&
                        detail.reviews.find((value) => value.submissionId === submission.id),
                      participant = unit.members.some((value) => value.id === member.id)
                    const supplements = detail.supplements.filter(
                      (value) => value.unitId === unit.id && !value.fulfilledSubmissionId,
                    )
                    const summary = summarizeCollectionSubmission(detail, unit, date)
                    return (
                      <article
                        className="cs-unit"
                        key={unit.id}
                        aria-label={`${unit.label} 제출 현황`}
                      >
                        <h4>{unit.label}</h4>
                        <CollectionSubmissionHistory
                          detail={detail}
                          unit={unit}
                          members={allowedMembers}
                          date={date}
                          disabled={locked}
                          onDownload={(parent, file) => {
                            void download(parent, file)
                          }}
                        />
                        {submission && (
                          <p className="cs-muted">
                            {submission.revision}차 접수{' '}
                            <time dateTime={submission.receiptAt}>
                              {formatCollectionRecordedTime(submission.receiptAt)}
                            </time>
                          </p>
                        )}
                        {submission &&
                          !withdrawn &&
                          filesView(submission.files ?? [], {
                            kind: 'submission',
                            requestId: detail.request.id,
                            unitId: unit.id,
                            submissionId: submission.id,
                          })}
                        {participant && myUnit?.id !== unit.id && (
                          <button
                            type="button"
                            data-cs-focus="answer-button"
                            data-cs-key={unit.id}
                            disabled={locked || !readiness?.available || !canWriteSubmission(unit.id)}
                            onClick={() => {
                              void openAnswer(unit.id)
                            }}
                          >
                            {quick?'내 답변 작성':'내 제출 파일 작성'}
                          </button>
                        )}
                        {supplements.length > 0 && (
                          <p className="cs-warning">
                            보완 요청 {supplements.length}건이 있습니다. {quick?'답변을':'제출 파일을'} 작성하고 응답할
                            보완 건을 선택해 주세요.
                          </p>
                        )}
                        <div className="cs-actions">
                          {submission &&
                            !withdrawn &&
                            unit.responsibleMemberId === member.id &&
                            summary.reviewState !== 'accepted' && (
                              <button
                                type="button"
                                data-cs-focus="manage-button"
                                data-cs-key={`${unit.id}-withdraw`}
                                disabled={locked || !readiness?.available || submissionClosed}
                                onClick={() => {
                                  focusNext('management')
                                  setSession({
                                    selectedId: detail.request.id,
                                    management: {
                                      kind: 'withdraw',
                                      unitId: unit.id,
                                      submissionId: submission.id,
                                      expectedVersion: unit.version,
                                      reason: '',
                                      dueDate: '',
                                      confirmed: false,
                                    },
                                  })
                                }}
                              >
                                제출 철회
                              </button>
                            )}
                          {detail.request.managerMemberId === member.id && (
                            <button
                              type="button"
                              data-cs-focus="manage-button"
                              data-cs-key={`${unit.id}-open_correction`}
                              disabled={locked || !readiness?.available || submissionClosed}
                              onClick={() => {
                                focusNext('management')
                                setSession({
                                  selectedId: detail.request.id,
                                  management: {
                                    kind: 'open_correction',
                                    unitId: unit.id,
                                    submissionId: null,
                                    expectedVersion: unit.version,
                                    reason: '',
                                    dueDate:
                                      unit.correctionUntil >= date ? unit.correctionUntil : '',
                                    confirmed: false,
                                  },
                                })
                              }}
                            >
                              정정 기간 설정
                            </button>
                          )}
                        </div>
                        {submission &&
                          !withdrawn &&
                          detail.request.reviewerMemberId === member.id &&
                          !review &&
                          (session.review?.unitId === unit.id &&
                          session.review.submissionId === submission.id ? (
                            <div className="cs-review">
                              <p className="cs-muted" tabIndex={-1} data-cs-focus="review">
                                검토 대상: 제출 v{submission.revision}
                              </p>
                              <label>
                                검토 의견
                                <textarea
                                  aria-label="검토 의견"
                                  maxLength={1000}
                                  value={session.review.note}
                                  disabled={blocked || submissionArchived}
                                  onChange={(event) =>
                                    setSession({
                                      ...session,
                                      review: { ...session.review!, note: event.target.value },
                                    })
                                  }
                                />
                              </label>
                              <label>
                                보완 기한
                                <input
                                  type="date"
                                  min={date}
                                  value={session.review.dueDate}
                                  disabled={blocked || submissionArchived}
                                  onChange={(event) =>
                                    setSession({
                                      ...session,
                                      review: { ...session.review!, dueDate: event.target.value },
                                    })
                                  }
                                />
                              </label>
                              <div className="cs-actions">
                                <button
                                  type="button"
                                  disabled={blocked || submissionArchived}
                                  onClick={() => {
                                    void mutate({
                                      kind: 'review',
                                      requestId: detail.request.id,
                                      unitId: unit.id,
                                      submissionId: session.review!.submissionId,
                                      expectedVersion: session.review!.expectedVersion,
                                      decision: 'accepted',
                                      note: session.review!.note,
                                      dueDate: '',
                                    })
                                  }}
                                >
                                  검토 완료
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    blocked ||
                                    submissionArchived ||
                                    !session.review.note.trim() ||
                                    !session.review.dueDate ||
                                    session.review.dueDate < date
                                  }
                                  onClick={() => {
                                    void mutate({
                                      kind: 'review',
                                      requestId: detail.request.id,
                                      unitId: unit.id,
                                      submissionId: session.review!.submissionId,
                                      expectedVersion: session.review!.expectedVersion,
                                      decision: 'changes_requested',
                                      note: session.review!.note,
                                      dueDate: session.review!.dueDate,
                                    })
                                  }}
                                >
                                  보완 요청
                                </button>
                                <button
                                  type="button"
                                  disabled={blocked}
                                  onClick={() => {
                                    focusNext('review-button', unit.id)
                                    resetEditing(detail.request.id)
                                  }}
                                >
                                  검토 작성 취소
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              data-cs-focus="review-button"
                              data-cs-key={unit.id}
                              disabled={locked || !readiness?.available || submissionArchived}
                              onClick={() => {
                                focusNext('review')
                                setSession({
                                  selectedId: detail.request.id,
                                  review: {
                                    unitId: unit.id,
                                    submissionId: submission.id,
                                    expectedVersion: unit.version,
                                    note: '',
                                    dueDate: '',
                                  },
                                })
                              }}
                            >
                              제출물 검토
                            </button>
                          ))}
                      </article>
                    )
                  }}
                </CollectionUnitWorkbench>
              )}
            </section>
          )}
          {session.management && managementUnit && detail && (
            <form
              className="cs-card"
              data-cs-form="management"
              aria-label="제출 관리"
              onSubmit={submitManagement}
            >
              <h3 tabIndex={-1} data-cs-focus="management">
                {managementUnit.label} ·{' '}
                {session.management.kind === 'withdraw' ? '제출 철회 확인' : '정정 기간 설정'}
              </h3>
              <p>
                {session.management.kind === 'withdraw'
                  ? '현재 제출의 철회를 요청합니다. 접수·검토·철회 이력은 남습니다. 처리 후 현재 제출과 완료본을 다시 확인해 주세요.'
                  : '이 제출 단위의 정정 허용 기간을 설정합니다. 전체 수합 기한은 바뀌지 않습니다.'}
              </p>
              <fieldset disabled={inputBlocked}>
                <legend className="cs-sr-only">관리 입력</legend>
                <label>
                  {session.management.kind === 'withdraw' ? '철회 사유' : '정정 허용 사유'}
                  <textarea
                    required
                    maxLength={1000}
                    value={session.management.reason}
                    onChange={(event) =>
                      setSession({
                        ...session,
                        management: {
                          ...session.management!,
                          reason: event.target.value,
                          confirmed: false,
                        },
                      })
                    }
                  />
                </label>
                {session.management.kind === 'open_correction' && (
                  <label>
                    정정 종료일
                    <input
                      type="date"
                      required
                      min={date}
                      value={session.management.dueDate}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          management: {
                            ...session.management!,
                            dueDate: event.target.value,
                            confirmed: false,
                          },
                        })
                      }
                    />
                  </label>
                )}
                <label className="cs-confirmation">
                  <input
                    type="checkbox"
                    checked={session.management.confirmed}
                    onChange={(event) =>
                      setSession({
                        ...session,
                        management: { ...session.management!, confirmed: event.target.checked },
                      })
                    }
                  />
                  대상과 처리 내용을 확인했습니다
                </label>
              </fieldset>
              <p className="cs-muted">
                처리 가능 여부와 기한은 서버에서 현재 권한·상태를 기준으로 확인합니다.
              </p>
              <div className="cs-actions">
                <button
                  type="submit"
                  className="cs-primary"
                  disabled={
                    blocked ||
                    !session.management.confirmed ||
                    !session.management.reason.trim() ||
                    (session.management.kind === 'open_correction' &&
                      (submissionClosed ||
                        !session.management.dueDate ||
                        session.management.dueDate < date))
                  }
                >
                  {session.management.kind === 'withdraw'
                    ? '확인한 제출 철회 요청'
                    : '정정 기간 저장'}
                </button>
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    focusNext(
                      'manage-button',
                      `${session.management!.unitId}-${session.management!.kind}`,
                    )
                    resetEditing(detail.request.id)
                  }}
                >
                  관리 작성 취소
                </button>
              </div>
            </form>
          )}
          {canShowAnswer && (
            <form
              className="cs-card cs-answer wh-composer"
              data-cs-form="answer"
              noValidate
              aria-label={quick?'간편 답변 작성':'제출 파일 작성'}
              onSubmit={(event) => {
                event.preventDefault()
                if (!blocked && !answerClosed && (!quick || (session.answer!.input.text.length<=limits.maxAnswer && !planError(detail!.request))))
                  void mutate({
                    kind: 'save_draft',
                    requestId: session.answer!.requestId,
                    unitId: session.answer!.unitId,
                    expectedVersion: session.answer!.original?.version ?? 0,
                    input: session.answer!.input,
                  })
              }}
            >
              <header className="cs-active-heading wh-compose-heading">
                {parkAction}
                <h3 tabIndex={-1} data-cs-focus="answer">
                  {quick?detail!.request.title:selectedUnit!.label+' · 제출 준비'}
                </h3>
              </header>
              {personalFile&&myUnit&&<details className="qf-context">
                <summary>안내와 원본 양식 보기</summary>
                <p>{instructionsOf(detail!.request)}</p>
                {filesView(detail!.request.fileCollection!.templates,{kind:'template',requestId:detail!.request.id,version:detail!.request.version})}
              </details>}
              {!(quick && submitReviewCurrent) && <CorrectionInfo detail={detail!} unitId={selectedUnit!.id}
                selected={session.answer!.correctionRequestId} date={date} closed={Boolean(submissionClosed)} />}
              {!quick&&submissionGuide && <CollectionSubmissionGuide guidance={submissionGuide} />}
              {answerClosed && (
                <p role="status" className="cs-warning">
                  지금은 새 저장·제출을 할 수 없습니다. 작성한 입력은 유지됩니다. 접수 상태와
                  보완 요청 기한을 확인해 주세요.
                </p>
              )}
              {quick&&!(submitReview&&submitReviewCurrent)&&<div className="qf-context">
                <strong>{rowName||selectedUnit!.label} · {correction?'보완 ':hadSubmission?'최초 기한 ':''}{correction?.dueDate??detail!.request.dueDate}까지</strong>
                {instructionsOf(detail!.request)&&<p className="qf-preserve">{instructionsOf(detail!.request)}</p>}
              </div>}
              <fieldset className="wh-compose-body" hidden={Boolean(quick&&submitReview&&submitReviewCurrent)} disabled={inputBlocked}>
                <legend className="cs-sr-only">{quick?'답변 작성':'제출 파일'}</legend>
                {quick ? activePlan&&!planError(detail!.request)&&<FormAnswers key={JSON.stringify([detail!.request.id,selectedUnit!.id,member.id,activePlan])} plan={activePlan} unit={selectedUnit!.label}
                  value={session.answer!.input.text} ai={model.ai} memberId={member.id} disabled={inputBlocked||answerClosed}
                  change={text=>{setSubmitReview(undefined);setSession({...session,answer:{...session.answer!,input:{...session.answer!.input,text}}})}}/> : <>
                {picker(
                  '제출 파일 선택',
                  {
                    kind: 'draft',
                    requestId: session.answer!.requestId,
                    unitId: session.answer!.unitId,
                    version: session.answer!.original?.version ?? 0,
                  },
                  session.answer!.input.files ?? [],
                )}
                <FileHelp />
                <UnchangedFiles templates={detail!.request.fileCollection?.templates}
                  files={session.answer!.input.files}/>
                {incomingFile?.requestId === session.answer!.requestId && (
                  <button
                    type="button"
                    disabled={blocked || answerClosed || !detail!.request.fileCollection}
                    onClick={attachGenerated}
                  >
                    문서함에서 만든 HWPX 첨부
                  </button>
                )}
                {readiness?.available && session.answer!.input.files?.some((file) => !readiness.policy?.extensions.includes(file.extension)) && (
                  <p className="cs-warning">
                    현재 규칙에 맞지 않는 첨부가 있습니다. 새로 저장하거나 제출하려면 허용된 형식으로 바꿔 주세요. 과거 제출본은 보존됩니다.
                  </p>
                )}
                {filesView(session.answer!.input.files ?? [], undefined, (id) =>
                  setSession({
                    ...session,
                    answer: {
                      ...session.answer!,
                      input: {
                        ...session.answer!.input,
                        files: session.answer!.input.files?.filter((file) => file.id !== id),
                      },
                    },
                  }),
                )}
                {detail!.request.textLabel && (
                  <label>
                    {detail!.request.textLabel}
                    <textarea
                      maxLength={5000}
                      aria-label={detail!.request.textLabel}
                      value={session.answer!.input.text}
                      required={detail!.request.textRequired}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          answer: {
                            ...session.answer!,
                            input: { ...session.answer!.input, text: event.target.value },
                          },
                        })
                      }
                    />
                  </label>
                )}
                {detail!.request.numberLabel && (
                  <label>
                    {detail!.request.numberLabel}
                    <input
                      type="number"
                      step="any"
                      value={session.answer!.input.number ?? ''}
                      required={detail!.request.numberRequired}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          answer: {
                            ...session.answer!,
                            input: {
                              ...session.answer!.input,
                              number: event.target.value === '' ? null : Number(event.target.value),
                            },
                          },
                        })
                      }
                    />
                  </label>
                )}
                </>}
                {quick&&answerProblem&&(!activePlan||planError(detail!.request)||submissionGuide?.savedCurrent)&&
                  <p className="cs-warning" role="status">{answerProblem}</p>}
                {quick&&!answerProblem&&submissionGuide?.savedCurrent&&!submissionGuide.canSubmit&&<p className="cs-warning">{submissionGuide.message}</p>}
                {hadSubmission && (
                  <label>
                    재제출 사유
                    <input
                      maxLength={1000}
                      value={session.answer!.reason}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          answer: { ...session.answer!, reason: event.target.value },
                        })
                      }
                    />
                  </label>
                )}
                {detail!.supplements.some(
                  (value) =>
                    value.unitId === selectedUnit!.id &&
                    !value.fulfilledSubmissionId &&
                    (!submissionClosed || value.dueDate >= date),
                ) && (
                  <label>
                    응답할 보완 요청
                    <select
                      aria-label="응답할 보완 요청"
                      value={session.answer!.correctionRequestId}
                      onChange={(event) =>
                        setSession({
                          ...session,
                          answer: { ...session.answer!, correctionRequestId: event.target.value },
                        })
                      }
                    >
                      <option value="">보완 요청을 선택해 주세요</option>
                      {detail!.supplements
                        .filter(
                          (value) =>
                            value.unitId === selectedUnit!.id &&
                            !value.fulfilledSubmissionId &&
                            (!submissionClosed || value.dueDate >= date),
                        )
                        .map((value, index) => (
                          <option key={value.id} value={value.id}>
                            보완 {index + 1} · {value.dueDate}까지
                            {detail!.supplements.length > 1 && detail!.submissions.filter(s=>s.unitId===value.unitId && s.id===value.submissionId)
                              .map(s=>' · '+s.revision+'차 제출')}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
              </fieldset>
              <footer className="wh-compose-footer" hidden={Boolean(quick&&submitReview&&submitReviewCurrent)}>
                {!answerClosed && <strong className="ci-progress" role="status">
                  {submissionGuide?.savedCurrent ? '초안 저장됨' : '작성 중'} · {selectedUnit!.responsibleMemberId!==member.id
                    ? '책임 교사가 최종 제출합니다'
                    : hadSubmission ? '다시 제출해야 이전 제출본이 바뀝니다' : '아직 최종 제출 전입니다'}
                </strong>}
                <div className="cs-actions">
                  <button
                    hidden={Boolean((quick||personalFile)&&submissionGuide?.savedCurrent&&submissionGuide.canSubmit)}
                    type="submit"
                    className={submissionGuide?.canSubmit ? undefined : 'cs-primary'}
                    disabled={blocked || answerClosed || (quick && (session.answer!.input.text.length>limits.maxAnswer || Boolean(planError(detail!.request)) || Boolean(submissionGuide?.savedCurrent)))}
                  >
                    {quick ? (answerProblem||selectedUnit!.responsibleMemberId!==member.id?'답변 임시 저장':'저장하고 제출 내용 확인'):'제출 초안 저장'}
                  </button>
                  <button
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      focusNext('answer-button', session.answer!.unitId)
                      resetEditing(session.answer!.requestId)
                    }}
                  >
                    작성 닫기
                  </button>
                  {session.answer!.original && selectedUnit!.responsibleMemberId === member.id && (!needsReview || !submitReview) && (!quick||submissionGuide?.canSubmit) && (
                    <button
                      type="button"
                      className={submissionGuide?.canSubmit ? 'cs-primary' : undefined}
                      disabled={blocked || answerSubmitClosed || !submissionGuide?.canSubmit}
                      onClick={() => {
                        const command = currentSubmitCommand()
                        if (!command) return
                        if (needsReview && currentSubmitRequest) setSubmitReview({ command, input: structuredClone(session.answer!.input), label: selectedUnit!.label, request: currentSubmitRequest })
                        else void mutate(command)
                      }}
                    >
                      {needsReview ? '최종 제출 내용 확인' : hadSubmission ? '저장한 파일 다시 제출' : '저장한 파일 최종 제출'}
                    </button>
                  )}
                </div>
              </footer>
              {needsReview && submitReview && (
                <section className="cs-conversation-submit-review" aria-label={quick?'답변 최종 제출 확인':'대화 수합 최종 제출 확인'}>
                  <h4>{hadSubmission ? '보완·재제출 내용을 확인하세요' : '이 내용으로 최종 제출할까요?'}</h4>
                  {!quick && <UnchangedFiles templates={detail!.request.fileCollection?.templates}
                    files={session.answer!.original?.files}/>}
                  {submitReviewCurrent && <p className="ci-progress">초안 저장됨 · 아래에서 {hadSubmission?'다시 제출':'최종 제출'}하면 접수됩니다.</p>}
                  <dl>
                    <dt>수합</dt><dd>{submitReview.request.title}</dd>
                    <dt>제출 단위</dt><dd>{rowName||submitReview.label}</dd>
                    <dt>{correction?'보완 기한':'제출 기한'}</dt><dd>{correction?.dueDate??submitReview.request.dueDate}</dd>
                    {!quick&&<><dt>파일</dt><dd>{session.answer!.original?.files?.map(file => file.name).join('\n') || '첨부 없음'}</dd></>}
                    {session.answer!.input.text && <><dt>{quick?'답변':'글 응답'}</dt><dd className="qf-preserve">{readableAnswer(detail!.request,session.answer!.input.text,selectedUnit!.label)}</dd></>}
                    {session.answer!.input.number !== null && <><dt>숫자 응답</dt><dd>{session.answer!.input.number}</dd></>}
                    {submitReview.command.reason && <><dt>사유</dt><dd>{submitReview.command.reason}</dd></>}
                  </dl>
                  {!quick&&<details className="cs-record-info"><summary>저장 정보</summary><p>저장한 판 · {submitReview.command.expectedDraftVersion}판</p></details>}
                  {!submitReviewCurrent && <p role="alert">입력이나 저장한 판이 달라졌습니다. 확인을 닫고 현재 내용을 다시 확인해 주세요.</p>}
                  <div className="cs-actions">
                    <button type="button" disabled={Boolean(busy || pending)} onClick={() => setSubmitReview(undefined)}>{quick?'답변 수정':'제출 확인 닫기'}</button>
                    <button type="button" className="cs-primary"
                      disabled={blocked || answerSubmitClosed || !submissionGuide?.canSubmit || !submitReviewCurrent}
                      onClick={() => { if (!submitReviewCurrent || !submissionGuide?.canSubmit) return; void mutate(submitReview.command) }}>
                      {quick?'확인한 답변 최종 제출':hadSubmission ? '확인한 파일 다시 제출' : '확인한 파일 최종 제출'}
                    </button>
                  </div>
                </section>
              )}
            </form>
          )}
          {!session.editor && !selectedId && list && filtered && !loading &&
            <HomeCollectionList key={JSON.stringify([model.homeFilter?.kind, revision, reload])} model={model}
              clear={() => {
                if (list.items.length) focusNext('list-item')
                setShowAll(true)
              }}
              open={id => {
                focusNext('detail')
                setSession({ selectedId: id })
                setError('')
                setNotice('')
              }} />}
          {!session.editor && !selectedId && list && !filtered && (
            <>
              {!hasOwnSubmission && intakeStart}
              {progress.control}
              <div className="cs-list" aria-label="수합 목록">
                {!assistant && list.items.length > 0 && <div className="cs-list-head" aria-hidden="true">
                  <span>수합 제목</span><span>제출 기한</span><span>진행 상태</span>
                </div>}
                {list.items.length ? (
                  list.items.map((request) => {
                    const state = collectionStateLabel(
                      request.status,
                      request.dueDate,
                      statuses?.today ?? date,
                      statuses?.items.find(row => row.requestId === request.id && row.version === request.version)?.phase,
                    )
                    return (
                      <button
                        type="button"
                        className="cs-list-item"
                        data-cs-focus="list-item"
                        data-cs-key={request.id}
                        key={request.id}
                        disabled={locked}
                        onClick={() => {
                          focusNext('detail')
                          setSession({ selectedId: request.id })
                          setError('')
                          setNotice('')
                        }}
                      >
                        <RequestLabel request={request} memberId={member.id} progress={progress.values.get(request.id)}/>
                        <span className="cs-list-meta">
                          <time dateTime={request.dueDate}>{request.dueDate}까지</time>{' '}
                          {assistant ? <span>{state}</span> : <StatusTag tone={listTones[state]}>{state}</StatusTag>}
                        </span>
                        <Glyph name="right" />
                      </button>
                    )
                  })
                ) : (
                  <p className="cs-empty">현재 볼 수 있는 수합이 없습니다.</p>
                )}
              </div>
              {(history.length > 0 || !!list.nextCursor) && <nav className="cs-actions" aria-label="수합 목록 페이지">
                <button
                  type="button"
                  disabled={locked || !history.length}
                  onClick={() => {
                    setCursor(history.at(-1))
                    setHistory(history.slice(0, -1))
                  }}
                >
                  이전 페이지
                </button>
                <span>{history.length + 1}쪽</span>
                <button
                  type="button"
                  disabled={locked || !list.nextCursor}
                  onClick={() => {
                    setHistory([...history, cursor])
                    setCursor(list.nextCursor!)
                  }}
                >
                  다음 페이지
                </button>
              </nav>}
              {hasOwnSubmission && intakeStart}
            </>
          )}
        </>
      )}
    </section>
  )
}
