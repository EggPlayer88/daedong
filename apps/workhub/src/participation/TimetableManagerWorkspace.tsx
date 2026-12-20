import { timetableStudioPage } from '../app/navigation'
import { TimetableWorkspace } from '../timetable/TimetableWorkspace'
import { TimetableSession, type TimetableAccess } from './TimetableSession'

export function TimetableManagerWorkspace({ access }: { access: TimetableAccess & { revision: number } }) {
  return <TimetableSession mode="manager" access={access}>{(props, navigation) => {
    const studio = navigation.page === timetableStudioPage
    return <TimetableWorkspace key={navigation.page} delegated surface={studio ? 'studio' : 'core'} {...props}
      onOpenCore={studio ? () => navigation.requestNavigate('timetable') : undefined}
      onOpenStudio={studio ? undefined : () => navigation.requestNavigate(timetableStudioPage)} />
  }}</TimetableSession>
}
