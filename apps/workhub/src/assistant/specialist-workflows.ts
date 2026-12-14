import type { PageId } from '../modules'
import { assistantRequestEnding, favorEnding, requestSoftener } from './request-expression'
import { draftDateWords, resolveDraftDate } from './draft-date'

// 대화는 작업의 입구만 고른다. 실제 대상·판·권한·승인은 각 업무의 현재 서버 응답으로 확인한다.
export const specialistWorkflows = {
  handoverManual: { page: 'documents', title: '인수인계 매뉴얼', aliases: ['인수인계 매뉴얼', '인계 매뉴얼', '인수인계 문서'], steps: ['업무·일정·처리 순서 정리', '참고 문서·미결 사항·연락처 확인', '비공개 초안 저장 후 공유 여부 선택'] },
  timetableView: { page: 'timetable', title: '날짜별 시간표', aliases: ['날짜별 시간표', '오늘 시간표'], steps: ['날짜와 교사·학급 선택', '확정 수업과 변경 이력 확인', '필요한 수업 선택'] },
  timetableExchange: { page: 'timetable', title: '교환 요청·승인', aliases: ['시간표 교환', '시간표 교환 요청', '수업 교환', '시간표 교환 승인', '시간표 교체', '수업 교체'], steps: ['변경할 수업 선택', '후보·충돌 확인', '당사자 동의·담당자 승인'] },
  timetableSubstitute: { page: 'timetable', title: '대강 요청', aliases: ['대강 요청', '수업 대강'], steps: ['대상 수업과 담당 교사 선택', '겹치는 수업·영향 확인', '당사자 동의와 별도 승인'] },
  timetablePublish: { page: 'timetable', title: '시간표 확정·공개', aliases: ['시간표 확정', '시간표 공개'], steps: ['편성안과 적용 기간 선택', '변경되는 수업·충돌 비교', '검토한 판으로 공개 확인'] },
  timetablePrepare: { page: 'timetable', title: '시간표 편성 준비', aliases: ['시간표 준비', '시간표 편성 준비'], steps: ['대상 학기 선택', '공간·학급·수업·시수 점검', '기준판 확인'] },
  teachingRecords: { page: 'students', title: '수업·학생 기록', aliases: ['수업 기록', '관찰 기록', '학생 기록 작성'], steps: ['담당 수업·학생 직접 선택', '원문 근거와 기록 시점 확인', '기록 저장 또는 AI 초안 검토'] },
  teachingAssessment: { page: 'students', title: '평가 기록', aliases: ['평가 기록', '수업 평가'], steps: ['수업·학생 선택', '평가 기준판과 근거 확인', '평가 기록 검토·저장'] },
  teachingActivity: { page: 'students', title: '활동 자료·CSV', aliases: ['활동 자료', '활동 CSV', '활동 자료 가져오기'], steps: ['수업과 원본 파일 선택', '학생 연결·자료 오류 비교', '확인한 자료 반영'] },
  schoolSettings: { page: 'schoolAdmin', title: '학교 기초 자료', aliases: ['학교 기초 자료', '학급 관리', '교과 관리', '학년도 관리'], steps: ['현재 학년도와 원본 조회', '바꿀 항목·기간 선택', '변경 비교 후 저장'] },
  schoolRoster: { page: 'schoolAdmin', title: '교사 명부·배정', aliases: ['교사 명부', '가입 전 교사 명부', '담임 배정'], steps: ['교사·학급 명부 확인', '대상과 배정 기간 선택', '변경 검토·저장'] },
  schoolMembership: { page: 'schoolAdmin', title: '교사 소속 연결', aliases: ['교사 소속', '교사 소속 연결'], steps: ['허용된 연결 후보 조회', '계정과 명부 직접 대조', '기존 권한 안에서 연결 확인'] },
  schoolTransition: { page: 'schoolAdmin', title: '업무 인계·학년도 전환', aliases: ['업무 인계', '공식 담당 인계', '학년도 전환'], steps: ['원본과 인계할 범위 선택', '받는 사람·영향 미리보기', '필요한 확인·수락 진행'] },
} as const satisfies Record<string, { page: PageId; title: string; aliases: readonly string[]; steps: readonly string[] }>
export type SpecialistTask = keyof typeof specialistWorkflows
export type SpecialistPage = typeof specialistWorkflows[SpecialistTask]['page']
export type TimetableHint = { date: string; period?: number; reason?: string }
export type SpecialistCommand = { kind: 'specialist'; task: SpecialistTask; timetableHint?: TimetableHint }
export function specialistWorkflow(task: unknown) {
  return typeof task === 'string' && Object.hasOwn(specialistWorkflows, task) ? specialistWorkflows[task as SpecialistTask] : undefined
}
export function specialistStarters(profile: string): readonly string[] | undefined {
  if (profile === 'timetable') return ['날짜별 시간표 보여줘', '시간표 교환 요청 준비해줘', '시간표 확정 검토 열어줘']
  if (profile === 'teaching') return ['수업 기록 준비해줘', '평가 기록 보여줘', '활동 자료 가져오기 시작해줘']
  if (profile === 'administration') return ['학교 기초 자료 보여줘', '교사 명부 보여줘', '업무 인계 준비해줘']
  return undefined
}

