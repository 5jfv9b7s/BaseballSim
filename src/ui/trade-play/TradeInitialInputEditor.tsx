import { useId, useState } from 'react';
import {
  changeDraftField,
  draftFieldError,
  draftFieldKey,
  type TradeInitialDraft,
} from './trade-initial-draft.ts';
import './trade-initial-input.css';

type Section = 'players' | 'budgets' | 'ledger';
type DraftChange = (draft: TradeInitialDraft) => void;

function Field({
  draft,
  path,
  disabled,
  onChange,
}: {
  draft: TradeInitialDraft;
  path: (string | number)[];
  disabled: boolean;
  onChange: DraftChange;
}) {
  const id = useId();
  const key = draftFieldKey(path);
  const field = draft.fields[key]!;
  const error = field.kind === 'json' ? '' : draftFieldError(field);
  const change = (value: string) => onChange(changeDraftField(draft, key, value));
  const select = field.kind === 'boolean' || field.kind === 'foreign';
  return (
    <div
      className={
        field.kind === 'json' ? 'initial-input-field initial-input-json' : 'initial-input-field'
      }
    >
      <label htmlFor={id}>{field.label}</label>
      {field.kind === 'json' ? (
        <>
          <textarea
            id={id}
            value={field.text}
            disabled={disabled}
            spellCheck={false}
            rows={8}
            onChange={(e) => change(e.target.value)}
            aria-describedby={id + '-hint'}
          />
          <small id={id + '-hint'}>
            未取得はnull。対象なしと確認できた場合だけ[]。構文は検査・書出し時に確認します。
          </small>
          <div className="trade-play-actions">
            <button
              type="button"
              className="secondary"
              disabled={disabled || field.text === 'null'}
              onClick={() => change('null')}
            >
              未取得にする
            </button>
            <button
              type="button"
              className="secondary"
              disabled={disabled || field.text.trim() !== 'null'}
              onClick={() => change('[]')}
            >
              対象なしを明示（空配列）
            </button>
          </div>
        </>
      ) : select ? (
        <select
          id={id}
          value={field.text}
          disabled={disabled}
          onChange={(e) => change(e.target.value)}
        >
          <option value="">未入力</option>
          {field.kind === 'boolean' ? (
            <>
              <option value="true">はい</option>
              <option value="false">いいえ</option>
            </>
          ) : (
            <>
              <option value="subject">外国人枠の対象</option>
              <option value="exempt">外国人枠の対象外</option>
            </>
          )}
        </select>
      ) : (
        <input
          id={id}
          type="text"
          value={field.text}
          disabled={disabled}
          inputMode={
            field.kind === 'integer'
              ? 'numeric'
              : field.kind === 'signedInteger'
                ? 'decimal'
                : 'text'
          }
          placeholder={
            field.kind === 'text' && field.label.includes('日') ? 'YYYY-MM-DD' : '未入力'
          }
          aria-invalid={!!error}
          aria-describedby={error ? id + '-error' : undefined}
          onChange={(e) => change(e.target.value)}
        />
      )}
      {error && (
        <small id={id + '-error'} className="error">
          {error}
        </small>
      )}
    </div>
  );
}

