import { timetableCode, timetableLabels } from './display-labels'
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { OperationLesson, OperationsView } from './operations-contracts'
import type { OperationReferenceView } from './operations-next-contracts'
import { originalLessonLabel } from './operation-review'
import { OperationLessonLabel } from './OperationChangeList'
import { PublishedTimetableExport } from './PublishedTimetableExport'
import { timetableDateOffset, timetableLocalDate, timetableWeekStart } from './operations-calendar'
import { filterBoardTargets } from './board-targets'
import { exchangeAttention, pendingForLessons } from './exchange-inbox'
import weekStyles from './week-first.css?inline'
import styles from './operations-board.css?inline'
import usabilityStyles from './published-board-usability.css?inline'
import densityStyles from './published-board-density.css?inline'
import limits from './operations-next-limits.json'
import type { InterventionsView } from './interventions-contracts'
import { matchedInterventionLesson, verifiedInterventionChanges, type InterventionOpenIntent } from './operations-links'

function distinctLabels(rows: [string, string][]) {
  return timetableLabels(rows.map(([id, name]) => ({ id, name })))
}

// 단일 정규 학급만 축약하고 합반·자유 이름은 그대로 읽을 수 있게 둔다.
function classLabel(names: string[], compact: boolean) {
  const full = names.join(' · ')
  const match = compact && names.length === 1 && /^([1-9]\d*)학년\s*([1-9]\d*)반$/.exec(full)
  return match
    ? <><span className="ttboard-class-full">{full}</span><span className="ttboard-class-short">{match[1]}-{match[2]}</span></>
    : <span>{full}</span>
}

