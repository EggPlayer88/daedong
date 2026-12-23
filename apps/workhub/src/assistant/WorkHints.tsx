import type { WorkHint } from './next-actions'
import { Glyph } from '../design/Symbol'
import css from './work-hints.css?inline'

export function WorkHints({ items, onOpen }: { items: WorkHint[]; onOpen: (item: WorkHint) => void }) {
  return <section className="assistant-work-hints" aria-label="지금 이어서 할 일">
    <style>{css}</style>
    {items.map(item => <button type="button" key={item.page} onClick={() => onOpen(item)}>
      <Glyph name={item.page} /><span>{item.label}</span>
      <small data-urgent={['오늘 마감', '긴급', '기한 지남'].includes(item.note)}>{item.note}</small>
      <Glyph name="right" />
    </button>)}
  </section>
}
