// 原記録から検証中に蓄積したカウンタを読む。既存セーブ・アプリには接続しない。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { chart } from './reboot-balance-chart.mjs';
const report = 'reports/reboot-balance-2026-12-29/';
const dir = '.tmp/reboot-qa/balance/';
const load = (file) => JSON.parse(readFileSync(file + '.json', 'utf8'));
const write = (file, data) => writeFileSync(report + file, data);

const seeds = [911, 912, 913];
const base = seeds.flatMap((n) => run('base', n, 1));
const runs = seeds.map((n) => run('calibrated', n, 10));
const long = run('calibrated', 9841, 20);
const all = [...runs.flat(), ...long];
const current = runs.map((a) => a[0]);
const rows = [...base, ...all];
const ref = load(report + 'npb');
const effects = load(dir + 'effects-96');
function run(tag, n, count) {
  const seasons = load(dir + tag + '-' + n);
  assert.equal(seasons.length, count);
  return seasons.map((x, i) => {
    assert.equal(x.year, 2026 + i);
    assert.equal(x.first.t.games, 858);
    assert.equal(x.farm.t.games, 720);
    assert.equal(x.first.t.GS, 1716);
    assert.equal(x.farm.t.GS, 1440);
    assert.ok(x.exit.nextCash.every((n) => Number.isFinite(n) && n >= 0));
    assert.equal(new Set(x.players.map((p) => p.id)).size, x.players.length);
    for (const k of ['first', 'farm']) {
      const { t, score, roles, axes, bases } = x[k];
      const total = (a, fn) => a.reduce((n, v) => n + fn(v), 0);
      assert.equal(
        total(Object.values(roles), (v) => v.games),
        t.RP,
      );
      assert.equal(
        total(Object.entries(score), ([r, n]) => Number(r) * n),
        t.runs,
      );
      for (const unit of ['kmh', 'degrees', 'm'])
        assert.equal(
          total(Object.entries(bases), ([u, n]) => (u.startsWith(unit) ? n : 0)),
          t.balls,
        );
      for (const type of [/^[BS]_/, /^\d-\d$/, /^[a-z]/]) {
        const splits = Object.keys(axes).filter((s) => type.test(s));
        for (const column of ['p', 'plateAppearances', 'atBats', 'hits', 'walks', 'homeRuns'])
          assert.equal(
            total(splits, (s) => axes[s][column] || 0),
            t[column],
            x.year + '/' + k + '/' + type + '/' + column,
          );
      }
      assert.equal(
        total(x.players, (p) => p[k === 'first' ? 'pa' : 'farmPa']),
        t.plateAppearances,
      );
      assert.equal(
        total(x.players, (p) => p[k === 'first' ? 'outs' : 'farmOuts']),
        t.outsRecorded,
      );
    }
    assert.equal(
      x.players.reduce((n, p) => n + p.w, 0),
      x.first.t.games - x.first.t.draw,
    );
    assert.equal(
      x.players.reduce((n, p) => n + p.hr, 0),
      x.first.t.homeRuns,
    );
    assert.equal(
      x.clubs.reduce((n, t) => n + t.roster, 0),
      x.players.length,
    );
    assert.equal(new Set(x.exit.signed.map((p) => p.id)).size, x.exit.signed.length);
    assert.ok(x.clubs.every((t) => t.roster <= 70 && t.roster >= 54));
    return { ...x, tag, n, i: i + 1 };
  });
}
const sum = (a, fn = (v) => v) => a.reduce((t, v) => t + fn(v), 0);
const avg = (a, fn) => (a.length ? sum(a, fn) / a.length : null);
const span = (a, k = 1) =>
  a.length ? fmt(Math.min(...a), k) + '〜' + fmt(Math.max(...a), k) : '—';
