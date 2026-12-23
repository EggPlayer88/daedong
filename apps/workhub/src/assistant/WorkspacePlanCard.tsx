import type { usePlanSequence } from './usePlanSequence'
import type { useWorkspacePlan } from './useWorkspacePlan'
import styles from './workspace-plan.css?inline'
import { hasWorkspacePlanResult } from './plan-control'
import { workflowResultLabel } from '../app/workflow-results'
import { recordedWorkspacePlanTarget } from './plan-workflow-results'

export function WorkspacePlanCard({ model, sequence, hasInput, onOpenResult }: { model: ReturnType<typeof useWorkspacePlan>; sequence?: ReturnType<typeof usePlanSequence>; hasInput: boolean; onOpenResult?: (stepId: string) => void }) {
  const saved = model.saved
  if (!saved) return null
  const goal = saved.plan.goal
  const done = saved.plan.steps.filter(step => hasWorkspacePlanResult(saved.outcomes?.[step.id])).length
  return <section className="assistant-plan" aria-label="나누어 진행할 업무">
    <style>{styles}</style>
    <header><h3>{goal ? goal + ' 준비안' : '업무 진행'} <span aria-live="polite">{done} / {saved.plan.steps.length}</span></h3><button type="button" disabled={!model.manageable} onClick={model.dismiss}>목록 닫기</button></header>
    {goal && <p className="assistant-plan-hint">학교 자료에서 필요한 서류를 먼저 확인하세요.</p>}
    {model.stale && <p role="status">기준 날짜가 바뀌었습니다. 원문을 다시 검토해 주세요.</p>}
    {model.blockedSelection && <p role="status">선택한 입력은 실행하지 않았습니다. 입력을 비우고 원문을 다시 검토하거나, 목록을 닫은 뒤 현재 날짜로 입력을 확인해 주세요.</p>}
    <ol>{saved.plan.steps.map((step, index) => {
      const outcome = saved.outcomes?.[step.id]
      const direct = goal && !outcome && !model.stale
      const unavailable = direct && !sequence?.canStartGoal(step.id)
      const name = step.command.kind === 'search' ? '학교 자료 찾기' :
        step.command.kind === 'task' ? '할 일 검토' : step.command.kind === 'messageDraft' ? '안내 메시지 준비' : '수합 초안 준비'
      return <li key={step.id} data-current={saved.selectedId === step.id && !outcome}>
      <button type="button" disabled={!model.selectable || hasWorkspacePlanResult(outcome) || Boolean(unavailable)}
        onClick={() => direct ? sequence?.startGoal(step.id) : model.choose(step.id)}
        aria-label={`${index + 1}단계 선택 · ${direct ? name : step.label}`}>
        <span className="assistant-plan-number">{index + 1}</span><span><strong>{direct ? name : step.label}</strong><span>{unavailable ? '현재 사용 불가' :
          goal ? step.prompt.replace(/^(?:학교 자료 검색|할 일 추가|수합 초안: 제목): /, '') : step.prompt}</span></span>
        {saved.selectedId === step.id && <small>{sequence?.active && !outcome ? '진행 중' : '최근 선택'}</small>}
      </button>
      {outcome && <div className="assistant-plan-progress" data-outcome={outcome.kind}>
        <strong>{outcome.kind === 'confirmed' ? '서버 처리 확인' : outcome.kind === 'recorded' ? '처리 내역 확인' : '화면 연결됨'}</strong>
        {outcome.kind === 'confirmed' && <><span>{outcome.receipt.title}</span>
          {onOpenResult && <button type="button" disabled={!model.manageable || hasInput} onClick={() => onOpenResult(step.id)}>처리된 업무 열기</button>}
        </>}
        {outcome.kind === 'recorded' && <>
          <span>{workflowResultLabel(outcome.results[outcome.results.length - 1])}</span>
          {onOpenResult && recordedWorkspacePlanTarget(saved, step.id, saved.scope) &&
            <button type="button" disabled={!model.manageable || hasInput} onClick={() => onOpenResult(step.id)}>처리된 업무 열기</button>}
          {outcome.results.length > 1 && <details><summary>이전 처리 {outcome.results.length - 1}건</summary>
            <ul>{outcome.results.slice(0, -1).map(result => <li key={result.key}>{workflowResultLabel(result)}</li>)}</ul>
          </details>}
        </>}
      </div>}
    </li>})}</ol>
    <div className="assistant-plan-actions">
    {sequence?.active && <button type="button" onClick={sequence.stop}>자동 준비 끄기</button>}
    {sequence?.available && !sequence.active && <button type="button" className="assistant-plan-run" onClick={sequence.prepare}>순서대로 준비</button>}
    {!goal && !sequence?.active && model.nextStep && (saved.selectedId || !sequence?.available) && <button type="button" className="assistant-plan-next" disabled={!model.selectable} onClick={() => model.nextStep && model.choose(model.nextStep.id)}>다음 요청만 입력</button>}
    </div>
    <details><summary>전체 요청 보기</summary><p className="assistant-text">{saved.plan.prompt}</p>
      <button type="button" disabled={!model.manageable || hasInput} onClick={model.restoreOriginal}>원문 다시 검토</button>
    </details>
    {sequence?.verifyLink && <p role="status">앞 업무의 최종 제목·날짜를 확인할 수 없습니다. 다음 요청을 선택해 내용을 확인해 주세요.</p>}
    {sequence?.available && !sequence.active && <p className="assistant-plan-hint">저장·전송은 각 단계에서 확인합니다.</p>}
  </section>
}
