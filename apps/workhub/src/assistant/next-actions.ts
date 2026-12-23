import type { HomeKind, HomeOverview } from '../home/overview'
import type { PageId } from '../modules'
import { copyWorkflowResult, type WorkflowResult } from '../app/workflow-results'

export type NextPage = 'messages' | 'collections' | 'calendar' | 'cooperation' | 'students'
export interface WorkTarget {
  page: NextPage
  id: string
  version?: number
  label: string
  note: string
}
export type WorkHint = Pick<WorkTarget, 'page' | 'label' | 'note'> & { open: () => boolean }

const homeLabels: Record<HomeKind, [NextPage, string]> = {
  collection: ['collections', '제출할 수합 확인'],
  supplement: ['collections', '보완 요청 확인'],
  message: ['messages', '안 읽은 대화 확인'],
  cooperation: ['cooperation', '협업 요청 확인'],
  student_followup: ['students', '수업 기록 확인'],
}

// 홈에 이미 도착한 범위만 사용한다. 제목·본문·교사명은 비서 제안이나 AI 요청으로 복사하지 않는다.
export function homeTargets(data: HomeOverview | undefined, date: string, pages: readonly PageId[]): WorkTarget[] {
  if (!data || !Array.isArray(data.items) || !Array.isArray(data.unavailable) || !Array.isArray(pages) ||
      !pages.includes('home') || !pages.includes('assistant') || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return []
  const ranked = data.items.flatMap(row => {
    if (!row || !Object.hasOwn(homeLabels, row.kind) || typeof row.sourceId !== 'string' || !row.sourceId.trim() ||
        data.unavailable.includes(row.kind)) return []
    const count = data.counts?.[row.kind]
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count <= 0) return []
    const [page, label] = homeLabels[row.kind]
    if (!pages.includes(page)) return []
    const due = row.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(row.dueDate) ? row.dueDate : ''
    const urgent = row.priority === 'urgent'
    const note = due && due < date ? '기한 지남' : due === date ? '오늘 마감' : urgent ? '긴급'
      : due ? due.slice(5).replace('-', '/') + ' 마감' : '홈'
    const rank = urgent ? 0 : due && due <= date ? 1 : row.kind === 'supplement' ? 2 : 3
    return [{ rank, due, target: { page, label, note, id: row.sourceId } }]
  })
  ranked.sort((a, b) => a.rank - b.rank || (a.due || 'z').localeCompare(b.due || 'z'))
  const selected: WorkTarget[] = []
  for (const { target } of ranked) {
    if (!selected.some(item => item.page === target.page)) selected.push(target)
    if (selected.length === 2) break
  }
  return selected
}

// 해당 작성기에서 확인한 서버 결과 하나만 원본 재조회에 쓴다. 여러 대화 중 하나를 임의로 고르지 않는다.
export function resultTarget(raw: WorkflowResult, scope: string, source: string): WorkTarget | undefined {
  const value = copyWorkflowResult(raw)
  if (!value || !scope || value.scope !== scope) return
  if (source === 'messages' && value.kind === 'message' && value.deliveries.length === 1)
    return { page: source, id: value.deliveries[0].threadId, label: '보낸 대화 확인', note: '전송 완료' }
  if (source === 'collections' && value.kind === 'collection') {
    if (value.action !== 'save_draft' && value.requestId !== value.resourceId) return
    if (value.action === 'publish') return { page: source, id: value.requestId, label: '제출 현황 보기', note: '수합 공개' }
    if (value.action === 'create' || value.action === 'update')
      return { page: source, id: value.requestId, label: '수합 초안 검토', note: '저장 완료' }
    if (value.action === 'save_draft') return { page: source, id: value.requestId, label: '제출 이어하기', note: '초안 저장' }
  }
  if (source === 'calendar' && value.kind === 'calendar' && value.action !== 'cancel')
    return { page: source, id: value.eventId, version: value.eventVersion, label: '일정에서 후속 업무 준비', note: '일정 저장' }
  if (source === 'cooperation' && value.kind === 'cooperation' && ['accept','create','request_completion'].includes(value.action))
    return { page: source, id: value.requestId, label: '협업 진행 확인', note: '최근 처리' }
}

