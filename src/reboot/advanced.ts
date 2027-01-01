import { sabermetrics as cfg } from '../../config/reboot/sabermetrics.ts';
import { competitionView } from './competition.ts';
import { recordIndex, confirmedGames, type PlayerTotals, type RecordPeriod } from './records.ts';

import {
  accumulate,
  add,
  get,
  reduceTracking,
  trackingFor,
  type Counts,
  type Tracking,
} from './tracking.ts';
import type { Career, CareerSeason, Competition } from './types.ts';

const w = cfg.weights;
const ratio = (n: number, d: number) => (d > 0 ? n / d : null);
export type Metrics = Record<string, number | null>;
const n = (r: Counts, k: string) => get(r, k);
function box(t: PlayerTotals, x?: Counts, complete = false) {
  const v: Counts = { ...x };
  const b = t.batting,
    p = t.pitching;
  if (b) {
    const {
      hits: h,
      doubles: d,
      triples: tr,
      homeRuns: hr,
      walks: bb,
      hitByPitch: hp,
      atBats: ab,
      plateAppearances: pa,
      strikeouts: k,
    } = b;
    const single = h - d - tr - hr;
    const sf = b.sacrificeFlies;

    Object.assign(v, {
      pa,
      h,
      d,
      tr,
      hr,
      ab,
      k,
      bb,
      hp,
      r: b.runs,
      tb: h + d + 2 * tr + 3 * hr,
      sf: sf ?? 0,
      noSF: Number(sf === undefined && pa > 0),
      wo: w.bb * bb + w.hbp * hp + w.single * single + w.double * d + w.triple * tr + w.hr * hr,
      on: h + bb + hp,
      obDen: ab + bb + hp + (sf ?? 0),
    });
  }
  if (p) {
    const {
      battersFaced: bf,
      outsRecorded: out,
      hitsAllowed: ha,
      homeRunsAllowed: hra,
      earnedRuns: er,
      walks: walk,
      hitBatters: hit,
      strikeouts: so,
      runsAllowed: ra,
    } = p;
    Object.assign(v, {
      bf,
      out,
      ha,
      hra,
      er,
      walk,
      hit,
      so,
      ra,
      fipRaw: 3 * (13 * hra + 3 * (walk + hit) - 2 * so),
    });
  }
  let pos = 0;
  for (const l of t.fielding)
    pos += (cfg.position[l.position] * l.fieldingOuts) / (cfg.innings * 3);
  // DHの守備イニングは存在しないため、その試合の打席量で按分する。
  pos += (cfg.position.DH * get(v, 'dhPa')) / 600;
  v.pos = pos;
  v.old = Number(!x);
  v.noGlove = Number(!complete || t.fieldingIncomplete);
  return v;
}
const rate = (x: Counts, k: string, d: string) => get(x, k) / Math.max(1, get(x, d));
function adjust(v: Counts, lg: Counts) {
  const f = (k: string) => get(v, k),
    l = (k: string) => get(lg, k);
  const pa = f('pa'),
    out = f('out'),
    ab = f('ab'),
    ipShare = out / 27;
  const avgWO = rate(lg, 'wo', 'obDen'),
    avgOB = rate(lg, 'on', 'obDen'),
    avgSLG = rate(lg, 'tb', 'ab');
  const runsPerPa = rate(lg, 'r', 'pa');
  const runEnv = rate(lg, 'ra', 'out') * 27;
  const rpw = Math.max(5, 1.5 * runEnv + 3);
  const scale = w.scale;
  const era = rate(lg, 'er', 'out') * 27,
    constant = era - rate(lg, 'fipRaw', 'out');
  const fip = f('fipRaw') + constant * out;
  const xHR = rate(lg, 'hra', 'fb') * f('fb');
  const xFip = fip + 39 * (xHR - f('hra'));
  const wraa = (f('wo') - avgWO * f('obDen')) / scale;
  const wsb =
    cfg.stolen * f('sb') +
    cfg.caught * (f('attempts') - f('sb')) -
    ((cfg.stolen * l('sb') + cfg.caught * (l('attempts') - l('sb'))) * f('opportunities')) /
      Math.max(1, l('opportunities'));
  const ubr = cfg.extraBase * (f('extra') - rate(lg, 'extra', 'chances') * f('chances'));
  const field = cfg.fieldOut * f('oaa'),
    frame = cfg.strike * f('strikes'),
    block = cfg.block * f('held');
  const pos = f('pos') - rate(lg, 'pos', 'pa') * pa;
  const batRuns = wraa + wsb + ubr + pos + field + frame + block;
  const pitRuns = (out * era - fip) / 27;
  const repB = (cfg.replacementPer600 * pa) / 600,
    repP = (cfg.replacementPer180 * out) / 540;
  const pitchingWAR = (pitRuns + repP) / rpw;
  const raWAR = (ipShare * runEnv - f('ra') + repP) / rpw;
  const battingWAR = (batRuns + repB) / rpw;
  const sbEnv = rate(lg, 'li', 'plays');
  const pEnv = rate(lg, 'pli', 'pplays');
  Object.assign(v, {
    wraa,
    wsb,
    ubr,
    field,
    frame,
    block,
    position: pos,
    batRuns,
    pitRuns,
    repB,
    repP,
    battingWAR,
    pitchingWAR,
    raWAR,
    waa: (batRuns + pitRuns) / rpw,
    rar: batRuns + pitRuns + repB + repP,
    war: battingWAR + pitchingWAR,
    fip,
    xFip,
    expectedER: era * out,
    expectedRuns: runsPerPa * pa,
    expectedOB: avgOB * f('obDen'),
    expectedTB: avgSLG * ab,
    liSum: sbEnv ? f('li') / sbEnv : 0,
    pliSum: pEnv ? f('pli') / pEnv : 0,
    noFly: Number(f('bf') > 0 && !l('fb')),
  });
}
export function metricsOf(v: Counts): Metrics {
  const f = (k: string) => n(v, k);
  const pa = f('pa'),
    ab = f('ab'),
    out = f('out'),
    bf = f('bf'),
    bbe = f('bbe'),
    bat = !!(
      pa ||
      f('ch') ||
      f('frames') ||
      f('blocks') ||
      f('opportunities') ||
      f('chances') ||
      f('pos')
    ),
    pitch = !!(bf || out);
  const tracked = !f('old'),
    glove = tracked && !f('noGlove'),
    sf = !f('noSF');
  const batKnown = bat && glove && sf,
    valid = glove && (!bat || batKnown) && (bat || pitch);
  const plus = ratio(f('on'), f('expectedOB')),
    slug = ratio(f('tb'), f('expectedTB'));
  const bip = ab - f('k') - f('hr') + f('sf');
  const team = f('teamGames') > 0;
  const exp = cfg.pythagoras;
  const metrics: Metrics = {
    WAR: valid ? f('war') : null,
    WAA: valid ? f('waa') : null,
    RAR: valid ? f('rar') : null,
    野手WAR: batKnown ? f('battingWAR') : null,
    投手WAR: pitch ? f('pitchingWAR') : null,
    失点WAR: pitch ? f('raWAR') : null,
    打撃得点: sf && pa ? f('wraa') : null,
    走塁得点: batKnown ? f('wsb') + f('ubr') : null,
    守備得点: batKnown ? f('field') + f('frame') + f('block') : null,
    位置補正: batKnown ? f('position') : null,
    投球得点: pitch ? f('pitRuns') : null,
    代替水準: bat || pitch ? f('repB') + f('repP') : null,
    打席: pa || null,
    'OPS+': sf && ab && plus !== null && slug !== null ? 100 * (plus + slug - 1) : null,
    wOBA: sf ? ratio(f('wo'), f('obDen')) : null,
    'wRC+': sf ? ratio(100 * (f('wraa') + f('expectedRuns')), f('expectedRuns')) : null,
    wRAA: sf && pa ? f('wraa') : null,
    ISO: ratio(f('tb') - f('h'), ab),
    BABIP: sf ? ratio(f('h') - f('hr'), bip) : null,
    'BB%': ratio(100 * f('bb'), pa),
    'K%': ratio(100 * f('k'), pa),
    WHIP: ratio(3 * (f('ha') + f('walk')), out),
    FIP: ratio(f('fip'), out),
    xFIP: tracked && !f('noFly') ? ratio(f('xFip'), out) : null,
    'ERA+': out ? ratio(100 * f('expectedER'), 27 * f('er')) : null,
    'ERA-': ratio(2700 * f('er'), f('expectedER')),
    'FIP-': ratio(100 * f('fip'), f('expectedER')),
    'K-BB%': ratio(100 * (f('so') - f('walk')), bf),
    'QS%': tracked ? ratio(100 * f('qs'), f('starts')) : null,
    'HQS%': tracked ? ratio(100 * f('hqs'), f('starts')) : null,
    'LOB%': ratio(
      100 * (f('ha') + f('walk') + f('hit') - f('ra')),
      f('ha') + f('walk') + f('hit') - 1.4 * f('hra'),
    ),
    守備機会: glove && f('ch') ? f('ch') : null,
    OAA相当: glove && f('ch') ? f('oaa') : null,
    UZR相当: glove && f('ch') ? f('field') : null,
    フレーム: glove && f('frames') ? f('frame') : null,
    ブロック: glove && f('blocks') ? f('block') : null,
    BsR: batKnown ? f('wsb') + f('ubr') : null,
    wSB: glove && f('opportunities') ? f('wsb') : null,
    UBR相当: tracked && f('chances') ? f('ubr') : null,
    盗塁企図率: glove ? ratio(100 * f('attempts'), f('opportunities')) : null,
    進塁率: tracked ? ratio(100 * f('extra'), f('chances')) : null,
    打球数: tracked && bbe ? bbe : null,
    速度: tracked ? ratio(f('ev'), bbe) : null,
    角度: tracked ? ratio(f('angle'), bbe) : null,
    'Barrel%': tracked ? ratio(100 * f('barrel'), bbe) : null,
    'HardHit%': tracked ? ratio(100 * f('hard'), bbe) : null,
    xBA: tracked ? ratio(f('xh'), ab) : null,
    xSLG: tracked ? ratio(f('xt'), ab) : null,
    xwOBA: tracked && sf ? ratio(f('xw') + w.bb * f('bb') + w.hbp * f('hp'), f('obDen')) : null,
    WPA: tracked && f('plays') ? f('wpa') : null,
    RE24: tracked && !f('reMissing') && f('plays') ? f('RE24') : null,
    LI: tracked ? ratio(f('liSum'), f('plays')) : null,
    投WPA: tracked && f('pplays') ? f('pWpa') : null,
    投LI: tracked ? ratio(f('pliSum'), f('pplays')) : null,
    ピタゴラス勝率: team ? ratio(f('rs') ** exp, f('rs') ** exp + f('runsAgainst') ** exp) : null,
    本拠地PF相当:
      team && f('roadGames') && f('homeGames')
        ? ratio(100 * f('homeRunsTotal') * f('roadGames'), f('roadRunsTotal') * f('homeGames'))
        : null,
  };
  for (const pos of Object.keys(cfg.position))
    if (pos !== 'DH')
      metrics[pos + '抑止'] =
        glove && Object.hasOwn(v, 'oa' + pos) ? f('oa' + pos) * cfg.fieldOut : null;
  return metrics;
}