const pct = (n, d) => (d ? (100 * n) / d : null);
const fmt = (v, k = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(k));
const quant = (a, f) => [...a].sort((v, w) => v - w)[Math.floor((a.length - 1) * f)];
const out = [];
function table(head, data) {
  out.push(
    '| ' + head.join(' | ') + ' |',
    '|' + head.map((_, i) => (i ? '---:' : '---')).join('|') + '|',
    ...data.map((row) => '| ' + row.join(' | ') + ' |'),
    '',
  );
}
function csv(file, head, data) {
  const enc = (v) =>
    v == null
      ? ''
      : String(typeof v === 'number' ? +v.toFixed(6) : v).replace(/["\r\n,]/g, (ch) =>
          ch === '"' ? '”' : ' ',
        );
  write(
    file + '.csv',
    '\uFEFF' + [head, ...data].map((row) => row.map(enc).join(',')).join('\n') + '\n',
  );
}
function graph(name, title, labels, series, options = {}) {
  write(name + '.svg', chart(title, labels, series, options));
  out.push('![' + title + '](' + name + '.svg)', '');
}
const levels = ['first', 'farm'],
  name = (k) => (k === 'first' ? '一軍' : '二軍');
const cols = [
  'avg',
  'obp',
  'slg',
  'ops',
  'babip',
  'r',
  'h',
  'd',
  'tr',
  'hr',
  'k',
  'bb',
  'hbp',
  'swing',
  'miss',
  'contact',
  'chase',
  'era',
  'whip',
  'fip',
  'steals',
  'sb',
  'dp',
  'err',
  'draw',
  'extra',
  'zero',
  'velo',
  'angle',
  'distance',
  'ground',
  'line',
  'fly',
  'popup',
  'left',
  'leftCenter',
  'center',
  'rightCenter',
  'right',
  'scored2',
  'sp',
  'ip',
];
const labels =
  '打率 出塁率 長打率 OPS BABIP 得点 安打 二塁打 三塁打 本塁打 三振率 四球率 死球率 スイング率 空振り率 コンタクト率 ボール球スイング率 防御率 WHIP FIP 盗塁 盗塁成功率 併殺打 失策 引分率 延長率 無得点率 打球速度km/h 打球角度° 飛距離m ゴロ ライナー フライ ポップ 左 左中 中 右中 右 単打時の二塁走者生還率 先発球数 先発回'.split(
    ' ',
  );
assert.equal(cols.length, labels.length);
function metrics(x, k) {
  const c = avg(
    ref.filter((v) => v.level === k),
    (v) => v.c,
  );
  if (x.level) return { ...x.a, fip: x.a.rawFip + c };
  const { t, a } = x[k],
    g = t.games * 2;
  const m = {
    ...a,
    d: t.doubles / g,
    tr: t.triples / g,
    steals: t.steals / g,
    fip: a.rawFip + c,
    extra: t.extra / t.games,
    zero: t.zero / g,
    scored2: t.scored2 / t.singles2,
  };
  for (const s of cols.slice(30, 39)) m[s] = t[s] / t.balls;
  return m;
}
const ten = runs.map((a) => a.at(-1));
const block = long.slice(-5);
const phases = [base, current, ten, block];
const headers = ['0.9.0 初年', '0.9.1 初年', '10年目', '16〜20年目'];
out.push(
  '# 試作版0.9.1　測定表と分布',
  '',
  '[結論・変更理由・資料・再現方法](README.md) ｜ [年度ごとの実測値](seasons.csv) ｜ [分布](bins.csv) ｜ [球種・コース・カウント](splits.csv)',
  '',
  '初年と10年目は911、912、913の3シードを等重みで平均。16〜20年目は独立シード9841の5シーズン平均。NPB欄は2024〜2026年度それぞれで全チームを合算した最小〜最大。— は同じ定義の比較値がないか対象者なし。率は小数、得点・安打・長打・盗塁・併殺打・失策は1球団1試合。',
  '',
);
for (const k of levels) {
  const npb = ref.filter((x) => x.level === k);
  out.push('## ' + name(k) + 'の試合', '');
  table(
    ['項目', 'NPB 3年', ...headers],
    cols.map((key, i) => {
      const m = (a) => a.map((v) => metrics(v, k)[key]).filter((v) => v != null);
      const places = ['angle', 'velo', 'distance', 'sp', 'ip'].includes(key) ? 2 : 3;
      return [labels[i], span(m(npb), places), ...phases.map((a) => fmt(avg(m(a)), places))];
    }),
  );
  const scores = Array.from({ length: 10 }, (_, i) => i);
  const tally = (x, i) =>
    sum(Object.entries(x[k].score), ([s, n]) => (Math.min(9, +s) === i ? n : 0));
  graph(
    'scores-' + k,
    name(k) + '　1球団1試合の得点分布（%）',
    [...scores.slice(0, -1), '9+'],
    phases.map((a, j) => [
      headers[j],
      scores.map((i) => avg(a, (x) => pct(tally(x, i), 2 * x[k].t.games))),
    ]),
    { floor: 0 },
  );
}
const id = (x) => [x.tag, x.n, x.year];
const key = ['model', 'seed', 'year'];
const levelsOf = (fn) => rows.flatMap((x) => levels.flatMap((k) => fn(x, k)));
const leaders = ['avg', 'hr', 'rbi', 'era', 'w', 'k', 'sv', 'hold', 'apps'];
csv(
  'seasons',
  [
    ...key,
    'level',
    'allGames',
    'leagueGames',
    'PA',
    'pitches',
    ...cols,
    ...leaders.map((v) => 'leader_' + v),
    'single2',
    'scoredFrom2',
    'completeGames',
    'pitcherShutouts',
    'saves',
    'holds',
    'qualifiedERA',
    'seconds_excluding_db',
  ],
  levelsOf((x, k) => {
    const r = x[k],
      m = metrics(x, k);
    return [
      [
        ...id(x),
        k,
        x.games,
        r.t.games,
        r.t.plateAppearances,
        r.t.p,
        ...cols.map((v) => m[v]),
        ...leaders.map((v) => r.top[v]),
        r.t.singles2,
        r.t.scored2,
        r.t.completeGames,
        r.t.shutouts,
        r.t.saves,
        r.t.holds,
        r.top.era != null ? 1 : 0,
        x.seconds,
      ],
    ];
  }),
);
csv(
  'splits',
  [
    ...key,
    'level',
    'axis',
    'value',
    'pitches',
    'swing',
    'miss',
    'PA',
    'AB',
    'H',
    'BB',
    'K',
    'HR',
    'AVG',
    'SLG',
    'swingRate',
    'whiffRate',
  ],
  levelsOf((x, k) =>
    Object.entries(x[k].axes)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([s, v]) => {
        const h = v.hits || 0,
          ab = v.atBats || 0;
        const axis = s.includes('_') ? 'zone' : s.includes('-') ? 'count' : 'pitch';
        return [
          ...id(x),
          k,
          axis,
          axis === 'count' ? 'B' + s[0] + 'S' + s[2] : s,
          v.p,
          v.swing,
          v.miss,
          v.plateAppearances || 0,
          ab,
          h,
          v.walks || 0,
          v.strikeouts || 0,
          v.homeRuns || 0,
          ab ? h / ab : null,
          ab ? (h + (v.doubles || 0) + 2 * (v.triples || 0) + 3 * (v.homeRuns || 0)) / ab : null,
          v.swing / v.p,
          v.miss / v.p,
        ];
      }),
  ),
);
csv(
  'bins',
  [...key, 'level', 'axis', 'lower', 'width', 'frequency'],
  levelsOf((x, k) =>
    ['score', 'bases', 'arms'].flatMap((tag) =>
      Object.entries(x[k][tag]).map(([s, n]) => [
        ...id(x),
        k,
        tag === 'score' ? 'runs' : s.match(/^[a-z]+/)[0],
        Number(s.match(/-?\d+$/)[0]),
        tag === 'bases' ? 10 : 1,
        n,
      ]),
    ),
  ),
);
out.push(
  '## タイトル上位と記録',
  '',
  '両リーグの最高値（防御率は最低値）。各シーズンの首位の分布を示す。NPBは公式リーダーの年度間の幅。最多ホールドはホールドポイントと区別。',
  '',
);
const realTop = [
  '.309〜.316',
  '34〜40',
  '99〜118',
  '1.36〜1.46',
  '14〜16',
  '175〜195',
  '42〜46',
  '—',
  '—',
];
table(
  ['一軍', 'NPB', ...headers, '全50年'],
  leaders
    .map(
      (k, i) =>
        ['首位打者', '本塁打', '打点', '防御率', '勝', '奪三振', 'セーブ', 'ホールド', '登板'][i],
    )
    .map((label, i) => [
      label,
      realTop[i],
      ...[...phases, all].map((a) =>
        span(
          a.map((x) => x.first.top[leaders[i]]).filter((v) => v != null),
          [3, 0, 0, 2][i] ?? 0,
        ),
      ),
    ]),
);
table(
  [
    'シード',
    'MVP',
    '新人王',
    'B9',
    'GG',
    '最長安打',
    '出塁',
    '連勝',
    '連敗',
    '無失点アウト',
    '完全',
    '無安打無得点',
    'サイクル',
    '殿堂累計',
  ],
  [...runs, long].map((a) => [
    a[0].n,
    ...['MVP', '新人王', 'ベストナイン', 'ゴールデングラブ'].map((t) =>
      sum(a, (x) => x.awards.filter((v) => v.title === t).length),
    ),
    ...['連続試合安打', '連続出塁', '連勝', '連敗', '連続無失点'].map((k) =>
      Math.max(...a.map((x) => x.streaks[k] || 0)),
    ),
    ...['完全試合', 'ノーヒットノーラン', 'サイクル安打'].map((k) =>
      sum(a, (x) => x.marks[k] || 0),
    ),
    a.at(-1).hall,
  ]),
);
const totals = (a, k) => {
  const totals = new Map();
  for (const x of a)
    for (const p of x.players) totals.set(p.id, (totals.get(p.id) ?? 0) + (p[k] ?? 0));
  return Math.max(...totals.values());
};
table(
  ['シード', '通算安打', '通算本塁打', '通算勝利', '通算奪三振', '通算セーブ'],
  [...runs, long].map((a) => [a[0].n, ...['hits', 'hr', 'w', 'k', 'sv'].map((k) => totals(a, k))]),
);
out.push(
  '通算はシミュレーション開始から最終シーズンまでの一軍公式戦で選手ごとに合計した最大値。連続記録は各年に記録された最長、無安打無得点と完全は重複しうる。受賞数は実際に選出された延べ人数。',
  '',
);
csv(
  'awards',
  [...key, 'league', 'title', 'playerId', 'value'],
  rows.flatMap((x) => x.awards.map((a) => [...id(x), a.league, a.title, a.id, a.value])),
);
out.push(
  '## 球団・財務・起用',
  '',
  '[球団別の順位・人員](clubs.csv) ｜ [投手の役割](roles.csv) ｜ [年度ごとの移動と資金](management.csv)',
  '',
);
const rank = (x, c) =>
  1 + x.clubs.filter((t) => t.leagueId === c.leagueId && t.percentage > c.percentage).length;
