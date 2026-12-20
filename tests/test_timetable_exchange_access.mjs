// 일반 교사에게 교환만 추가하고 기존 시간표 입구·시범 참여 판정은 그대로 유지한다.
import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseTimetableExchange, visibleModules, isVisible, createSupabaseConnection, render } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { AuthContext } from '../apps/main/src/lib/AuthContext.jsx'
  import TimetableExchangePage from '../apps/main/src/pages/TimetableExchangePage.jsx'
  export {parseTimetableExchange} from '../apps/main/src/lib/timetable-exchange.js'
  export {visibleModules, isVisible} from '../apps/main/src/lib/modules.js'
  export {createSupabaseConnection} from '../apps/workhub/src/connection/supabase-connection.ts'
  export function render(profile) {
    return renderToStaticMarkup(<AuthContext.Provider value={{profile, session:{user:{id:profile?.id}}}}>
      <TimetableExchangePage />
    </AuthContext.Provider>)
  }
`, {env:{MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}})

const profile = {id:'user',role:'teacher',is_active:true}
const grant = {contract:'workhub.timetable-exchange.v1',userId:profile.id,schoolId:'school',memberId:'member',allowed:true}
const manager = {...grant, contract:'workhub.timetable-manager.v1', revision:1}
const participant = {...grant, contract:'workhub.participant.v1', revision:1, scopes:['messages'], expiresAt:'2099-12-31T00:00:00Z'}
const timetable = {...participant, scopes:['messages','calendar','teaching','timetable']}
for (const p of [null,participant,{...timetable, schoolId:'different'}]) {
  const modules = visibleModules(profile,p,null,grant)
  assert.deepEqual(modules.filter(m=>m.key!=='timetable-exchange'),visibleModules(profile,p))
  assert.deepEqual(modules.filter(m=>m.key==='timetable-exchange').map(m=>m.to),['/workhub/exchange'])
}
assert.deepEqual(visibleModules(profile,grant,grant),visibleModules(profile))
assert.equal(isVisible(profile,{key:'timetable-exchange',to:'/workhub'},null,null,grant),false)
console.log('  ✓ 일반 교사와 다른 업무 참여 교사에게 교환 입구 하나만 추가')
for (const [p,m] of [[timetable,null],[null,manager],[participant,manager]]) {
  assert.deepEqual(visibleModules(profile,p,m,grant),visibleModules(profile,p,m))
}
console.log('  ✓ 같은 소속으로 관리실이나 시간표에 참여 중이면 기존 입구 유지')
for (const bad of [null,{},[],manager,participant,{...grant,allowed:false},{...grant,allowed:'true'},
  {...grant,userId:'other'},{...grant,schoolId:''},{...grant,memberId:null},{...grant,canSelfApprove:true}]) {
  assert.equal(parseTimetableExchange(bad,profile,profile.id),null)
  assert.deepEqual(visibleModules(profile,participant,null,bad),visibleModules(profile,participant))
}
for (const p of [null,{...profile,is_active:false},{...profile,id:'other'},...['admin','superadmin','department_head'].map(role=>({...profile,role}))]) {
  assert.equal(parseTimetableExchange(grant,p,profile.id),null)
  assert.deepEqual(visibleModules(p,null,null,grant),visibleModules(p))
}
for (const p of [null,profile]) assert.match(render(p),/시간표 교환 권한을 확인/)
console.log('  ✓ 미허용·다른 사용자·잘못된 응답·추가 권한 주입 차단')
for (const path of ['participant','messagingPilot','timetableManager']) {
  assert.throws(()=>createSupabaseConnection(undefined,{timetableExchange:true,[path]:true}),e=>e.code==='INVALID_INPUT')
}
console.log('  ✓ 교환 전용 연결과 다른 참여 경로 혼용 차단')