export interface Segment {
  playerId: string;
  clubId: string;
  league: string;
  name: string;
  counts: Counts;
}
const archiveCache = new WeakMap<CareerSeason, Map<Competition, Segment[]>>();
const rebuilt = new WeakMap<CareerSeason, Partial<Record<Competition, Tracking>>>();
export function installTracking(s: CareerSeason, level: Competition, book: Tracking) {
  rebuilt.set(s, { ...rebuilt.get(s), [level]: book });
  archiveCache.delete(s);
}
export function hasTracking(s: CareerSeason, level: Competition) {
  return !!(rebuilt.get(s)?.[level] || s.tracking?.[level]);
}
function annual(c: Career, s: CareerSeason, level: Competition) {
  const cached = archiveCache.get(s)?.get(level);
  if (cached) return cached;
  const view = competitionView(c, level);
  const season =
    view.season.year === s.year ? view.season : view.archives.find((a) => a.year === s.year)!;
  const raw = rebuilt.get(s)?.[level] ?? trackingFor(season, level);
  const track = raw ? reduceTracking(raw, c.clubs) : null;
  const segments: Segment[] = [];
  const leagues = new Map<string, Counts>();
  const boxes = recordIndex(view).seasons.get(s.year)!;
  const ids = new Map(c.clubs.map((t) => [t.clubId, t.leagueId ?? 'all']));
  for (const row of boxes.rows.values()) {
    for (const clubId of row.clubIds) {
      const t = row.byClub?.[clubId] ?? (row.clubIds.length === 1 ? row.totals : undefined);
      if (!t || (!t.batting && !t.pitching && !t.fielding.length)) continue;
      const league = ids.get(clubId)!;
      const x = track?.clubs[clubId]?.['@' + row.playerId];
      const counts = box(t, x, !!track?.complete);
      if (
        !get(counts, 'pa') &&
        !get(counts, 'out') &&
        !get(counts, 'bf') &&
        !t.fielding.length &&
        !get(counts, 'plays')
      )
        continue;
      segments.push({ playerId: row.playerId, clubId, league, name: row.name, counts });
      const total = leagues.get(league) ?? {};
      accumulate(total, counts);
      leagues.set(league, total);
    }
  }
  for (const row of segments) adjust(row.counts, leagues.get(row.league)!);
  const cache = archiveCache.get(s) ?? new Map();
  cache.set(level, segments);
  archiveCache.set(s, cache);
  return segments;
}
export interface AdvancedRow {
  id: string;
  name: string;
  clubs: string[];
  league: string;
  counts: Counts;
  values: Metrics;
}
const tables = new WeakMap<Career, Map<string, AdvancedRow[]>>();
export function clearMetrics(c: Career) {
  tables.delete(c);
}
export function report(
  c: Career,
  period: RecordPeriod,
  level: Competition,
  team = false,
  league = '',
  club = 'all',
) {
  const key = [period, level, team, league, club].join('/');
  const hit = tables.get(c)?.get(key);
  if (hit) return hit;
  const rows = new Map<string, AdvancedRow>();
  const seasons =
    period === 'career'
      ? [...c.archives, c.season]
      : [...c.archives, c.season].filter((s) => s.year === period);
  const names = new Map(c.clubs.map((t) => [t.clubId, t.name]));
  for (const s of seasons) {
    for (const part of annual(c, s, level)) {
      if ((league && part.league !== league) || (club !== 'all' && club !== part.clubId)) continue;
      const id = team ? part.clubId : part.playerId;
      let row = rows.get(id);
      if (!row) {
        row = {
          id,
          name: team ? (names.get(id) ?? id) : part.name,
          counts: {},
          clubs: [],
          league: part.league,
          values: {},
        };
        rows.set(id, row);
      }
      if (row.league !== part.league) row.league = 'mixed';
      if (!row.clubs.includes(part.clubId)) row.clubs.push(part.clubId);
      accumulate(row.counts, part.counts);
    }
    if (team)
      for (const g of confirmedGames(level === 'farm' ? { ...s, games: s.farmGames ?? [] } : s)) {
        const score = g.result!.score;
        for (const home of [true, false]) {
          const counts = rows.get(home ? g.homeClubId : g.awayClubId)?.counts;
          if (!counts) continue;
          add(counts, 'teamGames');
          add(counts, 'rs', home ? score.home : score.away);
          add(counts, 'runsAgainst', home ? score.away : score.home);
          add(counts, home ? 'homeGames' : 'roadGames');
          add(counts, home ? 'homeRunsTotal' : 'roadRunsTotal', score.home + score.away);
        }
      }
  }
  const result = [...rows.values()];
  for (const row of result) row.values = metricsOf(row.counts);
  const cache = tables.get(c) ?? new Map();
  if (cache.size >= 48) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  tables.set(c, cache);
  return result;
}
