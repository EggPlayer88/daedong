import { useMemo, useRef } from 'react'
import { TimetableDraftFairness } from './TimetableDraftFairness'
import { TimetableBoard } from './TimetableBoard'
import { TimetableBrowserCandidates } from './TimetableBrowserCandidates'
import { prepareScopedSolve } from './foundation'
import { timetableLabels } from './display-labels'
import { TimetableAdjustmentPanel } from './TimetableAdjustmentPanel'
import { TimetableQualitySummary } from './TimetableQualitySummary'
import type { useTimetableDesigner } from './useTimetableDesigner'
import { TimetableEditHistory, TimetableFindResource } from './TimetableEditTools'
import editStyles from './timetable-edit-tools.css?inline'

// 상태·명령은 컨트롤러가 소유하고 이 단계는 표시와 사용자 입력 전달만 맡는다.
export function TimetableComposeStep({
  model,
}: {
  model: Pick<
    ReturnType<typeof useTimetableDesigner>,
    | 'applyAdjustment'
    | 'adoptBrowserCandidate'
    | 'assistantServer'
    | 'basis'
    | 'browserCandidates'
    | 'canEdit'
    | 'candidateCheck'
    | 'conditionPending'
    | 'current'
    | 'dismissBrowserCandidates'
    | 'effective'
    | 'filter'
    | 'foundation'
    | 'generate'
    | 'id'
    | 'inputCheck'
    | 'loadDraft'
    | 'locked'
    | 'navigateStep'
    | 'partialCheck'
    | 'practice'
    | 'preflight'
    | 'ready'
    | 'recheckWorkingPlacements'
    | 'result'
    | 'selectedLesson'
    | 'session'
    | 'setAiOpenRequest'
    | 'setError'
    | 'setFilter'
    | 'setSelectedLesson'
    | 'solver'
    | 'solving'
    | 'stale'
    | 'step'
    | 'stepHeading'
    | 'toggleWorkingLock'
    | 'navigateHistory'
    | 'workingLocks'
  >
}) {
  const {
    adoptBrowserCandidate,
    applyAdjustment,
    assistantServer,
    basis,
    browserCandidates,
    canEdit,
    candidateCheck,
    conditionPending,
    current,
    dismissBrowserCandidates,
    effective,
    filter,
    foundation,
    generate,
    id,
    inputCheck,
    loadDraft,
    locked,
    navigateStep,
    partialCheck,
    practice,
    preflight,
    ready,
    recheckWorkingPlacements,
    result,
    selectedLesson,
    session,
    setAiOpenRequest,
    setError,
    setFilter,
    setSelectedLesson,
    solver,
    solving,
    stale,
    step,
    stepHeading,
    toggleWorkingLock,
    navigateHistory,
    workingLocks,
  } = model
  const editor = useRef<HTMLDivElement>(null)
  const scope = useMemo(() => {
    if (!filter || !effective || !session?.placements || !candidateCheck?.valid || session.conditionsChanged) return
    const prepared = prepareScopedSolve(effective, session.placements, session.lockedLessonIds, filter)
    return { ...prepared, name: timetableLabels(effective.resources).get(filter) }
  }, [filter, effective, session?.placements, session?.lockedLessonIds, session?.conditionsChanged, candidateCheck])
  if (!basis || !session || !current) return null
  return (
    <>
      {step === 'compose' && (
        <>
          <section className="timetable-card">
            <div className="timetable-actions">
              <button
                type="button"
                className="secondary"
                disabled={locked}
                onClick={() => navigateStep('conditions')}
              >
                조건 다시 살펴보기
              </button>
            </div>
            <div className="timetable-toolbar">
              <div>
                <h2 ref={stepHeading} tabIndex={-1} className="timetable-editor-heading">
                  3. 배치 만들기와 조정
                </h2>
                <p>{browserCandidates ? '후보를 살펴보고 작업 초안에 반영할 배치를 선택하세요.'
                  : session.placements ? '수업을 선택해 이동하거나 서로 바꾸세요.'
                  : '같은 조건으로 최대 세 가지 배치를 찾아 비교합니다.'}</p>
              </div>
              <div className="timetable-actions">
                <button
                  type="button"
                  className={browserCandidates ? 'secondary' : undefined}
                  disabled={
                    !canEdit ||
                    conditionPending ||
                    !inputCheck?.valid ||
                    !foundation?.ready ||
                    !preflight?.canCalculate
                  }
                  onClick={() => void generate()}
                >
                  {session.placements || browserCandidates ? '다시 계산' : '배치 만들기'}
                </button>
                {solving && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => solver.current?.cancel()}
                  >
                    계산 중지
                  </button>
                )}
              </div>
            </div>
            {solving && (
              <p role="status">
                배치 계산 중… 중지해도 입력은 유지됩니다.
              </p>
            )}
            {result && (
              <details className="timetable-calculation-details">
                <summary>계산 결과 자세히</summary>
                <p className="timetable-muted">
                  이번 탐색 {result.stats.nodes.toLocaleString()}개 ·{' '}
                  {Math.round(result.stats.elapsedMs)}ms
                  {result.score !== null && !browserCandidates ? ` · 선호 벌점 ${result.score}` : ''} · 최적해 보장 없음
                </p>
              </details>
            )}
            {browserCandidates && effective ? (
              <TimetableBrowserCandidates
                basis={effective}
                candidates={browserCandidates}
                disabled={!canEdit || conditionPending}
                hasDraft={Boolean(session.placements)}
                onAdopt={adoptBrowserCandidate}
                onDismiss={dismissBrowserCandidates}
              />
            ) : <>
            {session.placements && !session.conditionsChanged && candidateCheck && (
              <p
                className={candidateCheck.valid ? 'timetable-validation' : 'timetable-error'}
                role="status"
              >
                {candidateCheck.valid
                  ? '전체 필수 조건 검사 통과 · 교사·학생 집단·공간·시수 확인'
                  : partialCheck?.valid && partialCheck.missingLessonIds.length
                    ? `배치된 수업 검사 통과 · 미배정 ${partialCheck.missingLessonIds.length}개 · 저장·확정 전 완성 필요`
                    : '충돌이 있어 이 배치를 저장할 수 없습니다.'}
              </p>
            )}
            {session.placements && effective && !session.conditionsChanged ? (
              <>
                <TimetableQualitySummary
                  basis={effective}
                  placements={session.placements}
                  previous={session.previous}
                  previousBasis={session.previousBasis}
                />
                {candidateCheck?.valid && (
                  <TimetableDraftFairness
                    basis={effective}
                    placements={session.placements}
                    locks={workingLocks}
                    disabled={!canEdit || conditionPending}
                    onInspect={(resourceId, lessonId) => {
                      setFilter(resourceId)
                      setSelectedLesson(lessonId)
                      setError('')
                      requestAnimationFrame(() => editor.current?.querySelector<HTMLElement>('.tte-review h3')?.focus())
                    }}
                  />
                )}
                {assistantServer && !practice && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={locked || stale || conditionPending || !candidateCheck?.valid}
                    onClick={() =>
                      setAiOpenRequest((value) => ({
                        stage: 'adjust',
                        token: (value?.token ?? 0) + 1,
                      }))
                    }
                  >
                    Claude 결과 검토 열기
                  </button>
                )}
                <style>{editStyles}</style>
                <div className="tte-editor" ref={editor} onKeyDown={event => {
                  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey ||
                    (event.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')) return
                  if (event.key === 'Escape' && selectedLesson && !locked) {
                    event.currentTarget.querySelector<HTMLElement>('.timetable-lesson[aria-pressed=true]')?.focus()
                    event.preventDefault(); setSelectedLesson(''); return
                  }
                }}>
                <TimetableFindResource basis={basis} filter={filter} disabled={locked}
                  onFilter={next => { setFilter(next); setSelectedLesson('') }} />
                <div className="timetable-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={!canEdit || conditionPending || !scope?.basis || !scope.moving || !preflight?.canCalculate || !foundation?.ready}
                    onClick={() => void generate(filter)}
                  >
                    선택 대상만 다시 계산
                  </button>
                  <span className="timetable-muted" role="status">
                    {!filter ? '학급·교사·교실 등 표에서 볼 대상을 선택하세요.'
                      : !scope ? '전체 수업이 필수 조건 검사를 통과하면 부분 재계산할 수 있습니다.'
                      : !scope.basis ? scope.issues[0]?.message
                      : <>{scope.name} · 재계산 대상 {scope.moving}개 · 유지 {scope.kept}개
                          {scope.moving ? ' (필수 고정·작업 고정·선택 대상 밖 수업)' : ' · 선택한 범위에 옮길 수업이 없습니다.'}</>}
                    {' '}작업 중 고정 {workingLocks.length}개
                  </span>
                </div>
                <TimetableEditHistory basis={effective} session={session} disabled={!canEdit || conditionPending}
                  navigate={navigateHistory} />
                <TimetableBoard
                  basis={effective}
                  placements={session.placements}
                  filterResourceId={filter}
                  selectedLessonId={selectedLesson}
                  disabled={!canEdit || conditionPending}
                  onSelect={(lessonId) => {
                    setSelectedLesson(lessonId)
                    setError('')
                  }}
                />
                <TimetableAdjustmentPanel
                  basis={effective}
                  placements={session.placements}
                  lockedLessonIds={workingLocks}
                  selectedLessonId={selectedLesson}
                  disabled={!canEdit || conditionPending}
                  onSelect={setSelectedLesson}
                  onToggleLock={toggleWorkingLock}
                  onApply={applyAdjustment}
                />
                <div className="timetable-actions">
                  <button
                    type="button"
                    disabled={!candidateCheck?.valid || conditionPending || locked || stale}
                    onClick={() => navigateStep('publish')}
                  >
                    초안 저장·공개 검토
                  </button>
                </div>
                </div>
              </>
            ) : (
              <div className="timetable-empty">
                {session.conditionsChanged ? (
                  <>
                    <p>
                      기존 배치를 보관했습니다. 변경한 조건으로 다시 검사하세요.
                    </p>
                    <button
                      type="button"
                      disabled={!canEdit || conditionPending}
                      onClick={recheckWorkingPlacements}
                    >
                      보관한 배치 다시 검사
                    </button>
                  </>
                ) : (
                  '아직 만든 배치가 없습니다. 조건을 확인한 뒤 배치 만들기를 눌러 주세요.'
                )}
              </div>
            )}
            </>}
          </section>
          {current.drafts.length > 0 && (
            <section className="timetable-card">
              <h3>저장한 초안</h3>
              <ul className="timetable-list">
                {current.drafts.map((draft) => (
                  <li key={draft.id} className="timetable-list-row">
                    <div>
                      {draft.title}
                      <small>
                        기초 자료 {draft.basisRevision}판 · 초안 {draft.version}판
                      </small>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      disabled={locked || Boolean(session.dirty)}
                      onClick={() => loadDraft(draft)}
                    >
                      이 초안 열기
                    </button>
                  </li>
                ))}
              </ul>
              {session.dirty && (
                <p className="timetable-muted">
                  작성 중인 초안을 저장하거나 새 편성으로 정리한 뒤 다른 초안을 열 수 있습니다.
                </p>
              )}
            </section>
          )}
        </>
      )}
    </>
  )
}
