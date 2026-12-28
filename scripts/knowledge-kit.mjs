// 오프라인 준비 도구와 배포용 고지를 같은 고정 버전에서 만든다. 원문 파일은 읽지 않는다.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { zipSync } from 'fflate'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const engine = dirname(fileURLToPath(import.meta.resolve('@rhwp/core')))
const hub = join(root, 'apps/workhub')
const noticeFiles = {}
function collect(dir, prefix) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const target = join(dir, item.name)
    if (item.isDirectory()) collect(target, prefix + item.name + '/')
    else if (item.isFile()) noticeFiles[prefix + item.name] = readFileSync(target)
  }
}
collect(join(engine, 'notices'), 'rhwp/notices/')
noticeFiles['rhwp/LICENSE'] = readFileSync(join(engine, 'LICENSE'))
for (const name of ['react', 'react-dom', 'scheduler', 'fflate']) {
  noticeFiles[name + '/LICENSE'] = readFileSync(join(dirname(fileURLToPath(import.meta.resolve(name + '/package.json'))), 'LICENSE'))
}
const notices = zipSync(noticeFiles, { level: 6, mtime: new Date(2020, 0, 1) })
if (process.argv[2] === '--notices') {
  writeFileSync(join(root, 'apps/main/dist/rhwp-notices.zip'), notices)
} else {
  if (!process.argv[2]) throw Error('새 결과 폴더 경로를 지정하세요.')
  const out = resolve(process.argv[2])
  mkdirSync(out)
  const config = { bundle: true, write: false, minify: true, logLevel: 'silent', jsx: 'automatic', loader: { '.css': 'text' }, define: { 'process.env.NODE_ENV': '"production"' } }
  const wasm = gzipSync(readFileSync(join(engine, 'rhwp_bg.wasm'))).toString('base64')
  const worker = await build({
    ...config, entryPoints: [join(hub, 'src/knowledge/hwp-worker.ts')],
    plugins: [{
      name: 'offline-wasm',
      setup(api) {
        api.onResolve({ filter: /rhwp_bg\.wasm\?url$/ }, () => ({ path: 'engine', namespace: 'offline' }))
        api.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          contents: "const bytes=Uint8Array.from(atob(self.engine),x=>x.charCodeAt(0)); self.engine=null; export default new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')), {headers:{'Content-Type':'application/wasm'}})"
        }))
      },
    }],
  })
  const app = await build({
    ...config, stdin: { resolveDir: hub, loader: 'tsx', contents: [
      "import { createRoot } from 'react-dom/client'",
      "import { HwpIntake } from './src/knowledge/HwpIntake'",
      "import { KnowledgeIntake } from './src/knowledge/KnowledgeIntake'",
      "const url = URL.createObjectURL(new Blob([document.getElementById('worker').textContent], {type:'text/javascript'}))",
      "createRoot(document.getElementById('root')).render(<><HwpIntake createWorker={()=>new Worker(url)}/><KnowledgeIntake/></>)",
    ].join('\n') },
  })
  const safe = text => text.replace(/<\/script/gi, '<\\/script')
  const html = [
    '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'wasm-unsafe-eval\'; worker-src blob:; style-src \'unsafe-inline\'; connect-src \'none\'">',
    '<title>대동여중 학교 자료 준비</title><style>',
    'body{background:#f0f5f6;color:#123142;font:16px/1.65 system-ui;word-break:keep-all;max-width:760px;padding:24px;margin:auto}h1{font-size:1.65rem;margin:0}section,details{background:white;border:1px solid #d4e0e3;border-radius:16px;margin:20px 0;padding:clamp(12px,4vw,26px)}h4,summary{font-size:1.2rem;margin:0;font-weight:700}small,a{color:#48626b}summary{cursor:pointer}label,small{display:block;margin-top:12px}select,button,input::file-selector-button{font:inherit;color:white;background:#00695f;border:0;padding:9px 14px;border-radius:8px;cursor:pointer;margin:6px 6px 6px 0}input,select{display:block;font:inherit;max-width:100%}button:disabled{opacity:.55}ol{padding-left:1.4em}strong,[role=status]{color:#00695f}[role=alert]{color:#aa3613}',
    '</style><main><h1>대동여중 학교 자료 준비</h1><p>오프라인 도구 · 파일은 이 기기에서 처리됩니다. 학교에 등록하거나 게시하지 않습니다.</p><div id="root"></div>',
    '<a download="rhwp-notices.zip" href="data:application/zip;base64,' + Buffer.from(notices).toString('base64') + '">오픈소스 고지 받기</a></main>',
    '<script id="worker" type="text/plain">self.engine="' + wasm + '";' + safe(worker.outputFiles[0].text) + '</script>',
    '<script>' + safe(app.outputFiles[0].text) + '</script></html>',
  ].join('\n')
  writeFileSync(join(out, '학교자료준비.html'), html)
  console.log('오프라인 학교 자료 준비 도구를 만들었습니다.')
}
