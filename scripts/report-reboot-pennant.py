"""長期実測JSONから再生成可能な表・グラフを作る。ゲームの計算や保存は変更しない。"""

import csv
import json
import os
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / ".tmp/report-python"))
os.environ.setdefault("MPLCONFIGDIR", str(root / ".tmp/report-matplotlib"))
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager

source = (
    Path(sys.argv[1])
    if len(sys.argv) > 1
    else root / ".tmp/reboot-qa/long-pennant-corrected/report.json"
)
target = root / "reports/reboot-pennant-2026-12-24"
data = json.loads(source.read_text(encoding="utf-8"))
rows = data["reports"]
assert (
    len(rows) == 10 and rows[-1]["totalGames"] == 8580
), "修正後10年の測定完了を待ってください"
assert {p["years"] for p in data["checkpoints"]} == {
    1,
    5,
    10,
}, "保存再開の照合が完了していません"
baseline = json.loads(
    (root / ".tmp/reboot-qa/long-pennant/report.json").read_text(encoding="utf-8")
)
assert len(baseline["reports"]) == 10, "比較用10年の測定完了を待ってください"
target.mkdir(parents=True, exist_ok=True)
(target / "baseline-results.json").write_text(
    json.dumps(baseline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
for r in rows:
    # 初期テンプレートには開幕時17歳の選手もいる。22歳以下の群へ漏れなく数える。
    missing = r["active"] - sum(g["count"] for g in r["ageGroups"])
    r["ageGroups"][0]["count"] += missing
    r["ageGroups"][0]["from"] = 0
(target / "results.json").write_text(
    json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
for font in [Path("C:/Windows/Fonts/meiryo.ttc"), Path("C:/Windows/Fonts/YuGothM.ttc")]:
    if font.exists():
        font_manager.fontManager.addfont(str(font))
        plt.rcParams["font.family"] = font_manager.FontProperties(
            fname=str(font)
        ).get_name()
        break
plt.rcParams.update(
    {
        "axes.unicode_minus": False,
        "font.size": 10,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "grid.alpha": 0.2,
        "figure.facecolor": "white",
    }
)
years = [r["year"] for r in rows]


def finish(fig, name):
    fig.tight_layout(pad=1.6)
    fig.savefig(target / f"{name}.png", dpi=160, bbox_inches="tight")
    fig.savefig(target / f"{name}.svg", bbox_inches="tight")
    plt.close(fig)


def year_axis(ax):
    ax.set_xticks(years)
    ax.tick_params(axis="x", rotation=45)
    ax.set_xlabel("年度")


a, axes = plt.subplots(2, 2, figsize=(12.8, 8))
for ax, key, title, color in [
    (axes[0, 0], "batterAverage", "打率：200打席以上", "#127c92"),
    (axes[0, 1], "pitcherERA", "防御率：30投球回以上", "#a45c25"),
]:
    ax.plot(
        years, [r[key]["median"] for r in rows], marker="o", color=color, label="中央値"
    )
    ax.fill_between(
        years,
        [r[key]["p10"] for r in rows],
        [r[key]["p90"] for r in rows],
        color=color,
        alpha=0.17,
        label="10〜90%点",
    )
    ax.set_title(title)
    ax.set_ylim(bottom=0)
    ax.legend(loc="best")
    year_axis(ax)
axes[1, 0].plot(
    years,
    [r["runsPerTeamGame"] for r in rows],
    marker="o",
    label="1球団1試合の得点",
    color="#315d9c",
)
axes[1, 0].plot(
    years,
    [r["homeRunsPerTeamGame"] for r in rows],
    marker="s",
    label="1球団1試合の本塁打",
    color="#a45c25",
)
axes[1, 0].set_title("試合の得点と本塁打")
axes[1, 0].set_ylim(bottom=0)
axes[1, 0].legend()
year_axis(axes[1, 0])
for key, label, color in [
    ("contact", "対右ミート", "#127c92"),
    ("power", "対右パワー", "#315d9c"),
    ("stamina", "スタミナ", "#a45c25"),
]:
    axes[1, 1].plot(
        years,
        [r["abilities"][key]["mean"] for r in rows],
        marker="o",
        label=label,
        color=color,
    )
axes[1, 1].set_title("現役全員の実能力平均（0〜120）")
axes[1, 1].set_ylim(0, 120)
axes[1, 1].legend()
year_axis(axes[1, 1])
a.suptitle("通常日程の連続10年：実v11 / 12球団 / 年間858試合", fontsize=14)
finish(a, "performance")
a, axes = plt.subplots(2, 2, figsize=(12.8, 8))
labels = ["22歳以下", "23〜27歳", "28〜32歳", "33〜37歳", "38歳以上"]
axes[0, 0].stackplot(
    years,
    *[[r["ageGroups"][i]["count"] for r in rows] for i in range(5)],
    labels=labels,
    colors=["#cde8ef", "#78bccb", "#315d9c", "#805c9d", "#b1713c"],
)
axes[0, 0].set_ylim(0, 840)
axes[0, 0].set_title("現役840人の開幕時年齢")
axes[0, 0].legend(fontsize=8, loc="upper right")
year_axis(axes[0, 0])
axes[0, 1].stackplot(
    years,
    [r["initialSurvivors"] for r in rows],
    [r["newPlayers"] for r in rows],
    labels=["開始時の選手", "加入後の選手"],
    colors=["#315d9c", "#78bccb"],
)
axes[0, 1].set_ylim(0, 840)
axes[0, 1].set_title("世代交代：年度末・翌年移行前")
axes[0, 1].legend()
year_axis(axes[0, 1])
axes[1, 0].plot(
    years,
    [r["elapsedSeconds"] / 60 for r in rows],
    marker="o",
    color="#315d9c",
    label="各年末保存時点の累積",
)
axes[1, 0].plot(
    years,
    [r["yearSeconds"] / 60 for r in rows],
    marker="s",
    color="#127c92",
    label="各年の計算・圧縮・年末保存",
)
axes[1, 0].set_ylabel("分")
axes[1, 0].set_title("実測時間（検証と原記録ファイル出力を含む）")
axes[1, 0].set_ylim(bottom=0)
axes[1, 0].legend()
year_axis(axes[1, 0])
axes[1, 1].plot(
    years,
    [r["storage"]["compressedBytes"] / 1048576 for r in rows],
    marker="o",
    label="全圧縮ブロック",
    color="#315d9c",
)
axes[1, 1].plot(
    years,
    [r["storage"]["gameBytes"] / 1048576 for r in rows],
    marker="s",
    label="試合原記録",
    color="#127c92",
)
axes[1, 1].set_title("保持する圧縮Blob：DBメタ情報・実ディスク量は含まない")
axes[1, 1].set_ylabel("MiB")
axes[1, 1].set_ylim(bottom=0)
axes[1, 1].legend()
year_axis(axes[1, 1])
finish(a, "generations-and-cost")
clubs = sorted(rows[0]["clubs"], key=lambda c: (c["leagueId"], c["clubId"]))
a, axes = plt.subplots(1, 2, figsize=(13.5, 7), layout="constrained")
for ax, key, title in [
    (axes[0], "lineupMeanContact", "理想9人：対右ミートの平均"),
    (axes[1], "rotationMeanStamina", "ローテーション投手：スタミナの平均"),
]:
    values = [
        [
            next(c[key] for c in r["clubs"] if c["clubId"] == club["clubId"])
            for r in rows
        ]
        for club in clubs
    ]
    image = ax.imshow(values, vmin=0, vmax=120, cmap="Blues", aspect="auto")
    ax.set_xticks(range(len(years)), years, rotation=45)
    ax.set_yticks(range(len(clubs)), [c["name"] for c in clubs])
    ax.grid(False)
    ax.set_title(title)
    for i, line in enumerate(values):
        for j, value in enumerate(line):
            ax.text(
                j,
                i,
                f"{value:.0f}",
                ha="center",
                va="center",
                fontsize=8,
                color="white" if value > 80 else "#18364b",
            )
a.colorbar(image, ax=axes, shrink=0.6, label="実能力の平均（0〜120）")
a.savefig(target / "team-abilities.png", dpi=160, bbox_inches="tight")
a.savefig(target / "team-abilities.svg", bbox_inches="tight")
plt.close(a)

generations = json.loads(
    (source.parent / "generations.json").read_text(encoding="utf-8")
)
(target / "playing-time.json").write_text(
    json.dumps(generations, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
a, axes = plt.subplots(1, 2, figsize=(12.8, 4.5))
for ax, keys, title in [
    (
        axes[0],
        ["newBatterSharePercent", "newPitcherSharePercent"],
        "開始後に加入した選手の実際の起用割合",
    ),
    (
        axes[1],
        ["under25BatterSharePercent", "under25PitcherSharePercent"],
        "開幕時25歳未満の実際の起用割合",
    ),
]:
    for key, label, color in zip(keys, ["打席", "投球アウト"], ["#127c92", "#b1713c"]):
        ax.plot(
            years,
            [r[key] for r in generations["reports"]],
            marker="o",
            label=label,
            color=color,
        )
    ax.set_ylim(0, 100)
    ax.set_ylabel("%（各年度の実績の分母）")
    ax.set_title(title)
    ax.legend()
    year_axis(ax)
finish(a, "playing-time")

baseline_rows = baseline["reports"]
a, axes = plt.subplots(1, 3, figsize=(13.5, 4.5))
for ax, key, title in [
    (axes[0], "battingAverage", "12球団合計打率"),
    (axes[1], "runsPerTeamGame", "1球団1試合の得点"),
]:
    ax.plot(
        years,
        [r[key] for r in baseline_rows],
        marker="s",
        color="#b1713c",
        label="修正前：70milli/日",
    )
    ax.plot(
        years,
        [r[key] for r in rows],
        marker="o",
        color="#127c92",
        label="修正後：年間予算/日数",
    )
    ax.set_title(title)
    ax.set_ylim(bottom=0)
    year_axis(ax)
axes[2].plot(
    years,
    [r["abilities"]["contact"]["mean"] for r in baseline_rows],
    marker="s",
    color="#b1713c",
    label="修正前",
)
axes[2].plot(
    years,
    [r["abilities"]["contact"]["mean"] for r in rows],
    marker="o",
    color="#127c92",
    label="修正後",
)
axes[2].set_title("現役の対右ミート平均")
axes[2].set_ylim(0, 120)
year_axis(axes[2])
axes[0].legend(fontsize=8)
axes[1].legend(fontsize=8)
axes[2].legend(fontsize=8)
finish(a, "before-after")

fields = [
    "year",
    "completedYears",
    "totalGames",
    "battingAverage",
    "runsPerTeamGame",
    "homeRunsPerTeamGame",
    "strikeoutsPerTeamGame",
    "active",
    "retired",
    "initialSurvivors",
    "newPlayers",
    "injuriesThisYear",
    "registrationChangesThisYear",
    "atCeilingPercent",
    "elapsedSeconds",
    "yearSeconds",
    "saveMs",
]
with (target / "annual-summary.csv").open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.DictWriter(
        f,
        fieldnames=fields
        + [
            "compressedBytes",
            "gameBytes",
            "contactMean",
            "powerMean",
            "staminaMean",
            "meanAge",
        ],
    )
    w.writeheader()
    for r in rows:
        w.writerow(
            {
                **{k: r[k] for k in fields},
                "compressedBytes": r["storage"]["compressedBytes"],
                "gameBytes": r["storage"]["gameBytes"],
                "contactMean": r["abilities"]["contact"]["mean"],
                "powerMean": r["abilities"]["power"]["mean"],
                "staminaMean": r["abilities"]["stamina"]["mean"],
                "meanAge": r["ages"]["mean"],
            }
        )


def table(headers, body):
    return (
        "| "
        + " | ".join(headers)
        + " |\n| "
        + " | ".join(["---"] * len(headers))
        + " |\n"
        + "\n".join("| " + " | ".join(map(str, line)) + " |" for line in body)
    )


browser_path = root / ".tmp/reboot-qa/normal-season-ui-summary.json"
browser = (
    json.loads(browser_path.read_text(encoding="utf-8"))
    if browser_path.exists()
    else None
)
if browser:
    assert (
        browser["status"] == "passed"
        and browser["actualGames"] == 858
        and browser["nodeResultsIdentical"]
    )
    browser_public = {
        k: browser[k]
        for k in [
            "status",
            "actualGames",
            "nodeResultsIdentical",
            "simulatedMs",
            "reloadMs",
            "endedAt2027",
            "archivedRaw",
            "pageErrors",
        ]
    }
    browser_public["storage"] = {
        k: browser["storage"][k] for k in ["blocks", "compressedBytes", "gameBlocks"]
    }
    browser_public["originEstimatedBytes"] = browser["storage"]["originEstimate"][
        "usage"
    ]
    (target / "browser-year.json").write_text(
        json.dumps(browser_public, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

storage_benchmark = json.loads(
    (source.parent / "storage-benchmark.json").read_text(encoding="utf-8")
)
assert [r["years"] for r in storage_benchmark["measurements"]] == [1, 5, 10]
assert all(
    r["allStateEqual"] and r["firstAndLastRawEqual"]
    for r in storage_benchmark["measurements"]
)
(target / "storage-benchmark.json").write_text(
    json.dumps(storage_benchmark, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
replay = json.loads((source.parent / "replay-checks.json").read_text(encoding="utf-8"))
assert all(
    r["completeRawRecordsEqual"] and r["originalWorldUnchanged"]
    for r in replay["checks"]
)
(target / "replay-checks.json").write_text(
    json.dumps(replay, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)

checkpoint_rows = []
for point in data["checkpoints"]:
    r = next(r for r in rows if r["completedYears"] == point["years"])
    checkpoint_rows.append(
        [
            point["years"],
            r["totalGames"],
            f'{r["elapsedSeconds"]/60:.1f}',
            f'{r["saveMs"]/1000:.2f}',
            f'{point["loadAndVerifyMs"]/1000:.2f}',
            f'{r["storage"]["compressedBytes"]/1048576:.1f}',
            r["active"],
            r["retired"],
            r["initialSurvivors"],
        ]
    )
text = """# 通常日程ペナント：長期検証

2026-12-24。R3の試作モデルの実測です。正式な係数校正・実在NPBの再現認定ではありません。

## 条件と範囲

- シード20261224の**連続10年を1回**進め、1・5・10年の節目を比較。独立した3回の試験、複数シードの信頼区間ではありません。
- 架空12球団・東西6球団ずつ・各70人、年間143試合/球団＝858試合。全10年で8,580試合。4/1から166暦日、週1日の共通休養。実在の特定年度の日付配置ではありません。
- 実v11の一球処理、9回/最大12回、両リーグDH。統計生成・試合省略・日数だけの加算なし。PSと二軍実試合は含みません。
- 自軍の登録自動化はON、個別の手動采配・補強介入なし。全CPUと同じ検査・育成・怪我・継投の経路を使用します。
- 各日で怪我人の出場なし、ベンチ26人以内、登板候補の登録、個人得点と試合得点の一致を検査。毎年全858試合完了と現役840人を検査。
- 各年末に1回、年度移行後にも1回保存。原記録は全て保持。1・5・10年では世界の完全一致、初年度原記録の完全一致、全過年度の個人得点と試合得点を照合します。
- Node 24.22.1 / Windows / fake-indexeddb、gzip圧縮Blobの実サイズ。**ブラウザーの実ディスク容量・IDBメタ情報・JSONのキー等は容量表へ含めません**。時間は圧縮・原記録ファイル出力・検査を含む観測値で、同じPCの開発/画面検査の並行負荷・待機の影響もあります。
- 「保存」はその年の年末保存、「読込＋照合」は読込だけでなく世界・原記録・全過年度集計の検査まで。能力・年齢・在籍人数は年末/翌年移行前、年齢はその年度の4/1時点です。

## 1・5・10年

"""
text += table(
    [
        "年数",
        "累計試合",
        "年末時点分",
        "年末保存秒",
        "読込＋照合秒",
        "圧縮MiB",
        "現役",
        "引退保持",
        "初期選手の現役",
    ],
    checkpoint_rows,
)
text += "\n\n## 保存・読込の最適化後\n\n同じ1・5・10年の世界と、保持済みgzip原記録を検証DBへ再配置して測定しました。全原記録は既に保存済みで、下表は試合計算・原記録の新規圧縮・再配置を含みません。『初回保存』は年度キャッシュなし、『再保存』は確定年度を固定して再利用する手動保存です。世界の完全一致、初回/最終の原記録の完全一致、直前枠の維持を確認しました。\n\n"
text += table(
    [
        "年数",
        "試合",
        "初回保存秒",
        "読込秒",
        "再保存秒",
        "従来の参照照合秒",
        "索引一括照合秒",
    ],
    [
        [
            r["years"],
            r["games"],
            f'{r["coldSaveMs"]/1000:.3f}',
            f'{r["loadMs"]/1000:.3f}',
            f'{r["repeatedSaveMs"]/1000:.3f}',
            f'{r["legacyQueryMs"]/1000:.3f}',
            f'{r["indexedQueryMs"]/1000:.3f}',
        ]
        for r in storage_benchmark["measurements"]
    ],
)
text += "\n\n従来/索引の照合は同じDB・同じキー集合で一致を検査した直接比較です。全試合の整合検査は省かず、careerIdの等価索引で一括取得し、原記録参照がすべて存在することを検査します。新規ブロックは重複を除いて一括登録します。確定年度は深く固定し、不変な年度だけ圧縮ブロックを再利用。保存・年度切替・練習変更で過年度を全体複製する処理も避けます。詳細は[storage-benchmark.json](storage-benchmark.json)。\n\nさらに最適化後の実装で、1年/5年のチェックポイントを固定した状態から翌年初日の計12試合を再実行し、保存してある**全原記録**と完全一致し、元世界が変わらないことを確認しました。[再実行結果](replay-checks.json)。\n\n"

view_path = root / ".tmp/reboot-qa/long-pennant-corrected-ten-year-ui.json"
if view_path.exists():
    view = json.loads(view_path.read_text(encoding="utf-8"))
    assert view["games"] == 8580 and view["queriesOnly"] and not view["pageErrors"]
    (target / "ten-year-view.json").write_text(
        json.dumps(view, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    text += "\n\n10年世界の画面も、実計算したチェックポイントを閲覧専用Worker fixtureへ渡して確認しました。過年度・引退選手・通算・22能力・9位置・能力推移と320/390px幅を確認し、指示はqueryだけ、成績の合成・DB書込はありません。この表示検査は実IndexedDBの10年データ読込ベンチとは区別します。[表示検査](ten-year-view.json)。\n\n"

if browser:
    text += "\n\n## 実ブラウザーの通常1年\n\n独立したEdgeの実Worker・実IndexedDBでも858試合を計算し、Node側と**全試合の結果配列が完全一致**しました。166日を一括進行して保存版が1だけ増えること、ページ再読込後の世界の完全一致、2027年度への更新、2026年の原記録読出しを確認しています。ブラウザー側の成績は合成していません。\n\n"
    text += table(
        ["項目", "実測"],
        [
            ["通常1年・進行/終了時保存", f'{browser["simulatedMs"]/1000:.1f}秒'],
            ["ページ再読込・保存枠の再読込/照合", f'{browser["reloadMs"]/1000:.2f}秒'],
            [
                "実DBの圧縮Blob合計",
                f'{browser["storage"]["compressedBytes"]/1048576:.1f} MiB',
            ],
            [
                "ブラウザーのorigin使用量推計",
                f'{browser["storage"]["originEstimate"]["usage"]/1048576:.1f} MiB',
            ],
            ["試合原記録ブロック", 858],
            ["pageerror", 0],
        ],
    )
    text += "\n\n使用量推計はこの専用テスト用origin全体の値で、ブラウザーのメタ情報等を含む近似です。Nodeの圧縮Blob合計と同一の尺度ではありません。再読込時間は保存枠を選ぶ操作と照合を含み、純粋なDB読出しだけの時間ではありません。全値は[browser-year.json](browser-year.json)に収録しています。10年分の物理ブラウザーDBの容量測定までは行っていません。\n\n"

text += "\n\n## 検出した成長膨張と修正\n\n修正前の通常日程v1を比較用に10年実計算し、短縮日程用70milli/日を166日へ延長すると成長が膨張することを確認しました。通常v2では基礎年間予算2000milliを日数で配分し、個別の上限・才能・向上心・練習倍率を維持しています。持ち球の制球・再現性も技術ピークで成長を止め、技術の年次衰退を適用しました。この2点を同時に変更した比較で、効果を個別に分離した試験ではありません。2000という値も校正済みではない試作仮定です。打撃・投球・守備のv11係数は変更していません。\n\n"
text += table(
    [
        "年度",
        "打率/修正前",
        "打率/修正後",
        "得点/修正前",
        "得点/修正後",
        "ミート平均/修正前",
        "ミート平均/修正後",
    ],
    [
        [
            r["year"],
            f'{old["battingAverage"]:.3f}',
            f'{r["battingAverage"]:.3f}',
            f'{old["runsPerTeamGame"]:.2f}',
            f'{r["runsPerTeamGame"]:.2f}',
            f'{old["abilities"]["contact"]["mean"]:.1f}',
            f'{r["abilities"]["contact"]["mean"]:.1f}',
        ]
        for old, r in zip(baseline_rows, rows)
    ],
)
text += "\n\n![修正前後の比較](before-after.png)\n\n比較前後で各10年、合計17,160試合です。[修正前の実測JSON](baseline-results.json)も保持します。表の時間・容量の本体は修正後の値で、並行実行を含むため前後の速度比較には使いません。\n\n![世代交代・時間・容量](generations-and-cost.png)\n\n## 成績分布\n\n200打席以上の打者と30投球回以上の投手を比較用母数にしています。公式の規定到達者ではありません。10/50/90%点はソートした実測値の近傍順位で、異なる年度の同じ選手集団とは限りません。\n\n"
text += table(
    [
        "年度",
        "打率/全体",
        "得点/球団試合",
        "本塁打/球団試合",
        "打者n",
        "打率10/50/90%",
        "投手n",
        "防御率10/50/90%",
    ],
    [
        [
            r["year"],
            f'{r["battingAverage"]:.3f}',
            f'{r["runsPerTeamGame"]:.2f}',
            f'{r["homeRunsPerTeamGame"]:.2f}',
            r["batterAverage"]["n"],
            " / ".join(
                f'{r["batterAverage"][k]:.3f}' for k in ["p10", "median", "p90"]
            ),
            r["pitcherERA"]["n"],
            " / ".join(f'{r["pitcherERA"][k]:.2f}' for k in ["p10", "median", "p90"]),
        ]
        for r in rows
    ],
)
text += "\n\n![成績と能力](performance.png)\n\n## 能力・年齢・世代交代\n\n平均値は現役全員の実能力です。異なる能力を混ぜた新しい総合評価値は作っていません。上限到達率は全員の22能力のうち現在値＝個別上限の割合です。\n\n"
text += table(
    [
        "年度",
        "ミート平均",
        "パワー平均",
        "スタミナ平均",
        "上限到達%",
        "平均年齢",
        "22歳以下/23〜27/28〜32/33〜37/38以上",
        "加入選手/現役",
        "怪我件数",
        "登録変更",
    ],
    [
        [
            r["year"],
            *[
                f'{r["abilities"][k]["mean"]:.1f}'
                for k in ["contact", "power", "stamina"]
            ],
            f'{r["atCeilingPercent"]:.1f}',
            f'{r["ages"]["mean"]:.1f}',
            " / ".join(str(g["count"]) for g in r["ageGroups"]),
            f'{r["newPlayers"]}/{r["active"]}',
            r["injuriesThisYear"],
            r["registrationChangesThisYear"],
        ]
        for r in rows
    ],
)
text += "\n\n## 実際の世代交代\n\n名簿の入替だけでなく、原集計の打席と投手が記録したアウトを直接合計しています。『加入後』は2026開幕名簿にないID、『25歳未満』は各年度4/1の年齢。投球回の小数表記を合計する方法は使いません。\n\n"
text += table(
    [
        "年度",
        "実出場人数",
        "加入後の実出場人数",
        "加入後の打席%",
        "加入後の投球アウト%",
        "25歳未満の打席%",
        "25歳未満の投球アウト%",
    ],
    [
        [
            r["year"],
            r["playersUsed"],
            r["newPlayersUsed"],
            f'{r["newBatterSharePercent"]:.1f}',
            f'{r["newPitcherSharePercent"]:.1f}',
            f'{r["under25BatterSharePercent"]:.1f}',
            f'{r["under25PitcherSharePercent"]:.1f}',
        ]
        for r in generations["reports"]
    ],
)
text += "\n\n![実際の世代交代](playing-time.png)\n\n名簿上の加入率と実際の打席/投球機会は同じではありません。初期の架空名簿は経験者のテンプレートを全年齢へ割り当てるため、若年の初期選手が強い点、二軍の実試合がない点、勝利優先AIに若手の出場機会の目標がない点は継続課題です。新人数だけから育成バランス良好とは判定しません。\n\n"
text += "\n\n## 球団戦力\n\n下図は年度末の理想オーダー9人の対右ミート平均と、設定した先発ローテーションのスタミナ平均。実能力をそのまま比較しており、球団総合力の新指標ではありません。全値・勝敗・得失点・残高は[results.json](results.json)に収録しています。\n\n![球団ごとの実能力](team-abilities.png)\n\n## 判定と制限\n\n"
text += "長期走行・保存再開・保持済み記録の整合は、上記の単一シードと試作条件で確認しました。怪我・疲労・条件波・一軍と二軍の入替・年次の引退と新人補充を有効にしています。\n\n"
text += "修正した不具合は、一軍昇格時の役割未設定投手が非表示になる問題、通常日程の休養日に旧カレンダーが試合参照で停止する問題、過年度全体の毎日複製と単一世界ブロックへの集中です。未設定投手の表示と役割指定、月間カレンダー、変更部分だけの日次複製、圧縮原記録と年度別保存へ変更しました。旧R2単一ブロックの読込も別の検査で確認しています。\n\n"
text += "成績・成長・怪我・固定38歳引退・仮年俸と収益は未校正です。高い打率、世代交代に伴う分布変化や資金の蓄積を、この走行だけで正常なバランスと認定しません。現状の固定年齢引退・テンプレート新人補充・練習モデルは正式なドラフト/育成/契約制度の代替試作です。係数を根拠なく調整してこの一経路へ合わせることはせず、複数シードと役割別分布を使う校正の入力資料にします。\n\n"
text += "10年分の原記録を残すため容量は年数に応じ増加します。原記録の自動削除は行いません。書出し/アーカイブ、読込時の過年度集計の遅延読込、ブラウザーの物理容量・低メモリー端末は引き続き検討・実測対象です。試合中の野手交代、二軍実試合、PS等の残機能は[PENNANT.md](../../PENNANT.md)に整理しています。\n\n## 再現\n\n`REBOOT_LONG_MODEL=v1`と`v2`（既定）をそれぞれ設定して`npm.cmd run test:reboot:long`で実試合を計算し、`node scripts/analyze-reboot-generations.ts`で打席/投球機会を集計し、`npm.cmd run bench:reboot:storage`と`npm.cmd run test:reboot:replay`で保存/再実行を確認して、`python scripts/report-reboot-pennant.py`でこの報告と図を生成します（Pythonのmatplotlibが必要）。原記録/世界チェックポイントは`.tmp/reboot-qa/long-pennant-corrected/`にローカル保持（修正前は`long-pennant/`）します。集計原データは[JSON](results.json)、[年度別CSV](annual-summary.csv)。図はPNGと同名SVGを収録しています。\n"
(target / "README.md").write_text(text, encoding="utf-8")
# Matplotlibのpath改行末の空白を除き、Gitの差分検査に通るベクター出力にする。
for svg_path in target.glob("*.svg"):
    text = svg_path.read_text(encoding="utf-8")
    svg_path.write_text(
        "\n".join(line.rstrip() for line in text.splitlines()) + "\n", encoding="utf-8"
    )

print(json.dumps({"years": len(rows), "output": str(target)}, ensure_ascii=False))
