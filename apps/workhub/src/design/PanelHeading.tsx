import type { ReactNode } from 'react'

// 긴 소속 정보는 본문과 함께 스크롤하고 제목과 닫기만 같은 자리에 남긴다.
export function PanelHeading({ id, title, onClose, className, children, action }: {
  id: string
  title: string
  onClose: () => void
  className?: string
  children?: ReactNode
  action?: ReactNode
}) {
  return <header className={className}>
    <div className="ws-panel-bar">
      <h2 id={id}>{title}</h2>
      {action}
      <button type="button" className="ws-panel-close" aria-label={title + ' 닫기'} onClick={onClose}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="m6 6 12 12M18 6 6 18"/>
        </svg>
      </button>
    </div>
    {children}
  </header>
}
