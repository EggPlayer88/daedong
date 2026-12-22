import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { AppearancePreferences } from '../appearance/preferences'
import styles from './foundation.css?inline'
import { Glyph } from './Symbol'

// 한 화면의 경계에 한 번만 둔다. 업무 상태와 권한은 원래 화면에서 관리한다.
export function DesignSurface({ children, appearance }: { children: ReactNode; appearance?: Partial<AppearancePreferences> }) {
  return <div className="dd-ui" data-theme={appearance?.theme} data-density={appearance?.density} data-text-size={appearance?.textSize}>
    <style>{styles}</style>
    {children}
  </div>
}

type ActionProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  kind?: 'solid' | 'line' | 'soft' | 'plain'
  iconLabel?: string
}

export function Action({ kind = 'line', iconLabel, className = '', type = 'button', ...props }: ActionProps) {
  return <button type={type} className={('dd-action ' + className).trim()} data-kind={kind}
    data-icon={iconLabel ? '' : undefined} aria-label={iconLabel} title={iconLabel} {...props} />
}

export function SectionHeading({ children, count, action }: { children: ReactNode; count?: number; action?: ReactNode }) {
  return <header className="dd-head">
    <h2>{children}{count != null && <span className="dd-count">{count}</span>}</h2>
    {action}
  </header>
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'assistant'
export function StatusTag({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className="dd-tag" data-tone={tone}>{children}</span>
}

export function Progress({ label, value, total }: { label: string; value: number; total: number }) {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(value) || value < 0 || value > total) return null
  return <div className="dd-meter" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={total}>
    <span style={{ width: (100 * value / total) + '%' }} />
  </div>
}

type FilterProps<T extends string> = {
  label: string; options: readonly { value: T; label: string; count?: number }[]
  selected: T; onSelect: (value: T) => void
}

// 보이는 수와 선택 가능한 범위는 호출한 화면에서 검증된 값을 넘긴다.
export function FilterGroup<T extends string>({ label, options, selected, onSelect }: FilterProps<T>) {
  return <div className="dd-filters" role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button"
      aria-pressed={option.value === selected} onClick={() => onSelect(option.value)}>
      {option.label}{option.count != null && <b> {option.count}</b>}
    </button>)}
  </div>
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (next: string) => void }) {
  return <label className="dd-search">
    <Glyph name="search" />
    <input type="search" placeholder={label} aria-label={label} value={value} onChange={e => onChange(e.target.value)} />
  </label>
}
