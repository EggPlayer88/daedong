import type { CollectionOperationsState } from '../collections/operations'
import type { CollectionRequest } from '../workflows/types'

export type CollectionFocus = 'progress' | 'due'
export type CollectionSource = Pick<CollectionRequest, 'id' | 'title' | 'dueDate' | 'reviewMode'> &
  { manager: boolean; reviewer: boolean; responsible: boolean }
export const dueWindowDays = 3

// 화면 기준일과 수합 기한은 모두 학교의 달력 날짜다. 시각·브라우저 시간대를 섞지 않는다.
const daysTo = (date: string, due: string) => (Date.parse(due) - Date.parse(date)) / 86_400_000
export function dueSoon(date: string, due: string) {
  const days = daysTo(date, due)
  return days >= 0 && days <= dueWindowDays
}

// 운영 조회의 제출 단위만 센다. 미제출 안내 인원은 원본과 같이 보완·본인·중복을 제외한다.
export function collectionGuidance(source: CollectionSource, state: CollectionOperationsState,
  memberId: string, date: string, canMessage: boolean, focus?: CollectionFocus) {
  const { manager, reviewer, reviewMode, dueDate, title, id } = source
  const { total, missing, changesRequested, submitted, accepted } = state.totals
  const review = reviewMode === 'required'
  if (manager !== state.canManage || state.dueDate !== dueDate || !total || (!review && accepted))
    throw new Error('수합 상태 재확인 필요')
  if (state.phase === 'archived') return
  const open = state.phase === 'open'
  const done = review ? accepted : submitted
  // 보완 중인 제출물도 일단 접수된 건이다. 검토형은 제출률과 최종 승인률을 구분한다.
  const received = total - missing
  const percent = (count: number) => Math.floor(100 * count / total)
  const complete = done === total
  const pending = review && submitted > 0
  if (focus && !open) return
  if (focus === 'due' && (complete || !dueSoon(date, dueDate))) return
  if (!focus && !changesRequested && !pending && (!open || !missing)) return

  const days = daysTo(date, dueDate)
  // 보완에는 별도 기한이 있고 검토는 마감 뒤에도 이어진다. 수합 기한으로 제출 지연을 판단하는 대상은 미제출뿐이다.
  const late = open && missing > 0 && days < 0
  const deadline = !open || !missing ? '' : late ? '기한 ' + Math.abs(days) + '일 지남' :
    days === 0 ? '오늘까지' : days === 1 ? '내일까지' : days + '일 남음'
  const unsubmitted = manager && open ? state.units.filter(unit => unit.state === 'missing') : []
  const recipients = canMessage ? new Set(unsubmitted
    .filter(unit => unit.responsibleMemberId !== memberId).map(unit => unit.responsibleMemberId)).size : 0
  const status = [!open && '마감됨', open && missing > 0 && '미제출 ' + missing + '건',
    changesRequested > 0 && '보완 ' + changesRequested + '건', pending && '검토 대기 ' + submitted + '건']
    .filter(Boolean).join(' · ')

  // 기한이 가깝거나 절반 이상 미제출이면 안내부터, 여유가 있으면 도착한 제출물 검토와 보완부터 제안한다.
  const guide = '안내 대상 확인 · ' + recipients + '명'
  const next = complete ? (manager ? '마감 전 확인' : '완료 내역 보기')
    : recipients && (days <= dueWindowDays || missing * 2 >= total) ? guide
    : pending && reviewer ? '제출물 검토'
    : changesRequested ? '보완 확인'
    : recipients ? guide
    : unsubmitted.some(unit => unit.responsibleMemberId === memberId) ? '내 제출 확인'
    : !manager && !reviewer && open && missing ? (source.responsible ? '제출 자료 확인' : '공동 작성 내용 확인')
    : '제출 현황 보기'
  return {
    id, title, dueDate, deadline, late, status, next,
    role: manager ? (reviewer ? '담당·검토' : '담당') : reviewer ? '검토' : '참여',
    basis: review ? '승인' : '제출', done, total, percent: percent(done),
    receipt: review ? { received, percent: percent(received), includesChanges: changesRequested > 0 } : undefined,
    priority: complete ? 3 : late ? 0 : open && missing && days <= dueWindowDays ? 1 : 2,
  }
}

export type CollectionAdvice = NonNullable<ReturnType<typeof collectionGuidance>>
export function compareGuidance(a: CollectionAdvice, b: CollectionAdvice) {
  return a.priority - b.priority || a.dueDate.localeCompare(b.dueDate) ||
    a.done / a.total - b.done / b.total || a.title.localeCompare(b.title, 'ko')
}
