import { useRef, useState } from 'react'
import type { useTimetableEntry } from './useTimetableEntry'
import type { WorkspaceProps, TimetableMode as Mode } from './designer-model'

export function timetableHeader(props: WorkspaceProps, entry: ReturnType<typeof useTimetableEntry>) {
  const { selectedMode, coreOnly, locked, canManage, inConversation, hasEditorRecovery, hasImportRecovery,
    management, returnTo, navigate, openBasicTimetable, browsing } = entry
  return (shared = false, back?: () => void, exchange?: React.ReactNode) => <header className="timetable-entry-header ws-page-intro" data-week-entry={coreOnly || undefined}><div>{inConversation ? <h3>시간표 업무</h3> : selectedMode === 'editor' ? <strong>시간표</strong> : <h1>시간표</h1>}</div>
      <TimetableEntryNavigation mode={selectedMode} locked={locked} canManage={canManage} coreOnly={coreOnly} onOpenStudio={props.onOpenStudio} editorRecovery={hasEditorRecovery} importRecovery={hasImportRecovery} managementError={management.status === 'error'} onRetry={management.retry} viewing={back ? shared : undefined} exchange={exchange ?? (coreOnly && (selectedMode === 'classes' || selectedMode === 'roster') && <button className="tt-request-tab" type="button" disabled={locked} onClick={() => returnTo('exchange')}>교환·변경 요청</button>)}
        onNavigate={next => {
          if (next === 'operations' && back) return back()
          if (coreOnly && next === 'operations' && (selectedMode === 'classes' || selectedMode === 'roster')) return returnTo('shared')
          if (coreOnly && next === 'roster') return openBasicTimetable(browsing.current.date ?? props.initialDate ?? props.date)
          navigate(next)
        }} />
    </header>
}

export function TimetableEntryNavigation({ mode, locked, canManage, coreOnly, viewing, exchange, onOpenStudio, editorRecovery, importRecovery, managementError, onRetry, onNavigate }: {
  mode: Mode; locked: boolean; canManage: boolean; editorRecovery: boolean; importRecovery: boolean; managementError: boolean
  viewing?: boolean; exchange?: React.ReactNode
  coreOnly?: boolean; onOpenStudio?: () => void
  onRetry: () => void; onNavigate: (mode: Mode) => void
}) {
  const showTools = canManage && !coreOnly
  return <nav aria-label="시간표 작업 구분" className="timetable-entry-navigation">
    <button type="button" className="secondary" aria-pressed={viewing ?? mode === 'operations'} disabled={locked && !(viewing ?? mode === 'operations')} aria-label={coreOnly ? '교사별 시간표 보기' : undefined} onClick={() => onNavigate('operations')}>{coreOnly ? '교사별' : '시간표 보기'}</button>
    {(showTools || editorRecovery) && <button type="button" className="secondary" aria-pressed={mode === 'editor'} disabled={locked && mode !== 'editor'} onClick={() => onNavigate('editor')}>{showTools ? '편성 관리' : '편성 요청 결과 확인'}</button>}
    <button type="button" className="secondary" aria-pressed={mode === 'classes'} disabled={locked} aria-label={coreOnly ? '학급별 시간표' : undefined} onClick={() => onNavigate('classes')}>{coreOnly ? '학급별' : '학급 시간표'}</button>
    <button type="button" className="secondary" aria-pressed={mode === 'roster'} disabled={locked} title="휴업·교환 반영 전 기본 배치" onClick={() => onNavigate('roster')}>기본 주간표</button>
    {exchange}
    {canManage && onOpenStudio && <button type="button" className="tt-studio-link" disabled={locked} onClick={onOpenStudio}>시간표 관리실<span aria-hidden="true"> →</span></button>}
    {(showTools || importRecovery) && <details className="timetable-entry-tools" open={mode === 'pilot' || mode === 'import' || undefined}>
      <summary>{showTools ? '시간표 관리 도구' : '가져오기 요청 확인'}</summary><div>
        {showTools && <button type="button" className="secondary" aria-pressed={mode === 'pilot'} disabled={locked && mode !== 'pilot'} onClick={() => onNavigate('pilot')}>9학급 운영 연습</button>}
        <button type="button" className="text-button" aria-pressed={mode === 'import'} disabled={locked && mode !== 'import'} onClick={() => onNavigate('import')}>{showTools ? '실제 시간표 가져오기' : '가져오기 요청 결과 확인'}</button>
      </div></details>}
    {managementError && <button type="button" disabled={locked} onClick={onRetry}>관리 도구 권한 다시 확인</button>}
  </nav>
}

