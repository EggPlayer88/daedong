import { resolveAssistantDueDate } from './task-change-command'
import { draftDateWords } from './draft-date'
import { assistantRequestEnding, requestSoftener } from './request-expression'

const end = requestSoftener + '(?:보여|알려|확인해|요약해|열어)\\s*' + assistantRequestEnding
const what = '(?:뭐야|뭐예요|뭔가요)'
const whatsOn = '(?:뭐(?:가)?\\s*있(?:어요?|나요)|어떤\\s*게\\s*있(?:어요?|나요))'
const datedLessons = new RegExp(String.raw`^(?:내\s+)?(${draftDateWords.source})(?:의)?\s*(?:(?:내|나의)\s*)?(?:수업\s*시간표|시간표|수업)(?:은|는|을|를|이|가)?\s*(?:${end}|${what}|${whatsOn})$`, 'u')
const dayQuestion = new RegExp(String.raw`^오늘(?:은)?\s*(?:내가\s*)?(?:(?:해야\s*)?할\s*일(?:이|은)?\s*(?:${whatsOn}|${what})|(?:뭐|뭘)\s*해야\s*(?:해요?|하나요|되나요|돼요?))$`)

export interface DailyCommand { kind: 'daily'; view: 'overview' | 'meals' | 'notifications' | 'lessons' | 'followups'; date: string }
type Clarification = { kind: 'clarify'; message: string }

// 조회만 요청한 경우다. 미제출 안내를 작성하거나 보내 달라는 말은 기존 수합 흐름에 맡긴다.
const followupReport = new RegExp('^(?:혹시[,，]?)?(?:오늘|현재|지금)?(?:내가맡은|내|담당)?(?:자료)?' +
  '(?:수합(?:의)?(?:미제출(?:자)?|보완|제출)?현황|(?:수합)?(?:미제출(?:자)?|보완필요|보완|누락|지연)(?:[·,와과](?:미제출|보완|누락|지연)){0,3}(?:된|한|인)?(?:수합|업무|할일|자료|현황|목록)?|' +
  '(?:놓친|놓치고있는|빠진|기한이지난|기한지난|지연된|밀린|보완할|제출안한|아직안낸|후속)(?:업무|일|할일|수합|자료))' +
  '(?:을|를|이|가)?(?:좀)?(?:(?:확인해|찾아|보여|알려|요약해|정리해|점검해)' + assistantRequestEnding + '|뭐야|뭐가있(?:어|어요|나요)|있(?:어|어요|나요))$')

// 학교 원본을 조회하는 입구만 정한다. 일반 조언이나 조회 문장 속 실행 요청을 처리하지 않는다.
export function parseDailyCommand(text: string, basisDate: string): DailyCommand | Clarification | null {
  if (followupReport.test(text.replace(/[ \t]/g, ''))) return { kind: 'daily', view: 'followups', date: basisDate }
  const overview = new RegExp(`^(?:오늘(?:의)?\\s*)?(?:내(?:가)?\\s*)?(?:(?:해야\\s*)?할\\s*일(?:과\\s*일정)?|일정과\\s*할\\s*일|업무|확인할\\s*일|홈)(?:\\s*(?:요약|현황))?\\s*(?:을|를)?\\s*${end}$`)
  const briefing = new RegExp('^(?:오늘(?:의|은)?|아침)?(?:내|개인)?(?:업무|일정|할일)?(?:브리핑|업무우선순위)(?:을|를|부터)?(?:좀)?(?:(?:해|정리해|보여|알려|시작해)' + assistantRequestEnding + '|부탁해요?)?$')
  if (briefing.test(text.replace(/[ \t]/g, ''))) return { kind: 'daily', view: 'overview', date: basisDate }
  const notification = new RegExp(`^(?:내\\s*)?(?:업무\\s*)?알림(?:\\s*(?:목록|현황))?\\s*(?:을|를)?\\s*${end}$`)
  if (notification.test(text)) return { kind: 'daily', view: 'notifications', date: basisDate }
  // '할 일 보여줘'는 기존 전체 할 일 메뉴로 남기고 '오늘/요약/현황'이 있을 때 요약으로 구별한다.
  if (dayQuestion.test(text) || (overview.test(text) && /오늘|요약|현황|확인할/.test(text))) return { kind: 'daily', view: 'overview', date: basisDate }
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