const years = long.map((x) => x.year);
for (const l of ['east', 'west']) {
  const teams = long[0].clubs.filter((c) => c.leagueId === l);
  graph(
    'rank-' + l,
    'シード9841　' + (l === 'east' ? '東' : '西') + 'リーグ順位',
    years,
    teams.map((t) => [
      t.name.slice(0, 7),
      long.map((x) =>
        rank(
          x,
          x.clubs.find((v) => v.clubId === t.clubId),
        ),
      ),
    ]),
    { rank: true, floor: 1, cap: 6, steps: 5 },
  );
}
table(
  ['シード9841', '球団', '最高', '最低', '同率含む首位', '日本一', '平均勝率', '勝率の幅'],
  ['east', 'west'].flatMap((league) =>
    long[0].clubs
      .filter((c) => c.leagueId === league)
      .map((c) => {
        const series = long.map((x) => x.clubs.find((t) => t.clubId === c.clubId));
        const places = series.map((t, i) => rank(long[i], t));
        return [
          league === 'east' ? '東' : '西',
          c.name,
          Math.min(...places),
          Math.max(...places),
          places.filter((v) => v === 1).length,
          long.filter((x) => x.champ === c.clubId).length,
          fmt(
            avg(series, (t) => t.percentage),
            3,
          ),
          span(
            series.map((t) => t.percentage),
            3,
          ),
        ];
      }),
  ),
);
out.push(
  '勝率の高い球団数に1を足した順位で、同勝率は同順位。日本一は日本シリーズの勝者を数えた。',
  '',
);
const positions = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'];
csv(
  'clubs',
  [
    ...key,
    'club',
    'league',
    'rank',
    'winPct',
    'wins',
    'draws',
    'losses',
    'runs',
    'allowed',
    'champion',
    'cashBeforeWinterMan',
    'roster',
    'age',
    'meanAbility',
    ...positions,
  ],
  rows.flatMap((x) =>
    x.clubs.map((c) => {
      const p = x.players.filter((p) => p.club === c.clubId);
      return [
        ...id(x),
        c.name,
        c.leagueId,
        rank(x, c),
        c.percentage,
        c.wins,
        c.draws,
        c.losses,
        c.runsFor,
        c.runsAgainst,
        Number(x.champ === c.clubId),
        c.cash,
        p.length,
        avg(p, (v) => v.age),
        avg(p, (v) => v.ability),
        ...positions.map((k) => p.filter((v) => v.pos === k).length),
      ];
    }),
  ),
);
graph(
  'cash',
  'シード9841　契約・年俸支払い後の所持金（万円）',
  years,
  [
    ['最小', long.map((x) => Math.min(...x.exit.nextCash))],
    ['平均', long.map((x) => avg(x.exit.nextCash))],
    ['最大', long.map((x) => Math.max(...x.exit.nextCash))],
  ],
  { floor: 0 },
);
const money = (x) => [
  Math.min(...x.exit.nextCash),
  avg(x.exit.nextCash),
  Math.max(...x.exit.nextCash),
];
const moves = ['trade', 'fa', 'foreign', 'free'];
csv(
  'management',
  [
    ...key,
    'up',
    'down',
    'injuries',
    'draft',
    'retire',
    'released',
    ...moves,
    'cashMin',
    'cashMean',
    'cashMax',
    'salaryMean',
    'salary90',
    'salaryMax',
    'initial',
    'registered',
    'playerAge',
  ],
  rows.map((x) => {
    const pay = x.players.map((p) => p.salary).filter(Number.isFinite);
    return [
      ...id(x),
      x.promotions,
      x.drops,
      x.injuries,
      x.exit.draft,
      x.exit.retired,
      x.exit.release,
      ...moves.map((k) => x.exit.moves[k] || 0),
      ...money(x),
      avg(pay),
      quant(pay, 0.9),
      pay.length ? Math.max(...pay) : null,
      x.players.filter((p) => p.initial).length,
      x.players.length,
      avg(x.players, (p) => p.age),
    ];
  }),
);
const playerRows = (a) => a.flatMap((x) => x.players);
table(
  [
    '年度',
    '昇格',
    '抹消',
    '負傷',
    '入団',
    '引退',
    '自由契約',
    '交換',
    'FA',
    '海外',
    '再契約',
    '年俸平均',
    '年俸最大',
  ],
  phases.map((a, i) => {
    const salaries = playerRows(a)
      .map((p) => p.salary)
      .filter(Number.isFinite);
    return [
      headers[i],
      ...[
        (x) => x.promotions,
        (x) => x.drops,
        (x) => x.injuries,
        (x) => x.exit.draft,
        (x) => x.exit.retired,
        (x) => x.exit.release,
        ...moves.map((k) => (x) => x.exit.moves[k] || 0),
      ].map((f) => fmt(avg(a, f), 1)),
      fmt(avg(salaries), 1),
      fmt(Math.max(...salaries), 0),
    ];
  }),
);
out.push(
  '人数は12球団の年間延べ人数、トレードは移動選手数。自由契約はドラフト前の放出、再契約は自由契約市場からの契約。昇降格は全日程の日次処理前後に登録区分の変わった延べ人数。年俸はオフ処理前の選手の契約末尾、単位は万円。',
  '',
);
table(
  [
    '時点',
    '初期選手',
    '平均年齢',
    '球団人数',
    '勝率幅',
    '年俸支払後残高（万円）',
    '先発球数',
    '先発回',
    '救援連投率',
    '回跨ぎ率',
  ],
  phases.map((a, i) => {
    const clubs = a.flatMap((x) => x.clubs);
    return [
      headers[i],
      fmt(
        avg(a, (x) => x.players.filter((p) => p.initial).length),
        1,
      ),
      fmt(
        avg(playerRows(a), (p) => p.age),
        1,
      ),
      span(
        clubs.map((c) => c.roster),
        0,
      ),
      span(
        clubs.map((c) => c.percentage),
        3,
      ),
      span(
        a.flatMap((x) => x.exit.nextCash),
        0,
      ),
      fmt(
        avg(a, (x) => x.first.a.sp),
        1,
      ),
      fmt(avg(a, (x) => x.first.a.ip)),
      ...['consecutive', 'multi'].map(
        (k) =>
          fmt(
            avg(a, (x) => pct(x.first.t[k], x.first.t.RP)),
            1,
          ) + '%',
      ),
    ];
  }),
);
table(
  [
    '一軍',
    '中3日以下',
    '中4日',
    '中5日',
    '中6日',
    '中7日以上',
    '代打',
    '代走',
    '守備固め',
    '先発110試合以上',
  ],
  phases.map((a, i) => {
    const gaps = a.flatMap((x) =>
      Object.entries(x.first.arms).map(([g, n]) => [Number(g.slice(3)), n]),
    );
    return [
      headers[i],
      ...[(d) => d < 5, (d) => d === 5, (d) => d === 6, (d) => d === 7, (d) => d >= 8].map(
        (f) =>
          fmt(
            pct(
              sum(gaps, ([d, n]) => (f(d) ? n : 0)),
              sum(gaps, ([, n]) => n),
            ),
            1,
          ) + '%',
      ),
      ...['pinchAppearances', 'pinchRuns', 'defensiveEntries'].map((k) =>
        fmt(
          avg(a, (x) => x.first.t[k] / 12),
          1,
        ),
      ),
      fmt(
        avg(a, (x) => x.players.filter((p) => p.starts >= 110).length / 12),
        1,
      ),
    ];
  }),
);
out.push(
  '先発間隔は同一選手の同じ軍の連続先発間の日付差から1を引いた日数。代打・代走・守備固めと110試合以上の先発野手数は1球団1年平均。連投は前日登板あり、回跨ぎは複数回で投球した救援の割合。',
  '',
);
csv(
  'roles',
  [...key, 'level', 'role', 'games', 'pitches', 'outs', 'consecutive', 'multipleInnings'],
  levelsOf((x, k) =>
    Object.entries(x[k].roles ?? {}).map(([role, v]) => [
      ...id(x),
      k,
      role,
      v.games,
      v.pitches,
      v.outs,
      v.repeated,
      v.spans,
    ]),
  ),
);
const ages = [
  ['〜24歳', (v) => v <= 24],
  ['25〜29歳', (v) => v >= 25 && v <= 29],
  ['30〜34歳', (v) => v >= 30 && v <= 34],
  ['35歳〜', (v) => v >= 35],
];
const byAge = (p, f) => p.filter((v) => f(v.age));
out.push(
  '## 世代交代と成長',
  '',
  '[年齢ごとの集計](ages.csv) ｜ [新人のコホート集計](rookies.csv)',
  '',
);
for (const k of ['pa', 'outs'])
  graph(
    k + '-share',
    'シード9841　一軍' + (k === 'pa' ? '打席' : '投球回') + 'の年齢別割合（%）',
    years,
    ages.map(([title, f]) => [
      title,
      long.map((x) =>
        pct(
          sum(byAge(x.players, f), (v) => v[k]),
          sum(x.players, (v) => v[k]),
        ),
      ),
    ]),
    { floor: 0 },
  );
