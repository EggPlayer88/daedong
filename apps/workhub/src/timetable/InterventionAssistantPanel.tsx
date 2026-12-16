import { useEffect, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import { AssistantError, executionNotStartedFailure, type AssistantServer } from '../assistant/contracts'
import { usePendingRequest } from '../app/pending-requests'
import { useEditDraft } from '../app/edit-drafts'
import { canonical, ServiceError } from '../services/service-values'
import type { InterventionsView } from './interventions-contracts'
import type { OperationsView } from './operations-contracts'
import { timetableLocalDate } from './operations-calendar'
import { buildOperationsAiRequest, continueOperationsAiPrompt, operationsAiDraft, operationsAiFingerprint, OPERATIONS_AI_INPUT_CHARS, parseOperationsAiAnswer, type OperationsAiClarification, type OperationsAiDraft, type OperationsAiProposal, type OperationsAiRequest } from './interventions-assistant'

export function InterventionAssistantPanel({ member, server, source, exchanges = null, selectedLessonId, disabled, draftFingerprint, openToken, onProposal, onLockChange }: {
  member: Membership; server?: AssistantServer; source?: InterventionsView; exchanges?: OperationsView | null
  selectedLessonId: string; disabled: boolean; onProposal: (input: OperationsAiProposal) => void; onLockChange?: (locked: boolean) => void
  draftFingerprint?: string; openToken?: number
}) {
  const memory = useEditDraft<string | OperationsAiDraft>(member, 'timetable-operations-ai-input'), recovery = usePendingRequest(member, 'timetableOperationsAssistant')
  const [initialDraft] = useState(() => operationsAiDraft(memory.initial))
  const [prompt, setPrompt] = useState(initialDraft.prompt), [reply, setReply] = useState(initialDraft.reply)
  const [clarification, setClarification] = useState<OperationsAiClarification | null>(initialDraft.clarification)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [answer, setAnswer] = useState<ReturnType<typeof parseOperationsAiAnswer>>(), [basis, setBasis] = useState<string>(), [confirmed, setConfirmed] = useState(false)
  const [expanded, setExpanded] = useState(Boolean(recovery.request || initialDraft.clarification))
  const [replaceApproval, setReplaceApproval] = useState<number>()
  const replacementBasis = useRef({ draft: draftFingerprint, answer, generation: 0 })
  // 입력이나 제안이 바뀐 렌더에서 즉시 이전 확인을 무효화한다. effect 실행 시점에 의존하지 않는다.
  if (replacementBasis.current.draft !== draftFingerprint || replacementBasis.current.answer !== answer) {
    replacementBasis.current = { draft: draftFingerprint, answer, generation: replacementBasis.current.generation + 1 }
  }
  const replaceConfirmed = replaceApproval === replacementBasis.current.generation
  const life = useRef(0), running = useRef(false), current = useRef({ source, exchanges, selectedLessonId, disabled })
  const currentDraft = useRef(draftFingerprint); currentDraft.current = draftFingerprint
  current.current = { source, exchanges, selectedLessonId, disabled }
  const pending = recovery.request, locked = busy || !!pending, sourceKey = canonical([source, exchanges])
  useEffect(() => () => { life.current++ }, [])
  useEffect(() => { onLockChange?.(locked); return () => onLockChange?.(false) }, [locked, onLockChange])
  useEffect(() => { memory.save(clarification || reply ? { prompt, reply, clarification } : prompt || undefined, !!prompt.trim() || !!reply.trim()) }, [prompt, reply, clarification, memory])
  useEffect(() => { if (pending) setExpanded(true) }, [pending?.key])
  useEffect(() => { if (openToken) setExpanded(true) }, [openToken])
  useEffect(() => { setAnswer(undefined); setBasis(undefined); setConfirmed(false) }, [sourceKey, selectedLessonId])
  async function send(request: OperationsAiRequest, key: string, recovering: boolean, closing = false) {
    const isClosing = closing || recovery.request?.closeState === 'closing'
    if (!server || running.current || isClosing && !server.close) return
    if (isClosing) recovery.put({command:request,key,closeState:'closing'})
    const epoch = life.current; running.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const result = isClosing ? await server.close!(member.id, request.input, key) : await server.ask(member.id, request.input, key)
      if (epoch !== life.current) return
      if (result.state === 'closed') { recovery.remove(key); setNotice('AI 요청을 닫았습니다. 늦은 실행을 막았으며 상담 입력은 그대로입니다.'); return }
      if (isClosing && result.state === 'rejected') { setError('원 요청의 닫힘 또는 완료를 같은 번호로 다시 확인해 주세요.'); return }
      if (result.state === 'pending') { setNotice(result.reason === 'provider_unknown' ? 'AI 처리 결과가 아직 확인되지 않았습니다. 새 요청 대신 원래 번호로 확인합니다.' : '원래 AI 요청을 처리 중입니다.'); return }
      if (result.state === 'rejected') { recovery.remove(key); setError('답변으로 채택되지 않았습니다. 입력과 수업은 그대로입니다.'); return }
      const received = parseOperationsAiAnswer(result, request, key)
      recovery.remove(key)
      const latest = current.current, snapshot = canonical(latest)
      const fingerprint = latest.source ? await operationsAiFingerprint(latest.source, latest.exchanges) : undefined
      if (epoch !== life.current) return
      if (snapshot !== canonical(current.current) || latest.disabled || latest.selectedLessonId !== request.selectedLessonId || fingerprint !== request.fingerprint) { setNotice('요청 뒤 수업이나 교사 기준이 바뀌었습니다. 이전 답변을 현재 입력에 적용하지 않았습니다.'); return }
      setAnswer(received); setBasis(fingerprint); setConfirmed(false); setReply('')
      setClarification(received.questions.length ? { questions: received.questions, fingerprint: fingerprint!, lessonId: request.selectedLessonId, referenceDate: timetableLocalDate(request.source.asOf, request.source.timeZone) } : null)
    } catch (e) {
      if (epoch !== life.current) return
      setError(e instanceof Error ? e.message : 'AI 결과를 확인하지 못했습니다.')
      if (!isClosing && (executionNotStartedFailure(e) || !recovering && e instanceof AssistantError && ['NOT_READY', 'INVALID_INPUT', 'NOT_FOUND', 'CONFLICT', 'BUDGET_EXCEEDED'].includes(e.code))) recovery.remove(key)
    } finally { if (epoch === life.current) { running.current = false; setBusy(false) } }
  }
  async function ask() {
    if (!server || locked || disabled || !source || !selectedLessonId || !prompt.trim() || clarification && !reply.trim()) return
    const epoch = life.current, before = sourceKey
    running.current = true; setBusy(true); setError(''); setConfirmed(false)
    let request: OperationsAiRequest | undefined
    try {
      let nextPrompt = prompt
      if (clarification) {
        if (clarification.referenceDate !== timetableLocalDate(source.asOf, source.timeZone)) throw new Error('처음 상담의 기준 날짜가 바뀌었거나 확인되지 않습니다. 입력은 보관했습니다. 날짜를 직접 적어 처음 요청을 수정한 뒤 새로 상담해 주세요.')
        const fingerprint = await operationsAiFingerprint(source, exchanges)
        if (epoch !== life.current) return
        if (clarification.lessonId !== selectedLessonId || clarification.fingerprint !== fingerprint) throw new Error('수업 기준이 바뀌었습니다. 추가 답변은 보관했으니 처음 요청을 확인해 다시 상담해 주세요.')
        nextPrompt = continueOperationsAiPrompt(prompt, clarification.questions, reply)
      }
      // 이어쓰기도 명시적으로 한 번만 요청한다. 준비 실패 때에도 합친 질문을 보관한다.
      setPrompt(nextPrompt); setReply(''); setClarification(null); setAnswer(undefined)
      const ready = await server.readiness(member.id)
      if (epoch !== life.current) return
      if (!ready.available) { setNotice('학교에서 승인한 Claude 연결과 이용 설정이 준비되면 사용할 수 있습니다. 수업은 직접 입력할 수 있습니다.'); return }
      request = await buildOperationsAiRequest(source, exchanges, selectedLessonId, nextPrompt)
      if (current.current.disabled || canonical([current.current.source, current.current.exchanges]) !== before || current.current.selectedLessonId !== selectedLessonId) request = undefined
    } catch (e) { if (epoch === life.current) setError(e instanceof Error ? e.message : '질문의 범위를 확인해 주세요.') }
    finally { if (epoch === life.current) { running.current = false; setBusy(false) } }
    if (request && epoch === life.current) { const key = crypto.randomUUID(); recovery.put({ command: request, key }); await send(request, key, false) }
  }
  async function apply() {
    if (!answer?.proposal || !basis || !confirmed || draftFingerprint && !replaceConfirmed || disabled || locked || running.current) return
    const epoch = life.current, originalDraft = draftFingerprint, originalApproval = replacementBasis.current.generation; running.current = true; setBusy(true)
    try {
      const latest = current.current, snapshot = canonical(latest)
      if (!latest.source) throw new ServiceError('NOT_READY')
      const value = await operationsAiFingerprint(latest.source, latest.exchanges)
      if (epoch !== life.current) return
      if (snapshot !== canonical(current.current) || current.current.disabled || value !== basis || originalDraft !== currentDraft.current || originalApproval !== replacementBasis.current.generation) throw new ServiceError('CONFLICT')
      onProposal(answer.proposal); setAnswer(undefined); setConfirmed(false); setPrompt(''); setReply(''); setClarification(null); memory.remove(); setNotice('제안을 요청 입력에 채웠습니다. 서버 변경 확인을 거쳐 직접 제출해 주세요.')
    } catch (e) { if (epoch === life.current) setError(e instanceof Error ? e.message : '현재 수업 기준을 확인해 주세요.') }
    finally { if (epoch === life.current) { running.current = false; setBusy(false) } }
  }
  return <details className="timetable-card" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}><summary>Claude와 수업 변경 상담하기</summary><p>수업 선택 → 변경 방법 상담 → 확인 후 요청</p>
    {!selectedLessonId && !pending && <p role="status">위에서 변경할 수업을 먼저 선택해 주세요.</p>}
    <label>도움받을 내용<textarea aria-label="도움받을 내용" rows={2} maxLength={OPERATIONS_AI_INPUT_CHARS} value={prompt} placeholder="예: 이 수업을 목요일로 옮길 방법을 찾아줘" disabled={locked || disabled} onChange={e => { setPrompt(e.target.value); setReply(''); setClarification(null); setAnswer(undefined); setConfirmed(false) }} /></label>
    <div className="timetable-actions">{!clarification && <button type="button" disabled={!server || locked || disabled || !source || !prompt.trim() || !selectedLessonId} onClick={() => void ask()}>Claude에게 변경 상담</button>}<button type="button" disabled={locked} onClick={() => { setPrompt(''); setReply(''); setClarification(null); setAnswer(undefined); setConfirmed(false); memory.remove() }}>상담 입력 비우기</button>{pending && <button type="button" disabled={busy || !server || pending.closeState === 'closing' && !server.close} onClick={() => void send(pending.command as OperationsAiRequest, pending.key, true)}>{pending.closeState === 'closing' ? '같은 번호로 AI 닫기 결과 확인' : '원래 AI 요청 결과 확인'}</button>}{pending && server?.close && pending.closeState !== 'closing' && <button type="button" disabled={busy} onClick={() => void send(pending.command as OperationsAiRequest,pending.key,true,true)}>새 호출 없이 요청 닫기</button>}</div>
    {clarification && <section aria-label="AI 추가 질문"><p>처음 요청은 유지됩니다. 빠진 내용만 답해 주세요.</p>
      <ul>{clarification.questions.map((question, index) => <li key={index}>{question}</li>)}</ul>
      <label>추가 답변<textarea aria-label="추가 답변" rows={2} maxLength={OPERATIONS_AI_INPUT_CHARS} value={reply} disabled={locked || disabled} onChange={event => setReply(event.target.value)} /></label>
      <button type="button" disabled={!server || locked || disabled || !source || !reply.trim() || !selectedLessonId} onClick={() => void ask()}>답변 이어서 상담</button>
    </section>}
    {pending && server?.close && <p>아직 시작하지 않은 요청은 닫고 늦은 실행을 막습니다. 이미 완료되었으면 원래 결과를, 실행 중이면 처리 상태를 확인합니다.</p>}
    <details><summary>상담 범위와 비용</summary><p>선택한 수업과 조회 범위 일부만 검토합니다. 버튼을 누를 때 기존 학교 AI 예산으로 요청합니다. 이름·개인 사유를 추가로 적을 필요는 없습니다. 제안은 서버 검사와 관련 교사 동의·별도 승인 뒤에만 반영됩니다.</p></details>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {answer && <section aria-label="AI 수업 변경 제안"><p>{answer.summary}</p>{answer.proposal ? <><p>제안 종류: {({ substitute: '대강', cancel: '휴강', makeup: '보강', reopen: '휴업 취소', replace_course:'교과 보강', move: '이동', swap: '교환' })[answer.proposal.kind]}</p><p>{answer.proposal.reason}</p><label><input type="checkbox" checked={confirmed} disabled={locked || disabled} onChange={e => setConfirmed(e.target.checked)} />AI 제안을 입력란에 채우고 서버에서 변경 영향을 확인하겠습니다.</label>{draftFingerprint && <label><input type="checkbox" checked={replaceConfirmed} disabled={locked || disabled} onChange={e => setReplaceApproval(e.target.checked ? replacementBasis.current.generation : undefined)} />작성 중인 변경 입력을 이 제안으로 바꿉니다.</label>}<button type="button" disabled={!confirmed || !!draftFingerprint && !replaceConfirmed || locked || disabled} onClick={() => void apply()}>확인한 제안을 입력에 채우기</button></> : !clarification && <p>지금은 적용할 제안이 없습니다. 질문에 답하거나 직접 입력해 주세요.</p>}<details><summary>받은 답변 보기</summary><p style={{ whiteSpace: 'pre-wrap' }}>{answer.text}</p></details></section>}
  </details>
}
