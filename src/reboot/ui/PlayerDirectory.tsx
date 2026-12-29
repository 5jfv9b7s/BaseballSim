import { useMemo, useState, useRef } from 'react';
import type { Career, RebootCommand } from '../types.ts';
import { playerName, positionLabels } from './format.ts';
import { PlayerPlate } from './PlayerPlate.tsx';
import type { PlayerInfoTab } from './PlayerPanels.tsx';
import { PlayerDetail } from './PlayerDetail.tsx';
import './player-screens.css';

export function PlayerDirectory({
  c,
  playerId,
  onSelect,
  disabled,
  send,
  initialTab,
}: {
  c: Career;
  playerId: string;
  onSelect: (id: string) => void;
  disabled: boolean;
  send: (command: RebootCommand) => Promise<void>;
  initialTab: PlayerInfoTab;
}) {
  const root = useRef<HTMLElement>(null);
  const scroll = useRef({ window: 0, list: 0, player: '' });
  const [sort, orderBy] = useState('登録順'),
    [pos, position] = useState(''),
    [squad, register] = useState('');
  function show(id: string) {
    const list = root.current!.querySelector('.rp-list-scroll')!;
    scroll.current = { window: window.scrollY, list: list.scrollTop, player: id };
    onSelect(id);
    if (matchMedia('(max-width: 900px)').matches)
      requestAnimationFrame(() =>
        root.current?.querySelector('.r-player-detail')?.scrollIntoView({ block: 'start' }),
      );
  }
  function back() {
    const list = root.current!.querySelector('.rp-list-scroll')!;
    if (sort !== '登録順')
      groups.splice(0, groups.length, { id: 'sorted', label: sort, own: false, players: visible });
    const selected = list.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    selected?.focus({ preventScroll: true });
    if (scroll.current.player) {
      list.scrollTop = scroll.current.list;
      window.scrollTo({ top: scroll.current.window, behavior: 'instant' });
    } else list.scrollIntoView({ block: 'center' });
  }
  const [search, setSearch] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 0 });
  const [clubId, setClubId] = useState('all');
  const [role, setRole] = useState('all');
  const [includeRetired, setIncludeRetired] = useState(
    c.players.some((p) => p.playerId === playerId && !p.clubId),
  );
  const players = useMemo(() => {
    const query = search.normalize('NFKC').replace(/\s/g, '').toLowerCase();
    return c.players
      .filter(
        (p) =>
          (includeRetired || !!p.clubId) &&
          (clubId === 'all' || p.clubId === clubId) &&
          (role === 'all' || (role === 'pitchers') === (p.profile.primaryPosition === 'P')) &&
          (!pos || p.profile.primaryPosition === pos) &&
          (!squad || (!!p.clubId && c.management?.players[p.playerId]?.level === squad)) &&
          (playerName(p) + p.playerId)
            .normalize('NFKC')
            .replace(/\s/g, '')
            .toLowerCase()
            .includes(query),
      )
      .sort((a, b) =>
        sort === '年齢順'
          ? b.profile.birthDate.localeCompare(a.profile.birthDate)
          : sort === '疲労順'
            ? b.fatigueMilli - a.fatigueMilli
            : sort === '名前順'
              ? playerName(a).localeCompare(playerName(b), 'ja')
              : 0,
      );
  }, [c, search, clubId, role, includeRetired, sort, pos, squad]);
  const pageSize = c.pennant ? 60 : Math.max(1, players.length);
  const key = `${search}/${clubId}/${role}/${includeRetired}/${players.length}`;
  const pageKey = key + [sort, pos, squad].join('/');
  const currentPage =
    paging.key === pageKey
      ? Math.min(paging.page, Math.max(0, Math.ceil(players.length / pageSize) - 1))
      : 0;
  const visible = players.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const groups = [
    ...c.clubs.filter((v) => v.clubId === c.controlledClubId),
    ...c.clubs.filter((v) => v.clubId !== c.controlledClubId),
  ].map((club) => ({
    id: club.clubId,
    label: club.name,
    own: club.clubId === c.controlledClubId,
    players: visible.filter((p) => p.clubId === club.clubId),
  }));
  const retired = visible.filter((p) => p.retiredOn);
  const released = visible.filter((p) => p.releasedOn);
  if (released.length)
    groups.push({ id: 'released', label: '自由契約', own: false, players: released });
  if (retired.length)
    groups.push({ id: 'retired', label: '引退選手', own: false, players: retired });
  if (sort !== '登録順')
    groups.splice(0, groups.length, { id: 'sorted', label: sort, own: false, players: visible });
  const selected =
    visible.find((p) => p.playerId === playerId) ?? groups.flatMap((g) => g.players)[0];
  return (
    <section ref={root} className="rp-directory-screen" aria-label="選手一覧と詳細">
      <div className="rp-filters">
        <label>
          選手検索
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="名前・選手ID"
          />
        </label>
        <label>
          所属球団
          <select aria-label="所属球団" value={clubId} onChange={(e) => setClubId(e.target.value)}>
            <option value="all">全球団</option>
            {c.clubs.map((v) => (
              <option key={v.clubId} value={v.clubId}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          選手の区分
          <select aria-label="選手の区分" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="all">投手・野手</option>
            <option value="pitchers">投手</option>
            <option value="batters">野手</option>
          </select>
        </label>
        <label>
          守備位置
          <select aria-label="主な守備位置" value={pos} onChange={(e) => position(e.target.value)}>
            <option value="">全位置</option>
            {Object.entries(positionLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {c.management && (
          <label>
            登録
            <select aria-label="登録区分" value={squad} onChange={(e) => register(e.target.value)}>
              <option value="">全登録</option>
              <option value="first">一軍</option>
              <option value="farm">二軍</option>
            </select>
          </label>
        )}
        <label>
          並べ替え
          <select aria-label="並べ替え" value={sort} onChange={(e) => orderBy(e.target.value)}>
            {['登録順', '名前順', '年齢順', '疲労順'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        <label className="r-check">
          <input
            type="checkbox"
            checked={includeRetired}
            onChange={(e) => setIncludeRetired(e.target.checked)}
          />
          {c.draftConfig ? '引退・自由契約選手も表示' : '引退選手も表示'}
        </label>
      </div>
      <div className="r-directory">
        <div className="rp-directory-list" aria-label="選手を選択">
          <div className="rp-list-heading">
            <b>選手一覧</b>
            <span>{players.length}人</span>
          </div>
          {players.length > pageSize && (
            <div className="rp-list-pages" aria-label="選手一覧のページ">
              <button
                disabled={currentPage === 0}
                onClick={() => setPaging({ key: pageKey, page: currentPage - 1 })}
              >
                前へ
              </button>
              <span>
                {currentPage + 1} / {Math.ceil(players.length / pageSize)} ·{' '}
                {currentPage * pageSize + 1}〜
                {Math.min(players.length, (currentPage + 1) * pageSize)}人
              </span>
              <button
                disabled={(currentPage + 1) * pageSize >= players.length}
                onClick={() => setPaging({ key: pageKey, page: currentPage + 1 })}
              >
                次へ
              </button>
            </div>
          )}
          <div className="rp-list-scroll">
            {groups
              .filter((g) => g.players.length)
              .map((group) => (
                <section key={group.id}>
                  <h2>
                    {group.label}
                    {group.own && <small>自球団</small>}
                    <span>
                      {group.players.length}人{players.length > pageSize ? '（表示分）' : ''}
                    </span>
                  </h2>
                  {group.players.map((p) => (
                    <PlayerPlate
                      key={p.playerId}
                      p={p}
                      selected={p.playerId === selected?.playerId}
                      onSelect={() => show(p.playerId)}
                    />
                  ))}
                </section>
              ))}
            {!players.length && (
              <p className="rp-no-results">該当する選手がいません。検索条件を変更してください。</p>
            )}
          </div>
        </div>
        {selected ? (
          <PlayerDetail
            c={c}
            back={back}
            p={selected}
            disabled={disabled}
            send={send}
            initialTab={initialTab}
          />
        ) : (
          <section className="r-empty">
            <h2>選手が見つかりません</h2>
            <button
              onClick={() => {
                position('');
                register('');
                setSearch('');
                setClubId('all');
                setRole('all');
              }}
            >
              検索条件をクリア
            </button>
          </section>
        )}
      </div>
    </section>
  );
}
