const icons = {
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" /></>,
  moon: <path d="M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10Z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  shield: <path d="M12 22s7-3.5 7-9V5l-7-3-7 3v8c0 5.5 7 9 7 9Z" />,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M10 2h4l.7 2.3 1.7 1 2.4-.6 2 3.5-1.7 1.7v2l1.7 1.7-2 3.5-2.4-.6-1.7 1L14 20h-4l-.7-2.5-1.7-1-2.4.6-2-3.5 1.7-1.7v-2L3.2 8.2l2-3.5 2.4.6 1.7-1L10 2Z" transform="translate(0 1)" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
  back: <path d="M19 12H5m7-7-7 7 7 7" />,
  editorLeft: <path d="M19 12H5m7-7-7 7 7 7" />,
  editorRight: <path d="M5 12h14m-7-7 7 7-7 7" />,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></>,
  chevron: <path d="m6 9 6 6 6-6" />,
  play: <path d="M8 5.5 19 12 8 18.5Z" fill="currentColor" />,
  expand: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5" />,
  arrowLeft: <path d="m15 5-7 7 7 7" />,
  arrowRight: <path d="m9 5 7 7-7 7" />,
  check: <path d="m5 12 4 4L19 6" />,
  connectionLost: <><path d="M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0M9 16a5 5 0 0 1 6 0M12 20h.01M3 3l18 18" /></>,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  upload: <><path d="M12 16V4m-4 4 4-4 4 4M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /></>,
  external: <path d="M13 5h6v6m0-6-8 8m6 0v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5" />,
  edit: <path d="m14 5 5 5M5 19l4.5-1 10-10a2 2 0 0 0-4-4l-10 10L5 19Z" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M15.5 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 20a8 8 0 0 1 16 0" /></>,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 4v5m4-5v5" />,
  text: <path d="M4 5h16M12 5v14m-4 0h8" />,
  alignLeft: <path d="M4 5h16M4 10h10M4 15h16M4 20h10" />,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8" cy="9" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 6" /></>,
  link: <path d="m10 13 4-4m-6 6-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 10a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1" transform="translate(0 1)" />,
  repo: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M4 16h16M9 7l-2 2 2 2m6-4 2 2-2 2" /></>,
  tag: <><path d="M3 3h8l10 10-8 8L3 11Z" /><circle cx="8" cy="8" r="1" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  sparkles: <path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5L12 2ZM5 2v5M2.5 4.5h5" />,
  send: <path d="m3 3 18 9-18 9 4-9-4-9Zm4 9h14" />,
  save: <><path d="M4 3h13l4 4v14H3V3Z" /><path d="M7 3v7h10V3M7 21v-7h10v7" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
}

export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    {icons[name]}
  </svg>
}
