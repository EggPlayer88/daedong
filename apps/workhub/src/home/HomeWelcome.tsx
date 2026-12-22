import { useId, useRef, useState, type Ref } from 'react'
import { useEditDraft } from '../app/edit-drafts'
import type { Membership } from '../contracts'
import { Campus } from '../design/Campus'
import { Action } from '../design/Primitives'
import { Glyph } from '../design/Symbol'

export type OpenHomeAssistant = (prompt: string, onAccepted: () => void) => void
type Props = {
  member: Membership
  date: string
  headingRef: Ref<HTMLHeadingElement>
  onOpenAssistant: OpenHomeAssistant
}

// 날짜는 홈 카드와 같은 학교 기준일을 사용한다. PC 시간대에 따라 요일이 바뀌지 않게 한다.
const day = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' })

export function HomeWelcome({ member, date, headingRef, onOpenAssistant }: Props) {
  const id = useId()
  const name = typeof member.name === 'string' ? member.name.trim() : ''
  const teacher = !name ? '선생님' : name.endsWith('선생님') ? name : name + ' 선생님'
  const draft = useEditDraft<string>(member, 'home-question')
  const [question, setQuestion] = useState(() => draft.initial ?? '')
  const input = useRef<HTMLInputElement>(null)
  const revision = useRef(0)
  function edit(value: string) {
    revision.current++
    setQuestion(value)
    if (value.trim()) draft.save(value)
    else draft.remove()
  }
  return <header className="home-welcome">
    <div className="home-welcome-body">
      <Campus />
      <time dateTime={date}>{day.format(new Date(date + 'T00:00:00Z'))}</time>
      <h1 ref={headingRef} tabIndex={-1} aria-label="오늘" aria-describedby={id}>
        <span id={id}>{teacher}, 안녕하세요</span>
      </h1>
      <form className="home-welcome-ask" onSubmit={event => {
        event.preventDefault()
        // 비서를 여는 동안 새로 작성한 내용이나 기존 대화와 충돌한 질문은 홈에 남긴다.
        const submitted = revision.current
        onOpenAssistant(question, () => { if (submitted === revision.current) edit('') })
      }}>
        <Glyph name="sparkle" />
        <input ref={input} type="text" value={question} autoComplete="off" aria-label="AI 비서에게 부탁하기"
          placeholder="AI 비서에게 업무를 부탁해 보세요" aria-describedby={id + '-hint'}
          onChange={event => edit(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} />
        {question && <Action kind="plain" iconLabel="홈 질문 지우기" onClick={() => {
          edit('')
          input.current?.focus()
        }}><Glyph name="close" /></Action>}
        <Action type="submit" kind="solid" iconLabel="AI에게 부탁하기" title="AI 비서에서 검토하기" aria-describedby={id + '-hint'}>
          <Glyph name="next" />
        </Action>
      </form>
      <p id={id + '-hint'}>AI 비서에서 검토한 뒤 보낼 수 있어요. 상담·건강 정보는 입력하지 마세요.</p>
    </div>
  </header>
}
