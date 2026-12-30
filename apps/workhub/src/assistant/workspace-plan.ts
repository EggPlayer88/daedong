import { parseWorkspaceCommand, validWorkspaceText, type WorkspaceCommand } from './workspace-commands'
import { specialistWorkflow } from './specialist-workflows'
import { workhubModules } from '../modules'
import { draftNoun } from './request-expression'
import { linkedRequests, outsideRequestLiterals, resolveLinkedRequest, type LinkedFields } from './linked-requests'
import { sequenceTaskInput } from './plan-task-input'
import { goalPlanCandidate } from './goal-plan'

// UI에서 한 번에 검토하는 업무 수다. 서버 일괄 실행이나 유료 호출 한도가 아니다.
export const WORKSPACE_PLAN_MAX_STEPS = 4
export type PlannedWorkspaceCommand = Exclude<WorkspaceCommand, { kind: 'clarify' }>
export interface WorkspacePlanStep {
  /** 화면 식별자이며 저장 요청 번호로 사용하지 않는다. */
  id: string
  prompt: string
  label: string
  command: PlannedWorkspaceCommand
  fromPrevious?: true
  scheduleNotice?: true
  addedDraft?: true
}
export interface WorkspacePlan {
  kind: 'plan'
  prompt: string
  basisDate: string
  goal?: string
  steps: WorkspacePlanStep[]
}
export type WorkspacePlanResult = WorkspacePlan | { kind: 'clarify'; message: string } | null

const dataPrefix = new RegExp(String.raw`^(?:(?:${draftNoun}|일정)\s*초안|할\s*일\s*(?:추가|등록|작성)|(?:학교\s*자료(?:실)?|자료실|문서함?|자료\s*수합|수합|학교\s*일정|일정|내\s*업무|할\s*일|협업|메시지|메신저|수업|전체|자료)\s*(?:검색|찾기)|검색|찾기)\s*[:：]`)
const badRequest = (message: string): Exclude<WorkspacePlanResult, WorkspacePlan | null> => ({ kind: 'clarify', message })
const oneByOne = '각 업무에 1., 2.처럼 번호를 붙이고 줄을 나누어 완전한 요청으로 적어 주세요. 함께 검토한 뒤 하나씩 진행할게요.'
const explicitRequest = /(?:줘|주세요|주십시오|줄래요?)[.!?。！？]*$/

// 학교 자료를 본 뒤 사용자가 추가한 초안도 같은 준비안에서 접수증을 확인할 수 있다.
export function appendGoalDraft(plan: WorkspacePlan, kind: 'collectionDraft' | 'messageDraft'): WorkspacePlan | undefined {
  if (!plan.goal || plan.steps.length >= WORKSPACE_PLAN_MAX_STEPS ||
      plan.steps.some(step => step.command.kind === kind)) return
  const prompt = kind === 'messageDraft' ? '메시지 초안 작성해줘' : '수합 초안: 제목: ' + plan.goal + ' 자료'
  const command = parseWorkspaceCommand(prompt, plan.basisDate)
  if (!command || command.kind !== kind) return
  return { ...plan, steps: [...plan.steps, { id: 'step-' + (plan.steps.length + 1), prompt, label: stepLabel(command), command, addedDraft: true }] }
}

function stepLabel(command: PlannedWorkspaceCommand): string {
  switch (command.kind) {
    case 'evaluation': return command.target === 'authoring' ? '평가계획서 작성 연결' : '평가계획서 제출 연결'
    case 'daily':
      if (command.view === 'lessons') return command.date + ' 내 수업'
      if (command.view === 'meals') return command.date + ' 급식'
      return command.view === 'notifications' ? '업무 알림' : command.view === 'followups' ? '후속 업무' :
        command.view === 'repeat' ? '지난 업무 활용' : command.view === 'upcoming' ? '미리 준비할 일' : '오늘 업무 요약'
    case 'navigate': return (workhubModules.find(module => module.id === command.page)?.title ?? '업무') + ' 열기'
    case 'specialist': return specialistWorkflow(command.task)?.title ?? '업무 검토'
    case 'search': return '자료 찾기 · ' + command.query
    case 'task': return '할 일 추가 검토'
    case 'taskChange': return command.change.kind === 'complete' ? '할 일 완료 검토' : '할 일 변경 검토'
    case 'calendar': return '일정 초안 · ' + (command.title || '제목 입력 필요')
    case 'messageDraft': return '메시지 초안'
    case 'collectionDraft': return '수합 초안 · ' + command.title
  }
}