/** 編集するのは未確定入力だけ。送信・交渉成立・保存は親の明示操作で行う。 */
export function TradeInitialInputEditor({
  draft,
  disabled,
  onChange,
}: {
  draft: TradeInitialDraft;
  disabled: boolean;
  onChange: DraftChange;
}) {
  const [section, setSection] = useState<Section>('players');
  const [query, setQuery] = useState('');
  const [playerIndex, setPlayerIndex] = useState(0);
  const [budgetIndex, setBudgetIndex] = useState(0);
  const search = query.toLocaleLowerCase('ja-JP');
  const players = draft.players.filter((p) =>
    (p.label + ' ' + p.playerId).toLocaleLowerCase('ja-JP').includes(search),
  );
  const player = players.find((p) => p.index === playerIndex) ?? players[0];
  const budget = draft.budgets[budgetIndex];
  const field = (path: (string | number)[]) => (
    <Field
      key={draftFieldKey(path)}
      draft={draft}
      path={path}
      disabled={disabled}
      onChange={onChange}
    />
  );
  return (
    <div className="initial-input-editor">
      <div className="trade-play-heading">
        <h3>初期入力を編集</h3>
        <span>
          {draft.players.length}選手 ／ {draft.contracts.length}契約年度 ／ {draft.budgets.length}
          球団
        </span>
      </div>
      <p>
        空欄は未入力です。0円・「いいえ」・「対象なし」は確認した値を明示してください。編集だけではプレイを保存しません。続きは「編集中のJSONを書き出す」で残せます。
      </p>
      <div className="initial-input-basis">
        <p>
          所属基準日：<strong>{String((draft.base.asOf as { date: string }).date)}</strong>
        </p>
        {field(['asOf', 'order'])}
      </div>
      <div
        className="trade-play-actions initial-input-sections"
        role="group"
        aria-label="初期入力の表示項目"
      >
        {(
          [
            ['players', '選手・契約'],
            ['budgets', '球団・残高'],
            ['ledger', '現金・債務'],
          ] as const
        ).map(([value, label]) => (
          <button
            type="button"
            key={value}
            className={section === value ? 'primary' : 'secondary'}
            aria-pressed={section === value}
            onClick={() => setSection(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {section === 'players' && (
        <section aria-label="選手資格と年度契約">
          <div className="initial-input-picker">
            <label>
              選手検索
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="名前・選手ID"
              />
            </label>
            <label>
              編集する選手
              <select
                value={player?.index ?? ''}
                onChange={(e) => {
                  if (e.target.value !== '') setPlayerIndex(Number(e.target.value));
                }}
              >
                <option value="" disabled>
                  選手を選択
                </option>
                {players.map((p) => (
                  <option key={p.playerId} value={p.index}>
                    {p.label || p.playerId} ／ {p.playerId}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!players.length && <p>検索に一致する選手がいません。</p>}
          {player && (
            <>
              <h4>{player.label || player.playerId}</h4>
              <code>{player.playerId}</code>
              <div className="initial-input-fields">
                {field(['playerFacts', player.index, 'canBat'])}
                {field(['playerFacts', player.index, 'canPitch'])}
                {field(['playerFacts', player.index, 'foreignBaseStatus'])}
              </div>
              {draft.contracts
                .filter((c) => c.playerId === player.playerId)
                .map((c, i) => (
                  <fieldset key={c.index} className="initial-input-contract">
                    <legend>年度契約 {i + 1}</legend>
                    <div className="initial-input-fields">
                      {(
                        [
                          'contractId',
                          'seasonId',
                          'salaryYen',
                          'guaranteed',
                          'applicableFrom',
                          'applicableUntil',
                        ] as const
                      ).map((key) => field(['finance', 'contractYears', c.index, 'year', key]))}
                    </div>
                  </fieldset>
                ))}
              {!draft.contracts.some((c) => c.playerId === player.playerId) && (
                <p className="error">
                  この選手の年度契約がありません。JSONで契約行を追加して読み込み直してください。
                </p>
              )}
              <p className="hint">
                給与債務の金額・負担期間・支払済額は「現金・債務」で入力します。年俸の編集では自動生成しません。
              </p>
            </>
          )}
        </section>
      )}
      {section === 'budgets' && (
        <section aria-label="球団の初期会計">
          <label>
            編集する球団
            <select
              value={budget ? budgetIndex : ''}
              onChange={(e) => setBudgetIndex(Number(e.target.value))}
            >
              {!budget && <option value="">球団がありません</option>}
              {draft.budgets.map((b) => (
                <option key={b.clubId} value={b.index}>
                  {b.clubId}
                </option>
              ))}
            </select>
          </label>
          {budget && (
            <>
              <h4>{budget.clubId}</h4>
              <div className="initial-input-fields">
                {field(['finance', 'budgets', budget.index, 'seasonId'])}
                {field(['finance', 'budgets', budget.index, 'openingBalance', 'balanceYen'])}
                {field([
                  'finance',
                  'budgets',
                  budget.index,
                  'openingBalance',
                  'closedThrough',
                  'date',
                ])}
                {field([
                  'finance',
                  'budgets',
                  budget.index,
                  'openingBalance',
                  'closedThrough',
                  'order',
                ])}
              </div>
              <p>
                確定残高と確定時点を入力します。使用可能予算はWorkerの検査後に計算して表示します。
              </p>
              {field(['finance', 'budgets', budget.index, 'holds'])}
              {field(['finance', 'budgets', budget.index, 'futureSeasons'])}
            </>
          )}
        </section>
      )}
      {section === 'ledger' && (
        <section aria-label="会計台帳の入力">
          <h4>現金明細と債務</h4>
          <p>
            全選手・球団で共通の台帳です。給与の負担期間・支払履歴を推測せず、確認した明細を入力します。
          </p>
          {field(['finance', 'ledger', 'cashEntries'])}
          {field(['finance', 'ledger', 'obligations'])}
        </section>
      )}
    </div>
  );
}
