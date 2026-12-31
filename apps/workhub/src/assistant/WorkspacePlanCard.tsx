import type { usePlanSequence } from './usePlanSequence'
import type { useWorkspacePlan } from './useWorkspacePlan'
import styles from './workspace-plan.css?inline'
import { hasWorkspacePlanResult } from './plan-control'
import { planStepResult } from './work-progress'
import { Action } from '../design/Primitives'
import { Glyph } from '../design/Symbol'

export function WorkspacePlanCard({ model, sequence, hasInput, onOpenResult }: { model: ReturnType<typeof useWorkspacePlan>; sequence?: ReturnType<typeof usePlanSequence>; hasInput: boolean; onOpenResult?: (stepId: string) => void }) {
  const saved = model.saved
  if (!Array.isArray(saved?.plan?.steps) || saved.plan.steps.some(step =>
    !step?.id || !step.command || typeof step.prompt !== 'string' || typeof step.label !== 'string')) return null
  const goal = saved.plan.goal
  const results = saved.plan.steps.map(step => planStepResult(saved, step))
  const done = results.filter(result => result?.state === 'done').length
  const review = sequence?.review
  return <section className="assistant-plan" aria-label="나누어 진행할 업무">
    <style>{styles}</style>
    <header><h3>{goal ? goal + ' 준비안' : '업무 진행'} <span aria-live="polite">완료 {done} / {saved.plan.steps.length}</span></h3><button type="button" disabled={!model.manageable} onClick={model.dismiss}>목록 닫기</button></header>
    {review && <Action className="assistant-plan-review" kind="soft" onClick={review.start}>
      {review.number}단계 · {review.label}<Glyph name="right" />
    </Action>}
    {goal && <p className="assistant-plan-hint">학교 자료에서 필요한 서류를 먼저 확인하세요.</p>}
    {model.stale && <p role="status">기준 날짜가 바뀌었습니다. 원문을 다시 검토해 주세요.</p>}
    {model.blockedSelection && <p role="status">선택한 입력은 실행하지 않았습니다. 입력을 비우고 원문을 다시 검토하거나, 목록을 닫은 뒤 현재 날짜로 입력을 확인해 주세요.</p>}
    <ol>{saved.plan.steps.map((step, index) => {
      const outcome = saved.outcomes?.[step.id]
      const result = results[index]
      const afterSave = step.scheduleNotice && saved.outcomes?.[saved.plan.steps[index - 1]?.id]?.kind !== 'confirmed'
      const direct = goal && !outcome && !model.stale
      const unavailable = direct && !sequence?.canStartGoal(step.id)
      const name = step.command.kind === 'search' ? '학교 자료 찾기' :
        step.command.kind === 'task' ? '할 일 검토' : step.command.kind === 'messageDraft' ? '안내 메시지 준비' : '수합 초안 준비'
      return <li key={step.id} data-current={saved.selectedId === step.id && !outcome}>
      <button type="button" disabled={!model.selectable || hasWorkspacePlanResult(outcome) || Boolean(unavailable || afterSave)}
        onClick={() => direct ? sequence?.startGoal(step.id) : model.choose(step.id)}
        aria-label={`${index + 1}단계 선택 · ${direct ? name : step.label}`}>
        <span className="assistant-plan-number">{index + 1}</span><span><strong>{direct ? name : step.label}</strong><span>{unavailable ? '현재 사용 불가' :
          afterSave && step.command.kind === 'messageDraft' ?
            (step.command.firstTurn?.names[0] ? step.command.firstTurn.names[0] + ' 선생님 · ' : '') + '일정 등록 후 안내 작성' :
          goal ? step.prompt.replace(/^(?:학교 자료 검색|할 일 추가|수합 초안: 제목): /, '') : step.prompt}</span></span>
        {saved.selectedId === step.id && <small>{sequence?.active && !outcome ? '진행 중' : '최근 선택'}</small>}
      </button>
      {outcome && <div className="assistant-plan-progress" data-outcome={outcome.kind} data-state={result?.state}>
        <strong>{outcome.kind === 'opened' ? '화면 연결됨' : !result ? '처리 결과 재확인 필요' :
          outcome.kind === 'confirmed' ? '서버 처리 확인' : '처리 내역 확인'}</strong>
        {result && <span>{result.detail}</span>}
        {onOpenResult && result?.open &&
          <button type="button" disabled={!model.manageable || hasInput} onClick={() => onOpenResult(step.id)}>처리된 업무 열기</button>}
        {result?.prior && <details><summary>이전 처리 {result.prior.length}건</summary>
          <ul>{result.prior.map((entry, i) => <li key={i}>{entry}</li>)}</ul>
        </details>}
      </div>}
    </li>})}</ol>
    <div className="assistant-plan-actions">
    {sequence?.active && <button type="button" onClick={sequence.stop}>자동 준비 끄기</button>}
    {sequence?.available && !sequence.active && <button type="button" className="assistant-plan-run" onClick={sequence.prepare}>순서대로 준비</button>}
    {!goal && !review && !sequence?.active && model.nextStep && (saved.selectedId || !sequence?.available) && <button type="button" className="assistant-plan-next" disabled={!model.selectable} onClick={() => model.nextStep && model.choose(model.nextStep.id)}>다음 요청만 입력</button>}
    </div>
    <details><summary>전체 요청 보기</summary><p className="assistant-text">{saved.plan.prompt}</p>
      <button type="button" disabled={!model.manageable || hasInput} onClick={model.restoreOriginal}>원문 다시 검토</button>
    </details>
    {sequence?.verifyLink && <p role="status">앞 업무의 최종 제목·날짜를 확인할 수 없습니다. 다음 요청을 선택해 내용을 확인해 주세요.</p>}
    {sequence?.available && !sequence.active && <p className="assistant-plan-hint">저장·전송은 각 단계에서 확인합니다.</p>}
  </section>
}