// 인용문 안의 접속사와 줄바꿈은 데이터로 남긴다. 저장할 본문은 이 함수로 자르지 않는다.
function splitExplicitRequests(text: string): string[] | null {
  const parts: string[] = []
  const outside = outsideRequestLiterals(text)
  if (!outside) return null
  let start = 0
  for (let index = 0; index < outside.length; index++) {
    const point = outside[index]
    const separator = point === ';' || point === '；' ? point
      : point === '\n' || point === '\r' ? outside.slice(index).match(/^(?:\r\n|\n|\r)/)![0]
      : index > 0 && /\s/.test(outside[index - 1]) ? outside.slice(index).match(/^(?:그리고|그\s*다음(?:에)?|이어서)(?=\s|$)/)?.[0] : undefined
    if (!separator) continue
    // 두 번째 이후 단계의 콜론 본문도 끝까지 한 덩어리다. 다음 업무를 구별하려면 번호 목록을 쓴다.
    if (dataPrefix.test(text.slice(start, index).trim())) return [...parts, text.slice(start).trim()]
    parts.push(text.slice(start, index).trim())
    index += separator.length - 1
    start = index + 1
  }
  if (!parts.length) return null
  parts.push(text.slice(start).trim())
  return parts
}

function numberedRequests(text: string): { parts: string[]; valid: boolean } | null {
  if (!/^\s*\d+[.)]\s+/.test(text)) return null
  const lines = text.split(/\r\n|\n|\r/), parts: string[] = []
  let current = '', number = 0, valid = true
  for (const line of lines) {
    const next = /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    if (next) {
      if (number) parts.push(current.trim())
      number++
      if (next[1] !== String(number)) valid = false
      current = next[2]
    } else current += '\n' + line
  }
  if (number) parts.push(current.trim())
  return { parts, valid }
}

/**
 * 명시적 복합 요청 또는 행사 준비 요청의 검토 목록만 만든다. 실행·요청 번호·성공 판정은 만들지 않는다.
 * 좁은 접속 문법의 후보는 선택용 어미만 바꾸고 전체 원문을 plan.prompt에 남긴다.
 * 각 단계는 기존 단일 명령 경로에서 명시 선택하고, 원래 기준일/소속이 달라지면 다시 검토한다.
 * null이면 단일 요청/일반 대화 경로로 넘긴다. clarify이면 어느 단계도 실행하지 않는다.
 */
