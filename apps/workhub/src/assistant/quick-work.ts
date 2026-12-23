import type { PageId } from '../modules'
import type { AssistantWorkspaceActions } from './workspace-model'
import { parseWorkspaceCommand, type WorkspaceCommand } from './workspace-commands'
import { draftDateWords } from './draft-date'
import { sequenceTaskInput } from './plan-task-input'
import { taskWithDetails, taskDetailSignal } from './quick-task-details'

type Topic = 'tasks' | 'calendar' | 'messages' | 'collections' | 'timetable'
interface StartChoice {
  label: string
  page: Topic
  example?: { prompt: string; select: string }
  draftPrompt?: string
  dailyPrompt?: string
}

const topics = new Map<string, Topic>([
  ['메신저', 'messages'], ['메시지', 'messages'], ['쪽지', 'messages'],
  ['수합', 'collections'], ['자료수합', 'collections'], ['문서수합', 'collections'],
  ['일정', 'calendar'], ['학교일정', 'calendar'], ['할일', 'tasks'], ['내할일', 'tasks'],
  ['시간표', 'timetable'], ['내시간표', 'timetable'],
])

// 업무명 외 구체적인 내용이 있으면 짧은 선택지로 대체하지 않는다.
export function helpTopic(prompt: string): Topic | undefined {
  if (typeof prompt !== 'string' || prompt.length > 80 || /[\r\n]/.test(prompt.trim())) return
  const text = prompt.trim().replace(/[ \t]+/g, '').replace(/[.!?。！？]+$/u, '')
  const match = text.match(/^(?:비서야,?|혹시)?([가-힣]+?)(?:을|를|관련해서|관련)?(?:좀|한번)?(?:도와(?:줘|주세요|줄래요?|줄수있어|주실수있(?:나요|을까요))|부탁(?:해|해요|드려요)|어디서해요|어디서하지|어디서시작해요)$/)
  return match ? topics.get(match[1]) : undefined
}

const choices: Record<Topic, readonly StartChoice[]> = {
  messages: [
    { label: '메시지 쓰기', page: 'messages', draftPrompt: '메시지 초안 작성해줘' },
    { label: '대화 목록', page: 'messages' },
  ],
  collections: [
    { label: '새 수합 준비', page: 'collections', draftPrompt: '수합 요청해줘' },
    { label: '수합 목록', page: 'collections' },
  ],
  calendar: [
    { label: '일정 쓰기', page: 'calendar', example: { prompt: '내일 회의 일정 잡아줘', select: '내일 회의' } },
    { label: '일정 목록', page: 'calendar' },
  ],
  tasks: [
    { label: '할 일 쓰기', page: 'tasks', example: { prompt: '할 일 추가: 자료 확인', select: '자료 확인' } },
    { label: '할 일 목록', page: 'tasks' },
  ],
  timetable: [
    { label: '오늘 수업', page: 'timetable', dailyPrompt: '오늘 내 시간표 알려줘' },
    { label: '교환 요청 입력', page: 'timetable', example: { prompt: '내일 3교시 수업 교환해줘', select: '내일 3교시' } },
    { label: '시간표 열기', page: 'timetable' },
  ],
}

function canOpen(actions: AssistantWorkspaceActions | undefined, page: PageId) {
  const pages = actions?.availablePages
  return Array.isArray(pages) && pages.includes('assistant') && pages.includes(page)
}

export function startChoices(topic: Topic, actions: AssistantWorkspaceActions | undefined) {
  if (!actions || !Object.hasOwn(choices, topic) || !canOpen(actions, topic)) return []
  return choices[topic].filter(item => {
    if (item.draftPrompt) return typeof actions.prepareDraft === 'function' && typeof actions.findDraftPeople === 'function'
    if (item.dailyPrompt) return typeof actions.daily === 'function'
    if (item.example) return item.page === 'timetable' ? typeof actions.specialist === 'function' :
      item.page === 'calendar' ? typeof actions.calendar === 'function' : typeof actions.operations?.prepareTaskCreate === 'function'
    return typeof actions.navigate === 'function'
  })
}

// 선택한 업무 외의 명령으로 해석되면 멈춘다. 예문은 입력칸에만 채우고 실행하지 않는다.
export function startCommand(item: StartChoice, date: string) {
  if (item.example) return
  if (!item.draftPrompt && !item.dailyPrompt) return { kind: 'navigate', page: item.page } as const
  const command = parseWorkspaceCommand(item.draftPrompt ?? item.dailyPrompt!, date)
  if (command?.kind === 'daily' && item.page === 'timetable' && command.view === 'lessons') return command
  if ((command?.kind === 'messageDraft' && item.page === 'messages' ||
      command?.kind === 'collectionDraft' && item.page === 'collections') && command.firstTurn?.names.length === 0)
    return command
}

// 명시적인 시각·메모만 추가 검토한다. 모호한 기한은 기존 대화에 남긴다.
export function quickTask(command: WorkspaceCommand | null, date: string, actions?: AssistantWorkspaceActions) {
  if (command?.kind !== 'task' || !canOpen(actions, 'tasks') ||
      typeof actions?.operations?.prepareTaskCreate !== 'function') return
  const prompt = command.prompt
  if (!prompt || typeof prompt !== 'string') return
  if (taskDetailSignal.test(prompt)) return taskWithDetails(prompt, date)
  const input = sequenceTaskInput(prompt, date)
  if (!input || !input.dueDate && (prompt.match(draftDateWords) || /이번\s*주|다음\s*주|월말|다음\s*달|주말/.test(prompt))) return
  return input
}
