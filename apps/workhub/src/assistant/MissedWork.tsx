import { useEffect, useState } from 'react'
import { Action } from '../design/Primitives'
import { Glyph } from '../design/Symbol'
import type { AssistantDailyWorkspaceProps } from './AssistantDailyWorkspace'
import { checkCollections, taskFollowups, type FollowupSources } from './missed-work'
import { dueWindowDays } from './collection-guidance'
import styles from './missed-work.css?inline'
import surface from './work-surface.css?inline'

type Props = Pick<AssistantDailyWorkspaceProps, 'member' | 'taskAdapter' | 'date' | 'onOpenTask' | 'locked'> &
  { sources: FollowupSources }
type Batch = Awaited<ReturnType<typeof checkCollections>>
const dateTag = (day: string) => day.slice(5).replace('-', '/')

// 소속·날짜·판이 바뀌면 상위 화면에서 이 패널도 새로 연다. 조회 결과는 브라우저 저장소와 대화에 남기지 않는다.
export function MissedWork(props: Props) {
  return <FollowupList key={props.sources.focus ?? 'all'} {...props} />
}

function FollowupList({ sources, member, date, locked, taskAdapter, onOpenTask }: Props) {
  const { server, operations, canMessage, focus } = sources
  const [tasks, setTasks] = useState<ReturnType<typeof taskFollowups> | null>()
  const [batch, setBatch] = useState<Batch>()
  const [prior, setPrior] = useState<Batch>()
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading')
  const [blocked, setBlocked] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [taskLimit, setTaskLimit] = useState(5)

  useEffect(() => {
    if (focus) return
    let live = true
    setTasks(undefined)
    void taskAdapter.list(member.id).then(raw => {
      if (live) setTasks(taskFollowups(raw, member, date))
    }).catch(() => { if (live) setTasks(null) })
    return () => { live = false }
  }, [member, date, taskAdapter, refresh, focus])
  useEffect(() => {
    let live = true
    setStatus('loading')
    void checkCollections({ server, operations, canMessage, focus }, member, date, () => live, prior).then(result => {
      if (live && result) { setBatch(result); setStatus('loaded') }
    }).catch(() => {
      if (live) { setBatch(undefined); setStatus('failed') }
    })
    return () => { live = false }
  }, [server, operations, canMessage, member, date, prior, refresh, focus])

  const busy = status === 'loading', more = Boolean(batch?.queue.length || batch?.cursor)
  function retry() {
    if (locked) return
    setBatch(undefined); setPrior(undefined); setStatus('loading'); setBlocked(false)
    setTasks(undefined); setTaskLimit(5); setRefresh(x => x + 1)
  }
  const heading = focus === 'due' ? '마감 임박 수합' : focus === 'progress' ? '수합 진행률' : '자료 수합'
  const empty = focus === 'due' ? '기한이 임박한 미완료 수합이 없습니다.'
    : focus === 'progress' ? '진행 중인 수합이 없습니다.' : '확인할 미제출·보완·검토 대기가 없습니다.'
  return <div className="missed-work work-surface" data-focus={focus}>
    <style>{surface}</style>
    <style>{styles}</style>
    <header className="work-toolbar"><span><time dateTime={date}>{date}</time> 기준{focus === 'due' && ' · ' + dueWindowDays + '일 이내'}</span>
      <Action kind="plain" disabled={locked} onClick={retry}>다시 확인</Action>
    </header>
    <section className="assistant-daily-card work-panel" aria-label="수합 후속 조치" aria-busy={busy}>
      <header>
        <h3>{heading}</h3>
        {batch && batch.items.length > 0 && <>
          <small>내가 볼 수 있는 제출 단위 기준</small>
          <span>{batch.items.length}개{(more || !!batch.failed) && ' 확인됨'}</span>
        </>}
      </header>
      {status === 'failed' && <p role="alert">수합 목록을 확인하지 못했습니다. 다시 확인해 주세요.</p>}
      {batch && <>
        {batch.items.length > 0 && <ul>{batch.items.map(item => <li key={item.id}>
          <button type="button" disabled={locked || busy} onClick={() => {
            // 원본에서 현황과 안내 대상을 다시 읽는다. 이 화면은 수신자를 선택하거나 안내를 보내지 않는다.
            if (!locked && !busy) setBlocked(!sources.open(item.id))
          }}>
            <small className="collection-deadline">{item.role} · 수합 기한 <time dateTime={item.dueDate}>{dateTag(item.dueDate)}</time>
              {item.deadline && <b data-late={item.late}>{item.deadline}</b>}</small>
            <strong>{item.title}</strong>
            {item.receipt && <small>제출 {item.receipt.received}/{item.total}건 · {item.receipt.percent}%
              {item.receipt.includesChanges && ' (보완 포함)'}</small>}
            <small className="collection-meter">{item.basis} {item.done}/{item.total}건 · {item.percent}%
              <span aria-hidden="true"><span style={{ width: item.percent + '%' }} /></span>
            </small>
            {item.status && <small>{item.status}</small>}
            <span>{item.next}<Glyph name="right" /></span>
          </button>
        </li>)}</ul>}
        {blocked && <p role="alert">진행 중인 입력을 확인한 뒤 다시 열어 주세요.</p>}
        {batch.failed > 0 && <p role="status">수합 {batch.failed}건은 상태를 확인하지 못했습니다.</p>}
        {!busy && !batch.failed && !batch.items.length &&
          <p role="status" className="assistant-daily-empty">{more ? '지금까지 확인한 수합 중 해당 항목이 없습니다.' : empty}</p>}
        {more && !busy && <Action kind="plain" className="work-more" disabled={locked}
          onClick={() => { setStatus('loading'); setPrior(batch) }}>남은 수합 확인</Action>}
      </>}
      {busy && <p role="status">수합 현황 확인 중…</p>}
    </section>
    {!focus && <section className="assistant-daily-card work-panel" aria-label="할 일 후속 조치" aria-busy={tasks === undefined}>
      <header><h3>내 할 일</h3>{tasks && tasks.length > 0 && <span>{tasks.length}개</span>}</header>
      {tasks === undefined ? <p role="status">내 할 일 확인 중…</p> :
        tasks === null ? <p role="alert">내 할 일을 확인하지 못했습니다. 다시 확인해 주세요.</p> :
          !tasks.length ? <p role="status" className="assistant-daily-empty">지연·오늘 마감·대기·기한 미정인 할 일이 없습니다.</p> :
          <ul>{tasks.slice(0, taskLimit).map(item => <li key={item.id}>
            <button type="button" disabled={locked} onClick={() => {
              if (!locked) onOpenTask({ id: item.id, title: item.title, version: item.version })
            }}>
              <small>{item.reason}{item.dueDate && ' · ' + dateTag(item.dueDate)}</small>
              <strong>{item.title}</strong><span>{item.next}<Glyph name="right" /></span>
            </button>
          </li>)}</ul>}
      {tasks && tasks.length > taskLimit && <Action kind="plain" className="work-more" disabled={locked}
        onClick={() => setTaskLimit(limit => limit + 5)}>할 일 더 보기 · {taskLimit}/{tasks.length}</Action>}
    </section>}
  </div>
}
