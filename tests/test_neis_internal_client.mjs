import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m=await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/internal'
  export { parseRegister } from '../apps/workhub/src/timetable/studio/register'
  export { createNeisServer } from '../apps/workhub/src/neis/server'
`)
const member={id:'m',userId:'u',schoolId:'s',name:'합성',role:'calendar_manager',active:true,
  validFrom:'2026-03-01',validThrough:'2027-02-28'}
const base={memberId:'m',schoolId:'s',year:2026}
const at='2026-12-14T18:22:01+00:00'
const ranges=[{semester:1,from:'2026-03-09',to:'2026-03-13',count:288}]
const status={version:1,ranges,confirmedAt:at,canConfirm:true}
const day='2026-03-10',slot=[day,'3-1',1,'수학','도덕','수학']
const preview={...base,contract:'internal.v1',...status,token:'e'.repeat(64),changes:[slot],changed:1,difference:1,locked:false}
const checked=r=>m.internalReview(r,member,2026,1)
const parse=internal=>m.parseRegister({contract:'class-hours.v1',...base,cutoff:day,coverageEnd:day,
  rows:[[day,1,'3-1',1,'수학','수학','수업·활동']],internal},member,2026)
assert.deepEqual(parse(status).internal,status)
assert.equal(parse({...status,canConfirm:'true'}).internal.canConfirm,false)
assert.equal(parse(undefined).internal,undefined)
assert.throws(()=>parse({...status,confirmedAt:'bad'}))
assert.throws(()=>parse({...status,ranges:[{...ranges[0],from:'2026-02-20'}]}))
assert.equal(m.internalState({version:0,confirmedAt:null,ranges:[]},2026).canConfirm,false)
console.log('  ✓ 관리 권한을 명시한 경우에만 업로드를 활성화하고 범위와 최근 시각을 확인한다')

assert.equal(checked(preview).changed,1)
for(const bad of [
  {schoolId:'other'},{memberId:'other'},{year:2027},{token:'bad'},{confirmedAt:'invalid'},
  {changes:[slot,slot],changed:2,difference:2},{changes:[['2026-03-28',...slot.slice(1)]]},
  {changes:[[day,'3-1',0,'수학','도덕','수학']]},{changes:[[day,'3-1',1,'수학','도덕\n','수학']]},
  {ranges:[]},{changed:0},{difference:0},{locked:'true'},
])assert.throws(()=>checked({...preview,...bad}))
assert.throws(()=>m.internalReview({...preview,ranges:[...ranges,...ranges]},member,2026,2))
const accepted={...preview,version:2,locked:true}
assert.equal(m.verifyConfirmation(checked(preview),checked(accepted)),2)
for(const bad of [{version:1},{token:'a'.repeat(64)},{locked:false},{confirmedAt:null},
  {ranges:[{...ranges[0],count:287}]},{changes:[[day,'3-1',2,...slot.slice(3)]]}])
  assert.throws(()=>m.verifyConfirmation(checked(preview),checked({...accepted,...bad})))
console.log('  ✓ 다른 학교, 미리보기 밖의 날짜, 중복 교시, 잘못된 수치 및 확인 번호가 다른 응답을 거부한다')

const staffRange=[{...ranges[0],count:1}]
const assignments=[[day,'3-1',1,'도덕',['합성교사']]]
const withStaff={...accepted,ranges:staffRange,assignments}
const excel=m.staffPreview(checked(withStaff))
const rows=[[day,1,'3-1',1,'도덕','도덕','수업·활동']]
const ready={...status,version:2}
assert.equal(m.matchesRegister(excel,rows,ready),true)
assert.equal(m.matchesRegister(excel,rows,status),false)
assert.equal(m.matchesRegister(excel,rows,{...ready,canConfirm:false}),false)
assert.equal(m.matchesRegister(excel,[...rows,[day,1,'3-1',2,'영어','영어','수업·활동']],ready),false)
assert.equal(m.matchesRegister(excel,[[day,1,'3-1',1,'영어','영어','수업·활동']],ready),false)
assert.equal(m.staffPreview(checked(accepted)),undefined)
for(const names of [null,['합성교사','합성교사'],['가나다_중복'],['교사\n갑'],['<script>']]){
  assert.throws(()=>checked({...withStaff,assignments:[[day,'3-1',1,'도덕',names]]}))
}
assert.throws(()=>checked({...withStaff,assignments:[]}))
assert.throws(()=>checked({...withStaff,ranges:[{...ranges[0],count:2}],assignments:[...assignments,...assignments]}))
console.log('  ✓ 같은 판·범위의 확정 수업에서만 담당을 사용하며 중복·담당 형식 오류·빈 교시 차이를 거른다')

const raw=Uint8Array.from([0,1,127,128,255])
const file={name:'sample.XLSX',size:raw.length,arrayBuffer:async()=>raw.buffer}
assert.equal(m.invalidFiles([file,file]),false)
for(const files of [[],[file,file,file],[{...file,name:'test.xls'}],[{...file,size:0}],[{...file,size:1048577}]])
  assert.equal(m.invalidFiles(files),true)
const bytes=await m.encodeFile(file)
assert.equal(bytes,Buffer.from(raw).toString('base64'))
const connection={info:()=>({schools:[{id:'s'}],memberships:[member],basisDate:day}),getIdentity:async()=>({userId:'u',approved:true})}
const sent=[]
const server=m.createNeisServer(connection,async(body,userId)=>{sent.push([body,userId]);return {data:body.token?accepted:preview}})
const report=checked(await server.previewInternal(member,2026,[bytes]))
const receipt=checked(await server.confirmInternal(member,2026,[bytes],report.token))
assert.equal(m.verifyConfirmation(report,receipt),2)
assert.deepEqual(sent,[
  [{memberId:'m',year:2026,kind:'internal_preview',files:[bytes]},'u'],
  [{memberId:'m',year:2026,kind:'internal_confirm',files:[bytes],token:report.token},'u'],
])
const stalled=m.createNeisServer(connection,()=>new Promise(()=>{}),5)
await assert.rejects(stalled.confirmInternal(member,2026,[bytes],report.token),e=>e.code==='RESULT_UNKNOWN')
const switched=m.createNeisServer(connection,async()=>{connection.getIdentity=async()=>({userId:'new',approved:true});return {data:preview}})
await assert.rejects(switched.previewInternal(member,2026,[bytes]),e=>e.code==='CANCELLED')
console.log('  ✓ 두 단계의 바이트가 같고 저장 응답 유실과 사용자 전환을 구별한다')
