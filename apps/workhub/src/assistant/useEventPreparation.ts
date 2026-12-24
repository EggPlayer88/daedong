import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { SupabaseConnection } from '../connection/supabase-connection'
import type { Membership } from '../contracts'
import type { AssistantWorkspaceActions, Session } from './workspace-model'
import { replayWorkspacePlan, type SavedWorkspacePlan } from './plan-control'
import { wantsEarlierEvidence } from './goal-plan'
import type { SearchItem } from '../search/contracts'
import { eventCommand, eventTarget, eventText, optionsFor, readFindings, rowId, evidenceBatchSize, evidenceLimit, type Findings, type EventChannel } from './event-completion'

interface Options {
  connection: SupabaseConnection
  member: Membership
  date: string
  scope: object
  dialogueScope: string
  actions?: AssistantWorkspaceActions
  active: boolean
  editable: boolean
  latest: MutableRefObject<Session>
  session: Session
  start: (value: Session) => void
  feedback: (message: string) => void
}
interface Batch {
  scope: object
  id: string
  goal: string
  items: SearchItem[]
  remaining: SearchItem[]
  prior: boolean
  more: boolean
  data?: Findings
  selection: string[]
  issue?: string
  loading?: boolean
}
const absent = '자료를 확인하지 못했습니다. 다시 확인해 주세요.'
const changed = '자료가 바뀌었습니다. 학교 자료를 다시 찾아 주세요.'

