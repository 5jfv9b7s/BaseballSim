import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readTradeInitialDraft,
  writeTradeInitialDraft,
  changeDraftField,
  draftFieldError,
} from '../src/ui/trade-play/trade-initial-draft.ts';
import { initialDraftFixture } from './helpers/trade-initial-draft-fixture.ts';

// D-115により実行は保留。入力の編集・損失防止の確認であり、交渉成立の試験ではない。

test('未知の資格・契約・残高・明細をnullのまま往復し、元入力を変えない', () => {
  const f = initialDraftFixture(),
    before = structuredClone(f.data);
  const draft = readTradeInitialDraft(f.text, f.ref);
  assert.deepEqual(JSON.parse(writeTradeInitialDraft(draft)), before);
  assert.deepEqual(draft.base, before);
  assert.ok(writeTradeInitialDraft(draft).endsWith('\n'));
});

test('明示した0・false・空配列と未入力を区別し、選んだ選手だけを編集する', () => {
  const f = initialDraftFixture(),
    original = readTradeInitialDraft(f.text, f.ref);
  let draft = changeDraftField(original, '/playerFacts/0/canPitch', 'false');
  draft = changeDraftField(draft, '/finance/contractYears/0/year/salaryYen', '0');
  draft = changeDraftField(draft, '/finance/ledger/cashEntries', '[]');
  const value = JSON.parse(writeTradeInitialDraft(draft));
  assert.equal(value.playerFacts[0].canPitch, false);
  assert.equal(value.playerFacts[1].canPitch, null);
  assert.equal(value.finance.contractYears[0].year.salaryYen, 0);
  assert.equal(value.finance.contractYears[1].year.salaryYen, null);
  assert.deepEqual(value.finance.ledger.cashEntries, []);
  assert.equal(value.finance.ledger.obligations, null);
  assert.deepEqual(original.base, f.data);
  assert.equal(original.fields['/playerFacts/0/canPitch']!.text, '');
});

test('別選手の編集後も無効な金額を保持し、前回の有効値で書き出さない', () => {
  const f = initialDraftFixture();
  let draft = readTradeInitialDraft(f.text, f.ref);
  draft = changeDraftField(draft, '/finance/contractYears/0/year/salaryYen', '100');
  draft = changeDraftField(draft, '/finance/contractYears/0/year/salaryYen', '1e6');
  draft = changeDraftField(draft, '/playerFacts/1/canBat', 'true');
  assert.equal(draft.fields['/finance/contractYears/0/year/salaryYen']!.text, '1e6');
  assert.throws(() => writeTradeInitialDraft(draft), /年俸.*整数/);
  draft = changeDraftField(draft, '/finance/contractYears/0/year/salaryYen', '');
  assert.equal(
    JSON.parse(writeTradeInitialDraft(draft)).finance.contractYears[0].year.salaryYen,
    null,
  );
});

test('残高は負数・0と部分未入力を保持し、全部空欄ならnullへ戻す', () => {
  const f = initialDraftFixture();
  let draft = readTradeInitialDraft(f.text, f.ref);
  const path = '/finance/budgets/0/openingBalance/balanceYen';
  draft = changeDraftField(draft, path, '-100');
  assert.deepEqual(JSON.parse(writeTradeInitialDraft(draft)).finance.budgets[0].openingBalance, {
    balanceYen: -100,
    closedThrough: { date: null, order: null },
  });
  draft = changeDraftField(draft, path, '0');
  assert.equal(
    JSON.parse(writeTradeInitialDraft(draft)).finance.budgets[0].openingBalance.balanceYen,
    0,
  );
  draft = changeDraftField(draft, path, '');
  assert.equal(JSON.parse(writeTradeInitialDraft(draft)).finance.budgets[0].openingBalance, null);
});

test('将来年度の契約と給与等の明細を削らず、再読込で全入力を保持する', () => {
  const f = initialDraftFixture(),
    value = JSON.parse(f.text);
  value.finance.contractYears.push({
    playerId: 'test-player-a',
    year: {
      contractId: 'contract-a',
      seasonId: 'future-test',
      salaryYen: 123,
      guaranteed: true,
      applicableFrom: '2027-02-01',
      applicableUntil: '2027-12-01',
    },
  });
  value.finance.ledger.obligations = [{ testMarker: '台帳はWorkerで検査', amountYen: 123 }];
  value.finance.budgets[1].futureSeasons = [
    { seasonId: 'future-test', guaranteedIncomeYen: null, minimumReplenishmentYen: 0 },
  ];
  const draft = readTradeInitialDraft(JSON.stringify(value), f.ref);
  const text = writeTradeInitialDraft(draft);
  assert.deepEqual(JSON.parse(text), value);
  assert.equal(writeTradeInitialDraft(readTradeInitialDraft(text, f.ref)), text);
});

test('小数・指数・安全範囲外の金額と配列以外の台帳を拒否し、下書きを消さない', () => {
  const f = initialDraftFixture(),
    original = readTradeInitialDraft(f.text, f.ref);
  for (const bad of ['-1', '1.5', '2e4', '9007199254740992']) {
    const draft = changeDraftField(original, '/finance/contractYears/0/year/salaryYen', bad);
    assert.match(draftFieldError(draft.fields['/finance/contractYears/0/year/salaryYen']!), /整数/);
    assert.throws(() => writeTradeInitialDraft(draft), /年俸/);
  }
  for (const bad of ['[', '{}', '0'])
    assert.throws(
      () => writeTradeInitialDraft(changeDraftField(original, '/finance/ledger/obligations', bad)),
      /債務/,
    );
  for (const bad of [
    '[{"amountYen":1e400}]',
    '[{"amountYen":9007199254740993}]',
    '[{"amountYen":1.1}]',
  ]) {
    assert.throws(
      () => writeTradeInitialDraft(changeDraftField(original, '/finance/ledger/obligations', bad)),
      /安全な整数/,
    );
    const imported = f.text.replace('"obligations": null', '"obligations": ' + bad);
    assert.throws(() => readTradeInitialDraft(imported, f.ref), /安全な整数/);
  }
  assert.deepEqual(JSON.parse(writeTradeInitialDraft(original)), f.data);
});

test('別の元保存・保存版・未知の追加項目・重複選手を隠して取り込まない', () => {
  const f = initialDraftFixture();
  for (const ref of [
    { ...f.ref, storageRevision: 2 },
    { ...f.ref, snapshotId: 'other' },
  ])
    assert.throws(() => readTradeInitialDraft(f.text, ref), /元保存/);
  const extra = { ...f.data, approvals: [] };
  assert.throws(() => readTradeInitialDraft(JSON.stringify(extra), f.ref), /項目/);
  const duplicate = JSON.parse(f.text);
  duplicate.playerFacts.push(duplicate.playerFacts[0]);
  assert.throws(() => readTradeInitialDraft(JSON.stringify(duplicate), f.ref), /重複/);
  assert.throws(() => readTradeInitialDraft(' '.repeat(2 * 1024 * 1024 + 1), f.ref), /2MiB/);
});

test('書出しも上限を守り、表示にない書換えパスを作れない', () => {
  const f = initialDraftFixture(),
    draft = readTradeInitialDraft(f.text, f.ref);
  assert.throws(() => changeDraftField(draft, '/source/storageRevision', '2'), /編集項目/);
  const huge = changeDraftField(
    draft,
    '/finance/contractYears/0/year/contractId',
    'あ'.repeat(2 * 1024 * 1024),
  );
  assert.throws(() => writeTradeInitialDraft(huge), /2MiB/);
});
