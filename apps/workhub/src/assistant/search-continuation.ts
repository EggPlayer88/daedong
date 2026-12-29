import { SEARCH_KINDS, type SearchItem, type SearchKind } from '../search/contracts'
import { SEARCH_LIMITS } from '../search/limits'
import { ambiguousWritingRequest, assistantDataPrefix, assistantRequestEnding, requestText } from './request-expression'
import { sensitiveSchoolQuery, validWorkspaceText, type WorkspaceCommand } from './workspace-commands'
import type { AssistantWorkspaceSearchResult } from './workspace-model'

type SearchTurn = Extract<WorkspaceCommand, { kind: 'search' | 'clarify' }> |
  { kind: 'openResult'; number: number; item: SearchItem }

const ordinals = ['첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열']
const open = new RegExp('^(?:(?:아까|방금)\\s*(?:찾은\\s*)?)?(?:(?:검색\\s*)?결과(?:\\s*중(?:에서)?)?|그\\s*중(?:에서)?|이\\s*중(?:에서)?)?\\s*' +
  '(?:(\\d+)\\s*번(?:째)?|(' + ordinals.join('|') + ')\\s*번째|그거|그것|이거|이것)' +
  '\\s*(?:자료|결과|항목|거|것)?(?:을|를)?\\s*(?:다시\\s*)?(?:좀\\s*)?(?:열어|보여)\\s*' + assistantRequestEnding + '$')
const change = new RegExp('^검색어(?:만|를|는)?\\s*(\\S.*?)\\s*(?:으로|로)\\s*(?:바꿔|변경해)\\s*' + assistantRequestEnding + '$')
const again = new RegExp('^(?:검색어(?:만|를|는)?\\s*)?(\\S.*?)\\s*(?:으로|로)\\s*다시\\s*(?:찾아(?:봐)?|검색해)\\s*' + assistantRequestEnding + '$')
const clarify = (message: string): SearchTurn => ({ kind: 'clarify', message })

// 잘못된 행을 건너뛰어 표시 번호와 실제로 열릴 원문이 달라지지 않도록 같은 기준으로 확인한다.
export function displayableSearch(result: AssistantWorkspaceSearchResult | undefined): result is AssistantWorkspaceSearchResult {
  return typeof result?.hasMore === 'boolean' && Array.isArray(result.items) && result.items.every(item => typeof item?.id === 'string' && item.id &&
    SEARCH_KINDS.includes(item.kind) && typeof item.title === 'string' && typeof item.description === 'string' &&
    typeof item.meta === 'string') && Array.isArray(result.coverage) && result.coverage.every(value => typeof value === 'string')
}

// 원문·제목은 명령이나 다음 검색어로 사용하지 않는다. 화면에 표시한 순서의 객체를 그대로 열어 판과 위치를 보존한다.
export function continueSearch(prompt: string, result: AssistantWorkspaceSearchResult | undefined,
  source: SearchKind | undefined, choosingTask = false): SearchTurn | undefined {
  if (typeof prompt !== 'string' || !validWorkspaceText(prompt)) return
  const text = requestText(prompt).replace(/^(?:그럼|그러면)\s+/, '').replace(/[.!?。！？]+$/, '').trim()
  if (assistantDataPrefix.test(text) || /[\r\n]/.test(text)) return
  const selected = open.exec(text)
  const replacement = selected ? null : change.exec(text) ?? (text.includes('에서') ? null : again.exec(text))
  if (!selected && !replacement) return
  if (choosingTask) return clarify('변경할 할 일은 목록에서 직접 선택해 주세요.')
  if (!source || !SEARCH_KINDS.includes(source) || source === 'menu' || result !== undefined && !displayableSearch(result))
    return clarify('먼저 한 곳에서 자료를 찾아 주세요. 예) 문서함에서 행사 찾아줘')
  if (selected) {
    // 조회 실패 뒤에는 범위만 남긴다. 검색어 교체는 허용하되 이전 번호로 원본을 열지 않는다.
    if (!result) return clarify('검색을 다시 마친 뒤 열 자료를 골라 주세요.')
    const items = result.items
    if (!items.length) return clarify('열 수 있는 검색 결과가 없습니다. 검색어를 바꿔 주세요.')
    if (!selected[1] && !selected[2] && (items.length !== 1 || result.hasMore !== false))
      return clarify('열 자료의 번호를 알려 주세요. 예) 1번 열어줘')
    const number = selected[1] ? Number(selected[1]) : selected[2] ? ordinals.indexOf(selected[2]) + 1 : 1
    const item = items[number - 1]
    if (!Number.isSafeInteger(number) || number < 1 || number > items.length || item?.kind !== source || !item.id)
      return clarify('화면에 표시된 검색 결과에서 번호를 골라 주세요.')
    return { kind: 'openResult', number, item }
  }

  // 범위 전환, 조건, 여러 요청을 검색어에 섞지 않는다. 새 검색어는 사용자가 직접 쓴 한 구절만 받는다.
  const raw = replacement![1].trim()
  const quoted = /^(?:"([^"]+)"|“([^”]+)”|'([^']+)'|‘([^’]+)’)$/u.exec(raw)
  const query = quoted ? quoted.slice(1).find(Boolean)!.trim() : raw
  if (!query || Array.from(query).length > SEARCH_LIMITS.queryChars || sensitiveSchoolQuery.test(query) ||
      !text.startsWith('검색어') && !quoted && /^(?:전체|학교\s*자료(?:실)?|자료실|문서함|메시지|메신저|다른\s*자료)$/.test(query) ||
      !quoted && (ambiguousWritingRequest(text) || /["'“”‘’;,，；]|에서|말고|주고|아니라|그리고|다른\s*곳|^(?:그걸|이걸|그거|이거)$/.test(query)))
    return clarify('개인 정보나 조건 없이 새 검색어만 적어 주세요. 예) 검색어를 “연수”로 바꿔줘')
  return { kind: 'search', query, kinds: [source] }
}
