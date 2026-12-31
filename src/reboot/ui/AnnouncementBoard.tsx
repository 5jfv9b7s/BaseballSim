import { useEffect, useState } from 'react';
import type { Career } from '../types.ts';
import type { DraftAction, DraftPick, DraftState } from '../draft-types.ts';
import { BACKGROUND_NAMES } from '../../world/player-profile-types.ts';
import { playerName } from './format.ts';
import { PositionBadge } from './PlayerPlate.tsx';
import { TeamMark } from './Standings.tsx';
import { cue } from './sound.ts';
import { useDraftField } from './drafts.ts';

type Announcement = { pick: DraftPick; club: string; phase: 'bid' | 'lot' | 'award' };
export function announcements(d: DraftState) {
  const events: Announcement[] = [];
  const batch = d.picks.slice(d.presentation!.start);
  const emitted = new Set<number>();
  for (const pick of batch) {
    if (pick.round === 1) {
      if (emitted.has(pick.attempt)) continue;
      emitted.add(pick.attempt);
      const bids = batch.filter((q) => q.round === 1 && q.attempt === pick.attempt);
      for (const club of d.order) {
        const item = bids.find((p) => p.bidders.includes(club));
        if (item) events.push({ phase: 'bid', pick: item, club });
      }
      for (const p of bids) {
        if (p.bidders.length > 1) events.push({ phase: 'lot', pick: p, club: p.clubId });
        events.push({ phase: 'award', pick: p, club: p.clubId });
      }
    } else events.push({ phase: 'award', pick, club: pick.clubId });
  }
  return events;
}

export function AnnouncementBoard({
  c,
  disabled,
  act,
}: {
  c: Career;
  disabled: boolean;
  act: (a: DraftAction) => void;
}) {
  const d = c.season.draft!,
    state = d.presentation!,
    own = c.controlledClubId;
  const events = announcements(d);
  const [cursor, setCursor] = useDraftField('draft.cursor.' + state.start, 0);
  const [play, run] = useState(true);
  const index = Math.max(0, Math.min(cursor, events.length - 1));
  const { pick, phase, club } = events[index]!;
  const p = d.pool.find((p) => p.playerId === pick.playerId)!;
  const contested = pick.bidders.length > 1;
  const ticket = phase === 'lot' && pick.bidders.includes(own) && state.ticket === undefined;
  const next = () => (index === events.length - 1 ? act({ kind: 'reveal' }) : setCursor(index + 1));
  useEffect(() => {
    if (!disabled && phase === 'award') cue(club === own ? 'contract' : 'move');
  }, [index]);
  useEffect(() => {
    if (!play || disabled || ticket) return;
    const timer = setTimeout(next, phase === 'award' ? 1250 : 920);
    return () => clearTimeout(timer);
  });
  const visible = events.slice(0, index + 1);
  const completed = [
    ...d.picks.slice(0, state.start),
    ...visible.filter((e) => e.phase === 'award').map((e) => e.pick),
  ];
  const team = (id: string) => c.clubs.find((t) => t.clubId === id)!;
  const skip = () => {
    const i = events.findIndex(
      (e, j) =>
        j >= index &&
        e.phase === 'lot' &&
        e.pick.bidders.includes(own) &&
        state.ticket === undefined,
    );
    if (i < 0) act({ kind: 'reveal' });
    else setCursor(i);
  };
  return (
    <section className="rw-stage">
      <header>
        第{pick.round}巡　
        {pick.round === 1
          ? pick.attempt === 1
            ? '同時入札'
            : '再入札 ' + (pick.attempt - 1) + '回目'
          : pick.round % 2
            ? '折り返し'
            : 'ウェーバー'}
        　{index + 1} / {events.length}
      </header>
      <div className="rw-announcement" aria-live="polite">
        {phase !== 'lot' && (
          <b>
            <TeamMark club={team(club)} />
            {team(club).name}
          </b>
        )}
        <h2>
          <PositionBadge position={p.profile.primaryPosition} />
          {playerName(p)}　<small>{BACKGROUND_NAMES[p.profile.background]}</small>
        </h2>
        {phase === 'bid' ? (
          <strong>指名発表</strong>
        ) : (
          <>
            <div className="rw-bids">
              {pick.bidders.map((id) => (
                <span key={id}>
                  <TeamMark club={team(id)} />
                  {team(id).name.slice(0, 2)}
                  {phase === 'award' && contested && (club === id ? ' 当選' : ' 落選')}
                </span>
              ))}
            </div>
            {phase === 'lot' ? (
              <>
                <strong>{pick.bidders.length}球団競合　抽選</strong>
                {ticket ? (
                  <div className="rw-tickets">
                    {pick.bidders.map((id, i) => (
                      <button
                        disabled={disabled}
                        key={id}
                        onClick={() => {
                          cue('move');
                          act({ kind: 'reveal', ticket: i });
                        }}
                      >
                        くじ {i + 1}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p>
                    {pick.bidders.includes(own)
                      ? '第' + (state.ticket! + 1) + '番のくじを開封'
                      : '開封中'}
                  </p>
                )}
              </>
            ) : (
              <strong>{pick.round === 1 && !contested ? '単独指名　' : ''}交渉権獲得</strong>
            )}
          </>
        )}
      </div>
      <div className="rw-scroller">
        <table>
          <thead>
            <tr>
              <th>球団</th>
              {Array.from({ length: Math.max(1, pick.round) }, (_, i) => (
                <th key={i}>{i + 1}位</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.order.map((id) => (
              <tr key={id} data-current={id === own}>
                <td>
                  <TeamMark club={team(id)} />
                  {team(id).name.slice(0, 2)}
                </td>
                {Array.from({ length: pick.round }, (_, i) => {
                  const won = completed.find((v) => v.clubId === id && v.round === i + 1);
                  const bid =
                    i === 0 &&
                    pick.round === 1 &&
                    visible.find(
                      (v) => v.phase === 'bid' && v.club === id && v.pick.attempt === pick.attempt,
                    );
                  const player = d.pool.find(
                    (q) => q.playerId === (won?.playerId || (bid && bid.pick.playerId)),
                  );
                  return (
                    <td key={i}>
                      {player ? (
                        <>
                          {!won ? '入札 ' : ''}
                          <PositionBadge position={player.profile.primaryPosition} />
                          {playerName(player)}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer>
        <button disabled={disabled} aria-pressed={play} onClick={() => run(!play)}>
          {play ? '一時停止' : '通常進行'}
        </button>
        <button
          disabled={disabled || ticket}
          onClick={() => {
            run(false);
            next();
          }}
        >
          次の指名へ
        </button>
        <button disabled={disabled || ticket} onClick={skip}>
          自球団までスキップ
        </button>
        <button disabled={disabled} onClick={() => act({ kind: 'reveal' })}>
          演出省略
        </button>
      </footer>
    </section>
  );
}
