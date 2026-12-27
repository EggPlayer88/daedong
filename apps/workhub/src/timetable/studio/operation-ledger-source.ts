import type { SupabaseConnection } from '../../connection/supabase-connection'
import type { Membership } from '../../contracts'
import { addDays, iso, range } from '../../neis/contracts'
import { recoveryScope } from '../../services/recovery-scope'
import { ServiceError } from '../../services/service-values'
import { createTeacherRosterServer } from '../../teacher-roster/server'
import type { Snapshot } from '../../teacher-roster/contracts'
import { createTimetableExecutionRecordsServer } from '../execution-records-server'
import policy from '../execution-records-policy.json'
import limits from '../operations-next-limits.json'
import { createTimetableOperationsExtensions } from '../operations-next-server'
import { createTimetableOperationsServer } from '../operations-server'
import type { OperationsView } from '../operations-contracts'
import type { Register } from './register'
import { refreshDays } from './desk'
import { createLedger, type LedgerSlot, type RecordCheck, type Span } from './operation-ledger'

type Context = {
  connection: SupabaseConnection; member: Membership
  active: () => boolean; progress: (done: number, total: number) => void
  onVerifiedRoster?: (snapshot:Snapshot) => void
  onWindow?: (view: OperationsView) => void
}
function stillCurrent({ connection, member, active }: Context) {
  const scope = recoveryScope(member)
  return () => {
    if (!active()) return false
    const live = connection.info().memberships.find(m => m.id === member.id)
    if (!live || recoveryScope(live) !== scope) throw new ServiceError('CANCELLED')
    return true
  }
}

export function loadLedger(ctx: Context, span: Span, register: Register, original = register) {
  return readLedger(ctx, span, register, original, false)
}

// 수신 직후에는 시수표 마지막 행 뒤에도 새 수업이 있을 수 있다.
// 이 범위는 읽기 전용 대조에서만 허용한다. 시수 마감·수업안은 기존 범위 그대로다.
export function loadComparisonLedger(ctx: Context, span: Span, register: Register, original = register) {
  return readLedger(ctx, span, register, original, true)
}

async function readLedger(ctx: Context, span: Span, register: Register, original: Register, comparison: boolean) {
  const { connection, member, progress } = ctx
  const current = stillCurrent(ctx)
  const year = range('classes', span.from, register.year)
  const end = comparison ? addDays(span.from,refreshDays - 1) : register.coverageEnd
  if (span.from < year.from || span.from > iso(span.to) || span.to > end ||
      span.to > year.to || original.year !== register.year) throw new ServiceError('INVALID_INPUT')
  if (!current()) return
  const roster = createTeacherRosterServer(connection)
  const snapshot = await roster.get(member.id)
  if (!current()) return
  const ledger = createLedger(register, original, snapshot, span)
  const operations = createTimetableOperationsServer(connection)
  const extensions = createTimetableOperationsExtensions(connection)
  const windows: Span[] = []
  // 자정을 걸친 수업도 빠지지 않게 양쪽 하루를 포함해 조회한다. 합산은 날짜가 겹치지 않게 한다.
  for (let from = span.from; from <= span.to; from = addDays(from, limits.sharedWindowDays - 2)) {
    const end = addDays(from, limits.sharedWindowDays - 3)
    windows.push({ from, to: end > span.to ? span.to : end })
  }
  let zone = ''
  progress(0, windows.length)
  for (const [index, part] of windows.entries()) {
    if (!current()) return
    const view = await operations.get(member.id, addDays(part.from, -1), addDays(part.to, 2))
    if (!current()) return
    if (!view.canPublish) throw new ServiceError('FORBIDDEN')
    if (zone && view.timeZone !== zone) throw new ServiceError('CONFLICT')
    zone = view.timeZone
    ctx.onWindow?.(view)
    if (view.lessons.length) {
      const ref = await extensions.references(member.id, view)
      if (!current()) return
      ledger.include(view, ref, part)
    }
    progress(index + 1, windows.length)
  }
  if (!current()) return
  const check = await roster.get(member.id)
  if (!current()) return
  if (check.revision !== snapshot.revision) throw new ServiceError('CONFLICT')
  ctx.onVerifiedRoster?.(check)
  return ledger.finish()
}

export function pendingRecords(slots: LedgerSlot[]) {
  const records = new Map<string, NonNullable<LedgerSlot['record']>>()
  for (const { record, result } of slots) if (record && result === '미조회') records.set(record.id, record)
  return [...records.values()]
}

export const recordBatchSize = policy.pageSize
// 실시 원장의 조회 단위는 한 수업이다. 사용자가 요청한 범위 안에서만 두 건씩 읽고
// 최신 결과와 정정 여부만 남긴다. 개인 메모·정정 사유·기록자·이력은 화면과 내보내기, AI에 전달하지 않는다.
export async function loadOutcomes(ctx: Context, slots: LedgerSlot[]) {
  const current = stillCurrent(ctx)
  const outcomes = new Map<string, RecordCheck | null>()
  const batch = pendingRecords(slots).slice(0, recordBatchSize)
  ctx.progress(0, batch.length)
  for (let i = 0; i < batch.length; i += 2) {
    if (!current()) return
    await Promise.all(batch.slice(i, i + 2).map(async item => {
      const details = await createTimetableExecutionRecordsServer(ctx.connection).get(ctx.member.id, item.id)
      const { lesson, current: entry } = details
      if (lesson.version !== item.version || details.timeZone !== item.zone || lesson.state === 'cancelled' ||
          lesson.startsAt !== item.startsAt || lesson.endsAt !== item.endsAt || lesson.endsAt > details.asOf ||
          entry && (entry.lessonVersion !== item.version || entry.recordedAt < item.endsAt)) throw new ServiceError('CONFLICT')
      outcomes.set(item.id, entry ? { outcome: entry.outcome, corrected: entry.version > 1 } : null)
    }))
    if (!current()) return
    ctx.progress(outcomes.size, batch.length)
  }
  if (current()) return outcomes
}
