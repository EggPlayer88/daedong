import { createContext, useContext } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { SiteNavigationContext } from '../../../workhub/src/app/site-navigation'
import { visibleModules } from '../lib/modules.js'
import { useAuth } from '../lib/AuthContext.jsx'
import { useMessagingPilot } from '../lib/MessagingPilotContext.jsx'
import { useSeasonalWork } from './SeasonalWorkProvider.jsx'
import { useExchangeNotice } from '../lib/useTimetableAccess.js'

const ConsentContext = createContext(null)
export const useConsentNotice = () => useContext(ConsentContext)

export function ExchangeLinkLabel({ label, notice }) {
  if (!notice) return label
  return <span className="site-exchange-notice">
    <span>{label}</span>
    <small>앞으로 {notice.days}일 · 내 동의 대기 {notice.count}건</small>
    {notice.deadline && <strong data-urgent={notice.deadline.urgent}>
      {notice.deadline.urgent ? '기한 임박' : '가장 빠른 기한'} · {notice.deadline.label}
    </strong>}
  </span>
}

export function SiteNavigationProvider({ children, account, onIntegrated }) {
  const { profile } = useAuth(),
    { access, managerAccess, exchangeAccess } = useMessagingPilot(),
    { pathname } = useLocation()
  const seasonal = useSeasonalWork()
  const modules = visibleModules(profile, access, managerAccess, exchangeAccess)
  const current = modules.find((item) => item.to === (pathname.replace(/\/+$/, '') || '/'))
  const exchange = modules.find(item => item.key === 'timetable-exchange')
  const notice = useExchangeNotice(exchange && current !== exchange ? exchangeAccess : null)
  const link = (item) => (
    <NavLink key={item.key} to={item.to} state={item === exchange ? notice?.target : undefined}
      end={item.end} className="ws-menu-button ws-site-link">
      {item === exchange ? <ExchangeLinkLabel label={item.label} notice={notice} /> : item.label}
    </NavLink>
  )
  const visible = seasonal.state?.enabled === true
  const value = {
    account,
    onIntegrated,
    current:
      pathname === '/workhub' ? undefined : { key: pathname, title: current?.label ?? '학교 업무' },
    seasonal: visible
      ? modules.filter((item) => ['doc-ai', 'submissions'].includes(item.key)).map(link)
      : undefined,
    utilities: modules
      .filter((item) =>
        ['account', 'admin-users', 'workhub-setup', 'calendar', 'seasonal-settings', 'timetable-manager', 'timetable-exchange'].includes(
          item.key,
        ),
      )
      .map(link),
    home: modules.some((item) => item.key === 'workhub') && !['timetable-manager', 'timetable-exchange'].includes(current?.key)
      ? undefined
      : link(modules.find((item) => item.key === 'dashboard')),
  }
  return <ConsentContext.Provider value={notice}>
    <SiteNavigationContext.Provider value={value}>{children}</SiteNavigationContext.Provider>
  </ConsentContext.Provider>
}
