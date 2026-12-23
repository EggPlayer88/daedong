import { draftDateWords, resolveDraftDate } from './draft-date'
import { assistantRequestEnding, favorEnding } from './request-expression'

// 요청자가 말한 학교 업무 이름만 제안에 쓴다. 학사 일정 등록 여부를 추정하지 않는다.
// 학생·교사명, 임의의 문장 또는 학교별 제출 요건을 작성기로 넘기지 않는다.
const topics = [
  '현장체험학습', '체험학습', '수학여행', '수련회', '수련활동', '진로 체험', '진로 체험학습',
  '학부모 총회', '학부모 설명회', '학부모 상담 주간', '교육과정 설명회', '학교 설명회',
  '학교 축제', '축제', '체육대회', '운동회', '졸업식', '입학식', '개학식', '방학식', '종업식',
  '학년 협의회', '교과 협의회', '교직원 회의', '학년 회의', '공개 수업', '수업 공개',
  '교직원 연수', '교사 연수', '연수', '지필고사', '중간고사', '기말고사', '수행평가', '업무 인수인계',
  '학교 행사', '학년 행사', '진로의 날', '스포츠 대회', '학예회', '학부모 공개 수업', '교육과정 협의회',
].sort((a, b) => b.length - a.length)
const datePrefix = new RegExp('^(' + draftDateWords.source + '|(?:이번|다음)(?:주|달))(?:에|의)?', 'u')
const deadline = /[.,，。!！](?:수합|제출)(?:기한|마감일?)(?:은|는|[:：])(.+?)(?:까지)?(?:야|이야|예요|이에요|입니다)?[.!。！]*$/
const day = new RegExp('^(?:' + draftDateWords.source + ')$', 'u')
const ending = new RegExp('(?:알아서|한꺼번에|한번에|같이|함께)?(?:좀)?' +
  '(?:(?:정리해|도와|챙겨|계획해|나눠|준비(?:좀)?해|뽑아|만들어|작성해)' + assistantRequestEnding +
  '|(?:정리|준비)?' + favorEnding + ')[.!?。！？]*$')
const ready = /^(?:사전)?(?:준비|준비할일|준비해야할일|준비사항|준비과정|준비업무|관련업무|할일|해야할일|챙길일|체크리스트|준비체크리스트|업무목록|준비목록|준비할것|준비할서류|준비할자료|필요한서류|필요한자료)(?:들)?(?:을|를|도)?$/
const materials = '(?:자료|서류|문서|양식|제출물|제출서류|제출자료|것|거)(?:들)?'
const check = new RegExp('^(?:학교)?(?:자료실에서|자료에서)?(?:준비해야할|준비할|필요한|확인할|관련|챙겨야할|챙길)?' +
  '(?:규정|매뉴얼|지침|업무편람|안내문|' + materials + ')(?:을|를)?' +
  '(?:확인(?:하고|해서|한뒤)|찾(?:고|아보고|아본뒤|아서)|검색(?:하고|해서)|와|과|랑|이랑|하고)')
const gather = new RegExp('^(?:(?:관련|담당|다른)?(?:선생님|쌤|교사|담임)(?:들)?(?:께|한테서?|에게서?|으?로부터))?' +
  '(?:제출)?(?:받아야(?:하는|할)|받을|수합할|수합해야(?:하는|할)|모을|모아야(?:하는|할)|걷을)' +
  materials + '(?:목록)?(?:을|를|도|까지)?$')

type GoalCandidate = { goal: string; parts: string[]; hasCheck: boolean } | { message: string }

// 「현장체험학습 서류 확인하고 받을 자료 정리해 줘」처럼 목적이 분명한 한 문장만 받는다.
// 전체 문장이 맞아야 한다. 예시·인용·부정·조건·별도 지시가 섞이면 일부만 떼어 쓰지 않는다.
export function goalPlanCandidate(text: string, basisDate: string): GoalCandidate | undefined {
  if (typeof text !== 'string' || text.length > 240 || /[\r\n]/.test(text)) return
  const compact = text.replace(/[ \t]/g, '').replace(/^혹시[,，]?/, '')
  const due = deadline.exec(compact)
  const action = ending.exec(due ? compact.slice(0, due.index) : compact)
  if (!action) return
  const request = compact.slice(0, action.index)
  const when = datePrefix.exec(request)
  let rest = request.slice(when?.[0].length ?? 0)
  const grade = /^[1-9]학년/.exec(rest)?.[0]
  if (grade) rest = rest.slice(grade.length)
  const topic = topics.find(name => rest.startsWith(name.replace(/ /g, '')))
  if (!topic) return
  rest = rest.slice(topic.replace(/ /g, '').length)
    .replace(/^(?:(?:이|가)?(?:있는데요?|있어서|예정인데요?|예정이라)|가는데요?|인데요?|이라서|이라|관련해서|관련|을위해|를위해|에서|에|전(?:에)?|을|를)?[,，]?(?:그전에|미리)?/, '')
    .replace(/^준비(?:하려고하는데요?|에)[,，]?/, '')
  const hasCheck = check.test(rest)
  const body = rest.replace(check, '').replace(/^[,，]?(?:그리고)?/, '')
  const collect = gather.test(body) || hasCheck && /^(?:자료|서류|문서)?수합(?:초안)?(?:을|도)?$/.test(body)
  const prepare = !rest && action[0].startsWith('준비')
  if (!collect && !prepare && !ready.test(body)) return

  // 행사일은 수합·개인 할 일의 마감일이 아니다. 날짜가 잘못됐다면 계획을 만들지 않는다.
  if (!resolveDraftDate('오늘', basisDate) ||
      when && !/^(?:이번|다음)(?:주|달)$/.test(when[1]) && !resolveDraftDate(when[1], basisDate))
    return { message: '행사 날짜와 요일을 확인해 주세요. 날짜 없이 준비할 일을 요청해도 됩니다.' }
  // '제출 기한은 …'으로 직접 지정한 날짜만 수합 단계에 전달한다.
  if (due && !collect) return { message: '누구에게 어떤 자료를 받을지 확인한 뒤 수합 기한을 정해 주세요.' }
  const dueDate = due && day.test(due[1]) && resolveDraftDate(due[1], basisDate)
  if (due && (!dueDate || dueDate < basisDate || /^[월화수목금토일]요일$/.test(due[1])))
    return { message: '제출 기한을 오늘 이후의 날짜로 한 번만 적어 주세요. 다음 주 금요일처럼 적어도 됩니다.' }
  const goal = grade ? grade + ' ' + topic : topic
  const parts = [
    '학교 자료 검색: ' + topic,
    '할 일 추가: ' + goal + (collect ? ' 제출 자료와 담당자 확인' : ' 준비 사항 확인'),
  ]
  if (collect) parts.push('수합 초안: 제목: ' + goal + ' 자료' + (dueDate ? ', 기한: ' + dueDate : ''))
  return { goal, parts, hasCheck }
}
