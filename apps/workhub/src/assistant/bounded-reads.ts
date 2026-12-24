type Result<T> = { ok: true; value: T } | { ok: false }

// 한 화면의 읽기 요청에만 사용한다. 느린 한 건이 다른 빈 자리를 막지 않도록
// 먼저 끝난 쪽이 다음 건을 맡고, 결과는 목록 순서로 돌려준다.
export async function boundedReads<T, R>(
  items: readonly T[], limit: 2 | 3, live: () => boolean, read: (item: T) => Promise<R>,
): Promise<Result<R>[] | undefined> {
  let next = 0
  const results: Result<R>[] = []
  async function worker() {
    while (next < items.length && live()) {
      const index = next++
      try {
        results[index] = { ok: true, value: await read(items[index]) }
      } catch {
        // 상세 오류나 응답 원문은 보관하지 않는다. 실패한 건과 정상 빈 결과는 구분한다.
        results[index] = { ok: false }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker))
  if (live() && next === items.length) return results
}