const agesOf = (x) => [...new Set(x.players.map((p) => p.age))].sort((a, b) => a - b);
csv(
  'ages',
  [
    ...key,
    'age',
    'n',
    'p10',
    'p50',
    'p90',
    'avg',
    'pa',
    'pitchOuts',
    'farmPA',
    'farmPitchOuts',
    'promoted',
    'injured',
    'growth',
    'camp',
  ],
  rows.flatMap((x) =>
    agesOf(x).map((age) => {
      const p = x.players.filter((p) => p.age === age),
        v = p.map((t) => t.ability);
      return [
        ...id(x),
        age,
        v.length,
        ...[0.1, 0.5, 0.9].map((q) => quant(v, q)),
        avg(v),
        ...['pa', 'outs', 'farmPa', 'farmOuts', 'promoted', 'injured'].map((k) =>
          sum(p, (v) => Number(v[k] ?? 0)),
        ),
        ...['growth', 'camp'].map((k) => avg(p.map((v) => v[k]).filter(Number.isFinite))),
      ];
    }),
  ),
);
const ageCurve = Array.from({ length: 21 }, (_, i) => 18 + i);
const late = playerRows(block);
graph(
  'age',
  'シード9841　16〜20年目の年齢別能力分布（22能力の個人平均）',
  ageCurve,
  [0.1, 0.5, 0.9].map((q) => [
    q * 100 + 'パーセンタイル',
    ageCurve.map((age) => {
      const p = late.filter((v) => v.age === age);
      return p.length >= 8
        ? quant(
            p.map((v) => v.ability),
            q,
          )
        : null;
    }),
  ]),
);
const byId = (x) => new Map(x.players.map((p) => [p.id, p]));
const changes = [...runs, long].flatMap((a) =>
  a.slice(1).flatMap((x, i) => {
    const prev = byId(a[i]);
    return x.players.flatMap((p) => {
      const old = prev.get(p.id);
      if (!old?.end || !old.prior || !p.prior) return [];
      return [
        {
          age: old.age,
          change: p.ability - p.growth - old.ability + old.growth,
          groups: p.prior.groups.map((s, j) => s - old.prior.groups[j]),
          pitch: p.prior.pitch === null ? null : p.prior.pitch - old.prior.pitch,
        },
      ];
    });
  }),
);
table(
  ['年齢', '翌春も所属', '身体', '技術', '判断', '球種制球・再現性', '22能力平均'],
  ages.map(([label, f]) => {
    const p = byAge(changes, f);
    return [
      label,
      p.length,
      ...[0, 1, 2].map((j) => fmt(avg(p, (v) => v.groups[j]))),
      fmt(avg(p.map((v) => v.pitch).filter(Number.isFinite))),
      fmt(avg(p, (v) => v.change)),
    ];
  }),
);
out.push(
  '翌春まで追跡できた同一選手の年間差。身体は体力・回復・走力・肩、技術は対右ミート・対右パワー・捕球・送球、判断は守備位置取り・選球眼・リードで代表。球種は投手の全球種の制球・再現性平均。年齢は開幕時。',
  '',
);
const pAll = playerRows(all).filter((p) => p.prior && p.growth != null);
const young = pAll.filter((p) => p.age <= 26);
const cohorts = [
  ['一軍出場', (p) => p.pa + p.outs > 0],
  ['二軍のみ', (p) => !p.pa && !p.outs && p.farmPa + p.farmOuts > 0],
  ['両軍で打席・投球アウトなし', (p) => !p.pa && !p.outs && !p.farmPa && !p.farmOuts],
  ['負傷あり', (p) => p.injured],
  ['負傷記録なし', (p) => !p.injured],
];
for (const [t, fn] of [
  ['才能', (p) => p.prior.talent],
  ['向上心', (p) => p.prior.effort],
  ['成長余地', (p) => p.prior.ceiling - p.ability + p.growth],
]) {
  const vals = young.map(fn);
  const bot = quant(vals, 0.25),
    top = quant(vals, 0.75);
  cohorts.push([t + ' 下位四分位', (p) => fn(p) <= bot], [t + ' 上位四分位', (p) => fn(p) >= top]);
}
table(
  ['26歳以下の選手年', '人数', 'キャンプ', '春以後', 'シーズン内合計'],
  cohorts.map(([t, f]) => {
    const p = young.filter(f);
    return [
      t,
      p.length,
      fmt(
        avg(p, (v) => v.camp),
        3,
      ),
      fmt(
        avg(p, (v) => v.growth - v.camp),
        3,
      ),
      fmt(
        avg(p, (v) => v.growth),
        3,
      ),
    ];
  }),
);
out.push(
  '同じ選手の複数年を含む。四分位の境界は同値を含む。同時に変化する年齢・能力・起用の影響を含む観測差で、練習だけの効果や負傷の因果効果とは区別する。',
  '',
);
const origins = {
  highSchool: '高卒',
  university: '大卒',
  corporate: '社会人',
  independent: '独立',
};
const drafted = [...runs, long].flatMap((a) => {
  const rosters = a.map(byId);
  return a.flatMap((x, i) =>
    x.exit.signed.map((p) => ({
      ...p,
      seed: x.n,
      year: x.year,
      career: rosters.slice(i + 1).map((t) => t.get(p.id)),
    })),
  );
});
const firstYear = (v) => v && (v.pa >= 250 || v.outs >= 180);
const firstIn3 = (p) => p.career.slice(0, 3).findIndex(firstYear) + 1;
const byOrigin = Object.entries(origins);
table(
  [
    '入団経路',
    '契約',
    '入団時',
    '余地',
    '3年観測可',
    '3年内定着',
    '定着年数',
    '初年平均打席／投球回',
  ],
  byOrigin.map(([k, label]) => {
    const a = drafted.filter((p) => p.bg === k);
    const eligible = a.filter((p) => p.career.length >= 3),
      settled = eligible.filter(firstIn3);
    const m = a.map((p) => p.career[0]).filter(Boolean);
    return [
      label,
      a.length,
      fmt(avg(a, (p) => p.ability)),
      fmt(avg(a, (p) => p.cap - p.ability)),
      eligible.length,
      fmt(pct(settled.length, eligible.length), 1) + '%',
      fmt(avg(settled, firstIn3)),
      fmt(
        avg(
          m.filter((p) => p.pos !== 'P'),
          (p) => p.pa,
        ),
        1,
      ) +
        ' ／ ' +
        fmt(
          avg(
            m.filter((p) => p.pos === 'P'),
            (p) => p.outs / 3,
          ),
          1,
        ),
    ];
  }),
);
out.push(
  '定着は入団後3年間に一軍で年250打席または60回に初めて達することと仮定。3年たつ前に退団した選手も分母に含め、シミュレーション終了で3年観察できない人を除く。定着年数は達成者のみ。',
  '',
);
const careerYears = Array.from({ length: 10 }, (_, i) => i + 1);
function cohort(k, i) {
  const eligible = drafted.filter((p) => p.bg === k && p.career.length >= i);
  const active = eligible.filter((p) => p.career[i - 1]);
  const p = active.map((p) => p.career[i - 1]);
  return [
    eligible.length,
    p.length,
    avg(active, (v) => v.career[i - 1].ability - v.ability),
    avg(p, (v) => v.ability),
    sum(p, (v) => v.pa),
    sum(p, (v) => v.outs),
    sum(p, (v) => v.farmPa),
    sum(p, (v) => v.farmOuts),
    p.filter((v) => v.promoted).length,
  ];
}
csv(
  'rookies',
  [
    'background',
    'years',
    'eligible',
    'active',
    'change',
    'ability',
    'pa',
    'outs',
    'farmPA',
    'farmOuts',
    'promoted',
  ],
  byOrigin.flatMap(([k]) => careerYears.map((i) => [k, i, ...cohort(k, i)])),
);
graph(
  'rookies',
  '出身ごとの入団後の成長（所属者の入団時からの22能力平均差）',
  careerYears.map((i) => i + '年'),
  byOrigin.map(([k, label]) => [label, careerYears.map((i) => cohort(k, i)[2])]),
);
out.push(
  '## 何が得点を変えたか',
  '',
  '開幕6カード × 12乱数 × 3シードで各216試合。新版の各要素を一つずつ旧版に戻した比較。試合間の選手成長・疲労更新を止めた共通条件。複数の要因が相互作用するため差分は足し合わせられない。',
  '',
);
const isolation = load(dir + 'isolation');
assert.equal(isolation.length, 8);
table(
  [
    '設定・戻した箇所',
    '打率',
    '四球率',
    '三振率',
    '二塁打',
    '三塁打',
    '本塁打',
    '併殺',
    '失策',
    '単打生還率',
    '得点',
  ],
  isolation.map((x) => [
    x.label,
    ...[
      x.h / x.ab,
      x.bb / x.pa,
      x.k / x.pa,
      x.d / x.n,
      x.tr / x.n,
      x.hr / x.n,
      x.dp / x.n,
      x.err / x.n,
      x.scored / x.second,
      x.runs / x.n,
    ].map((v) => fmt(v, 3)),
  ]),
);
csv(
  'isolation',
  Object.keys(isolation[0]),
  isolation.map((v) => Object.values(v)),
);
out.push(
  '## 能力別対照実験',
  '',
  '[全計測値](effects.csv) ｜ 各欄は低設定 → 高設定。試合一致は得点・安打・投球数等9項目が一致した試合数。打席単位の完全一致を意味しない。',
  '',
);
const names = [
  'ミート右',
  'ミート左',
  'パワー右',
  'パワー左',
  '選球眼',
  'バント',
  '走力',
  '盗塁',
  '走塁',
  '守備範囲',
  '捕球',
  '肩',
  '送球',
  '位置取り',
  'リード',
  '捕手ブロック',
  'フレーミング',
  '体力',
  '回復',
  '怪我耐性',
  'クイック',
  '牽制',
  '制球',
  '再現性',
  '球速',
  '回転数',
  '適性',
  '習熟度',
];
const axes = [
  ['avg', 'contact'],
  ['avg', 'contact'],
  ['hr', 'slg'],
  ['hr', 'slg'],
  ['bb', 'chase'],
  ['avg', 'slg'],
  ['range', 'avg'],
  ['sb', 'attempt'],
  ['runs', 'avg'],
  ['range', 'avg'],
  ['errors', 'avg'],
  ['time', 'xbh'],
  ['time', 'avg'],
  ['shortRating', 'avg'],
  ['catchRating', 'avg'],
  ['catchRating', 'avg'],
  ['catchRating', 'avg'],
  ['limit', 'avg'],
  ['recovery', 'avg'],
  ['injuries', 'avg'],
  ['sb', 'armRating'],
  ['armRating', 'sb'],
  ['location', 'bb'],
  ['spread', 'miss'],
  ['velocity', 'miss'],
  ['movement', 'miss'],
  ['shortRating', 'range'],
  ['shortRating', 'range'],
];
const metricNames = {
  avg: '打率',
  contact: 'コンタクト',
  hr: '本塁打',
  slg: '長打率',
  bb: '四球率',
  chase: 'ボール振り',
  range: '処理候補率',
  sb: '盗塁成功',
  attempt: '企図',
  runs: '得点',
  errors: '失策',
  time: '処理ms',
  xbh: '長打候補率',
  shortRating: '遊撃評価',
  catchRating: '捕手評価',
  limit: '先発球数枠',
  recovery: '体力純増',
  injuries: '負傷数',
  armRating: '先発評価',
  location: '目標誤差mm',
  spread: '球速偏差',
  miss: '空振り率',
  velocity: '球速',
  movement: '変化mm',
};
const order = [
  'batting.contactVsRight',
  'batting.contactVsLeft',
  'batting.powerVsRight',
  'batting.powerVsLeft',
  'batting.plateDiscipline',
  'batting.bunting',
  'running.speed',
  'running.stealing',
  'running.baserunning',
  'fielding.range',
  'fielding.catching',
  'fielding.armStrength',
  'fielding.throwing',
  'fielding.positioning',
  'catching.gameCalling',
  'catching.blocking',
  'catching.framing',
  'physical.stamina',
  'physical.recovery',
  'physical.injuryResistance',
  'pitching.quickDelivery',
  'pitching.pickoff',
  'control',
  'repeatability',
  'velocity',
  'spin',
  'aptitude',
  'familiarity',
];
assert.deepEqual(new Set(Object.keys(effects)), new Set(order));
const effectCols = [...new Set(Object.values(effects).flatMap((v) => Object.keys(v.low)))]
  .filter((k) => k !== 'gameLines')
  .concat('runs');
