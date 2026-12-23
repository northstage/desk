// One small outline icon set for tabs and groups: 24x24, stroke only, colour comes from the text colour.
const P = {
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  book: 'M2 9l10-5 10 5-10 5z M6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5',
  chat: 'M4 4h16v12H9l-5 4z',
  monitor: 'M3 4h18v12H3z M8 20h8 M12 16v4',
  server: 'M3 4h18v6H3z M3 14h18v6H3z M7 7h.01 M7 17h.01',
  tag: 'M3 12l9-9h8v8l-9 9z M16 8h.01',
  layout: 'M3 3h18v18H3z M3 9h18 M9 21V9',
  cloud: 'M7 18a4 4 0 010-8 5 5 0 019.6-1A4.5 4.5 0 0117 18z',
  terminal: 'M4 17l6-5-6-5 M12 19h8',
  users: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2 M9 11a4 4 0 100-8 4 4 0 000 8 M22 21v-2a4 4 0 00-3-3.9 M16 3.1a4 4 0 010 7.8',
  calendar: 'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4',
  briefcase: 'M3 7h18v13H3z M8 7V4h8v3',
  target: 'M12 3a9 9 0 100 18 9 9 0 000-18z M12 8a4 4 0 100 8 4 4 0 000-8z',
  layers: 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5',
  box: 'M21 8l-9-5-9 5v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8',
  sliders: 'M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1 14h6 M9 8h6 M17 16h6',
  user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2 M12 11a4 4 0 100-8 4 4 0 000 8',
  hash: 'M5 9h14 M5 15h14 M10 3L8 21 M16 3l-2 18',
  laptop: 'M5 5h14v10H5z M2 19h20',
  doc: 'M6 3h9l4 4v14H6z M14 3v5h5 M9 13h6 M9 17h6',
  star: 'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
  clock: 'M12 3a9 9 0 100 18 9 9 0 000-18z M12 7v5l3 2',
  mail: 'M3 5h18v14H3z M3 7l9 7 9-7',
  globe: 'M12 3a9 9 0 100 18 9 9 0 000-18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18',
};
export const ICON_NAMES = Object.keys(P);
export const icon = (name, cls = '') => P[name] ? `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name].split(' M').map((d, i) => `<path d="${i ? 'M' : ''}${d}"/>`).join('')}</svg>` : '';