const displayClock = (time: string) => time.replace(/:00$/, '')
interface Props {
  exchangeOnly?: boolean
  participantBoard?: boolean
  onOpenRequest?: (requestId: string) => void
  basicDay?: ReactNode
  view: OperationsView; memberId: string; date: string; initialDate?: string; locked: boolean; selectionLocked?: boolean; references?: OperationReferenceView
  onSelectLesson?: (lessonId: string) => void; onRequest: (lesson: OperationLesson) => void; onOpenLesson?: (lessonId: string, date: string) => void
  onRangeChange: (from: string, selectedDate: string) => void; initialLessonId?: string
  initialFilter?: { teacher: string; group: string }; onFilterChange?: (filter: { teacher: string; group: string }) => void
  initialMode?: 'week' | 'day'; onModeChange?: (mode: 'week' | 'day') => void
  interventions?: InterventionsView; interventionLocked?: boolean
  onIntervention?: (lesson: OperationLesson, kind: InterventionOpenIntent['kind']) => void
  onOpenRecords?: (lessonId: string) => void
}
export function PublishedTimetableBoard({ exchangeOnly = false, participantBoard = false, basicDay, view, memberId, date, initialDate, locked, selectionLocked = false, references, onRequest, onOpenRequest, onSelectLesson, onOpenLesson, onRangeChange, initialLessonId, initialFilter, onFilterChange, initialMode, onModeChange, interventions, interventionLocked = false, onIntervention, onOpenRecords }: Props) {
  const id = useId(), [teacher, setTeacher] = useState(initialFilter?.teacher ?? memberId), [group, setGroup] = useState(initialFilter?.group ?? ''), [selectedDate, setSelectedDate] = useState(initialDate ?? date)
  const [mode, setMode] = useState<'week' | 'day'>(() => initialMode ?? 'week'), [selectedId, setSelectedId] = useState(initialLessonId ?? ''), [limit, setLimit] = useState(30)
  const [teacherQuery, setTeacherQuery] = useState(''), [groupQuery, setGroupQuery] = useState('')
  const previousTeacher = useRef(teacher || memberId), previousGroup = useRef(group)
  const filters = useRef<HTMLDetailsElement>(null)
  const [detailed, setDetailed] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const headingRef = useRef<HTMLHeadingElement>(null), detailRef = useRef<HTMLElement>(null), selectionButton = useRef<HTMLButtonElement | null>(null), focusSelection = useRef(false)
  const weekStart = timetableWeekStart(selectedDate), weekDays = Array.from({ length: 7 }, (_, index) => timetableDateOffset(weekStart, index))
  const teachers = useMemo(() => [...new Map(view.lessons.flatMap(lesson => lesson.teachers.map(teacher => [teacher.id, teacher.name] as const)))].sort((a, b) => a[1].localeCompare(b[1], 'ko', { numeric: true }) || a[0].localeCompare(b[0])), [view])
  const validReferences = references?.asOf === view.asOf && references.from === view.from && references.until === view.until ? references : undefined
  const groups = useMemo(() => [...new Map((validReferences?.lessons ?? []).flatMap(lesson => lesson.groups.map(group => [group.id, group.name] as const)))].sort((a, b) => a[1].localeCompare(b[1], 'ko', { numeric: true }) || a[0].localeCompare(b[0])), [validReferences])
  const teacherLabels = useMemo(() => distinctLabels(teachers), [teachers]), groupLabels = useMemo(() => distinctLabels(groups), [groups])
  const teacherOptions = useMemo(() => filterBoardTargets(teachers.filter(([key]) => key !== memberId), teacherQuery, teacher), [teachers, teacherQuery, teacher, memberId])
  const groupOptions = useMemo(() => filterBoardTargets(groups, groupQuery, group), [groups, groupQuery, group])
  const unresolvedGroup = Boolean(group && (!validReferences || !groups.some(([key]) => key === group)))
  const unresolvedTeacher = Boolean(teacher && teacher !== memberId && !teachers.some(([key]) => key === teacher))
  const unresolvedTarget = unresolvedGroup || unresolvedTeacher
  const referenceMap = useMemo(() => new Map(validReferences?.lessons.map(row => [row.lessonId, row]) ?? []), [validReferences])
  const filtered = useMemo(() => view.lessons.filter(lesson => (!teacher || lesson.teachers.some(item => item.id === teacher)) && (!group || referenceMap.get(lesson.id)?.version === lesson.version && referenceMap.get(lesson.id)!.groups.some(item => item.id === group))).sort((a, b) => a.time.startsAt.localeCompare(b.time.startsAt) || a.id.localeCompare(b.id)), [view, teacher, group, referenceMap])
  const positions = useMemo(() => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: view.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    const clock = new Intl.DateTimeFormat('en-GB', { timeZone: view.timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    return new Map(view.lessons.map(lesson => {
      const parts = day.formatToParts(new Date(lesson.time.startsAt)), date = ['year', 'month', 'day'].map(kind => parts.find(part => part.type === kind)!.value).join('-')
      const endParts = day.formatToParts(new Date(lesson.time.endsAt)), endDate = ['year', 'month', 'day'].map(kind => endParts.find(part => part.type === kind)!.value).join('-')
      const fullStart = clock.format(new Date(lesson.time.startsAt)), fullEnd = clock.format(new Date(lesson.time.endsAt))
      return [lesson.id, { date, endDate, interval: fullStart + '|' + fullEnd }] as const
    }))
  }, [view])
  const inWeek = filtered.filter(lesson => { const day = positions.get(lesson.id)!.date; return day >= weekStart && day < timetableDateOffset(weekStart, 7) })
  const crowdedWeek = inWeek.length > limits.boardLessons
  const selected = view.lessons.find(lesson => lesson.id === selectedId)
  const evidence = useMemo(() => verifiedInterventionChanges(view, interventions, memberId), [view, interventions, memberId])
  const selectedChanges = evidence.changes.filter(row => row.lessonId === selectedId)
  const interventionCurrent = Boolean(selected && evidence.available && matchedInterventionLesson(selected, interventions))
  const selectedOutsideFilter = Boolean(selected && !filtered.some(lesson => lesson.id === selected.id))
  const outsideDay = selectedDate < view.from || selectedDate >= view.until
  // 날짜별 확정본이 없을 때만 빈 표 자리에 본인의 참고표를 표시한다.
  const referenceDay = teacher === memberId && !group && !outsideDay ? basicDay : undefined
  const partialWeek = weekStart < view.from || timetableDateOffset(weekStart, 7) > view.until
  const dayLessons = filtered.filter(lesson => positions.get(lesson.id)!.date === selectedDate)
  const mine = teacher === memberId && !group
  const now = Math.max(clock, Date.parse(view.asOf) || 0)
  const pending = useMemo(() => pendingForLessons(view.requests ?? [], now), [view.requests, now])
  const pendingRequests = (lesson: OperationLesson) => pending.get(lesson.id + '/' + lesson.version) ?? []
  const requestable = (lesson: OperationLesson) => view.canRequest && lesson.canRequest && lesson.state === 'scheduled' && Date.parse(lesson.time.startsAt) > now
  const upcoming = mine && !outsideDay ? filtered.filter(lesson => lesson.state === 'scheduled' && Date.parse(lesson.time.startsAt) > now) : []
  const nextLesson = upcoming[0]
  const firstDay = mode === 'week' ? weekStart : selectedDate
  const lastDay = mode === 'week' ? weekDays[6] : selectedDate
  const nextDate = upcoming.map(lesson => positions.get(lesson.id)!.date).find(day => day > lastDay)
  const published = view.publications?.some(row => row.from <= lastDay && row.until > firstDay) || view.lessons.some(lesson => {
    const day = positions.get(lesson.id)!.date
    return day >= firstDay && day <= lastDay
  })
  // 수업 시작과 응답 기한을 넘긴 채 탭으로 복귀해도 과거 수업을 변경 대상으로 표시하지 않는다.
  useEffect(() => {
    const tick = () => setClock(Date.now())
    let delay = 60_000
    function watch(time: string) {
      const left = Date.parse(time) - now
      if (left > 0 && left < delay) delay = left
    }
    for (const lesson of view.lessons) {
      watch(lesson.time.startsAt)
      watch(lesson.time.endsAt)
    }
    for (const row of view.requests ?? []) watch(row.expiresAt)
    const timer = window.setTimeout(tick, delay)
    window.addEventListener('focus', tick)
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', tick) }
  }, [view, now, clock])
  // 확정 수업에는 교시 번호가 없다. 실제 시각으로만 정렬하고 빈칸을 교시로 추정하지 않는다.
  const allIntervals = new Set<string>()
  if (inWeek.length) {
    for (const { date: day, interval } of positions.values()) {
      if (day >= weekStart && day <= weekDays[6]) allIntervals.add(interval)
    }
  }
  const timeline = [...allIntervals].sort()
  // 서로 다른 일과나 연속수업이 겹치는 주에 타 교사의 수업 때문에 빈 줄이 생기지 않게 한다.
  const consistent = timeline.every((slot, i) => {
    const [start, end] = slot.split('|')
    return start < end && (!i || timeline[i - 1].split('|')[1] <= start)
  })
  // 단축·연속 수업 등 시간대가 겹치면 교사 화면에는 순번 대신 학교 시각을 쓴다.
  // 종료만 달라진 수업은 같은 시작 행에 두되 각 수업과 실제 종료 시각은 독립적으로 유지한다.
  const timed = participantBoard && !consistent
  const changingEnds = new Set<string>()
  if (timed) {
    // 같은 시각에 시작해도 종료가 갈리는 행에만 종료 표시를 덧붙인다.
    for (let i = 1; i < timeline.length; i++) {
      const start = timeline[i].split('|')[0]
      if (timeline[i - 1].startsWith(start + '|')) changingEnds.add(start)
    }
  }
  const rowKey = (interval: string) => timed ? interval.split('|')[0] : interval
  const intervals = consistent ? timeline : [...new Set(inWeek.map(lesson => rowKey(positions.get(lesson.id)!.interval)))].sort()
  const cells = new Map<string, OperationLesson[]>()
  for (const lesson of inWeek) {
    const position = positions.get(lesson.id)!, key = position.date + '|' + rowKey(position.interval)
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key)!.push(lesson)
  }
  // 같은 주의 교사들을 바꿔 보아도 수업이 놓이는 줄을 유지한다. 교시 번호로 추정하지 않는다.
  const weekdays = ['월', '화', '수', '목', '금', '토', '일']
  useEffect(() => { onSelectLesson?.(selectedId) }, [selectedId, onSelectLesson])
  useEffect(() => { if (initialLessonId) setSelectedId(initialLessonId) }, [initialLessonId])
  useEffect(() => { if (initialDate && initialDate !== selectedDate) { setSelectedDate(initialDate); setLimit(30) } }, [initialDate])
  useEffect(() => { if (focusSelection.current && selected) { focusSelection.current = false; detailRef.current?.focus() } }, [selectedId, selected])
  useEffect(() => { setLimit(30) }, [selectedDate, teacher, group])
  function chooseMode(next: 'week' | 'day') { setMode(next); onModeChange?.(next) }
  function chooseTarget(nextTeacher: string, nextGroup: string) {
    if (selectionLocked) return
    if (participantBoard) {
      if (nextGroup) previousGroup.current = nextGroup
      else previousTeacher.current = nextTeacher
      if (filters.current?.open) {
        const panel = filters.current
        if (panel.matches(':focus-within')) panel.querySelector('summary')?.focus()
        panel.open = false
      }
    }
    setTeacher(nextTeacher); setGroup(nextGroup); setSelectedId(''); onFilterChange?.({ teacher: nextTeacher, group: nextGroup })
  }
  function switchTarget(byGroup: boolean) {
    // 같은 이름의 반을 추측하지 않고 현재 확정표에 연결된 학급 번호만 사용한다.
    if (selectionLocked || byGroup === Boolean(group)) return
    if (byGroup) {
      const lesson = inWeek.find(row => row.id === selectedId) ?? inWeek[0]
      const next = groups.find(([id]) => id === previousGroup.current)?.[0]
        ?? (lesson && referenceMap.get(lesson.id)?.groups[0]?.id) ?? groups[0]?.[0]
      if (!next) return
      chooseTarget('', next)
    } else {
      const last = previousTeacher.current
      chooseTarget(!last || teachers.some(([id]) => id === last) ? last : memberId, '')
    }
    setTeacherQuery(''); setGroupQuery(''); chooseMode('week')
  }
  function returnToMine() { if (selectionLocked) return; setTeacherQuery(''); setGroupQuery(''); chooseTarget(memberId, '') }
  function closeSelection() { if (selectionLocked) return; setSelectedId(''); focusSelection.current = false; if (selectionButton.current?.isConnected) selectionButton.current.focus(); else headingRef.current?.focus() }
  function changeDate(next: string) {
    try { timetableDateOffset(next, 0) } catch { return }
    setSelectedDate(next); setSelectedId('')
    onRangeChange(timetableWeekStart(next), next)
  }
  function dayButton(day: string, index: number) {
    const count = cellsByDate.get(day) ?? 0
    const available = day >= view.from && day < view.until
    return <button key={day} type="button" className="ttboard-day-button" disabled={locked || selectionLocked}
      aria-label={day + ' ' + weekdays[index] + '요일' + (available && count ? ' 수업 ' + count + '건' : '') + ' 하루 보기'}
      aria-pressed={day === selectedDate} aria-current={day === date ? 'date' : undefined}
      data-filled={available && count > 0} onClick={() => changeDate(day)}>
      <span>{weekdays[index]}</span><b>{Number(day.slice(8))}</b>
    </button>
  }
  const cellsByDate = new Map<string, number>()
  for (const lesson of inWeek) {
    const day = positions.get(lesson.id)!.date
    cellsByDate.set(day, (cellsByDate.get(day) ?? 0) + 1)
  }
  const visibleDays = weekDays.filter((day, index) => index < 5 || cellsByDate.has(day) || day === selectedDate)
  function emptySchedule() {
    const incomplete = mode === 'week' && partialWeek
    return <div className="ttboard-no-class ttops-empty">
      {!incomplete && <strong>{!published ? '공개된 시간표 없음' : mine ? '내게 배정된 수업 없음' : '선택한 수업 없음'}</strong>}
      <p>{mode === 'day' ? '이 날짜에 확인할 수 있는 수업이 없습니다.' : incomplete ? '불러온 기간에서 이 주의 수업을 찾지 못했습니다.' : '이 주에 확인할 수 있는 수업이 없습니다.'}</p>
      {nextDate && nextDate > lastDay && <button type="button" disabled={locked || selectionLocked} onClick={() => changeDate(nextDate)}>다음 수업일 보기 · {nextDate.slice(5)}</button>}
    </div>
  }
  function requestButton(lesson: OperationLesson) {
    if (!mine || !requestable(lesson)) return null
    if (pendingRequests(lesson).length && onOpenRequest) return null
    return <button type="button" className="ttboard-start" aria-label={positions.get(lesson.id)!.date + ' ' + lesson.groupNames.join(' · ') + ' 변경 요청 작성'}
      disabled={locked || selectionLocked} onClick={event => { selectionButton.current = event.currentTarget; setSelectedId(lesson.id); onRequest(lesson) }}>변경</button>
  }
  function item(lesson: OperationLesson) {
    const position = positions.get(lesson.id)!, compact = mode === 'week' && !detailed
    const names = lesson.teachers.map(item => item.name).join(' · ')
    const dateLabel = position.date === position.endDate ? position.date : `${position.date} ~ ${position.endDate}`
    const requests = pendingRequests(lesson)
    const status = lesson.state === 'performed' ? '진행 완료' : lesson.state === 'cancelled' ? '취소'
      : Date.parse(lesson.time.endsAt) <= now ? '지난 수업' : Date.parse(lesson.time.startsAt) <= now ? '수업 시간 중'
      : requests.length ? '변경 대기' : lesson.id === nextLesson?.id && position.date === date ? '다음 수업' : ''
    // 한 학급만 고른 주간표는 대상과 일치하는 반복 표기만 접고 합반·상세·접근성 이름은 그대로 둔다.
    const repeated = compact && group && lesson.groupNames.length === 1 &&
      referenceMap.get(lesson.id)?.groups.length === 1 && referenceMap.get(lesson.id)?.groups[0].name === lesson.groupNames[0]
    const [start, end] = position.interval.split('|')
    const times = timed ? displayClock(start) + '–' + displayClock(end) : ''
    const label = [lesson.label, lesson.groupNames.join(' · '), names, dateLabel, times, status].filter(Boolean).join(' ')
    return <button type="button" key={lesson.id} aria-label={label} title={label} disabled={selectionLocked} data-class-tone={lesson.groupNames.join('/').split('').reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 6, 0)} className={'ttboard-lesson ' + (lesson.state === 'cancelled' ? 'ttboard-cancelled' : '')} aria-pressed={selectedId === lesson.id} aria-controls={selectedId === lesson.id ? id + '-detail' : undefined} onClick={event => { selectionButton.current = event.currentTarget; if (selectedId === lesson.id) { focusSelection.current = false; detailRef.current?.focus() } else { focusSelection.current = true; setSelectedId(lesson.id) } }}>
      <strong>{lesson.label}</strong>{!repeated && classLabel(lesson.groupNames, participantBoard && compact)}
      {timed && (mode === 'day' || changingEnds.has(start)) && <span className="ttboard-clock">{mode === 'week' ? displayClock(end) + ' 종료' : times}</span>}
      {(!compact || !teacher || lesson.teachers.length > 1) && <span className="ttboard-lesson-teachers">{names}</span>}
      {mode === 'week' && detailed && lesson.roomNames.length > 0 && <small>{lesson.roomNames.join(' · ')}</small>}
      {position.endDate !== position.date && <small className="ttboard-cross-day">{position.endDate} 종료</small>}
      {status && <span className="ttboard-status" data-past={status === '지난 수업' || undefined} data-current={status === '다음 수업' || status === '수업 시간 중'}>{status}</span>}
    </button>
  }
  const quickTarget = participantBoard && !basicDay
  const compactTools = quickTarget && mode === 'week' && mine && !teacherQuery && !groupQuery && !detailed
  const teacherPicker = <select aria-label="교사로 보기" value={teacher} disabled={selectionLocked} onChange={event => chooseTarget(event.target.value, '')}>
    <option value={memberId}>내 시간표</option><option value="">허용된 전체 교사</option>
    {unresolvedTeacher && <option value={teacher}>선택한 교사 · 현재 조회에서 확인되지 않음</option>}
    {teacherOptions.rows.map(([key, name]) => <option key={key} value={key}>{teacherLabels.get(key) ?? name}</option>)}
  </select>
  const groupPicker = <select aria-label="학급으로 보기" value={group} disabled={selectionLocked || !validReferences} onChange={event => chooseTarget('', event.target.value)}>
    {!(quickTarget && group) && <option value="">학급 선택</option>}
    {unresolvedGroup && <option value={group}>선택한 학급 · 연결 재확인</option>}
    {groupOptions.rows.map(([key, name]) => <option key={key} value={key}>{groupLabels.get(key) ?? name}</option>)}
  </select>
  return <section className="ttboard" data-view={mode} aria-labelledby={id + '-title'}><style>{styles}{usabilityStyles}{densityStyles}{weekStyles}</style>
    <div className="ttboard-heading ttboard-main-heading"><div className="ttboard-current-target"><h3 ref={headingRef} tabIndex={-1} id={id + '-title'}>{referenceDay ? '날짜별 미확정' : '학교가 확정한 수업'}</h3><p>{group ? groupLabels.get(group) ?? '선택한 학급' : teacher === memberId ? '내 시간표' : teacher ? teacherLabels.get(teacher) ?? '선택한 교사' : '허용된 전체 수업'}</p></div>
      <div className="ttboard-navigation"><button type="button" className="secondary" disabled={locked} onClick={() => changeDate(timetableDateOffset(selectedDate, mode === 'week' ? -7 : -1))}>이전 {mode === 'week' ? '주' : '날'}</button><strong>{mode === 'week' ? <><span className="ttboard-full-range">{weekStart + ' ~ ' + weekDays[6]}</span><span className="ttboard-short-range" aria-hidden="true">{weekStart.slice(2).replaceAll('-', '.')} ~ {weekDays[6].slice(weekDays[6].slice(0, 4) === weekStart.slice(0, 4) ? 5 : 2).replaceAll('-', '.')}</span></> : selectedDate}</strong><button type="button" className="secondary" disabled={locked} onClick={() => changeDate(timetableDateOffset(selectedDate, mode === 'week' ? 7 : 1))}>다음 {mode === 'week' ? '주' : '날'}</button><button type="button" className="secondary" disabled={locked} onClick={() => changeDate(date)}>오늘</button></div>
      <div className="ttboard-mode" aria-label="시간표 보기 방식"><button type="button" className="secondary" aria-pressed={mode === 'week'} onClick={() => chooseMode('week')}>주간표</button><button type="button" className="secondary" aria-pressed={mode === 'day'} onClick={() => chooseMode('day')}>하루 목록</button></div></div>
    <div className="ttboard-choices" data-quick-week={compactTools || undefined}>
      <div className="ttboard-shortcuts">
        {quickTarget && <div role="group" aria-label="시간표 대상" className="participant-target">
          <button type="button" aria-pressed={!group} disabled={selectionLocked} onClick={() => switchTarget(false)}>교사별</button>
          <button type="button" aria-pressed={!!group} disabled={selectionLocked || !groups.length} onClick={() => switchTarget(true)}>학급별</button>
        </div>}
        {!basicDay && <label className="tt-quick-teacher">{!quickTarget && <span>교사</span>}{quickTarget && group ? groupPicker : teacherPicker}</label>}
        {(teacher !== memberId || group || teacherQuery || groupQuery) && <button type="button" className="secondary ttboard-home" disabled={selectionLocked} aria-label="내 시간표로 돌아가기" onClick={returnToMine}>내 시간표<span>로 돌아가기</span></button>}
      </div>
      <div className="ttboard-toolbar"><details ref={filters} className="ttboard-filters"><summary aria-label={compactTools ? '교사·학급·날짜 선택 및 수업 정보 보기' : undefined}>
        <span>{exchangeOnly ? '교사·날짜 선택' : '교사·학급·날짜 선택'}</span>
        {quickTarget && <span className="ttboard-quick-label">찾기·보기</span>}
      </summary><div className="ttboard-targets">
        <div className="ttboard-target-search"><label>교사 찾기<input type="search" aria-label="교사 찾기" value={teacherQuery} placeholder="이름으로 찾기" onChange={event => setTeacherQuery(event.target.value)} aria-describedby={id + '-teacher-search'} /></label>
          {(basicDay || (quickTarget && group)) && <label>교사로 보기{teacherPicker}</label>}
          <p id={id + '-teacher-search'} className="ttboard-search-result" role="status">{teacherQuery.trim() ? `다른 교사 검색 결과 ${teacherOptions.matches}명 · 선택은 유지됩니다.` : '현재 조회된 수업의 교사만 표시합니다.'}</p></div>
        {!exchangeOnly && <div className="ttboard-target-search"><label>학급 찾기<input type="search" aria-label="학급 찾기" value={groupQuery} placeholder="학년·반으로 찾기" disabled={locked || !validReferences} onChange={event => setGroupQuery(event.target.value)} aria-describedby={id + '-group-search'} /></label>
          {!(quickTarget && group) && <label>학급으로 보기{groupPicker}</label>}
          <p id={id + '-group-search'} className="ttboard-search-result" role="status">{groupQuery.trim() ? `학급 검색 결과 ${groupOptions.matches}개 · 선택은 유지됩니다.` : ''}</p></div>}
        </div><div className="ttops-form-row ttboard-filter-date"><label>조회 시작일<input aria-label="조회 시작일" type="date" value={selectedDate} disabled={locked} onChange={event => changeDate(event.target.value)} /></label></div>
      {!exchangeOnly && !validReferences && <p className="ttops-muted">학급별 조회는 학급 식별 정보 연결 후 사용할 수 있습니다. 같은 이름의 학급을 임의로 합치지 않습니다.</p>}
      <p className="ttboard-range">불러온 기간 {view.from} ~ {timetableDateOffset(view.until, -1)} · {view.timeZone}</p></details>
      {!referenceDay && !unresolvedTarget && mode === 'day' && <h4 className="ttboard-day-count"><span>{selectedDate}</span>{outsideDay ? ' 조회 범위 밖' : ` 수업 ${dayLessons.length}건`}</h4>}
      {!referenceDay && mode === 'week' && <button type="button" className="secondary ttboard-density-toggle" aria-pressed={detailed} onClick={() => setDetailed(value => !value)}>수업 정보 자세히</button>}</div>
    </div>
    {quickTarget && !groups.length && !group && <p role="status" className="ttops-muted">현재 조회에서 연결된 학급을 확인할 수 없습니다.</p>}
    {unresolvedGroup && <p role="status">선택한 학급의 연결을 다시 확인해야 합니다. 수업이 없는 것으로 판단하지 않습니다.</p>}
    {unresolvedTeacher && <p role="status">선택한 교사는 현재 불러온 수업에서 확인되지 않습니다. 배정이나 공강 여부를 판단하지 않습니다. 교사를 다시 선택하거나 내 시간표로 돌아가 주세요.</p>}
    {!referenceDay && !unresolvedTarget && mode === 'week' && partialWeek && <p className="ttboard-selection-note" role="status">이 주의 일부 날짜는 아직 불러오지 않았습니다. 조회 범위 밖의 빈칸은 공강을 뜻하지 않습니다.</p>}
    {!unresolvedTarget && mode === 'week' && crowdedWeek && <p role="status">이 주에 수업 {inWeek.length.toLocaleString('ko-KR')}건이 있습니다. 교사나 학급을 선택하면 한눈에 볼 수 있습니다. 일부 수업만 표시하지 않습니다.</p>}
    <div className="ttboard-canvas"><div className="ttboard-schedule">
    {referenceDay}
    {!referenceDay && !unresolvedTarget && !crowdedWeek && mode === 'week' && (visibleDays.length > 5 || detailed) &&
      <span className="ttboard-scroll-hint">{visibleDays.length > 5 ? '주말 포함 · ' : ''}표를 옆으로 밀어 확인하세요 →</span>}
    {!referenceDay && !unresolvedTarget && !crowdedWeek && mode === 'week' && <>
      {!consistent && <p className="ttboard-clock-note" role="status">
        {timed ? '일과가 달라 시작 시각으로 표시합니다.'
          : '수업 시간이 달라 줄 번호가 실제 교시와 다를 수 있습니다.'}
      </p>}
      <div className="ttboard-week" data-compact={!detailed} data-timed={timed || undefined} role="region" aria-label="주간 시간표" tabIndex={0}>
        <table>
          <caption>{teacher === memberId ? '내 ' : ''}주간 시간표 · {timed ? '학교 시각 기준' : '수업 시작 순서'}</caption>
          <thead><tr><th scope="col">{timed ? '시작' : '순서'}</th>{visibleDays.map(day =>
            <th key={day} scope="col" className={day === date ? 'ttboard-today' : ''}>{weekdays[weekDays.indexOf(day)]}<span>{day.slice(5).replace('-', '/')}</span></th>
          )}</tr></thead>
          <tbody>{intervals.map((interval, index) => <tr key={interval}>
            <th scope="row">{timed ? displayClock(interval) : index + 1}</th>
            {visibleDays.map(day => <td key={day} data-today={day === date || undefined}>
              {day < view.from || day >= view.until ? <small>조회 범위 밖</small> : (cells.get(day + '|' + interval) ?? []).map(item)}
            </td>)}
          </tr>)}</tbody>
        </table>
        {!inWeek.length && emptySchedule()}
      </div>
    </>}
    {!referenceDay && !unresolvedTarget && mode === 'day' && <div className="ttboard-days"><nav className="ttboard-day-strip" aria-label="요일별 수업">{weekDays.map(dayButton)}</nav>{outsideDay ? <p className="ttboard-selection-note" role="status">이 날짜는 아직 불러오지 않았습니다. 수업이 없는 것으로 판단하지 않습니다.</p> : dayLessons.length ? <ol>{dayLessons.slice(0, limit).map(lesson => <li className="ttboard-day-row" key={lesson.id}>{item(lesson)}{requestButton(lesson)}</li>)}</ol> : emptySchedule()}{dayLessons.length > limit && <button type="button" className="secondary" onClick={() => setLimit(value => value + 30)}>수업 더 보기</button>}</div>}
    {selectedId && !selected && <p className="ttboard-selection-note" role="status">연결한 수업을 현재 조회에서 찾지 못했습니다. 날짜와 조회 기간을 확인해 주세요. 수업이 취소되거나 삭제됐다고 판단하지 않습니다.</p>}
    </div>{selected && <aside className="ttboard-inspector" aria-label="수업 상세와 작업">
    <section ref={detailRef} id={id + '-detail'} tabIndex={-1} className="ttboard-detail" aria-labelledby={id + '-detail-title'} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSelection() } }}><div className="ttboard-heading"><h4 id={id + '-detail-title'}>선택한 수업</h4><button type="button" className="secondary" disabled={selectionLocked} onClick={closeSelection}>수업 상세 닫기</button></div>{selectedOutsideFilter && <p className="ttboard-selection-note">연결해 연 수업입니다. 현재 교사·학급 필터와 관계없이 이 수업의 상세를 표시합니다.</p>}<OperationLessonLabel lesson={selected} timeZone={view.timeZone} showTime={!consistent} />
      {!requestable(selected) && <p className="ttops-muted">{selected.state === 'cancelled' ? '취소된 수업입니다.' : selected.state === 'performed' || Date.parse(selected.time.startsAt) <= now ? '이미 시작된 수업은 교환할 수 없습니다.' : !selected.teachers.some(person => person.id === memberId) ? '내게 배정된 수업에서 변경을 요청하세요.' : '현재 이 수업은 변경 요청이 제한됩니다.'}</p>}
      <div className="ttboard-actions">
        {onOpenRequest && pendingRequests(selected).map(row => {
          const attention = exchangeAttention(row, now)
          return <button key={row.id} type="button" disabled={locked || selectionLocked} onClick={() => onOpenRequest(row.id)}>
            {attention.consent ? '동의 요청 보기' : attention.approval ? '승인 요청 보기' : '진행 중인 요청 보기'}
          </button>
        })}
        <button type="button" className={pendingRequests(selected).length ? 'secondary' : undefined} disabled={locked || selectionLocked || !requestable(selected)} onClick={() => onRequest(selected)}>이 수업 변경 요청</button>{onOpenLesson && <button type="button" className="secondary" disabled={locked} onClick={() => onOpenLesson(selected.id, timetableLocalDate(selected.time.startsAt, view.timeZone))}>수업 연결 열기</button>}</div></section>
    {!exchangeOnly && <section className="ttboard-detail" aria-label="선택 수업의 추가 처리">
      <div className="ttboard-actions">
        {onIntervention && selected.state === 'scheduled' && Date.parse(selected.time.startsAt) > Date.now() && <><button type="button" className="secondary" disabled={locked || interventionLocked || !interventionCurrent} onClick={() => onIntervention(selected, 'substitute')}>대강 요청 작성</button><button type="button" className="secondary" disabled={locked || interventionLocked || !interventionCurrent} onClick={() => onIntervention(selected, 'cancel')}>휴강 요청 작성</button></>}
        {onIntervention && selected.state === 'cancelled' && <button type="button" className="secondary" disabled={locked || interventionLocked || !interventionCurrent} onClick={() => onIntervention(selected, 'makeup')}>이 취소 수업 보강 작성</button>}
        {onOpenRecords && <button type="button" className="secondary" disabled={locked || selectionLocked} onClick={() => onOpenRecords(selected.id)}>이 수업 실시 기록 보기</button>}
      </div>
      {onIntervention && !interventionCurrent && <p className="ttops-muted">대강·휴강·보강의 현재 수업 연결을 확인한 뒤 요청을 작성할 수 있습니다.</p>}
      {!!selectedChanges.length && <details><summary>현재 수업판과 일치하는 변경 근거</summary><ul>{selectedChanges.map((change, index) => <li key={change.kind + index}><strong>{change.label}</strong>{change.before && <p>이전 담당: {change.before.teachers.map(person => teacherLabels.get(person.id) ?? person.name + timetableCode(person.id)).join(' · ')}</p>}{change.originalLessonId && <p>취소 원수업: {originalLessonLabel(change.originalLessonId, view.lessons, view.timeZone)}</p>}</li>)}</ul><p className="ttops-muted">조회된 적용 완료 이력만 표시합니다. 개인 사유와 전체 이력을 뜻하지 않습니다.</p></details>}
    </section>}</aside>}</div>
    {!exchangeOnly && <PublishedTimetableExport view={view} references={validReferences} interventions={interventions} memberId={memberId} teacherId={teacher} groupId={group} date={selectedDate} mode={mode} locked={locked} />}
  </section>
}
