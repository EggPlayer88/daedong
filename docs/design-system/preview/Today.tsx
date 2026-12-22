import { useState } from 'react'
import { DailyOverviewLayout } from '../../../apps/workhub/src/home/DailyOverviewLayout'
import { Action, SectionHeading, StatusTag } from '../../../apps/workhub/src/design/Primitives'
import { Glyph } from '../../../apps/workhub/src/design/Symbol'
import { Campus } from '../../../apps/workhub/src/design/Campus'
import { events, lessons, people, received, title, type OpenInfo, tasks as initial } from './sample'

type Props = { info: OpenInfo; collect: () => void; ask: (text: string) => void }
export function Today({ info, collect, ask }: Props) {
  const [question, setQuestion] = useState('')
  const [tasks, setTasks] = useState(initial)
  const [adding, setAdding] = useState(false)
  const [newTask, setNewTask] = useState('')
  const inbox = [
    { icon: 'collections', tone: 'info', name: title, note: '자료 수합 · ' + received.length + '/' + people.length + '명 제출', time: '오늘 마감', open: collect },
    { icon: 'messages', tone: 'success', name: '교과 협의회 장소 변경', note: '메시지 · 박도현 선생님', time: '09:18', open: () => info('교과 협의회 장소 변경', ['박도현 선생님 · 09:18', '오늘 교과 협의회 장소가 본관 회의실로 바뀌었습니다.']) },
    { icon: 'cooperation', tone: 'assistant', name: '1학기 평가계획 검토 요청', note: '협업 · 연구부', time: '내일까지', open: () => info('1학기 평가계획 검토 요청', ['연구부 · 4월 16일까지', '교과별 평가 기준을 확인해 주세요.']) }
  ] as const
  const attention = <section>
    <SectionHeading count={inbox.length} action={<Action kind="plain" onClick={() => info('확인할 일', inbox.map(i => i.name + ' · ' + i.time))}>전체 보기 <Glyph name="right" /></Action>}>확인할 일</SectionHeading>
    {inbox.map(item => <button className="inbox-row" key={item.name} onClick={item.open}>
      <span className="tile" data-tone={item.tone}><Glyph name={item.icon} /></span>
      <span className="row-data"><strong>{item.name}</strong><small>{item.note}</small></span>
      {item.icon === 'collections' ? <StatusTag tone="danger">{item.time}</StatusTag> : <small>{item.time}</small>}
    </button>)}
  </section>
  const classes = <section>
    <SectionHeading count={lessons.length} action={<Action kind="plain" onClick={() => info('오늘 시간표', lessons.map(l => l.join('  ·  ')))}>시간표 <Glyph name="right" /></Action>}>오늘 수업</SectionHeading>
    {lessons.map(([period, group, subject, room, state]) => <button className="class-row" data-next={state === '다음 수업'} key={period} onClick={() => info(period + ' ' + subject, [group, room, state])}>
      <b>{period}</b><strong>{group}</strong><span>{subject}</span><small>{room}</small>
      {state === '다음 수업' ? <StatusTag tone="info">{state}</StatusTag> : <small>{state}</small>}
    </button>)}
  </section>
  const calendar = <section>
    <SectionHeading count={events.length} action={<Action kind="plain" onClick={() => info('오늘 일정', events.map(e => e.slice(0,3).join('  ·  ')))}>전체 일정 <Glyph name="right" /></Action>}>오늘 일정</SectionHeading>
    {events.map(([time, event, place, tone]) => <button key={time} className="event-row" onClick={() => info(event, [time + ' · ' + place])}>
      <b>{time}</b><i data-tone={tone}/><span className="row-data"><strong>{event}</strong><small>{place}</small></span><Glyph name="right"/>
    </button>)}
  </section>
  const mine = <section>
    <SectionHeading count={tasks.filter(t => !t.done).length} action={<Action kind="plain" onClick={() => setAdding(!adding)} aria-expanded={adding}><Glyph name={adding ? 'close' : 'add'}/>{adding ? '닫기' : '할 일 추가'}</Action>}>내 할 일</SectionHeading>
    {adding && <form className="add-row" onSubmit={e => {
      e.preventDefault()
      if (!newTask.trim()) return
      setTasks([{title:newTask.trim(),when:'오늘',done:false}, ...tasks]); setNewTask(''); setAdding(false)
    }}>
      <input autoFocus aria-label="새 할 일" value={newTask} placeholder="할 일 입력" onChange={e=>setNewTask(e.target.value)}/>
      <Action type="submit" kind="soft" disabled={!newTask.trim()}>추가</Action>
    </form>}
    {tasks.map((task,i) => <label className="check-row" key={i}>
      <input type="checkbox" checked={task.done} onChange={() => setTasks(tasks.map((t,j) => i===j ? {...t,done:!t.done} : t))}/>
      <span className="tick"><Glyph name="check"/></span>
      <span>{task.title}</span><small>{task.done ? '완료' : task.when}</small>
    </label>)}
  </section>
  return <>
    <header className="morning">
      <Campus/>
      <div className="morning-text">
        <p>4월 15일 수요일</p>
        <h1>소연 선생님, 좋은 아침이에요</h1>
        <form className="ask" onSubmit={e=>{e.preventDefault(); ask(question.trim()); setQuestion('')}}>
          <Glyph name="sparkle" />
          <input value={question} onChange={e=>setQuestion(e.target.value)} aria-label="AI 비서에게 부탁하기" placeholder="AI 비서에게 업무를 부탁해 보세요"/>
          <Action kind="solid" type="submit" iconLabel="AI 비서 열기"><Glyph name="next"/></Action>
        </form>
      </div>
    </header>
    <DailyOverviewLayout presentation="home" attention={attention} lessons={classes} calendar={calendar} tasks={mine}
      supplementary={<div className="meal"><span className="ws-tossface" aria-hidden="true">🍱</span><b>오늘 급식</b><span>현미밥 · 맑은 콩나물국 · 닭갈비 · 감자전 · 깍두기 · 딸기</span></div>}/>
  </>
}