function requestWords(prompt: string) {
  if (typeof prompt !== 'string' || prompt.length > 100 || /[\r\n]/.test(prompt.trim())) return
  return prompt.trim().replace(/[ \t]+/g, '').replace(/[.!?。！？]+$/u, '')
    .replace(/^(?:혹시|비서야|AI야)[,，]?/, '')
    .replace(/(?:줄수있(?:어|어요|나요|을까요)|주실수있(?:나요|을까요)|줄래요?|주시겠어요)$/, '줘')
}

const progressRequest = /^(?:내|지금|현재|이대화의|이대화에서)?(남은업무|미완료업무|아직못한업무|완료한업무|완료된업무|처리한업무|업무처리결과|처리결과|업무현황)(?:만|을|를)?(?:좀|다시)?(?:보여줘|보여주세요|확인해줘|확인해주세요|알려줘|알려주세요)?$/

export function progressFilter(prompt: string): 'all' | 'remaining' | 'done' {
  const request = progressRequest.exec(requestWords(prompt) ?? '')?.[1]
  if (request && /^(남은|미완료|아직)/.test(request)) return 'remaining'
  if (request && /^(완료|처리한)/.test(request)) return 'done'
  return 'all'
}

export function followupIntent(prompt: string) {
  const text = requestWords(prompt)
  if (!text) return
  if (progressRequest.test(text)) return 'progress'
  if (/^(?:내|지금|현재|이대화의)?(?:진행중인업무|진행중인일|진행상황|업무진행상황|업무진행현황|이대화의업무현황|하던일|작성중인업무|아까하던일)(?:을|를)?(?:좀|다시)?(?:보여줘|보여주세요|확인|알려줘|알려주세요)?$/.test(text)) return 'progress'
  if (/^(?:(?:오늘|지금|이제)?(?:무엇|뭐|어떤일|무슨일|어떤업무)부터(?:할까|해야할까|하면될까|하면좋을까|시작할까)요?|(?:다음할일|다음업무|먼저할일|우선순위)(?:을|를)?(?:좀)?(?:추천해|알려|보여)(?:줘|주세요))$/.test(text)) return 'priorities'
  if (/^(?:이|지금보는|현재|열어둔)(?:자료)?수합(?:의|에서)?(?:아직)?(?:안낸|제출안한|미제출)(?:자|분|사람|교사|선생님)?(?:들)?(?:께|에게|한테)?(?:제출)?(?:안내|알림|메시지|독촉)(?:메시지|문자|문구)?(?:초안)?(?:을|를)?(?:좀)?(?:해|써|작성해|준비해|보내|만들어)(?:줘|주세요)$/.test(text)) return 'remind'
  if (/^(?:이|방금본|방금확인한|지금본|열어둔)(?:회의|일정)(?:의|에서)?(?:후속업무|후속작업|할일과수합|준비할일)(?:를|을)?(?:좀)?(?:준비해|정리해|만들어|도와)(?:줘|주세요)$/.test(text)) return 'meeting'
  if (/^(?:자료)?(?:수합)?(?:미제출(?:자|교사|선생님)?|(?:아직)?(?:안낸|제출하지않은|제출안한)(?:분|선생님|교사))(?:들)?(?:에게|한테|께)?(?:안내|독촉|제출안내)(?:메시지|쪽지|문구)?(?:초안)?(?:을|를)?(?:좀)?(?:작성해|준비해|보내|만들어|써|해)?(?:줘|주세요)?$/.test(text)) return 'remind'
  if (/^회의(?:후속업무|후속작업|후할일과수합)(?:를|을)?(?:좀)?(?:준비해|시작해|만들어|정리해)(?:줘|주세요)$/.test(text)) return 'meeting'
}