// 명시한 날짜로 조회할 주만 정한다. 교시·사유는 교사가 원본 수업을 고를 때 볼 단서다.
// 다른 사람의 수업, 조건문, 동의나 승인 명령까지 부분 일치시키지 않는다.
const day = '(?:내\\s+)?(?<date>' + draftDateWords.source + ')(?:에)?\\s*'
const period = '(?:내\\s+)?(?:(?<period>\\d{1,2})\\s*교시(?:에)?\\s*)?'
const reason = '(?<reason>출장|연수|회의|행사|공가)(?:이?라서?|이어서?|으?로|\\s*때문에|(?:이|가)\\s*있어서)\\s*'
const subject = '(?:(?:내\\s+)?(?<subject>수업|시간표)(?:을|를)?\\s*)?'
const wish = '고\\s*싶(?:어|어요|습니다)'
const verb = requestSoftener + '(?<verb>바꾸' + wish + '|바꿔\\s*' + assistantRequestEnding +
  '|(?:교환|교체|대강)(?:\\s*(?:요청|신청))?(?:을|를)?\\s*' + requestSoftener +
  '(?:(?:해|도와|준비해)\\s*' + assistantRequestEnding + '|하' + wish + '|' + favorEnding + '))$'
// 사유는 한 곳에만 허용한다. 임의의 수식어나 교사명은 버리지 않는다.
const replacements = [
  day + period + subject,
  reason + day + period + subject,
  day + reason + period + subject,
  day + period + reason + subject,
  day + period + subject + reason,
].map(order => new RegExp('^' + order + verb, 'u'))
type Clarification = { kind: 'clarify'; message: string }
export function parseSpecialistCommand(text: string, basisDate: string): SpecialistCommand | Clarification | null {
  const change = replacements.find(pattern => pattern.test(text))?.exec(text)?.groups
  if (change && (change.subject || (change.period && /^(?:교환|교체|대강)/.test(change.verb)))) {
    const date = resolveDraftDate(change.date, basisDate)
    if (!date || /^[월화수목금토일]요일$/.test(change.date) || change.period && !Number(change.period))
      return { kind: 'clarify', message: '변경할 날짜와 교시를 확인해 주세요. 예: 다음 주 화요일 3교시 수업 교체해줘' }
    const timetableHint: TimetableHint = { date }
    if (change.period) timetableHint.period = Number(change.period)
    if (change.reason) timetableHint.reason = change.reason
    return { kind: 'specialist', task: change.verb.startsWith('대강') ? 'timetableSubstitute' : 'timetableExchange', timetableHint }
  }
  const ending = `${requestSoftener}(?:열어|보여|준비해|시작해)\\s*${assistantRequestEnding}`
  if (new RegExp(`^(?:인수인계\\s*(?:매뉴얼|문서)|인계\\s*매뉴얼)(?:을|를)?\\s*${requestSoftener}(?:만들어|작성해)\\s*${assistantRequestEnding}$`).test(text))
    return { kind: 'specialist', task: 'handoverManual' }
  // 자연스러운 변경 부탁도 선택 화면만 연다. 수업·교사·시각은 추정하거나 확정하지 않는다.
  if (new RegExp(`^(?:내\\s*)?(?:시간표|수업)(?:을|를)?\\s*(?:바꿔|(?:교체|교환)(?:를|을)?\\s*(?:해|도와))\\s*${assistantRequestEnding}$`).test(text))
    return { kind: 'specialist', task: 'timetableExchange' }
  for (const [task, workflow] of Object.entries(specialistWorkflows)) {
    for (const alias of workflow.aliases) {
      const label = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*')
      if (new RegExp(`^${label}(?:\\s*(?:화면|검토))?\\s*(?:을|를)?\\s*${ending}$`, 'i').test(text))
        return { kind: 'specialist', task: task as SpecialistTask }
    }
  }
  return null
}
