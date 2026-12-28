import type { Career, CareerPlayer } from './types.ts';
import { fnv1a32 } from '../world/identity.ts';
export function drawFor(c: Career, key: string) {
  return fnv1a32([c.seed, c.season.year, key].join('/')) / 4294967296;
}
export const countsForeign = (c: Career, p: CareerPlayer) =>
  !!p.foreign && (!p.exemptYear || c.season.year < p.exemptYear);
export function rights(c: Career, p: CareerPlayer) {
  const r = c.market!.rules.fa,
    s = p.service;
  const short =
    p.draft.origin === 'draft' &&
    (p.draft.year ?? 0) >= 2007 &&
    ['university', 'corporate'].includes(p.profile.background);
  const years = s?.exercises ? r.again : short ? r.short : r.domestic;
  const days = s?.days ?? 0;
  return {
    days,
    left: Math.max(0, years * r.days - days),
    overseas: days >= (s?.exercises ? r.again : r.overseas) * r.days,
  };
}
/** 日本シリーズ終了日を基準にする。大会のない旧日程は設定日を使い、土日は宣言期間に含めない。 */
export function winterDates(c: Career) {
  const year = c.season.year;
  const cfg = c.market!.rules.calendar;
  const cursor = new Date(c.season.post?.endedOn ?? year + '-' + cfg.seriesEnd);
  const nextDay = () => {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    return cursor.toISOString().slice(0, 10);
  };
  let remaining = cfg.declarationBusinessDays;
  while (remaining > 0) {
    nextDay();
    if (cursor.getUTCDay() !== 6 && cursor.getUTCDay() !== 0) remaining--;
  }
  const declareBy = cursor.toISOString().slice(0, 10);
  return {
    declareBy,
    notice: nextDay(),
    open: nextDay(),
    close: year + '-' + cfg.settlement,
    renew: year + 1 + '-' + cfg.renewBy,
  };
}

export function registrationDay(c: Career) {
  for (const p of c.players) {
    if (!p.clubId) continue;
    const s = (p.service ??= {
      days: 0,
      thisYear: 0,
      exercises: 0,
      loyalty: drawFor(c, 'loyal/' + p.playerId),
    });
    if (
      c.management!.players[p.playerId]!.level === 'first' &&
      s.thisYear < c.market!.rules.fa.days
    ) {
      s.days++;
      s.thisYear++;
      if (p.foreign && !p.exemptYear && !rights(c, p).left) p.exemptYear = c.season.year + 1;
    }
  }
}
