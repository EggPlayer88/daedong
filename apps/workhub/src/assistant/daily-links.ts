import { dailyChoices, dailyAllowed, type DailyContext, type DayView } from './daily-continuation'
import { unavailableWorkspaceCommand } from './workspace-availability'
import type { AssistantWorkspaceActions } from './workspace-model'

export type DailyLink = { label: string; command: DayView }

// 화면 이동 시 조회 조건 한 벌만 넘긴다. 항목 원문과 대상, 응답 목록은 다시 사용하지 않는다.
export function dailyTitle(command: DayView): string {
  switch (command.view) {
    case 'overview': return '오늘 브리핑'
    case 'meals': return '학교 급식'
    case 'lessons': return '내 수업'
    case 'upcoming': return '미리 준비할 일'
    case 'repeat': return '지난 업무 활용'
    case 'notifications': return '업무 알림'
    case 'followups': return command.focus === 'due' ? '마감 임박 수합' :
      command.focus === 'progress' ? '수합 진행률' : '놓친 업무 확인'
  }
}

export function returnLabel(command: DayView) {
  const ending = command.view === 'upcoming' || command.view === 'followups' && command.focus === 'progress' ? '로' : '으로'
  return dailyTitle(command) + ending + ' 돌아가기'
}

// 목록 자체에 있는 필터는 복제하지 않는다. 조회 버튼은 현재 볼 수 있는 결과에만 연결한다.
export function dailyLinks(current: DailyContext, date: string, actions: AssistantWorkspaceActions): DailyLink[] {
  const source = current.command
  if (!current.key || current.basisDate !== date || !dailyAllowed(source, date, actions)) return []
  if (source.view === 'overview') {
    const links: DailyLink[] = [
      { label: '수합 진행률', command: { kind: 'daily', date, view: 'followups', focus: 'progress' } },
      { label: '미리 준비할 일', command: { kind: 'daily', date, view: 'upcoming' } },
    ]
    return links.filter(link => !unavailableWorkspaceCommand(link.command, actions))
  }
  if (source.view === 'upcoming' || source.view === 'repeat') return []
  const links: DailyLink[] = dailyChoices(current, date, actions)
  if (source.view === 'lessons' || source.view === 'meals') {
    const command: DayView = { kind: 'daily', view: source.view === 'lessons' ? 'meals' : 'lessons', date: source.date }
    if (dailyAllowed(command, date, actions))
      links.push({ label: command.view === 'meals' ? '같은 날 급식' : '같은 날 수업', command })
  }
  return links
}
