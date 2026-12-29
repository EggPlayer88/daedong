import { resolveAssistantDueDate } from './task-change-command'
import { draftDateWords } from './draft-date'
import { assistantRequestEnding, requestSoftener } from './request-expression'

const end = requestSoftener + '(?:보여|알려|확인해|요약해|열어)\\s*' + assistantRequestEnding
const what = '(?:뭐야|뭐지|뭐예요|뭔가요)'
const exists = '있(?:어요?|나요|지요?|을까요?|는지\\s*(?:알려|보여)\\s*' + assistantRequestEnding + ')'
const whatsOn = '(?:뭐(?:가)?|어떤\\s*게)\\s*' + exists
const lessonCount = '(?:몇\\s*(?:교시|시간|개)(?:나)?\\s*' + exists + '|몇\\s*교시(?:야|지|인가요))'
const datedLessons = new RegExp(String.raw`^(?:내\s+)?(${draftDateWords.source})(?:의|은|는)?\s*(?:(?:내|나의)\s*)?(?:수업\s*시간표|시간표|수업)(?:은|는|을|를|이|가)?\s*(?:${end}|${what}|${whatsOn}|${lessonCount})$`, 'u')
const dayQuestion = new RegExp(String.raw`^오늘(?:은)?\s*(?:내(?:가)?\s*)?(?:(?:해야\s*)?할\s*일(?:이|은)?\s*(?:${whatsOn}|${what})|(?:뭐|뭘)\s*해야\s*(?:해요?|하나요|되나요|돼요?))$`)
const firstToday = /^(?:오늘(?:은)?|지금)(?:내가|내)?(?:업무|일|할일)?(?:은|을)?(?:(?:뭐|뭘|무엇을)부터|어떤일을)(?:하면(?:돼요?|될까요?|되나요)|해야(?:해요?|할까요?|하나요)|할까요?|하지)$/

export type RepeatKind = 'tasks' | 'collections' | 'both'
export interface DailyCommand {
  kind: 'daily'; date: string
  view: 'overview' | 'meals' | 'notifications' | 'lessons' | 'followups' | 'upcoming' | 'repeat'
  focus?: 'progress' | 'due'
  repeat?: RepeatKind
  query?: string
}
type Clarification = { kind: 'clarify'; message: string }

// 조회만 요청한 경우다. 미제출 안내를 작성하거나 보내 달라는 말은 기존 수합 흐름에 맡긴다.
const followupReport = new RegExp('^(?:혹시[,，]?)?(?:오늘|현재|지금)?(?:내가맡은|내|담당)?(?:자료)?' +
  '(?:수합(?:의)?(?:미제출(?:자)?|보완|제출)?현황|(?:수합)?(?:미제출(?:자)?|보완필요|보완|누락|지연)(?:[·,와과](?:미제출|보완|누락|지연)){0,3}(?:된|한|인)?(?:수합|업무|할일|자료|현황|목록)?|' +
  '(?:놓친|놓치고있는|빠진|기한이지난|기한지난|지연된|밀린|보완할|제출안한|아직안낸|후속)(?:업무|일|할일|수합|자료))' +
  '(?:을|를|이|가)?(?:좀)?(?:(?:확인해|찾아|보여|알려|요약해|정리해|점검해)' + assistantRequestEnding + '|' + what + '|' + whatsOn + '|' + exists + ')$')

// 하나의 조회 목적만 일치시킨다. 검색어를 교사 이름, 제출 기한이나 저장 지시로 재해석하지 않는다.
const request = '(?:을|를|이|가|은|는)?(?:좀)?(?:(?:확인해|찾아|보여|알려|요약해|정리해|점검해|추천해)' + assistantRequestEnding + '|' + what + '|' + whatsOn + '|' + exists + ')$'
const reportStart = '^(?:혹시[,，]?)?(?:오늘|현재|지금)?(?:내가맡은|내가담당하는|내|담당)?(?:자료)?'
const progress = new RegExp(reportStart + '수합(?:의)?(?:진행률|제출률|진행상황|진행현황|완료율)' + request)
const progressQuestion = new RegExp(reportStart + '수합(?:은|이)?(?:지금|현재)?' +
  '(?:(?:얼마나|어디까지)(?:진행|제출|접수)(?:이)?(?:됐(?:어요?|나요|지)|되었(?:어요?|나요))' +
  '|(?:진행률|제출률|완료율)(?:은|이)?(?:얼마|어느정도|몇(?:%|퍼센트))(?:야|지|인가요|예요))$')
