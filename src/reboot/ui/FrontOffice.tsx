import { Personnel, QuickStats } from './Personnel.tsx';
import { useDraftField } from './drafts.ts';
import { Clubs, Crest, Choices } from './ClubControls.tsx';
import { lastLevel } from './EventGames.tsx';
import { useState, type ReactNode } from 'react';
import type { Career, CareerPlayer } from '../types.ts';
import type {
  MarketCommand,
  Proposal,
  Terms,
  International,
  Scout,
  Policy,
} from '../market-types.ts';
import { currentDate } from '../management.ts';
import { ageOn } from '../age.ts';
import { countsForeign, rights, winterDates } from '../service.ts';
import { members, player, club, assessment, budget, salary, guaranteed } from '../transfers.ts';
import { evaluate, deadline, openMarket } from '../trade.ts';
import { asking, nations } from '../scouting.ts';
import {
  admissible,
  compensation,
  headroom,
  limit,
  protectable,
  returning,
  unprotected,
} from '../winter.ts';
import { COMMON_ABILITIES, FIELD_POSITIONS } from '../../players/abilities.ts';
import { money, salaryText, salaryToYen, playerName, positionLabels } from './format.ts';
import { PositionBadge } from './PlayerPlate.tsx';
import { ScoutCard } from './DraftPlayers.tsx';
import './market.css';

