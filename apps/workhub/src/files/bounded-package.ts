import { Inflate } from 'fflate'

interface PackageBounds {
  fileBytes: number
  zipEntries: number
  entryBytes: number
  expandedBytes: number
}
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
const crc32 = (data: Uint8Array) => {
  let crc = 0xffffffff
  for (const b of data) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
// 중앙 목록을 먼저 검사하고, DEFLATE도 작은 입력 조각으로 풀어 실제 출력 한도를 확인한다.
export function readBoundedPackage(
  bytes: Uint8Array,
  limits: PackageBounds,
  fail: (message?: string) => never,
): Map<string, Uint8Array> {
  if (bytes.length < 22 || bytes.length > limits.fileBytes) fail()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    decoder = new TextDecoder('utf-8', { fatal: true })
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--)
    if (view.getUint32(i, true) === 0x06054b50 && i + 22 + view.getUint16(i + 20, true) === bytes.length) {
      end = i
      break
    }
  if (end < 0 || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) fail()
  const count = view.getUint16(end + 10, true),
    offset = view.getUint32(end + 16, true),
    size = view.getUint32(end + 12, true)
  if (!count || count > limits.zipEntries || count !== view.getUint16(end + 8, true) || offset + size !== end)
    fail()
  const files = new Map<string, Uint8Array>(),
    ranges: [number, number][] = []
  let cursor = offset,
    total = 0
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) fail()
    const flags = view.getUint16(cursor + 8, true),
      method = view.getUint16(cursor + 10, true),
      crc = view.getUint32(cursor + 16, true)
    const compressed = view.getUint32(cursor + 20, true),
      expanded = view.getUint32(cursor + 24, true),
      nameLength = view.getUint16(cursor + 28, true),
      extra = view.getUint16(cursor + 30, true),
      comment = view.getUint16(cursor + 32, true),
      local = view.getUint32(cursor + 42, true)
    const next = cursor + 46 + nameLength + extra + comment
    if (
      next > end ||
      flags & 1 ||
      ![0, 8].includes(method) ||
      expanded > limits.entryBytes ||
      (total += expanded) > limits.expandedBytes ||
      local + 30 > offset
    )
      fail('암호화되었거나 지원 범위를 넘는 엑셀 파일입니다.')
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength))
    if (
      !name ||
      name.startsWith('/') ||
      name.includes('\\') ||
      name.split('/').includes('..') ||
      files.has(name) ||
      /(?:vbaProject|externalLinks|embeddings)/i.test(name)
    )
      fail('중복 경로·외부 연결·매크로가 없는 XLSX 양식을 사용해 주세요.')
    if (
      view.getUint32(local, true) !== 0x04034b50 ||
      view.getUint16(local + 8, true) !== method ||
      view.getUint16(local + 6, true) !== flags
    )
      fail()
    const localName = view.getUint16(local + 26, true),
      start = local + 30 + localName + view.getUint16(local + 28, true),
      finish = start + compressed
    if (
      finish > offset ||
      decoder.decode(bytes.subarray(local + 30, local + 30 + localName)) !== name ||
      ranges.some(([a, b]) => local < b && finish > a)
    )
      fail()
    ranges.push([local, finish])
    let data: Uint8Array
    if (method === 0) data = bytes.slice(start, finish)
    else {
      const chunks: Uint8Array[] = []
      let actual = 0
      const stream = new Inflate((chunk) => {
        actual += chunk.length
        if (actual > expanded || actual > limits.entryBytes) fail('압축을 푼 파일의 크기가 목록과 다릅니다.')
        chunks.push(chunk)
      })
      if (!compressed) fail()
      for (let at = start; at < finish; at += 1024)
        stream.push(bytes.subarray(at, Math.min(at + 1024, finish)), at + 1024 >= finish)
      data = new Uint8Array(actual)
      let pos = 0
      for (const chunk of chunks) {
        data.set(chunk, pos)
        pos += chunk.length
      }
    }
    if (data.length !== expanded || crc32(data) !== crc)
      fail('파일 일부가 손상되었습니다. 엑셀에서 다시 저장한 파일을 올려 주세요.')
    files.set(name, data)
    cursor = next
  }
  if (cursor !== end) fail()
  return files
}
