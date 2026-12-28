import { useState, useMemo } from 'react';
import type { Career, CareerPlayer, CareerSeason } from '../types.ts';
import type { Award } from '../awards.ts';
import { feats, memorial, hallClass, leaders, totals, type Mark } from '../memorial.ts';
import { emptyTotals } from '../records.ts';
import { leagues, table, type League } from '../postseason.ts';
import { playerName, positionLabels } from './format.ts';
import { AnnualDates, TournamentPanel, lg, team } from './TournamentPanel.tsx';
import './annual.css';

const tabs = ['大会表', '年間表彰', 'メモリアル', '歴代順位', '殿堂'] as const;
type Tab = (typeof tabs)[number];
type Props = {
  c: Career;
  busy: boolean;
  advance: (days: number) => void;
  openGame: (id: string) => void;
  openPlayer: (id: string) => void;
  winter: () => void;
};
const name = (c: Career, id: string) => playerName(c.players.find((p) => p.playerId === id)!);
const pos = (v: string) =>
  v === 'OF' ? '外野' : (positionLabels[v as keyof typeof positionLabels] ?? v);
const measure = (x: Mark) =>
  x.kind === '連続無失点'
    ? Math.floor(x.value / 3) + '回' + (x.value % 3 ? ' ' + (x.value % 3) + '/3' : '')
    : x.group === '達成'
      ? '達成'
      : x.value;
