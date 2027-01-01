// WebKitで保存モジュールからWorkerの入口が再読込され、受付状態が初期化されるのを防ぐ。
import { assignTraining } from './training.ts';
import * as transfer from './portable.ts';
// 認証付きの配信でも新規開始時に追加のモジュール取得を必要としない。
// 名簿の生成自体は通常日程の新規開始時に限る。
import { assessedRoster } from '../data/reboot/initial-2026/index.ts';
import { flexRules } from '../../config/reboot/flex.ts';
import { reliefLoad } from '../../config/reboot/relief-load.ts';
import { balanceRules925 } from '../../config/reboot/balance.ts';
import { enableIndividuality } from './individuality.ts';
import { enableBalance } from './balance.ts';
import { springBatch, startCycle } from './cycle.ts';
import { changeCamp } from './camp.ts';
import { annualRules } from '../../config/reboot/annual.ts';
import { newMarket, command } from './market.ts';
import { draftStep } from './draft.ts';
import { competitionView } from './competition.ts';
import {
  beginAdvance,
  dayMatches,
  scheduleBoard,
  type AdvanceProgress,
  type AdvanceProgressMessage,
} from './schedule.ts';
import { commitFormation } from './management.ts';
import { createCareer, playDay, rollover, changeLineup } from './career.ts';
import {
  deferArchives,
  listSaved,
  saveCareer,
  resumeSlot,
  copyManual,
  deleteSlot,
  catalogToken,
  readGame,
  prepareGames,
  type PreparedGame,
} from './storage.ts';
import { ensure, integer } from '../engine/validation.ts';
import { REBOOT_VERSION, type Career, type RebootRequest, type RebootResponse } from './types.ts';

let career: Career | null = null,
  revision = 0,
  storageRevision = 0;
let snapshotId: string | undefined;
let token: string | undefined;
let knownArchives: string[] = [];
let preserveAuto = false;
let unsaved = false,
  busy = false,
  paused = false;
