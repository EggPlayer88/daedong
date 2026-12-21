import type { Membership } from '../contracts'
import { addDays, iso, NeisError, range, record } from '../neis/contracts'
import type { NeisServer } from '../neis/server'
import { ServiceError, validateLocalInput } from '../services/service-values'
import { rosterOperatingInput, type RosterOperatingInput, type RosterOperatingServer } from './roster-bridge-contracts'
import { archivalYear } from './studio/archival-year'

function conflict(message:string):never{
  const error=new ServiceError('CONFLICT')
  error.message=message
  throw error
}

// 운영 화면의 기본표 기간 연결도 관리실과 동일하게, 교사 한 명이 미배정인 날짜까지 보호한다.
// 명부와 수업안은 받지 않고 선택 기간의 저장 날짜만 읽는다.
export function protectSavedDays(bridge:RosterOperatingServer,member:Membership,server:Pick<NeisServer,'read'|'desk'>):RosterOperatingServer{
  async function verify(id:string,input:RosterOperatingInput){
    if(id!==member.id)throw new ServiceError('CANCELLED')
    const period=validateLocalInput(()=>rosterOperatingInput(input))
    const term=range('schedule',archivalYear+'-03-01',archivalYear)
    const from=period.from<term.from?term.from:period.from
    const until=period.until>term.to?addDays(term.to,1):period.until
    if(from>=until)return
    try{
      const status=await server.read(member,{kind:'timetable',year:archivalYear,from,to:from})
        .catch(e=>{if(e instanceof NeisError&&e.code==='NOT_READY')return null;throw e})
      if(!status||!status.configured)return
      if(!status.canManage)throw new ServiceError('FORBIDDEN')
      const result=record(await server.desk(member,archivalYear,'lesson_days',{from,until}))
      const {days}=result
      if(result.contract!=='desk.lesson-days.v1'||result.schoolId!==member.schoolId||result.memberId!==id||
        result.year!==archivalYear||result.from!==from||result.until!==until||!Array.isArray(days)||
        days.length>366||days.some(d=>iso(d)<from||d>=until))throw new NeisError('INVALID_RESPONSE')
      if(days.length)conflict(days[0]+'에 저장한 수업안이 있습니다. 관리실에서 날짜별 수업안을 열거나 해당 날짜를 제외하세요.')
    }catch(error){
      if(error instanceof ServiceError)throw error
      if(error instanceof NeisError&&(error.code==='CANCELLED'||error.code==='FORBIDDEN'))throw new ServiceError(error.code)
      conflict('저장한 수업안을 확인하지 못했습니다. 기간을 다시 확인해 주세요.')
    }
  }
  return {
    ...bridge,
    async preview(id,input){
      await verify(id,input)
      return bridge.preview(id,input)
    },
    async commit(id,command,key,recoverOnly){
      if(!recoverOnly)await verify(id,command.input)
      return bridge.commit(id,command,key,recoverOnly)
    },
  }
}
