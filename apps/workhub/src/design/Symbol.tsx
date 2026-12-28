import { WorkspaceIcon } from '../app/WorkspaceIcon'

// 메뉴는 기존 토스페이스를 그대로 쓰고, 동작은 단색 기호로 구별한다.
const shapes = {
  refresh: 'M20 10a8 8 0 1 0-.5 5M20 4v6h-6',
  right: 'm9 6 6 6-6 6', back: 'm14 6-6 6 6 6', down: 'm6 9 6 6 6-6', next: 'M4 12h16m-7-7 7 7-7 7',
  send: 'M12 20V4m-7 7 7-7 7 7', close: 'M6 6l12 12M6 18 18 6', add: 'M5 12h14M12 5v14',
  check: 'm5 12 5 5 9-10', menu: 'M3 6h18M3 12h18M3 18h18',
  more: 'M5 12h.2m6.8 0h.2m6.8 0h.2',
  alert: 'M18.5 9a6.5 6.5 0 0 0-13 0c0 4-1.5 5.5-2.3 7a1 1 0 0 0 1 1.5h15.6a1 1 0 0 0 1-1.5c-.8-1.5-2.3-3-2.3-7M10 20.5q2 2 4 0',
  chat: 'M21 11.5a9 8.5 0 0 1-9 8.5 10 10 0 0 1-4-.8l-5 1.5 1.6-4.4A9 8.5 0 1 1 21 11.5ZM8 12h.2m3.7 0h.2m3.7 0h.2',
  settings: 'M3 7h4m4 0h10M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M3 17h10m4 0h4M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 16h4',
  copy: 'M9 8h11v13H9zM15 5V3H4v13h2',
  guide: 'M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1zM12 6v14',
  day: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18M7 14h2m3 0h1m-6 3h2',
  brief: 'M5 4h11q1 0 1 1v13a2.5 2.5 0 0 0 5 0V9h-5M19.5 20.5H5A2 2 0 0 1 3 18.5V6q0-2 2-2ZM7 9h6m-6 4h6m-6 4h3',
  plan: 'M3 6h2l1-2m4 1h11M3 13l1 1 3-4m3 2h11M3 20l1 1 3-4m3 2h11',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
  sparkle: 'M9.5 2.8C10.8 9.6 12.4 11 19 12.5 12.4 14 10.8 15.5 9.5 22 8.1 15.5 6.7 14 .5 12.5 6.7 11 8.1 9.6 9.5 2.8ZM19 0c.6 3.4 1.2 4.2 5 5-3.8.8-4.4 1.6-5 5-.7-3.4-1.4-4.2-5-5 3.6-.8 4.3-1.6 5-5Z',
}
export type SymbolName = keyof typeof shapes | Parameters<typeof WorkspaceIcon>[0]['name']
export function Glyph({ name }: { name: SymbolName }) {
  if (!(name in shapes)) return <WorkspaceIcon name={name as Parameters<typeof WorkspaceIcon>[0]['name']} />
  return <svg aria-hidden="true" className="dd-icon" viewBox="0 0 24 24" fill={name === 'sparkle' ? 'currentColor' : 'none'}
    stroke={name === 'sparkle' ? 'none' : 'currentColor'} strokeWidth={name === 'more' ? 3.2 : 1.85}
    strokeLinecap="round" strokeLinejoin="round"><path d={shapes[name as keyof typeof shapes]} /></svg>
}
