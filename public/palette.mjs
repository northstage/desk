// Colour maths and theme derivation, shared by the generator (tools/gen-themes.mjs, built-in themes) and the browser (runtime themes).
export const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const rgb2hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export function rgb2hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1)); let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}
export function hsl2rgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
export const mix = (a, b, t) => rgb2hex(hex2rgb(a).map((v, i) => v + (hex2rgb(b)[i] - v) * t));
export function contrast(a, b) {
  const lum = (h) => { const [r, g, bl] = hex2rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// Move a colour towards black (on a light background) or white (on a dark one) until it reaches the contrast.
export function ensure(color, bg, min) {
  const dark = hex2rgb(bg).reduce((a, b) => a + b, 0) < 384; let c = color, n = 0;
  while (contrast(c, bg) < min && n++ < 60) c = mix(c, dark ? '#ffffff' : '#000000', 0.04);
  return c;
}

export const parseLine = (l) => Object.fromEntries([...l.matchAll(/(--[\w-]+):(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2].toLowerCase()]));
const CATS = [['--needs', 0], ['--waiting', 40], ['--solved', 130], ['--hg', 170], ['--replied', 215], ['--dig', 270]];
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

export function themeMode(def, dflt, isLight) {
  const t = def[isLight ? 'light' : 'dark'];
  const core = { '--bg': t.base, '--panel': isLight ? mix(t.base, '#ffffff', 0.6) : mix(t.base, t.surface, 0.5), '--line': t.surface, '--fg': t.text, '--mut': t.sub };
  const col = { '--needs': t.red, '--replied': t.blue, '--dig': t.mauve, '--waiting': t.peach, '--solved': t.green, '--hg': t.teal };
  core['--mut'] = ensure(core['--mut'], core['--bg'], 4.5);
  core['--fg'] = ensure(core['--fg'], core['--bg'], 7);
  for (const k of Object.keys(col)) col[k] = ensure(col[k], core['--bg'], 3);
  const out = { ...dflt, ...core, ...col };
  const [, , dbL] = rgb2hsl(hex2rgb(dflt['--bg'])), [, , dfL] = rgb2hsl(hex2rgb(dflt['--fg']));
  for (const [k, v] of Object.entries(dflt)) {
    if (!k.startsWith('--x')) continue;
    const [h, s, l] = rgb2hsl(hex2rgb(v));
    const navy = h >= 195 && h <= 260 && s < 0.45 && (l < 0.28 || l > 0.8); // the dark navy and pale blue surfaces of the default palette are neutrals too
    if (s < 0.3 || navy) { // neutral or bluish grey: re-map between the theme's background and text
      const tt = Math.max(0, Math.min(1, (l - dbL) / (dfL - dbL))); out[k] = mix(core['--bg'], core['--fg'], tt);
    } else { // coloured: the theme's matching colour at the same lightness
      const [name] = CATS.reduce((best, c) => (hueDist(h, c[1]) < hueDist(h, best[1]) ? c : best));
      const [th, ts] = rgb2hsl(hex2rgb(col[name])), [, ds] = rgb2hsl(hex2rgb(dflt[name]));
      out[k] = rgb2hex(hsl2rgb([th, Math.min(1, ts * (s / (ds || 1)) ** 0.5), l]));
    }
  }
  out['--avfg'] = dflt['--avfg']; out['--logobg'] = dflt['--logobg']; out['--logofg'] = dflt['--logofg'];
  return out;
}

// A palette side: P(base, surface, text, sub, red, blue, mauve, peach, green, teal).
export const P = (base, surface, text, sub, red, blue, mauve, peach, green, teal) => ({ base, surface, text, sub, red, blue, mauve, peach, green, teal });

// Omarchy colors.toml: key = "value" lines, # comments. No other TOML is needed.
export function parseColorsToml(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) { const m = /^\s*([A-Za-z0-9_]+)\s*=\s*"([^"]*)"\s*(#.*)?$/.exec(line); if (m) out[m[1]] = m[2]; }
  return out;
}
const HEX = /^#[0-9a-fA-F]{6}$/;
// Map an Omarchy palette to one desk side. Returns { mode, side } or null when the file lacks the colours desk needs.
export function omarchyToSide(c) {
  const pick = (...k) => k.map((x) => c[x]).find((v) => HEX.test(v || ''));
  const side = P(pick('background'), pick('lighter_background', 'selection', 'muted'), pick('foreground'), pick('dark_foreground', 'muted', 'light_foreground'),
    pick('red', 'bright_red'), pick('blue', 'bright_blue', 'accent'), pick('magenta', 'bright_magenta', 'icon_mark'), pick('orange', 'yellow', 'bright_yellow'), pick('green', 'bright_green'), pick('cyan', 'bright_cyan'));
  if (Object.values(side).some((v) => !v)) return null;
  const mode = c.mode === 'light' || c.mode === 'dark' ? c.mode : (rgb2hsl(hex2rgb(side.base))[2] > 0.5 ? 'light' : 'dark');
  return { mode, side };
}
