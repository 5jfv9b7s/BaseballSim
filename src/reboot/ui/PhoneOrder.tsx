import { useOrderDrag, type DropPlace } from './useOrderDrag.ts';
import { useState, useSyncExternalStore } from 'react';
import { abilityRank } from '../../players/abilities.ts';
import type { Career, CareerPlayer, FormationDraft } from '../types.ts';
import { currentDate, injured } from '../management.ts';
import { competitionView } from '../competition.ts';
import { battingAverage, era, playerStats } from '../stats.ts';
import {
  playerAge,
  playerName,
  positionLabels,
  battingHandLabel,
  throwingHandLabel,
} from './format.ts';
import { PositionBadge } from './PlayerPlate.tsx';
import './phone-order.css';

const query = '(max-width: 899px), (max-width: 1024px) and (max-height: 540px)';
function subscribe(change: () => void) {
  const media = matchMedia(query);
  media.addEventListener('change', change);
  return () => media.removeEventListener('change', change);
}
export function usePhone() {
  return useSyncExternalStore(
    subscribe,
    () => matchMedia(query).matches,
    () => false,
  );
}

type Rating = { label: string; value?: number; speed?: boolean };
type Pos = FormationDraft['lineup'][number]['position'];

// 制球と再現性は最高球速の球種について表示。全投球を合成した独自ランクは作らない。
function ratings(p: CareerPlayer, arm: boolean, left: boolean): Rating[] {
  const a = p.abilities;
  const best = p.pitches.reduce<CareerPlayer['pitches'][number] | undefined>(
    (top, pitch) => (!top || pitch.velocity.maxCentiKph > top.velocity.maxCentiKph ? pitch : top),
    undefined,
  );
  const defense = { label: '範囲', value: a['fielding.range'].valueMilli };
  if (arm)
    return [
      { label: '最速', value: best && Math.floor(best.velocity.maxCentiKph / 100), speed: true },
      { label: '制球', value: best?.control.valueMilli },
      { label: '再現', value: best?.repeatability.valueMilli },
      { label: 'スタ', value: a['physical.stamina'].valueMilli },
      defense,
    ];
  return [
    {
      label: '巧打',
      value: a[left ? 'batting.contactVsLeft' : 'batting.contactVsRight'].valueMilli,
    },
    { label: '長打', value: a[left ? 'batting.powerVsLeft' : 'batting.powerVsRight'].valueMilli },
    { label: '走力', value: a['running.speed'].valueMilli },
    { label: '送球', value: a['fielding.throwing'].valueMilli },
    defense,
  ];
}
function Grades({ values, numbers = false }: { values: Rating[]; numbers?: boolean }) {
  return (
    <span className="po-grades">
      {values.map(({ label, value, speed }) => {
        const rank = value === undefined ? '—' : speed ? String(value) : abilityRank(value);
        return (
          <span key={label} aria-label={label + ' ' + rank}>
            {numbers && <small>{label}</small>}
            <b data-grade={rank}>{rank}</b>
            {numbers &&
              value !== undefined &&
              (speed ? <small> km/h</small> : Math.floor(value / 1000))}
          </span>
        );
      })}
    </span>
  );
}
export function OrderValues({ player, arm }: { player: CareerPlayer; arm: boolean }) {
  return <Grades values={ratings(player, arm, false)} numbers />;
}

