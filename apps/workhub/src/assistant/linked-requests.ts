import { draftDateWords, resolveDraftDate } from './draft-date'
import { sequenceTaskInput } from './plan-task-input'
import { assistantDataPrefix, assistantRequestEnding, messageNoun } from './request-expression'
import { isCalendarSpace, parseWorkspaceCommand, type WorkspaceCommand } from './workspace-commands'

const quoteEnds: Readonly<Record<string, string>> = { '"': '"', "'": "'", '“': '”', '‘': '’', '`': '`', '[': ']' }

// 본문은 손대지 않고 같은 길이의 검사 문자열에서만 접속사·지시어의 위치를 찾는다.
export function outsideRequestLiterals(text: string): string | null {
  let outside = '', closing: string | undefined, escaped = false
  for (const point of text) {
    if (closing) {
      outside += '#'.repeat(point.length)
      if (escaped) { escaped = false; continue }
      if (point === '\\') { escaped = true; continue }
      if (point === closing) closing = undefined
    } else if (Object.hasOwn(quoteEnds, point)) {
      closing = quoteEnds[point]
      outside += '#'
    } else outside += point
  }
  return closing ? null : outside
}

// 업무 종류와 동작을 함께 밝힌 접속부만 인식한다. 일반적인 '자료 확인하고' 등은 제목일 수 있다.
const workNoun = String.raw`(?:할\s*일|일정|수합|${messageNoun})(?:\s*초안)?`
const beforeAction = new RegExp(workNoun + '\\s*(?:을|를|로|으로|에|도)?\\s*(?:좀\\s+)?$')
const meeting = /(?:회의|협의회|협의|연수|모임|간담회|설명회)(?:을|를)?\s+$/
const finalAction = new RegExp(assistantRequestEnding + '[.!?。！？]*$')
const additive = new RegExp('(' + workNoun + ')도(?=\\s*(?:좀\\s*)?(?:추가해|등록해|작성해|준비해|만들어|잡아|넣어|써|요청해|해)\\s*' +
  assistantRequestEnding + '[.!?。！？]*$)')
const connecting = /(추가하|등록하|작성하|준비하|요청하|수합하|만들|잡|넣|쓰|찾|검색하|조회하|열|(?:추가해|등록해|작성해|준비해|요청해|수합해|만들어|잡아|넣어|써|찾아|검색해|조회해|열어|보여)\s*주(?:시)?)고(?:\s*[,，]\s*|\s+)(?!싶)/g
const conjugation: Readonly<Record<string, string>> = { 만들: '만들어', 잡: '잡아', 넣: '넣어', 쓰: '써', 찾: '찾아', 열: '열어' }

function withoutAdditive(part: string): string {
  const match = additive.exec(outsideRequestLiterals(part) ?? '')
  if (!match) return part
  const index = match.index + match[1].length
  return part.slice(0, index) + part.slice(index + 1)
}

