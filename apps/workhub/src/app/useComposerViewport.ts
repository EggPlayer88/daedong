import { useEffect, type RefObject } from 'react'

// 수합·메시지 작성 중 키보드가 올라오면 방금 가려진 입력칸만 다시 보이게 한다.
// 초점·선택 범위와 사용자가 이미 화면 밖으로 스크롤한 입력은 그대로 둔다.
export function useComposerViewport(panel: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport
    const resizeTarget = viewport ?? window
    let height = viewport?.height ?? window.innerHeight
    const revealField = () => {
      const previous = height
      height = viewport?.height ?? window.innerHeight
      if (height >= previous || window.innerWidth > 720 || (viewport && viewport.scale !== 1)) return
      const field = panel.current?.querySelector<HTMLElement>(
        'textarea:focus, input:focus:is(:not([type]), [type=text], [type=number], [type=search], [type=date])',
      )
      if (!field) return
      const rect = field.getBoundingClientRect()
      const top = viewport?.offsetTop ?? 0
      if (rect.bottom <= top || rect.top >= top + previous) return
      const margin = parseFloat(getComputedStyle(field).scrollMarginBottom) || 0
      if (rect.bottom + margin > top + height) field.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
    resizeTarget.addEventListener('resize', revealField)
    return () => resizeTarget.removeEventListener('resize', revealField)
  }, [panel])
}
