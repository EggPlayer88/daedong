import { useEffect, useMemo, useRef, useState } from 'react'
import type { EditContext } from './EditImpact'
import { createAvailability } from './availability'
import { loadAvailability, type AvailabilitySource } from './availability-source'
import { lostAccess } from './comparison'
import { createSwapChecker } from './swap-check'

// 표에 있는 실제 수업일만 한 번에 가져온다. 반·주·권한을 바꾸면 이전 응답은 후보로 쓰지 않는다.
export function useWeekChecks(context:EditContext, days:string[]) {
  const {member,connection,current,report,staff,hoursStatus}=context
  const [attempt,retry]=useState(0)
  const key=days.join(',')
  const request=useMemo(()=>key&&connection&&current&&report
    ? {key,connection,member,report,staff}:undefined,[key,connection,member,current,report,staff,attempt])
  const [result,set]=useState<{request:typeof request; source?:AvailabilitySource}>()
  const clear=useRef(context.onAccessLost)
  clear.current=context.onAccessLost
  useEffect(()=>{
    if(!request)return
    let active=true
    void Promise.resolve().then(async()=>{
      if(!active)return
      const source=await loadAvailability(request.connection,request.member,request.key.split(','),()=>active)
      if(active)set({request,source})
    }).catch(e=>{
      if(!active)return
      if(lostAccess(e))clear.current()
      else set({request})
    })
    return ()=>{active=false}
  },[request])
  const source=request&&request===result?.request?result.source:undefined
  const checks=useMemo(()=>source&&report?{
    swap:createSwapChecker(source,report,staff),
    replace:createAvailability(source,staff,report),
  }:undefined,[source,report,staff])
  return {
    busy:!!request&&request!==result?.request,
    retry:request&&!source&&result?.request===request?()=>retry(n=>n+1):undefined,
    refresh:source?()=>retry(n=>n+1):undefined,
    source,
    ...checks,
    ready:!!checks&&hoursStatus!=='pending',
  }
}
