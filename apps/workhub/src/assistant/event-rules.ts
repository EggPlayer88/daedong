// 서류명은 event-evidence의 품목 검사를 한 번 더 통과해야 한다.
// 문서의 기한 표현은 비교·인용 전용이다. 행사일에서 날짜를 계산하거나 수합 기한을 정하지 않는다.
const timeAnchor = /(?:행사|출발|실시|종료|귀교|귀가|체험\s*학습|현장\s*체험\s*학습|수학\s*여행|활동|연수)(?:\s*일)?/
const relative = /(?:\d{1,3}\s*(?:일|주일?|개월)\s*(?:전|후)(?:\s*까지)?|(?:후|이후|부터)\s*\d{1,3}\s*(?:일|주일?|개월)\s*(?:이내|내|안에))/
const relativeTime = '(?:' + timeAnchor.source + '\\s*(?:기준\\s*)?)?' + relative.source +
  '|' + timeAnchor.source + '\\s*(?:전날|전일|당일|다음\\s*날|전)\\s*까지'
const calendar = /(?:20\d{2}\s*년\s*)?(?:1[0-2]|0?[1-9])\s*월\s*(?:3[01]|[12]\d|0?[1-9])\s*일(?:\s*\([월화수목금토일]\))?(?:\s*(?:오전|오후)?\s*\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?)?\s*까지/
const by = new RegExp('^(?:' + relativeTime + '|' + calendar.source + ')')
const deadlineField = /^(.+?)(?:\s*[(（|｜/]\s*|\s+)(?:제출\s*)?(?:기한|마감(?:일)?)\s*(?:은|는|[:：])?\s*(.+?)\s*[)）]?$/
const condition = /^(?:(?:이미|사전에?|기)\s*제출한\s*경우(?:에만|에는|에)?|(?:숙박형?|비숙박형?|당일형?|숙박을\s*포함한|우천|개별\s*귀가|교외|해외|희망자|참가자|불참자|기\s*제출자|신청자|해당자|사전\s*신청자|미성년자|인솔자|인솔\s*교사|대상자|해당\s*학생|참가\s*학생|보험\s*가입자)(?:\s*행사)?\s*(?:(?:의\s*)?경우(?:에만|에는|에)?|(?:인|일)\s*경우(?:에만|에는|에)?|(?:인|일)\s*때(?:에는|만)?|에\s*한(?:해|하여)|만(?:은)?|시(?:에만|에는)?)|필요\s*시|선택|권장)\s*[,，:]?\s*/
const person = /^(?:(?:각\s*)?(?:학급|학년)(?:의|별)?\s*)?(?:(?:담임|담당|인솔)\s*(?:교사|교원)|학급\s*담임|담임|학교장|참가\s*학생|학생|참가자|보호자|학부모)(?:은|는|이|가)\s*/
const recipient = /^(?:(?:담임|담당|인솔|주관)\s*(?:교사|교원|부서)|학교장|학교|담임)(?:에게|에|으로)\s*/
const verb = /^(제출|지참|준비|구비)(?:할\s*것|이?\s*필수(?:이다|입니다)?|해야\s*(?:한다|합니다|함)|하여야\s*(?:한다|합니다|함)|해\s*주세요|해요|한다|합니다|하세요|함|하도록\s*한다)?$/
const exempt = /^(제출|지참|준비|구비)(?:(?:을|를|이|가|은|는)?\s*(?:면제|생략|불필요|불요|제외)(?:한다|합니다|이다|입니다|함|된다|됩니다|할\s*수\s*있다)?|하지\s*(?:않아도\s*(?:된다|됩니다|됨)|않는다|않습니다))$/
const optional = /^제출(?:은\s*선택(?:이다|입니다)?|할\s*수\s*있(?:다|습니다|음)|을\s*권장(?:한다|합니다|함))$/
const obligation = /필수|반드시|해야|하여야|할것|하도록한다/
export type Rule = 'obligation' | 'condition' | 'exempt' | 'scope'
export type Difference = 'deadline' | 'condition' | 'exempt' | 'scope'

export function clauseText(text: string) {
  return text.replace(/^제\s*\d{1,3}\s*조(?:의\s*\d{1,2})?\s*(?:[（(](?:서류|자료|제출|필요|의무|기한|대상|준비|구비|절차|방법|시기|행사|준수|사항|준비물|참가|및|·|\s)+[)）])?\s*/, '')
    .replace(/^(?:단|다만)\s*[,，]\s*/, '').replace(/^[①-⑳]\s*/, '')
}

// '서류명 / 제출 기한: …'과 '서류명 제출 기한은 …'만 분리한다.
// 쉼표로 나열한 값, 다음 문단의 날짜를 다른 서류 전체에 일괄 적용하지 않는다.
export function splitDeadline(text: string) {
  const fieldParts = deadlineField.exec(text)
  if (!fieldParts) return
  const value = fieldParts[2].replace(/(?:입니다|이다)$/, '')
  if (by.exec(value)?.[0] !== value) return
  return { text: fieldParts[1], deadline: value }
}

export function submissionClause(text: string) {
  let body = text, deadline: string | undefined, limited = false, must = false
  const suffix = splitDeadline(text)
  if (suffix) { body = suffix.text; deadline = suffix.deadline }
  function modifiers() {
    for (let index = 0; index < 5; index++) {
      const term = condition.exec(body)?.[0]
      if (term) { limited = true; body = body.slice(term.length); continue }
      const due = !deadline && by.exec(body)?.[0]
      if (due) { deadline = due; body = body.slice(due.length).trim(); continue }
      const actor = person.exec(body)?.[0] ?? recipient.exec(body)?.[0]
      if (actor) { body = body.slice(actor.length); continue }
      if (body.startsWith('반드시')) { must = true; body = body.slice(3).trim(); continue }
      break
    }
  }
  modifiers()
  const implicit = exempt.exec(body)
  if (implicit) return { names: '', kind: /지참|준비/.test(implicit[1]) ? 'bring' as const : 'submit' as const,
    deadline, required: false, limited, waived: true }
  const main = body, before: { deadline?: string; limited: boolean; must: boolean } = { deadline, limited, must }
  for (const match of main.matchAll(/[을를은는이가]/g)) {
    // '참가 신청서'의 '가' 등은 조사가 아니므로 남은 부분 전체가 동작인지 검사한다.
    deadline = before.deadline
    limited = before.limited
    must = before.must
    body = main.slice(match.index + 1).trim()
    modifiers()
    const waiver = exempt.exec(body), choice = optional.test(body), direct = verb.exec(body)
    if (!waiver && !direct && !choice) continue
    const kind = /지참|준비/.test(waiver?.[1] ?? direct?.[1] ?? '') ? 'bring' as const : 'submit' as const
    const required = !waiver && !choice && (must || obligation.test(body.replace(/\s+/g, '')))
    return { names: main.slice(0, match.index), kind, deadline, required, limited: limited || choice, waived: Boolean(waiver) }
  }
  if (suffix) return { names: main, kind: 'submit' as const, deadline: suffix.deadline, required: false, limited: before.limited, waived: false }
}
