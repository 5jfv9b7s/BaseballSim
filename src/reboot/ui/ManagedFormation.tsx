import { PhoneOrder, OrderValues, usePhone } from './PhoneOrder.tsx';
import { cue } from './sound.ts';
import { Choices } from './ClubControls.tsx';
import { suggestFormation } from '../suggest-formation.ts';
import { FielderPolicy } from './FielderPanel.tsx';
import { usesSelection } from '../../../config/reboot/pennant.ts';
import { FormationSkills } from './FormationSkills.tsx';
import { RegistrationHistory } from './RegistrationHistory.tsx';
import { previewRegistration } from '../registration.ts';
import { useMemo, useState } from 'react';
import type { Career, CareerClub, FormationDraft } from '../types.ts';
import type { ReliefRole } from '../../game/relief-types.ts';
import { reliefRoleLabels } from '../../game/relief.ts';
import { commitFormation, selectTeam, currentDate, injured } from '../management.ts';
import { playerName, positionLabels } from './format.ts';
import { PlayerPlate } from './PlayerPlate.tsx';
import {
  AbilityGrid,
  PlayerCondition,
  PlayerInfoTabs,
  type PlayerInfoTab,
} from './PlayerPanels.tsx';
import { competitionView } from '../competition.ts';
import { FarmRecent } from './FarmRecent.tsx';
import { battingAverage, era, innings, playerStats } from '../stats.ts';
import './player-screens.css';
import './managed-formation.css';

