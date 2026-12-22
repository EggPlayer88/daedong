import { clearTabCheckpoints } from '../../../workhub/src/app/tab-checkpoint'
import { Suspense } from 'react'
import { SiteNavigationProvider } from '../site/site-navigation.jsx'
import UnifiedPageShell from '../site/UnifiedPageShell.jsx'
import { Outlet, useLocation } from 'react-router-dom'
import { signOut, ROLE_LABELS, ROLE_COLORS } from '@daedong/shared'
import { useAuth } from '../lib/AuthContext.jsx'
import { useRef, useState } from 'react'

export default function Layout() {
  const { profile } = useAuth()
  const { pathname } = useLocation()
  const workhub = ['/workhub', '/workhub/timetable', '/workhub/exchange'].includes(pathname.replace(/\/+$/, ''))
  const content = useRef(null)

  const [integrated, setIntegrated] = useState(false)
  const account = (
    <div className="me">
      {profile && (
        <>
          <span className="me-name" title={profile.name}>
            {profile.name}
          </span>
          <RoleBadge role={profile.role} />
        </>
      )}
      <button className="btn-plain" onClick={() => { clearTabCheckpoints(); return signOut() }}>
        로그아웃
      </button>
    </div>
  )

  return (
    <SiteNavigationProvider account={account} onIntegrated={setIntegrated}>
      <div className="app app-workhub app-unified">
        <a
          className="site-skip-link"
          href="#site-main"
          onClick={(event) => {
            event.preventDefault()
            content.current?.focus()
          }}
        >
          본문으로 바로가기
        </a>
        {/* 연결 확인·입력 복구 중에도 계정과 로그아웃은 항상 사용할 수 있다. */}
        {!integrated && <header className="topbar">
          <div className="brand">대동여중 업무혁신시스템</div>
          {account}
        </header>}

        <main className="content" id="site-main" ref={content} tabIndex={-1}>
          {workhub ? (
            <Outlet />
          ) : (
            <Suspense fallback={<p role="status">업무 화면을 준비하고 있습니다…</p>}>
              <UnifiedPageShell>
                <Outlet />
              </UnifiedPageShell>
            </Suspense>
          )}
        </main>
      </div>
    </SiteNavigationProvider>
  )
}

export function RoleBadge({ role }) {
  const color = ROLE_COLORS[role] ?? '#8b95ad'
  return (
    <span
      className="badge"
      style={{ color: 'var(--text)', borderColor: `${color}40`, background: `${color}18` }}
    >
      {ROLE_LABELS[role] ?? role}
    </span>
  )
}
