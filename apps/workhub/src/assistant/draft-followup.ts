import { SEARCH_LIMITS } from '../search/limits'
import type { Recipient } from '../messaging/contracts'
import type { DirectDraftCommand } from './draft-commands'
import { draftDateWords, resolveDraftDate } from './draft-date'
import { validWorkspaceText } from './workspace-commands'
import { parseDraftRevision, revisionDate } from './draft-revision'
import { assistantRequestEnding, favorEnding, previousPeople } from './request-expression'
import { validCollectionComposeText } from '../collections/compose-text'

export interface DraftPerson {
  memberId: string
  displayName: string
  detail?: string
  showIdentity?: boolean
  recipient?: Recipient
}

export interface DraftFollowup {
  command: DirectDraftCommand
  selected: DraftPerson[]
  pendingNames?: string[]
  replaceSelection?: boolean
  dueDate?: string
  scope: string
  basisDate: string
}

export interface DraftPeople {
  query: string
  items: DraftPerson[]
  hasMore?: boolean
}

export type DraftEditField = 'body' | 'title' | 'instructions' | 'dueDate'

// 기존 대화의 콜론 문법으로 원문을 불러온다. 본문 안의 명령이나 날짜는 값으로만 취급한다.
export function draftEditChoices({ command, dueDate }: DraftFollowup) {
  function choice(field: DraftEditField, label: string, value: string) {
    const prefix = label + ': '
    return { field, label: label + (value ? ' 수정' : ' 입력'), prompt: prefix + value, start: prefix.length }
  }
  if (command.kind === 'messageDraft') return [choice('body', '본문', command.body)]
  const items = [choice('title', '제목', command.title)]
  if (command.title) items.push(choice('instructions', '안내', command.instructions))
  if (dueDate) items.push(choice('dueDate', '기한', dueDate))
  return items
}

// 조회한 후보 한 명만 추가한다. 다음 이름이나 교체 요청이 있으면 이전 후보는 다시 쓰지 않는다.
export function selectDraftCandidate(draft: DraftFollowup, people: DraftPeople & { limit: number }, person: DraftPerson) {
  if (!Array.isArray(people.items) || !people.items.includes(person) || !Number.isSafeInteger(people.limit) || people.limit < 1)
    return { error: '교사 목록을 다시 확인해 주세요.' } as const
  const selected = draft.replaceSelection ? [] : draft.selected
  if (selected.some(item => item.memberId === person.memberId)) return { error: '이미 선택한 교사입니다.' } as const
  if (selected.length >= people.limit) return { error: `교사는 최대 ${people.limit}명까지 선택할 수 있습니다.` } as const
  const next = { ...draft, selected: [...selected, person], pendingNames: draft.pendingNames?.slice(1), replaceSelection: undefined }
  const canAdd = !draft.replaceSelection && !next.pendingNames?.length && next.selected.length < people.limit &&
    people.items.some(item => !next.selected.some(chosen => chosen.memberId === item.memberId))
  return { next, canAdd } as const
}

type DraftReply =
  | { kind: 'fields'; query?: string; dueDate?: string }
  | { kind: 'clarify'; message: string }
  | { kind: 'cancel' }

const explain = (message: string): DraftReply => ({ kind: 'clarify', message })
const dateHint = '제출 기한을 날짜 하나로 적어 주세요. 예: 11월 18일 수요일, 11/18, 18일, 내일.'
const nameHint = '대상 교사의 이름을 한 분씩 적고 검색 결과에서 선택해 주세요.'
const dueLabel = /^(?:제출\s*기한|기한|마감(?:일|날짜)?)\s*(?:은|는|[:：])?\s*/
const personLabel = /^(?:받는\s*사람|수신자|제출\s*대상|대상(?:자)?)\s*(?:은|는|에(?:는|도)?|[:：])?\s*/
const deadlineEnd = new RegExp('^(?:까지)?(?:(?:으로|로)(?:\\s*(?:(?:바꿔|변경해|수정해|정해|해)\\s*' +
  assistantRequestEnding + '|' + favorEnding + '))?|에)?(?:입니다|예요|이에요|이야|이요|요)?(?=$|[\\s,，])')
