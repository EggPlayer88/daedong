import type { Membership } from '../../contracts'
import type { SupabaseConnection } from '../../connection/supabase-connection'
import type { NeisServer } from '../../neis/server'
import { canonical, ServiceError } from '../../services/service-values'
import { recoveryScope } from '../../services/recovery-scope'
import type { Snapshot } from '../../teacher-roster/contracts'
import type { RosterOperatingServer, RosterOperatingInput } from '../roster-bridge-contracts'
import { createRosterOperatingServer } from '../roster-bridge-server'
import { parseRegister, type Register } from './register'
import { loadLedger } from './operation-ledger-source'
import { effectiveRegister, loadReplacements, mergeReplacements } from './replacements'
import type { StaffPreview } from './internal'
import { checkMonth } from './year-schedule'

export type ConnectionContext={
  member:Membership; connection:SupabaseConnection; server:NeisServer; today:string
  register:Register; staff?:StaffPreview; active:()=>boolean
}

const conflict=():never=>{throw new ServiceError('CONFLICT')}

// 미리보기와 첫 반영 직전에 같은 날짜의 확정표·최종 승인·명부·운영 수업을 다시 읽는다.
// 기존 요청 번호의 결과 조회는 현재 자료가 달라졌어도 막지 않는다.
export function connectionForDay(context:ConnectionContext,input:RosterOperatingInput,revision:number,
  bridge=createRosterOperatingServer(context.connection)):RosterOperatingServer {
  const {member,connection,server,register,today,staff,active}=context
  const current=()=>{
    const live=connection.info().memberships.find(m=>m.id===member.id)
    if(!active()||!live||recoveryScope(live)!==recoveryScope(member))throw new ServiceError('CANCELLED')
  }
  async function verify(id:string,next:RosterOperatingInput){
    current()
    if(id!==member.id||canonical(input)!==canonical(next)||!register.internal?.canConfirm||!register.desk)conflict()
    const span={from:input.from,to:input.from}
    let snapshot:Snapshot|undefined
    const ctx={member,connection,active,progress:()=>{},onVerifiedRoster:(r:Snapshot)=>{snapshot=r}}
    const ledger=await loadLedger(ctx,span,register)
    current()
    if(!ledger||!snapshot||snapshot.revision!==revision)return conflict()
    const approvals=await loadReplacements(connection,id,register.year)
    current()
    const source=parseRegister(await server.classHours(member,register.year),member,register.year)
    current()
    if(!source.internal?.canConfirm||!source.desk||source.internal.version!==register.internal?.version||
      source.desk.sharedVersion!==register.desk?.sharedVersion)conflict()
    const merged=mergeReplacements(source,approvals)
    const selected=(r:Register['rows'])=>r.filter(row=>row[0]===input.from)
    if(merged.conflicts||canonical(selected(effectiveRegister(source,merged.rows).rows))!==canonical(selected(register.rows)))conflict()
    const check=checkMonth(span,today,register,snapshot,ledger,staff)[0]
    if(!check.input||canonical(check.input)!==canonical(input))return conflict()
    return check.lessons
  }
  return {
    async get(id){
      current()
      if(id!==member.id)return conflict()
      const {plans}=await bridge.get(id)
      current()
      return {plans:plans.filter(p=>p.id===input.planId&&p.version===input.planVersion)}
    },
    async preview(id,value){
      const expected=await verify(id,value)
      const result=await bridge.preview(id,value)
      current()
      if(!result.blockers.length&&(result.excludedDays.length||result.changes.length!==expected||
        result.changes.some(c=>c.before||c.after.state!=='scheduled')))return conflict()
      return result
    },
    async commit(id,command,key,recoverOnly){
      if(!recoverOnly)await verify(id,command.input)
      return bridge.commit(id,command,key,recoverOnly)
    },
    close:bridge.close,
  }
}
