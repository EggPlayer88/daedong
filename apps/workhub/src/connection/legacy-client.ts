import { supabase, getSession, fetchMyProfile, onAuthStateChange, signInWithGoogle, signOut } from '@daedong/shared'
import type { LegacyServices } from './contracts'

// 새로운 createClient·회원 생성·기존 프로필 변경 없이 공용 인스턴스만 재사용한다.
export const legacyServices: LegacyServices = {
  getSession, fetchMyProfile, onAuthStateChange, signInWithGoogle, signOut,
  rpc: (name, args) => supabase.rpc(name, args),
}

// 로그인과 동일한 클라이언트만 사용한다. 서버에서 받은 신호의 내용은 해석하지 않는다.
export function listenForMessages(topic: string, wake: () => void, state: (connected: boolean) => void) {
  const channel = supabase.channel(topic, { config: { private: true } })
  channel.on('broadcast', { event: 'changed' }, wake)
    .subscribe(status => state(status === 'SUBSCRIBED'))
  return () => { void supabase.removeChannel(channel).catch(() => {}) }
}
