// Public holidays by region (Switzerland). Company-specific days off are NOT guessed: a lane pushes them in `holidays`,
// or the owner lists them in holidays.json in the config folder ("extra"). Regions only add the holidays that really differ by canton.
import { loadConfig } from './config.mjs';

function easter(y) { // anonymous Gregorian algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(y, month - 1, day));
}
const iso = (d) => d.toISOString().slice(0, 10);
const plus = (d, n) => new Date(d.getTime() + n * 864e5);

export const REGIONS = {
  CH: 'Switzerland, holidays every canton has',
  ZG: 'Zug', FR: 'Fribourg', ZH: 'Zurich', VD: 'Vaud', BE: 'Bern',
};
const CATHOLIC = new Set(['ZG', 'FR']);

export function holidaysFor(year, region = 'CH') {
  const e = easter(year), out = {};
  const add = (d, name) => { out[typeof d === 'string' ? d : iso(d)] = name; };
  add(`${year}-01-01`, 'New Year');
  add(plus(e, -2), 'Good Friday'); add(plus(e, 1), 'Easter Monday'); add(plus(e, 39), 'Ascension'); add(plus(e, 50), 'Whit Monday');
  add(`${year}-08-01`, 'Swiss National Day');
  add(`${year}-12-25`, 'Christmas Day');
  if (region !== 'VD') add(`${year}-12-26`, 'St Stephen\'s Day');
  if (CATHOLIC.has(region)) { add(plus(e, 60), 'Corpus Christi'); add(`${year}-08-15`, 'Assumption'); add(`${year}-11-01`, 'All Saints'); add(`${year}-12-08`, 'Immaculate Conception'); }
  if (region === 'ZH') { add(`${year}-01-02`, 'Berchtold\'s Day'); add(`${year}-05-01`, 'Labour Day'); }
  if (region === 'BE') add(`${year}-01-02`, 'Berchtold\'s Day');
  return out;
}

let cfg = null;
function config() {
  if (cfg) return cfg;
  try { cfg = loadConfig('holidays'); } catch { cfg = {}; }
  return cfg;
}
// All holidays for a lane around today: region defaults + config extras + what the lane pushed itself.
export function laneHolidays(lane, pushed = {}, now = new Date()) {
  const c = config(), l = c.lanes?.[lane] || {}, region = l.region || c.default || 'CH';
  const out = {};
  for (let y = now.getUTCFullYear() - 1; y <= now.getUTCFullYear() + 1; y++) Object.assign(out, holidaysFor(y, region));
  for (const [d, n] of Object.entries(l.extra || {})) out[d] = String(n).slice(0, 60);
  for (const [d, n] of Object.entries(pushed || {})) if (/^\d{4}-\d{2}-\d{2}$/.test(d)) out[d] = String(n).slice(0, 60);
  return { region, holidays: out };
}
