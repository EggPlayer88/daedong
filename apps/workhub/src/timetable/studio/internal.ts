import type { Membership } from '../../contracts'
import { fail, iso, range, record } from '../../neis/contracts'

type Covered = { semester:number; from:string; to:string; count:number }
export type InternalState = { version:number; confirmedAt:string|null; ranges:Covered[]; canConfirm:boolean }
type Change = [date:string, group:string, period:number, previous:string, next:string, api:string]
export type InternalReview = {
  version:number; confirmedAt:string|null; ranges:Covered[]; changes:Change[]
  token:string; changed:number; difference:number; locked:boolean
}

const count = (n:unknown):n is number => typeof n==='number' && Number.isSafeInteger(n) && n>=0
function timestamp(value:unknown) {
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value)))return fail()
  iso(value.slice(0,10))
  return value
}

export function localTime(value:string) {
  return new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'numeric',day:'numeric',
    hour:'2-digit',minute:'2-digit',hour12:false})
}

function coverage(value:unknown,year:number) {
  if(!Array.isArray(value)||!value.length||value.length>366)return fail()
  const school=range('schedule',year+'-03-01',year)
  return value.map(item=>{
    const r=record(item)
    const from=iso(r.from), to=iso(r.to), semester=r.semester
    if((semester!==1 && semester!==2) || from<school.from || to>school.to || from>to ||
        !count(r.count) || !r.count || r.count>100000)return fail()
    return {semester,from,to,count:r.count}
  })
}

export function internalState(input:unknown,year:number):InternalState {
  const r=record(input)
  if(!count(r.version))return fail()
  const canConfirm=r.canConfirm===true
  if(r.version===0&&r.confirmedAt===null&&Array.isArray(r.ranges)&&!r.ranges.length)
    return {version:0, confirmedAt:null, ranges:[], canConfirm}
  return {version:r.version, confirmedAt:timestamp(r.confirmedAt), ranges:coverage(r.ranges,year), canConfirm}
}

// 요청한 학교·소속·학년도와 미리보기의 범위, 실제로 보여 줄 교시와 개수를 함께 검산한다.
export function internalReview(input:unknown,member:Pick<Membership,'id'|'schoolId'>,year:number,fileCount:number):InternalReview {
  const r=record(input)
  if(r.contract!=='internal.v1'||r.memberId!==member.id||r.schoolId!==member.schoolId||r.year!==year||
    !count(r.version)||typeof r.token!=='string'||!/^[a-f0-9]{64}$/.test(r.token)||typeof r.locked!=='boolean'||
    !Array.isArray(r.changes)||r.changes.length>100000)return fail()
  const confirmedAt=r.confirmedAt===null?null:timestamp(r.confirmedAt)
  const ranges=coverage(r.ranges,year)
  if(ranges.length!==fileCount||new Set(ranges.map(item=>item.semester)).size!==fileCount)return fail()
  const seen=new Set<string>()
  let changed=0,difference=0
  const changes:Change[]=r.changes.map(row=>{
    if(!Array.isArray(row)||row.length!==6)return fail()
    const [day,group,period,previous,next,api]=row
    const date=iso(day), key=[date,group,period].join('/')
    if(!ranges.some(span=>date>=span.from&&date<=span.to)||typeof group!=='string'||!/^[1-9]\d?-[1-9]\d?$/.test(group)||
      !count(period)||period<1||period>20||seen.has(key)||
      [previous,next,api].some(v=>typeof v!=='string'||v.length>200||v.trim()!==v||/[\x00-\x1f\x7f]/u.test(v))||
      (previous===next&&api===next))return fail()
    seen.add(key)
    if(previous!==next)changed++
    if(api!==next)difference++
    return [date,group,period,previous,next,api]
  })
  if(changed!==r.changed||difference!==r.difference)return fail()
  return {version:r.version,token:r.token,locked:r.locked,confirmedAt,ranges,changes,changed,difference}
}

export function verifyConfirmation(preview:InternalReview,result:InternalReview) {
  if(preview.locked||!result.locked||!result.confirmedAt||result.version!==preview.version+1||result.token!==preview.token||
    JSON.stringify(result.ranges)!==JSON.stringify(preview.ranges)||JSON.stringify(result.changes)!==JSON.stringify(preview.changes))return fail()
  return result.version
}

export function invalidFiles(files:File[]) {
  return !files.length||files.length>2||files.some(f=>!f.size||f.size>1024*1024||!/\.xlsx$/i.test(f.name))
}

// 이름이나 경로는 보내지 않는다. 각 파일을 한 번 읽어 미리보기와 확정 때 같은 바이트를 보낸다.
export async function encodeFile(file:File) {
  const bytes=new Uint8Array(await file.arrayBuffer())
  if(bytes.length!==file.size)return fail()
  const chunks:string[]=[]
  for(let i=0;i<bytes.length;i+=8192)chunks.push(String.fromCharCode(...bytes.subarray(i,i+8192)))
  return btoa(chunks.join(''))
}