const due = new RegExp(reportStart + '(?:(?:마감|기한)(?:이)?(?:임박한?|다가오는|가까운|얼마안남은)(?:자료)?수합|수합(?:중)?마감임박(?:건|목록)?)' + request)
const upcoming = new RegExp('^(?:혹시[,，]?)?(?:(?:앞으로|향후|다음)?(?:(?:2주|두주|14일)(?:간|동안|이내)?|다가오는|이번주와다음주(?:에)?))?' +
  '(?:학사일정(?:에맞춰|보고|을보고|에서)?|내가맡은|내담당|내가|내)?(?:(?:미리|사전에)?(?:준비할|준비해야(?:할|하는)|챙길|챙겨야(?:할|하는)|대비할)(?:학교)?(?:일|업무|행사|일정|것|건|게)|사전준비(?:할일|업무))' + request)
const repeat = new RegExp('^(?:혹시[,，]?)?(?:내|내가맡은)?(이전|지난번|지난|저번|작년|지난해|완료한|완료했던|반복)(?:의|에)?(?:했던|만든|만들었던|작성한|작성했던|사용한|사용했던)?' +
  '([가-힣A-Za-z0-9]{1,28}?)?((?:자료)?수합(?:요청)?|할일|업무)(?:을|를|처럼|으로|같이|와같이|과같이)?(?:새로|다시|또)?' +
  '(?:가져와|불러와|불러|만들어|준비해|작성해|재사용해|보여|찾아|시작해)' + assistantRequestEnding + '$')

// 문장 전체가 상태를 묻는 짧은 질문일 때만 ‘어떻게’를 조회로 본다. 작성법·변경 방법 질문과 구분한다.
const statusEnd = '(?:이|가|은|는)?어떻게(?:돼요?|되나요|되지|될까요?)$'
const statusDate = '^(?:(' + draftDateWords.source + ')(?:의|은|는)?)?'
const mealStatus = new RegExp(statusDate + '(?:급식(?:메뉴|식단)?|점심(?:메뉴|급식))' + statusEnd, 'u')
const lessonStatus = new RegExp(statusDate + '(내|나의)?(?:수업시간표|시간표|수업)' + statusEnd, 'u')
const overviewStatus = new RegExp('^오늘(?:의|은)?(?:내|나의)?(?:업무|할일|일정과할일|일정)' + statusEnd)
const todaySchedule = new RegExp('^(?:내\\s+)?오늘(?:의|은)?\\s*(?:(?:내|나의)\\s*)?일정(?:(?:을|이|은)?\\s*(?:' + end + '|' + what + '|' + whatsOn + '))?$')
const collectionStatus = new RegExp(reportStart + '수합(?:진행상황|진행률|제출률)?(?:이|은|는)?어떻게(?:돼요?|되나요|됐어요?|됐나요|되고있(?:어요?|나요))$')
export function parseStatusQuestion(text: string, basisDate: string): DailyCommand | Clarification | null {
  const compact = text.replace(/[ \t]/g, '')
  if (collectionStatus.test(compact)) return { kind: 'daily', view: 'followups', date: basisDate, focus: 'progress' }
  if (overviewStatus.test(compact)) return { kind: 'daily', view: 'overview', date: basisDate }
  const meal = mealStatus.exec(compact), lesson = lessonStatus.exec(compact)
  if (!meal && !lesson?.[1] && !lesson?.[2]) return null
  const date = resolveAssistantDueDate(meal?.[1] || lesson?.[1] || '오늘', basisDate)
  return date ? { kind: 'daily', view: meal ? 'meals' : 'lessons', date }
    : { kind: 'clarify', message: '조회할 날짜와 요일을 확인해 주세요.' }
}
export function parsePreparation(text: string, basisDate: string): DailyCommand | null {
  if (!text || text.length > 140 || /[\r\n]/.test(text)) return null
  const compact = text.replace(/[ \t]/g, '')
  if (progress.test(compact) || progressQuestion.test(compact))
    return { kind: 'daily', view: 'followups', date: basisDate, focus: 'progress' }
  if (due.test(compact)) return { kind: 'daily', view: 'followups', date: basisDate, focus: 'due' }
  if (upcoming.test(compact) && /미리|사전에|학사일정|사전준비|2주|두주|14일|다가오는|이번주와다음주/.test(compact))
    return { kind: 'daily', view: 'upcoming', date: basisDate }
  const match = repeat.exec(compact)
  if (!match || /(?:하지마|말고|취소|보내|공개|삭제|등록|저장|하지않|한다면|하면|해주고|하고|그대로전송|아닌|빼고)/.test(match[2] ?? '')) return null
  const kind = match[3] === '업무' ? 'both' : match[3] === '할일' ? 'tasks' : 'collections'
  if (match[1].startsWith('완료') && kind !== 'tasks' || match[1] === '반복' && match[2]) return null
  return { kind: 'daily', view: 'repeat', date: basisDate, repeat: kind, ...(match[2] ? { query: match[2] } : {}) }
}

