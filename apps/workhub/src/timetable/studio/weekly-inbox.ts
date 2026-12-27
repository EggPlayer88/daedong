import type { SupabaseConnection } from '../../connection/supabase-connection'
import { ServiceError } from '../../services/service-values'
import { exchangeConsentSummary } from '../exchange-inbox'
import { createTimetableInterventionsServer } from '../interventions-server'
import { interventionLabels } from '../interventions-domain'
import type { InterventionRequest, InterventionsView } from '../interventions-contracts'
import { timetableDateOffset, timetableLocalDate, timetableWeekStart } from '../operations-calendar'
import { CHAIN_WEEK_REQUIRED, exchangeRestriction } from '../operations-chain'
import type { ExchangeRequestView, OperationsView } from '../operations-contracts'
import { createTimetableOperationsServer } from '../operations-server'
import { rawSubject } from './edit-impact'

export const inboxLabels = { approval:'내 승인', consent:'내 동의', waiting:'대기 중' } as const
export type InboxAction = keyof typeof inboxLabels
export type InboxItem = {
  requestId: string; date: string; expires: number; mode: 'exchange'|'interventions'
  action: InboxAction; label: string; detail: string
}
type Request = ExchangeRequestView | InterventionRequest
const labels = { move:'이동', swap:'교환', chain:'연쇄 교환', ...interventionLabels }
const order = { approval:0, consent:1, waiting:2 }

export function inboxWeek(date:string) {
  const from = timetableWeekStart(date)
  return {from, until:timetableDateOffset(from,7)}
}

// 요청 종류마다 서버가 허용한 응답만 분류한다. 본인 신청 여부는 같은 계정의 다른 소속까지 포함한다.
function classify(row:Request, memberId:string, mode:InboxItem['mode']):InboxAction {
  const viewer = row.participants.find(p=>p.id===memberId)
  if (row.state==='awaiting_consent' && viewer?.response==='pending' &&
      row.actions.some(a=>a==='accept'||a==='reject')) return 'consent'
  const selfApproval = mode==='exchange' && 'canSelfApprove' in row && row.canSelfApprove===true
  const needsOtherApprover = row.requesterIsViewer || row.requester.id===memberId || (mode==='interventions'||row.kind==='chain') && viewer
  if (row.state==='awaiting_approval' && (!needsOtherApprover || selfApproval) &&
      row.participants.length && row.participants.every(p=>p.response==='accepted') &&
      row.actions.some(a=>a==='approve'||a==='rejectApproval')) return 'approval'
  return 'waiting'
}

// 강좌명은 자유 입력이다. 명부·사유·시각을 그대로 옮기지 않고 학급과 확인한 교과명만 보여 준다.
function detail(row:Request, action:InboxAction) {
  const pick = 'input' in row && row.input.kind==='replace_course' ? row.input.pick : undefined
  const changes = row.changes
  const group = (name:string) => {
    const match = name.trim().match(/^([1-9]\d?)\s*(?:학년|[-–])\s*([1-9]\d?)\s*반?$/)
    return match ? match[1]+'-'+match[2] : ''
  }
  if (pick) {
    const subjects = [rawSubject.get(pick.from),rawSubject.get(pick.to)]
    return [group(pick.className),pick.period+'교시',subjects.every(Boolean)&&subjects.join(' → ')].filter(Boolean).join(' ')
  }
  const first = changes[0].before ?? changes[0].after
  const classes = first.groupNames.map(group).filter(Boolean)
  if (row.kind==='chain') {
    const {accepted,total} = exchangeConsentSummary(row)
    return [classes[0],'수업 '+changes.length+'개','동의 '+accepted+'/'+total+'명',
      action==='approval' && row.canSelfApprove===true && '본인 참여'].filter(Boolean).join(' · ')
  }
  const subjects = changes.slice(0,2).map(c=>rawSubject.get((c.before??c.after).label.trim()))
  const subject = row.kind==='swap' && subjects.every(Boolean) ? subjects.join(' ↔ ') : subjects[0]
  return [classes.slice(0,2).join('·'),subject,row.kind==='reopen'&&changes.length+'교시'].filter(Boolean).join(' ')
}

// 주 범위를 걸치기만 한 요청도 있어 실제 변경 전·후 수업일 중 선택한 주의 날짜로만 연결한다.
export function inboxRows(memberId:string, date:string, t2:OperationsView, t3:InterventionsView|undefined, now:number) {
  const {from,until} = inboxWeek(date)
  const result:InboxItem[] = []
  const days = new Map<string,string>()
  function day(instant:string) {
    if (!days.has(instant)) days.set(instant,timetableLocalDate(instant,t2.timeZone))
    return days.get(instant)!
  }
  function append(view:OperationsView | InterventionsView, mode:InboxItem['mode']) {
    if (view.from!==from || view.until!==until || view.timeZone!==t2.timeZone ||
        !Array.isArray(view.requests)) throw new ServiceError('INVALID_RESPONSE')
    const threshold = Math.max(now, Date.parse(view.asOf))
    for (const row of view.requests) {
      if (row.state!=='awaiting_approval' && row.state!=='awaiting_consent') continue
      const expires = Date.parse(row.expiresAt)
      if (!(expires > threshold)) continue
      let target = ''
      for (const {before,after} of row.changes) {
        for (const lesson of [before,after]) {
          if (!lesson) continue
          const local = day(lesson.time.startsAt)
          if (local>=from && local<until && (!target||local<target)) target=local
        }
      }
      if (!target) continue
      const action = classify(row,memberId,mode)
      const restriction = row.kind==='chain' && exchangeRestriction(row,t2)
      const note = restriction===CHAIN_WEEK_REQUIRED ? '전체 주 확인 필요' : restriction ? '조건 변경 · 재신청 필요' : ''
      result.push({requestId:row.id,date:target,expires,mode,action,
        label:labels[row.kind],detail:[detail(row,action),note].filter(Boolean).join(' · ')})
    }
  }
  append(t2,'exchange')
  if (t3) append(t3,'interventions')
  return result.sort((a,b)=>order[a.action]-order[b.action] || a.expires-b.expires || a.date.localeCompare(b.date))
}

export async function loadWeeklyInbox(connection:SupabaseConnection, memberId:string, date:string) {
  const {from,until} = inboxWeek(date)
  // 두 조회가 하나의 주를 설명한다. 선택한 주에 부가 기능이 꺼져 있으면 교환·이동만 구분해 표시한다.
  const [operations,interventions] = await Promise.all([
    createTimetableOperationsServer(connection).get(memberId,from,until),
    createTimetableInterventionsServer(connection).get(memberId,from,until).catch(error=>{
      if (error instanceof ServiceError && error.code==='NOT_READY') return undefined
      throw error
    }),
  ])
  return {rows:inboxRows(memberId,date,operations,interventions,Date.now()), partial:!interventions}
}
