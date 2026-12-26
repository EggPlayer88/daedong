import init from '@rhwp/core'
import wasm from '@rhwp/core/rhwp_bg.wasm?url'
import { convertHwp } from './hwp-convert'

// 파일을 보내는 API를 사용하지 않는다. 변환 모듈은 학교 자료의 HWP 선택 시에만 읽는다.
const ready = init({ module_or_path: wasm })
self.onmessage = async (event: MessageEvent<File>) => {
  try {
    await ready
    const bytes = new Uint8Array(await event.data.arrayBuffer())
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    const output = convertHwp(bytes)
    self.postMessage({ hash: Array.from(new Uint8Array(hash)).join('-'), output }, { transfer: [output.buffer] })
  } catch { self.postMessage(null) }
}