table(
  ['変更箇所', '試合一致', '指標1', '低 → 高', '指標2', '低 → 高'],
  order.map((k, i) => {
    const { low, high, equal } = effects[k];
    for (const s of [low, high]) s.runs = sum(s.gameLines, (v) => v[7]);
    return [
      names[i],
      equal + ' / ' + low.trials,
      ...axes[i].flatMap((m) => [
        metricNames[m],
        [low, high].map((t) => fmt(t[m], Number.isInteger(t[m]) ? 0 : 3)).join(' → '),
      ]),
    ];
  }),
);
csv(
  'effects',
  ['variable', 'variant', ...effectCols],
  order.flatMap((k) =>
    ['low', 'high'].map((t) => [k, t, ...effectCols.map((col) => effects[k][t][col])]),
  ),
);
out.push(
  '処理候補率は打球の見込み進塁数が0、長打候補率は2以上の比率。体力純増・負傷数は全員体力65からの別途1日進行。球速偏差は球種の通常球速との平均絶対差（km/h）。球速・回転数を除き対象能力だけを40と80に固定。',
  '',
);

const dev = load(dir + 'development');
out.push(
  '## 同じ初期条件での成長・負傷',
  '',
  '20歳、対象能力55、向上心・才能60、上限まで30、実戦なしを基準に、840人で通常期' +
    dev.days +
    '日分の成長処理を反復。野手は打撃練習時の対右ミート、投手は投球練習時の第一球種制球の平均増加量。年齢・能力を揃えた実験で、実際の試合やキャンプの記録には混ぜていない。',
  '',
);
const scenarios = {
  practice: '練習のみ',
  workload: '毎日負荷1000',
  injured: '60日離脱',
  talentLow: '才能40',
  talentHigh: '才能80',
  effortLow: '向上心40',
  effortHigh: '向上心80',
  limited: '余地0.3',
  advanced: '対象能力80',
};
table(
  ['条件', '対右ミート', '第一球種制球'],
  Object.entries(scenarios).map(([k, label]) => [
    label,
    fmt(dev.rates[k].bat, 3),
    fmt(dev.rates[k].arm, 3),
  ]),
);
table(
  ['疲労', '耐性', '実戦負荷1000の判定回数', '負傷数', '負傷率'],
  dev.injuries.map((x) => [
    x.fatigue / 1000,
    x.resistance / 1000,
    dev.days * dev.n,
    x.events,
    fmt(pct(x.events, dev.days * dev.n), 3) + '%',
  ]),
);
out.push(
  '負傷判定だけを反復するため、前回の離脱状態を各判定前に解除した。実シーズン中の人数は移動・資金の表を参照。',
  '',
);