export function parseWorkspacePlan(prompt: string, basisDate: string,
  confirmed?: ReadonlyMap<string, LinkedFields>): WorkspacePlanResult {
  if (typeof prompt !== 'string' || !validWorkspaceText(prompt))
    return badRequest('요청 길이와 문자를 확인해 주세요.')
  const text = prompt.trim().replace(/^(?:비서야|AI야|부탁인데)\s*[,，]?\s*/, '')
  if (!text || /^(?:["'“‘`]|예시\s*[:：]|예를\s*들어|(?:학생\s*기록|참고\s*자료|AI\s*답변)\s*[:：])/.test(text)) return null
  // 콜론 뒤는 본문/검색어다. 안에 완전한 명령이 들어 있어도 별개 업무로 승격하지 않는다.
  if (dataPrefix.test(text)) return null
  const numbered = numberedRequests(text)
  const goal = numbered ? undefined : goalPlanCandidate(text, basisDate)
  if (goal && 'message' in goal) return badRequest(goal.message)
  // '서류 확인하고 수합 준비해 줘'와 달리 '준비 할 일 만들어 줘'는 한 건만 요청한 원래 경로에 둔다.
  if (goal && !goal.hasCheck) {
    const single = parseWorkspaceCommand(prompt, basisDate)
    if (single && single.kind !== 'clarify') return null
  }
  const linked = numbered || goal ? null : linkedRequests(text)
  const parts = numbered?.parts ?? goal?.parts ?? linked?.parts ?? splitExplicitRequests(text)
  if (!parts || parts.length < 2) return null
  const linkedSteps = new Set<number>()
  const notices = new Set<number>()
  const commands: (WorkspaceCommand | null)[] = []
  for (const [index, part] of parts.entries()) {
    const resolved = index === 0 ? { prompt: part, command: parseWorkspaceCommand(part, basisDate) }
      : resolveLinkedRequest(part, commands[index - 1], basisDate, confirmed?.get(`step-${index}`))
    if ('scheduleNotice' in resolved && resolved.scheduleNotice) notices.add(index)
    if (resolved.prompt !== part) linkedSteps.add(index)
    parts[index] = resolved.prompt
    commands.push(resolved.command)
  }
  // 같은 업무를 반복하는 경우 자연어 접속부만 보고 중복 등록 후보를 만들지 않는다.
  if (linked && new Set(commands.map(command => command?.kind)).size !== parts.length) {
    if (!linked.distinctTasks || !commands.every(command => command?.kind === 'task')) return badRequest(oneByOne)
    const names = parts.map(part => sequenceTaskInput(part, basisDate)?.title.normalize('NFC')
      .replace(/[\s"'“”‘’]+/g, '').toLowerCase())
    if (names.some(name => !name) || names[0] === names[1]) return badRequest(oneByOne)
  }
  // 번호 목록은 질문을 정리하는 데도 쓰인다. 모두 일반 대화이면 업무 계획으로 가로채지 않는다.
  // 실행 가능한 명령이 없는 대화이며, 지원 업무나 입력 오류가 섞인 목록만 전체 보류한다.
  if (numbered && commands.every(command => command === null) && parts.every(Boolean)) return null
  // 일반 문장의 뒤쪽에서 우연히 찾은 명령만 떼어 실행하지 않는다.
  // 다만 앞부분도 완전한 부탁이거나 이미 입력 오류이면 지원하지 않는 단계까지 통째로 보류한다.
  if (!numbered && (!commands[0] || commands[0].kind === 'clarify')) {
    const explicitFirst = commands[0]?.kind === 'clarify' || explicitRequest.test(parts[0])
    return explicitFirst && commands.some(command => command && command.kind !== 'clarify') ? badRequest(oneByOne) : null
  }
  if (numbered && !numbered.valid) return badRequest('업무 번호를 1번부터 빠짐없이 적어 주세요.')
  if (parts.length > WORKSPACE_PLAN_MAX_STEPS)
    return badRequest(`한 번에 ${WORKSPACE_PLAN_MAX_STEPS}개 업무까지 검토할 수 있어요. 나머지는 다음 요청으로 나눠 주세요.`)
  if (commands.some(command => !command || command.kind === 'clarify')) return badRequest(oneByOne)
  // 번호나 ‘그리고’로 이은 요청도 실제 등록될 제목·기한이 같으면 두 번 검토시키지 않는다.
  // 날짜를 달리한 반복 업무는 유지하고, 조용히 한 건을 버리는 대신 입력에서 고치도록 한다.
  if (!linked && commands.filter(command => command?.kind === 'task').length > 1) {
    const tasks = new Set<string>()
    for (const command of commands) {
      if (command?.kind !== 'task') continue
      const task = sequenceTaskInput(command.prompt, basisDate)
      if (!task) continue
      const key = JSON.stringify([task.title.normalize('NFC'), task.dueDate])
      if (tasks.has(key)) return badRequest('제목과 기한이 같은 할 일이 있어요. 중복된 줄을 지우거나 제목·기한을 바꿔 주세요.')
      tasks.add(key)
    }
  }
  return {
    kind: 'plan', prompt, basisDate, ...(goal && { goal: goal.goal }),
    steps: commands.map((command, index) => ({
      id: `step-${index + 1}`, prompt: parts[index], label: stepLabel(command as PlannedWorkspaceCommand),
      command: command as PlannedWorkspaceCommand,
      ...(linkedSteps.has(index) ? { fromPrevious: true as const } : {}),
      ...(notices.has(index) ? { scheduleNotice: true as const } : {}),
    })),
  }
}
