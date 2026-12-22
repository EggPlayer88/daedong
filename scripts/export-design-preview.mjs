import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const destination = resolve(process.argv[2] || resolve(root, 'dist/design-system/preview.html'))
const { outputFiles, metafile } = await build({
  absWorkingDir: root,
  stdin: { resolveDir: root, contents: `
    import './apps/workhub/src/typography.css'
    import './apps/workhub/src/assets/fonts/tossface/tossface.css'
    import './docs/design-system/preview/index.tsx'
  ` },
  bundle: true, write: false, metafile: true, outfile: 'preview.js', format: 'iife',
  jsx: 'automatic', minify: true, charset: 'utf8', define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'dataurl' },
  // Vite와 같이 ?inline만 컴포넌트용 문자열로 두고 일반 CSS는 문서에 모은다.
  plugins: [{ name: 'design-inline-css', setup(builder) {
    builder.onLoad({ filter: /\.css$/ }, async ({ path, suffix }) => {
      if (suffix === '?inline') return { contents: await readFile(path, 'utf8'), loader: 'text' }
    })
  } }],
})

// 인증·운영 연결이 간접적으로 섞이지 않도록 미리보기에서 쓰는 화면 자산만 허용한다.
const shared = [
  'app/WorkspaceIcon.tsx', 'appearance/preferences.ts', 'home/DailyOverviewLayout.tsx',
  'home/daily-overview-layout.css?inline', 'typography.css',
].map(file => 'apps/workhub/src/' + file)
for (const file of Object.keys(metafile.inputs)) {
  if (file === '<stdin>' || shared.includes(file) || /^node_modules\/(react|react-dom|scheduler)\//.test(file)) continue
  if (/^apps\/workhub\/src\/(design|assets\/fonts)\//.test(file) || file.startsWith('docs/design-system/preview/')) continue
  throw new Error(`디자인 미리보기의 허용 범위를 벗어난 파일입니다: ${file}`)
}

const js = outputFiles.find(file => file.path.endsWith('.js')).text
let css = outputFiles.find(file => file.path.endsWith('.css')).text
// esbuild가 줄바꿈을 바꾼 기존 주석도 원문으로 복원해 각 라이선스를 한 번씩 담는다.
for (const file of ['LICENSE-Pretendard.txt', 'tossface/LICENSE.txt']) {
  const text = await readFile(resolve(root, 'apps/workhub/src/assets/fonts', file), 'utf8')
  const bundled = text.trim().replaceAll('\r\n', '\n')
  css = css.includes(bundled) ? css.replace(bundled, () => text) : `/*! ${text} */\n${css}`
}
const html = `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>학교 업무 · 디자인 미리보기</title>
<style>${css.replace(/<\/(style)/gi, '<\\/$1')}</style>
</head><body><div id="root"></div>
<script>${js.replace(/<\/(script)/gi, '<\\/$1')}</script>
</body></html>`
await mkdir(dirname(destination), { recursive: true })
await writeFile(destination, html, 'utf8')
console.log(`디자인 미리보기 저장: ${destination} (${Buffer.byteLength(html).toLocaleString()} bytes)`)
