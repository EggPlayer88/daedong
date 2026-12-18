import { useAuth } from '../lib/AuthContext.jsx'
import { useMessagingPilot } from '../lib/MessagingPilotContext.jsx'
import { parseTimetableManager } from '../lib/timetable-manager.js'
import { AppearanceSurface } from '../site/AppearanceSurface.jsx'
import { TimetableManagerWorkspace } from '../../../workhub/src/participation/TimetableManagerWorkspace'

export default function TimetableManagerPage() {
  const { session, profile, profileError } = useAuth()
  const { managerAccess } = useMessagingPilot()
  const access = parseTimetableManager(managerAccess, profile, session?.user?.id)
  if (profileError || !access) return <p role="alert">시간표 관리 권한을 확인해 주세요.</p>
  return <AppearanceSurface>
    <TimetableManagerWorkspace access={access} />
  </AppearanceSurface>
}
