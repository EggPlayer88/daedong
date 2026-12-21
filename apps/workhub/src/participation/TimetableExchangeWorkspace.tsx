import { useMemo } from 'react'
import { TimetableOperationsPanel } from '../timetable/TimetableOperationsWorkspace'
import { createTimetableOperationsServer } from '../timetable/operations-server'
import { createTimetableOperationsExtensions } from '../timetable/operations-next-server'
import styles from '../timetable/timetable.css?inline'
import { consentDestination } from './exchange-notice'
import { TimetableSession, type TimetableAccess, type TimetableSessionProps } from './TimetableSession'

export function TimetableExchangeWorkspace({ access, target }: { access: TimetableAccess; target?: unknown }) {
  return <TimetableSession mode="exchange" access={access}>{props => <Exchange {...props} target={target} />}</TimetableSession>
}

// 교환과 추천에 필요한 연결만 넘긴다. 수업 실시 기록·대강·AI·편성 서버는 연결하지 않는다.
function Exchange({ connection, target, ...props }: TimetableSessionProps & { target?: unknown }) {
  const server = useMemo(() => createTimetableOperationsServer(connection), [connection])
  const extensions = useMemo(() => createTimetableOperationsExtensions(connection), [connection])
  const destination = useMemo(() => consentDestination(target, props.member, props.date), [target, props.member, props.date])
  return <div className="timetable-workspace">
    <style>{styles}</style>
    <h1>시간표 교환</h1>
    <TimetableOperationsPanel {...props} {...destination} exchangeOnly coreOnly embeddedHeader initialOperationTab="exchange"
      server={server} extensions={extensions} />
  </div>
}