// ‘인쇄 확인도 할 일로 …’처럼 별도 항목임이 명확한 경우에만 조사 ‘도’를 뺀다. ‘지도·진도’는 그대로 둔다.
const extraTask = /(확인|인쇄|검토|채점|예약|발송|신청|연락|정리|작성|준비|제출|점검|회의|등록|배부|복사|입력|공지|자료|#)도(?=\s+(?:내\s*)?할\s*일(?:로|에)?\s*)/
export function linkedRequests(text: string) {
  const outside = outsideRequestLiterals(text)
  if (!outside || !finalAction.test(outside)) return null
  // 번호·명시적 연결과 섞지 않는다. '-면' 등 전제와 부정은 기존 단일 요청의 보류 경로를 유지한다.
  if (/[;；\r\n]|(?:^|\s)(?:그리고|그\s*다음(?:에)?|이어서)(?=\s|$)|만약|[가-힣]+면(?=$|[\s,，.。!?！？;；:：])|지\s*(?:말|않)/.test(outside)) return null
  const parts: string[] = []
  let start = 0
  for (const join of outside.matchAll(connecting)) {
    const stem = join[1]
    const prefix = outside.slice(start, join.index)
    if (assistantDataPrefix.test(prefix.trim())) break
    if (!/^(?:수합[하해]|찾|검색|조회|열|보여)/.test(stem) && !beforeAction.test(prefix) &&
        !(stem.startsWith('잡') && meeting.test(prefix))) continue
    const action = conjugation[stem] ?? stem.replace(/하$/, '해').replace(/\s*주시?$/, '')
    parts.push(withoutAdditive(text.slice(start, join.index) + action + '줘'))
    start = join.index! + join[0].length
  }
  if (!parts.length) return null
  const last = text.slice(start).trim()
  const ending = outsideRequestLiterals(last) ?? ''
  const extra = extraTask.exec(ending)
  const distinctTasks = parts.length === 1 && !assistantDataPrefix.test(last) &&
    (Boolean(extra) || /할\s*일도/.test(additive.exec(ending)?.[0] ?? ''))
  parts.push(assistantDataPrefix.test(last) ? last : distinctTasks && extra
    ? last.slice(0, extra.index + extra[1].length) + last.slice(extra.index + extra[0].length)
    : withoutAdditive(last))
  return { parts, distinctTasks }
}

const dateRef = /(?<!\S)(같은\s*날짜|같은\s*날|그날|같은\s*기한|같은\s*마감일)(까지|에|로|으로)?(?=\s|$)/
const titleRef = /(?<!\S)(?:같은\s*제목|그\s*제목|이\s*내용)으로(?=\s|$)/
const unsupportedRef = /(?<!\S)(?:(?:같은|그|해당|이전)\s*(?:대상|수신자|사람|선생님|교사|학생|분들)|(?:그|해당|이)\s*(?:검색\s*)?결과로)/

function fields(command: WorkspaceCommand | null, basisDate: string) {
  if (command?.kind === 'calendar') return { title: command.title, date: command.date }
  if (command?.kind === 'collectionDraft' && !command.firstTurn?.dateIssue)
    return { title: command.title, date: command.firstTurn?.dueDate }
  if (command?.kind === 'task') {
    const task = sequenceTaskInput(command.prompt, basisDate)
    if (task) return { title: task.title, date: task.dueDate }
  }
}

export interface NoticeTime { allDay: boolean; startTime: string; endTime: string; location: string }
export interface LinkedFields { title: string; date?: string; noticeTime?: NoticeTime }

// 일정 요청 바로 뒤에서 명시적으로 요청한 안내만 초안으로 만든다.
// 참석자·원문·이전 수신자는 복사하지 않고 기존 교사 검색·선택과 전송 검토를 그대로 거친다.
const notify = new RegExp('^([가-힣]{2,5})\\s*(?:선생님|부장님|교사|쌤)(?:에게|께|한테)(?:도)?\\s+' +
  '(?:(?:그\\s*)?(?:(?:회의\\s*)?일정(?:을|도)?|회의(?:를|도)?)\\s+)?(?:메시지로\\s+)?(?:좀\\s+)?(?:알려|안내해|전해)\\s*' +
  assistantRequestEnding + '[.!?。！？]*$')
const noticeDraft = new RegExp('^(?:(?:회의\\s*)?일정\\s*|회의\\s*)?안내\\s*' + messageNoun +
  '\\s*초안(?:을)?\\s*(?:만들어|작성해|써|준비해)\\s*' + assistantRequestEnding + '[.!?。！？]*$')
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/
function meetingNotice(source: LinkedFields, basisDate: string): string | undefined {
  const { title, date, noticeTime: time } = source
  if (!date || resolveDraftDate(date, basisDate) !== date || !time ||
    !/^[가-힣a-zA-Z0-9 ]{1,80}$/.test(title) || !meeting.test(title + ' ') ||
    /학생|학번|이름|성명|선생님|상담|건강|사례|기록|전화|[0-9]\s*(?:반|번)|\d{4}/.test(title) ||
    title.match(draftDateWords) || typeof time.allDay !== 'boolean' ||
    !time.allDay && (!clock.test(time.startTime) || !clock.test(time.endTime) || time.startTime >= time.endTime) ||
    typeof time.location !== 'string' || time.location && !isCalendarSpace(time.location)) return
  const period = time.allDay ? '종일' : time.startTime + '–' + time.endTime
  return title + ' 일정을 안내드립니다. ' + [date, period, time.location].filter(Boolean).join(' · ')
}

// 지시어는 직전 요청에서 이미 분리된 날짜·제목에만 연결한다.
// 치환 후에도 같은 단일 명령으로 읽히고 요청한 필드에만 들어가는지 확인한다.
export function resolveLinkedRequest(part: string, previous: WorkspaceCommand | null, basisDate: string,
  confirmed?: LinkedFields) {
  const parse = (prompt: string) => ({ prompt, command: parseWorkspaceCommand(prompt, basisDate) })
  const outside = assistantDataPrefix.test(part) ? '' : outsideRequestLiterals(part) ?? ''
  const invalid = { prompt: part, command: null }
  if (unsupportedRef.test(outside)) return invalid
  const to = notify.exec(outside)
  if (previous?.kind === 'calendar' && (to || noticeDraft.test(outside))) {
    const name = to?.[1]
    if (name && /담임|모든|전체|전원|해당|같은|모두|다른|모임|참석|관련|우리|그분|아까|교직원/.test(name)) return invalid
    // 최종 접수 전에는 수신자 후보만 보인다. 수정된 정보가 불분명하면 예전 시각을 쓰지 않는다.
    const body = confirmed && meetingNotice(confirmed, basisDate)
    const next = parse((name ? name + ' 선생님께 ' : '') + (body ? '“' + body + '” ' : '') + '메시지 초안 작성해줘')
    if (next.command?.kind !== 'messageDraft' || next.command.body !== (body ?? '') ||
        next.command.firstTurn?.names.length !== (name ? 1 : 0) || next.command.firstTurn.names[0] !== name) return invalid
    return { ...next, scheduleNotice: true }
  }
  const day = dateRef.exec(outside), title = titleRef.exec(outside)
  if (!day && !title) return parse(part)
  const source = fields(previous, basisDate)
  if (!source) return invalid
  const { date, title: name } = confirmed ?? source
  const replacements: { at: number; count: number; value: string }[] = []
  if (day) {
    if (!date || outside.match(draftDateWords) || dateRef.test(outside.slice(day.index + day[0].length))) return invalid
    const deadline = day[2] === '까지' || /기한|마감/.test(day[1])
    replacements.push({ at: day.index, count: day[0].length, value: date + (deadline ? '까지' : '') })
  }
  if (title) {
    if (!name || !/^[가-힣a-zA-Z0-9 ]+$/.test(name) || name.match(draftDateWords) ||
      /학생|학번|선생님|교사|에게|한테|상담|기록|전화|학년|[0-9]\s*(?:반|번)|\d{4}/.test(name) ||
      titleRef.test(outside.slice(title.index + title[0].length))) return invalid
    const message = new RegExp(messageNoun).test(outside)
    // "이 내용으로 ○○ 선생님에게 메시지"도 받는 사람은 이번 문장에서 직접 쓴 경우만 사용한다.
    const recipient = message && title.index === 0
      ? /^\s+([가-힣]+\s*(?:선생님|교사|부장님)(?:에게|께|한테))(?=\s)/.exec(part.slice(title[0].length)) : null
    const value = message ? (recipient ? recipient[1] + ' ' : '') + '“' + name + '”' : name
    replacements.push({ at: title.index, count: title[0].length + (recipient?.[0].length ?? 0), value })
  }
  let prompt = part
  for (const { at, count, value } of replacements.sort((a, b) => b.at - a.at))
    prompt = prompt.slice(0, at) + value + prompt.slice(at + count)
  const result = parse(prompt), command = result.command
  const target = fields(command, basisDate)
  if (day && target?.date !== date) return invalid
  if (title && (command?.kind === 'messageDraft' ? command.body : target?.title) !== name) return invalid
  return result
}
