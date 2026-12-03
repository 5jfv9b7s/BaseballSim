import {
  MAX_TRADE_INITIAL_INPUT_BYTES,
  TRADE_INITIAL_INPUT_FORMAT,
  type TradeCreationSourceRef,
} from '../../world/trade-creation-types.ts';

type FieldKind = 'text' | 'integer' | 'signedInteger' | 'boolean' | 'foreign' | 'json';
type Path = (string | number)[];
export interface InitialDraftField {
  path: Path;
  label: string;
  kind: FieldKind;
  text: string;
}
export interface TradeInitialDraft {
  /** 入力だけの下書き。世界・会計の正本や交渉承認ではない。 */
  base: Record<string, unknown>;
  fields: Record<string, InitialDraftField>;
  players: { playerId: string; label: string; index: number }[];
  contracts: { playerId: string; index: number }[];
  budgets: { clubId: string; index: number }[];
}

export const draftFieldKey = (path: Path) => '/' + path.join('/');

function object(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(label + 'はオブジェクトで指定してください。');
  const result = value as Record<string, unknown>;
  if (Object.keys(result).length !== keys.length || keys.some((key) => !Object.hasOwn(result, key)))
    throw new Error(label + 'の項目がひな型と異なります。内容を確認してください。');
  return result;
}
function rows(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || value.length > 20000)
    throw new Error(label + 'は20,000行以下の配列で指定してください。');
  return value;
}
function id(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.length)
    throw new Error(label + 'が未入力か、文字列ではありません。');
  return value;
}
function checkSize(text: string) {
  if (new TextEncoder().encode(text).length > MAX_TRADE_INITIAL_INPUT_BYTES)
    throw new Error('初期入力は2MiB以下にしてください。');
}

/** JSONの数値を丸めたり、Infinityをnullへ変えて再出力しない。 */
function inputJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text, (_key, value: unknown) => {
      if (typeof value === 'number' && !Number.isSafeInteger(value))
        throw new Error(label + 'の数値は安全な整数で指定してください。');
      return value;
    });
  } catch (failure) {
    if (failure instanceof SyntaxError) throw new Error(label + 'のJSON構文を確認してください。');
    throw failure;
  }
}

/** 編集可能な形だけを検査。契約・予算・所属の適否は従来どおりWorkerが判定する。 */
export function readTradeInitialDraft(
  text: string,
  ref: TradeCreationSourceRef,
): TradeInitialDraft {
  checkSize(text);
  const base = object(
    inputJson(text, '初期入力'),
    ['format', 'source', 'asOf', 'playerFacts', 'finance'],
    '初期入力',
  );
  if (base.format !== TRADE_INITIAL_INPUT_FORMAT) throw new Error('未対応の初期入力形式です。');
  const source = object(
    base.source,
    [
      'localWorldId',
      'slotKind',
      'snapshotId',
      'storageRevision',
      'worldId',
      'seasonId',
      'currentDate',
    ],
    '元保存の参照',
  );
  if (Object.entries(ref).some(([key, value]) => source[key] !== value))
    throw new Error('選択中の元保存・保存版と異なる入力です。元保存を選び直してください。');
  const fields: TradeInitialDraft['fields'] = {};
  function add(path: Path, label: string, kind: FieldKind, value: unknown) {
    let display: string;
    if (kind === 'json') {
      if (value !== null && !Array.isArray(value))
        throw new Error(label + 'は配列かnullで指定してください。');
      display = JSON.stringify(value, null, 2);
    } else if (value === null) display = '';
    else if (
      (kind === 'text' && typeof value === 'string') ||
      ((kind === 'integer' || kind === 'signedInteger') &&
        typeof value === 'number' &&
        Number.isSafeInteger(value)) ||
      (kind === 'boolean' && typeof value === 'boolean') ||
      (kind === 'foreign' && (value === 'subject' || value === 'exempt'))
    )
      display = String(value);
    else throw new Error(label + 'の値を編集欄で扱えません。型を確認してください。');
    fields[draftFieldKey(path)] = { path, label, kind, text: display };
  }
  const asOf = object(base.asOf, ['date', 'order'], '所属基準');
  id(asOf.date, '所属基準日');
  add(['asOf', 'order'], '所属基準の同日内順序', 'integer', asOf.order);
  const players = rows(base.playerFacts, '選手資格').map((value, index) => {
    const row = object(
      value,
      ['playerId', 'label', 'canBat', 'canPitch', 'foreignBaseStatus'],
      '選手資格',
    );
    const playerId = id(row.playerId, '選手ID');
    if (typeof row.label !== 'string') throw new Error('選手の参照名は文字列で指定してください。');
    for (const key of ['canBat', 'canPitch'] as const)
      add(
        ['playerFacts', index, key],
        key === 'canBat' ? '打者として起用可能' : '投手として起用可能',
        'boolean',
        row[key],
      );
    add(
      ['playerFacts', index, 'foreignBaseStatus'],
      '外国人枠資格',
      'foreign',
      row.foreignBaseStatus,
    );
    return { playerId, label: row.label, index };
  });
  const finance = object(
    base.finance,
    ['salaryModelVersion', 'contractYears', 'ledger', 'budgets'],
    '初期会計',
  );
  if (finance.salaryModelVersion !== 'salary-day-proration-v1')
    throw new Error('未対応の給与モデルです。');
  const contracts = rows(finance.contractYears, '契約年度').map((value, index) => {
    const row = object(value, ['playerId', 'year'], '契約年度');
    const year = object(
      row.year,
      ['contractId', 'seasonId', 'salaryYen', 'guaranteed', 'applicableFrom', 'applicableUntil'],
      '年度契約',
    );
    const path: Path = ['finance', 'contractYears', index, 'year'];
    add([...path, 'contractId'], '契約ID', 'text', year.contractId);
    add([...path, 'seasonId'], '年度ID', 'text', year.seasonId);
    add([...path, 'salaryYen'], '年俸（円）', 'integer', year.salaryYen);
    add([...path, 'guaranteed'], '給与保証', 'boolean', year.guaranteed);
    add([...path, 'applicableFrom'], '適用開始日（含む）', 'text', year.applicableFrom);
    add([...path, 'applicableUntil'], '適用終了日（含まない）', 'text', year.applicableUntil);
    return { playerId: id(row.playerId, '契約の選手ID'), index };
  });
  const playerIds = new Set(players.map((p) => p.playerId));
  if (playerIds.size !== players.length) throw new Error('選手資格のIDが重複しています。');
  if (contracts.some((c) => !playerIds.has(c.playerId)))
    throw new Error('選手資格にない契約の選手IDがあります。');
  const ledger = object(finance.ledger, ['cashEntries', 'obligations'], '会計台帳');
  add(['finance', 'ledger', 'cashEntries'], '現金明細', 'json', ledger.cashEntries);
  add(['finance', 'ledger', 'obligations'], '給与等の債務', 'json', ledger.obligations);
  const budgets = rows(finance.budgets, '球団予算').map((value, index) => {
    const row = object(
      value,
      ['clubId', 'seasonId', 'openingBalance', 'holds', 'futureSeasons'],
      '球団予算',
    );
    const opening =
      row.openingBalance === null
        ? null
        : object(row.openingBalance, ['balanceYen', 'closedThrough'], '確定残高');
    const closed = opening
      ? object(opening.closedThrough, ['date', 'order'], '残高の確定時点')
      : null;
    const path: Path = ['finance', 'budgets', index];
    add([...path, 'seasonId'], '予算の年度ID', 'text', row.seasonId);
    add(
      [...path, 'openingBalance', 'balanceYen'],
      '確定残高（円）',
      'signedInteger',
      opening?.balanceYen ?? null,
    );
    add(
      [...path, 'openingBalance', 'closedThrough', 'date'],
      '残高確定日',
      'text',
      closed?.date ?? null,
    );
    add(
      [...path, 'openingBalance', 'closedThrough', 'order'],
      '残高確定の同日内順序',
      'integer',
      closed?.order ?? null,
    );
    add([...path, 'holds'], '仮確保', 'json', row.holds);
    add([...path, 'futureSeasons'], '将来年度の予算', 'json', row.futureSeasons);
    return { clubId: id(row.clubId, '予算の球団ID'), index };
  });
  if (new Set(budgets.map((b) => b.clubId)).size !== budgets.length)
    throw new Error('予算の球団IDが重複しています。');
  return { base, fields, players, contracts, budgets };
}