export function PhoneOrder({
  c,
  draft,
  own,
  selected,
  arm,
  farm,
  reserves,
  rotation,
  unassigned,
  canEdit,
  swapping,
  toggleSwap,
  action,
  changeLevel,
  move,
  details,
  swapPositions,
  condition,
}: {
  c: Career;
  draft: FormationDraft;
  own: CareerPlayer[];
  selected: CareerPlayer;
  arm: boolean;
  farm: CareerPlayer[];
  reserves: CareerPlayer[];
  rotation: string[];
  unassigned: CareerPlayer[];
  canEdit: boolean;
  swapping: boolean;
  toggleSwap: () => void;
  action: (
    id: string,
    position?: Pos,
  ) => { choosingTarget: boolean; canSwap: boolean; selectPlate: () => void };
  changeLevel: () => void;
  move: (id: string, target: DropPlace) => void;
  details: () => void;
  swapPositions: (from: number, to: number) => void;
  condition: string;
}) {
  const [left, setLeft] = useState(false);
  const [field, setField] = useState<number | null>(null);
  const byId = new Map(own.map((p) => [p.playerId, p]));
  const first = new Set(draft.firstIds);
  const id = selected.playerId;
  const actualFarm = c.season.farmGames && c.management!.players[id]!.level === 'farm';
  const stats = playerStats(competitionView(c, actualFarm ? 'farm' : 'first'), id, c.season.year);
  const { batting: b, pitching: p } = stats;
  const line = arm
    ? [era(p), (p?.wins ?? '—') + '勝', (p?.losses ?? '—') + '敗', (p?.saves ?? '—') + 'S']
    : [
        battingAverage(b),
        (b?.homeRuns ?? '—') + '本',
        (b?.runsBattedIn ?? '—') + '点',
        (b?.steals ?? '—') + '盗',
      ];
  const slots = draft.lineup;
  const primary = selected.profile.primaryPosition;
  const assigned = arm ? 'P' : (slots.find((slot) => slot.playerId === id)?.position ?? primary);
  const role = { relief: '中', longRelief: 'ロ', setup: 'セ', closer: '抑' };
  const relief = draft.relief
    .filter((r) => first.has(r.playerId))
    .sort((a, b) => a.priority - b.priority);
  const late = relief.filter((r) => r.role === 'setup' || r.role === 'closer');
  const middle = relief.filter((r) => r.role !== 'setup' && r.role !== 'closer');
  const roles = new Set(
    arm ? [...rotation, ...relief.map((r) => r.playerId)] : slots.map((slot) => slot.playerId),
  );
  const drag = useOrderDrag(canEdit && !swapping, first, roles, (source, target) => {
    if (source.position) {
      if ('id' in target && source.slot !== undefined && target.slot !== undefined)
        swapPositions(source.slot, target.slot);
    } else move(source.id, target);
    setField(null);
  });
  function zone(toFirst: boolean) {
    if (!drag.drag || !drag.valid(drag.drag, { first: toFirst })) return null;
    return (
      <span className="po-drop" data-to-first={toFirst}>
        {toFirst ? '一軍' : '二軍'}へ移動
      </span>
    );
  }
  function card(pid: string, mark?: string, n?: number) {
    const player = byId.get(pid)!;
    const position = arm
      ? 'P'
      : n === undefined
        ? player.profile.primaryPosition
        : slots[n]!.position;
    const { choosingTarget, canSwap, selectPlate } = action(
      pid,
      n === undefined ? undefined : slots[n]!.position,
    );
    const pos = mark ?? positionLabels[position];
    const out = injured(c, pid);
    const changing = canEdit && field !== null;
    const demoted = n !== undefined && !first.has(pid);
    return (
      <button
        type="button"
        key={pid}
        className="po-player"
        data-player-id={pid}
        data-slot={n}
        data-source={drag.drag?.id === pid || undefined}
        data-target={
          (drag.drag ? drag.valid(drag.drag, { id: pid, slot: n }) : choosingTarget && canSwap) ||
          undefined
        }
        data-out={out || demoted || undefined}
        aria-pressed={changing ? field === n : pid === id}
        disabled={changing ? n === undefined : choosingTarget && !canSwap}
        aria-label={[
          n !== undefined ? n + 1 + '番' : '',
          pos,
          playerName(player),
          out ? '怪我' : '',
          demoted ? '二軍へ移動中' : '',
          choosingTarget ? 'と交換' : '',
        ].join(' ')}
        onClick={() => {
          if (!changing) return selectPlate();
          if (n === undefined || field === null) return;
          if (field === -1) setField(n);
          else {
            swapPositions(field, n);
            setField(null);
          }
        }}
      >
        <span className="po-name">
          {n !== undefined && <small>{n + 1}</small>}
          <span
            className="po-grip"
            onPointerDown={(e) => drag.start(e, { id: pid, position: changing, slot: n })}
          >
            {mark ? (
              <span className="po-role" data-role={mark}>
                {mark}
              </span>
            ) : (
              <PositionBadge position={position} />
            )}
          </span>
          <b>{player.familyName}</b>
          <small>
            {demoted ? '二軍' : out ? '傷' : arm ? player.throwingHand : player.battingHand}
          </small>
        </span>
        <Grades values={ratings(player, arm, left)} />
      </button>
    );
  }
  const ordered = (list: CareerPlayer[]) =>
    arm
      ? list
      : [...list].sort(
          (a, b) =>
            Number(a.profile.primaryPosition === 'P') - Number(b.profile.primaryPosition === 'P'),
        );
  return (
    <section className="phone-order" aria-label="オーダー一覧">
      <div className="po-summary" aria-live="polite">
        <div>
          <strong>
            <PositionBadge position={assigned} /> {playerName(selected)}
            <small> ({playerAge(selected, currentDate(c))})</small>
          </strong>
          <span>
            {throwingHandLabel(selected.throwingHand)}投{battingHandLabel(selected.battingHand)}打
          </span>
          <b>
            {injured(c, id) ? '負傷中' : condition}　疲労 {Math.floor(selected.fatigueMilli / 1000)}
          </b>
        </div>
        <div>
          <span>
            {actualFarm ? '二軍' : '一軍'}成績
            {assigned !== primary && '　登録 ' + positionLabels[primary]}
          </span>
          <strong>{line.join(' / ')}</strong>
        </div>
        <Grades values={ratings(selected, arm, left)} numbers />
      </div>
      <div className="po-actions">
        {arm ? (
          <span>最速球基準</span>
        ) : (
          <button onClick={() => setLeft(!left)} aria-label="相手投手の左右を切替">
            対{left ? '左' : '右'}投
          </button>
        )}
        <button onClick={details}>選手情報</button>
        <button
          disabled={!canEdit}
          onClick={() => {
            setField(null);
            changeLevel();
          }}
        >
          {first.has(id) ? '二軍へ' : '一軍へ'}
        </button>
        {!arm && (
          <button
            disabled={!canEdit}
            aria-pressed={field !== null}
            onClick={() => {
              if (swapping) toggleSwap();
              setField(field === null ? -1 : null);
            }}
          >
            守備位置
          </button>
        )}
        <button
          disabled={!canEdit}
          aria-pressed={swapping}
          onClick={() => {
            setField(null);
            toggleSwap();
          }}
        >
          {swapping ? '中止' : '交換'}
        </button>
      </div>
      {(field !== null || swapping) && (
        <div className="po-notice" role="status">
          {swapping
            ? playerName(selected) + ' と交換する選手を選択'
            : field === -1
              ? '入れ替える守備位置を2人選択'
              : field! + 1 + '番と守備位置を交換する選手を選択'}
        </div>
      )}
      {canEdit && !swapping && (
        <small className="po-hint">
          {field === null ? '色札をドラッグで交換・破線へ移動' : '色札のドラッグで守備位置を交換'}
        </small>
      )}
      <div className="po-board" {...drag.events}>
        <section>
          <h3>{arm ? '先発' : 'スタメン'}</h3>
          <div>
            {arm
              ? rotation.map((pid) => card(pid, '先'))
              : slots.map((s, i) => card(s.playerId, undefined, i))}
            {arm && late.length > 0 && (
              <>
                <h4>勝ち継投</h4>
                {late.map((r) => card(r.playerId, role[r.role]))}
              </>
            )}
          </div>
        </section>
        <section>
          <h3>
            {arm ? '中継ぎ' : '控え'}
            {zone(true)}
          </h3>
          <div>
            {arm ? (
              <>
                {middle.map((r) => card(r.playerId, role[r.role]))}
                {unassigned.length > 0 && <h4>未設定</h4>}
                {unassigned.map((q) => card(q.playerId, '未'))}
              </>
            ) : (
              ordered(reserves).map((q) => card(q.playerId))
            )}
          </div>
        </section>
        <section>
          <h3>
            二軍　{farm.length}人{zone(false)}
          </h3>
          <div>{ordered(farm).map((q) => card(q.playerId))}</div>
        </section>
      </div>
    </section>
  );
}
