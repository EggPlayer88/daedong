import { calendarQuestion, continueCalendar } from './calendar-conversation'
import type { CalendarWorkspaceCommand } from './workspace-model'

function quickReplies(command: CalendarWorkspaceCommand, date: string) {
  if (!command.title || !calendarQuestion(command)) return []
  const choices = !command.date ? ['오늘', '내일', '모레']
    : command.startTime && !command.endTime ? ['30분', '45분', '1시간', '2시간']
    : !command.startTime && !command.endTime ? ['종일'] : []
  // 자정 경계와 기존 응답을 포함해 직접 답변할 때와 같은 규칙을 쓴다.
  return choices.flatMap(answer => {
    const turn = continueCalendar(command, answer, date)
    if (turn.kind !== 'calendar') return []
    const detail = !command.date ? turn.command.date?.slice(5).replace('-', '/') : command.startTime ? turn.command.endTime : null
    return [{ answer, detail }]
  })
}

export function CalendarFollowupCard({ command, date, disabled, pendingInput, onAnswer, onCancel }: {
  command: CalendarWorkspaceCommand; date: string; disabled: boolean; pendingInput: boolean
  onAnswer: (answer: string) => void; onCancel: () => void
}) {
  const choices = quickReplies(command, date)
  const time = command.allDay ? '종일' : [command.startTime || '시작 미정', command.endTime || '종료 미정'].join(' ~ ')
  return <section className="assistant-workspace-result" aria-label="작성 중인 일정">
    <p className="assistant-command-question">{command.prompt}</p>
    <div className="assistant-workspace-result-heading"><h3>작성 중인 일정</h3><span>미저장</span></div>
    <p>{[command.title, command.date, time, command.location].filter(Boolean).join(' · ')}</p>
    {!!command.audienceQueries?.length && <p>대상 후보: {command.audienceQueries.join(', ')} · 작성 화면에서 직접 선택</p>}
    <p role="status">{calendarQuestion(command) ?? '바꿀 항목만 알려 주세요. 예: 날짜만 내일로 · 제목은 학년 회의로 바꿔줘'}</p>
    {choices.length > 0 && <div className="assistant-time-choices" role="group" aria-label="빠른 일정 답변">
      {choices.map(({ answer, detail }) => <button key={answer} type="button" disabled={disabled || pendingInput} onClick={() => onAnswer(answer)}>
        {answer}{detail && <small>{detail}{command.date && '까지'}</small>}
      </button>)}
    </div>}
    <button className="assistant-quiet" type="button" disabled={disabled} onClick={onCancel}>일정 대화 취소</button>
  </section>
}
