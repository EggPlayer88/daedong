// 입구에서 대기 건수를 만들 때는 소속·기간이 확인된 교환 응답만 사용한다.
import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { consentChoices, consentNotice, consentDestination, loadConsentChoices, render } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { ExchangeLinkLabel } from '../apps/main/src/site/site-navigation.jsx'
  export { consentChoices, consentNotice, consentDestination, loadConsentChoices } from '../apps/workhub/src/participation/exchange-notice.ts'
  export function render(notice) {
    return renderToStaticMarkup(<ExchangeLinkLabel label="시간표 교환" notice={notice} />)
  }
`, {env:{MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}})

const from='2026-12-18', until='2027-01-18', now=Date.parse('2026-12-18T00:00:00.000Z')
const owner={userId:'user',schoolId:'school',memberId:'teacher'}
const member={id:owner.memberId,userId:owner.userId,schoolId:owner.schoolId,role:'teacher',active:true,validFrom:from,validThrough:until}
const before={teachers:[{id:'teacher'}],time:{startsAt:'2027-01-02T16:00:00.000Z'}}
const row={id:'right',state:'awaiting_consent',actions:['accept','reject'],expiresAt:'2026-12-18T02:00:00.000Z',
  reason:'홈에 표시하면 안 되는 사유',changes:[{before,after:before}]}
const choices=consentChoices({from,until,asOf:new Date(now).toISOString(),timeZone:'Asia/Seoul',requests:[
  {...row,id:'next',expiresAt:'2026-12-20T02:00:00.000Z'},
  {...row,id:'mine',actions:['withdraw']},
  {...row,id:'past',expiresAt:new Date(now).toISOString()},
  {...row,id:'foreign',changes:[{before:{...before,teachers:[{id:'other'}]},after:before}]},
  {...row,id:'outside',changes:[{before:{...before,time:{startsAt:'2027-01-18T02:00:00.000Z'}},after:{time:{startsAt:'2027-01-18T03:00:00.000Z'}}}]},
  row,
]},owner.memberId)
const first=consentNotice(choices,owner,now)
assert.deepEqual(first.target,{...owner,requestId:'right',date:'2027-01-03',expires:now+7200000})
assert.equal(first.count,2)
assert.match(render(first),/기한 임박/)
assert.doesNotMatch(JSON.stringify(first),/홈에 표시/)
const next=consentNotice(choices,owner,first.target.expires)
assert.equal(next.count,1)
assert.equal(next.target.requestId,'next')
assert.doesNotMatch(render(next),/기한 임박/)
const empty=consentNotice(choices,owner,next.target.expires)
assert.equal(empty.target,undefined)
assert.match(render(empty),/앞으로 31일 · 내 동의 대기 0건/)
assert.equal(render(null),'시간표 교환')
console.log('  ✓ 내 동의 대기·학교 날짜·31일 범위·기한 임박 계산 및 기한 경과 시 다음 요청으로 교체')
assert.deepEqual(consentDestination(first.target,member,from,now),{initialDate:'2027-01-03',initialRequestId:'right'})
for(const bad of [null,[],{},...[
  {schoolId:'other'},{userId:'other'},{memberId:'other'},{requestId:'../foreign'},{date:'2026-12-32'},
  {date:'2026-12-17'},{date:until},{expires:now},{expires:Number.NaN},
].map(patch=>({...first.target,...patch}))]) assert.equal(consentDestination(bad,member,from,now),undefined)
console.log('  ✓ 잘못된 주소 정보·다른 소속·다른 계정·만료된 요청을 직접 열지 않음')

const distant={...choices[1],date:'2026-12-21',reason:'옮기지 않을 사유'}
const across=consentNotice([choices[0],distant],owner,now).target
assert.doesNotMatch(JSON.stringify(across),/옮기지 않을 사유/)
const validRelated={requestId:distant.requestId,date:distant.date,expires:distant.expires}
assert.deepEqual(across.related,[validRelated])
const invalidRelated=[
  null, [], {...validRelated,date:'2026-12-32'}, {...validRelated,date:until}, {...validRelated,date:'2026-12-17'},
  {...validRelated,expires:now}, {...validRelated,expires:NaN}, {...validRelated,requestId:'../foreign'},
  {...validRelated,requestId:choices[0].requestId},
]
const other={...across,related:[...invalidRelated,validRelated]}
assert.deepEqual(consentDestination(other,member,from,now).initialConsentChoices,[choices[0],validRelated])
assert.equal(consentDestination(other,{...member,schoolId:'other'},from,now),undefined)
assert.equal(consentDestination(other,member,from,first.target.expires),undefined)
assert.deepEqual(consentDestination({...other,related:invalidRelated},member,from,now),consentDestination(first.target,member,from,now))
console.log('  ✓ 다른 수업일 안내도 현재 소속·31일·기한과 요청 번호를 재검사하고 사유·중복을 제외')

const context={schools:[{id:'school'}],basisDate:from,memberships:[member]}
const connection={loadContext:async()=>context,getIdentity:async()=>({userId:'user',approved:true,profile:{role:'teacher'}}),
  info:()=>context,rpcVerified:async()=>{throw Error('기간 검사 전에 교환 자료를 조회함')}}
for(const bad of [
  {...context,schools:[]},{...context,memberships:[]},{...context,memberships:[member,member]},
  {...context,memberships:[{...member,active:false}]},{...context,basisDate:'2027-01-19'},
]) assert.equal(await loadConsentChoices(owner,()=>true,{...connection,loadContext:async()=>bad}),undefined)
assert.equal(await loadConsentChoices(owner,()=>false,connection),undefined)
assert.equal(await loadConsentChoices(owner,()=>true,{...connection,getIdentity:async()=>({approved:true,userId:'user',profile:{role:'superadmin'}})}),undefined)
console.log('  ✓ 소속 누락·중복·비활성·재직 종료·역할 변경·취소 시 교환 자료 조회 안 함')
