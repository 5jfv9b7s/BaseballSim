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
  listSaved,
  saveCareer,
  loadCareer,
  readGame,
  prepareGames,
  type PreparedGame,
} from './storage.ts';
import { ensure, integer } from '../engine/validation.ts';
import { REBOOT_VERSION, type Career, type RebootRequest, type RebootResponse } from './types.ts';

let career: Career | null = null,
  revision = 0,
  storageRevision = 0;
let unsaved = false,
  busy = false,
  paused = false;
const pendingGames = new Map<string, PreparedGame>();
const receipts = new Set<string>();
async function save(slot: 'auto' | 'manual') {
  ensure(career, '先にプレイを開始してください。');
  const result = await saveCareer(career, [...pendingGames.values()], storageRevision, slot);
  career = result.career;
  storageRevision = result.revision;
  unsaved = false;
  pendingGames.clear();
}
async function respond(
  requestId: string,
  ok: boolean,
  error?: string,
  game?: RebootResponse['game'],
) {
  const response: RebootResponse = {
    requestId,
    revision,
    ok,
    error,
    view: career ? { version: REBOOT_VERSION, career, storageRevision, unsaved } : null,
    plays: [],
    ...(game ? { game } : {}),
  };
  try {
    response.plays = await listSaved();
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
  const publishProgress = () => {
    if (!progress) return;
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
    if (request.kind === 'query') {
      /* 読取だけ。ゲームを生成しない。 */
    } else if (request.kind === 'new') {
      ensure(!unsaved, '未保存の変更を先に保存してください。');
      career = createCareer(
        crypto.randomUUID(),
        request.seed,
        request.controlledClubId,
        request.mode ?? 'managed',
      );
      storageRevision = 0;
      pendingGames.clear();
      unsaved = true;
      await save('auto');
    } else if (request.kind === 'load') {
      ensure(!unsaved, '未保存の変更を先に保存してください。');
      const loaded = await loadCareer(request.careerId, request.slot);
      career = loaded.career;
      storageRevision = loaded.revision;
      pendingGames.clear();
      unsaved = false;
    } else {
      ensure(career, '先に新規開始かロードを選んでください。');
      if (request.kind === 'save') await save(request.slot);
      else if (request.kind === 'game') {
        const game = await readGame(career, request.gameId);
        revision++;
        await respond(request.requestId, true, undefined, game);
        return;
      } else {
        ensure(!unsaved, '保存が完了していません。保存だけを再試行してください。');
        if (request.kind === 'advance') {
          integer(request.days, 1, 366, '進行日数');
          ensure(
            career.season.phase === 'regular',
            'ホームの進行ボタンから来季の準備へ進んでください。',
          );
          const level = request.competition ?? 'first';
          progress = beginAdvance(competitionView(career, level), request.days);
          publishProgress();
          try {
            for (let day = 0; day < request.days && career.season.phase === 'regular'; day++) {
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
              const next = await playDay(
                career,
                () => new Promise((resolve) => setTimeout(resolve, 0)),
              );
              // 圧縮失敗時も、未採用の日を世界へ反映しない。
              const prepared = await prepareGames(career.careerId, next.blocks);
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
              if (paused) break;
              await new Promise((resolve) => setTimeout(resolve, 0));
            }
          } catch (failure) {
            if (unsaved) {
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
          ensure(
            ['batting', 'pitching', 'fielding', 'rest'].includes(request.training),
            '練習を選択してください。',
          );
          const next = {
              ...career,
              players: career.players.map((p) => (p.playerId === request.playerId ? { ...p } : p)),
            },
            player = next.players.find((p) => p.playerId === request.playerId);
          ensure(
            player && player.clubId === career.controlledClubId && !player.retiredOn,
            '操作球団の現役選手を選択してください。',
          );
          player.training = request.training;
          career = next;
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
    await respond(
      request.requestId,
      false,
      failure instanceof Error ? failure.message : '処理できませんでした。',
    );
  } finally {
    busy = false;
  }
};
