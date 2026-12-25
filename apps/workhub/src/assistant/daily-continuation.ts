import { addDays } from '../calendar/presentation'
import { draftDateWords, resolveDraftDate } from './draft-date'
import { assistantRequestEnding } from './request-expression'
import type { DailyCommand } from './daily-command'
import { unavailableWorkspaceCommand } from './workspace-availability'
import type { AssistantWorkspaceActions } from './workspace-model'

// 조회 화면의 종류와 날짜만 이어 쓴다. 사람·선택 항목·원문·첨부·제출 결과는 대화에 싣지 않는다.
export type DayView = DailyCommand & { initialKind?: 'calendar' | 'task' }
export type DailyContext = { command: DayView; basisDate: string; key: string }
type Clarify = { kind: 'clarify'; message: string }
const clarify: Clarify = { kind: 'clarify', message: '어떤 목록을 볼까요? “미리 준비할 일” 또는 “수합 진행률”처럼 업무를 함께 적어 주세요.' }
const term = '(?:은|는|을|를|도)?(?:좀)?(?:(?:보여|알려|확인해|다시보여|열어)' + assistantRequestEnding + ')?'
const filter = new RegExp('^(그중(?:에서)?|그중에|거기서|그럼|그러면|이중(?:에서)?)?' +
  '(마감(?:이)?(?:가까운|임박한|임박)(?:수합|것|거|건)?|전체(?:수합|목록)?|일정|할일|수합)(만)?' + term + '$')
const when = new RegExp('^(그럼|그러면)?\\s*(' + draftDateWords.source +
  '|그?\\s*다음\\s*날|그?\\s*전날|하루\\s*전|하루\\s*뒤)\\s*((?:은|는|도)?(?:\\s*좀)?\\s*(?:(?:보여|확인해|알려)\\s*' +
  assistantRequestEnding + ')?)$', 'u')

// 같은 날짜를 가리키는 말에도 단독 조회와 동일한 존댓말을 허용한다.
const sameDate = new RegExp('^(?:그럼|그러면)?(그날|같은날|이날|그다음날|다음날|전날)(?:의)?(?:내)?' +
  '((?:급식|점심)(?:메뉴|식단)?|수업|시간표|수업시간표)(?:은|는|도|을|를)?(?:좀)?' +
  '(?:(?:알려|보여|확인해)' + assistantRequestEnding + '|뭐야|뭐예요|어때요?)?$')

export function dailyAllowed(command: DayView, date: string, actions: AssistantWorkspaceActions): boolean {
  if (actions.currentPage !== 'assistant' || !Array.isArray(actions.availablePages) ||
      !actions.availablePages.includes('assistant') || !actions.daily || command?.kind !== 'daily' ||
      unavailableWorkspaceCommand(command, actions)) return false
  const { view, date: day } = command
  if (view === 'meals' || view === 'lessons') return typeof day === 'string' && resolveDraftDate(day, date) === day
  return day === date && ['overview', 'upcoming', 'repeat', 'followups'].includes(view)
}

export function visibleDaily(actions: AssistantWorkspaceActions | undefined, date: string) {
  const context = actions?.currentDaily
  if (actions && context?.key && context.basisDate === date && dailyAllowed(context.command, date, actions) &&
      context.command.view !== 'overview') return context
}

export function continueDaily(text: string, current: DailyContext | undefined, date: string): DayView | Clarify | undefined {
  if (typeof text !== 'string' || text.length > 90 || /[\r\n]/.test(text)) return
  const clean = text.trim().replace(/[.!?。！？]+$/, '').trim()
  const prior = current?.basisDate === date && current.key ? current.command : undefined
  const match = filter.exec(clean.replace(/[ \t]+/g, ''))
  if (match && (match[1] || match[3])) {
    const name = match[2], all = name === '전체' || name === '전체목록'
    if (prior?.view === 'upcoming' && (name === '일정' || name === '할일' || all))
      return { kind: 'daily', view: 'upcoming', date, ...(!all ? { initialKind: name === '일정' ? 'calendar' : 'task' } as const : {}) }
    if (prior?.view === 'followups' && (name.startsWith('마감') || name === '전체수합' || name === '수합' || all))
      return { kind: 'daily', view: 'followups', date, focus: name.startsWith('마감') ? 'due' : 'progress' }
    if (prior?.view === 'repeat' && (name === '수합' || name === '할일' || all))
      return { kind: 'daily', view: 'repeat', date, repeat: all ? 'both' : name === '할일' ? 'tasks' : 'collections',
        ...(prior.query ? { query: prior.query } : {}) }
    if (match[1] || prior) return clarify
  }
  // “그날 급식은?”은 오늘 날짜가 아닌 방금 선택한 날짜를 가리킨다.
  const cross = sameDate.exec(clean.replace(/[ \t]+/g, ''))
  if (cross) {
    if (prior?.view !== 'meals' && prior?.view !== 'lessons')
      return { kind: 'clarify', message: '몇 월 며칠의 급식이나 시간표를 볼까요? 날짜를 함께 적어 주세요.' }
    const offset = cross[1].endsWith('다음날') ? 1 : cross[1] === '전날' ? -1 : 0
    const day = offset ? addDays(prior.date, offset) : prior.date
    return resolveDraftDate(day, date) === day
      ? { kind: 'daily', view: /^(급식|점심)/.test(cross[2]) ? 'meals' : 'lessons', date: day }
      : { kind: 'clarify', message: '조회할 날짜를 다시 확인해 주세요.' }
  }
  const day = when.exec(clean)
  if (!day || !day[1] && !day[3] && !/[?？]$/.test(text.trim())) return
  if (prior?.view !== 'meals' && prior?.view !== 'lessons') {
    if (day[1]) return { kind: 'clarify', message: '급식이나 시간표를 먼저 열거나 날짜와 함께 알려 주세요.' }
    return
  }
  const token = day[2].trim()
  const relative = /날$|하루\s*(?:전|뒤)$/.test(token)
  // “내일”은 학교 기준일, “그 다음 날”은 직전 조회일을 기준으로 한다.
  const resolved = relative ? addDays(prior.date, /전/.test(token) ? -1 : 1) : resolveDraftDate(token, date)
  return resolved && resolveDraftDate(resolved, date) === resolved
    ? { kind: 'daily', view: prior.view, date: resolved }
    : { kind: 'clarify', message: '날짜와 요일을 다시 확인해 주세요. 이전 조회를 유지했습니다.' }
}

export function dailyChoices(current: DailyContext | undefined, date: string, actions?: AssistantWorkspaceActions) {
  if (!current) return []
  const prior = current.command
  const labels = prior.view === 'meals' || prior.view === 'lessons' ? ['전날', '오늘', '다음 날'] :
    prior.view === 'followups' ? ['마감 임박만', '전체 수합'] :
    prior.view === 'repeat' ? ['할 일만', '수합만', '전체'] : ['할 일만', '일정만', '전체']
  return labels.flatMap(label => {
    const prompt = (label === '전체' || label === '전체 수합' ? '그중 ' : '') + label + ' 보여줘'
    const command = continueDaily(prompt, current, date)
    if (command?.kind !== 'daily' || unavailableWorkspaceCommand(command, actions) ||
        command.date === prior.date && command.focus === prior.focus && command.initialKind === prior.initialKind &&
        command.repeat === prior.repeat) return []
    return [{ prompt, label, command }]
  })
}
