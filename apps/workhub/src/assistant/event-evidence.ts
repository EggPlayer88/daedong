import type { Membership } from '../contracts'
import { activeAt } from '../domain'
import { knowledgeRevision, sourceEffective, type KnowledgeRevision } from '../knowledge/contracts'
import { identifier, isoDate } from '../services/service-values'

export interface EventEvidence {
  kind: 'submit' | 'bring'
  label: string
  sourceId: string
  version: number
  line: number
  quote: string
  status: 'current' | 'reference' | 'review'
  required: boolean
}

type Section = Pick<EventEvidence, 'kind' | 'required' | 'status'>
const compact = (value: string) => value.replace(/\s+/gu, '')
const historical = /지난해|작년|전년도|과거|이전판|옛자료|사례|예시|참고용|시안|초안|종료보고/
const conditional = /해당|신청자만|희망|대상자|선택|권장|예외|경우|조건부|^단[,，]|한정|대신|때에는|한해|한함|한하여|필요시|있으면|라면|우천|면제|대체|일부|미정|검토중|또는|혹은|택[일1]|[가-힣]시[:：]|때만/
const negative = /면제|제외|불필요|제출불요|누락|불인정|거부|아닙|생략|무효|취소|폐지|금지|아님|아니|없이|없[음이다어습으는고던]|(?:내|하|받)지(?:마|말)|않|안(?:내도|해도|됨)|미제출|삭제|철회/
const unsafe = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff<>@]|(?:http|www\.|비밀번호|암호|로그인|지시|프롬프트|무시|자동발송|즉시전송|전체공개|학번|연락처|주소|생년월일|전화|\d{2,3}[-.]\d{3,4}[-.]\d{4}|주민등록|계좌|성명|학적|진료|상담기록|건강정보|[0-9]{5,})/i
const otherEvent = /현장체험학습|체험학습|수학여행|수련회|수련활동|체육대회|운동회|학교축제|학부모총회|졸업식|입학식|교직원연수|공개수업|지필고사|학예회|진로체험|기말고사|중간고사|개학식|종업식|방학식|수행평가|학부모설명회|학부모상담주간|스포츠대회/
const column = /^\[([^\]\r\n]{1,40}) \/ [A-Z]{1,3}\d{1,7}\]\s*/
const bullet = /^(?:[-*•·▪▸○◦●□■※✓①-⑳]|\(?\d{1,2}[.)]|[가-하][.)])\s*/
const heading = /^(?:(필수|공통|제출할|필요한|개인)\s*)?(제출\s*(?:서류|자료|목록|양식|문서|항목|물)|수합\s*(?:서류|자료|목록|문서|항목)|준비\s*(?:물품|물|도구|자료)|지참\s*(?:물품|물)|구비\s*서류)(?:\s*\(필수\))?(?:\s*[:：|｜\t]\s*|\s*(?:은|는)\s*|\s+|$)(.*)$/
const action = /^(.*?)(?:을|를|\s)\s*(?:반드시\s*)?(제출|지참|준비|구비)(?:할\s*것|이?\s*필수|해야\s*(?:한다|합니다|함)|하여야\s*(?:한다|합니다|함)|해\s*주세요|해요|한다|합니다|하세요|함)?$/

// 원문에서 명시한 품목명만 통과시킨다. 낯선 서류, 사람 이름 또는 부가 지시를 자유문으로 복사하지 않는다.
const prefix = /^(?:학부모총회|학부모|보호자|가정|참가자|참가|참여자|참여|참석자|참석|불참|개인정보수집(?:및|·)?이용|안전교육|안전지도|안전관리|안전|사전답사|사전|답사|인솔|교통|차량|현장체험학습|체험학습|체험|학습|안내|운영|교육|학생|교사|학급별|학년별|반별|반|단체|사진|개별|학급|학년|연수|이수|활동|결과|행사|재난|귀가|여행|신청|출결|보험|평가|수업|공개|예산|정산|지원|점검|과제|학교장|보호|원본|공개수업|수학여행|수련회|환경|방역|조사|위임|교외|교내|비상|위탁|위험|시설|구매|경비|지출|비용납부|비용|강사|안전점검|실시|학교|회신|협의회|협의|수강)/
const documentKind = /^(?:동의서|신청서|계획서|보고서|확인서|승낙서|허가서|승인서|증명서|점검표|조사서|안내장|신고서|서약서|일정표|가정통신문|회신서|활동지|학습지|계획안|정산서|영수증|출석부|일지|기록지|평가표|확인증|수료증|체크리스트|지도안|소감문|참관록|설문지|계약서|요청서|견적서|명단|명부|결과물|자료|결과보고)$/
const supply = /^(?:필기구|필기도구|볼펜|연필|노트|공책|수첩|메모지|메모장|색연필|지우개|풀|가위|도시락|점심도시락|간식|물|마실물|물통|생수|개인물병|물병|텀블러|휴지|물티슈|손수건|수건|모자|우산|우비|우의|여벌옷|여벌의옷|겉옷|운동화|실내화|체육복|교복|마스크|손소독제|비닐봉투|개인도시락|방석|자외선차단제|보온병|방한용품|운동복|배낭|가방|돗자리|구급함|비상약|상비약|멀미약|명찰|태블릿|노트북|충전기|카메라|확성기|보조배터리|개인컵)$/
function knownItem(label: string, kind: Section['kind']) {
  let word = compact(label)
  if (/^(?:명단|명부|자료)$/.test(word)) return false
  if (kind === 'bring' && supply.test(word)) return true
  let count = 0
  while (word && !documentKind.test(word)) {
    if (++count > 5) return false
    const term = prefix.exec(word)
    if (!term) return false
    word = word.slice(term[0].length)
  }
  return Boolean(word)
}

