import { netRevenue } from '../balance.ts';
import { previewRegistration } from '../registration.ts';
import { currentDate, selectTeam } from '../management.ts';
import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Career, CareerClub } from '../types.ts';
import { feats } from '../memorial.ts';
import { standings } from '../stats.ts';
import { TeamMark } from './Standings.tsx';
import { money, playerName } from './format.ts';
import { homeLeaders, categories } from './home-data.ts';
import { HomeCardPager, useHomeCardPageSizes } from './HomeCardPaging.tsx';
import { MainMenu, type Route } from './MainMenu.tsx';
import { Crest } from './ClubControls.tsx';
import './home-dashboard.css';

import { budget } from '../transfers.ts';
import { stageName, team as findTeam } from './TournamentPanel.tsx';
import { HomeEvent, HomeTimeline, latestNews, cycleLabels } from './CycleHub.tsx';
import { stage } from '../cycle.ts';

const cards = ['日程・結果', '順位', '収支', '打撃', '投手'];
const dateLabel = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  });

export function HomeDashboard({
  c,
  club,
  disabled,
  busy,
  onNavigate,
  onAdvance,
  onAdvanceTo,
  onNews,
  onOpenGame,
  onOpenPlayer,
}: {
  c: Career;
  club: CareerClub;
  disabled: boolean;
  busy: boolean;
  onNavigate: Route;
  onAdvance: () => void;
  onNews: () => void;
  onAdvanceTo: (days: number) => void;
  onOpenGame: (id: string) => void;
  onOpenPlayer: (id: string) => void;
}) {
  const [card, setCard] = useState(0);
  const sizes = useHomeCardPageSizes();
  const [paging, setPaging] = useState<{ key: string; page: number } | null>(null);
  // 交流戦と日本シリーズでは対戦相手が別リーグにいる。順位とゲーム差だけを自リーグに絞る。
  const allRecords = useMemo(() => standings(c, c.season), [c]);
  const rows = useMemo(
    () => allRecords.filter((r) => !club.leagueId || r.leagueId === club.leagueId),
    [allRecords, club.leagueId],
  );
  const own = rows.find((r) => r.clubId === club.clubId)!;
  const rankOf = (row: typeof own) =>
    row.percentage === null ? null : 1 + rows.findIndex((r) => r.percentage === row.percentage);
  const rank = rankOf(own);
  const post = c.season.post;
  const live = post && !post.champion;
  const lead = rows[0]!;
  const race = lead.clubId === club.clubId ? rows[1]! : lead;
  const gap = Math.abs((race.wins - race.losses - own.wins + own.losses) / 2);
  const phase = stage(c.season);
  const event = phase === 'camp' || phase === 'open' || phase === 'stars';
  const news = latestNews(c);

  const first = event
    ? cycleLabels[phase]
    : post?.champion
      ? findTeam(c, post.champion).name + '　日本一'
      : live
        ? stageName[post.stage]
        : own.games
          ? rank === null
            ? '順位未定'
            : rank === 1 && gap === 0
              ? '同率首位'
              : rank + '位　' + (rank === 1 ? '2位と' : '首位まで') + gap.toFixed(1) + '差'
          : '開幕戦';
  const recent = c.season.awards ?? c.archives.at(-1)?.awards;
  const mvp = recent?.find((a) => a.title === 'MVP' && a.league === club.leagueId);
  const mark = useMemo(() => (c.annual ? feats(c.season).at(-1) : undefined), [c]);
  const games = c.season.games.filter(
    (g) => g.homeClubId === club.clubId || g.awayClubId === club.clubId,
  );
  const date = c.management
    ? currentDate(c)
    : (c.season.dates[c.season.dayIndex] ?? c.season.dates.at(-1)!);
  const today =
    c.season.phase === 'regular'
      ? (live
          ? post.games.filter((g) => [g.homeClubId, g.awayClubId].includes(club.clubId))
          : games
        ).find((g) => g.date === date && !g.result)
      : undefined;
  const projected = useMemo(() => previewRegistration(c), [c]);
  const teams = today
    ? (['away', 'home'] as const).map((side) =>
        c.clubs.find((v) => v.clubId === (side === 'home' ? today.homeClubId : today.awayClubId))!,
      )
    : [];
  const [metric, setMetric] = useState(0);
  const kind = card === 3 ? 'batting' : 'pitching';
  const [code, category] = categories[kind][metric]!;
  const leaders = useMemo(
    () => (card === 3 || card === 4 ? homeLeaders(c, kind, metric) : []),
    [c, card, kind, metric],
  );
  const transactions = c.transactions.filter(
    (t) => t.clubId === club.clubId && t.year === c.season.year,
  );
  const payroll = -transactions
    .filter((t) => t.kind === 'payroll')
    .reduce((n, t) => n + t.amountYen, 0);
  const income = transactions
    .filter((t) => t.kind === 'income')
    .reduce((n, t) => n + t.amountYen, 0);
  const expectedIncome = netRevenue(
    c,
    club,
    c.rules.annualBaseRevenueYen +
      games.filter((g) => g.homeClubId === club.clubId).length * c.rules.homeGameRevenueYen,
  );
  const completed = games.filter((g) => g.result).length;
  const last = games.filter((g) => g.result).at(-1);
  const size = card === 0 ? sizes.schedule : sizes.leaders;
  const total = card === 0 ? games.length : leaders.length;
  const pagingKey = `${c.season.year}/${date}/${card}/${metric}/${size}`;
  const currentIndex = Math.max(
    0,
    games.findIndex((g) => g.date === date),
  );
  const defaultPage = card === 0 ? Math.floor(currentIndex / size) : 0;
  const listPage = Math.min(
    Math.max(0, Math.ceil(total / size) - 1),
    paging?.key === pagingKey ? paging.page : defaultPage,
  );
  const start = listPage * size;
  const setListPage = (page: number) => setPaging({ key: pagingKey, page });
  const moveCard = (delta: number) =>
    setCard((current) => (current + delta + cards.length) % cards.length);

  return (
    <div className="rh-home">
      <div className="rh-mode">
        {c.annual ? (
          <button
            className="an-ticker"
            onClick={() => (news ? onNews() : onNavigate(event ? 'events' : 'annual'))}
          >
            <b>{first}</b>
            <span>
              {news ? (
                '★ ' + news
              ) : event ? (
                '年間行事・成績'
              ) : mark ? (
                <>
                  {mark.kind}　{playerName(c.players.find((p) => p.playerId === mark.id)!)}
                  {mvp && post?.champion
                    ? ' ／ MVP　' + playerName(c.players.find((p) => p.playerId === mvp.id)!)
                    : ''}
                </>
              ) : mvp ? (
                (post?.champion ? 'MVP　' : '昨季MVP　') +
                playerName(c.players.find((p) => p.playerId === mvp.id)!)
              ) : live ? (
                '日本一への道'
              ) : (
                '大会・表彰・メモリアル'
              )}
              　›
            </span>
          </button>
        ) : (
          <span>ペナントレース</span>
        )}
        {c.cycle && (
          <ol className="ux-phases" aria-label="年間の流れ">
            {['キャンプ', 'オープン戦', '公式戦', 'ポストシーズン', 'オフ'].map((label, i) => (
              <li
                key={label}
                aria-current={
                  i ===
                  (c.season.phase === 'offseason'
                    ? 4
                    : live
                      ? 3
                      : phase === 'camp'
                        ? 0
                        : phase === 'open'
                          ? 1
                          : 2)
                    ? 'step'
                    : undefined
                }
              >
                {label}
              </li>
            ))}
          </ol>
        )}
      </div>
      <header className="rh-header">
        <button
          className="rh-date"
          aria-label="日程"
          aria-describedby="schedule-date"
          onClick={() => onNavigate('schedule')}
        >
          <span>
            {c.season.year} <b>日程 ›</b>
          </span>
          <time id="schedule-date" dateTime={date}>
            {dateLabel(date)}
          </time>
        </button>
        <div className="rh-club">
          <TeamMark club={club} />
          <div>
            <h1>
              {club.name}{' '}
              <small className="ux-rank">{rank === null ? '順位未定' : rank + '位'}</small>
            </h1>
            <p>
              <b>{own.wins}</b> 勝 <b>{own.losses}</b> 敗 <b>{own.draws}</b> 分{' '}
              <span>勝率 {own.percentage?.toFixed(3) ?? '—'}</span>
            </p>
          </div>
        </div>
        <div className="rh-progress">
          <div>
            <span>{c.season.phase === 'offseason' ? 'シーズン終了' : 'シーズン進行'}</span>
            <strong>
              {completed}
              <small> / {games.length} 試合</small>
            </strong>
          </div>
          <progress
            aria-label="自球団のシーズン進行"
            value={completed}
            max={Math.max(1, games.length)}
          />
        </div>
      </header>

      <div className="rh-stage">
        <section className="rh-fixture" aria-labelledby="rh-fixture-title">
          <div className="rh-fixture-bar">
            <h2 id="rh-fixture-title">
              {event
                ? cycleLabels[phase]
                : live
                  ? stageName[post.stage]
                  : today
                    ? '今日の試合'
                    : c.season.phase === 'offseason'
                      ? 'オフシーズン'
                      : '今日の予定'}
            </h2>
            <span>
              {live
                ? 'ポストシーズン'
                : today
                  ? `一軍公式戦 / ${c.pennant ? '通常日程' : '短縮日程'}`
                  : `${c.season.year}年度`}
            </span>
          </div>
          {event ? (
            <HomeEvent
              c={c}
              busy={disabled}
              advance={onAdvanceTo}
              next={onAdvance}
              show={() => onNavigate('events')}
            />
          ) : today ? (
            <>
              <div className="rh-versus">
                {teams.map((team, i) => {
                  // 実際の試合と同じ選考。R1保存のみ従来の日替わり順。
                  const starterId =
                    c.management && c.season.phase === 'regular'
                      ? selectTeam(projected, team.clubId, date).starterId
                      : team.pitcherIds[c.season.dayIndex % team.pitcherIds.length];
                  const starter = c.players.find((p) => p.playerId === starterId);
                  const record = allRecords.find((r) => r.clubId === team.clubId);
                  return (
                    <div
                      className="rh-team"
                      key={team.clubId}
                      style={{ '--starter-club': team.color } as CSSProperties}
                    >
                      <span className="rh-side">
                        {i === 0 ? 'ビジター' : 'ホーム'}
                        {team.clubId === club.clubId ? ' / 自球団' : ''}
                      </span>
                      <TeamMark club={team} />
                      <h3>{team.name}</h3>
                      <p className="rh-team-record">
                        {record ? (
                          <>
                            {record.wins}勝 {record.losses}敗 {record.draws}分
                          </>
                        ) : (
                          '—'
                        )}
                      </p>
                      <div className="rh-starter">
                        <small>先発予定</small>
                        {starter ? (
                          <button onClick={() => onOpenPlayer(starter.playerId)}>
                            {playerName(starter)}{' '}
                            <span>{starter.throwingHand === 'R' ? '右投' : '左投'}</span>
                          </button>
                        ) : (
                          <span>未設定</span>
                        )}
                      </div>
                    </div>
                  );
                })}
                <span className="rh-vs" aria-hidden="true">
                  VS
                </span>
              </div>
              <div className="rh-match-meta">
                {today.date}　<span>{teams[1]!.name} 主催</span>
              </div>
              <div className="rh-start">
                <button className="rh-play" disabled={disabled} onClick={onAdvance}>
                  今日の試合へ <span aria-hidden="true">▶</span>
                </button>
                <small>
                  {live ? 'ポストシーズン' : '自動試合 · 一軍'}
                  {(live ? post.games : c.season.games).filter((g) => g.date === date).length}試合
                  {c.season.farmGames &&
                    !live &&
                    ` ／ 二軍${c.season.farmGames.filter((g) => g.date === date).length}試合`}
                </small>
                <button className="rh-edit" onClick={() => onNavigate('lineup')}>
                  オーダーを確認 →
                </button>
              </div>
            </>
          ) : (
            <div className="rh-season-end">
              {post && (
                <button className="rh-edit" onClick={() => onNavigate('annual')}>
                  {live ? 'トーナメント表へ' : '年間表彰・大会結果へ'} ›
                </button>
              )}
              <p className="r-kicker">
                {c.season.phase === 'offseason' ? 'シーズン終了' : '試合なし'}
              </p>
              <h3>
                {post?.champion
                  ? findTeam(c, post.champion).name + '　日本一'
                  : live
                    ? post.games.some((g) => g.date === date)
                      ? '他球団の試合日'
                      : '移動・休養日'
                    : c.season.phase === 'offseason'
                      ? '次のシーズンへ。'
                      : '今日は試合がありません。'}
              </h3>
              <p>
                {live
                  ? post.games
                      .filter((g) => !g.result)
                      .map(
                        (g) =>
                          g.date.slice(5) +
                          '　' +
                          findTeam(c, g.awayClubId).name.slice(0, 2) +
                          ' vs ' +
                          findTeam(c, g.homeClubId).name.slice(0, 2),
                      )
                      .join('　／　')
                  : c.season.phase === 'offseason'
                    ? '契約更新と世代交代を確認しましょう。'
                    : '編成や選手を確認して、次の日程へ。'}
              </p>
              <button className="rh-play" disabled={disabled} onClick={onAdvance}>
                {c.season.phase === 'offseason' ? '来季の準備へ進む' : '次の日へ'}{' '}
                <span aria-hidden="true">▶</span>
              </button>
            </div>
          )}
          <div className="rh-match-footer">
            <span>
              貯金{' '}
              <b>
                {own.wins - own.losses > 0 ? '+' : ''}
                {own.wins - own.losses}
              </b>
            </span>
            {last ? (
              <button disabled={busy || !last.recordRef} onClick={() => onOpenGame(last.gameId)}>
                前の試合 {last.date.slice(5).replace('-', '/')}{' '}
                <b>
                  {last.result!.winner === 'draw'
                    ? '△'
                    : last.result!.winner === (last.homeClubId === club.clubId ? 'home' : 'away')
                      ? '〇'
                      : '✕'}
                </b>{' '}
                →
              </button>
            ) : c.season.calendar && date === c.season.calendar.opening ? (
              <button disabled={busy} onClick={() => onNavigate('events')}>
                オープン戦の結果 ›
              </button>
            ) : (
              <span>開幕戦を待っています</span>
            )}
          </div>
        </section>

        <section className="rh-info" aria-label="球団情報カード">
          <div className="rh-info-heading">
            <h2 id="rh-info-title">{card === 0 && event ? '年間行事' : cards[card]}</h2>
            <span>{String(card + 1).padStart(2, '0')} / 05</span>
          </div>
          <div
            className="rh-info-body"
            role="region"
            aria-labelledby="rh-info-title"
            aria-live="polite"
          >
            <p className="rh-asof">
              {c.season.year}年度・一軍 / {completed ? `${completed}試合終了時点` : '開幕前'}
            </p>
            {card === 0 && event && (
              <HomeTimeline
                c={c}
                busy={disabled}
                advance={onAdvanceTo}
                show={() => onNavigate('events')}
              />
            )}
            {card === 0 && !event && (
              <>
                <div className="rh-schedule">
                  {games.slice(start, start + size).map((g) => {
                    const side = g.homeClubId === club.clubId ? 'home' : 'away';
                    const opponent = c.clubs.find(
                      (v) => v.clubId === (side === 'home' ? g.awayClubId : g.homeClubId),
                    )!;
                    const dayIndex = c.season.dates.indexOf(g.date);
                    const isToday = g.gameId === today?.gameId;
                    return (
                      <button
                        key={g.gameId}
                        data-done={!!g.result}
                        data-today={isToday}
                        disabled={
                          busy ||
                          (g.result ? !g.recordRef : disabled || dayIndex < c.season.dayIndex)
                        }
                        onClick={() =>
                          g.result
                            ? onOpenGame(g.gameId)
                            : onAdvanceTo(dayIndex - c.season.dayIndex + 1)
                        }
                        aria-label={`${dateLabel(g.date)} ${opponent.name} ${g.result ? '結果を見る' : 'この日を含めて進める'}`}
                      >
                        <time dateTime={g.date}>{dateLabel(g.date)}</time>
                        <span>
                          <strong>{opponent.name}</strong>
                          <small>
                            {side === 'home' ? 'ホーム' : 'ビジター'}
                            {isToday ? ' · 今日' : ''}
                          </small>
                        </span>
                        <b className="rh-result">
                          {g.result
                            ? g.result.winner === 'draw'
                              ? '△'
                              : g.result.winner === side
                                ? '〇'
                                : '✕'
                            : '—'}
                        </b>
                      </button>
                    );
                  })}
                </div>
                <HomeCardPager
                  page={listPage}
                  size={size}
                  total={total}
                  label="日程"
                  onPage={setListPage}
                  onOpen={() => onNavigate('schedule')}
                />
              </>
            )}
            {card === 1 && (
              <>
                <div className="rh-table">
                  <table>
                    <caption className="r-sr-only">{c.season.year}年度・一軍順位</caption>
                    <thead>
                      <tr>
                        <th>順位 / 球団</th>
                        <th>勝</th>
                        <th>敗</th>
                        <th>分</th>
                        <th>勝率</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.clubId} data-own={row.clubId === club.clubId}>
                          <th scope="row">
                            <span className="rh-rank">{rankOf(row) ?? '—'}</span>
                            <Crest club={row} />
                            {row.name}
                            {row.clubId === club.clubId && <small> 自</small>}
                          </th>
                          <td>{row.wins}</td>
                          <td>{row.losses}</td>
                          <td>{row.draws}</td>
                          <td>{row.percentage?.toFixed(3) ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button className="rh-more" onClick={() => onNavigate('records')}>
                  成績を開く →
                </button>
              </>
            )}
            {card === 2 && (
              <>
                <div className="rh-cash">
                  <span>球団残高</span>
                  <strong>{money(club.cashYen)}</strong>
                  <small>
                    {c.market
                      ? '補強可能 ' + money(budget(c, club.clubId).available)
                      : '現在の現金'}
                  </small>
                </div>
                <dl className="rh-finances">
                  <div>
                    <dt>
                      当季年俸 <small>支払済み</small>
                    </dt>
                    <dd>{money(payroll)}</dd>
                  </div>
                  <div>
                    <dt>
                      当季収入 <small>入金済み</small>
                    </dt>
                    <dd>{money(income)}</dd>
                  </div>
                  {c.season.phase === 'regular' && (
                    <div>
                      <dt>
                        終了時の収入{' '}
                        <small>{c.balance ? '現在の残高で調整済み' : '未入金・見込み'}</small>
                      </dt>
                      <dd>{money(expectedIncome)}</dd>
                    </div>
                  )}
                </dl>
                <p className="rh-note">
                  {c.market
                    ? '支払済 ' +
                      money(budget(c, club.clubId).paid) +
                      '　来季以降確約 ' +
                      money(budget(c, club.clubId).locked)
                    : '試作の簡易会計。収入はシーズン終了時に一括入金。'}
                </p>
              </>
            )}
            {(card === 3 || card === 4) && (
              <>
                <div className="leader-pick">
                  <button aria-label="前の部門" onClick={() => setMetric((metric + 7) % 8)}>
                    ◀
                  </button>
                  <b>
                    {category}　{metric + 1}/8{' '}
                    <small>
                      {code === 'pct'
                        ? (c.annual?.qualifying.winPctWins ?? 1) + '勝以上'
                        : ['era', 'whip'].includes(code)
                          ? '規定投球回'
                          : ['avg', 'obp', 'slg', 'ops'].includes(code)
                            ? '規定打席'
                            : 'リーグ上位'}
                    </small>
                  </b>
                  <button aria-label="次の部門" onClick={() => setMetric((metric + 1) % 8)}>
                    ▶
                  </button>
                </div>
                {leaders.length ? (
                  <div className="rh-table">
                    <table>
                      <caption className="r-sr-only">
                        {c.season.year}年度 {card === 3 ? '打撃' : '投手'}上位
                      </caption>
                      <thead>
                        <tr>
                          <th>選手</th>
                          <th>{category}</th>
                          <th>{card === 3 ? '打席' : '登板'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {leaders.slice(start, start + size).map((row) => (
                          <tr key={row.playerId} data-own={row.clubId === club.clubId}>
                            <th scope="row">
                              <button onClick={() => onOpenPlayer(row.playerId)}>
                                <Crest club={c.clubs.find((t) => t.clubId === row.clubId)!} />{' '}
                                {row.name}
                              </button>
                            </th>
                            <td>
                              <b>{row.rate}</b>
                            </td>
                            <td>{row.count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rh-empty">
                    <strong>まだ記録がありません</strong>
                    <p>対象者がいません。部門を切り替えられます。</p>
                  </div>
                )}
                <HomeCardPager
                  page={listPage}
                  size={size}
                  total={total}
                  label="年度記録"
                  onPage={setListPage}
                  onOpen={() => onNavigate('records')}
                />
              </>
            )}
          </div>
          <div className="rh-card-controls">
            <button aria-label="前の情報カード" onClick={() => moveCard(-1)}>
              ‹
            </button>
            <div role="group" aria-label="情報カードを選択">
              {cards.map((label, i) => (
                <button key={label} aria-pressed={card === i} onClick={() => setCard(i)}>
                  {label}
                </button>
              ))}
            </div>
            <button aria-label="次の情報カード" onClick={() => moveCard(1)}>
              ›
            </button>
          </div>
        </section>
      </div>

      <MainMenu dock current="home" c={c} go={onNavigate} />
    </div>
  );
}
