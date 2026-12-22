import { useEffect, useRef, useState } from 'react'
import { Action, StatusTag } from '../../../apps/workhub/src/design/Primitives'
import { Glyph } from '../../../apps/workhub/src/design/Symbol'
import { lessons, pending, reminder, title } from './sample'

export const example = '미제출 선생님들께 보낼 안내 문구 써 줘'
const choices = [example, '다음 수업 알려 줘', '누가 아직 제출하지 않았어?']
type Props = { question: string; close: () => void; draft: () => void; openCollection: () => void }
export function Assistant({ question, close, draft, openCollection }: Props) {
  const [query, setQuery] = useState('')
  const [turns, setTurns] = useState(question ? [question] : [])
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({block: 'nearest'}) },[turns])
  function ask(q: string) { if(q.trim()) { setTurns([...turns, q.trim()]); setQuery('') } }
  return <>
    <header className="side-title">
      <h2 id="panel-title"><Glyph name="sparkle"/>AI 비서</h2>
      <Action kind="plain" iconLabel="AI 비서 닫기" onClick={close}><Glyph name="close"/></Action>
    </header>
    <div className="conversation">
      {!turns.length && <div className="suggestions">
        <h3>어떤 일을 도와드릴까요?</h3>
        {choices.map(q=><Action key={q} onClick={()=>ask(q)}>{q}</Action>)}
      </div>}
      {turns.map((q, i) => {
        const isLesson = /수업|시간표/.test(q)
        const isCollection = /수합|미제출|제출|체험학습/.test(q)
        const isDraft = /안내|문자|메시지|써 줘|알림/.test(q)
        const next = lessons.find(l=>l[4]==='다음 수업')!
        return <div className="turn" key={i}>
          <p className="question">{q}</p>
          <div className="reply">
            <span className="reply-label"><Glyph name="sparkle"/>AI 비서</span>
            {isLesson ? <p>다음은 {next[0]} {next[1]} {next[2]} 수업이에요. {next[3]}에서 진행해요.</p>
              : isCollection ? <>
                <button onClick={openCollection} className="source"><Glyph name="collections"/>{title}<Glyph name="right"/></button>
                <p>아직 제출하지 않은 선생님은 <b>{pending.length}명</b>이에요.</p>
                <div className="draft-card">
                  <div className="recipients"><small>받는 사람</small><b>{pending.map(p=>p.name).join(' · ')}</b></div>
                  {isDraft && <p>{reminder}</p>}
                  {isDraft ? <Action kind="solid" onClick={draft}>메시지 초안 열기 <Glyph name="next"/></Action>
                    : <Action kind="soft" onClick={()=>ask(example)}>안내 메시지 작성</Action>}
                </div>
              </> : <div className="suggestions">
                <p>이 미리보기에서는 아래 예시를 선택해 보세요.</p>
                {choices.map(s=><Action key={s} onClick={()=>ask(s)}>{s}</Action>)}
              </div>}
          </div>
        </div>
      })}
      <div ref={end}/>
    </div>
    <form className="composer" onSubmit={e=>{e.preventDefault();ask(query)}}>
      <textarea aria-label="AI 질문" rows={2} value={query} onKeyDown={e=>{
        if (e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault(); ask(query)}
      }} onChange={e=>setQuery(e.target.value)} placeholder="이어서 물어보세요"/>
      <div><span>예시 대화 · 과금 없음</span><Action type="submit" kind="solid" iconLabel="질문하기" disabled={!query.trim()}><Glyph name="send"/></Action></div>
    </form>
  </>
}

export function MessageDraft({ back, close, text, edit }: {back: () => void; close: () => void; text: string; edit: (text: string) => void}) {
  return <>
    <header className="side-title">
      <h2 id="draft-title">메시지 초안</h2>
      <Action kind="plain" iconLabel="닫기" onClick={close}><Glyph name="close"/></Action>
    </header>
    <div className="edit">
      <Action kind="plain" onClick={back}><Glyph name="back"/>대화로 돌아가기</Action>
      <h3>받는 사람 {pending.length}명</h3>
      <div className="action-row">{pending.map(p=><StatusTag tone="info" key={p.name}>{p.name}</StatusTag>)}</div>
      <label>메시지<textarea value={text} onChange={e=>edit(e.target.value)} rows={6}/></label>
      <p><small>미리보기에서는 메시지가 전송되지 않습니다.</small></p>
      <Action kind="solid" disabled>전송</Action>
    </div>
  </>
}
