import { useDraftField } from './drafts.ts';
import { useEffect, useRef, useState } from 'react';
import type { Career, CareerClub } from '../types.ts';
import { playerName as name, money, salaryText, salaryToYen } from './format.ts';

/** 独立したナビ項目ではなく、ホームの進行ボタンから開く年度更新の確認。 */
export function OffseasonDialog({
  c,
  club,
  open,
  disabled,
  onClose,
  onOpenPlayer,
  onConfirm,
}: {
  c: Career;
  club: CareerClub;
  open: boolean;
  disabled: boolean;
  onClose: () => void;
  onOpenPlayer: (id: string) => void;
  onConfirm: (salaries: Record<string, number>) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [salaries, setSalaries] = useDraftField<Record<string, string>>('salaries', {});
  const [ack, setAck] = useState(false);
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open) dialog.current?.close();
  }, [open]);
  const renew = c.players.filter(
    (p) => p.clubId === club.clubId && !p.retiredOn && !c.season.retiringIds.includes(p.playerId),
  );
  const contractSalaries = Object.fromEntries(
    renew.map((p) => [
      p.playerId,
      salaries[p.playerId] ?? salaryText(p.contracts.at(-1)!.salaryYen),
    ]),
  );
  const salariesValid = Object.values(contractSalaries).every((value) =>
    Number.isSafeInteger(salaryToYen(value)),
  );
  return (
    <dialog
      ref={dialog}
      className="r-off-flow"
      aria-labelledby="r-off-flow-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!disabled) onClose();
      }}
    >
      <header className="r-heading">
        <div>
          <p className="r-kicker">NEXT SEASON</p>
          <h1 id="r-off-flow-title">来季の準備</h1>
        </div>
        <button disabled={disabled} onClick={onClose}>
          戻る
        </button>
      </header>
      <h2>
        {c.season.year} → {c.season.year + 1}
      </h2>
      <p>
        試作では38歳以上が引退し、引退した人数・役割に合わせて架空の新人を補充します。自由契約・FA・ドラフト競争は工事中です。
      </p>
      <h3>引退と新人補充</h3>
      <div className="r-roster">
        {c.season.retiringIds
          .filter((id) => c.players.find((p) => p.playerId === id)!.clubId === club.clubId)
          .map((id) => {
            const p = c.players.find((v) => v.playerId === id)!,
              index = c.season.retiringIds.indexOf(id),
              n = c.season.recruits[index]!;
            return (
              <div key={id}>
                <button onClick={() => onOpenPlayer(id)}>{name(p)} / 引退予定</button>
                <b>→ {name(n)}</b>
                <small>
                  {n.profile.primaryPosition} / 18歳 / {money(n.contracts[0]!.salaryYen)}
                </small>
              </div>
            );
          })}
      </div>
      <h3>自球団の契約更新</h3>
      <p>
        初期表示は今季と同じ年俸です。変更した条件を確認して翌年へ進みます。選手側の受諾交渉は工事中です。
      </p>
      <div className="r-table">
        <table>
          <thead>
            <tr>
              <th>選手</th>
              <th>今季</th>
              <th>来季（万円）</th>
            </tr>
          </thead>
          <tbody>
            {renew.map((p) => (
              <tr key={p.playerId}>
                <th>{name(p)}</th>
                <td>{money(p.contracts.at(-1)!.salaryYen)}</td>
                <td>
                  <label>
                    <span className="r-sr-only">{name(p)}の来季年俸</span>
                    <input
                      inputMode="decimal"
                      disabled={disabled}
                      value={contractSalaries[p.playerId]}
                      onChange={(e) => {
                        setSalaries({ ...salaries, [p.playerId]: e.target.value });
                        setAck(false);
                      }}
                    />
                  </label>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        更新給与：
        {salariesValid
          ? money(Object.values(contractSalaries).reduce((n, v) => n + salaryToYen(v), 0))
          : '万円単位で小数4桁まで入力してください'}{' '}
        ＋ 新人給与 ／ 現金：{money(club.cashYen)}
      </p>
      <label className="r-check">
        <input
          type="checkbox"
          checked={ack}
          disabled={disabled || !salariesValid}
          onChange={(e) => setAck(e.target.checked)}
        />
        引退・補充・更新条件を確認しました
      </label>
      <button
        className="r-primary"
        disabled={disabled || !ack || !salariesValid}
        onClick={() =>
          onConfirm(
            Object.fromEntries(
              Object.entries(contractSalaries).map(([id, value]) => [id, salaryToYen(value)]),
            ),
          )
        }
      >
        条件を確定して{c.season.year + 1}年度へ
      </button>
    </dialog>
  );
}