// 학교 원본을 조회하는 입구만 정한다. 일반 조언이나 조회 문장 속 실행 요청을 처리하지 않는다.
export function parseDailyCommand(text: string, basisDate: string): DailyCommand | Clarification | null {
  const preparation = parsePreparation(text, basisDate)
  if (preparation) return preparation
  if (followupReport.test(text.replace(/[ \t]/g, ''))) return { kind: 'daily', view: 'followups', date: basisDate }
  const overview = new RegExp(`^(?:오늘(?:의)?\\s*)?(?:내(?:가)?\\s*)?(?:(?:해야\\s*)?할\\s*일(?:과\\s*일정)?|일정과\\s*할\\s*일|업무|확인할\\s*일|홈)(?:\\s*(?:요약|현황))?\\s*(?:을|를)?\\s*${end}$`)
  const briefing = new RegExp('^(?:오늘(?:의|은)?|아침)?(?:내|개인)?(?:업무|일정|할일)?(?:브리핑|업무우선순위)(?:을|를|부터)?(?:좀)?(?:(?:해|정리해|보여|알려|시작해)' + assistantRequestEnding + '|부탁해요?)?$')
  const compact = text.replace(/[ \t]/g, '')
  if (briefing.test(compact) || todaySchedule.test(text)) return { kind: 'daily', view: 'overview', date: basisDate }
  const notification = new RegExp(`^(?:내\\s*)?(?:업무\\s*)?알림(?:\\s*(?:목록|현황))?\\s*(?:을|를)?\\s*${end}$`)
  if (notification.test(text)) return { kind: 'daily', view: 'notifications', date: basisDate }
  // '할 일 보여줘'는 기존 전체 할 일 메뉴로 남기고 '오늘/요약/현황'이 있을 때 요약으로 구별한다.
  if (dayQuestion.test(text) || firstToday.test(compact) || (overview.test(text) && /오늘|요약|현황|확인할/.test(text))) return { kind: 'daily', view: 'overview', date: basisDate }
  const lessons = text.match(datedLessons)
    ?? text.match(new RegExp(`^(.*?)\\s*(?:내|나의)\\s*(?:수업\\s*)?시간표(?:은|는|을|를)?\\s*${end}$`))
    ?? text.match(new RegExp(`^(.*?)\\s*(?:내|나의)\\s*수업(?:\\s*(?:일정|목록))?(?:은|는|을|를)?\\s*${end}$`))
  if (lessons) {
    const token = lessons[1].trim().replace(/의$/, '').trim()
    const date = resolveAssistantDueDate(token || '오늘', basisDate)
    return date ? { kind: 'daily', view: 'lessons', date }
      : { kind: 'clarify', message: '수업 날짜를 오늘·내일·다음 주 화요일 또는 YYYY-MM-DD로 알려 주세요.' }
  }
  const meal = text.match(new RegExp(String.raw`^(.*?)\s*(?:급식(?:\s*(?:메뉴|식단))?|점심\s*(?:메뉴|급식))(?:은|는|을|를|이|가)?\s*(?:${end}|${what}|뭐(?:가)?\s*나(?:와요?|오나요))$`))
  if (!meal) return null
  const token = meal[1].trim().replace(/의$/, '').trim()
  const date = resolveAssistantDueDate(token || '오늘', basisDate)
  if (!date) return { kind: 'clarify', message: '급식 날짜를 오늘·내일 또는 YYYY-MM-DD로 적어 주세요.' }
  return { kind: 'daily', view: 'meals', date }
}
