import type { Membership } from '../contracts'
import type { KnowledgeService } from '../knowledge/adapter'
import type { KnowledgeRevision } from '../knowledge/contracts'
import type { SearchItem } from '../search/contracts'
import { validCollectionComposeText } from '../collections/compose-text'
import { eventEvidence, type EventEvidence } from './event-evidence'
import { assistantRequestEnding } from './request-expression'
import type { AssistantWorkspaceActions } from './workspace-model'
import type { SavedWorkspacePlan } from './plan-control'
import { prepareSequenceStep } from './plan-sequence'
import { appendGoalDraft } from './workspace-plan'
import type { DirectDraftCommand } from './draft-commands'
import { validWorkspaceText } from './workspace-commands'

export type EventChannel = DirectDraftCommand['kind']
type Reader = Pick<KnowledgeService, 'get' | 'history'>
export interface EvidenceRow extends EventEvidence { title: string; locator: string }
export interface Findings {
  rows: EvidenceRow[]
  count: number
  incomplete: boolean
  prior: boolean
}
const continueDraft = new RegExp('^(?:이걸로|이내용으로|선택한(?:항목|서류|내용)으?로|이자료로|확인한(?:항목|서류)으?로)' +
  '(안내문|안내메시지|메시지|자료수합|수합)(?:초안)?(?:을|를|도)?(?:준비해|만들어|작성해|써)' + assistantRequestEnding + '[.!?。！？]*$')

export function eventFollowup(text: string): EventChannel | undefined {
  const match = continueDraft.exec(text.replace(/[ \t]/g, ''))
  if (match) return match[1].endsWith('수합') ? 'collectionDraft' : 'messageDraft'
}

// 여섯 문서씩 추가하고 원본 재조회도 검색 결과의 최대 범위로 제한한다.
export const evidenceBatchSize = 6
export const evidenceLimit = 20
// 인용을 제외한 본문은 이 함수 밖이나 대화 보관소로 복사하지 않는다.
export async function readFindings(reader: Reader, items: readonly SearchItem[], goal: string, member: Membership,
  date: string, prior: boolean, signal: AbortSignal): Promise<Findings> {
  const matches = items.filter(item => item?.kind === 'knowledge' && Number.isSafeInteger(item.version) && item.version! > 0)
  const input = matches.slice(0, evidenceLimit)
  const documents: KnowledgeRevision[] = []
  let incomplete = input.length !== items.length
  const seen = new Set<string>()
  function accept(value: KnowledgeRevision, id: string, version: number, current: boolean) {
    const { source } = value
    if (source.schoolId !== member.schoolId || source.id !== id || source.version !== version ||
        value.isCurrent !== current || seen.has(id + ':' + version)) throw Error()
    seen.add(id + ':' + version)
    if (source.status === 'published' && source.effectiveFrom <= date) documents.push(value)
  }
  for (let i = 0; i < input.length; i += 3) {
    if (signal.aborted) throw Error()
    const batch = await Promise.allSettled(input.slice(i, i + 3).map(async ({ id, version }) => {
      const current = await reader.get(member.id, id, version!)
      accept(current, id, version!, true)
      if (!prior || signal.aborted || version! <= 1) return
      const page = await reader.history(member.id, id, version!)
      const former = page.items.find(row => row.status === 'published' && !row.isCurrent && row.version < version!)
      if (!former && page.nextBeforeVersion !== null) incomplete = true
      if (former && !signal.aborted) accept(await reader.get(member.id, id, former.version), id, former.version, false)
    }))
    if (batch.some(item => item.status === 'rejected')) incomplete = true
  }
  if (signal.aborted) throw Error()
  documents.sort((a, b) => input.findIndex(item => item.id === a.source.id) - input.findIndex(item => item.id === b.source.id)
    || b.source.version - a.source.version)
  const rows = eventEvidence(goal, documents, member, date).map(entry => {
    const { source } = documents.find(doc => doc.source.id === entry.sourceId && doc.source.version === entry.version)!
    return { ...entry, title: source.title, locator: source.locator }
  })
  return { rows, count: documents.length, incomplete, prior }
}

export const rowId = (item: EventEvidence) => item.kind + ':' + item.label.replace(/\s/g, '')
export function optionsFor(rows: readonly EventEvidence[]) {
  const unique = new Map<string, EventEvidence>()
  const blocked = new Set(rows.filter(row => row.status === 'review' || row.difference).map(rowId))
  for (const row of rows) {
    if (row.status !== 'current' || blocked.has(rowId(row))) continue
    const existing = unique.get(rowId(row))
    if (!existing || row.required && !existing.required) unique.set(rowId(row), row)
  }
  return Array.from(unique.values())
}

export function eventTarget(saved: SavedWorkspacePlan, kind: EventChannel, date: string, scope: string,
  actions?: AssistantWorkspaceActions) {
  if (!saved.plan?.goal || !actions?.findDraftPeople || !actions.prepareDraft ||
      !Array.isArray(actions.availablePages) || !actions.availablePages.includes('knowledge') ||
      !Array.isArray(actions.availableSearchKinds) || !actions.availableSearchKinds.includes('knowledge')) return
  const plan = saved.plan.steps.some(step => step.command.kind === kind) ? saved.plan : appendGoalDraft(saved.plan, kind)
  const step = plan?.steps.find(step => step.command.kind === kind)
  if (!plan || !step) return
  const updated = { ...saved, plan, selectedId: step.id }
  const prepared = prepareSequenceStep(updated, scope, date, actions, step.id)
  const command = prepared?.step.command
  if (command?.kind === kind) return { saved: updated, command }
}

// 본문에서 새 지시·교사·기한을 해석하지 않는다. 확인한 항목명만 사용하고 지참 물품은 수합에서 제외한다.
export function eventText(goal: string, rows: readonly EventEvidence[], selection: readonly string[], due?: string) {
  const selected = optionsFor(rows).filter(item => selection.includes(rowId(item)))
  const labels = (kind: EventEvidence['kind']) => selected.filter(item => item.kind === kind).map(item => item.label)
  const files = labels('submit'), materials = labels('bring')
  const request = files.length ? '제출 서류 · ' + files.join(', ') : ''
  const message = [goal + ' 준비 안내입니다.', request, materials.length && '준비물 · ' + materials.join(', '),
    files.length ? (due ? due + '까지 ' : '') + '서류를 제출해 주세요.' : '준비물을 챙겨 주세요.'].filter(Boolean).join('\n')
  const instructions = goal + '에 필요한 서류를 제출해 주세요.\n' + files.map(label => '• ' + label).join('\n')
  return {
    message: selected.length && validWorkspaceText(message) ? message : '',
    instructions: files.length && validCollectionComposeText(goal + ' 자료', instructions) ? instructions : '',
  }
}

export function eventCommand(command: DirectDraftCommand, text: ReturnType<typeof eventText>): DirectDraftCommand | undefined {
  if (command.kind === 'messageDraft' && text.message)
    return { ...command, body: text.message, firstTurn: { names: [] } }
  if (command.kind === 'collectionDraft' && text.instructions)
    return { ...command, instructions: text.instructions, firstTurn: { names: [], dueDate: command.firstTurn?.dueDate } }
}
