import {useEffect,useState} from 'react'
import type {Membership} from '../contracts'
import type {SupabaseConnection} from '../connection/supabase-connection'
import './neis.css'
import {useServer} from './shared'
import {NeisCalendar} from './NeisCalendar'
import {AnnualPlan} from './AnnualPlan'
import {recoveryScope,usePendingRequest} from '../app/pending-requests'
import {NeisTimetable} from './NeisTimetable'
type Props={connection:SupabaseConnection;member:Membership;date:string;onNavigationLockChange?:(locked:boolean)=>void;onUpdated?:()=>void}
export function NeisWorkspace({connection,member,date,onNavigationLockChange,onUpdated}:Props){
 const annual=usePendingRequest(member,'annualPlan')
 const server=useServer(connection),[tab,setTab]=useState<'schedule'|'timetable'|'differences'|'excel'>(annual.request?'excel':'schedule'),[locked,setLocked]=useState(false)
 useEffect(()=>{onNavigationLockChange?.(locked);return()=>onNavigationLockChange?.(false)},[locked,onNavigationLockChange])
 return <section className="neis-workspace"><header><h2>나이스 학교 자료</h2><p>학사일정은 나이스에서 자동 수신합니다. 학교 전체 공개와 담당자별 배정은 관리자가 확인한 뒤 진행합니다.</p></header>
 <div className="button-row" role="group" aria-label="나이스 자료 구분"><button disabled={locked} aria-pressed={tab==='schedule'} onClick={()=>setTab('schedule')}>학사일정 비교</button>
 <button disabled={locked} aria-pressed={tab==='differences'} onClick={()=>setTab('differences')}>나이스 차이</button>
 <button disabled={locked} aria-pressed={tab==='excel'} onClick={()=>setTab('excel')}>연간 계획·엑셀</button><button disabled={locked} aria-pressed={tab==='timetable'} onClick={()=>setTab('timetable')}>학급 시간표</button></div>
 {tab==='differences'||tab==='excel'?<AnnualPlan key={recoveryScope(member)} mode={tab} server={server} member={member} date={date} onLock={setLocked} onUpdated={onUpdated}/>:tab==='schedule'?<NeisCalendar server={server} member={member} date={date} onLock={setLocked} onUpdated={onUpdated}/>:<NeisTimetable server={server} member={member} date={date}/>}
 </section>
}
