import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  draftEditChoices, isDeadlineReplyWhileNaming, parseDraftReply, reviseDraftFollowup, selectDraftCandidate,
  type DraftEditField, type DraftFollowup, type DraftPeople, type DraftPerson,
} from './draft-followup'
import { validCollectionComposeText } from '../collections/compose-text'
import { validWorkspaceText } from './workspace-commands'
import type { DirectDraftCommand } from './draft-commands'
import type { AssistantWorkspaceActions, Session } from './workspace-model'
import type { WorkflowResultListener } from '../app/workflow-results'

interface Options {
  session: Session
  latest: RefObject<Session>
  update: (next: Session) => void
  scope: string
  basisDate: string
  active: boolean
  editable: boolean
  revision: number
  actions?: AssistantWorkspaceActions
  feedback: (error: string, notice?: string) => void
  opened: (command: DirectDraftCommand) => void
  resultListener?: (prompt: string, target: { kind: string; id: string }) => WorkflowResultListener | undefined
}
interface Matches {
  prompt: string
  people: DraftPeople & { limit: number }
  additional?: boolean
  revision: number
}

// 본문·기한·명시 선택만 탭 초안에 보관한다. 검색 후보는 당시 화면에서만 사용한다.
export function useDraftContinuation({ session, latest, update, scope, basisDate, active, editable, revision,
  actions, feedback, opened, resultListener }: Options) {
  const [matches, setMatches] = useState<Matches>()
  const [searching, setSearching] = useState(false)
  const flight = useRef<AbortController>()
  const followup = active && session.draftDialogue?.scope === scope && session.draftDialogue.basisDate === basisDate
    ? session.draftDialogue : undefined
  const currentMatches = followup && matches?.revision === revision ? matches : undefined
  const visibleMatches = currentMatches?.prompt === session.prompt ? currentMatches : undefined
  const picking = visibleMatches && !visibleMatches.additional
  useEffect(() => {
    setMatches(undefined)
    setSearching(false)
    return () => { flight.current?.abort(); flight.current = undefined }
  }, [scope, basisDate, active, revision])
  function clearMatches() {
    flight.current?.abort()
    flight.current = undefined
    setSearching(false)
    setMatches(undefined)
  }
  function startDraftFollowup(command: DirectDraftCommand) {
    const current = latest.current
    if (!editable || !current || current.draftDialogue || !actions?.findDraftPeople ||
        current.prompt.trim() !== command.prompt.trim()) return
    clearMatches()
    const first = command.firstTurn
    const next: DraftFollowup = { command, selected: [], scope, basisDate, dueDate: first?.dueDate, pendingNames: first?.names }
    showNextCandidate(current, next)
  }
  function cancelDraftFollowup() {
    const current = latest.current
    if (!editable || !current || !followup || current.draftDialogue !== followup) return
    clearMatches()
    update({ ...current, prompt: followup.command.prompt, draftDialogue: undefined })
    feedback('', '이어서 입력을 닫았습니다. 원래 초안은 입력란에 남아 있습니다.')
  }
  function startDraftEdit(field: DraftEditField) {
    const current = latest.current
    if (!editable || !followup || !current || current.draftDialogue !== followup || current.prompt !== session.prompt ||
        !actions?.findDraftPeople || flight.current || (current.prompt && !picking)) return
    const edit = draftEditChoices(followup).find(item => item.field === field)
    if (!edit || !validWorkspaceText(edit.prompt)) {
      feedback('이 항목은 작성 화면에서 수정해 주세요.')
      return
    }
    update({ ...current, prompt: edit.prompt })
    feedback('')
    return edit
  }
  function chooseDueDate(answer: string) {
    const current = latest.current
    if (!editable || !current || !followup || current.draftDialogue !== followup || current.prompt !== session.prompt ||
        !actions?.findDraftPeople || flight.current || (!picking && (current.prompt.trim() || followup.pendingNames?.length)) ||
        followup.command.kind !== 'collectionDraft' || !followup.command.title || followup.dueDate) return
    const fields = parseDraftReply(followup, answer)
    if (fields.kind !== 'fields' || fields.query || !fields.dueDate) return
    // 후보를 고르는 중에도 기한만 채운다. 교사 검색어와 이미 확인한 결과는 그대로 둔다.
    if (!visibleMatches) clearMatches()
    update({ ...current, draftDialogue: { ...followup, dueDate: fields.dueDate } })
    feedback('')
  }
  // 항목 수정 중 잠시 가린 후보를 다시 보여 준다. 기한이 함께 있던 옛 답은 되풀이하지 않는다.
  function applyFields(current: Session, draftDialogue: DraftFollowup, notice?: string) {
    const prompt = currentMatches && !currentMatches.additional ? currentMatches.people.query : ''
    if (currentMatches) setMatches({ ...currentMatches, prompt })
    update({ ...current, prompt, draftDialogue })
    feedback('', notice)
  }
  async function reply() {
    const current = latest.current
    if (!editable || !current || !followup || current.draftDialogue !== followup || !actions?.findDraftPeople || flight.current) return
    if (picking && current.prompt === visibleMatches.prompt && visibleMatches.people.items.length) {
      feedback('', '검색 결과에서 교사를 선택해 주세요.')
      return
    }
    const revised = reviseDraftFollowup(followup, current.prompt)
    if (revised) {
      if (revised.kind === 'clarify') { feedback(revised.message); return }
      if (revised.query) {
        clearMatches()
        showNextCandidate(current, revised.draft)
      } else applyFields(current, revised.draft, '초안에 반영했습니다.')
      return
    }
    const requestedName = followup.pendingNames?.[0]
    const result = requestedName && requestedName === current.prompt
      ? { kind: 'fields' as const, query: requestedName, dueDate: undefined } : parseDraftReply(followup, current.prompt)
    if (result.kind === 'cancel') { cancelDraftFollowup(); return }
    const command = followup.command
    const needsContent = command.kind === 'messageDraft' ? !command.body : !command.title
    const deadlineBeforeTitle = command.kind === 'collectionDraft' && !command.title &&
      isDeadlineReplyWhileNaming(current.prompt, result)
    if (!followup.pendingNames?.length && needsContent && !deadlineBeforeTitle) {
      const content = current.prompt.trim()
      if (!content || !validWorkspaceText(content) ||
          (command.kind === 'collectionDraft' && !validCollectionComposeText(content, command.instructions))) {
        feedback(command.kind === 'messageDraft' ? '메시지에 넣을 본문을 적어 주세요.' : '수합 제목을 한 줄로 적어 주세요.')
        return
      }
      const filled = command.kind === 'messageDraft' ? { ...command, body: content } : { ...command, title: content }
      applyFields(current, { ...followup, command: filled })
      return
    }
    if (result.kind === 'clarify') { feedback(result.message); return }
    const next: DraftFollowup = result.dueDate ? { ...followup, dueDate: result.dueDate } : followup
    if (!result.query && currentMatches) {
      applyFields(current, next)
      return
    }
    clearMatches()
    const query = result.query ?? next.pendingNames?.[0]
    const prompt = result.query ? current.prompt : query ?? ''
    update({ ...current, draftDialogue: next, prompt })
    feedback('')
    if (query) await search(next, query, prompt)
  }
  function showNextCandidate(current: Session, next: DraftFollowup) {
    const query = next.pendingNames?.[0] ?? ''
    update({ ...current, draftDialogue: next, prompt: query })
    feedback('')
    if (query) void search(next, query, query)
  }
  async function search(next: DraftFollowup, query: string, prompt: string) {
    if (!actions?.findDraftPeople) return
    const controller = new AbortController()
    flight.current = controller
    setSearching(true)
    try {
      const people = await actions.findDraftPeople(next.command.kind, query, controller.signal)
      if (!controller.signal.aborted && latest.current?.draftDialogue === next && latest.current.prompt === prompt)
        setMatches({ prompt, people, revision })
    } catch {
      if (!controller.signal.aborted && latest.current?.draftDialogue === next && latest.current.prompt === prompt)
        feedback('교사 목록을 확인하지 못했습니다. 입력을 유지했으니 다시 검색해 주세요.')
    } finally {
      if (flight.current === controller) {
        flight.current = undefined
        setSearching(false)
      }
    }
  }
  function selectDraftPerson(person: DraftPerson) {
    const current = latest.current
    if (!editable || !followup || !current || current.draftDialogue !== followup || !visibleMatches ||
        current.prompt !== visibleMatches.prompt || !actions?.findDraftPeople || flight.current) return
    const choice = selectDraftCandidate(followup, visibleMatches.people, person)
    if (choice.error) { feedback(choice.error); return }
    setMatches(choice.canAdd ? { ...visibleMatches, prompt: '', additional: true } : undefined)
    showNextCandidate(current, choice.next)
  }
  function removeDraftPerson(id: string) {
    if (!editable || !latest.current || !followup || latest.current.draftDialogue !== followup || flight.current) return
    update({ ...latest.current, draftDialogue: { ...followup, selected: followup.selected.filter(person => person.memberId !== id) } })
    feedback('')
  }
  function retryDraftName() {
    const current = latest.current, name = followup?.pendingNames?.[0]
    if (!editable || !current || !followup || current.draftDialogue !== followup || !name || flight.current ||
        (current.prompt && current.prompt !== name)) return
    clearMatches()
    showNextCandidate(current, followup)
  }
  function dismissDraftPeople() {
    const current = latest.current
    if (!editable || !current || !followup || current.draftDialogue !== followup || flight.current ||
        (current.prompt && !picking && current.prompt !== followup.pendingNames?.[0])) return
    clearMatches()
    showNextCandidate(current, { ...followup, pendingNames: followup.pendingNames?.slice(1), replaceSelection: undefined })
  }
  function openDraftForm() {
    if (!editable || !latest.current || !followup || latest.current.draftDialogue !== followup ||
        latest.current.prompt.trim() || flight.current || picking || followup.pendingNames?.length) return
    if (!(followup.command.kind === 'messageDraft' ? followup.command.body : followup.command.title)) return
    const composeId = crypto.randomUUID()
    if (!actions?.prepareDraft?.(followup.command, followup, resultListener?.(followup.command.prompt, {kind: 'compose', id: composeId}), composeId)) {
      feedback('작성 화면을 열 수 없습니다. 작성 중인 입력이나 확인할 요청을 마친 뒤 다시 시도해 주세요. 초안은 유지했습니다.')
      return
    }
    clearMatches()
    opened(followup.command)
  }
  return { draftFollowup: followup, draftPeople: visibleMatches && { ...visibleMatches.people, additional: visibleMatches.additional },
    draftSearching: searching, startDraftFollowup, startDraftEdit, selectDraftPerson, removeDraftPerson, cancelDraftFollowup,
    dismissDraftPeople, retryDraftName, openDraftForm, chooseDueDate, reply }
}