const dateResidue = /[0-9][/.:-]|\d+\s*(?:일|월|년|시|분)|내일모레|글피|올해|내년|내후년|작년|이번\s*주|다음\s*주|(?:지난|다음|이번)\s*달|오전|오후|자정/
const unsafeAction = /[?？;；“”‘’"`]|보내\s*줘|(?:전송|발송|공개|게시|저장|작성|취소|삭제|열어)\s*(?:해|하|줘)|하지\s*마|말고|아니라/
const broadGroup = /(?:^|\s)(?:전원|모두|전체|모든\s*교사|전\s*교사|아무나|누구나)(?:$|\s|에게|한테|께)/
const keepSelection = /^(?:은|는|을|를)?\s*그대로(?:\s*두고)?(?:\s*[,，]\s*|\s+|$)/

// 제목 질문에는 원문을 우선한다. 기한으로 표시한 잘못된 날짜는 제목에 넣지 않고 다시 묻는다.
export function isDeadlineReplyWhileNaming(reply: string, parsed: DraftReply): boolean {
  const text = reply.trim()
  const labelled = /^(?:제출\s*기한|기한|마감(?:일|날짜)?)\s*(?:은|는|[:：])/.test(text)
  if (parsed.kind === 'clarify') return labelled
  if (parsed.kind !== 'fields' || !parsed.dueDate) return false
  if (parsed.query) return labelled && /[,，]\s*(?:제출\s*대상|대상(?:자)?)\s*(?:은|는|[:：])/.test(text)
  return dueLabel.test(text) || /까지(?:요)?[.!。！]*$/.test(text)
}

// 명시된 접수 기한과 검색어만 읽는다. 검색 결과 하나도 사람의 선택 전에는 수신자가 되지 않는다.
export function parseDraftReply(draft: DraftFollowup, reply: string): DraftReply {
  if (typeof reply !== 'string' || !validWorkspaceText(reply)) return explain('입력한 글자와 길이를 확인해 주세요.')
  const text = reply.trim().replace(/[.!。！]+$/, '').trim()
  if (/^(?:취소|그만|(?:메시지|수합|초안|대화)(?:\s*초안)?\s*취소(?:해\s*(?:줘|주세요))?)$/.test(text)) return { kind: 'cancel' }
  if (!text || unsafeAction.test(text) || broadGroup.test(text) || /아니(?:야|에요|요)|아님|않(?:아|을)/.test(text))
    return explain('교사 이름이나 수합 기한을 입력해 주세요. 전송·저장·공개는 작성 화면에서 확인합니다.')

  const dates = [...text.matchAll(draftDateWords)]
  if (dates.length > 1) return explain(dateHint)
  let remainder = text, dueDate: string | undefined
  if (dates.length) {
    if (draft.command.kind !== 'collectionDraft') return explain('메시지를 받을 교사의 이름을 적어 주세요.')
    const found = dates[0], date = resolveDraftDate(found[0], draft.basisDate)
    if (!date || date < draft.basisDate) return explain('제출 기한은 오늘 이후의 실제 날짜여야 하며, 적은 요일도 날짜와 같아야 합니다.')
    dueDate = date
    const before = text.slice(0, found.index).replace(/(?:제출\s*기한|기한|마감(?:일|날짜)?)\s*(?:은|는|[:：])?\s*$/, '')
    const after = text.slice(found.index + found[0].length).trimStart().replace(deadlineEnd, '')
    remainder = (before + ' ' + after).trim().replace(/^[,，\s]+|[,，\s]+$/g, '')
  }
  if (dueLabel.test(remainder) || dateResidue.test(remainder)) return explain(dateHint)
  if (!remainder && dueDate) return { kind: 'fields', dueDate }
  const who = remainder.replace(personLabel, '').trim()
  if (previousPeople.test(who)) return explain(nameHint)
  const query = who.replace(/(?:입니다|이에요|예요|이야|야)$/, '').trim()
    .replace(/\s*(?:추가해|찾아)\s*(?:줘|주세요)$/, '')
    .replace(/(?:에게|한테|께)(?:요)?$/, '')
    .replace(/\s*(?:선생님|교사)(?:도|으로|으로요|이요|요)?$/, '').trim()
  if (!query || [...query].length > SEARCH_LIMITS.queryChars || !/^[\p{L}\p{N}][\p{L}\p{N} .·'-]*$/u.test(query) ||
      /(?:선생님|에게|한테|추가해|(?:^|\s)도\s|해줘|해\s*주세요|주세요|그리고|바꿔|바꾸|수정해|변경해|빼고|제외|(?:\S[와과랑])\s)/.test(query)) return explain(nameHint)
  return { kind: 'fields', query, ...(dueDate ? { dueDate } : {}) }
}

const addEnd = new RegExp('(?:추가|포함)(?:해\\s*' + assistantRequestEnding + ')?[.!?。！？]*$')
const teacher = /(?:선생님|부장님|쌤|교사)(?:도|을|를)?$/
const nonPerson = /^(?:본문|내용|안내(?:문)?|제목|기한|마감|제출\s*기한)(?:만|은|는|을|를|[:：]|\s)/

// 수신자 '추가'는 교체가 아니다. 명시한 이름을 차례로 검색하되 한 명씩 직접 고른다.
// 본문·제목을 묻는 동안은 대상 표시 없이 입력한 내용을 교사 이름으로 해석하지 않는다.
function additionalTeachers(draft: DraftFollowup, text: string): string[] | undefined {
  if (nonPerson.test(text)) return
  const named = personLabel.test(text)
  const content = draft.command.kind === 'messageDraft' ? draft.command.body : draft.command.title
  if (!named && !content) return
  const value = text.replace(personLabel, '').trim()
  const ending = addEnd.exec(value)
  if (named && !ending && /추가|포함/.test(value)) return []
  if (!ending && !/(?:선생님|부장님|쌤|교사)도[.!。！]*$/.test(value)) return
  const list = (ending ? value.slice(0, ending.index) : value.replace(/[.!。！]+$/, '')).trim()
  if (!named && !teacher.test(list)) return
  if (draft.replaceSelection || unsafeAction.test(list) || /전체|모두|모든|전원|전\s*(?:교사|선생님)|교직원|담임들|선생님들|누구나|아무나|제외|빼고|대신|하지|으면|라면/.test(list)) return []
  const queries: string[] = []
  for (const part of list.split(/[,，、]|(?:과|와|하고|랑)\s+|\s+(?:및|그리고)\s+/)) {
    const name = part.trim().replace(teacher, '').trim()
    if (!/^[\p{L}\p{N}_-]+$/u.test(name)) return []
    const candidate = parseDraftReply(draft, name)
    if (candidate.kind !== 'fields' || candidate.query !== name || candidate.dueDate) return []
    queries.push(name)
  }
  return queries
}

// 제목·본문·기한만 고칠 때 선택된 교사는 보존한다. 대상 교체는 새 후보를 직접 고른 뒤 적용한다.
export function reviseDraftFollowup(draft: DraftFollowup, reply: string):
  {kind: 'revised'; draft: DraftFollowup; query?: string} | {kind: 'clarify'; message: string} | null {
  if (typeof reply !== 'string' || !validWorkspaceText(reply)) return {kind: 'clarify', message: '입력한 글자와 길이를 확인해 주세요.'}
  reply = reply.trim()
  // ‘그 선생님들’은 이 초안에서 직접 고른 명단으로만 한정한다. 보류 중인 후보를 대신 고르지 않는다.
  const people = previousPeople.exec(reply)
  if (people) {
    if (!draft.selected.length || draft.pendingNames?.length || draft.replaceSelection)
      return {kind: 'clarify', message: '이 초안에 넣을 교사를 먼저 선택해 주세요.'}
    const rest = reply.slice(people[0].length).replace(/[.!。！]+$/, '').trim()
    const keep = keepSelection.exec(rest)
    if (!rest || keep?.[0] === rest) return {kind: 'revised', draft}
    if (!keep || draft.command.kind !== 'collectionDraft' || !dueLabel.test(rest.slice(keep[0].length)))
      return {kind: 'clarify', message: '선택한 교사는 그대로 두었습니다. 바꿀 항목만 적어 주세요.'}
    reply = rest.slice(keep[0].length)
  }
  // 기존의 “기한은 내일까지, 대상은 …” 답은 두 항목을 명시적으로 보완한다.
  if (!people && /^(?:제출\s*기한|기한|마감|수신자|받는\s*사람|제출\s*대상|대상)/.test(reply)) {
    const combined = parseDraftReply(draft, reply)
    if (combined.kind === 'fields' && combined.query && combined.dueDate) return null
  }
  const additions = additionalTeachers(draft, reply)
  if (additions) {
    if (!additions.length) return {kind: 'clarify', message: draft.replaceSelection
      ? '먼저 교체할 교사를 선택하거나 건너뛰어 주세요.' : nameHint}
    const pendingNames = [...new Set([...additions, ...(draft.pendingNames ?? [])])]
    return {kind: 'revised', draft: {...draft, pendingNames}, query: pendingNames[0]}
  }
  const change = parseDraftRevision(reply, draft.command.kind === 'messageDraft' ? 'message' : 'collection')
  if (people && (change.kind !== 'patch' || change.field !== 'dueDate')) return {kind: 'clarify', message: dateHint}
  if (change.kind === 'none') return null
  if (change.kind === 'clarify') return change
  const { field, value } = change, next = { ...draft }
  if (field === 'people') {
    const candidate = parseDraftReply(draft, value)
    if (candidate.kind !== 'fields' || !candidate.query || candidate.dueDate)
      return {kind: 'clarify', message: '새 대상 교사 이름을 한 분씩 적어 주세요. 기존 선택은 새 후보를 고를 때까지 유지합니다.'}
    return {kind: 'revised', draft: {...draft, pendingNames: [candidate.query], replaceSelection: true}, query: candidate.query}
  }
  if (field === 'dueDate') {
    if (/^다음\s*주(?:까지|로)?[.!?。！？]*$/.test(value))
      return {kind: 'clarify', message: '다음 주 무슨 요일인가요? 예) 기한만 다음 주 금요일로'}
    const date = revisionDate(value, draft.basisDate)
    if (!date || date < draft.basisDate) return {kind: 'clarify', message: '제출 기한에는 오늘 이후의 날짜 하나를 적어 주세요. 기존 내용은 유지했습니다.'}
    next.dueDate = date
  } else if (draft.command.kind === 'messageDraft' && field === 'body') {
    if (!value.trim()) return {kind: 'clarify', message: '메시지 본문은 비울 수 없습니다. 기존 본문은 유지했습니다.'}
    next.command = {...draft.command, body: value}
  } else if (draft.command.kind === 'collectionDraft' && (field === 'title' || field === 'instructions')) {
    const command = {...draft.command, [field]: value}
    if (!validCollectionComposeText(command.title, command.instructions))
      return {kind: 'clarify', message: '수합 제목·안내의 문자와 길이를 확인해 주세요. 기존 내용은 유지했습니다.'}
    next.command = command
  } else return {kind: 'clarify', message: '현재 초안의 수정 항목을 확인해 주세요.'}
  return {kind: 'revised', draft: next}
}
