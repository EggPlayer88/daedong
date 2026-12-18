// 역할·학교 위임·참여 경로를 서로 다른 허용으로 검증한다.
import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { parseTimetableManager, visibleModules, createSupabaseConnection } = await loadBrowserModule(`
  export {parseTimetableManager} from '../apps/main/src/lib/timetable-manager.js'
  export {visibleModules} from '../apps/main/src/lib/modules.js'
  export {createSupabaseConnection} from '../apps/workhub/src/connection/supabase-connection.ts'
`, {env:{MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}})
const profile = {id:'teacher',role:'teacher',is_active:true,name:'교사',extra_permissions:[],department_id:null,email:'teacher@example.invalid'}
const grant = {contract:'workhub.timetable-manager.v1',userId:profile.id,schoolId:'school',memberId:'member',allowed:true,revision:1}
const participant = {...grant,contract:'workhub.participant.v1',expiresAt:'2099-12-31T00:00:00Z',scopes:['messages']}
const prior = p => visibleModules(profile,p)
for (const p of [null,participant]) {
  const menus = visibleModules(profile,p,grant)
  assert.deepEqual(menus.filter(x=>x.key!=='timetable-manager'),prior(p))
  assert.deepEqual(menus.filter(x=>x.key==='timetable-manager').map(x=>x.to),['/workhub/timetable'])
}
assert.deepEqual(prior(grant), prior(null))
for (const bad of [null,participant,{}, {...grant,admin:true},{...grant,userId:'another'},{...grant,allowed:false},
  {...grant,schoolId:null},{...grant,revision:0},{...grant,memberId:' '},{...grant,revision:'1'}]) {
  assert.equal(parseTimetableManager(bad,profile,profile.id),null)
  assert.deepEqual(visibleModules(profile,participant,bad),prior(participant))
}
for (const p of [null,{...profile,id:'other'},{...profile,is_active:false},{...profile,role:'admin'},{...profile,role:'superadmin'}]) {
  assert.equal(parseTimetableManager(grant,p,profile.id),null)
  assert.deepEqual(visibleModules(p,null,grant),visibleModules(p))
}
console.log('  ✓ 명시적인 재직 교사 위임에만 관리실을 추가하고 기존 참여와 전역 메뉴는 유지')
for (const path of ['participant','messagingPilot']) {
  assert.throws(()=>createSupabaseConnection(undefined,{timetableManager:true,[path]:true}),e=>e.code==='INVALID_INPUT')
}
const calls = []
const member = {id:'member',schoolId:'school',userId:'teacher',name:'교사',active:true,role:'teacher',departmentIds:[],subjectIds:[],gradeIds:[],validFrom:'2026-01-01',validThrough:'2099-12-31'}
const context = {basisDate:'2026-12-18',memberships:[member],schools:[{id:'school',name:'학교'}],schoolLabels:{school:{departmentIds:[],subjectIds:[],gradeIds:[]}}}
const connection = createSupabaseConnection({
  getSession:async()=>({user:{id:profile.id}}),fetchMyProfile:async()=>profile,
  rpc:async name=>{calls.push(name);return {data:context,error:null}}
},{timetableManager:true})
assert.deepEqual((await connection.loadContext(grant.schoolId)).memberships,[member])
await assert.rejects(connection.loadContext('other'),e=>e.code==='FORBIDDEN')
assert.deepEqual(connection.info().memberships,[])
assert.deepEqual(calls,['workhub_timetable_manager_context','workhub_timetable_manager_context'])
console.log('  ✓ 전용 문맥만 사용하고 다른 학교·중복 참여를 거절')
