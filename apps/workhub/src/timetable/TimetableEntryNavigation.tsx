import type { TimetableMode as Mode } from './designer-model'

export function TimetableEntryNavigation({ mode, locked, canManage, coreOnly, onOpenStudio, editorRecovery, importRecovery, managementError, onRetry, onNavigate }: {
  mode: Mode; locked: boolean; canManage: boolean; editorRecovery: boolean; importRecovery: boolean; managementError: boolean
  coreOnly?: boolean; onOpenStudio?: () => void
  onRetry: () => void; onNavigate: (mode: Mode) => void
}) {
  const showTools = canManage && !coreOnly
  return <nav aria-label="시간표 작업 구분" className="timetable-entry-navigation">
    <button type="button" className="secondary" aria-pressed={mode === 'operations'} disabled={locked && mode !== 'operations'} onClick={() => onNavigate('operations')}>시간표 보기</button>
    {(showTools || editorRecovery) && <button type="button" className="secondary" aria-pressed={mode === 'editor'} disabled={locked && mode !== 'editor'} onClick={() => onNavigate('editor')}>{showTools ? '편성 관리' : '편성 요청 결과 확인'}</button>}
    <button type="button" className="secondary" aria-pressed={mode === 'roster'} disabled={locked} onClick={() => onNavigate('roster')}>기본 주간표</button>
    {canManage && onOpenStudio && <button type="button" className="tt-studio-link" disabled={locked} onClick={onOpenStudio}>시간표 관리실<span aria-hidden="true"> →</span></button>}
    {(showTools || importRecovery) && <details className="timetable-entry-tools" open={mode === 'pilot' || mode === 'import' || undefined}>
      <summary>{showTools ? '시간표 관리 도구' : '가져오기 요청 확인'}</summary><div>
        {showTools && <button type="button" className="secondary" aria-pressed={mode === 'pilot'} disabled={locked && mode !== 'pilot'} onClick={() => onNavigate('pilot')}>9학급 운영 연습</button>}
        <button type="button" className="text-button" aria-pressed={mode === 'import'} disabled={locked && mode !== 'import'} onClick={() => onNavigate('import')}>{showTools ? '실제 시간표 가져오기' : '가져오기 요청 결과 확인'}</button>
      </div></details>}
    {managementError && <button type="button" disabled={locked} onClick={onRetry}>관리 도구 권한 다시 확인</button>}
  </nav>
}

const studioSections: ReadonlyArray<readonly [Mode, string]> = [
  ['hours', '학급 시수·나이스'],
  ['roster', '기본 주간표'],
  ['editor', '편성 관리'],
  ['import', '시간표 가져오기'],
  ['operations', '확정·학사 변경'],
  ['pilot', '운영 연습'],
]

export function TimetableStudioHeader({ mode, locked, onOpenCore, onNavigate }: {
  mode?: Mode; locked: boolean; onOpenCore?: () => void; onNavigate: (mode: Mode) => void
}) {
  return <header className="tt-studio-header">
    <div className="tt-studio-title">
      <h1 tabIndex={-1}>시간표 관리실</h1>
      {onOpenCore && <button type="button" className="secondary" disabled={locked} onClick={onOpenCore}><span aria-hidden="true">← </span>시간표 보기</button>}
    </div>
    {mode && <nav aria-label="시간표 관리 작업" className="tt-studio-sections">
      {studioSections.map(([id, label]) => <button key={id} type="button" aria-pressed={mode === id} disabled={locked && mode !== id} onClick={() => onNavigate(id)}>{label}</button>)}
    </nav>}
  </header>
}
