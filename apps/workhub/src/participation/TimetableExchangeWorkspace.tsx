import { useMemo } from 'react'
import { TimetableOperationsPanel } from '../timetable/TimetableOperationsWorkspace'
import { createTimetableOperationsServer } from '../timetable/operations-server'
import { createTimetableOperationsExtensions } from '../timetable/operations-next-server'
import { TimetableSession, type TimetableAccess, type TimetableSessionProps } from './TimetableSession'

export function TimetableExchangeWorkspace({ access }: { access: TimetableAccess }) {
  return <TimetableSession mode="exchange" access={access}>{props => <Exchange {...props} />}</TimetableSession>
}

// 교환과 추천에 필요한 연결만 넘긴다. 수업 실시 기록·대강·AI·편성 서버는 연결하지 않는다.
function Exchange({ connection, ...props }: TimetableSessionProps) {
  const server = useMemo(() => createTimetableOperationsServer(connection), [connection])
  const extensions = useMemo(() => createTimetableOperationsExtensions(connection), [connection])
  return <>
    <h1>시간표 교환</h1>
    <TimetableOperationsPanel {...props} exchangeOnly coreOnly embeddedHeader initialOperationTab="exchange"
      server={server} extensions={extensions} />
  </>
}
