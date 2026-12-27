// 고정 메뉴와 작은 화면에서도 열린 제안과 다음 버튼을 함께 볼 수 있게 한다.
export function revealHelp(node: HTMLElement | null) {
  if (!node || !node.isConnected) return
  node.focus({ preventScroll: true })
  const bounds = node.getBoundingClientRect()
  const height = window.visualViewport?.height ?? window.innerHeight
  node.scrollIntoView({ block: bounds.height > height * 0.65 ? 'start' : 'center', inline: 'nearest' })
}