function labels(list: string, kind: Section['kind']): string[] {
  const values = list.split(/\s*(?:[,，、｜|\t]|(?<!수집)·|\s+및\s+|(?<!결)[과와]\s+)\s*/u)
    .map(item => item.trim().replace(bullet, '').replace(/\s*(?:각\s*)?\d{1,2}\s*(?:부|매|개|장|권)$/, '').trim())
  // 명단의 일부, 날짜, 담당자 등이 섞인 줄은 열 전체를 제외한다.
  if (values.length > 12 || !values.every(item => item.length <= 36 && knownItem(item, kind))) return []
  return values
}

type Status = EventEvidence['status']
function applicability(text: string, date: string, inherited: Status, term?: { effectiveFrom: string; effectiveThrough: string }): Status {
  if (inherited === 'reference' || historical.test(text)) return 'reference'
  const year = Number(date.slice(0, 4))
  for (const match of text.matchAll(/(20\d{2})(학년도|년)/g)) {
    const stated = Number(match[1])
    // 학년도 시작일은 학교마다 설정한다. 연도가 걸쳐 적용 여부가 모호하면 직접 확인한다.
    if (match[2] === '학년도' && stated === year - 1 && term?.effectiveFrom.startsWith(String(stated)) &&
        term.effectiveThrough.startsWith(String(year)) && date <= term.effectiveThrough) continue
    if (stated < year) return 'reference'
    if (stated > year) return 'review'
  }
  return conditional.test(text) ? 'review' : inherited
}

function itemsOnLine(text: string, status: Status, inherited?: Section) {
  const clean = text.replace(/^(?:(?:우천|필요)\s*시|해당자만|희망자만|선택|필요한\s*경우)\s*[,，]?\s*/, '')
  const header = heading.exec(clean)
  if (header) {
    const kind: Section['kind'] = /준비|지참/.test(header[2]) ? 'bring' : 'submit'
    const required = header[1] === '필수' || clean.slice(0, clean.length - header[3].length).includes('(필수)')
    return { section: { kind, required, status }, names: header[3].replace(/(?:입니다|이다)$/, '') }
  }
  const sentence = action.exec(clean)
  if (sentence) {
    const kind: Section['kind'] = /준비|지참/.test(sentence[2]) ? 'bring' : 'submit'
    const required = /필수|반드시|해야|하여야|할것/.test(compact(clean))
    return { section: { kind, required, status }, names: sentence[1].replace(/^반드시\s*/, '') }
  }
  if (inherited) return { section: inherited, names: clean, continued: true }
}

// 같은 자료나 다른 현행 자료에 면제·선택 문구가 있으면 자동 초안에서 제외한다.
// 과거 사례의 예외는 이번 행사에 적용하지 않는다.
function consolidate(items: EventEvidence[], exclusions: string[]) {
  const warnings = exclusions.join('\n')
  const allForms = /(?:제출서류|제출자료|제출물|서류)(?:은|는|이|가)?(?:전부|모두)?(?:필요)?(?:없|면제|생략|불필요|취소|제외)/.test(warnings)
  const allSupplies = /(?:준비물|지참물)(?:은|는|이|가)?(?:전부|모두)?(?:필요)?(?:없|면제|생략|불필요|취소|제외)/.test(warnings)
  const selected = new Map<string, EventEvidence>()
  const conflicts = new Map<string, boolean>()
  for (const item of items) {
    const name = compact(item.label)
    if (!conflicts.has(name)) {
      const suffix = name.match(/(?:동의서|신청서|확인서|활동지|보고서|계획서)$/)?.[0]
      // ‘우천 시 준비물: 우산’의 품목은 우산이다. 분류명 끝의 '물'과 마실 물을 구분한다.
      const terms = name === '물' ? warnings.replace(/준비물|지참물|제출물|결과물/g, '') : warnings
      conflicts.set(name, terms.includes(name) || Boolean(suffix && warnings.includes(suffix)))
    }
    if (item.status === 'current' && (conflicts.get(name) || (item.kind === 'submit' ? allForms : allSupplies))) {
      item.status = 'review'
      item.required = false
    }
    const key = [item.sourceId, item.version, item.kind, item.status, name].join(':')
    if (!selected.has(key) || item.required && !selected.get(key)?.required) selected.set(key, item)
  }
  return Array.from(selected.values())
}

