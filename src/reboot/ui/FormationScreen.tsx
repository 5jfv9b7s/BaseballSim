import { FormationSkills } from './FormationSkills.tsx';
import { useMemo, useState } from 'react';
import type { CommonAbilityCode } from '../../players/abilities.ts';
import type { Career, CareerClub, RebootCommand } from '../types.ts';
import { battingAverage, era, innings, playerStats } from '../stats.ts';
import {
  playerName,
  playerAge,
  throwingHandLabel,
  battingHandLabel,
  trainingLabels,
} from './format.ts';
import { PlayerPlate, PositionBadge } from './PlayerPlate.tsx';
import {
  AbilityGrid,
  PlayerCondition,
  PlayerInfoTabs,
  type PlayerInfoTab,
} from './PlayerPanels.tsx';
import './player-screens.css';

const dragType = 'application/x-baseball-reboot-player';
const battingCodes: CommonAbilityCode[] = [
  'batting.contactVsRight',
  'batting.contactVsLeft',
  'batting.powerVsRight',
  'batting.powerVsLeft',
  'running.speed',
  'fielding.range',
];
const pitchingCodes: CommonAbilityCode[] = [
  'physical.stamina',
  'physical.recovery',
  'pitching.quickDelivery',
  'pitching.pickoff',
  'fielding.armStrength',
  'fielding.catching',
];

