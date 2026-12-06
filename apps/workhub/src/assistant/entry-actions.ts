import type { PageId } from '../modules'
import type { AssistantWorkspaceActions } from './workspace-model'

export interface AssistantEntryAction {
  page: PageId
  label: string
  prompt: string
}

// 현재 열린 업무의 입구만 제안한다. 클릭은 입력을 채우며 조회·유료 호출·저장을 실행하지 않는다.
export function assistantEntryActions(actions?: AssistantWorkspaceActions): AssistantEntryAction[] {
  if (!actions?.availablePages) return []
  const entries: AssistantEntryAction[] = []
  if (actions.specialist && actions.availablePages.includes('timetable'))
    entries.push({ page: 'timetable', label: '시간표 바꾸기', prompt: '시간표 교환 요청 준비해줘' })
  if (actions.prepareDraft && actions.availablePages.includes('collections'))
    entries.push({ page: 'collections', label: '자료 수합하기', prompt: '수합 요청해줘' })
  if (actions.prepareDraft && actions.availablePages.includes('messages'))
    entries.push({ page: 'messages', label: '메시지 쓰기', prompt: '메시지 초안 작성해줘' })
  if (actions.availablePages.includes('knowledge') && actions.availableSearchKinds?.includes('knowledge'))
    entries.push({ page: 'knowledge', label: '학교 규정 찾기', prompt: '학교 자료에서 복무 찾아줘' })
  if (actions.specialist && actions.availablePages.includes('documents'))
    entries.push({ page: 'documents', label: '인수인계 정리', prompt: '인수인계 매뉴얼 준비해줘' })
  return entries
}