// 各年度の代表値と分布を両方残す。体制移行期と定常期を切り分ける。
out.push(
  '## 長期推移の照合',
  '',
  '[年度別の世代・起用・移籍・能力](transition.csv) ｜ [計測の対象年とゲーム数](seasons.csv)',
  '',
);
const weights = (p, k, f) => {
  const denom = sum(p, (x) => x[k]);
  return denom ? sum(p, (x) => x[k] * f(x)) / denom : null;
};
const snapshot = (x) => {
  const p = x.players;
  const original = p.filter((v) => v.initial);
  const originalPA = pct(
    sum(original, (v) => v.pa),
    x.first.t.plateAppearances,
  );
  const originalIP = pct(
    sum(original, (v) => v.outs),
    x.first.t.outsRecorded,
  );
  return [
    p.length,
    original.length,
    originalPA,
    originalIP,
    avg(p, (v) => v.ability),
    weights(p, 'pa', (v) => v.power),
    weights(p, 'outs', (v) => v.end.pitch ?? 0),
    avg(p, (v) => v.age),
    avg(x.exit.retirementAges, (v) => v),
    ...['pa', 'outs'].flatMap((k) =>
      ages.map(([, f]) =>
        pct(
          sum(byAge(p, f), (v) => v[k]),
          sum(p, (v) => v[k]),
        ),
      ),
    ),
  ];
};
csv(
  'transition',
  [
    ...key,
    'players',
    'initial',
    'initialPaPct',
    'initialIpPct',
    'ability',
    'powerByPA',
    'pitchSkillByIP',
    'age',
    'retirementAge',
    ...['pa', 'ip'].flatMap((k) => ages.map(([a]) => k + a + 'Pct')),
  ],
  rows.map((x) => [...id(x), ...snapshot(x)]),
);
table(
  [
    'シード',
    '年目',
    '総人数',
    '初期選手',
    '初期打席%',
    '初期投球回%',
    '22能力',
    '打席加重パワー',
    '投球回加重制球等',
    '年齢',
    '引退年齢',
  ],
  all
    .filter((x) => [1, 5, 10, 15, 20].includes(x.i))
    .map((x) => [
      x.n,
      x.i,
      ...snapshot(x)
        .slice(0, 9)
        .map((v, i) => fmt(v, i < 2 ? 0 : 1)),
    ]),
);
out.push(
  'パワーは対右・対左を平均して一軍打席、投手は保有球種の制球と再現性を平均して一軍投球アウトで重み付けした。引退年齢は当季所属し引退予定リストに入った選手の開幕時年齢。',
  '',
);
graph(
  'rates',
  'シード9841　投打の推移（%）',
  years,
  [
    ['打率', long.map((x) => 100 * x.first.a.avg)],
    ['三振率', long.map((x) => 100 * x.first.a.k)],
    ['四球率', long.map((x) => 100 * x.first.a.bb)],
    ['本塁打 / 打席', long.map((x) => pct(x.first.t.homeRuns, x.first.t.plateAppearances))],
  ],
  { floor: 0 },
);
graph('scoring', 'シード9841　1球団1試合あたりの得点', years, [
  ['一軍', long.map((x) => x.first.a.r)],
  ['二軍', long.map((x) => x.farm.a.r)],
]);
const layers = (a) =>
  a.flatMap((x) => x.clubs.map((c) => x.players.filter((p) => p.club === c.clubId)));
