import type { PageId } from '../modules'
import { unavailableWorkspaceCommand } from './workspace-availability'
import { parseWorkspaceCommand } from './workspace-commands'
import type { AssistantWorkspaceActions } from './workspace-model'

interface PageAction {
  label: string
  prompt: string
  select?: string
}

const overview = { label: '오늘 업무 보기', prompt: '오늘 업무 요약해줘' }
const message = { label: '메시지 초안 시작', prompt: '메시지 초안 작성해줘' }
const handover = { label: '인수인계 문서 열기', prompt: '인수인계 매뉴얼 준비해줘' }
function search(scope: string, select: string): PageAction {
  return { label: `${scope} 검색어 입력`, prompt: `${scope}에서 ${select} 찾아줘`, select }
}

// 화면 종류만 사용한다. 실제 제목·검색어·대상·선택 항목은 읽지 않는다.
const suggestions: Partial<Record<PageId, PageAction[]>> = {
  assistant: [
    { label: '미리 준비할 일', prompt: '미리 준비할 일 보여줘' },
    { label: '수합 진행률', prompt: '수합 진행률 보여줘' },
    { label: '지난 업무 활용', prompt: '지난 업무 다시 준비해줘' },
  ],
  home: [overview, { label: '내일 수업 보기', prompt: '내일 내 시간표 알려줘' }],
  tasks: [overview, search('할 일', '제출 자료')],
  calendar: [{ label: '일정 초안 입력', prompt: '내일 회의 일정 잡아줘', select: '내일 회의' }, search('일정', '회의')],
  messages: [message, search('메시지', '회의')],
  collections: [{ label: '수합 요청 시작', prompt: '수합 요청해줘' }, search('수합', '계획서')],
  cooperation: [message, search('협업', '행사')],
  knowledge: [search('학교 자료', '복무')],
  documents: [handover, search('문서함', '인수인계')],
  timetable: [{ label: '오늘 수업 보기', prompt: '오늘 내 시간표 알려줘' },
    { label: '교환 요청 입력', prompt: '내일 3교시 수업 교환해줘', select: '내일 3교시' }],
  students: [{ label: '관찰 기록 열기', prompt: '관찰 기록 준비해줘' }, search('수업', '과학')],
  schoolAdmin: [{ label: '업무 인계 열기', prompt: '업무 인계 준비해줘' }, handover],
}

// 기존 무료 명령으로 해석되고 열려 있는 업무만 남긴다. 문장 예시는 선택 구간을 고친 뒤 별도로 요청한다.
export function assistantPageActions(actions: AssistantWorkspaceActions | undefined, date: string) {
  const page = actions?.currentPage, pages = actions?.availablePages, kinds = actions?.availableSearchKinds
  if (!page || !Object.hasOwn(suggestions, page) || !Array.isArray(pages) || !pages.includes(page)) return []
  return suggestions[page]!.filter(({ prompt, select }) => {
    const command = parseWorkspaceCommand(prompt, date)
    if (command?.kind === 'search' && !Array.isArray(kinds)) return false
    if (!command || unavailableWorkspaceCommand(command, actions)) return false
    switch (command.kind) {
      case 'daily': return typeof actions.daily === 'function'
      case 'specialist': return typeof actions.specialist === 'function'
      case 'messageDraft':
      case 'collectionDraft':
        return pages.includes(command.kind === 'messageDraft' ? 'messages' : 'collections') &&
          typeof actions.prepareDraft === 'function' && typeof actions.findDraftPeople === 'function' &&
          command.firstTurn?.names.length === 0
      case 'calendar': return Boolean(select) && typeof actions.calendar === 'function'
      case 'search':
        return Boolean(select) && typeof actions.search === 'function' && typeof actions.open === 'function' &&
          command.kinds.every(kind => kinds!.includes(kind))
      default: return false
    }
  })
}
