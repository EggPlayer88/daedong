// 독립된 말머리만 뺀다. 제목·본문·따옴표 안의 ‘혹시’와 ‘혹시나’는 유지한다.
export function requestText(prompt: string, preserveContent = false) {
  const text = prompt.trim().replace(/^(?:비서야|AI야|부탁인데)\s*[,，]?\s*/, '')
  return preserveContent ? text : text.replace(/^혹시(?:[,，]\s*|\s+)/, '')
}
// 명시적인 부탁의 종결만 공유한다. 본문을 바꾸거나 실행·대상 선택을 대신하지 않는다.
const politeWish = '주시면\\s*(?:좋겠(?:어요|습니다)|감사하겠습니다)'
const finalWish = new RegExp(politeWish + '[.!?。！？]*$')
export const assistantRequestEnding = '(?:줘요?|주세요|주십시오|주시겠(?:어요|습니까|나요)|줄래요?|주실래요?|' +
  politeWish + '|(?:줄|주실)\\s*수\\s*(?:있어요?|있나요|있니|있을까요?|있으세요|있습니까|있겠(?:어요|습니까|나요|니)|있으실까요))'
// 동사 바로 앞의 독립된 부사만 소비한다. 검색어나 인용 본문 안의 '좀'은 원문이다.
export const requestSoftener = '(?:(?<!\\S)좀\\s+)?'
export const favorEnding = '부탁\\s*(?:해요?|합니다|드립니다|드려요|드릴게요)'
export const messageNoun = '(?:메시지|메세지|쪽지)'
// 수신자를 가리킬 때 직함만 제거하고 '그', '같은' 등을 이름으로 검색하지 않는다.
export const previousPeople = /^(?:(?:아까|방금)\s*)?(?:그|같은|이전|해당)\s*(?:선생님|교사|사람|분|대상|수신자)(?:들)?/
// 별칭은 요청 구분자에서만 인식한다. 본문에 등장하는 단어를 일괄 치환하지 않는다.
export const draftNoun = `(?:${messageNoun}|(?:자료\\s*)?수합)`
export const draftLabel = new RegExp(String.raw`^(${draftNoun})\s*초안\s*[:：]([\s\S]*)$`)
export const embeddedDraftLabel = new RegExp(String.raw`(?:${draftNoun}|일정)\s*초안\s*[:：]`)
export const assistantDataPrefix = new RegExp(String.raw`^(?:(?:[^:：\r\n]+\s+)?(?:검색|찾기)|할\s*일\s*(?:추가|등록|작성)|(?:${draftNoun}|일정)\s*초안)\s*[:：]`)
// 단일 요청과 겹친 요청을 같은 문법으로 구분한다. '자료 준비해 주세요'처럼 종류가 없는 본문은 세지 않는다.
const one = '(?:(?:하나|한\\s*건)(?:만)?\\s*)?' + requestSoftener
export const addEnd = one + '(?:(?:추가해|등록해|넣어|적어)\\s*' + assistantRequestEnding +
  '|(?:넣어|적어|추가해|등록해)\\s*(?:둬요?|놔요?|놓아\\s*주세요|놓으세요|두세요)|(?:추가|등록)\\s*' + favorEnding +
  '|(?:추가하고|등록하고|넣고)\\s*싶(?:어|어요|습니다))'
export const makeEnd = '(?:' + addEnd + '|' + one + '(?:(?:만들어|작성해|잡아)\\s*' + assistantRequestEnding +
  '|작성\\s*' + favorEnding + '|(?:만들고|작성하고|잡고)\\s*싶(?:어|어요|습니다)))'
export const taskTarget = '(?:(?<!\\S)(?:내|개인)\\s*)?할\\s*일(?:\\s*목록)?'
export const calendarTarget = '(?:일정(?:\\s*초안)?(?:을|를|에|으로)?|캘린더에)'
export const meetingEnd = '(회의|협의회|협의|연수|면담|모임|상담|간담회|설명회)(?:을|를)?\\s+' + one + '잡아\\s*' + assistantRequestEnding
export const draftEnd = '(?:\\s*초안)?(?:을|를|으로)?\\s*' + one +
  '(?:(?:만들어|작성해|써|준비해)\\s*' + assistantRequestEnding + '|(?:작성|준비)\\s*' + favorEnding +
  '|(?:만들고|작성하고|준비하고)\\s*싶(?:어|어요|습니다))'
