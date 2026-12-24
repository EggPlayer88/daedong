import type { Membership } from '../contracts'
import type { AssistantWorkspaceActions, Session } from './workspace-model'
import { reviseTaskDraft } from './draft-revision'
import { calendarQuestion, continueCalendar, type CalendarWorkspaceCommand } from './calendar-conversation'
import { validateWorkspaceOperation, type WorkspaceOperationReview } from './workspace-operations'

type Patch = { review: WorkspaceOperationReview; command?: CalendarWorkspaceCommand }
type Actions = NonNullable<AssistantWorkspaceActions['operations']>

// 검토 도중의 정정은 아직 저장한 적 없는 개인 신규 건만 허용한다.
// 원래 제안과 새 제안을 각각 검증한다. 기존 건 변경·대상 지정·미확정 요청은 여기서 다루지 않는다.
export async function revisePersonalReview(previous: WorkspaceOperationReview, session: Session,
  member: Membership, date: string, actions: Actions): Promise<Patch> {
  const prior = validateWorkspaceOperation(previous, member, date)
  let result: WorkspaceOperationReview
  let command: CalendarWorkspaceCommand | undefined
  const text = session.prompt
  if (prior.kind === 'taskCreate' && actions.prepareTaskCreate) {
    const changed = reviseTaskDraft(prior.command.input, text, date)
    if (changed.kind !== 'revised') throw Error(changed.kind === 'clarify' ? changed.message :
      '제목·메모·기한 중 한 가지만 적어 주세요. 예) 기한만 내일로')
    result = await actions.prepareTaskCreate(changed.input)
  } else if (prior.kind === 'calendarCreate' && session.calendarReviewDialogue?.reviewKey === prior.key) {
    const source = session.calendarReviewDialogue.command
    const draft = prior.command.draft
    if (source.title !== draft.title || source.date !== draft.startDate || Boolean(source.allDay) !== draft.allDay ||
        (source.location || '') !== (draft.location || '') || source.audienceQueries?.length ||
        !draft.allDay && (source.startTime !== draft.startTime || source.endTime !== draft.endTime))
      throw Error('이전 일정과 내용이 다릅니다. 일정을 다시 확인해 주세요.')
    const changed = continueCalendar(source, text, date)
    if (changed.kind !== 'calendar') throw Error(changed.kind === 'clarify' ? changed.message :
      '작성을 그만두려면 입력을 비우고 취소를 눌러 주세요.')
    command = changed.command
    if (command.audienceQueries?.length) throw Error('대상은 ‘대상 이어 입력’에서 직접 선택해 주세요.')
    if (calendarQuestion(command)) throw Error('시작과 종료를 함께 적거나 ‘내용 이어 수정’에서 이어서 입력해 주세요.')
    result = await actions.prepareCalendar(command)
  } else throw Error('지금은 검토 내용을 바꿀 수 없습니다.')
  const review = validateWorkspaceOperation(result, member, date)
  if (review.key === prior.key || review.kind !== prior.kind) throw Error('수정한 내용을 다시 확인해 주세요.')
  return { review, command }
}
