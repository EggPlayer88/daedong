import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { surface, heading, action, tag, progress, menuIcon } = await loadBrowserModule(`
  import { renderToStaticMarkup as render } from 'react-dom/server'
  import { DesignSurface, SectionHeading, Action, StatusTag, Progress } from '../apps/workhub/src/design/Primitives'
  import { Glyph } from '../apps/workhub/src/design/Symbol'
  import { WorkspaceIcon } from '../apps/workhub/src/app/WorkspaceIcon'
  export const surface = appearance => render(<DesignSurface appearance={appearance}>오늘</DesignSurface>)
  export const heading = count => render(<SectionHeading count={count} action={<Action iconLabel="추가"><Glyph name="add" /></Action>}>할 일</SectionHeading>)
  export const action = () => render(<Action type="submit" kind="solid" disabled>저장</Action>)
  export const tag = tone => render(<StatusTag tone={tone}>확인 필요</StatusTag>)
  export const progress = (value, total) => render(<Progress label="제출 현황" value={value} total={total} />)
  export const menuIcon = name => [render(<Glyph name={name} />), render(<WorkspaceIcon name={name} />)]
`)

const base = surface()
assert.match(base, /^<div class="dd-ui"><style>/)
const custom = surface({ theme: 'dark', density: 'compact', textSize: 'large' })
for (const attribute of ['data-theme="dark"', 'data-density="compact"', 'data-text-size="large"']) {
  assert.ok(custom.split('>')[0].includes(attribute))
}
console.log('  ✓ 기본 화면은 상위 설정을 상속하고 별도 설정은 화면 경계에 적용한다')

const empty = heading(0)
assert.match(empty, /<h2>할 일<span class="dd-count">0<\/span><\/h2>/)
assert.doesNotMatch(heading(), /dd-count/)
assert.match(empty, /<button type="button"[^>]*aria-label="추가"/)
assert.match(empty, /<svg[^>]*aria-hidden="true"/)
assert.match(action(), /<button type="submit"[^>]*data-kind="solid"[^>]*disabled="">저장<\/button>/)
for (const name of ['home', 'search']) {
  const [glyph, original] = menuIcon(name)
  assert.equal(glyph, original)
}
console.log('  ✓ 0건과 미집계를 구분하고 버튼 이름·제출 상태·기존 메뉴 기호를 유지한다')

for (const tone of [undefined, 'info', 'success', 'warning', 'danger', 'assistant']) {
  assert.ok(tag(tone).includes(`data-tone="${tone ?? 'neutral'}">확인 필요</span>`))
}
console.log('  ✓ 상태 표시는 색상과 함께 상태 문구를 제공한다')

for (const value of [0, 1, 4]) {
  const meter = progress(value, 4)
  for (const part of ['role="progressbar"', 'aria-label="제출 현황"', 'aria-valuemin="0"', 'aria-valuemax="4"', `aria-valuenow="${value}"`, `width:${value * 25}%`]) {
    assert.ok(meter.includes(part), part)
  }
}
for (const args of [[0, 0], [0, -1], [-1, 4], [5, 4], [NaN, 4], [1, Infinity], [null, 4], ['1', 4], [1, []]]) {
  assert.equal(progress(...args), '')
}
console.log('  ✓ 진행률은 실제 수치와 일치하고 범위 밖이거나 잘못된 값은 표시하지 않는다')

// 렌더링된 공통 스타일에서 기본 팔레트와 스킨별 덮어쓰기를 합쳐 검사한다.
function colors(pattern) {
  const block = base.match(pattern)?.[1]
  assert.ok(block, String(pattern))
  return Object.fromEntries([...block.matchAll(/--dd-([\w-]+):\s*#([a-f\d]+)\b/gi)].map(([, key, hex]) => [key, hex]))
}
function luminance(hex) {
  assert.match(hex, /^(?:[a-f\d]{3}|[a-f\d]{6})$/i)
  const rgb = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex
  const [r, g, b] = rgb.match(/../g).map(pair => {
    const c = parseInt(pair, 16) / 255
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
  })
  return .2126 * r + .7152 * g + .0722 * b
}
const light = colors(/\.dd-ui\s*\{([^}]+)\}/)
for (const theme of ['light', 'warm', 'dark']) {
  const overrides = theme === 'light' ? {} : colors(new RegExp(String.raw`\.dd-ui\[data-theme=${theme}\]\s*\{([^}]+)\}`))
  const palette = { ...light, ...overrides }
  for (const [fg, bg, minimum = 4.5] of [
    ['ink', 'canvas'], ['body', 'paper'], ['muted', 'paper'], ['muted', 'canvas'], ['body', 'quiet'],
    ['on-brand', 'brand'], ['on-brand', 'brand-hover'], ['brand', 'sky'], ['success', 'mint'],
    ['warning', 'sand'], ['danger', 'rose'], ['violet', 'lilac'], ['brand', 'quiet', 3], ['field', 'paper', 3],
  ]) {
    const a = luminance(palette[fg]), b = luminance(palette[bg])
    const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
    assert.ok(ratio >= minimum, `${theme} · ${fg}/${bg} 대비 ${ratio.toFixed(2)} < ${minimum}`)
  }
  console.log(`  ✓ ${theme} 스킨의 글자 대비 4.5 이상, 진행 막대·입력 테두리 대비 3 이상`)
}