const pendingGames = new Map<string, PreparedGame>();
const receipts = new Set<string>();
function storageError(failure: unknown) {
  const msg = failure instanceof Error ? failure.name + ' ' + failure.message : '';
  if (/QuotaExceeded|quota|disk space/i.test(msg))
    return '保存容量が不足しています。端末の空き容量を確保してから再試行してください。このサイトのデータを消すと保存も失われます。';
  if (/AbortError|InvalidStateError|UnknownError|DatabaseClosed|OpenFailed/.test(msg))
    return '保存領域を利用できません。他のタブやブラウザーの保存設定を確認して再試行してください。';
  return failure instanceof Error ? failure.message : '処理できませんでした。';
}
async function save(slot: Exclude<import('./types.ts').SaveSlot, 'previousAuto'> | 'newManual') {
  ensure(career, '先にプレイを開始してください。');
  if (!unsaved && slot !== 'auto' && slot !== 'newManual' && token && snapshotId) {
    const copy = await copyManual(career.careerId, snapshotId, slot, storageRevision, token);
    token = copy.token;
    storageRevision = copy.revision;
    return;
  }
  // 別タブとの競合時には別の空き枠へ退避できる。既存枠の上書きは許可しない。
  let expected = storageRevision;
  if (slot === 'newManual') {
    const id = career.careerId;
    expected = (await listSaved()).find((p) => p.careerId === id)?.revision ?? storageRevision;
  }
  const result = await saveCareer(
    career,
    [...pendingGames.values()],
    expected,
    slot,
    slot === 'newManual' ? undefined : token,
    preserveAuto,
  );
  preserveAuto = slot === 'newManual';
  token = result.token;
  career = deferArchives(result.career);
  storageRevision = result.revision;
  snapshotId = result.snapshotId;
  unsaved = false;
  pendingGames.clear();
}
async function respond(
  requestId: string,
  ok: boolean,
  error?: string,
  game?: RebootResponse['game'],
  extra: Pick<RebootResponse, 'backup' | 'notice'> = {},
) {
  const response: RebootResponse = {
    requestId,
    revision,
    ok,
    error,
    view: career ? { version: REBOOT_VERSION, career, storageRevision, snapshotId, unsaved } : null,
    plays: [],
    ...extra,
    ...(game ? { game } : {}),
  };
  try {
    response.plays = await listSaved();
    token ??= catalogToken(response.plays);
    if (response.view && knownArchives.length) {
      const current = response.view.career;
      let reuse = 0;
      while (
        knownArchives[reuse] &&
        knownArchives[reuse] === current.archives[reuse]?.summary?.summaryRef
      )
        reuse++;
      if (reuse) {
        response.reuseArchives = reuse;
        response.view.career = { ...current, archives: current.archives.slice(reuse) };
      }
    }
  } catch (failure) {
    response.ok = false;
    response.error = [error, failure instanceof Error ? failure.message : '保存一覧を開けません。']
      .filter(Boolean)
      .join(' ');
  }
  postMessage(response);
}
self.onmessage = async (event: MessageEvent<RebootRequest | { kind: 'pause' }>) => {
  const request = event.data;
  if (request.kind === 'pause') {
    paused = true;
    return;
  }
  if (busy) {
    postMessage({
      requestId: request.requestId,
      revision,
      ok: false,
      error: '進行が終わるまでお待ちください。',
      view: null,
      plays: [],
    });
    return;
  }
  busy = true;
  paused = false;
  let progress: AdvanceProgress | null = null;
  // 1球の計算を変えず、短時間に連続する中間描画とタスク切替だけをまとめる。
  let lastFrame = -Infinity,
    lastYield = performance.now();
  const yieldIfNeeded = async () => {
    if (performance.now() - lastYield < 30) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    lastYield = performance.now();
  };
  const publishProgress = () => {
    if (!progress) return;
    if (
      progress.stage !== 'saving' &&
      progress.completedDays > 0 &&
      performance.now() - lastFrame < 50
    )
      return;
    lastFrame = performance.now();
    const message: AdvanceProgressMessage = {
      kind: 'advance-progress',
      requestId: request.requestId,
      revision,
      progress,
    };
    postMessage(message);
  };
  try {
    ensure(
      typeof request.requestId === 'string' && !receipts.has(request.requestId),
      '同じ指示を再実行しません。',
    );
    ensure(
      request.expectedRevision === revision,
      '画面の状態が変わっています。指示は実行していません。',
    );
    receipts.add(request.requestId);
    knownArchives = request.archiveKeys ?? [];
    if (request.kind === 'export' || request.kind === 'import' || request.kind === 'convert') {
      const report = (done: number, total: number) =>
        postMessage({
          kind: 'transfer-progress',
          requestId: request.requestId,
          revision,
          done,
          total,
        });
      const extra: Pick<RebootResponse, 'backup' | 'notice'> = {};
      if (request.kind === 'export') {
        if (request.handle) {
          const file = await request.handle.createWritable();
          try {
            await transfer.exportSlot(
              request.careerId,
              request.slot,
              report,
              (part) => file.write(part),
              request.snapshotId,
            );
            await file.close();
            extra.notice = 'ファイルに書き出しました。';
          } catch (error) {
            await file.abort().catch(() => {});
            throw error;
          }
        } else {
          extra.backup = await transfer.exportSlot(
            request.careerId,
            request.slot,
            report,
            undefined,
            request.snapshotId,
          );
          extra.notice = 'バックアップのダウンロードを開始しました。';
        }
      } else {
        ensure(!unsaved, '未保存の変更を先に保存してください。');
        const added =
          request.kind === 'import'
            ? await transfer.importSlot(request.file, report)
            : await transfer.convertSlot(request.careerId, request.slot, report);
        token = added.token;
        extra.notice = '検査完了　空き手動枠に追加しました。';
      }
      revision++;
      await respond(request.requestId, true, undefined, undefined, extra);
      return;
    }
    if (request.kind === 'query') {
      if (!career) {
        await transfer.recoverImports();
        token = undefined;
      }
    } else if (request.kind === 'delete') {
      ensure(!unsaved && token, '一覧を読み直してください。');
      ensure(
        request.careerId !== career?.careerId || request.slot !== 'auto',
        'プレイ中の自動保存は削除できません。',
      );
      const result = await deleteSlot(request.careerId, request.slot, token);
      if (career?.careerId === request.careerId) storageRevision = result.revision;
      token = result.token;
    } else if (request.kind === 'new') {
      ensure(!unsaved, '未保存の変更を先に保存してください。');
      career = createCareer(
        crypto.randomUUID(),
        request.seed,
        request.controlledClubId,
        request.mode ?? 'managed',
        undefined,
        true,
        request.mode === 'pennant' ? assessedRoster() : undefined,
      );
      if (career.draftConfig) {
        newMarket(career);
        career.annual = structuredClone(annualRules);
        enableBalance(career, balanceRules925);
        enableIndividuality(career);
        career.flex = structuredClone(flexRules);
        career.reliefLoad = structuredClone(reliefLoad);
        startCycle(career);
      }
      storageRevision = 0;
      snapshotId = undefined;
      pendingGames.clear();
      unsaved = true;
      preserveAuto = !!request.protect;
      await save('auto');
    } else if (request.kind === 'load') {
      ensure(!unsaved, '未保存の変更を先に保存してください。');
      const loaded = await resumeSlot(request.careerId, request.slot, token, request.protect);
      token = loaded.token;
      preserveAuto = false;
      career = loaded.career;
      storageRevision = loaded.revision;
      snapshotId = loaded.snapshotId;
      pendingGames.clear();
      unsaved = false;
    } else {
      ensure(career, '先に新規開始かロードを選んでください。');
      if (request.kind === 'save') {
        await save(request.slot);
        if (request.slot !== 'auto') {
          revision++;
          await respond(request.requestId, true, undefined, undefined, {
            notice:
              request.slot === 'newManual' ? '空き枠に退避しました。' : '手動保存が完了しました。',
          });
          return;
        }
      } else if (request.kind === 'game') {
        const game = await readGame(career, request.gameId);
        revision++;
        await respond(request.requestId, true, undefined, game);
        return;
      } else {
        ensure(!unsaved, '保存が完了していません。保存だけを再試行してください。');
        const spring = springBatch(career.season);
        if (spring)
          ensure(
            !['lineup', 'formation'].includes(request.kind),
            '春季の編成は自動です。開幕後に変更してください。',
          );
        if (request.kind === 'camp') {
          career = changeCamp(career, request.action);
          unsaved = true;
        } else if (request.kind === 'market') {
          career = command(career, request.action);
          unsaved = true;
        } else if (request.kind === 'advance') {
          ensure(spring || !career.market?.interrupt, '補強のお知らせを確認してください。');
          integer(request.days, 1, 366, '進行日数');
          const days = spring?.days ?? request.days;
          ensure(
            career.season.phase === 'regular',
            'ホームの進行ボタンから来季の準備へ進んでください。',
          );
          const level = request.competition ?? 'first';
          progress = beginAdvance(competitionView(career, level), days);
          publishProgress();
          let writingCheckpoint = false;
          try {
            for (let day = 0; day < days && career.season.phase === 'regular'; day++) {
              if (paused) break;
              const date = career.season.dates[career.season.dayIndex]!;
              if (day > 0) {
                progress = {
                  ...progress,
                  date,
                  matches: dayMatches(competitionView(career, level), date),
                };
                publishProgress();
              }
              const next = await playDay(career, yieldIfNeeded);
              // 進行中の対戦は勝敗に応じて次の日程を追加する。
              if (next.career.season.post) {
                const s = next.career.season;
                const remaining = Math.min(days - day - 1, s.dates.length - s.dayIndex);
                progress = {
                  ...progress,
                  totalDays: day + 1 + remaining,
                  targetDate: s.dates[s.dayIndex + remaining - 1]!,
                };
              }
              // 圧縮失敗時も、未採用の日を世界へ反映しない。
              const prepared = await prepareGames(career.careerId, next.blocks, career);
              career = next.career;
              unsaved = true;
              prepared.forEach((block) => pendingGames.set(block.gameId, block));
              // 個人能力・過年度・原記録は送らず、確定した当日結果と順位だけ通知する。
              progress = {
                ...progress,
                board: scheduleBoard(competitionView(career, level)),
                completedDays: day + 1,
                matches: dayMatches(competitionView(career, level), date),
              };
              publishProgress();
              if (paused || (!spring && career.market?.interrupt)) break;
              // 1日を分割しない。途中保存の失敗は外側で通知し、保存だけを再試行する。
              if (
                !spring &&
                day + 1 < days &&
                pendingGames.size >= 300 &&
                career.season.phase === 'regular'
              ) {
                writingCheckpoint = true;
                await save('auto');
                writingCheckpoint = false;
                if (paused) break;
              }
              await new Promise((resolve) => setTimeout(resolve, 0));
            }
          } catch (failure) {
            if (unsaved && !writingCheckpoint) {
              progress = { ...progress, stage: 'saving' };
              publishProgress();
              await save('auto');
            }
            throw failure;
          }
        } else if (request.kind === 'draft') {
          career = draftStep(career, request.year, request.action);
          unsaved = true;
        } else if (request.kind === 'rollover') {
          career = rollover(career, request.year, request.salaries);
          unsaved = true;
        } else if (request.kind === 'formation') {
          career = commitFormation(career, request.draft);
          unsaved = true;
        } else if (request.kind === 'lineup') {
          career = changeLineup(career, request.slot, request.playerId);
          unsaved = true;
        } else if (request.kind === 'training') {
          career = assignTraining(career, request);
          unsaved = true;
        } else throw new Error('未対応の新版指示です。');
        if (unsaved) {
          if (progress) {
            progress = { ...progress, stage: 'saving' };
            publishProgress();
          }
          await save('auto');
        }
      }
    }
    revision++;
    await respond(request.requestId, true);
  } catch (failure) {
    revision++;
    const context = progress ? progress.date + '・' + progress.completedDays + '日完了 ／ ' : '';
    await respond(request.requestId, false, context + storageError(failure));
  } finally {
    busy = false;
  }
};
