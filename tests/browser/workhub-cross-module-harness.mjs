// 실제 ConnectedWorkspace·React·모듈 서비스·응답 parser를 함께 통과한다. 모든 RPC와 AI HTTP는 합성이다.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {mkdirSync,mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {clickWorkspaceMenu} from '../helpers/workspace-menu.mjs'
import {launchBrowser} from './launch-browser.mjs'

const bundle=await build({entryPoints:[fileURLToPath(new URL('./workhub-cross-module-fixture.tsx',import.meta.url))],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},plugins:[{name:'synthetic-assistant-transport',setup(builder){builder.onLoad({filter:/collections[\\/]legacy-storage\.ts$/},()=>({contents:'export const legacyStorage={upload:async(...args)=>{window.cross.storageCalls.push(args);throw Error("unexpected upload")},download:async(...args)=>{window.cross.storageCalls.push(args);throw Error("unexpected download")}}',loader:'ts'}));builder.onLoad({filter:/assistant[\\/]legacy-http\.ts$/},()=>({contents:'export const legacyAssistantHttp={send:payload=>window.cross.assistantHttp(payload)};export const legacySchoolAiHttp={send:async()=>{throw Error("synthetic settings unavailable")}};export const legacySchoolAiOperationsHttp={send:async()=>{throw Error("synthetic operations unavailable")}}',loader:'ts'}))}}],define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const output=process.env.WORKHUB_QA_OUTPUT??mkdtempSync(join(tmpdir(),'workhub-cross-module-'))
mkdirSync(output,{recursive:true})
const fontCss=readFileSync(new URL('../../apps/workhub/src/typography.css',import.meta.url),'utf8'),fontBytes=readFileSync(new URL('../../apps/workhub/src/assets/fonts/PretendardVariable.woff2',import.meta.url))
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1280,height:1000}}),page=await context.newPage(),passed=[],errors=[],external=[]
page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message))
await context.route('**/*',route=>{const url=route.request().url();if(!url.startsWith('http://127.0.0.1:5187/')){external.push(url);return route.abort()}if(url.endsWith('/assets/fonts/PretendardVariable.woff2'))return route.fulfill({contentType:'font/woff2',body:fontBytes});return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root"></div></body></html>'})})
const homeMessage=()=>page.getByRole('button',{name:'확인할 원본 메시지 안 읽은 메시지 1개',exact:true})
const messageDetail=()=>page.getByRole('region',{name:'선택한 대화',exact:true})
const go=name=>clickWorkspaceMenu(page,name)
async function noWrites(){assert.deepEqual(await page.evaluate(()=>window.cross.writes),[])}
async function compose(body){await go('메시지와 알림');await page.getByRole('button',{name:'새 메시지',exact:true}).click();await page.getByLabel('이민준 · 교무부',{exact:true}).check();await page.getByLabel('메시지',{exact:true}).fill(body)}
async function askMessage(){await go('AI 비서');await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill('학교 행사 안내 메시지를 짧게 작성해 주세요.');assert.equal(await page.evaluate(()=>window.cross.aiCalls.length),0);await page.getByRole('button',{name:'AI에게 요청',exact:true}).click();await page.getByRole('button',{name:'메시지 초안으로 사용',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.cross.aiCalls.length),1);await page.getByRole('button',{name:'메시지 초안으로 사용',exact:true}).click();await page.getByRole('heading',{name:'메시지 작성·확인',exact:true}).waitFor()}
async function test(name,run){await page.setViewportSize({width:1280,height:1000});await page.goto('http://127.0.0.1:5187/cross-module');await page.addStyleTag({content:fontCss});await page.addScriptTag({content:bundle.outputFiles[0].text});await homeMessage().waitFor();try{await run();assert.deepEqual(errors,[]);assert.deepEqual(external,[])}catch(error){console.error((await page.getByRole('main').allInnerTexts()).join('\n').slice(-9000));console.error(await page.evaluate(()=>({calls:window.cross.calls.slice(-20),asks:window.cross.aiCalls,writes:window.cross.writes})));await page.screenshot({path:join(output,'failure.png'),fullPage:true});throw error}passed.push(name);console.log('  ✓ '+name)}
export {browser, page, output, homeMessage, messageDetail, go, noWrites, compose, askMessage, test, passed, errors, external}
