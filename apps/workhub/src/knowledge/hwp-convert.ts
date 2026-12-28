import { HwpDocument } from '@rhwp/core'
import limits from '../../../main/api/collections/_assets/hwpx-basic.json'

// HWP 5 복합 파일에서 FileHeader는 64바이트 미니 섹터 또는 일반 섹터의 시작에 있다.
// 암호·배포용·인증·서명 등 보호 여부가 불명확하면 변환하지 않는다.
const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const signature = new TextEncoder().encode('HWP Document File\0')
function checkHeader(bytes: Uint8Array) {
  if (bytes.length > limits.maxFileBytes || !ole.every((byte, i) => bytes[i] === byte)) throw Error()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let found = false
  for (let offset = 512; offset + 40 <= bytes.length; offset += 64) {
    if (bytes[offset] !== signature[0] || !signature.every((byte, i) => bytes[offset + i] === byte)) continue
    // 압축, 스크립트 저장소, XML 템플릿 표시만 허용한다.
    if (found || bytes[offset + 35] !== 5 || (view.getUint32(offset + 36, true) & ~0x29) !== 0) throw Error()
    found = true
  }
  if (!found) throw Error()
}

export function convertHwp(bytes: Uint8Array) {
  checkHeader(bytes)
  const doc = new HwpDocument(bytes)
  try {
    if (JSON.parse(doc.getDocumentInfo()).encrypted !== false || doc.isEmptyDocument()) throw Error()
    const result = doc.exportHwpxWithReport()
    try {
      const report = JSON.parse(result.contentLoss())
      if (report.outputFormat !== 'hwpx' || report.count !== 0 || !Array.isArray(report.losses) || report.losses.length) throw Error()
      const output = result.takeBytes()
      if (output.length > limits.maxFileBytes || output[0] !== 0x50 || output[1] !== 0x4b) throw Error()
      return output
    } finally { result.free() }
  } finally { doc.free() }
}
