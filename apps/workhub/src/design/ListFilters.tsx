import { useId, useState, type ReactNode, type Ref } from 'react'
import { Glyph } from './Symbol'
import styles from './list-filters.css?inline'

interface ListFiltersProps {
  subject: string
  searchRef: Ref<HTMLInputElement>
  search: string
  onSearch: (value: string) => void
  placeholder: string
  applied: string[]
  action?: ReactNode
  children: ReactNode
}

// 검색은 늘 한 번에, 상세 조건은 좁은 화면에서만 접는다.
// 같은 입력 요소를 유지해 화면 폭이나 비서 창이 바뀌어도 선택과 편집 위치를 잃지 않는다.
export function ListFilters({ subject, searchRef, search, onSearch, placeholder, applied, action, children }: ListFiltersProps) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const label = subject + ' 필터'
  return <div className="dd-list-filters" data-action={action ? true : undefined}>
    <style>{styles}</style>
    <div className="lf-bar">
      <label className="lf-query" htmlFor={id + '-search'}>
        <span>{subject} 검색</span>
        <span className="lf-input">
          <Glyph name="search" />
          <input ref={searchRef} id={id + '-search'} type="search" value={search}
            onChange={event => onSearch(event.target.value)} placeholder={placeholder} />
        </span>
      </label>
      <button type="button" className="lf-toggle" aria-label={label} title={label}
        aria-controls={id} aria-expanded={expanded} data-applied={applied.length > 0 || undefined}
        aria-describedby={applied.length && !expanded ? id + '-summary' : undefined}
        onClick={() => setExpanded(!expanded)}>
        <Glyph name="settings" /><span>필터</span>
      </button>
      <div id={id} className="lf-options" onFocus={() => setExpanded(true)}>{children}</div>
      {action}
    </div>
    {applied.length > 0 && !expanded && <div id={id + '-summary'} className="lf-applied">{applied.join(' · ')}</div>}
  </div>
}