type Props = { c: Career; disabled: boolean; act: (a: MarketCommand) => void };
const flag = { block: '放出不可', normal: '通常', list: '放出候補' };
const reason = {
  trade: 'トレード',
  release: '自由契約',
  fa: 'FA移籍',
  compensation: '人的補償',
  foreign: '外国人獲得',
  free: '再契約',
  retire: '引退',
};
const name = (c: Career, id: string | null) => (id ? club(c, id).name : '―');
const title = (p: CareerPlayer) => p.profile.primaryPosition;
function Plate({ p, c }: { p: CareerPlayer; c: Career }) {
  const status = c.market!.flags[p.playerId] ?? 'normal';
  return (
    <span className="fm-plate">
      <PositionBadge position={title(p)} />
      <span>
        <b>{playerName(p)}</b>
        <small>
          {ageOn(p, currentDate(c))}歳　{p.throwingHand === 'L' ? '左' : '右'}投
          {p.battingHand === 'L' ? '左' : p.battingHand === 'R' ? '右' : '両'}打{' '}
          {countsForeign(c, p) ? ' 外' : p.foreign ? ' 枠外' : ''}
        </small>
      </span>
      <span>
        {money(p.clubId ? salary(p) : asking(p))}
        <small>
          {status === 'normal'
            ? p.clubId
              ? c.management!.players[p.playerId]!.level === 'first'
                ? '一軍'
                : '二軍'
              : p.profile.birthplace.countryCode
            : flag[status]}
        </small>
      </span>
    </span>
  );
}
function Card({ c, p, other }: { c: Career; p: CareerPlayer; other?: CareerPlayer }) {
  const cast = (q: CareerPlayer): International => ({
    ...q,
    style: q.clubId ? name(c, q.clubId) : q.releasedOn ? '自由契約' : (q as International).style,
    askingYen: q.clubId ? salary(q) : asking(q),
  });
  return (
    <div className="fm-card">
      <ScoutCard
        p={cast(p)}
        compare={other && other.playerId !== p.playerId ? cast(other) : undefined}
        year={c.season.year - 1}
        asOf={currentDate(c)}
        market
      />
    </div>
  );
}
function List({
  c,
  items,
  select,
  selected,
  extra,
}: {
  c: Career;
  items: CareerPlayer[];
  select: (id: string) => void;
  selected: string;
  extra?: (p: CareerPlayer) => ReactNode;
}) {
  const [order, setOrder] = useState('標準');
  const pay = (p: CareerPlayer) => (p.clubId ? salary(p) : asking(p));
  const [pos, setPos] = useState(''),
    [filter, setFilter] = useState('');
  const filtered = items.filter(
    (p) =>
      (!pos || title(p) === pos) &&
      playerName(p).replaceAll(' ', '').includes(filter.trim().replaceAll(' ', '')),
  );
  if (order === '若い順')
    filtered.sort((a, b) => b.profile.birthDate.localeCompare(a.profile.birthDate));
  if (order === '年俸順') filtered.sort((a, b) => pay(a) - pay(b));
  const [pinned, pin] = useState('');
  const compare = items.find((p) => p.playerId === pinned),
    current = items.find((p) => p.playerId === selected);
  return (
    <section className="fm-list">
      <div className="fm-row">
        <input
          aria-label="選手検索"
          type="search"
          placeholder="選手名で検索"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <Choices
          label="守備位置で絞り込み"
          value={pos}
          change={setPos}
          options={[
            ['', '全位置'],
            ...[...FIELD_POSITIONS, 'DH' as const].map((p) => [p, positionLabels[p]] as const),
          ]}
        />
        <Choices
          label="候補の並べ替え"
          value={order}
          change={setOrder}
          options={['標準', '若い順', '年俸順'].map((x) => [x, x] as const)}
        />
        <b>{filtered.length}人</b>
        <button disabled={!current && !compare} onClick={() => pin(compare ? '' : selected)}>
          {compare ? '比較解除' : '比較に固定'}
        </button>
      </div>
      {compare && current && (
        <div className="ux-comparison">
          <table>
            <thead>
              <tr>
                <th>能力・年俸</th>
                <th>{playerName(compare)}</th>
                <th>{playerName(current)}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>年俸・希望額</th>
                <td>{money(pay(compare))}</td>
                <td>{money(pay(current))}</td>
              </tr>
              {(
                [
                  'physical.stamina',
                  'batting.contactVsRight',
                  'batting.powerVsRight',
                  'running.speed',
                  'fielding.range',
                ] as const
              ).map((k) => (
                <tr key={k}>
                  <th>{COMMON_ABILITIES[k]}</th>
                  {[compare, current].map((v, i) => (
                    <td key={i}>
                      <meter max="120000" value={v.abilities[k].valueMilli} />{' '}
                      {Math.floor(v.abilities[k].valueMilli / 1000)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!filtered.length && <p>候補がいません。検索条件を確認してください。</p>}
      <div className="fm-scroll">
        {filtered.map((p) => (
          <button
            key={p.playerId}
            aria-pressed={p.playerId === selected}
            onClick={() => select(p.playerId)}
          >
            <Plate c={c} p={p} />
            {extra?.(p)}
          </button>
        ))}
        {!filtered.length && <p>該当する選手はいません</p>}
      </div>
    </section>
  );
}
function Amount({ label, value, set }: { label: string; value: string; set: (s: string) => void }) {
  return (
    <label>
      {label}（万円）
      <input inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );
}
function OfferBox({
  playerId,
  c,
  initial,
  label,
  action,
  renew = false,
  ceiling,
  disabled,
}: {
  c: Career;
  playerId: string;
  initial: Terms;
  label: string;
  action: (terms: Terms) => void;
  renew?: boolean;
  ceiling?: number;
  disabled: boolean;
}) {
  const field = label + ':' + playerId;
  const [pay, setPay] = useDraftField(field + '.salary', salaryText(initial.salaryYen)),
    [years, setYears] = useDraftField(field + '.years', initial.years),
    [bonus, setBonus] = useDraftField(field + '.bonus', salaryText(initial.bonusYen));
  const t = { salaryYen: salaryToYen(pay), bonusYen: salaryToYen(bonus), years };
  const cost = t.salaryYen * years + t.bonusYen;
  const valid =
    Number.isSafeInteger(cost) &&
    t.salaryYen >= c.market!.rules.pay.min &&
    (!ceiling || t.salaryYen <= ceiling);
  return (
    <div className="fm-offer">
      <Amount label="年俸" value={pay} set={setPay} />
      <div>
        契約年数
        <Choices
          label="契約年数"
          value={String(years)}
          change={(v) => setYears(Number(v))}
          options={Array.from(
            { length: c.market!.rules.pay.maxYears },
            (_, i) => [String(i + 1), i + 1 + '年'] as const,
          )}
        />
      </div>
      {!renew && <Amount label="契約金" value={bonus} set={setBonus} />}
      <strong>
        {valid
          ? '総額 ' + money(cost)
          : ceiling && t.salaryYen > ceiling
            ? 'FA初年度は前年年俸まで'
            : '年俸は' + money(c.market!.rules.pay.min) + '以上・円未満不可'}
      </strong>
      <button
        className="fm-action"
        disabled={!valid || disabled}
        onClick={() => {
          if (confirm(label + '　' + years + '年・総額 ' + money(cost) + ' でよろしいですか？'))
            action(t);
        }}
      >
        {label}
      </button>
    </div>
  );
}
export function Funds({ c }: { c: Career }) {
  const id = c.controlledClubId,
    b = budget(c, id);
  return (
    <div className="fm-funds">
      {[
        ['球団残高', b.cash],
        ['当季支払済', b.paid],
        ['来季以降確約', b.locked],
        ['提示中の確保額', b.pending],
        ['補強可能額', b.available],
      ].map(([k, v]) => (
        <span key={k}>
          <small>{k}</small>
          <strong>{money(Number(v))}</strong>
        </span>
      ))}
    </div>
  );
}
function Counts({ c, team, out, add }: { c: Career; team: string; out: string[]; add: string[] }) {
  const all = members(c, team);
  return (
    <div className="fm-counts">
      <b>
        支配下　{all.length} → {all.length - out.length + add.length} /{' '}
        {c.draftConfig!.limits.roster}
      </b>
      <div>
        {[...FIELD_POSITIONS, 'DH' as const].map((pos) => {
          const n = all.filter((p) => title(p) === pos).length,
            diff =
              add.filter((id) => title(player(c, id)) === pos).length -
              out.filter((id) => title(player(c, id)) === pos).length;
          return (
            <span key={pos}>
              <small>{positionLabels[pos]}</small>
              <b data-diff={Math.sign(diff)}>
                {n}
                {diff ? '→' + (n + diff) : ''}
              </b>
            </span>
          );
        })}
      </div>
    </div>
  );
}
function Trades({ c, act, disabled }: Props) {
  const own = c.controlledClubId,
    m = c.market!,
    v = m.proposal;
  const [other, setOther] = useDraftField(
    'trade.other',
    v?.trade.other ?? c.clubs.find((t) => t.clubId !== own)!.clubId,
  );
  const [send, setSend] = useDraftField('trade.send', v?.trade.send ?? []),
    [receive, setReceive] = useDraftField('trade.receive', v?.trade.receive ?? []);
  const [cash, setCash] = useDraftField('trade.cash', salaryText(Math.abs(v?.trade.cashYen ?? 0))),
    [pay, setPay] = useDraftField('trade.pay', (v?.trade.cashYen ?? 0) >= 0);
  const [pick, setPick] = useState<{ own: boolean; i: number }>(),
    [selected, select] = useState(''),
    [preview, setPreview] = useState('');
  const t: Proposal = { other, send, receive, cashYen: salaryToYen(cash) * (pay ? 1 : -1) };
  let model: ReturnType<typeof evaluate> | undefined,
    hint = '';
  try {
    model = evaluate(c, own, t);
  } catch (e) {
    hint = (e as Error).message;
  }
  const original =
    !!v &&
    JSON.stringify([other, send, receive, t.cashYen]) ===
      JSON.stringify([v.trade.other, v.trade.send, v.trade.receive, v.trade.cashYen]);
  const sides = [own, other];
  const pool = pick
    ? members(c, pick.own ? own : other).filter(
        (p) =>
          !(pick.own ? send : receive).includes(p.playerId) ||
          p.playerId === (pick.own ? send : receive)[pick.i],
      )
    : [];
  const chosen = pool.find((p) => p.playerId === selected) ?? pool[0];
  const setSlot = (id?: string) => {
    if (!pick) return;
    const list = [...(pick.own ? send : receive)];
    if (id) list[pick.i] = id;
    else list.splice(pick.i, 1);
    (pick.own ? setSend : setReceive)(list);
    setPick(undefined);
  };
  if (pick)
    return (
      <>
        <div className="fm-row">
          <button onClick={() => setPick(undefined)}>‹ 交渉条件へ</button>
          <h3>{name(c, pick.own ? own : other)}　選手選択</h3>
          <button onClick={() => setSlot()}>枠を空ける</button>
          {chosen && (
            <button onClick={() => setPreview(preview ? '' : chosen.playerId)}>
              {preview ? '比較解除' : '比較に固定'}
            </button>
          )}
          {chosen && (
            <button
              className="fm-action"
              disabled={m.flags[chosen.playerId] === 'block'}
              onClick={() => setSlot(chosen.playerId)}
            >
              この選手を選択
            </button>
          )}
        </div>
        <Personnel
          c={c}
          items={pool}
          selected={chosen?.playerId ?? ''}
          select={select}
          action={(q) => <small>{flag[m.flags[q.playerId] ?? 'normal']}</small>}
          detail={
            chosen && (
              <>
                <QuickStats c={c} p={chosen} other={preview ? player(c, preview) : undefined} />
                <Card c={c} p={chosen} other={preview ? player(c, preview) : undefined} />
              </>
            )
          }
        />
      </>
    );
  return (
    <>
      <div className="fm-row">
        {v && (
          <>
            <strong>
              {v.counter ? '対案' : '他球団からの打診'}　回答期限 {v.expires}
            </strong>
            <button disabled={disabled} onClick={() => act({ kind: 'reject' })}>
              見送る
            </button>
          </>
        )}
        <Clubs
          label="交渉相手"
          clubs={c.clubs.filter((x) => x.clubId !== own)}
          value={other}
          change={(v) => {
            setOther(v);
            setReceive([]);
            setPreview('');
          }}
        />
        <small>空き枠から選択 ・ 選手名で変更</small>
      </div>
      <div className="fm-grid">
        {sides.map((team, j) => {
          const ids = j ? receive : send;
          return (
            <section className="fm-team" key={team}>
              <h3 style={{ borderLeftColor: club(c, team).color }}>
                <Crest club={club(c, team)} />
                {j ? '獲得' : '放出'}　{name(c, team)}
              </h3>
              {Array.from({ length: m.rules.trade.slots }, (_, i) => (
                <div key={i}>
                  <button
                    className="fm-slot"
                    disabled={i > ids.length}
                    onClick={() => {
                      select(ids[i] ?? '');
                      setPreview((j ? send : receive)[0] ?? '');
                      setPick({ own: !j, i });
                    }}
                  >
                    {ids[i] ? (
                      <Plate c={c} p={player(c, ids[i]!)} />
                    ) : (
                      <span>
                        ＋　{j ? '獲得' : '放出'}選手を選択　{i + 1}
                      </span>
                    )}
                  </button>
                  {ids[i] && <QuickStats c={c} p={player(c, ids[i]!)} />}
                </div>
              ))}
              <Counts c={c} team={team} out={ids} add={j ? send : receive} />
              <small>
                成立後の補強可能額　{model ? money(j ? model.otherBudget : model.ownBudget) : '―'}
              </small>
            </section>
          );
        })}
      </div>
      <div className="fm-bar">
        <div className="fm-row">
          <Choices
            label="支払球団"
            value={pay ? 'pay' : 'get'}
            change={(v) => setPay(v === 'pay')}
            options={[
              ['pay', '自球団が支払い'],
              ['get', '相手が支払い'],
            ]}
          />
          <Amount label="金銭" value={cash} set={setCash} />
        </div>
        <div className="fm-rate">
          <strong>
            {model
              ? model.attempted
                ? '交渉済'
                : original
                  ? '合意待ち'
                  : '成立見込 ' + model.chance + '%'
              : '条件未確定'}
          </strong>
          <meter value={original ? 100 : (model?.chance ?? 0)} max={100} />
          <small>{model?.reasons.join(' ／ ') ?? hint}</small>
        </div>
        <button
          className="fm-action"
          disabled={!openMarket(c) || disabled || !model || model.attempted}
          onClick={() => {
            if (
              confirm('この条件で' + (original ? 'トレードを成立させます' : '提案します') + 'か？')
            )
              act(original ? { kind: 'accept' } : { kind: 'trade', trade: t });
          }}
        >
          {original ? '合意して成立' : v ? '対案を提示' : 'トレードを申し込む'}
        </button>
      </div>
    </>
  );
}
function Search({ c, disabled, act }: Props) {
  const [f, set] = useDraftField<Scout>('scout.options', {}),
    m = c.market!;
  const input = (k: 'min' | 'max' | 'floor', label: string) => (
    <label>
      {label}
      <input
        type="number"
        min={0}
        value={f[k] ?? ''}
        onChange={(e) => set({ ...f, [k]: e.target.value ? Number(e.target.value) : undefined })}
      />
    </label>
  );
  const select = (
    k: 'nation' | 'pos' | 'bats' | 'throws' | 'ability',
    label: string,
    items: Record<string, string>,
  ) =>
    k === 'throws' || k === 'bats' || k === 'pos' ? (
      <div>
        {label}
        <Choices
          label={label}
          value={f[k] ?? ''}
          options={[['', '指定なし'], ...Object.entries(items)]}
          change={(v) => set({ ...f, [k]: v })}
        />
      </div>
    ) : (
      <label>
        {label}
        <select value={f[k] ?? ''} onChange={(e) => set({ ...f, [k]: e.target.value })}>
          <option value="">指定なし</option>
          {Object.entries(items).map(([v, s]) => (
            <option key={v} value={v}>
              {s}
            </option>
          ))}
        </select>
      </label>
    );
  const [cash, setCash] = useDraftField('scout.cash', '');
  return (
    <div className="fm-search">
      {select('nation', '国籍', nations)}
      {select('pos', '守備位置', positionLabels)}
      {select('throws', '投', { R: '右', L: '左' })}
      {select('bats', '打', { R: '右', L: '左', S: '両' })}
      {input('min', '年齢 下限')}
      {input('max', '上限')}
      {select('ability', '能力', COMMON_ABILITIES)}
      {input('floor', '能力 下限')}
      <Amount label="年俸上限" value={cash} set={setCash} />
      <button
        className="fm-action"
        disabled={
          disabled ||
          !!m.search ||
          !openMarket(c) ||
          (!!cash && !Number.isSafeInteger(salaryToYen(cash)))
        }
        onClick={() =>
          act({ kind: 'scout', filter: { ...f, ...(cash ? { budget: salaryToYen(cash) } : {}) } })
        }
      >
        {m.search
          ? '調査完了予定 ' + m.search.date
          : '調査開始 ／ ' + m.rules.calendar.scoutDays + '日間'}
      </button>
    </div>
  );
}
function Roster({ c, act, disabled, tab }: Props & { tab: string }) {
  const own = tab === '方針・契約',
    m = c.market!,
    id = c.controlledClubId;
  const items = own
    ? members(c, id)
    : tab === '自由契約'
      ? c.players.filter((p) => !p.clubId && p.releasedOn && !p.retiredOn)
      : m.overseas.filter((p) => m.known.includes(p.playerId));
  const [key, select] = useState('');
  const p = items.find((q) => q.playerId === key) ?? items[0];
  const [compare, setCompare] = useState('');
  const pending = m.offers.find((b) => b.id === p?.playerId);
  const full =
    members(c, id).length + m.offers.filter((b) => b.club === id).length >=
    c.draftConfig!.limits.roster;
  return (
    <>
      {tab === '海外調査' && <Search c={c} act={act} disabled={disabled} />}
      <div className="fm-grid">
        <List
          c={c}
          selected={p?.playerId ?? ''}
          items={items}
          select={select}
          extra={(q) =>
            own || tab === '自由契約' ? (
              <small>
                最終所属 {lastLevel(c, q)}　{own ? 'FAまで ' + rights(c, q).left + '日' : ''}
              </small>
            ) : null
          }
        />
        {p ? (
          <section>
            <div className="fm-row">
              <h3>{playerName(p)}</h3>
              <label>
                比較する選手
                <select value={compare} onChange={(e) => setCompare(e.target.value)}>
                  <option value="">指定なし</option>
                  {members(c, id).map((q) => (
                    <option key={q.playerId} value={q.playerId}>
                      {playerName(q)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {(own || tab === '自由契約') && <QuickStats c={c} p={p} />}
            {own ? (
              <>
                <div className="fm-row">
                  {Object.entries(flag).map(([key, text]) => (
                    <button
                      key={key}
                      disabled={disabled}
                      aria-pressed={(m.flags[p.playerId] ?? 'normal') === key}
                      onClick={() => act({ kind: 'policy', id: p.playerId, value: key as Policy })}
                    >
                      {text}
                    </button>
                  ))}
                  <button
                    disabled={
                      disabled ||
                      !openMarket(c) ||
                      guaranteed(p, c.season.year + 1) ||
                      m.flags[p.playerId] === 'block'
                    }
                    onClick={() => {
                      if (confirm(playerName(p) + ' を自由契約にしますか？ 既払い分は戻りません。'))
                        act({ kind: 'release', id: p.playerId });
                    }}
                  >
                    自由契約にする
                  </button>
                </div>
                <p>
                  契約満了 {p.deal ? p.deal.year + p.deal.years - 1 : c.season.year}年　登録算入{' '}
                  {rights(c, p).days}日　
                  {rights(c, p).overseas
                    ? '海外FA資格あり'
                    : rights(c, p).left
                      ? 'FAまで ' + rights(c, p).left + '日'
                      : '国内FA資格あり'}
                  　{p.exemptYear && p.exemptYear + '年から外国人枠免除'}
                </p>
              </>
            ) : pending ? (
              <p>
                回答予定 {pending.date} ／ {money(pending.salaryYen)} × {pending.years}年
              </p>
            ) : full ? (
              <p>
                支配下枠に空きがありません。回答待ちの契約も含みます。放出は「方針・契約」から行えます。
              </p>
            ) : (
              <OfferBox
                playerId={p.playerId}
                key={p.playerId}
                c={c}
                initial={{ salaryYen: asking(p), years: 1, bonusYen: 0 }}
                disabled={disabled || !openMarket(c)}
                label="獲得交渉"
                action={(terms) => act({ kind: 'sign', id: p.playerId, terms })}
              />
            )}
            <Card
              c={c}
              p={p}
              other={compare ? c.players.find((q) => q.playerId === compare) : undefined}
            />
          </section>
        ) : (
          <section className="fm-empty">
            <h3>{tab === '海外調査' ? 'スカウト報告待ち' : '市場に選手がいません'}</h3>
            <p>
              {tab === '海外調査'
                ? '条件を選んで調査を開始してください。'
                : '自由契約となった選手はここから獲得できます。'}
            </p>
          </section>
        )}
      </div>
    </>
  );
}
export function ContractHistory({ c, p }: { c: Career; p: CareerPlayer }) {
  if (!c.market) return null;
  return (
    <div className="fm-history">
      <h3>契約履歴</h3>
      <table>
        <thead>
          <tr>
            <th>適用</th>
            <th>球団</th>
            <th>年俸</th>
            <th>契約金</th>
            <th>満了</th>
          </tr>
        </thead>
        <tbody>
          {[...p.contracts].reverse().map((v, i) => (
            <tr key={i}>
              <td>{v.effectiveOn ?? v.year + '年度'}</td>
              <td>{name(c, v.clubId)}</td>
              <td>{money(v.salaryYen)}</td>
              <td>{v.bonusYen ? money(v.bonusYen) : '―'}</td>
              <td>{v.throughYear ?? v.year}年</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function History({ c, id }: { c: Career; id?: string }) {
  if (!c.market) return null;
  const list = c.market.log.filter((x) => !id || x.playerId === id).reverse();
  if (id && !list.length) return null;
  return (
    <div className="fm-history">
      <h3>移籍履歴</h3>
      <table>
        <thead>
          <tr>
            <th>日付</th>
            <th>区分</th>
            <th>選手</th>
            <th>旧所属</th>
            <th>新所属</th>
            <th>当季年俸の移管</th>
          </tr>
        </thead>
        <tbody>
          {list.map((x, i) => (
            <tr key={i}>
              <td>{x.date}</td>
              <td>{reason[x.reason]}</td>
              <th>{x.name}</th>
              <td>{name(c, x.from)}</td>
              <td>{name(c, x.to)}</td>
              <td>{x.shareYen ? money(x.shareYen) : '―'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function FAHistory({ c }: { c: Career }) {
  const years = [...c.archives, c.season]
    .reverse()
    .map((s) => ({
      year: s.year,
      results:
        (s === c.season ? c.market?.winter : s.winter)?.declarations.filter((d) => d.target) ?? [],
    }))
    .filter((s) => s.results.length);
  if (!years.length) return null;
  return (
    <div className="fm-history">
      <h3>FA交渉結果</h3>
      <table>
        <thead>
          <tr>
            <th>年度</th>
            <th>選手</th>
            <th>ランク</th>
            <th>所属元</th>
            <th>移籍先</th>
            <th>人的補償</th>
            <th>金銭補償</th>
          </tr>
        </thead>
        <tbody>
          {years.flatMap((s) =>
            s.results.map((d) => (
              <tr key={s.year + d.id}>
                <td>{s.year}</td>
                <th>{playerName(player(c, d.id))}</th>
                <td>{d.rank}</td>
                <td>{name(c, d.from)}</td>
                <td>{d.from === d.target ? '残留' : name(c, d.target!)}</td>
                <td>{d.compensation ? playerName(player(c, d.compensation)) : '―'}</td>
                <td>{d.cost ? money(d.cost) : '―'}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

export function FrontOffice(props: Props & { initial?: string }) {
  const { c, act, disabled } = props,
    m = c.market!;
  const [tab, setTab] = useState(props.initial || 'トレード');
  return (
    <section className="fm-office">
      <Funds c={c} />
      <div className="fm-toolbar">
        {['トレード', '方針・契約', '自由契約', '海外調査', '移籍履歴'].map((k) => (
          <button key={k} aria-pressed={k === tab} onClick={() => setTab(k)}>
            {k}
            {k === 'トレード' && m.proposal ? ' ●' : ''}
          </button>
        ))}
        <label>
          <input
            type="checkbox"
            checked={m.auto}
            disabled={disabled}
            onChange={(e) => act({ kind: 'auto', enabled: e.target.checked })}
          />{' '}
          補強・FAをおまかせ
        </label>
      </div>
      <div className="fm-date">
        <strong>
          {openMarket(c)
            ? '交渉期限 ' + deadline(c)
            : c.season.calendar &&
                c.season.dayIndex < c.season.dates.indexOf(c.season.calendar.opening)
              ? '補強は公式戦開幕から'
              : '今季の受付終了'}
        </strong>
        <span role="status">
          {m.history.at(-1)?.text ?? '所属人数・年俸負担を確認して交渉できます。'}
        </span>
      </div>
      <div className="ux-signing">
        <strong>
          支配下 残り {c.draftConfig!.limits.roster - members(c, c.controlledClubId).length}枠
        </strong>
        <span>
          {tab === 'トレード'
            ? m.proposal
              ? '届いた提案を確認し、合意・対案・拒否を選択'
              : '空き枠 → 選手選択 → 金銭・成立見込み → 申込'
            : tab === '海外調査'
              ? '調査条件 → 日程進行 → 発見選手への提示'
              : tab === '自由契約'
                ? '候補を比較 → 年俸と年数を提示 → 選手の回答'
                : tab === '方針・契約'
                  ? '選手ごとの放出方針と契約内容を確認'
                  : '移籍・交渉の履歴'}
        </span>
      </div>
      {tab === 'トレード' ? (
        <Trades
          key={m.attempts.length + ':' + m.log.length + ':' + String(!!m.proposal)}
          {...props}
        />
      ) : tab === '移籍履歴' ? (
        <>
          <History c={c} />
          <FAHistory c={c} />
          <h3>交渉記録</h3>
          <div className="fm-scroll">
            {[...m.history].reverse().map((x, i) => (
              <p key={i}>
                {x.date}　{x.text}
              </p>
            ))}
          </div>
        </>
      ) : (
        <Roster key={tab} {...props} tab={tab} />
      )}
    </section>
  );
}
function Protect({ c, act, disabled }: Props) {
  const m = c.market!,
    w = m.winter!,
    d = w.declarations[w.cursor]!,
    b = w.pending!.offer;
  const own = b.club === c.controlledClubId;
  const [ids, set] = useDraftField('winter.protected', w.pending!.protected);
  const pool = own ? protectable(c, d, b.club) : unprotected(c);
  const [chosen, select] = useState('');
  const p = pool.find((q) => q.playerId === chosen) ?? pool[0];
  const n = Math.min(m.rules.fa.protection, pool.length);
  return (
    <>
      <div className="fm-bar">
        <h3>
          {playerName(player(c, d.id))}　{d.rank}ランク ／ {name(c, b.club)}と仮合意
        </h3>
        {own ? (
          <>
            <strong>
              保護 {ids.length} / {n}人
            </strong>
            <button onClick={() => set(w.pending!.protected)}>自動選出に戻す</button>
            <button
              className="fm-action"
              disabled={disabled || ids.length !== n}
              onClick={() => {
                if (confirm('プロテクトを確定しますか？')) act({ kind: 'protect', ids });
              }}
            >
              保護リスト確定
            </button>
          </>
        ) : (
          <>
            <button
              disabled={disabled}
              onClick={() => {
                if (confirm('金銭のみで確定しますか？')) act({ kind: 'compensate', id: null });
              }}
            >
              金銭のみ {money(compensation(c, d, false))}
            </button>
            <button
              className="fm-action"
              disabled={disabled || !p}
              onClick={() => {
                if (p && confirm(playerName(p) + ' を指名しますか？'))
                  act({ kind: 'compensate', id: p.playerId });
              }}
            >
              人的補償＋{money(compensation(c, d, true))}
            </button>
          </>
        )}
      </div>
      <div className="fm-grid">
        <List
          items={pool}
          c={c}
          selected={p?.playerId ?? ''}
          select={select}
          extra={(q) =>
            own ? <strong>{ids.includes(q.playerId) ? '保護中' : '対象外'}</strong> : null
          }
        />
        {p && (
          <section>
            {own && (
              <button
                className="fm-action"
                disabled={!ids.includes(p.playerId) && ids.length >= n}
                onClick={() =>
                  set(
                    ids.includes(p.playerId)
                      ? ids.filter((id) => id !== p.playerId)
                      : [...ids, p.playerId],
                  )
                }
              >
                {ids.includes(p.playerId) ? '保護を解除' : '保護する'}
              </button>
            )}
            <Card c={c} p={p} />
          </section>
        )}
      </div>
    </>
  );
}
export function WinterOffice({
  close,
  error,
  ...props
}: Props & { close: () => void; error: string }) {
  const { c, act, disabled } = props,
    m = c.market!,
    w = m.winter!,
    own = c.controlledClubId;
  const [key, select] = useState('');
  const f = w && !w.done,
    ds = w?.declarations ?? [];
  const dates = winterDates(c);
  const items = !w ? [] : f ? ds.map((d) => player(c, d.id)) : returning(c, own);
  const p = items.find((q) => q.playerId === key) ?? items[0];
  const d = f ? ds.find((v) => v.id === p?.playerId) : undefined;
  const a = p && assessment(c, p),
    bid = w?.bids.find((b) => b.id === p?.playerId);
  const agreed =
    p && (w?.terms[p.playerId] ?? (guaranteed(p, c.season.year + 1) ? p.deal : undefined));
  return (
    <div className="fm-backdrop">
      <section
        role="dialog"
        aria-modal="true"
        aria-label="来季の補強"
        className="fm-office fm-winter"
      >
        <div className="fm-bar">
          <h2>
            {c.season.year}　{!w ? 'FA公示' : w.pending ? 'FA補償' : f ? 'FA交渉' : '契約更改'}
          </h2>
          <span>入団契約済　›　FA交渉　›　補償　›　契約更改</span>
          <strong>
            {!w
              ? '宣言期限 ' + dates.declareBy
              : w.done
                ? '更改期限 ' + dates.renew
                : '交渉期間 ' + dates.open + ' ～ ' + dates.close}
          </strong>
          <button onClick={close}>閉じる</button>
        </div>
        {error && <p role="alert">{error}</p>}
        {w ? (
          <>
            <div className="fm-date">
              <strong>契約余力 {money(headroom(c, own))}　</strong>
              <span>
                他球団 A・B獲得{' '}
                {ds.filter((q) => q.rank !== 'C' && q.target === own && q.from !== own).length} /{' '}
                {limit(c)}人　宣言 {ds.length}人
              </span>
              <span>{m.history.at(-1)?.text}</span>
              {w.done && (
                <strong>
                  合意済{' '}
                  {
                    items.filter((q) => w.terms[q.playerId] || guaranteed(q, c.season.year + 1))
                      .length
                  }{' '}
                  / {items.length}人　未更改{' '}
                  {
                    items.filter((q) => !w.terms[q.playerId] && !guaranteed(q, c.season.year + 1))
                      .length
                  }
                  人
                </strong>
              )}
            </div>
            {w.pending ? (
              <Protect key={w.cursor} {...props} />
            ) : (
              <>
                <Personnel
                  key={String(f)}
                  c={c}
                  items={items}
                  select={select}
                  selected={p?.playerId ?? ''}
                  renew={!f}
                  action={(q) => (
                    <small>
                      {f
                        ? ds.find((x) => x.id === q.playerId)?.rank +
                          ' ' +
                          name(c, q.clubId) +
                          (w.bids.some((b) => b.id === q.playerId) ? ' 提示済' : '')
                        : w.terms[q.playerId]
                          ? '合意済'
                          : guaranteed(q, c.season.year + 1)
                            ? '複数年'
                            : '未更改'}
                    </small>
                  )}
                  detail={
                    p && a ? (
                      <section>
                        <QuickStats c={c} p={p} />
                        <h3>
                          {playerName(p)}　／　
                          {f ? (p.clubId === own ? '残留交渉' : '獲得交渉') : a.reason}
                        </h3>
                        <div className="fm-row">
                          <span>前年 {money(a.old)}</span>
                          {!f && (
                            <span>
                              交渉 {w.rounds[p.playerId] ?? 0} / {m.rules.pay.maxRounds}回
                            </span>
                          )}
                          {f && d ? (
                            <span>
                              {d.rank}ランク　
                              {d.from === own
                                ? '自球団'
                                : '金銭補償 ' + money(compensation(c, d, false))}
                            </span>
                          ) : (
                            <>
                              <b>推奨 {money(a.recommended)}</b>
                              <span>希望 {money(a.wish)}</span>
                            </>
                          )}
                        </div>
                        {agreed ? (
                          <p>
                            契約済み　{money(agreed.salaryYen)} ／ {agreed.years}年
                          </p>
                        ) : (
                          <OfferBox
                            playerId={p.playerId}
                            c={c}
                            key={p.playerId + String(f)}
                            initial={
                              bid ?? { salaryYen: f ? a.old : a.wish, years: 1, bonusYen: 0 }
                            }
                            label={f ? 'FA条件を提示' : '更改を申し込む'}
                            renew={!f}
                            ceiling={d?.salary}
                            disabled={
                              disabled ||
                              (!f && (w.rounds[p.playerId] ?? 0) >= m.rules.pay.maxRounds)
                            }
                            action={(terms) =>
                              act({ kind: f ? 'bidFA' : 'renew', id: p.playerId, terms })
                            }
                          />
                        )}
                        {d && bid && (
                          <p>
                            提示済み　{money(bid.salaryYen)} × {bid.years}年　
                            {admissible(c, d, bid) ? '回答待ち' : '枠・予算を再確認'}
                          </p>
                        )}
                        <Card c={c} p={p} />
                      </section>
                    ) : (
                      <section className="fm-empty">今季の宣言選手はいません</section>
                    )
                  }
                />
                <div className="fm-bar">
                  {f
                    ? '提示を確定すると、移籍先を決定します。'
                    : '未更改の選手は残りの予算内で調整します。'}
                  <button
                    className="fm-action"
                    disabled={disabled}
                    onClick={() => {
                      if (
                        confirm(
                          f ? 'FA交渉を締め切りますか？' : '契約を確定して翌年度へ進みますか？',
                        )
                      )
                        act({ kind: f ? 'settleFA' : 'finishRenewals' });
                    }}
                  >
                    {f ? 'FA交渉を締め切る' : 'おまかせ更改・翌年度へ'}
                  </button>
                </div>
              </>
            )}
          </>
        ) : (
          <div className="fm-empty">
            <h2>FA宣言選手公示　{dates.notice}</h2>
            <p>
              交渉解禁 {dates.open}　締め切り {dates.close}　契約更改 {dates.renew} まで
            </p>
            <p>一軍登録145日で1季。初期選手は過年度登録日数を0日から集計します。</p>
            <p>
              補償制度は2025年度基準 ／ {m.auto ? '自球団も自動交渉' : '自球団の提示・補償は手動'}
            </p>
            <button
              className="fm-action"
              disabled={disabled}
              onClick={() => act({ kind: 'startWinter' })}
            >
              FA交渉へ
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