export function changeDraftField(
  draft: TradeInitialDraft,
  key: string,
  text: string,
): TradeInitialDraft {
  const field = draft.fields[key];
  if (!field) throw new Error('編集項目が見つかりません。');
  return { ...draft, fields: { ...draft.fields, [key]: { ...field, text } } };
}

function fieldValue(field: InitialDraftField): unknown {
  const text = field.text;
  if (text === '') return null;
  if (field.kind === 'text') return text;
  if (field.kind === 'integer' || field.kind === 'signedInteger') {
    const pattern = field.kind === 'signedInteger' ? /^-?(0|[1-9][0-9]*)$/ : /^(0|[1-9][0-9]*)$/;
    if (!pattern.test(text) || !Number.isSafeInteger(Number(text)))
      throw new Error(
        field.label +
          'は' +
          (field.kind === 'integer' ? '0以上の' : '') +
          '安全な整数で入力してください。空欄は未入力です。',
      );
    return Number(text);
  }
  if (field.kind === 'boolean') {
    if (text !== 'true' && text !== 'false') throw new Error(field.label + 'を選択してください。');
    return text === 'true';
  }
  if (field.kind === 'foreign') {
    if (text !== 'subject' && text !== 'exempt')
      throw new Error('外国人枠資格を選択してください。');
    return text;
  }
  const value = inputJson(text, field.label);
  if (value !== null && !Array.isArray(value))
    throw new Error(field.label + 'は配列かnullで指定してください。');
  return value;
}

export function draftFieldError(field: InitialDraftField): string {
  try {
    fieldValue(field);
    return '';
  } catch (failure) {
    return failure instanceof Error ? failure.message : '入力を確認してください。';
  }
}

/** 入力した値だけを反映する。未入力の数値を0・未取得の明細を[]へ変換しない。 */
export function writeTradeInitialDraft(draft: TradeInitialDraft): string {
  const value = structuredClone(draft.base);
  for (const field of Object.values(draft.fields)) {
    let target = value;
    for (const key of field.path.slice(0, -1)) {
      if (target[key] === null) target[key] = {};
      target = target[key] as Record<string, unknown>;
    }
    target[field.path.at(-1)!] = fieldValue(field);
  }
  // 空の残高入力は、未知の残高を表す元のnullのままにする。
  const finance = value.finance as Record<string, unknown>;
  for (const row of finance.budgets as Record<string, unknown>[]) {
    const opening = row.openingBalance as Record<string, unknown>;
    const closed = opening.closedThrough as Record<string, unknown>;
    if (opening.balanceYen === null && closed.date === null && closed.order === null)
      row.openingBalance = null;
  }
  const text = JSON.stringify(value, null, 2) + '\n';
  checkSize(text);
  return text;
}
