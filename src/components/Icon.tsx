import type { ReactNode } from 'react';

const paths = {
  help: <><circle cx="12" cy="12" r="10"/><path d="M9.4 9a2.7 2.7 0 1 1 4.6 2c-1.3 1.1-2 1.3-2 2.6M12 17h.01"/></>,
  photo: <><path d="M5 6h2l2-2h6l2 2h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="4.5"/></>,
  layers: <path d="m2 7 10-5 10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5"/>,
  person: <><circle cx="12" cy="7" r="4.5"/><path d="M3 22c0-11 18-11 18 0"/></>,
  tune: <><path d="M3 5h2m5 0h11M3 12h12m5 0h1M3 19h4m5 0h9"/><circle cx="7.5" cy="5" r="2.2"/><circle cx="17.5" cy="12" r="2.2"/><circle cx="9.5" cy="19" r="2.2"/></>,
  reset: <path d="M3 4v6h6M4 10a8.5 8.5 0 1 1 .6 6"/>,
  down: <path d="m5 9 7 7 7-7"/>,
  orbit: <path d="M3 5v5h5m-5 0a9 9 0 0 1 16-3M21 19v-5h-5m5 0a9 9 0 0 1-16 3"/>,
  top: <path d="m2 9 10-6 10 6-10 6-10-6Zm0 5 10 6 10-6"/>,
  front: <><rect x="2" y="4" width="20" height="15" rx="2"/><path d="M9 21h6"/></>,
  expand: <path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/>,
  shrink: <path d="M9 3v6H3m18 0h-6V3M9 21v-6H3m18 0h-6v6"/>,
  mouse: <><rect x="5" y="2" width="14" height="20" rx="7"/><path d="M12 5v5"/></>,
  camera: <><rect x="3" y="6" width="12" height="12" rx="2" /><path d="m15 10 6-3v10l-6-3" /></>,
  download: <><path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4" /></>,
  box: <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9v9M4 7.5l8 4.5 8-4.5" />,
  pause: <path d="M9 5v14m6-14v14" />,
  play: <path d="m8 5 11 7-11 7z" />,
  minus: <path d="M5 12h14" />,
  plus: <path d="M5 12h14m-7-7v14" />,
  center: <><path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5" /><circle cx="12" cy="12" r="2" /></>,
  lock: <><rect x="6" y="10" width="12" height="10" rx="2" /><path d="M9 10V7a3 3 0 0 1 6 0v3" /></>,
} satisfies Record<string, ReactNode>;

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}
