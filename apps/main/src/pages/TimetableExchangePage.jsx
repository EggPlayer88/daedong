import { useLocation } from 'react-router-dom'
import { useAuth } from '../lib/AuthContext.jsx'
import { useMessagingPilot } from '../lib/MessagingPilotContext.jsx'
import { parseTimetableExchange } from '../lib/timetable-exchange.js'
import { AppearanceSurface } from '../site/AppearanceSurface.jsx'
import { TimetableExchangeWorkspace } from '../../../workhub/src/participation/TimetableExchangeWorkspace'

export default function TimetableExchangePage() {
  const { session, profile, profileError } = useAuth()
  const { exchangeAccess } = useMessagingPilot()
  const access = parseTimetableExchange(exchangeAccess, profile, session?.user?.id)
  if (profileError || !access) return <p role="alert">시간표 교환 권한을 확인해 주세요.</p>
  return <ExchangeEntry access={access} />
}

function ExchangeEntry({ access }) {
  const { state } = useLocation()
  return <AppearanceSurface>
    <TimetableExchangeWorkspace access={access} target={state} />
  </AppearanceSurface>
}