const dragType = 'application/x-baseball-reboot-player';
export function ManagedFormation({
  modeAtStart,
  c,
  club,
  draft,
  dirty,
  registrationSummary,
  disabled,
  unsaved,
  onChange,
  onReset,
  onApply,
  onSchedule,
  onOpenPlayer,
}: {
  c: Career;
  club: CareerClub;
  modeAtStart?: string;
  draft: FormationDraft;
  dirty: boolean;
  registrationSummary: string;
  disabled: boolean;
  unsaved: boolean;
  onChange: (d: FormationDraft) => void;
  onReset: () => void;
  onApply: () => void;
  onSchedule: () => void;
  onOpenPlayer: (id: string, tab?: PlayerInfoTab) => void;
}) {
  const [mode, setMode] = useState<'batters' | 'pitchers'>(
    modeAtStart === 'pitchers' ? 'pitchers' : 'batters',
  );
  const [selected, setSelected] = useState(
    modeAtStart === 'pitchers' ? draft.rotation[0]! : draft.lineup[0]!.playerId,
  );
  const [tab, setTab] = useState<PlayerInfoTab>('abilities');
  const [filter, setFilter] = useState('全選手');
  const [posFrom, pickPos] = useState<number | null>(null);
  const [dragPos, dragPosition] = useState<number | null>(null);
  const phone = usePhone();
  const [overview, setOverview] = useState(true);
  const compact = phone && overview;
  const [pane, setPane] = useState(0);
  const [swapping, swap] = useState(false);
  const [dragged, setDragged] = useState('');
  const own = c.players.filter((p) => p.clubId === club.clubId && !p.retiredOn);
  const p = own.find((p) => p.playerId === selected) ?? own[0]!;
  const pitcher = club.pitcherIds.includes(p.playerId);
  const slot = draft.lineup.findIndex((s) => s.playerId === p.playerId);
  const fieldPosition = slot >= 0 ? draft.lineup[slot]!.position : p.profile.primaryPosition;
  const fieldSkill = fieldPosition === 'DH' ? null : p.development.positionSkills[fieldPosition];
  const first = new Set(draft.firstIds),
    cfg = c.management!.config;
  const canEdit = !disabled && c.season.phase === 'regular';
  const candidates = own.filter((p) =>
    mode === 'pitchers'
      ? !!p.pitches.length
      : c.flex
        ? compact ||
          filter === '全選手' ||
          (filter === '投手') === (p.profile.primaryPosition === 'P')
        : !p.pitches.length,
  );
  // 登録と役割は別の状態。一軍の役割未設定投手も必ず表示する。
  const rotation = draft.rotation.filter((id) => first.has(id));
  const relief = draft.relief.filter((r) => first.has(r.playerId));
  const unassigned = candidates.filter(
    (v) =>
      first.has(v.playerId) &&
      !draft.rotation.includes(v.playerId) &&
      !draft.relief.some((r) => r.playerId === v.playerId),
  );
  const farm = candidates.filter((p) => !first.has(p.playerId));
  const reserves = candidates.filter(
    (p) => first.has(p.playerId) && !draft.lineup.some((s) => s.playerId === p.playerId),
  );
  const preview = useMemo(() => {
    if (c.season.phase !== 'regular') return { selection: null, error: '' };
    try {
      // 起用見込みは複製した名簿で計算。保存を担当するWorkerには送信しない。
      const projected = previewRegistration(commitFormation(c, draft));
      return { selection: selectTeam(projected, club.clubId, currentDate(c)), error: '' };
    } catch (e) {
      return {
        selection: null,
        error: e instanceof Error ? e.message : '編成を確認してください。',
      };
    }
  }, [c, club.clubId, draft]);
  const stats = useMemo(
    () => (tab === 'stats' ? playerStats(c, p.playerId, c.season.year) : null),
    [c, p.playerId, tab],
  );
  const farmStats = useMemo(
    () =>
      tab === 'stats' && c.season.farmGames
        ? playerStats(competitionView(c, 'farm'), p.playerId, c.season.year)
        : null,
    [c, p.playerId, tab],
  );
  function edit(change: (d: FormationDraft) => void) {
    const d = structuredClone(draft);
    change(d);
    swap(false);
    pickPos(null);
    onChange(d);
  }
  function level(id: string, toFirst: boolean) {
    cue('move');
    const index =
      mode === 'pitchers'
        ? draft.rotation.includes(id)
        : draft.lineup.some((s) => s.playerId === id);
    setPane(toFirst ? (index ? 0 : 1) : 2);
    edit((d) => {
      d.firstIds = d.firstIds.filter((v) => v !== id);
      if (toFirst) d.firstIds.push(id);
    });
  }
  function positionSwap(a: number, b: number) {
    if (a !== b) cue('move');
    if (a !== b)
      edit((d) => {
        const x = d.lineup[a]!,
          y = d.lineup[b]!;
        [x.position, y.position] = [y.position, x.position];
      });
    pickPos(null);
  }
  function exchange(a: string, b: string) {
    if (!canEdit || a === b) return;
    cue('move');
    edit((d) => {
      const swap = (id: string) => (id === a ? b : id === b ? a : id);
      if (first.has(a) !== first.has(b)) d.firstIds = d.firstIds.map(swap);
      if (mode === 'pitchers') {
        d.rotation = d.rotation.map(swap);
        for (const role of d.relief) role.playerId = swap(role.playerId);
      }
      if (mode === 'batters' || first.has(a) !== first.has(b)) {
        for (const slot of d.lineup) slot.playerId = swap(slot.playerId);
      }
    });
    setSelected(a);
  }
  function put(id: string, index: number) {
    cue('move');
    edit((d) => {
      const existing = d.lineup.findIndex((s) => s.playerId === id);
      if (existing >= 0)
        [d.lineup[index], d.lineup[existing]] = [d.lineup[existing]!, d.lineup[index]!];
      else d.lineup[index]!.playerId = id;
    });
    setSelected(id);
  }
  function interaction(id: string, position?: CareerClub['lineup'][number]['position']) {
    const source = p.playerId;
    const choosingTarget = canEdit && swapping && source !== id;
    const hasRole = (candidate: string) =>
      mode === 'pitchers'
        ? rotation.includes(candidate) || relief.some((r) => r.playerId === candidate)
        : draft.lineup.some((s) => s.playerId === candidate);
    const canSwap =
      first.has(source) !== first.has(id) || (first.has(id) && (hasRole(source) || hasRole(id)));
    const selectPlate = () => {
      if (!choosingTarget) {
        swap(false);
        pickPos(null);
        setSelected(id);
      } else if (canSwap) {
        // 打順への配置と、役割・登録の入れ替えはドラッグと同じ処理を使う。
        if (position && first.has(source))
          put(
            source,
            draft.lineup.findIndex((s) => s.playerId === id),
          );
        else exchange(source, id);
      }
    };
    return { choosingTarget, canSwap, selectPlate };
  }
  function plate(id: string, position?: CareerClub['lineup'][number]['position']) {
    const player = own.find((v) => v.playerId === id)!;
    const { choosingTarget, canSwap, selectPlate } = interaction(id, position);
    return (
      <div
        className="ru-player"
        key={id}
        data-player-id={id}
        data-target={(choosingTarget && canSwap) || undefined}
        onDragOver={(e) => {
          if (canEdit && dragged && (!position || !first.has(dragged))) e.preventDefault();
        }}
        onDrop={(e) => {
          if (
            !canEdit ||
            !dragged ||
            e.dataTransfer.getData(dragType) !== dragged ||
            (position && first.has(dragged))
          )
            return;
          e.stopPropagation();
          e.preventDefault();
          exchange(dragged, id);
          setDragged('');
        }}
        draggable={canEdit}
        onDragStart={(e) => {
          e.dataTransfer.setData(dragType, id);
          e.dataTransfer.effectAllowed = 'move';
          swap(false);
          setDragged(id);
          setSelected(id);
        }}
        onDragEnd={() => setDragged('')}
      >
        <PlayerPlate
          p={player}
          position={position}
          selected={p.playerId === id}
          disabled={choosingTarget && !canSwap}
          action={choosingTarget ? 'と交換' : undefined}
          onSelect={selectPlate}
        />
        {phone && <OrderValues player={player} arm={mode === 'pitchers'} />}
        <small>
          {first.has(id) ? '一軍' : '二軍'}
          {injured(c, id) ? ` · 怪我 / ${c.management!.players[id]!.injury!.recoverOn}復帰` : ''} ·
          疲労 {Math.floor(player.fatigueMilli / 1000)} ·{' '}
          {conditionLabel(
            c.management!.players[id]!.condition.conditionMilli,
            c.management!.conditionConfig.stageBoundariesMilli,
          )}
        </small>
      </div>
    );
  }
  const [choosing, choose] = useState(false),
    [issue, warn] = useState('');
  function suggest(both: boolean) {
    try {
      onChange(suggestFormation(c, draft, mode, both));
      warn('');
      choose(false);
    } catch (e) {
      warn(e instanceof Error ? e.message : '編成を確認してください');
    }
  }
  function group(list: typeof own) {
    if (mode === 'pitchers' || !c.flex) return list.map((p) => plate(p.playerId));
    return [false, true].map((arm) => {
      const players = list.filter((p) => (p.profile.primaryPosition === 'P') === arm);
      return players.length ? (
        <div key={String(arm)}>
          <h3 className="roster-divider">
            {arm ? '投手登録' : '野手登録'}　{players.length}人
          </h3>
          {players.map((p) => plate(p.playerId))}
        </div>
      ) : null;
    });
  }
  function target(toFirst: boolean) {
    if (!dragged || first.has(dragged) === toFirst) return null;
    return (
      <div
        className="registration-zone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.stopPropagation();
          dropLevel(e, toFirst);
        }}
      >
        {toFirst ? '＋ 一軍登録' : '↓ 二軍へ'}　<small>交換なし</small>
      </div>
    );
  }
  function dropLevel(e: React.DragEvent, toFirst: boolean) {
    e.preventDefault();
    if (canEdit && dragged && e.dataTransfer.getData(dragType) === dragged) level(dragged, toFirst);
    setDragged('');
  }
  return (
    <section className="rf-screen ru-screen" data-compact={compact} aria-label="球団編成">
      <div className="rf-toolbar">
        <div className="rp-tabs" role="group" aria-label="編成する役割">
          <button
            aria-pressed={mode === 'batters'}
            onClick={() => {
              setMode('batters');
              swap(false);
              setPane(0);
              if (!c.flex && club.pitcherIds.includes(selected))
                setSelected(draft.lineup[0]!.playerId);
            }}
          >
            野手オーダー
          </button>
          <button
            aria-pressed={mode === 'pitchers'}
            onClick={() => {
              setMode('pitchers');
              swap(false);
              setPane(0);
              pickPos(null);
              if (!club.pitcherIds.includes(selected))
                setSelected(rotation[0] ?? club.pitcherIds[0]!);
            }}
          >
            投手オーダー
          </button>
        </div>
        {phone && (
          <button
            className="po-view"
            onClick={() => {
              swap(false);
              pickPos(null);
              setOverview(!overview);
            }}
          >
            {compact ? '詳細表示' : '一覧表示'}
          </button>
        )}
        {compact && (
          <button className="po-view" onClick={onSchedule}>
            日程 ›
          </button>
        )}
        <p>
          <b>{club.name}</b>
          <span>
            所属 {own.length}人 · 一軍 {first.size} / {cfg.firstLimit}人 · 二軍{' '}
            {own.length - first.size}人
          </span>
        </p>
      </div>
      <div className="ru-edit-bar">
        <span aria-live="polite">
          {unsaved
            ? '確定済み・保存待ち（上の保存を再試行）'
            : registrationSummary
              ? `未確定 · ${registrationSummary}（確定時に登録）`
              : dirty
                ? '変更中 · 画面を離れると確定・保存'
                : '保存済みの編成'}
        </span>
        {usesSelection(c.pennant?.config) && (
          <button
            disabled={!canEdit}
            aria-expanded={choosing}
            onClick={() => {
              choose(!choosing);
              warn('');
            }}
          >
            自動編成
          </button>
        )}
        <button
          disabled={!dirty || disabled}
          onClick={() => {
            choose(false);
            warn('');
            swap(false);
            pickPos(null);
            onReset();
          }}
        >
          変更を戻す
        </button>
        <button className="r-primary" disabled={!dirty || !canEdit} onClick={onApply}>
          編成を確定
        </button>
      </div>
      {choosing && (
        <div className="ru-edit-bar">
          <button disabled={!canEdit} onClick={() => suggest(false)}>
            現在の一軍で{mode === 'batters' ? '野手' : '投手'}を編成
          </button>
          <button disabled={!canEdit} onClick={() => suggest(true)}>
            一・二軍登録を含めて全体を編成
          </button>
          <small>確定前は取消可能</small>
          {issue && <strong role="alert">{issue}</strong>}
        </div>
      )}
      {preview.error && !registrationSummary && (
        <p className="ru-validation" role="alert">
          {preview.error}
        </p>
      )}
      {compact ? (
        <PhoneOrder
          key={mode}
          c={c}
          draft={draft}
          own={own}
          selected={p}
          arm={mode === 'pitchers'}
          farm={farm}
          reserves={reserves}
          rotation={rotation}
          unassigned={unassigned}
          canEdit={canEdit}
          swapping={swapping}
          toggleSwap={() => swap(!swapping)}
          action={interaction}
          changeLevel={() => level(p.playerId, !first.has(p.playerId))}
          details={() => {
            setPane(3);
            swap(false);
            setOverview(false);
            requestAnimationFrame(() =>
              document.querySelector('.ru-screen .ux-move')?.scrollIntoView({ block: 'start' }),
            );
          }}
          swapPositions={positionSwap}
          condition={conditionLabel(
            c.management!.players[p.playerId]!.condition.conditionMilli,
            c.management!.conditionConfig.stageBoundariesMilli,
          )}
        />
      ) : (
        <div className="ru-detail-layout">
          {draft.dh && mode === 'batters' && (
            <div className="ru-edit-bar ru-dh">
              <Choices
                label="選手区分"
                value={filter}
                change={setFilter}
                options={[
                  ['全選手', '全選手'],
                  ['野手', '野手'],
                  ['投手', '投手'],
                ]}
              />
              <Choices
                label="DH起用"
                value={draft.dh.mode}
                disabled={!canEdit}
                options={[
                  ['standard', '通常DH'],
                  ['dual', '先発兼DH'],
                  ['none', 'DHなし'],
                ]}
                change={(mode) =>
                  edit((d) => {
                    d.dh = { mode };
                  })
                }
              />
              {draft.dh.mode !== 'none' && (
                <label>
                  DH解除{' '}
                  <select
                    aria-label="DH解除"
                    value={draft.dh.cancelFrom ?? 0}
                    disabled={!canEdit}
                    onChange={(e) =>
                      edit((d) => {
                        if (+e.target.value) d.dh!.cancelFrom = +e.target.value;
                        else delete d.dh!.cancelFrom;
                      })
                    }
                  >
                    <option value="0">しない</option>
                    {Array.from({ length: 11 }, (_, i) => (
                      <option key={i} value={i + 2}>
                        {i + 2}回以降のDH打席
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {preview.selection && (
                <strong>
                  次戦{' '}
                  {preview.selection.dh?.mode === 'none'
                    ? '投手が打席'
                    : preview.selection.dh?.mode === 'dual'
                      ? '先発兼DH'
                      : '通常DH'}{' '}
                  · {draft.lineup.findIndex((s) => s.position === 'DH') + 1}番{' '}
                  {playerName(
                    own.find(
                      (v) =>
                        v.playerId ===
                        preview.selection!.lineup.find((s) => s.position === 'DH')!.playerId,
                    )!,
                  )}
                </strong>
              )}
              {draft.dh.mode !== 'standard' && <small>DH枠は当日の先発に自動交代</small>}
            </div>
          )}
          {draft.tactics && mode === 'batters' && (
            <FielderPolicy
              value={draft.tactics}
              disabled={!canEdit}
              change={(key, value) =>
                edit((d) => {
                  d.tactics![key] = value;
                })
              }
            />
          )}
          <div className="ux-positions" aria-label="主な守備位置別の一軍人数">
            <b>一軍</b>
            {(['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'DH'] as const).map((pos) => (
              <span key={pos}>
                {positionLabels[pos]}{' '}
                <b>
                  {
                    own.filter((v) => first.has(v.playerId) && v.profile.primaryPosition === pos)
                      .length
                  }
                </b>
              </span>
            ))}
            <small>
              上限{cfg.firstLimit}人 · ベンチ{cfg.benchLimit}人 · 再登録{cfg.reentryDays}日
            </small>
          </div>
          {canEdit && (
            <div className="ux-move">
              <b>{playerName(p)}</b>
              <button onClick={() => level(p.playerId, !first.has(p.playerId))}>
                {first.has(p.playerId) ? '二軍へ' : '一軍へ'} <small>交換なし</small>
              </button>
              <div className="touch-pick">
                <button
                  type="button"
                  aria-pressed={swapping}
                  onClick={() => {
                    pickPos(null);
                    swap(!swapping);
                  }}
                >
                  {swapping ? '交換を中止' : '交換'}
                </button>
              </div>
              <div className="ux-jump" role="group" aria-label="編成の表示先">
                {[
                  ...(mode === 'batters' ? ['打順', '控え'] : ['先発', '救援']),
                  '二軍',
                  '情報',
                ].map((label, i) => (
                  <button
                    key={label}
                    aria-pressed={pane === i}
                    onClick={(e) => {
                      const bar = e.currentTarget.closest('.ux-move');
                      setPane(i);
                      requestAnimationFrame(() => bar?.scrollIntoView({ block: 'start' }));
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span role="status">
                {swapping
                  ? '交換する選手を選択'
                  : posFrom !== null
                    ? posFrom + 1 + '番と交換する守備位置を選択'
                    : mode === 'batters'
                      ? '打順番号で選手を配置 · 守備記号を2つ選んで交換'
                      : '交換する選手を選ぶと役割も入れ替わります'}
              </span>
            </div>
          )}
          <div className="rf-board" data-pane={canEdit ? pane : undefined}>
            <section
              className="rf-column"
              aria-label={mode === 'batters' ? '一軍オーダー' : '先発ローテーション'}
            >
              <h2>
                {mode === 'batters' ? '理想オーダー' : '先発ローテーション'}
                <small>{mode === 'batters' ? '9人' : `${rotation.length}人`}</small>
              </h2>
              <div className="rf-column-body">
                {mode === 'batters'
                  ? draft.lineup.map((s, i) => (
                      <div
                        className="rf-order-row"
                        key={i}
                        data-slot={i}
                        data-player-id={s.playerId}
                        onDragOver={(e) => {
                          if (canEdit && dragPos !== null) e.preventDefault();
                          if (
                            canEdit &&
                            dragged &&
                            (!!c.flex || !club.pitcherIds.includes(dragged)) &&
                            first.has(dragged)
                          )
                            e.preventDefault();
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (canEdit && dragPos !== null) {
                            positionSwap(dragPos, i);
                            dragPosition(null);
                            return;
                          }
                          if (
                            canEdit &&
                            dragged === e.dataTransfer.getData(dragType) &&
                            first.has(dragged) &&
                            (!!c.flex || !club.pitcherIds.includes(dragged))
                          )
                            put(dragged, i);
                          setDragged('');
                        }}
                      >
                        <div className="ux-slot">
                          <button
                            aria-label={i + 1 + '番に選択選手を配置'}
                            disabled={!canEdit || s.playerId === p.playerId}
                            onClick={() =>
                              first.has(p.playerId)
                                ? put(p.playerId, i)
                                : exchange(p.playerId, s.playerId)
                            }
                          >
                            {i + 1}
                          </button>
                          <button
                            aria-label={i + 1 + '番の守備位置を交換'}
                            aria-pressed={posFrom === i}
                            disabled={!canEdit}
                            draggable={canEdit}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', String(i));
                              dragPosition(i);
                            }}
                            onDragEnd={() => dragPosition(null)}
                            onClick={() => {
                              swap(false);
                              if (posFrom === null) pickPos(i);
                              else positionSwap(posFrom, i);
                            }}
                          >
                            {positionLabels[s.position]}
                          </button>
                        </div>
                        {plate(s.playerId, s.position)}
                      </div>
                    ))
                  : rotation.map((id, i) => {
                      return (
                        <div className="ru-rotation" key={id}>
                          <span className="rf-order-number">{i + 1}</span>
                          {plate(id)}
                          <div className="ru-order-buttons">
                            <button
                              aria-label={`${playerName(own.find((p) => p.playerId === id)!)}をローテーションで前へ`}
                              disabled={!canEdit || i === 0}
                              onClick={() =>
                                edit((d) => {
                                  const a = d.rotation.indexOf(id),
                                    b = d.rotation.indexOf(rotation[i - 1]!);
                                  [d.rotation[a], d.rotation[b]] = [d.rotation[b]!, d.rotation[a]!];
                                })
                              }
                            >
                              ↑
                            </button>
                            <button
                              aria-label={`${playerName(own.find((p) => p.playerId === id)!)}をローテーションで後へ`}
                              disabled={!canEdit || i === rotation.length - 1}
                              onClick={() =>
                                edit((d) => {
                                  const a = d.rotation.indexOf(id),
                                    b = d.rotation.indexOf(rotation[i + 1]!);
                                  [d.rotation[a], d.rotation[b]] = [d.rotation[b]!, d.rotation[a]!];
                                })
                              }
                            >
                              ↓
                            </button>
                          </div>
                        </div>
                      );
                    })}
              </div>
            </section>
            <section
              className="rf-column"
              aria-label={mode === 'batters' ? '一軍控え' : '救援'}
              onDragOver={(e) => {
                if (canEdit && dragged) e.preventDefault();
              }}
              onDrop={(e) => dropLevel(e, true)}
            >
              <h2>
                {mode === 'batters' ? '一軍控え' : '救援'}
                <small>
                  {mode === 'batters' ? reserves.length : relief.length + unassigned.length}人
                </small>
              </h2>
              <div className="rf-column-body">
                {target(true)}
                {mode === 'batters' ? (
                  group(reserves)
                ) : (
                  <>
                    {unassigned.length > 0 && (
                      <section className="ru-role" aria-label="一軍・役割未設定の投手">
                        <h3>役割未設定 · 選択して先発／救援を指定</h3>
                        {unassigned.map((v) => plate(v.playerId))}
                      </section>
                    )}
                    {Object.entries(reliefRoleLabels).map(([role, label]) => (
                      <section className="ru-role" key={role}>
                        <h3>{label}</h3>
                        {relief
                          .filter((r) => r.role === role)
                          .sort((a, b) => a.priority - b.priority)
                          .map((r) => (
                            <div key={r.playerId}>
                              {plate(r.playerId)}
                              <small>
                                優先 {r.priority} · {r.conditions.startInning}〜
                                {r.conditions.endInning}回
                              </small>
                            </div>
                          ))}
                      </section>
                    ))}
                  </>
                )}
              </div>
            </section>
            <section
              className="rf-column rf-farm"
              aria-label={mode === 'batters' ? (c.flex ? '二軍' : '二軍野手') : '二軍投手'}
              onDragOver={(e) => {
                if (canEdit && dragged) e.preventDefault();
              }}
              onDrop={(e) => dropLevel(e, false)}
            >
              <h2>
                {mode === 'batters' ? (c.flex ? '二軍' : '二軍野手') : '二軍投手'}
                <small>{farm.length}人</small>
              </h2>
              <div className="rf-column-body">
                {target(false)}
                {group(farm)}
              </div>
            </section>
            <section className="rf-selected" aria-label="選択選手情報">
              <h2>{playerName(p)}</h2>
              <PlayerCondition
                injury={
                  injured(c, p.playerId) ? c.management!.players[p.playerId]!.injury : undefined
                }
                p={p}
                condition={c.management!.players[p.playerId]!.condition.conditionMilli}
                boundaries={c.management!.conditionConfig.stageBoundariesMilli}
              />
              {!first.has(p.playerId) && <FarmRecent c={c} p={p} />}
              <PlayerInfoTabs value={tab} onChange={setTab} />
              {tab === 'abilities' && (
                <>
                  <div className="ru-fit">
                    {pitcher && (!c.flex || mode === 'pitchers') ? (
                      <>
                        <span>
                          先発適性 {Math.floor(p.development.pitchingAptitudes.starterMilli / 1000)}
                        </span>
                        <span>
                          救援適性{' '}
                          {Math.floor(p.development.pitchingAptitudes.relieverMilli / 1000)}
                        </span>
                      </>
                    ) : (
                      fieldSkill && (
                        <>
                          <span>
                            {positionLabels[fieldPosition]}の適性{' '}
                            {Math.floor(fieldSkill.aptitudeMilli / 1000)}
                          </span>
                          <span>
                            習熟 {Math.floor(fieldSkill.familiarity.valueMilli / 1000)} / 上限{' '}
                            {Math.floor(fieldSkill.familiarity.ceilingMilli / 1000)}
                          </span>
                        </>
                      )
                    )}
                  </div>
                  <FormationSkills
                    asBatter={!!c.flex && mode === 'batters'}
                    p={p}
                    position={draft.lineup[slot]?.position}
                  />
                  <AbilityGrid
                    p={p}
                    codes={
                      pitcher && (!c.flex || mode === 'pitchers')
                        ? [
                            'physical.stamina',
                            'physical.recovery',
                            'pitching.quickDelivery',
                            'pitching.pickoff',
                          ]
                        : [
                            'batting.contactVsRight',
                            'batting.contactVsLeft',
                            'batting.powerVsRight',
                            'batting.powerVsLeft',
                            'running.speed',
                            'fielding.range',
                          ]
                    }
                  />
                </>
              )}
              {tab === 'stats' && (
                <dl className="rp-facts">
                  <div>
                    <dt>{c.season.year}年度・一軍 打率</dt>
                    <dd>{battingAverage(stats?.batting ?? null)}</dd>
                  </div>
                  <div>
                    <dt>一軍 防御率 / 投球回</dt>
                    <dd>
                      {era(stats?.pitching ?? null)} / {innings(stats?.pitching ?? null)}
                    </dd>
                  </div>
                  {farmStats && (
                    <>
                      <div>
                        <dt>{c.season.year}年度・二軍 打率</dt>
                        <dd>{battingAverage(farmStats.batting)}</dd>
                      </div>
                      <div>
                        <dt>二軍 防御率 / 投球回</dt>
                        <dd>
                          {era(farmStats.pitching)} / {innings(farmStats.pitching)}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
              )}
              {tab === 'development' && (
                <p>
                  前回登板 {c.management!.players[p.playerId]!.lastPitchedOn ?? '未登板'} ·{' '}
                  {c.management!.players[p.playerId]!.recentPitches}球<br />
                  {c.pennant
                    ? '怪我の復帰日までは自動休養の指定に関わらず出場しません。'
                    : 'この短縮保存の怪我モデルは未導入です。'}
                </p>
              )}
              <button className="rp-text-button" onClick={() => onOpenPlayer(p.playerId, tab)}>
                選手の
                {tab === 'abilities'
                  ? '全能力・適性'
                  : tab === 'stats'
                    ? '年度別・通算'
                    : '状態・成長'}
                を開く →
              </button>
              <div className="rf-change ru-controls">
                <p>
                  {first.has(p.playerId) ? '一軍登録' : '二軍'}
                  {first.has(p.playerId) !==
                    (c.management!.players[p.playerId]!.level === 'first') && '（仮）'}
                  {c.management!.players[p.playerId]!.eligibleOn &&
                    ` · 再登録可能日 ${c.management!.players[p.playerId]!.eligibleOn}`}
                </p>
                <button
                  disabled={!canEdit}
                  onClick={() => level(p.playerId, !first.has(p.playerId))}
                >
                  {first.has(p.playerId) ? '二軍へ移す' : '一軍へ登録'}
                </button>
                <b>登録の固定指定</b>
                <Choices
                  label="登録の固定指定"
                  disabled={!canEdit}
                  value={draft.pins[p.playerId] ?? 'auto'}
                  options={[
                    ['auto', '固定なし'],
                    ['first', '一軍固定'],
                    ['farm', '二軍固定'],
                  ]}
                  change={(value) =>
                    edit((d) => {
                      d.pins[p.playerId] = value;
                    })
                  }
                />
                {pitcher && mode === 'pitchers' ? (
                  <>
                    <b>投手の役割</b>
                    <Choices
                      label="投手の役割"
                      disabled={!canEdit}
                      value={
                        draft.rotation.includes(p.playerId)
                          ? 'starter'
                          : (draft.relief.find((r) => r.playerId === p.playerId)?.role ?? 'none')
                      }
                      options={[
                        ['none', '未設定'],
                        ['starter', '先発'],
                        ...Object.entries(reliefRoleLabels),
                      ]}
                      change={(value) =>
                        edit((d) => {
                          if (
                            (d.rotation.includes(p.playerId) && value === 'starter') ||
                            d.relief.some((r) => r.playerId === p.playerId && r.role === value)
                          )
                            return;
                          d.rotation = d.rotation.filter((id) => id !== p.playerId);
                          d.relief = d.relief.filter((r) => r.playerId !== p.playerId);
                          if (value === 'starter') d.rotation.push(p.playerId);
                          else if (value !== 'none') {
                            const role = value as ReliefRole;
                            d.relief.push({
                              playerId: p.playerId,
                              role,
                              priority: 1,
                              conditions: structuredClone(
                                c.management!.reliefConfig.templates[role],
                              ),
                            });
                          }
                        })
                      }
                    />
                    {draft.relief
                      .filter((r) => r.playerId === p.playerId)
                      .map((r) => (
                        <div className="ru-relief-conditions" key={r.playerId}>
                          <label>
                            優先順位
                            <input
                              aria-label="救援の優先順位"
                              type="number"
                              min="1"
                              max="99"
                              value={r.priority}
                              disabled={!canEdit}
                              onChange={(e) =>
                                edit((d) => {
                                  d.relief.find((v) => v.playerId === p.playerId)!.priority =
                                    Number(e.target.value);
                                })
                              }
                            />
                          </label>
                          <div className="ru-two-inputs">
                            {(['startInning', 'endInning'] as const).map((key) => (
                              <label key={key}>
                                {key === 'startInning' ? '開始回' : '終了回'}
                                <input
                                  aria-label={
                                    key === 'startInning' ? '救援の開始回' : '救援の終了回'
                                  }
                                  type="number"
                                  min="1"
                                  max="12"
                                  disabled={!canEdit}
                                  value={r.conditions[key]}
                                  onChange={(e) =>
                                    edit((d) => {
                                      d.relief.find((v) => v.playerId === p.playerId)!.conditions[
                                        key
                                      ] = Number(e.target.value);
                                    })
                                  }
                                />
                              </label>
                            ))}
                          </div>
                          <div className="ru-score-states">
                            {(
                              [
                                ['lead', 'リード'],
                                ['tied', '同点'],
                                ['trailing', 'ビハインド'],
                              ] as const
                            ).map(([state, label]) => (
                              <label className="r-check" key={state}>
                                <input
                                  type="checkbox"
                                  checked={r.conditions.scoreStates.includes(state)}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    edit((d) => {
                                      const rule = d.relief.find((v) => v.playerId === p.playerId)!;
                                      rule.conditions.scoreStates =
                                        rule.conditions.scoreStates.filter((s) => s !== state);
                                      if (e.target.checked) rule.conditions.scoreStates.push(state);
                                    })
                                  }
                                />
                                {label}
                              </label>
                            ))}
                          </div>
                          <div className="ru-two-inputs">
                            {(['minScoreDifference', 'maxScoreDifference'] as const).map((key) => (
                              <label key={key}>
                                {key === 'minScoreDifference' ? '点差の下限' : '点差の上限'}
                                <input
                                  aria-label={
                                    key === 'minScoreDifference'
                                      ? '救援の点差下限'
                                      : '救援の点差上限'
                                  }
                                  type="number"
                                  min="-999"
                                  max="999"
                                  placeholder="制限なし"
                                  disabled={!canEdit}
                                  value={r.conditions[key] ?? ''}
                                  onChange={(e) =>
                                    edit((d) => {
                                      d.relief.find((v) => v.playerId === p.playerId)!.conditions[
                                        key
                                      ] = e.target.value === '' ? null : Number(e.target.value);
                                    })
                                  }
                                />
                              </label>
                            ))}
                          </div>
                        </div>
                      ))}
                  </>
                ) : (
                  first.has(p.playerId) && (
                    <>
                      {slot >= 0 ? (
                        <label>
                          {slot + 1}番の選手
                          <select
                            aria-label={`${slot + 1}番の選手`}
                            disabled={!canEdit}
                            value={p.playerId}
                            onChange={(e) => put(e.target.value, slot)}
                          >
                            {own
                              .filter(
                                (v) =>
                                  first.has(v.playerId) &&
                                  (!!c.flex || !club.pitcherIds.includes(v.playerId)),
                              )
                              .map((v) => (
                                <option key={v.playerId} value={v.playerId}>
                                  {playerName(v)}
                                </option>
                              ))}
                          </select>
                        </label>
                      ) : (
                        <label>
                          入れる打順
                          <select
                            aria-label="控え選手を入れる打順"
                            disabled={!canEdit}
                            value=""
                            onChange={(e) => {
                              if (e.target.value !== '') put(p.playerId, Number(e.target.value));
                            }}
                          >
                            <option value="">打順を選ぶ</option>
                            {draft.lineup.map((_, i) => (
                              <option key={i} value={i}>
                                {i + 1}番
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {slot >= 0 && (
                        <Choices
                          label="守備位置"
                          disabled={!canEdit}
                          value={draft.lineup[slot]!.position}
                          options={draft.lineup.map(
                            (s) => [s.position, positionLabels[s.position]] as const,
                          )}
                          change={(position) =>
                            positionSwap(
                              slot,
                              draft.lineup.findIndex((s) => s.position === position),
                            )
                          }
                        />
                      )}
                    </>
                  )
                )}
              </div>
            </section>
          </div>
          <label className="r-check">
            <input
              type="checkbox"
              checked={draft.autoRest}
              disabled={!canEdit}
              onChange={(e) =>
                edit((d) => {
                  d.autoRest = e.target.checked;
                })
              }
            />
            理想オーダーを基本に、疲労・体力・調子による休養を自動調整
          </label>
          {c.pennant && (
            <label className="r-check">
              <input
                type="checkbox"
                checked={!!draft.autoRegister}
                disabled={!canEdit}
                onChange={(e) =>
                  edit((d) => {
                    d.autoRegister = e.target.checked;
                  })
                }
              />
              登録の自動調整を許可（一軍・二軍の固定を優先し、健康な理想オーダーと投手の役割を維持）
            </label>
          )}
          {preview.selection && (
            <section className="ru-preview" aria-label="次戦の起用見込み">
              <h2>次戦の起用見込み</h2>
              <p>
                先発 {playerName(own.find((p) => p.playerId === preview.selection!.starterId)!)} ·{' '}
                {preview.selection.starterReason}
              </p>
              <p>
                ベンチ {preview.selection.benchIds.length} / {cfg.benchLimit}人
              </p>
              {preview.selection.changes.map((v, i) => (
                <p key={i}>
                  {v.slot + 1}番：{playerName(own.find((p) => p.playerId === v.idealId)!)} →{' '}
                  {playerName(own.find((p) => p.playerId === v.actualId)!)} · {v.reason}
                </p>
              ))}
              {preview.selection.notices?.map((v) => (
                <p key={v.playerId}>
                  {playerName(own.find((p) => p.playerId === v.playerId)!)}：{v.reason}
                </p>
              ))}
            </section>
          )}
          {usesSelection(c.pennant?.config) && <RegistrationHistory c={c} />}
          {c.season.phase !== 'regular' && (
            <p className="rp-model-note">
              オフ期間は閲覧のみです。翌年度へ進めると編成を変更できます。
            </p>
          )}
          <div className="rf-help">
            <span>
              ドラッグと選択欄で編集できます。野手同士の打順交換は守備位置ごと移動し、控えは枠の位置を引き継ぎます。
            </span>
            <small>
              一・二軍の移動は「編成を確定」まで下書きです。抹消を確定すると再登録まで
              {cfg.reentryDays}
              日間かかります。ローテーションの並びを変えると先頭から再開します。
              {c.season.farmGames
                ? '二軍は登録選手から自動で起用します。'
                : 'この保存では二軍の試合はありません。'}
            </small>
          </div>
        </div>
      )}
    </section>
  );
}
export function conditionLabel(value: number, boundaries: number[]) {
  return ['絶不調', '不調', '普通', '好調', '絶好調'][boundaries.filter((v) => value >= v).length]!;
}