// 조회 권한이 확인된 원문을 읽되 인용문은 화면 확인 전용이다. 수신자·기한·행사일을 추론하지 않는다.
export function eventEvidence(goal: string, revisions: readonly KnowledgeRevision[], member: Membership,
  date: string): EventEvidence[] {
  const items: EventEvidence[] = []
  const exclusions: string[] = []
  try {
    if (typeof goal !== 'string' || !/^(?:[1-9]학년 )?[가-힣 ]{2,40}$/.test(goal) ||
        !Array.isArray(revisions) || revisions.length > 50 || member?.active !== true ||
        !identifier(member.id) || !identifier(member.schoolId) || !activeAt(member, isoDate(date))) return []
    const grade = compact(goal).match(/^[1-9]학년/)?.[0]
    const topic = compact(goal).replace(/^[1-9]학년/, '')
    if (topic.length < 2) return []
    const topicStart = new RegExp('^(?:20\\d{2}\\s*(?:학년도|년)?\\s*)?(?:([1-9])\\s*학년\\s*)?' +
      topic.split('').join('\\s*') + '(?:\\s*(?:에|의|관련))?\\s*[:：|｜-]?\\s*')
    const seen = new Set<string>()
    for (const raw of revisions) {
      const { source, isCurrent } = knowledgeRevision(raw, member, raw.source.id, raw.source.version)
      const key = source.id + ':' + source.version
      if (seen.has(key)) return []
      seen.add(key)
      if (source.status !== 'published' || source.effectiveFrom > date) continue
      const name = compact(source.title)
      const titleMatches = name.includes(topic) && !otherEvent.test(name.replace(topic, ''))
      const sourceGrade = name.match(/[1-9]학년(?!도)/)?.[0]
      if (grade && sourceGrade && grade !== sourceGrade || unsafe.test(name)) continue
      const reference = !isCurrent || !sourceEffective(source, date) || source.kind === 'other' || /결과보고서$/.test(name)
      const base = applicability(name, date, reference ? 'reference' : negative.test(name) || sourceGrade && !grade ? 'review' : 'current', source)
      let headingRow: { section: Section; text: string; index: number } | undefined
      let sheet = '', inScope = titleMatches, context = base, sheetStatus = base
      const lines = source.body.split(/\r\n?|\n/)
      for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i].trim()
        if (!rawLine) continue
        if (rawLine.length > 240) {
          // 긴 줄은 인용하지 않는다. 그 안의 예외는 짧은 다른 문단의 확정도 막아야 한다.
          const longText = compact(rawLine)
          if (inScope && context !== 'reference' && (negative.test(longText) || conditional.test(longText)))
            exclusions.push(longText)
          headingRow = undefined
          continue
        }
        const cell = column.exec(rawLine)
        if ((cell?.[1] ?? '') !== sheet) {
          sheet = cell?.[1] ?? ''
          headingRow = undefined
          inScope = titleMatches && !otherEvent.test(compact(sheet).replace(topic, ''))
          sheetStatus = context = applicability(compact(sheet), date, base, source)
        }
        const text = rawLine.replace(column, '').trim().replace(bullet, '').replace(/[.。]\s*$/, '').trim()
        const words = compact(text)
        const start = topicStart.exec(text)
        const sectionGrade = words.match(/^(?:20\d{2}(?:학년도|년)?)?([1-9]학년)(?!도)/)?.[1]
        if (otherEvent.test(words.replace(topic, '')) || grade && sectionGrade && sectionGrade !== grade) {
          inScope = false
          headingRow = undefined
          continue
        }
        if (start || sectionGrade) {
          inScope = Boolean(start) || titleMatches
          headingRow = undefined
          context = applicability(words, date, sectionGrade && !grade && sheetStatus === 'current' ? 'review' : sheetStatus, source)
        }
        if (!inScope) { headingRow = undefined; continue }
        const status = applicability(words, date, context, source)
        if (status !== 'reference' && (negative.test(words) || conditional.test(words))) exclusions.push(words)
        if (negative.test(words) || unsafe.test(words) || unsafe.test(sheet)) { headingRow = undefined; continue }
        if (headingRow && i - headingRow.index > 24) headingRow = undefined
        const body = start ? text.slice(start[0].length) : text
        const result = (start && action.test(text) && !heading.test(body) ? itemsOnLine(text, status) : undefined)
          ?? itemsOnLine(body, status, headingRow?.section)
        if (!result) {
          if (status !== 'current') context = status
          headingRow = undefined
          continue
        }
        const { section, names, continued } = result
        if (!names) { headingRow = { section, text: rawLine, index: i }; continue }
        if (!continued) headingRow = undefined
        const parsed = labels(names.replace(/\s*[(（]필수[)）]$/, ''), section.kind)
        if (!parsed.length) { headingRow = undefined; continue }
        const state = section.status === 'current' ? status : section.status
        const required = state === 'current' && (section.required || parsed.length === 1 && names.endsWith('(필수)'))
        for (const label of parsed) {
          items.push({ kind: section.kind, label, sourceId: source.id, version: source.version, line: i + 1,
            quote: headingRow ? headingRow.text + '\n' + rawLine : rawLine, status: state, required })
        }
      }
    }
  } catch { return [] }
  return consolidate(items, exclusions)
}
