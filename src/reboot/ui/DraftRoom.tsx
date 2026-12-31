import { AnnouncementBoard } from './AnnouncementBoard.tsx';
import { Personnel, QuickStats } from './Personnel.tsx';
import { currentDate } from '../management.ts';
import { guaranteed } from '../transfers.ts';
import { positionLabels } from './format.ts';
import { useDraftField } from './drafts.ts';
import { ExitStats, lastLevel } from './EventGames.tsx';
import { useEffect, useRef, useState } from 'react';
import type { Career, CareerPlayer } from '../types.ts';
import type { DraftAction } from '../draft-types.ts';
import { canField, retained, playingStrength } from '../draft.ts';
import { ageOn } from '../age.ts';
import { FIELD_POSITIONS } from '../../players/abilities.ts';
import { factorNames } from '../retirement.ts';
import { playerName, money, salaryText, salaryToYen } from './format.ts';
import { ScoutCard, ProspectList } from './DraftPlayers.tsx';
import { DraftResults } from './DraftResults.tsx';
import { PositionBadge } from './PlayerPlate.tsx';
import { TeamMark } from './Standings.tsx';
import './draft.css';

function Depth({ players, year }: { players: CareerPlayer[]; year: number }) {
  const bands = [0, 25, 30, 35];
  return (
    <div className="rd-depth">
      <div className="rd-section">
        <h3>来季の戦力</h3>
        <span>{players.length}人</span>
      </div>
      <table aria-label="ポジション別年齢構成">
        <thead>
          <tr>
            <th>位置</th>
            <th>計</th>
            <th>〜24</th>
            <th>25〜</th>
            <th>30〜</th>
            <th>35〜</th>
          </tr>
        </thead>
        <tbody>
          {[...FIELD_POSITIONS, 'DH' as const].map((pos) => {
            const group = players.filter((p) => p.profile.primaryPosition === pos);
            return (
              <tr key={pos}>
                <th>
                  <PositionBadge position={pos} />
                </th>
                <td>
                  <b>{group.length}</b>
                </td>
                {bands.map((low, i) => {
                  const size = group.filter((p) => {
                    const age = ageOn(p, year + 1 + '-04-01');
                    return age >= low && age < (bands[i + 1] ?? Infinity);
                  }).length;
                  return (
                    <td key={low} data-muted={!size}>
                      {size || '−'}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const stages = {
  departures: '引退・自由契約',
  meeting: '新人指名',
  contracts: '入団交渉',
  ready: '契約更新',
};
type View = 'main' | 'pool' | 'results';
export function DraftRoom({
  c,
  disabled,
  error,
  close,
  act,
  roll,
}: {
  c: Career;
  disabled: boolean;
  error: string;
  close: () => void;
  act: (action: DraftAction) => void;
  roll: (salaries: Record<string, number>) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const d = c.season.draft!,
    own = c.controlledClubId,
    club = c.clubs.find((t) => t.clubId === own)!;
  const roster = c.players.filter((p) => p.clubId === own);
  const cfg = c.draftConfig!,
    limits = cfg.limits;
  const [release, setRelease] = useDraftField(
    'draft.releases',
    d.releases.filter((id) => roster.some((p) => p.playerId === id)),
  );
  const [tab, setTab] = useState<View>('main');
  const [selected, setSelected] = useState(''),
    [compare, setCompare] = useState('');
  const [declined, setDeclined] = useDraftField<string[]>('draft.declined', []);
  const [changes, setChanges] = useDraftField<Record<string, string>>('draft.salaries', {});
  const [ack, setAck] = useState(false);
  const [confirm, setConfirm] = useState<DraftAction | null>(null);
  const meeting = d.stage === 'meeting',
    depart = d.stage === 'departures',
    negotiate = d.stage === 'contracts';
  const ownPicks = d.picks.filter((p) => p.clubId === own);
  const last = d.picks.filter((p) => p.bidders.includes(own)).at(-1);
  const lost = last && last.clubId !== own;
  const locked = new Set(d.picks.map((p) => p.playerId));
  const available = d.pool.filter((p) => !locked.has(p.playerId));
  const target =
    d.pool.find((p) => p.playerId === selected) ??
    available.slice().sort((a, b) => playingStrength(c, b) - playingStrength(c, a))[0] ??
    d.pool[0]!;
  const currentPick = d.picks.find((p) => p.playerId === target.playerId);
  const compared = d.pool.find((p) => p.playerId === compare);
  const players = retained(c, own, release);
  const accepted = ownPicks.filter((p) => p.signed !== false && !declined.includes(p.playerId));
  const additions = accepted.map((p) => d.pool.find((t) => t.playerId === p.playerId)!);
  const payroll = Object.fromEntries(
    players.map((p) => [
      p.playerId,
      changes[p.playerId] ?? salaryText(p.contracts.at(-1)!.salaryYen),
    ]),
  );
  const valid = Object.values(payroll).every((v) => Number.isSafeInteger(salaryToYen(v)));
  const salary = Object.values(payroll).reduce((n, v) => n + salaryToYen(v), 0);
  const rookiePay = additions.reduce((n, q) => n + q.askingYen, 0);
  const left = club.cashYen - salary - rookiePay;
  const room = limits.roster - players.length - additions.length;
  const renewalOnly = accepted.length === 0 && left < 0;
  const orderRound = Math.max(2, d.round);
  const order = orderRound % 2 ? [...d.order].reverse() : d.order;
  const releaseOK = canField(players, limits) && players.length < limits.roster;
  const handle = (action: DraftAction) => {
    setConfirm(null);
    setSelected('');
    setTab('main');
    if (action.kind === 'bid' || action.kind === 'end') act({ ...action, present: true });
    else act(action);
  };
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter((j) => j !== id) : [...ids, id];
  const choose = (id: string) => {
    setSelected(id);
    setConfirm(null);
  };
  const banner = meeting
    ? d.round === 1
      ? d.attempt === 1
        ? '第1巡　同時入札'
        : `第1巡　再入札 ${d.attempt - 1}回目`
      : `第${d.round}巡　自球団の指名`
    : stages[d.stage];
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const name = (id: string) => c.clubs.find((t) => t.clubId === id)!.name;
  const rights = ownPicks.map((p) => d.pool.find((q) => q.playerId === p.playerId)!);
  const chosen = roster.find((p) => p.playerId === selected) ?? roster[0]!;
  const newcomer = rights.find((p) => p.playerId === selected) ?? rights[0];
  const showPool = tab === 'pool' || (meeting && tab === 'main');
  return (
    <dialog
      className="rd-room"
      ref={dialog}
      aria-label="来季の準備・ドラフト"
      onCancel={(e) => {
        e.preventDefault();
        if (confirm) setConfirm(null);
        else if (!disabled) close();
      }}
    >
      {d.presentation ? (
        <>
          <AnnouncementBoard c={c} disabled={disabled} act={act} />
          {error && <p role="alert">{error}</p>}
        </>
      ) : (
        <>
          <header className="rd-head">
            <div>
              <small>{d.year}　／　オフシーズン</small>
              <h1>{banner}</h1>
            </div>
            <ol>
              {(Object.keys(stages) as (keyof typeof stages)[]).map((k, i) => (
                <li key={k} aria-current={d.stage === k ? 'step' : undefined}>
                  <b>0{i + 1}</b> {stages[k]}
                </li>
              ))}
            </ol>
            <button disabled={disabled} onClick={close}>
              閉じる
            </button>
          </header>
          <div className="rd-club">
            <span>
              <TeamMark club={club} />
              <b>{club.name}</b>
            </span>
            <span>
              来季 <b>{players.length + additions.length}</b> / {limits.roster}人　残り{' '}
              {Math.max(0, room)}枠
            </span>
            <span>
              交渉権 <b>{rights.length}</b>人
            </span>
            <span>
              年俸差引後 <b data-short={left < 0}>{valid ? money(left) : '—'}</b>
            </span>
            <div className="rd-tabs">
              <button
                aria-pressed={tab === 'main'}
                onClick={() => {
                  setTab('main');
                  setConfirm(null);
                }}
              >
                {meeting ? '候補・指名' : stages[d.stage]}
              </button>
              {!meeting && (
                <button
                  aria-pressed={tab === 'pool'}
                  onClick={() => {
                    setTab('pool');
                    setConfirm(null);
                  }}
                >
                  候補確認
                </button>
              )}
              <button
                aria-pressed={tab === 'results'}
                onClick={() => {
                  setTab('results');
                  setConfirm(null);
                }}
              >
                全球団の結果
              </button>
            </div>
          </div>
          {tab === 'results' ? (
            <DraftResults
              c={c}
              d={d}
              onProspect={(id) => {
                choose(id);
                setTab(meeting ? 'main' : 'pool');
              }}
            />
          ) : showPool ? (
            <div className="rd-workspace">
              <ProspectList
                c={c}
                d={d}
                select={choose}
                selected={target.playerId}
                locked={locked}
              />
              <ScoutCard p={target} compare={compared} year={d.year} />
              <aside className="rd-side">
                <div className="rd-scroll">
                  {last && (
                    <div className="rd-verdict" data-lost={!!lost} role="status">
                      <small>
                        {last.round}巡目　{last.bidders.length}球団入札
                      </small>
                      <strong>
                        {playerName(d.pool.find((p) => p.playerId === last.playerId)!)}　
                        {lost ? '抽選外れ' : last.bidders.length > 1 ? '当選' : '交渉権獲得'}
                      </strong>
                      {last.bidders.length > 1 && (
                        <span>
                          {last.bidders.map(name).join('・')} ／ 当選 {name(last.clubId)}
                        </span>
                      )}
                    </div>
                  )}
                  <Depth players={[...players, ...additions]} year={d.year} />
                  <div className="rd-section">
                    <h3>自球団の指名</h3>
                    <span>契約前を含む</span>
                  </div>
                  {rights.map((q, i) => (
                    <button
                      className="rd-picked"
                      key={q.playerId}
                      onClick={() => choose(q.playerId)}
                    >
                      {i + 1}位 <PositionBadge position={q.profile.primaryPosition} />{' '}
                      {playerName(q)}
                    </button>
                  ))}
                  {!rights.length && <p>指名済みの選手はいません。</p>}
                  <div className="rd-section">
                    <h3>第{orderRound}巡の指名順</h3>
                  </div>
                  <ol className="rd-order">
                    {order.map((id) => (
                      <li key={id} data-own={id === own}>
                        {name(id)}
                        {d.picks.some((p) => p.round === orderRound && p.clubId === id)
                          ? '　指名済'
                          : d.ended.includes(id)
                            ? '　終了'
                            : ''}
                      </li>
                    ))}
                  </ol>
                </div>
              </aside>
            </div>
          ) : depart ? (
            <section className="rw-exit">
              <div className="rw-summary">
                <b>所属 {roster.length}</b>
                <b>退団予定 {roster.length - players.length}</b>
                <b>残留 {players.length}人</b>
                <b>来季年俸計 {money(salary)}</b>
                {([...FIELD_POSITIONS, 'DH'] as const).map((pos) => (
                  <span key={pos}>
                    {positionLabels[pos]}{' '}
                    {players.filter((p) => p.profile.primaryPosition === pos).length}
                  </span>
                ))}
              </div>
              <Personnel
                c={c}
                items={roster}
                selected={chosen.playerId}
                select={choose}
                flag={(p) =>
                  c.season.retiringIds.includes(p.playerId) || release.includes(p.playerId)
                    ? 'leaving'
                    : ''
                }
                action={(p) => {
                  const id = p.playerId,
                    request = c.season.exitLog?.requests.find((r) => r.playerId === id);
                  if (request?.outcome === 'requested')
                    return (
                      <button
                        disabled={disabled}
                        onClick={() => setConfirm({ kind: 'retain', playerId: id })}
                      >
                        残留交渉
                      </button>
                    );
                  if (c.season.retiringIds.includes(id)) return <b>引退</b>;
                  if (request?.outcome === 'stayed') return <b>残留承諾</b>;
                  if (c.market && guaranteed(p, d.year + 1)) return <small>契約中</small>;
                  return (
                    <label>
                      <input
                        type="checkbox"
                        aria-label={playerName(p) + 'を自由契約'}
                        disabled={disabled}
                        checked={release.includes(id)}
                        onChange={() => {
                          setConfirm(null);
                          setRelease(toggle(release, id));
                        }}
                      />
                      自由契約
                    </label>
                  );
                }}
                detail={
                  <>
                    <QuickStats c={c} p={chosen} />
                    {c.season.exitLog?.requests
                      .filter((r) => r.playerId === chosen.playerId)
                      .map((r) => (
                        <p key={r.playerId}>
                          {factorNames[r.reason]} ／ 負傷 {r.injuredDays}日
                        </p>
                      ))}
                    <ScoutCard
                      p={{
                        ...chosen,
                        style: lastLevel(c, chosen),
                        askingYen: chosen.contracts.at(-1)!.salaryYen,
                      }}
                      year={d.year - 1}
                      asOf={currentDate(c)}
                      market
                    />
                  </>
                }
              />
            </section>
          ) : (
            <div className="rd-workspace rd-roster">
              <section className="rd-list">
                <div className="rd-section">
                  <h3>
                    {depart
                      ? '来季の契約対象'
                      : negotiate
                        ? '交渉権を獲得した選手'
                        : '自球団の契約更新'}
                  </h3>
                  <span>
                    {depart
                      ? '自由契約案は変更可能'
                      : negotiate
                        ? '契約する選手を選択'
                        : '来季年俸を入力'}
                  </span>
                </div>
                <div className="rd-scroll">
                  {negotiate ? (
                    <table>
                      <thead>
                        <tr>
                          <th>契約</th>
                          <th>順位</th>
                          <th>選手</th>
                          <th>特徴</th>
                          <th>希望年俸</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rights.map((q, i) => (
                          <tr key={q.playerId} data-own={!declined.includes(q.playerId)}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={playerName(q) + 'と契約'}
                                checked={!declined.includes(q.playerId)}
                                disabled={disabled}
                                onChange={() => {
                                  setConfirm(null);
                                  setDeclined(toggle(declined, q.playerId));
                                }}
                              />
                            </td>
                            <td>{i + 1}位</td>
                            <th>
                              <button
                                onClick={() => {
                                  choose(q.playerId);
                                }}
                              >
                                <PositionBadge position={q.profile.primaryPosition} />{' '}
                                {playerName(q)} ›
                              </button>
                            </th>
                            <td>{q.style}</td>
                            <td>{money(q.askingYen)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>選手</th>
                          <th>年齢</th>
                          <th>現年俸</th>
                          <th>最終所属・成績</th>
                          <th>{depart ? '退団区分' : '来季年俸（万円）'}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(depart ? roster : players).map((p) => {
                          const id = p.playerId,
                            retiring = c.season.retiringIds.includes(id);
                          return (
                            <tr key={id} data-depart={retiring || release.includes(id)}>
                              <th>
                                <PositionBadge position={p.profile.primaryPosition} />{' '}
                                {playerName(p)}
                              </th>
                              <td>{ageOn(p, d.year + '-11-30')}歳</td>
                              <td>{money(p.contracts.at(-1)!.salaryYen)}</td>
                              <td>
                                <ExitStats c={c} p={p} />
                              </td>
                              <td>
                                <input
                                  value={payroll[id]}
                                  aria-label={playerName(p) + 'の来季年俸'}
                                  inputMode="decimal"
                                  onChange={(e) => {
                                    setChanges({ ...changes, [id]: e.target.value });
                                    setAck(false);
                                  }}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
              <aside className="rd-side">
                <div className="rd-scroll">
                  {negotiate && newcomer && <ScoutCard p={newcomer} year={d.year} />}
                  <Depth players={[...players, ...additions]} year={d.year} />
                  <div className="rd-section">
                    <h3>退団予定</h3>
                    <span>引退と自由契約</span>
                  </div>
                  {roster
                    .filter(
                      (p) =>
                        c.season.retiringIds.includes(p.playerId) || release.includes(p.playerId),
                    )
                    .map((p) => (
                      <p key={p.playerId}>
                        <PositionBadge position={p.profile.primaryPosition} /> {playerName(p)}　
                        {lastLevel(c, p)}
                        {release.includes(p.playerId) ? ' ／ 自由契約' : ' ／ 引退'}
                        {c.season.exitLog?.requests
                          .filter((r) => r.playerId === p.playerId)
                          .map((r) => (
                            <small key={r.playerId}>
                              {' ／ '}
                              {factorNames[r.reason]} ／ 負傷 {r.injuredDays}日
                            </small>
                          ))}
                      </p>
                    ))}
                  <div className="rd-section">
                    <h3>新人の年俸</h3>
                    <b>{money(rookiePay)}</b>
                  </div>
                  {additions.map((q) => (
                    <p key={q.playerId}>
                      <PositionBadge position={q.profile.primaryPosition} /> {playerName(q)}　
                      {money(q.askingYen)}
                    </p>
                  ))}
                </div>
              </aside>
            </div>
          )}
          {error && (
            <div role="alert" className="rd-error">
              {error}
            </div>
          )}
          <footer className="rd-actions">
            {disabled ? (
              <strong role="status">保存中…</strong>
            ) : confirm ? (
              <>
                <strong>
                  {confirm.kind === 'retain'
                    ? playerName(roster.find((p) => p.playerId === confirm.playerId)!) +
                      'に来季の残留を打診しますか？（1回限り）'
                    : confirm.kind === 'auto'
                      ? '残りの自球団指名をCPUに任せますか？'
                      : confirm.kind === 'end'
                        ? '以後の指名を終了しますか？'
                        : confirm.kind === 'begin'
                          ? '自球団の自由契約 ' + release.length + '人を確定しますか？'
                          : confirm.kind === 'contract'
                            ? accepted.length + '人との入団契約を確定しますか？'
                            : playerName(target) + 'を指名しますか？'}
                </strong>
                <button onClick={() => setConfirm(null)}>戻る</button>
                <button className="rd-primary" onClick={() => handle(confirm)}>
                  確定する
                </button>
              </>
            ) : tab !== 'main' ? (
              <button className="rd-primary" onClick={() => setTab('main')}>
                {stages[d.stage]}に戻る
              </button>
            ) : depart ? (
              <>
                <span data-short={!releaseOK}>
                  残留条件　投手{limits.arms}人・野手{limits.bats}人以上、各守備位置
                  {limits.perPosition}
                  人以上、入団枠1以上
                </span>
                <button
                  disabled={!releaseOK}
                  className="rd-primary"
                  onClick={() => setConfirm({ kind: 'begin', releases: release })}
                >
                  ドラフト会議へ
                </button>
              </>
            ) : meeting ? (
              <>
                <span>
                  {currentPick
                    ? name(currentPick.clubId) + 'が交渉権を獲得'
                    : room <= 0
                      ? '契約時に入団枠内で選択'
                      : playerName(target) + '　' + money(target.askingYen)}
                </span>
                <button onClick={() => setCompare(compare ? '' : target.playerId)}>
                  {compare ? '比較解除' : '比較に固定'}
                </button>
                <button onClick={() => setConfirm({ kind: 'auto' })}>自動指名</button>
                {d.round > 1 && (
                  <button onClick={() => setConfirm({ kind: 'end' })}>選択終了</button>
                )}
                <button
                  className="rd-primary"
                  disabled={!!currentPick}
                  onClick={() => setConfirm({ kind: 'bid', playerId: target.playerId })}
                >
                  {d.round === 1 ? '入札する' : '指名する'}
                </button>
              </>
            ) : negotiate ? (
              <>
                <span data-short={room < 0 || left < 0}>
                  {room < 0
                    ? '入団枠を超えています'
                    : left < 0
                      ? renewalOnly
                        ? '次の契約更新で年俸を減額してください'
                        : '年俸予算を超えています'
                      : `契約 ${accepted.length}人　見送り ${rights.length - accepted.length}人`}
                </span>
                <button
                  className="rd-primary"
                  disabled={room < 0 || (left < 0 && !renewalOnly)}
                  onClick={() =>
                    setConfirm({ kind: 'contract', ids: accepted.map((p) => p.playerId) })
                  }
                >
                  入団契約を確定
                </button>
              </>
            ) : (
              <>
                {!valid && (
                  <strong role="alert">来季年俸は万円単位で小数4桁まで入力してください</strong>
                )}
                {left < 0 && <strong role="alert">年俸予算を超えています</strong>}
                <label>
                  <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                  退団・入団・更新条件を確認しました
                </label>
                <button
                  className="rd-primary"
                  disabled={!ack || !valid || left < 0}
                  onClick={() =>
                    roll(
                      Object.fromEntries(
                        Object.entries(payroll).map(([id, v]) => [id, salaryToYen(v)]),
                      ),
                    )
                  }
                >
                  条件を確定して{d.year + 1}年度へ
                </button>
              </>
            )}
          </footer>
        </>
      )}
    </dialog>
  );
}