table(
  ['主守備', '初年度 人数', '16〜20年 人数', '16〜20年 平均年齢'],
  positions.map((k) => {
    const list = (a) => layers(a).map((v) => v.filter((p) => p.pos === k));
    return [
      k,
      span(
        list(current).map((p) => p.length),
        0,
      ),
      span(
        list(block).map((p) => p.length),
        0,
      ),
      fmt(
        avg(list(block).flat(), (p) => p.age),
        1,
      ),
    ];
  }),
);
out.push('人数は各球団の最小〜最大。DHは主守備がDHとして登録された選手のみ。', '');
const promo = [...runs, long].flatMap((a) =>
  a.slice(1).flatMap((x, i) => {
    const prior = byId(a[i]);
    return x.players.filter((p) => p.promoted && prior.has(p.id)).map((p) => prior.get(p.id));
  }),
);
table(
  ['昇格者の前年度', '延べ人数', '二軍出場あり', '二軍平均打席', '二軍平均投球回'],
  [
    ['野手', (p) => p.pos !== 'P'],
    ['投手', (p) => p.pos === 'P'],
  ].map(([label, f]) => {
    const v = promo.filter(f);
    return [
      label,
      v.length,
      v.filter((p) => p.farmPa || p.farmOuts).length,
      fmt(
        avg(v, (p) => p.farmPa),
        1,
      ),
      fmt(
        avg(v, (p) => p.farmOuts / 3),
        1,
      ),
    ];
  }),
);
out.push(
  '前年末にも所属し、当年に一度以上昇格した選手を年度内で重複除外。二軍の打席か投球アウトで出場の有無を代理する。',
  '',
);