function Trophy() {
  return (
    <svg
      width="26"
      height="28"
      viewBox="0 0 32 32"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinejoin="round"
    >
      <path d="M8 7H3q0 11 9 10m12-10h5q0 11-9 10M16 21v6M9 29h14" />
      <path fill="currentColor" d="M8 4h16q0 16-8 17Q8 20 8 4Z" />
      <path d="m16 7 4 5-4 4-4-4Z" fill="#123047" stroke="none" />
    </svg>
  );
}
function AwardPlate({
  c,
  a,
  openPlayer,
}: {
  c: Career;
  a: Award;
  openPlayer: Props['openPlayer'];
}) {
  const p = a.stats.pitching,
    b = a.stats.batting;
  const value = ['打率', '出塁率', '勝率'].includes(a.detail)
    ? a.value.toFixed(3)
    : a.detail === '防御率'
      ? a.value.toFixed(2)
      : Number.isInteger(a.value)
        ? String(a.value)
        : a.value.toFixed(1);
  const title = a.title + (a.position ? '・' + pos(a.position) : '');
  const field = a.stats.fielding.filter(
    (f) =>
      !a.position ||
      pos(f.position) === pos(a.position) ||
      (a.position === 'OF' && ['LF', 'CF', 'RF'].includes(f.position)),
  );
  return (
    <article className="an-medal" data-major={['MVP', '新人王'].includes(a.title)}>
      <header>
        <Trophy />
        {title}
        <small>{lg[a.league]}</small>
      </header>
      <button onClick={() => openPlayer(a.id)} style={{ borderLeftColor: team(c, a.club).color }}>
        <span>
          {name(c, a.id)}
          <small>{team(c, a.club).name}</small>
        </span>
        <strong>
          {value}
          <small>{a.detail.length > 5 ? '評価点' : a.detail}</small>
        </strong>
      </button>
      <details>
        <summary>選考成績</summary>
        <p>
          {a.detail} ／ 球団勝率 {a.winPct.toFixed(3)}（{a.games}試合）
        </p>
        {b && (
          <p>
            {b.plateAppearances}打席　{b.hits}安打　{b.homeRuns}本　{b.runsBattedIn}打点　{b.steals}
            盗塁
          </p>
        )}
        {p && (
          <p>
            {a.stats.pitchingGames}登板　{p.wins}勝 {p.losses}敗　{p.outsRecorded}アウト　
            {p.strikeouts}奪三振　{p.earnedRuns}自責
          </p>
        )}
        {field.map((f) => (
          <p key={f.position}>
            {pos(f.position)}　{f.gamesAtPosition}試合　{f.fieldingOuts}アウト　{f.putouts}刺殺　
            {f.assists}補殺　{f.errors}失策
          </p>
        ))}
      </details>
    </article>
  );
}
function Podium({
  c,
  seasons,
  club,
  league,
  openPlayer,
}: Pick<Props, 'c' | 'openPlayer'> & {
  seasons: CareerSeason[];
  club: string;
  league: League | '';
}) {
  const [mode, setMode] = useState('すべて');
  return (
    <>
      <div className="an-tools">
        {['すべて', 'MVP・新人王', 'タイトル', 'ベストナイン', 'ゴールデングラブ'].map((m) => (
          <button key={m} aria-pressed={m === mode} onClick={() => setMode(m)}>
            {m}
          </button>
        ))}
      </div>
      {seasons.map((s) => {
        const missing =
          !s.awards || club || !['すべて', 'タイトル'].includes(mode)
            ? []
            : leagues
                .filter((l) => !league || league === l)
                .flatMap((l) =>
                  ['首位打者', '最高出塁率', '最優秀防御率', '勝率第一位']
                    .filter((title) => !s.awards!.some((a) => a.league === l && a.title === title))
                    .map((title) => lg[l] + '・' + title),
                );
        const awards = (s.awards ?? []).filter((a) => {
          const category = ['MVP', '新人王'].includes(a.title)
            ? 'MVP・新人王'
            : a.position
              ? a.title
              : 'タイトル';
          return (
            (!club || a.club === club) &&
            (!league || a.league === league) &&
            (mode === 'すべて' || category === mode)
          );
        });
        return (
          <section key={s.year}>
            <h3 className="an-band">
              {s.year}　シーズン表彰 <small>一軍公式戦　／　実績によるゲーム内選考</small>
            </h3>
            {missing.length > 0 && (
              <p className="an-hint">
                該当者なし　{missing.join(' ／ ')}　（打撃は規定打席、防御率は規定投球回、勝率は
                {c.annual!.qualifying.winPctWins}勝以上）
              </p>
            )}
            {!awards.length ? (
              <p className="an-hint">
                {!s.awards
                  ? '日本シリーズ終了後に発表します。'
                  : '指定した条件の受賞者はいません。'}
              </p>
            ) : (
              <div className="an-medals">
                {awards
                  .slice()
                  .sort(
                    (a, b) =>
                      Number(['MVP', '新人王'].includes(b.title)) -
                      Number(['MVP', '新人王'].includes(a.title)),
                  )
                  .map((a, i) => (
                    <AwardPlate key={i} c={c} a={a} openPlayer={openPlayer} />
                  ))}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
const categories = ['シーズン最多', '通算最多', '連続', '1試合', '達成'] as const;
function MemorialTable({
  c,
  seasons,
  club,
  league,
  openGame,
  openPlayer,
}: Pick<Props, 'c' | 'openPlayer' | 'openGame'> & {
  seasons: CareerSeason[];
  club: string;
  league: League | '';
}) {
  const [group, select] = useState<(typeof categories)[number]>('シーズン最多');
  const [kind, setKind] = useState('安打');
  const [size, setSize] = useState(30);
  const [query, search] = useState('');
  const cumulative = group === '通算最多',
    ranked = cumulative || group === 'シーズン最多';
  const marks = useMemo(
    () =>
      ranked
        ? []
        : seasons.flatMap((s) =>
            memorial(c, s).marks.filter(
              (x) =>
                x.group === group &&
                (!club || x.club === club) &&
                (!league || team(c, x.club).leagueId === league),
            ),
          ),
    [c, seasons, group, club, league, ranked],
  );
  const modes = ranked
    ? Object.keys(totals(emptyTotals()))
    : [...new Set(marks.map((x) => x.kind))];
  const active = modes.includes(kind) ? kind : modes[0];
  const rows = useMemo(
    () =>
      ranked
        ? leaders(
            c,
            seasons,
            cumulative,
            active as keyof ReturnType<typeof totals>,
            league || undefined,
            club || undefined,
          ).map((r) => ({
            id: r.id,
            clubs: r.clubIds,
            value: r.value,
            date: cumulative ? '指定期間' : r.year + '年',
            gameId: '',
          }))
        : marks
            .filter((m) => m.kind === active)
            .sort((a, b) => b.value - a.value || b.date.localeCompare(a.date))
            .map((m) => ({
              id: m.id,
              clubs: [m.club],
              value: measure(m),
              date: m.start === m.date ? m.date : m.start + ' ～ ' + m.date,
              gameId: m.gameId,
            })),
    [marks, c, active, seasons, league, club, cumulative, ranked],
  );
  const names = new Map(c.players.map((p) => [p.playerId, playerName(p)]));
  const shown = rows.filter((r) =>
    names.get(r.id)?.replaceAll(' ', '').includes(query.trim().replaceAll(' ', '')),
  );
  return (
    <>
      <div className="an-tools">
        {categories.map((g) => (
          <button
            key={g}
            aria-pressed={group === g}
            onClick={() => {
              select(g);
              setSize(30);
            }}
          >
            {g}
          </button>
        ))}
      </div>
      <div className="an-tools">
        <select
          aria-label="記録種別"
          value={active ?? ''}
          onChange={(e) => setKind(e.target.value)}
        >
          {modes.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <input
          type="search"
          aria-label="記録選手を検索"
          placeholder="選手名で検索"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <small>
          {ranked
            ? '一軍公式戦・選択年度で集計'
            : group === '達成'
              ? '一軍公式戦・達成日順'
              : '一軍公式戦・年度ごとの各球団最高記録（同点含む）'}
          　{shown.length}件
        </small>
      </div>
      {shown.length ? (
        <div className="an-scroll">
          <table>
            <thead>
              <tr>
                <th>選手名</th>
                <th>{active}</th>
                <th>球団</th>
                <th>期間・試合</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, size).map((r, i) => (
                <tr key={i}>
                  <th>
                    <button onClick={() => openPlayer(r.id)}>{names.get(r.id)} ›</button>
                  </th>
                  <td className="an-gold">{r.value}</td>
                  <td>{r.clubs.map((id) => team(c, id).name).join(' ／ ')}</td>
                  <td>
                    {r.gameId ? (
                      <button onClick={() => openGame(r.gameId)}>{r.date} ›</button>
                    ) : (
                      r.date
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length > size && <button onClick={() => setSize(size + 30)}>さらに30件</button>}
        </div>
      ) : (
        <p className="an-hint">条件に該当する記録はありません。</p>
      )}
      <details>
        <summary>記録の起算と対象</summary>
        <p>
          選手IDで年度・移籍をまたいで継続し、達成日時点の球団に表示します。打席のない試合は対象外。四死球だけの日は安打・無安打を継続し、出塁に含めます。勝敗なしと引き分けは連勝・連敗に影響しません。無失点は自責を問わず、責任走者の生還で区切ります。
        </p>
      </details>
    </>
  );
}
export function AnnualScreen(props: Props) {
  const { c, busy, advance, openGame, openPlayer, winter } = props;
  const [tab, setTab] = useState<Tab>('大会表');
  const [period, setPeriod] = useState(String(c.season.year));
  const [league, setLeague] = useState<League | ''>('');
  const [club, setClub] = useState('');
  const all = useMemo(() => [c.season, ...c.archives.slice().reverse()], [c]);
  const chosen = useMemo(
    () => all.filter((s) => !period || s.year === Number(period)),
    [all, period],
  );
  const season = chosen[0] ?? c.season;
  const hall = useMemo(() => (tab === '殿堂' ? hallClass(c) : []), [tab, c]);
  const filter = ['メモリアル', '年間表彰'].includes(tab);
  return (
    <section className="an-main">
      <nav className="an-tabs" aria-label="大会メニュー">
        {tabs.map((label) => (
          <button
            key={label}
            aria-pressed={label === tab}
            onClick={() => {
              setTab(label);
              if (label === 'メモリアル' || label === '歴代順位') setPeriod('');
              if (label === '大会表' && !period) setPeriod(String(c.season.year));
              if (label === 'メモリアル' || label === '歴代順位') setPeriod('');
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab !== '殿堂' && (
        <div className="an-tools">
          <select
            aria-label="大会の年度"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          >
            {tab !== '大会表' && <option value="">全年度</option>}
            {all.map((s) => (
              <option key={s.year} value={s.year}>
                {s.year} 年度
              </option>
            ))}
          </select>
          {filter && (
            <>
              <select
                aria-label="リーグ"
                value={league}
                onChange={(e) => {
                  setLeague(e.target.value as League | '');
                  setClub('');
                }}
              >
                <option value="">両リーグ</option>
                <option value="east">東リーグ</option>
                <option value="west">西リーグ</option>
              </select>
              <select aria-label="球団" value={club} onChange={(e) => setClub(e.target.value)}>
                <option value="">全球団</option>
                {c.clubs
                  .filter((t) => !league || t.leagueId === league)
                  .map((t) => (
                    <option key={t.clubId} value={t.clubId}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </>
          )}
        </div>
      )}
      {tab === '大会表' && (
        <>
          <TournamentPanel
            key={season.year}
            c={c}
            s={season}
            busy={busy}
            advance={advance}
            openGame={openGame}
            openPlayer={openPlayer}
            winter={winter}
          />
          <AnnualDates c={c} s={season} />
        </>
      )}
      {tab === '年間表彰' && (
        <Podium c={c} seasons={chosen} league={league} club={club} openPlayer={openPlayer} />
      )}
      {tab === 'メモリアル' && (
        <MemorialTable
          c={c}
          seasons={chosen}
          league={league}
          club={club}
          openGame={openGame}
          openPlayer={openPlayer}
        />
      )}
      {tab === '歴代順位' &&
        chosen.map((s) => (
          <section key={s.year}>
            <h3 className="an-band">
              {s.year}年度　
              {s.post?.champion ? '日本一　' + team(c, s.post.champion).name : 'シーズン進行中'}
            </h3>
            <div className="an-ranks">
              {(['east', 'west', 'inter'] as const).map((l) => {
                const ranks = l === 'inter' && s.post ? s.post.interleague : table(c, s, l);
                return (
                  <div key={l}>
                    <h3>
                      {l === 'inter' ? '交流戦' : lg[l] + 'リーグ'}
                      {s.post && <small className="an-gold">　優勝　{ranks[0]?.name}</small>}
                    </h3>
                    <table>
                      <thead>
                        <tr>
                          <th>順位</th>
                          <th>球団</th>
                          <th>勝</th>
                          <th>敗</th>
                          <th>分</th>
                          <th>勝率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ranks.map((r, i) => (
                          <tr key={r.clubId}>
                            <td>{i + 1}</td>
                            <th>{r.name}</th>
                            <td>{r.wins}</td>
                            <td>{r.losses}</td>
                            <td>{r.draws}</td>
                            <td>{r.percentage?.toFixed(3) ?? '―'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      {tab === '殿堂' && (
        <>
          <h3 className="an-band">
            野球殿堂　<small>引退時の通算成績・MVP受賞歴</small>
          </h3>
          <p>
            {c.annual!.hall.hits.toLocaleString('ja-JP')}安打 ／ {c.annual!.hall.homeRuns}本塁打 ／{' '}
            {c.annual!.hall.steals}盗塁 ／ {c.annual!.hall.wins}勝 ／{' '}
            {c.annual!.hall.strikeouts.toLocaleString('ja-JP')}奪三振 ／ {c.annual!.hall.saves}
            セーブ ／ セーブ＋ホールド{c.annual!.hall.relief} ／ MVP {c.annual!.hall.mvp}
            回のいずれか
          </p>
          {hall.length ? (
            <div className="an-medals">
              {hall.map((h) => (
                <article key={h.id} className="an-medal">
                  <header>
                    <Trophy />
                    {h.year}年 殿堂入り
                  </header>
                  <button onClick={() => openPlayer(h.id)}>
                    <span>
                      {name(c, h.id)}
                      <small>{h.reasons.join(' ／ ')}</small>
                    </span>
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <p className="an-hint">殿堂入りした選手はまだいません。</p>
          )}
        </>
      )}
    </section>
  );
}

export function PersonalHonors({ c, p }: { c: Career; p: CareerPlayer }) {
  const years = [...c.archives, c.season];
  const history = new Map<string, number[]>();
  const achievements = [];
  for (const s of years) {
    for (const a of s.awards ?? []) {
      if (a.id !== p.playerId) continue;
      const title = a.title + (a.position ? '・' + pos(a.position) : '');
      history.set(title, [...(history.get(title) ?? []), s.year]);
    }
    for (const m of feats(s)) if (m.id === p.playerId) achievements.push(m);
  }
  const hall = p.retiredOn ? hallClass(c).find((h) => h.id === p.playerId) : undefined;
  return (
    <section className="an-personal">
      <h3>
        <Trophy /> 受賞・達成記録 {hall && '／ 殿堂入り'}
      </h3>
      {!history.size && !achievements.length && <p>受賞・達成記録なし</p>}
      {[...history].map(([title, dates]) => (
        <p key={title}>
          <b>
            {title}　{dates.length}回
          </b>
          　{dates.join('・')}年
        </p>
      ))}
      {achievements.map((m) => (
        <p key={m.gameId + m.kind}>
          {m.date}　{m.kind}
        </p>
      ))}
    </section>
  );
}
