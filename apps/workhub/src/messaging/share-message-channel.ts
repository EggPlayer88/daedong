import type { SignalListener } from './message-stream'

// 구독 담당자가 소리를 꺼 두었을 수도 있다. 소리를 켠 탭들 사이에서만 한 곳이 맡는다.
export function claimChime(topic: string) {
  const controller = new AbortController()
  let owner = false, fallback = !navigator.locks
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  if (!fallback) {
    void navigator.locks.request('workhub:chime:' + topic, { signal: controller.signal }, async () => {
      owner = true
      await held
    }).catch(() => { fallback = true })
  }
  return {
    active: () => !controller.signal.aborted && (fallback ? document.hasFocus() : owner),
    stop() { controller.abort(); release() },
  }
}

// 같은 브라우저의 같은 수신 채널은 한 탭만 구독한다. 탭끼리도 본문·대화 번호·인원은 전달하지 않는다.
// 담당 탭이 닫히면 대기 중인 탭이 잠금을 넘겨받아 구독하고, 전체 탭이 다시 요약을 확인한다.
export function sharedListener(listen: SignalListener): SignalListener {
  return (topic, wake, state) => {
    if (typeof BroadcastChannel === 'undefined' || !navigator.locks) return listen(topic, wake, state)
    const key = 'workhub:' + topic
    const bus = new BroadcastChannel(key)
    const controller = new AbortController()
    let release = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    let leave: (() => void) | undefined
    let ready = false
    const stopped = () => controller.signal.aborted
    bus.onmessage = ({ data }) => {
      if (stopped()) return
      if (data === 'probe' && ready && leave) bus.postMessage('joined')
      if (!leave && data === 'joined') state(true)
      if (!leave && data === 'lost') state(false)
      if (!leave && data === 'wake') wake()
    }
    void navigator.locks.request(key, { signal: controller.signal }, async () => {
      if (stopped()) return
      leave = listen(topic, () => {
        if (!stopped()) { wake(); bus.postMessage('wake') }
      }, ok => {
        if (stopped()) return
        ready = ok
        state(ok)
        bus.postMessage(ok ? 'joined' : 'lost')
      })
      await held
    }).catch(() => { if (!stopped()) state(false) })
    bus.postMessage('probe')
    return () => {
      controller.abort()
      leave?.()
      release()
      bus.close()
    }
  }
}
