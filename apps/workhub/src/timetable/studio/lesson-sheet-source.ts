import type { Snapshot } from '../../teacher-roster/contracts'
import { canonical, ServiceError } from '../../services/service-values'
import { recoveryScope } from '../../services/recovery-scope'
import type { ConnectionContext } from './year-connection'
import type { Span } from './operation-ledger'
import { loadLedger } from './operation-ledger-source'
import { parseRegister } from './register'
import { effectiveRegister, loadReplacements, mergeReplacements } from './replacements'
import { prepareSheet, protectDays, readSheet, sameBasis, sameRows, type Inputs, type SheetRow } from './lesson-sheet'

const conflict=():never=>{throw new ServiceError('CONFLICT')}

export async function readInputs(ctx:ConnectionContext,span:Span):Promise<Inputs>{
  const {member,connection,register,active,server}=ctx
  const month=span.from.slice(0,7), blocked=new Map<string,string>()
  let roster:Snapshot|undefined
  const ledger=await loadLedger({member,connection,active,progress:()=>{},
    onWindow:view=>protectDays(view,blocked),onVerifiedRoster:r=>{roster=r}},span,register)
  if(!active()||!ledger||!roster)throw new ServiceError('CANCELLED')
  const saved=readSheet(await server.desk(member,register.year,'lesson_sheet',{month}),member,register.year,month)
  return {roster,ledger,blocked,saved}
}

export function sheetBody(inputs:Inputs,basis:ReturnType<typeof prepareSheet>['basis'],rows:SheetRow[]){
  return {month:inputs.saved.month,version:inputs.saved.version,...basis,rows}
}

// 저장 직전에 운영 수업, 승인 보강, 명부, 엑셀·공동 담당 판을 재검사한다.
// 실패하거나 응답을 잃으면 재전송하지 않고 월별 보관안을 다시 읽는다.
export async function saveSheet(ctx:ConnectionContext,span:Span,inputs:Inputs,rows:SheetRow[]){
  const {member,connection,register,server,active,staff}=ctx
  const current=()=>{
    const live=connection.info().memberships.find(m=>m.id===member.id)
    if(!active()||!live||recoveryScope(live)!==recoveryScope(member))throw new ServiceError('CANCELLED')
  }
  current()
  const prior=prepareSheet(span,register,inputs,staff)
  const next=await readInputs(ctx,span)
  current()
  if(next.saved.version!==inputs.saved.version||next.roster.revision!==inputs.roster.revision)conflict()
  const changes=await loadReplacements(connection,member.id,register.year)
  current()
  const fresh=parseRegister(await server.classHours(member,register.year),member,register.year)
  current()
  const merged=mergeReplacements(fresh,changes)
  if(!fresh.internal?.canConfirm||!fresh.desk||merged.conflicts)conflict()
  const check=prepareSheet(span,effectiveRegister(fresh,merged.rows),next,staff)
  if(!sameBasis(prior.basis,check.basis)||canonical(check.candidates)!==canonical(prior.candidates)||
    rows.length!==check.candidates.length||check.candidates.some((c,i)=>{
      const [date,group,period,subject]=rows[i]
      return date!==c.date||group!==c.group||period!==c.period||subject!==c.subject
    }))conflict()
  const body=sheetBody(inputs,check.basis,rows)
  const response=await server.desk(member,register.year,'save_lesson_sheet',body)
  current()
  const saved=readSheet(response,member,register.year,body.month)
  if(saved.version!==body.version+1||!sameBasis(check.basis,saved)||!sameRows(saved.rows,rows))conflict()
  return {...next,saved}
}