// 목록과 선택은 현재 준비안에서만 사용한다. 새로고침으로 복구된 계획은 원본부터 다시 읽는다.
export function useEventPreparation(props: Options) {
  const { connection, member, date, scope, dialogueScope, actions, active, editable, latest, session, start, feedback } = props
  const saved = session.workspacePlan
  const permitted = active && saved?.scope === dialogueScope && saved?.plan.basisDate === date && saved.plan.goal &&
    Array.isArray(actions?.availablePages) && actions.availablePages.includes('knowledge') &&
    actions.availablePages.includes('assistant') && Array.isArray(actions.availableSearchKinds) &&
    actions.availableSearchKinds.includes('knowledge')
  const [state, setState] = useState<Batch>()
  const batch = permitted && state && state.scope === scope && state.id === saved?.instanceId &&
    state.goal === saved?.plan.goal ? state : undefined
  const current = useRef(props)
  current.current = props
  const flight = useRef<AbortController>()
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; flight.current?.abort(); flight.current = undefined }
  }, [scope, saved?.instanceId, permitted])
  useEffect(() => {
    if (!permitted || state && state !== batch) setState(undefined)
  }, [scope, saved?.instanceId, permitted])

  async function read(input: Batch, ready?: (result: Findings) => void) {
    flight.current?.abort()
    const token = new AbortController()
    flight.current = token
    const live = () => mounted.current && !token.signal.aborted && current.current.scope === scope &&
      current.current.active && latest.current.workspacePlan?.instanceId === input.id && flight.current === token
    const fail = () => setState({ ...input, data: undefined, loading: false, selection: [], issue: absent })
    const timer = window.setTimeout(() => {
      if (live()) fail()
      token.abort()
    }, input.items.length > evidenceBatchSize ? 30000 : 15000)
    setState({ ...input, issue: '', loading: true })
    try {
      const { createKnowledgeService } = await import('../knowledge/adapter')
      if (!live()) return
      const data = await readFindings(createKnowledgeService(connection), input.items, input.goal,
        member, date, input.prior, token.signal)
      if (!live()) return
      if (data.incomplete && !data.count) { fail(); return }
      if (ready) {
        // 명단이나 입력이 바뀌는 동안 늦게 온 응답으로 초안을 덮지 않는다.
        if (data.incomplete || JSON.stringify(input.data) !== JSON.stringify(data)) {
          setState({ ...input, data: undefined, loading: false, selection: [], issue: changed })
          return
        }
        setState({ ...input, loading: false })
        if (latest.current === session && current.current.editable) ready(data)
        return
      }
      const options = optionsFor(data.rows)
      const known = new Set(optionsFor(input.data?.rows ?? []).map(rowId))
      const selection = options.filter(row => known.has(rowId(row)) ? input.selection.includes(rowId(row)) : row.required).map(rowId)
      setState({ ...input, data, loading: false, selection })
    } catch {
      if (live()) fail()
    } finally {
      window.clearTimeout(timer)
      if (flight.current === token) flight.current = undefined
    }
  }

  function load(plan: SavedWorkspacePlan, items: SearchItem[], more: boolean) {
    if (!permitted || !plan.instanceId || plan.instanceId !== saved?.instanceId || !plan.plan.goal ||
        latest.current.workspacePlan !== plan || !mounted.current || current.current.scope !== scope) return
    flight.current?.abort()
    setState(undefined)
    if (!items.length) return
    const prior = wantsEarlierEvidence(plan.plan.prompt)
    void read({ scope, id: plan.instanceId, goal: plan.plan.goal, items: items.slice(0, evidenceBatchSize),
      remaining: items.slice(evidenceBatchSize, evidenceLimit),
      prior, more: more || items.length > evidenceLimit, selection: [] })
  }
  const options = optionsFor(batch?.data?.rows ?? [])
  const original = saved && batch ? replayWorkspacePlan(saved) : undefined
  const collection = original?.kind === 'plan' && original.goal === batch?.goal
    ? original.steps.find(step => step.command.kind === 'collectionDraft')?.command : undefined
  const due = collection?.kind === 'collectionDraft' ? collection.firstTurn?.dueDate : undefined
  const preview = eventText(batch?.goal ?? '', options, batch?.selection ?? [], due)
  const target = (kind: EventChannel) => permitted && saved ? eventTarget(saved, kind, date, dialogueScope, actions) : undefined
  function propose(kind: EventChannel) {
    if (!editable || !saved || latest.current !== session) return
    if (flight.current || batch?.loading) { feedback('학교 자료를 확인 중입니다. 잠시만 기다려 주세요.'); return }
    if (!batch?.data || batch.data.incomplete) { feedback('준비안에서 학교 자료부터 다시 확인해 주세요.'); return }
    const resolved = target(kind)
    if (!resolved) { feedback('이미 진행했거나 지금 열 수 없는 업무입니다. 업무 현황을 확인해 주세요.'); return }
    const draft = eventCommand(resolved.command, preview)
    if (!draft) { feedback(kind === 'messageDraft' ? '안내할 항목을 선택해 주세요.' : '수합할 제출 서류를 선택해 주세요.'); return }
    void read(batch, () => {
      if (!eventTarget(resolved.saved, kind, date, dialogueScope, current.current.actions)) return
      start({ ...session, prompt: '', workspacePlan: resolved.saved, draftDialogue: {
        scope: dialogueScope, basisDate: date, selected: [], dueDate: draft.firstTurn?.dueDate, command: draft,
      } })
    })
  }
  // 카드·단계 번호·연속 준비에서 같은 선택을 사용한다. 원본 확인 중에는 빈 초안으로 우회하지 않는다.
  function fromEvidence(kind: EventChannel) {
    if (!batch || (!options.length && !batch.data?.rows.length && !batch.loading && !batch.issue && !batch.data?.incomplete)) return false
    propose(kind)
    return true
  }
  return { batch, options, preview, load, propose, fromEvidence,
    message: Boolean(target('messageDraft')), collection: Boolean(target('collectionDraft')),
    disabled: !editable || Boolean(session.prompt.trim() || batch?.loading),
    retry: () => { if (batch && editable && !batch.loading) void read(batch) },
    compareNext: () => {
      if (!batch || !editable || batch.loading || !batch.remaining.length || batch.data?.incomplete) return
      void read({ ...batch, items: [...batch.items, ...batch.remaining.slice(0, evidenceBatchSize)],
        remaining: batch.remaining.slice(evidenceBatchSize) })
    },
    earlier: () => { if (batch && editable && !batch.loading && !batch.prior) void read({ ...batch, prior: true }) },
    toggle: (key: string) => {
      if (!batch || !editable || batch.loading || !options.some(row => rowId(row) === key)) return
      const selection = batch.selection.includes(key) ? batch.selection.filter(id => id !== key) : [...batch.selection, key]
      setState({ ...batch, selection })
    },
  }
}
