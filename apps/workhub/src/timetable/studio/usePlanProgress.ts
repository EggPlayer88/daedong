import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { usePendingRequest } from '../../app/pending-requests'
import type { Membership } from '../../contracts'
import type { MakeupPick } from './makeup-plan'
import { reconcilePlan } from './pending-changes'
import type { ResourceReview } from './useAvailability'

// 서버에서 확인된 같은 교시·변경만 개인 검토안에서 제외한다. 공동 자료에는 쓰지 않는다.
export function usePlanProgress(plan:MakeupPick[], setPlan:Dispatch<SetStateAction<MakeupPick[]>>,
                                resources:ResourceReview|undefined, approved:MakeupPick[]|undefined,
                                active:boolean, member:Membership) {
  const {request}=usePendingRequest(member,'timetableInterventions')
  const [notice,say]=useState('')
  const source=resources?.source
  const pending=useMemo(()=>{
    if(!source||![...source.values()].some(day=>day.pendingCourses))return
    // 날짜별 조회 창의 양쪽 하루가 겹칠 수 있다.
    const changes=new Map<string,MakeupPick>()
    for(const [date,day] of source) for(const p of day.pendingCourses??[]) {
      if(p.date===date)changes.set([date,p.className,p.period].join('/'),p)
    }
    return [...changes.values()]
  },[source])
  useEffect(()=>{
    if(!active||request||!approved||!plan.length)return
    const next=reconcilePlan(plan,approved,pending??[])
    if(next===plan)return
    setPlan(previous=>previous===plan?next:previous)
    say('이미 접수·승인된 '+(plan.length-next.length)+'교시를 검토안에서 제외했습니다.')
  },[active,request,approved,pending,plan,setPlan])

  function requested(p:MakeupPick) {
    setPlan(previous=>reconcilePlan(previous,[],[p]))
    say(p.className+' · '+p.date+' '+p.period+'교시 보강 요청 접수')
  }
  return {notice,requested,approved:approved?.length,pending:pending?.length,first:pending?.[0]}
}