export function StudioAccessStatus({ entry, onOpenCore }: {
  entry: ReturnType<typeof useTimetableEntry>; onOpenCore?: () => void
}) {
  const { locked, navigate, management } = entry
  return <>
    <TimetableStudioHeader locked={locked} onOpenCore={onOpenCore} onNavigate={navigate} />
    {management.status === 'loading' ? <p role="status">시간표 관리 권한을 확인하고 있습니다.</p>
      : management.status === 'error' ? <div role="alert"><p>시간표 관리 권한을 확인하지 못했습니다.</p><button type="button" onClick={management.retry}>관리 도구 권한 다시 확인</button></div>
      : <p role="status">현재 학교의 시간표 관리 권한이 필요합니다.</p>}
  </>
}

const studioSections: ReadonlyArray<readonly [Mode, string]> = [
  ['hours', '주간표·시수'],
  ['roster', '기본 주간표'],
  ['editor', '편성 관리'],
  ['import', '시간표 가져오기'],
  ['operations', '확정·학사 변경'],
  ['pilot', '운영 연습'],
]

export function TimetableStudioHeader({ mode, locked, onOpenCore, onNavigate, onOpenAdvisor, onOpenAgent, onOpenRoster }: {
  mode?: Mode; locked: boolean; onOpenCore?: () => void; onNavigate: (mode: Mode) => void
  onOpenAdvisor?: () => void
  onOpenAgent?: () => void
  onOpenRoster?: () => void
}) {
  const [panel, setPanel] = useState<'setup' | 'ai'>()
  const setupButton = useRef<HTMLButtonElement>(null)
  const aiButton = useRef<HTMLButtonElement>(null)
  const setup = mode !== 'hours' || panel === 'setup'
  function run(open: () => void) {
    setPanel(undefined)
    open()
  }
  return <header className="tt-studio-header" onKeyDown={event => {
    if (event.key !== 'Escape' || !panel) return
    event.stopPropagation()
    const trigger = panel === 'ai' ? aiButton : setupButton
    trigger.current?.focus()
    setPanel(undefined)
  }}>
    <div className="tt-studio-title">
      <h1 tabIndex={-1}>시간표 관리실</h1>
      {onOpenCore && <button type="button" className="secondary tt-core" disabled={locked} onClick={onOpenCore}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m11 5-7 7 7 7M4 12h16"/></svg>
        <span>시간표 보기</span>
      </button>}
      {mode === 'hours' && <button type="button" className="secondary tt-settings" aria-label="편성·학기 설정" ref={setupButton} disabled={locked}
        aria-expanded={setup} onClick={() => setPanel(setup ? undefined : 'setup')}>
        편성·학기<span className="tt-settings-suffix">설정</span><span aria-hidden="true">{setup ? '▴' : '▾'}</span>
      </button>}
      {mode && (onOpenAgent || onOpenAdvisor) && <button type="button" ref={aiButton} className="tt-hours-ai" disabled={locked}
        aria-expanded={panel === 'ai'} onClick={() => setPanel(panel === 'ai' ? undefined : 'ai')}>
        <span aria-hidden="true">✦</span> AI 도움
      </button>}
    </div>
    {mode && panel === 'ai' && <div className="tt-studio-helpers" role="group" aria-label="어떤 도움이 필요한가요?">
      {onOpenAgent && <button type="button" className="secondary" disabled={locked} onClick={() => run(onOpenAgent)}>
        <strong>시간표 AI</strong> 수업 찾기·변경안 준비
      </button>}
      {onOpenAdvisor && <button type="button" className="secondary" disabled={locked} onClick={() => run(onOpenAdvisor)}>
        <strong>시수 AI</strong> 과목별 과부족·보강 상담
      </button>}
    </div>}
    {mode && setup && <nav aria-label="시간표 관리 작업" className="tt-studio-sections">
      {studioSections.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} disabled={locked && mode !== id} onClick={() => run(() => onNavigate(id))}>{label}</button>)}
      {onOpenRoster && <button type="button" disabled={locked} onClick={() => run(onOpenRoster)}>교사 명부</button>}
    </nav>}
  </header>
}
