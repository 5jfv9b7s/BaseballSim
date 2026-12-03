import type { TradeCreationSourceRef } from '../../src/world/trade-creation-types.ts';

/** 入力欄の試験専用。実在選手の資格・初期資金として同梱しない。 */
export function initialDraftFixture() {
  const ref: TradeCreationSourceRef = {
    localWorldId: 'draft-source',
    slotKind: 'manual',
    snapshotId: 'draft-snapshot',
    storageRevision: 1,
  };
  const data = {
    format: 'trade-initial-input-v1',
    source: { ...ref, worldId: 'draft-world', seasonId: 'season-test', currentDate: '2026-03-01' },
    asOf: { date: '2026-03-01', order: null },
    playerFacts: ['test-player-a', 'test-player-b'].map((playerId, i) => ({
      playerId,
      label: i ? '試験 乙' : '試験 甲',
      canBat: null,
      canPitch: null,
      foreignBaseStatus: null,
    })),
    finance: {
      salaryModelVersion: 'salary-day-proration-v1',
      contractYears: ['test-player-a', 'test-player-b'].map((playerId) => ({
        playerId,
        year: {
          contractId: null,
          seasonId: 'season-test',
          salaryYen: null,
          guaranteed: null,
          applicableFrom: null,
          applicableUntil: null,
        },
      })),
      ledger: { cashEntries: null, obligations: null },
      budgets: ['test-club-a', 'test-club-b'].map((clubId) => ({
        clubId,
        seasonId: 'season-test',
        openingBalance: null,
        holds: null,
        futureSeasons: null,
      })),
    },
  };
  return { ref, data, text: JSON.stringify(data, null, 2) };
}