out.push(
  '## 救援の役割と選手層',
  '',
  '一軍の救援登板を、試合開始時の役割で分類。登板数は1球団1年平均、投球数とアウトは1登板平均。',
  '',
);
const roleNames = {
  relief: '中継ぎ',
  longRelief: 'ロング',
  setup: 'セットアップ',
  closer: '抑え',
  other: '役割外',
};
table(
  ['時点', '役割', '登板', '投球数', 'アウト', '連投', '回跨ぎ'],
  phases.flatMap((a, i) =>
    Object.keys(roleNames).flatMap((k) => {
      const usage = a.map((x) => x.first.roles[k]).filter(Boolean);
      const n = sum(usage, (r) => r.games);
      if (!n) return [];
      return [
        [
          headers[i],
          roleNames[k],
          fmt(n / (a.length * 12), 1),
          ...['pitches', 'outs'].map((v) => fmt(sum(usage, (r) => r[v]) / n, 1)),
          ...['repeated', 'spans'].map(
            (v) =>
              fmt(
                pct(
                  sum(usage, (r) => r[v]),
                  n,
                ),
                1,
              ) + '%',
          ),
        ],
      ];
    }),
  ),
);
const veterans = late.filter((p) => p.age >= 35);
const lineup = (v) => v.pa >= 250 || v.outs >= 180;
const turn = late.filter((p) => p.age <= 24);
table(
  ['16〜20年目', '延べ人数', '打席または投球アウトあり', '250打席または60回', '22能力中央値'],
  [
    ['24歳以下', turn],
    ['35歳以上', veterans],
  ].map(([title, p]) => [
    title,
    p.length,
    p.filter((v) => v.pa || v.outs).length,
    p.filter(lineup).length,
    fmt(
      quant(
        p.map((v) => v.ability),
        0.5,
      ),
      1,
    ),
  ]),
);
const tracked = drafted.filter((p) => p.career.length >= 5 && p.career.slice(0, 5).every(Boolean));
const firstFive = (p) => p.career.slice(0, 5);
const fiveGains = (p) => p.career[4].ability - p.ability;
const category = (p) => p.career[0].prior.peak.technique;
const limits = tracked.map(category);
const early = quant(limits, 0.25),
  latePeak = quant(limits, 0.75);
const upside = tracked.map((p) => p.cap - p.ability);
const cutoff = quant(upside, 0.75);
out.push(
  'ドラフト契約後に5年連続で所属した選手だけを対象に、同じ選手の5年目到達時点を比較した。選手ごとの技術ピーク予定年齢で下位・上位四分位、入団時の余地で上位四分位を抽出。選手群は重なり、早期退団者を含まない。',
  '',
);
table(
  ['対象', '人数', '入団時平均', '5年増分 P10', '中央値', 'P90', '5年内に基準到達'],
  [
    ['全体', tracked],
    ['技術ピーク' + early + '歳以下', tracked.filter((p) => category(p) <= early)],
    ['技術ピーク' + latePeak + '歳以上', tracked.filter((p) => category(p) >= latePeak)],
    ['成長余地の上位層', tracked.filter((p) => p.cap - p.ability >= cutoff)],
  ].map(([label, p]) => [
    label,
    p.length,
    fmt(avg(p, (x) => x.ability)),
    ...[0.1, 0.5, 0.9].map((q) => fmt(quant(p.map(fiveGains), q))),
    fmt(pct(p.filter((v) => firstFive(v).some(lineup)).length, p.length), 1) + '%',
  ]),
);
out.push('5年内の基準は一軍で年250打席または60回。上の3年定着率と対象者・観察年数が異なる。', '');

graph(
  'homers',
  'シード9841　本塁打の上位と平均（本）',
  years,
  [
    ['本塁打王', long.map((x) => x.first.top.hr)],
    [
      '年250打席以上平均',
      long.map((x) =>
        avg(
          x.players.filter((p) => p.pa >= 250),
          (p) => p.hr,
        ),
      ),
    ],
  ],
  { floor: 0 },
);

write('tables.md', out.join('\n'));
console.log(
  'regular/farm games',
  sum(all, (x) => x.first.t.games + x.farm.t.games),
  'all games',
  sum(all, (x) => x.games),
  'years',
  all.length,
  'elapsed',
  sum(all, (x) => x.seconds),
);
