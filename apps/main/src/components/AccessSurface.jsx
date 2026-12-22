import { useAppearancePreferences } from '../../../workhub/src/appearance/preferences'
import { DesignSurface } from '../../../workhub/src/design/Primitives'

// 로그인·승인 대기에는 업무 메뉴가 없으므로 저장된 화면 설정만 이어받는다.
export function AccessSurface({ children }) {
  const { preferences } = useAppearancePreferences()
  return (
    <DesignSurface appearance={preferences}>
      <main className="login">{children}</main>
    </DesignSurface>
  )
}