export function FormationScreen({
  c,
  club,
  disabled,
  send,
  onOpenPlayer,
}: {
  c: Career;
  club: CareerClub;
  disabled: boolean;
  send: (command: RebootCommand) => Promise<void>;
  onOpenPlayer: (id: string, tab?: PlayerInfoTab) => void;
}) {
  const [mode, setMode] = useState<'batters' | 'pitchers'>('batters');
  const [selectedId, setSelectedId] = useState(club.lineup[0]!.playerId);
  const [tab, setTab] = useState<PlayerInfoTab>('abilities');
  const [dragged, setDragged] = useState('');
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const roster = useMemo(
    () => c.players.filter((p) => p.clubId === club.clubId && !p.retiredOn),
    [c, club.clubId],
  );
  const players = new Map(roster.map((p) => [p.playerId, p]));
  const batters = roster.filter((p) => !club.pitcherIds.includes(p.playerId));
  const reserves = batters.filter((p) => !club.lineup.some((s) => s.playerId === p.playerId));
  const p = players.get(selectedId) ?? players.get(club.lineup[0]!.playerId)!;
  const slot = club.lineup.findIndex((s) => s.playerId === p.playerId);
  const canEdit = !disabled && c.season.phase === 'regular';
  const stats = useMemo(() => playerStats(c, p.playerId, c.season.year), [c, p.playerId]);
  const date = c.season.dates[c.season.dayIndex] ?? c.season.dates.at(-1)!;
  const isPitcher = club.pitcherIds.includes(p.playerId);
  function changeMode(value: typeof mode) {
    setMode(value);
    setSelectedId(value === 'pitchers' ? club.pitcherIds[0]! : club.lineup[0]!.playerId);
  }
  function endDrag() {
    setDragged('');
    setDropSlot(null);
  }

  return (
    <section className="rf-screen" aria-label="球団編成">
      <div className="rf-toolbar">
        <div className="rp-tabs" role="group" aria-label="編成する役割">
          <button aria-pressed={mode === 'batters'} onClick={() => changeMode('batters')}>
            野手オーダー
          </button>
          <button aria-pressed={mode === 'pitchers'} onClick={() => changeMode('pitchers')}>
            投手オーダー
          </button>
        </div>
        <p>
          <b>{club.name}</b>
          <span>
            所属 {roster.length}人 · 野手 {batters.length}人 · 投手 {club.pitcherIds.length}人
          </span>
        </p>
      </div>
      <div className="rf-board">
        <section
          className="rf-column"
          aria-label={mode === 'batters' ? '一軍オーダー' : '先発ローテーション'}
        >
          <h2>
            {mode === 'batters' ? '一軍オーダー' : '先発ローテーション'}
            <small>
              {mode === 'batters' ? `${club.lineup.length}人` : `${club.pitcherIds.length}人`}
            </small>
          </h2>
          <div className="rf-column-body">
            {mode === 'batters'
              ? club.lineup.map((entry, index) => {
                  const player = players.get(entry.playerId)!;
                  return (
                    <div
                      className="rf-order-row"
                      key={index}
                      data-drop={dropSlot === index}
                      data-player-id={entry.playerId}
                      data-slot={index}
                      onDragOver={(e) => {
                        if (canEdit && dragged) {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          setDropSlot(index);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                          setDropSlot(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const id = e.dataTransfer.getData(dragType);
                        if (
                          canEdit &&
                          id &&
                          id === dragged &&
                          batters.some((v) => v.playerId === id) &&
                          id !== entry.playerId
                        ) {
                          setSelectedId(id);
                          void send({ kind: 'lineup', slot: index, playerId: id });
                        }
                        endDrag();
                      }}
                    >
                      <b className="rf-order-number">{index + 1}</b>
                      <div
                        draggable={canEdit}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(dragType, entry.playerId);
                          e.dataTransfer.effectAllowed = 'move';
                          setDragged(entry.playerId);
                          setSelectedId(entry.playerId);
                        }}
                        onDragEnd={endDrag}
                      >
                        <PlayerPlate
                          p={player}
                          position={entry.position}
                          selected={p.playerId === player.playerId}
                          onSelect={() => setSelectedId(player.playerId)}
                        />
                      </div>
                    </div>
                  );
                })
              : club.pitcherIds.map((id, index) => {
                  const player = players.get(id)!;
                  return (
                    <div className="rf-pitcher-row" key={id}>
                      <span className="rf-order-number">{index + 1}</span>
                      <PlayerPlate
                        p={player}
                        selected={p.playerId === id}
                        onSelect={() => setSelectedId(id)}
                      />
                      <small>
                        {throwingHandLabel(player.throwingHand)}投 · {player.pitches.length}球種 ·
                        疲労 {Math.floor(player.fatigueMilli / 1000)}
                      </small>
                    </div>
                  );
                })}
          </div>
        </section>
        <section className="rf-column" aria-label={mode === 'batters' ? '一軍控え' : '救援'}>
          <h2>
            {mode === 'batters' ? '一軍控え' : '救援'}
            <small>{mode === 'batters' ? `${reserves.length}人` : '工事中'}</small>
          </h2>
          <div className="rf-column-body">
            {mode === 'batters' ? (
              reserves.map((player) => (
                <div
                  className="rf-reserve"
                  key={player.playerId}
                  data-player-id={player.playerId}
                  draggable={canEdit}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(dragType, player.playerId);
                    e.dataTransfer.effectAllowed = 'move';
                    setDragged(player.playerId);
                    setSelectedId(player.playerId);
                  }}
                  onDragEnd={endDrag}
                >
                  <PlayerPlate
                    p={player}
                    selected={p.playerId === player.playerId}
                    onSelect={() => setSelectedId(player.playerId)}
                  />
                </div>
              ))
            ) : (
              <p className="rf-pending">
                ロング・僅差・ビハインド・セットアッパー・抑え・ワンポイントの役割指定は工事中です。
              </p>
            )}
          </div>
        </section>
        <section
          className="rf-column rf-farm"
          aria-label={mode === 'batters' ? '二軍野手' : '二軍投手'}
        >
          <h2>
            {mode === 'batters' ? '二軍野手' : '二軍投手'}
            <small>工事中</small>
          </h2>
          <div className="rf-column-body">
            <p className="rf-pending">二軍名簿・登録変更は工事中です。</p>
          </div>
        </section>
        <section className="rf-selected" aria-label="選択選手情報">
          <div className="rf-selected-heading">
            <PositionBadge position={p.profile.primaryPosition} />
            <div>
              <h2>{playerName(p)}</h2>
              <p>
                {playerAge(p, date)}歳 · {throwingHandLabel(p.throwingHand)}投
                {battingHandLabel(p.battingHand)}打
              </p>
            </div>
          </div>
          <PlayerCondition p={p} />
          <PlayerInfoTabs value={tab} onChange={setTab} />
          <div className="rf-selected-content">
            {tab === 'abilities' && (
              <>
                <FormationSkills p={p} position={club.lineup[slot]?.position} />
                <AbilityGrid p={p} codes={isPitcher ? pitchingCodes : battingCodes} />
                <button className="rp-text-button" onClick={() => onOpenPlayer(p.playerId)}>
                  全22能力・適性・持ち球を見る →
                </button>
              </>
            )}
            {tab === 'stats' && (
              <>
                <h3>{c.season.year}年度 · 一軍公式戦</h3>
                <dl className="rp-facts">
                  {isPitcher ? (
                    <>
                      <div>
                        <dt>防御率</dt>
                        <dd>{era(stats.pitching)}</dd>
                      </div>
                      <div>
                        <dt>投球回</dt>
                        <dd>{innings(stats.pitching)}</dd>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <dt>打率</dt>
                        <dd>{battingAverage(stats.batting)}</dd>
                      </div>
                      <div>
                        <dt>本塁打</dt>
                        <dd>{stats.batting?.homeRuns ?? '—'}</dd>
                      </div>
                      <div>
                        <dt>安打</dt>
                        <dd>{stats.batting?.hits ?? '—'}</dd>
                      </div>
                    </>
                  )}
                </dl>
                <button
                  className="rp-text-button"
                  onClick={() => onOpenPlayer(p.playerId, 'stats')}
                >
                  年度別・通算を開く →
                </button>
              </>
            )}
            {tab === 'development' && (
              <dl className="rp-facts">
                <div>
                  <dt>継続する練習</dt>
                  <dd>{trainingLabels[p.training]}</dd>
                </div>
                <div>
                  <dt>才能</dt>
                  <dd>{Math.floor(p.development.growthProfile.talentMilli / 1000)}</dd>
                </div>
                <div>
                  <dt>向上心</dt>
                  <dd>{Math.floor(p.development.growthProfile.ambitionMilli / 1000)}</dd>
                </div>
                <div>
                  <dt>調子・怪我</dt>
                  <dd className="rp-small-value">モデルは工事中</dd>
                </div>
              </dl>
            )}
          </div>
          {mode === 'batters' && (
            <div className="rf-change">
              <label>
                {slot >= 0 ? `${slot + 1}番の選手を変更` : 'この選手を入れる打順'}
                {slot >= 0 ? (
                  <select
                    aria-label={`${slot + 1}番の選手`}
                    disabled={!canEdit}
                    value={p.playerId}
                    onChange={(e) => {
                      setSelectedId(e.target.value);
                      void send({ kind: 'lineup', slot, playerId: e.target.value });
                    }}
                  >
                    {batters.map((v) => (
                      <option key={v.playerId} value={v.playerId}>
                        {playerName(v)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <select
                    aria-label="控え選手を入れる打順"
                    disabled={!canEdit}
                    value=""
                    onChange={(e) => {
                      if (e.target.value !== '')
                        void send({
                          kind: 'lineup',
                          slot: Number(e.target.value),
                          playerId: p.playerId,
                        });
                    }}
                  >
                    <option value="">打順を選ぶ</option>
                    {club.lineup.map((s, i) => (
                      <option key={i} value={i}>
                        {i + 1}番 · {playerName(players.get(s.playerId)!)}
                      </option>
                    ))}
                  </select>
                )}
              </label>
            </div>
          )}
        </section>
      </div>
      <div className="rf-help">
        <span>
          {mode === 'batters'
            ? '選手を選ぶと右欄に表示。ドラッグ、または右欄の選択で入替。'
            : 'R1は上記の順で日替わり先発。ローテーションの編集は工事中です。'}
        </span>
        <small>
          {mode === 'batters'
            ? 'R1：守備枠は固定。控えは当日のベンチ名簿ではありません。'
            : '当日ベンチ・登板間隔による起用は工事中です。'}
        </small>
        {!canEdit && (
          <small>
            {c.season.phase === 'offseason'
              ? 'オフ期間の編成変更は工事中です。'
              : '処理中・未保存の間は編成を変更できません。'}
          </small>
        )}
      </div>
    </section>
  );
}
