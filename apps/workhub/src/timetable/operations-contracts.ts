import type { RequestAbandonResult } from './request-abandon'
export const TIMETABLE_OPERATIONS_API = 'timetable-operations.v1' as const
export interface OperationTime { startsAt: string; endsAt: string }
export interface OperationTeacher { id: string; name: string }
/** 학생별 자원·개인 사유를 보내지 않는 표시 전용 DTO다. */
export interface OperationLesson {
  id: string; version: number; label: string; time: OperationTime
  teachers: OperationTeacher[]; groupNames: string[]; roomNames: string[]
  state: 'scheduled' | 'performed' | 'cancelled'; canRequest: boolean; allowedTargets: OperationTime[]
}
export interface OperationLessonChange { before: OperationLesson | null; after: OperationLesson }
export interface OperationBlocker { code: string; message: string; lessonIds: string[] }
export interface PublishInput { draftId: string; draftVersion: number; from: string; until: string }
export interface ExchangeLessonRef { lessonId: string; expectedVersion: number }
export type ExchangeInput = {
  kind: 'move'; lessonId: string; expectedVersion: number; target: OperationTime; reason: string
} | {
  kind: 'swap'; lessonId: string; expectedVersion: number; otherLessonId: string; otherExpectedVersion: number; reason: string
} | {
  /** 첫 수업은 요청자 담당이다. 순서대로 다음 자리로 이동하고 마지막만 처음으로 돌아간다. */
  kind: 'chain'; lessonId: string; expectedVersion: number; others: ExchangeLessonRef[]; reason: string
}
export interface OperationPreviewBase<T> {
  previewId: string; previewHash: string; createdAt: string; expiresAt: string; input: T
  complete: true; changes: OperationLessonChange[]; participants: OperationTeacher[]; blockers: OperationBlocker[]
}
export interface PublishPreview extends OperationPreviewBase<PublishInput> {
  excludedDays: { date: string; reason: string }[]
  preserved: { outsideRange: true; pastRecords: true; existingChanges: 'retained' | 'blocked' }
}
export type ExchangePreview = OperationPreviewBase<ExchangeInput>
export type RequestState = 'awaiting_consent' | 'awaiting_approval' | 'applied' | 'rejected' | 'withdrawn' | 'expired' | 'stale'
export type RequestAction = 'accept' | 'reject' | 'withdraw' | 'approve' | 'rejectApproval'
export interface OperationConsentView extends OperationTeacher { response: 'pending' | 'accepted' | 'rejected'; respondedAt: string | null }
export interface ExchangeRequestView {
  id: string; version: number; proposalHash: string; state: RequestState; kind: ExchangeInput['kind']
  requester: OperationTeacher; requesterIsViewer: boolean; createdAt: string; expiresAt: string; reason: string
  /** 서버가 이 요청의 당사자에게도 최종 결정을 허용한 경우에만 제공한다. */
  canSelfApprove?: true
  changes: OperationLessonChange[]; participants: OperationConsentView[]; actions: RequestAction[]
}
export interface PublicationView { id: string; version: number; title: string; from: string; until: string; publishedAt: string }
export interface PublishDraftChoice { id: string; version: number; title: string }
/** 수업을 공개한 판과 학급의 일치 여부만 대조한다. 초안·기초판 ID는 전달하지 않는다. */
export type ExchangeRules = Readonly<Record<string, { scope: string; locked: boolean; exchangeVersion?: number }>>
export interface OperationsView {
  exchangeRules?: ExchangeRules
  asOf: string; timeZone: string; from: string; until: string; canPublish: boolean; canRequest: boolean
  drafts: PublishDraftChoice[]; lessons: OperationLesson[]; requests: ExchangeRequestView[]; publications: PublicationView[]
}
export type OperationsReadiness = { available: true } | { available: false; reason: 'not_installed' | 'not_allowed' | 'basis_missing' }
export interface PreviewReference<T> { previewId: string; previewHash: string; expiresAt: string; input: T }
export type OperationCommand =
  | { kind: 'publish'; preview: PreviewReference<PublishInput> }
  | { kind: 'submit'; preview: PreviewReference<ExchangeInput> }
  | { kind: 'action'; requestId: string; expectedVersion: number; proposalHash: string; action: RequestAction }
export interface OperationReceipt {
  requestKey: string; commandHash: string; kind: OperationCommand['kind']; entityId: string; version: number
  status: 'published' | RequestState; recordedAt: string; changedLessons: { id: string; version: number }[]
}
export interface TimetableOperationsServer {
  semester?(memberId: string, choice: PublishDraftChoice): Promise<import('./semester-review').Semester | undefined>
  /** 원키의 처리 또는 영구 닫힘이 확인된 때만 입력 잠금을 해제한다. */
  abandon?(memberId: string, command: OperationCommand, requestKey: string): Promise<RequestAbandonResult<OperationReceipt>>
  readiness(memberId: string): Promise<OperationsReadiness>
  get(memberId: string, from: string, until: string): Promise<OperationsView>
  previewPublish(memberId: string, input: PublishInput): Promise<PublishPreview>
  previewExchange(memberId: string, input: ExchangeInput): Promise<ExchangePreview>
  execute(memberId: string, command: OperationCommand, requestKey: string): Promise<OperationReceipt>
  recover(memberId: string, command: OperationCommand, requestKey: string): Promise<OperationReceipt>
  /** 조회에서 접수증을 찾지 못한 원키·원문만 명시적으로 다시 보낸다. */
  resend?(memberId: string, command: OperationCommand, requestKey: string): Promise<OperationReceipt>
}