export const messageChannel = '(?:' + messageNoun + '(?:을|를|로)?|메신저로)'
export const sendEnd = requestSoftener + '(?:보내|전해|전달해|전송해)\\s*' + assistantRequestEnding
export const collectEnding = '(?:수합|취합)(?:을)?\\s*' + requestSoftener + '(?:(?:해|요청해|받아)\\s*' + assistantRequestEnding +
  '|(?:요청\\s*)?' + favorEnding + ')'
export const gatherEnding = requestSoftener + '(제출\\s*받아|모아|받아|걷어)\\s*' + assistantRequestEnding

export function outsideLiterals(text: string): string {
  return text.replace(/\[[^\]\r\n]*\]|“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'/g, ' ')
}

// ‘비가 오면’ 같은 전제와 별도 실행 지시를 제목·이름으로 넘기지 않는다.
// 인용한 본문·명시한 필드는 해석 대상에서 뺀다.
const chained = new RegExp('(?:열어|찾아|보여|바꿔|승인해|삭제해|공개해|보내|발송해|전송해|전해|전달해|완료해|교환해|교체해|수합해|취합해|추가해|등록해|잡아|모아|받아|걷어)\\s*' +
  '(?:주고|주시고|' + assistantRequestEnding + '[.!?。！？,，]+)\\s*[^\\s.!?。！？,，]')
export const draftSupplement = /[.!。！]\s*(?=(?:대상(?:자)?|제출\s*대상|수신자|받는\s*사람|제출\s*기한|기한|마감(?:일)?)\s*(?:은|는|[:：]))/
export function ambiguousWritingRequest(text: string): boolean {
  if (assistantDataPrefix.test(text)) return false
  // 문장 끝의 ‘주시면 좋겠어요’만 부탁으로 본다. 앞에 붙은 ‘비가 오면’ 등은 그대로 검사한다.
  const outside = outsideLiterals(text).replace(finalWish, '')
  // 질문 뒤의 ‘기한은 …’ 등은 초안 파서에서 중복·유효성을 따로 확인한다.
  return chained.test(outside.split(draftSupplement, 1)[0].split(/[.!。！]\s*(?=(?:참석자|참여자)(?:은|는|[:：]))/, 1)[0]) ||
    /(?:취소|철회|삭제|승인)(?:하고|한\s*뒤|해\s*주고)(?=[\s,，])/.test(outside) ||
    /(?:지는?|진)\s*(?:않고|않은\s*채|말고|마세요)|(?:^|\s)안\s*(?:보내|전하|전달하|만들|받|걷|잡|넣|등록하|추가하|수합하|취합하)/.test(outside) ||
    /만약|(?:[가-힣]면(?<!서면|화면|도면|대면|장면)|[일한된될할날는]\s*경우|(?:취소|승인|확정|변경|우천|불참|완료|필요)\s*시|또는|혹은)(?=$|[\s,，.。!?！？;；:：])/.test(outside)
}

const endings = new RegExp('(?:' + [
  taskTarget + '(?:로|에)?\\s*' + makeEnd,
  calendarTarget + '\\s*' + makeEnd,
  draftNoun + draftEnd, messageChannel + '\\s*' + sendEnd, collectEnding, gatherEnding, meetingEnd,
].join('|') + ')(?=$|[\\s.!?。！？,，])', 'g')

// 콜론 뒤 명시 데이터와 인용문은 실행 요청 수에 넣지 않는다.
export function hasMultipleAssistantRequests(text: string): boolean {
  if (assistantDataPrefix.test(text)) return false
  return [...outsideLiterals(text).matchAll(endings)].length > 1
}
