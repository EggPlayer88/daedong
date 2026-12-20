import { SeasonalWorkProvider } from './site/SeasonalWorkProvider.jsx'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/AuthContext.jsx'
import Layout from './components/Layout.jsx'
import LoginPage from './pages/LoginPage.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import { deferredPage } from './components/DeferredPage.jsx'
import PendingPage from './pages/PendingPage.jsx'
import WorkhubPage from './pages/WorkhubPage.jsx'
import SchoolSetupPage from './pages/SchoolSetupPage.jsx'
import { visibleModules } from './lib/modules.js'
import { MessagingPilotProvider, useMessagingPilot } from './lib/MessagingPilotContext.jsx'

const SeasonalSettingsPage = deferredPage(() => import('./site/SeasonalSettingsPage.jsx'), '기간 업무 관리')

const CalendarPage = deferredPage(() => import('./pages/CalendarPage.jsx'), '학사일정')
const SubmissionsPage = deferredPage(() => import('./pages/SubmissionsPage.jsx'), '평가계획 제출')
const DocAiPage = deferredPage(() => import('./pages/DocAiPage.jsx'), '문서 작성 AI')
const AdminUsersPage = deferredPage(() => import('./pages/AdminUsersPage.jsx'), '사용자 관리')
const TimetableManagerPage = deferredPage(() => import('./pages/TimetableManagerPage.jsx'), '시간표 관리실')
const TimetableExchangePage = deferredPage(() => import('./pages/TimetableExchangePage.jsx'), '시간표 교환')

// 모듈 key → 화면. 라우트 목록은 lib/modules.js 가 정한다 —
// **볼 수 없는 모듈은 라우트를 아예 만들지 않는다.** 메뉴만 숨기면 주소를 아는
// 사람이 그대로 들어온다. 등록되지 않은 경로는 아래 '*' 가 대시보드로 돌려보낸다.
const SCREENS = {
  dashboard: <DashboardPage />,
  account: <DashboardPage accountOnly />,
  'seasonal-settings': <SeasonalSettingsPage />,
  'doc-ai': <DocAiPage />,
  submissions: <SubmissionsPage />,
  calendar: <CalendarPage />,
  workhub: <WorkhubPage />,
  'timetable-manager': <TimetableManagerPage />,
  'timetable-exchange': <TimetableExchangePage />,
  'workhub-setup': <SchoolSetupPage />,
  'admin-users': <AdminUsersPage />,
}

// 로그인 전에는 무조건 로그인 화면. 세션 확인 중에는 아무것도 그리지 않는다
// (깜빡임 방지 겸, OAuth 복귀 직후 로그인 화면이 스쳐 보이는 것을 막는다)
function Gate() {
  const { isLoggedIn, loading, profile, profileLoading, profileError } = useAuth()
  const { access: pilotAccess, checking: pilotChecking, managerAccess, managerChecking, exchangeAccess, exchangeChecking } = useMessagingPilot()
  const { pathname } = useLocation()

  if (loading) return <div className="boot">불러오는 중…</div>
  if (!isLoggedIn) return <LoginPage />

  // 프로필을 아직 못 읽었으면 판정을 미룬다 — 승인된 사용자에게 대기 화면이
  // 스쳐 보이지 않게. (프로필 조회 실패는 아래 대시보드가 사유를 보여준다)
  if (!profileError && (profileLoading || !profile)) return <div className="boot">불러오는 중…</div>

  // 승인 대기 (D20) — 앱 진입 차단. 라우트 자체를 만들지 않는다
  if (profile && profile.is_active === false) return <PendingPage />

  // 직접 들어온 시범 주소는 서버 판정 전 대시보드로 보내지 않는다. 기존 교사 화면은 기다리지 않는다.
  if ((pathname === '/' || pathname === '/workhub') && pilotChecking) return <p role="status">업무실 시험 권한 확인 중…</p>
  if (pathname.replace(/\/+$/, '') === '/workhub/timetable' && managerChecking) return <p role="status">시간표 관리 권한 확인 중…</p>
  if (pathname.replace(/\/+$/, '') === '/workhub/exchange' && exchangeChecking) return <p role="status">시간표 교환 권한 확인 중…</p>
  const mods = visibleModules(profile, pilotAccess, managerAccess, exchangeAccess)
  if (pathname === '/' && mods.some(item => item.key === 'workhub')) return <Navigate to="/workhub" replace />

  return (
    <Routes>
      <Route element={<Layout />}>
        {mods.map((m) =>
          m.to === '/' ? (
            <Route key={m.key} index element={SCREENS[m.key]} />
          ) : (
            <Route key={m.key} path={m.to.replace(/^\//, '')} element={SCREENS[m.key]} />
          )
        )}
        {/* 공개 범위 밖이거나 없는 주소는 대시보드로 (URL 직접 접근 차단) */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <MessagingPilotProvider><SeasonalWorkProvider><BrowserRouter>
        <Gate />
      </BrowserRouter></SeasonalWorkProvider></MessagingPilotProvider>
    </AuthProvider>
  )
}
