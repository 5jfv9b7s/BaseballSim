// 交流戦・日本シリーズの対戦枠で、相手の勝敗も全球団の記録から表示する。
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import { createCareer } from '../src/reboot/career.ts';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const { HomeDashboard } = await server.ssrLoadModule('/src/reboot/ui/HomeDashboard.tsx');
  const c = createCareer('home-opponent', 20261223, 'club-h', 'pennant');
  const s = c.season;
  const club = (id) => c.clubs.find((q) => q.clubId === id);
  const match = s.games.find((g) => club(g.awayClubId).leagueId !== club(g.homeClubId).leagueId);
  assert.ok(match);
  const { homeClubId: home, awayClubId: away } = match;
  s.dayIndex = s.dates.indexOf(match.date);
  assert.ok(s.dayIndex >= 0);
  // 表示用の試験データ。異なる勝敗でホーム・ビジター取り違えも検出する。
  const prior = s.games.find(
    (g) =>
      g.date < match.date &&
      [g.homeClubId, g.awayClubId].includes(home) &&
      ![g.homeClubId, g.awayClubId].includes(away),
  );
  assert.ok(prior);
  const winner = prior.homeClubId === home ? 'home' : 'away';
  prior.result = {
    winner,
    score: winner === 'home' ? { home: 1, away: 0 } : { home: 0, away: 1 },
    batting: [],
    pitching: [],
    fielding: [],
  };
  for (const scene of ['交流戦', '日本シリーズ']) {
    if (scene === '日本シリーズ') s.post = { stage: 'japan', games: [match], series: [] };
    for (const id of [home, away]) {
      c.controlledClubId = id;
      const html = renderToStaticMarkup(
        createElement(HomeDashboard, { c, club: club(id), busy: false, disabled: false }),
      );
      const results = [...html.matchAll(/class="rh-team-record">([^<]+)/g)].map((m) => m[1]);
      assert.deepEqual(results, ['0勝 0敗 0分', '1勝 0敗 0分']);
      console.log(scene, id, results);
    }
  }
} finally {
  await server.close();
}
