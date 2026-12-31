import { useEffect, useRef, useState } from 'react';
import type { Career } from '../types.ts';
import homeIcon from '../../ui/icons/home.svg';
import scheduleIcon from '../../ui/icons/schedule.svg';
import lineupIcon from '../../ui/icons/lineup.svg';
import teamIcon from '../../ui/icons/team.svg';
import statsIcon from '../../ui/icons/stats.svg';
import settingsIcon from '../../ui/icons/settings.svg';
export type Page =
  | 'training'
  | 'events'
  | 'annual'
  | 'market'
  | 'home'
  | 'schedule'
  | 'lineup'
  | 'players'
  | 'records'
  | 'saves';
export type Route = (page: Page, section?: string) => void;
const main = [
  ['home', 'ホーム', '日程・年間行事', homeIcon],
  ['lineup', '編成', '野手・投手', lineupIcon],
  ['players', 'チーム', '選手・育成・補強', teamIcon],
  ['records', '記録', '成績・大会・表彰', statsIcon],
  ['saves', 'システム', '保存・設定', settingsIcon],
] as const;
const links: Partial<Record<Page, [Page, string, string?][]>> = {
  home: [
    ['home', 'ホームに戻る'],
    ['schedule', '日程・試合詳細'],
    ['events', '年間行事'],
  ],
  lineup: [
    ['lineup', '野手オーダー', 'batters'],
    ['lineup', '投手オーダー', 'pitchers'],
  ],
  players: [
    ['players', '選手一覧'],
    ['training', '育成・練習'],
    ['market', 'トレード'],
    ['market', '自由契約'],
    ['market', '海外調査'],
    ['market', '方針・契約'],
    ['market', '移籍履歴'],
  ],
  saves: [
    ['saves', 'セーブ・ロード'],
    ['saves', '音響設定', 'audio'],
    ['saves', '設定・操作ヘルプ', 'help'],
    ['saves', '変更履歴', 'version'],
    ['saves', 'お問い合わせ・ご意見', 'contact'],
  ],
};
export function MainMenu({
  c,
  current,
  go,
  dock = false,
}: {
  c?: Career;
  current: Page;
  go: Route;
  dock?: boolean;
}) {
  const [open, show] = useState<Page>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const active =
    current === 'annual'
      ? 'records'
      : current === 'events' || current === 'schedule'
        ? 'home'
        : current === 'market' || current === 'training'
          ? 'players'
          : current;
  return (
    <>
      {c && !dock && (
        <button
          className="schedule-shortcut"
          aria-current={current === 'schedule' ? 'page' : undefined}
          onClick={() => go('schedule')}
        >
          <img src={scheduleIcon} alt="" />
          日程
          <span aria-hidden="true">›</span>
        </button>
      )}
      <nav
        data-playing={!!c}
        className={dock ? 'rh-menu main-five' : 'main-five'}
        aria-label="メインメニュー"
      >
        {main
          .filter(([id]) => c || id === 'home' || id === 'saves')
          .map(([id, name, sub, icon]) => (
            <button
              key={id}
              aria-label={name}
              aria-current={id === active ? 'page' : undefined}
              onClick={() =>
                !c || id === 'records' || (id === 'home' && !dock) ? go(id) : show(id)
              }
            >
              <img src={icon} alt="" />
              <span>
                {name}
                {dock && <small>{sub}</small>}
              </span>
            </button>
          ))}
      </nav>
      {open && (
        <dialog
          className="choice-board"
          ref={dialog}
          aria-label={main.find((m) => m[0] === open)![1] + 'メニュー'}
          onCancel={() => show(undefined)}
          onClick={(e) => {
            if (e.target === e.currentTarget) show(undefined);
          }}
        >
          <header>
            <strong>{main.find((m) => m[0] === open)![1]}</strong>
            <button onClick={() => show(undefined)}>閉じる ×</button>
          </header>
          <div>
            {links[open]
              ?.filter(([id]) => (id !== 'events' || c?.cycle) && (id !== 'market' || c?.market))
              .map(([id, label, target]) => (
                <button
                  key={label}
                  onClick={() => {
                    show(undefined);
                    go(id, target ?? (id === 'market' ? label : undefined));
                  }}
                >
                  {label}
                  <span aria-hidden="true">›</span>
                </button>
              ))}
          </div>
        </dialog>
      )}
    </>
  );
}
