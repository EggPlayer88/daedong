import type {SupabaseConnection} from '../connection/supabase-connection'
import type {FollowupLink,FollowupSources} from './followup-review'
import {recoveryScope} from '../services/recovery-scope'
import {activeAt} from '../domain'

export function createEventLinks(connection:SupabaseConnection):NonNullable<FollowupSources['store']> {
  return async(member,event,change)=>{
    function check(){
      const info=connection.info()
      const current=info.memberships.find(m=>m.id===member.id)
      if(!current || recoveryScope(current)!==recoveryScope(member) || event.schoolId!==current.schoolId || !activeAt(current,info.basisDate)) throw Error('소속을 확인하세요.')
    }
    check()
    try{
      const result=await connection.rpcVerified('workhub_event_links',{
        p_member_id:member.id,p_event_id:event.id,p_version:event.version,p_change:change??null
      }) as {schoolId:string;memberId:string;eventId:string;version:number;links:FollowupLink[]}
      check()
      const iso=(s:string)=>/^\d{4}-\d\d-\d\d$/.test(s)&&new Date(s).toISOString().slice(0,10)===s
      if(result?.schoolId!==member.schoolId || result.memberId!==member.id || result.eventId!==event.id || result.version!==event.version ||
        !Array.isArray(result.links) || result.links.some(l=>l.eventId!==event.id || !['collection','task'].includes(l.kind) ||
          typeof l.id!=='string'||!l.id||!iso(l.start)||!iso(l.end)||l.start>l.end||typeof l.cancelled!=='boolean')) throw Error('연결을 확인하세요.')
      return result.links
    }catch(e){
      check()
      // 설치 전에는 기존 탭 기능을 유지한다. 저장 중 통신 오류를 성공으로 처리하지 않는다.
      if(!change && (e as {rpcCode?:string})?.rpcCode==='PGRST202')return null
      throw e
    }
  }
}
