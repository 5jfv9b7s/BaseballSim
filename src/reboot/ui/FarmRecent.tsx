import type { Career, CareerPlayer } from '../types.ts';
import { farmLines } from '../farm.ts';

export function FarmRecent({ c, p }: { c: Career; p: CareerPlayer }) {
  const cfg = c.pennant?.config;
  if (cfg?.version !== 'reboot-pennant-v6') return null;
  const r = farmLines(c.season, cfg.farm).recent.get(p.playerId);
  return (
    <section className="rc-recent" aria-label="二軍の直近成績">
      <header>
        <b>二軍 ・ 直近{cfg.farm.recentGames}試合</b>
        <span>{r ? r.games + '試合出場' : '出場なし'}</span>
      </header>
      {r &&
        (p.pitches.length ? (
          <div>
            <span>
              防御率 <strong>{r.outs ? ((27 * r.earned) / r.outs).toFixed(2) : '—'}</strong>
            </span>
            <span>
              {Math.floor(r.outs / 3)}.{r.outs % 3}回
            </span>
            <span>{r.strikeouts}奪三振</span>
            <span>{r.pitches}球</span>
          </div>
        ) : (
          <div>
            <span>
              打率 <strong>{r.ab ? (r.hits / r.ab).toFixed(3).replace(/^0/, '') : '—'}</strong>
            </span>
            <span>{r.pa}打席</span>
            <span>
              {r.ab}打数 {r.hits}安打
            </span>
          </div>
        ))}
    </section>
  );
}
