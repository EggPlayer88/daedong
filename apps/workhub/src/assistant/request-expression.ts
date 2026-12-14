// 명시적인 부탁의 종결만 공유한다. 본문을 바꾸거나 실행·대상 선택을 대신하지 않는다.
export const assistantRequestEnding = '(?:줘요?|주세요|주십시오|주시겠어요|줄래요?|주실래요|(?:줄|주실)\\s*수\\s*(?:있어요?|있나요|있을까요?|있으세요))'
// 동사 바로 앞의 독립된 부사만 소비한다. 검색어나 인용 본문 안의 '좀'은 원문이다.
export const requestSoftener = '(?:(?<!\\S)좀\\s+)?'
export const favorEnding = '부탁(?:해요?|합니다|드립니다|드려요)'
export const messageNoun = '(?:메시지|메세지|쪽지)'
// 별칭은 요청 구분자에서만 인식한다. 본문에 등장하는 단어를 일괄 치환하지 않는다.
export const draftNoun = `(?:${messageNoun}|(?:자료\\s*)?수합)`
export const draftLabel = new RegExp(String.raw`^(${draftNoun})\s*초안\s*[:：]([\s\S]*)$`)
export const embeddedDraftLabel = new RegExp(String.raw`(?:${draftNoun}|일정)\s*초안\s*[:：]`)
export const assistantDataPrefix = new RegExp(String.raw`^(?:(?:[^:：\r\n]+\s+)?(?:검색|찾기)|할\s*일\s*(?:추가|등록|작성)|(?:${draftNoun}|일정)\s*초안)\s*[:：]`)
export const collectEnding = String.raw`수합\s*${requestSoftener}(?:(?:해|요청해|받아)\s*${assistantRequestEnding}|(?:요청\s*)?${favorEnding})`

function outsideLiterals(text: string): string {
  return text.replace(/\[[^\]\r\n]*\]|“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'/g, ' ')
}

// ‘비가 오면’ 같은 전제와 별도 실행 지시를 제목·이름으로 넘기지 않는다.
// 인용한 본문·명시한 필드는 해석 대상에서 뺀다.
const chained = new RegExp('(?:열어|찾아|보여|바꿔|승인해|삭제해|공개해|보내|발송해|전송해|완료해|교환해|교체해|수합해)\\s*' +
  '(?:주고|주시고|' + assistantRequestEnding + '[.!?。！？,，]+)\\s+\\S')
export const draftSupplement = /[.!。！]\s*(?=(?:대상(?:자)?|제출\s*대상|수신자|받는\s*사람|제출\s*기한|기한|마감(?:일)?)\s*(?:은|는|[:：]))/
export function ambiguousWritingRequest(text: string): boolean {
  if (assistantDataPrefix.test(text)) return false
  const outside = outsideLiterals(text)
  // 질문 뒤의 ‘기한은 …’ 등은 초안 파서에서 중복·유효성을 따로 확인한다.
  return chained.test(outside.split(draftSupplement, 1)[0]) ||
    /(?:보내|공개하|전송하|제출하|완료하|저장하|수합하|만들|추가하|등록하)지\s*않고/.test(outside) ||
    /(?:만약|(?:라면|이면|으면|하면|되면|오면|가면|나면|주면|일\s*경우)(?=$|[\s,，.。!?！？;；:：]))/.test(outside)
}

// 콜론 뒤 명시 데이터와 인용문은 실행 요청 수에 넣지 않는다.
// 본문의 '자료 준비해 주세요'가 아니라 업무 종류까지 명시한 작성 요청만 센다.
export function hasMultipleAssistantRequests(text: string): boolean {
  if (assistantDataPrefix.test(text)) return false
  const outside = outsideLiterals(text)
  const task = '할\\s*일(?:로|에)?\\s*' + requestSoftener + '(?:만들어|작성해|추가해|등록해|넣어)'
  const calendar = '일정(?:\\s*초안)?(?:을|를|에|으로)?\\s*' + requestSoftener + '(?:만들어|작성해|추가해|등록해|잡아|넣어)'
  const draft = draftNoun + '(?:\\s*초안)?(?:을|를|으로)?\\s*(?:(?:하나|한\\s*건)\\s*)?' + requestSoftener + '(?:만들어|작성해|써|준비해|보내)'
  const endings = new RegExp('(?:(?:' + [task, calendar, draft].join('|') + ')\\s*' + assistantRequestEnding +
    '|' + collectEnding + ')(?=$|[\\s.!?。！？,，])', 'g')
  return [...outside.matchAll(endings)].length > 1
}
