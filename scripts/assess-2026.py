"""NPBの調査用中間表からゲーム用の架空選手を固定生成する。元の氏名は不要。"""

from pathlib import Path
import collections
import hashlib
import json
import math
import random
import sys

DEST = Path("src/data/reboot/initial-2026")
RULES = json.loads(Path("config/reboot/initial-2026.json").read_text(encoding="utf8"))
SEIBU = Path("src/data/initial-2026/seibu/players")
PREF = "北海道 青森 岩手 宮城 秋田 山形 福島 茨城 栃木 群馬 埼玉 千葉 東京 神奈川 新潟 富山 石川 福井 山梨 長野 岐阜 静岡 愛知 三重 滋賀 京都 大阪 兵庫 奈良 和歌山 鳥取 島根 岡山 広島 山口 徳島 香川 愛媛 高知 福岡 佐賀 長崎 熊本 大分 宮崎 鹿児島 沖縄".split()
COUNTRIES = dict(
    zip(
        "ドミニカ共和国 アメリカ ベネズエラ メキシコ パナマ プエルトリコ キューバ 台湾 コロンビア".split(),
        "DO US VE MX PA PR CU TW CO".split(),
    )
)
POS = ["P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF"]
FAMILY = "朝倉 森山 荒木 前島 町田 茅野 香取 南原 東雲 野崎 川瀬 水口 山辺 望月 柴原 北川 宮内 久住 榊原 細谷 寺田 石橋 片瀬 浜岡 小山 西森 青海 徳永 城戸 鳴海 安西 内山 広川 秋元 大杉 江口 岩橋 中林 吉岡 早坂 花井 香川 松島 新庄 坂下 大崎 桐谷 小宮 若松 真鍋 鷹野 稲村 藤森 相馬 熊沢 浦野 横沢 関谷 杉崎 島津 高井 神尾 桜庭 水野 西沢 桑原 可児 星川 佐久間 新倉 堀内 坂木 小田切 朝比奈".split()
GIVEN = "誠 蓮 和樹 圭吾 直輝 陽向 光希 柊 平太 拓也 大和 匠 大輝 新 一真 圭 亮 悠介 敦 大地 奏太 健一 剛士 眞也 崇介 翼 勇志 太耀 悠真 樹 智哉 雅人 秀明 蒼 航大 輝 天馬 陸斗 誠一 源太 圭介 弘樹 亮司 俊介 剛 英二 幸平 隼人 瑛士 昌樹 琉生 竜也 隼 太一 昂大 翔真 大晴 孝太郎 春平".split()
FOREIGN = "オルテガ ネルソン バーク フィールズ フォード ギル モレノ クラーク マルケス ヒル サントス ガルシア ブラウン リード バレラ フレイザー ブライス ラモス アレン サンチェス クルーズ ディアス".split()
FIRST = "ミゲル セス ベン アレク ノエル ケイ エリック エド レイ ジョー アンディ ホセ ルイス トニー ライアン マルコス".split()


def clamp(value, lo=0, hi=120000):
    return max(lo, min(hi, round(value)))


def rng(pid):
    return random.Random(int(hashlib.sha256(pid.encode()).hexdigest()[:14], 16))


def obs(row, key):
    """二軍は標本数を割り引き、一軍実績を優先する。欠測は分母へ足さない。"""
    weights = [1, RULES["farmWeight"]]
    result = collections.Counter()
    for level, w in enumerate(weights, 1):
        for i, x in enumerate(row["usage"].get(key + str(level), [])):
            if x not in ("+", None, ""):
                if key == "p" and i == 4:
                    whole, _, sub = x.partition(".")
                    result[i] += w * (int(whole or "0") + int(sub or "0") / 3)
                else:
                    result[i] += w * int(x)
    return result


def club_missing(pid):
    # 名鑑の同名表記で照合できなかった投手を個別確認。補完選手へ適用しない。
    return pid == "np26-301ca1d57570"


def assessment(row, used):
    pid = row["id"]
    r = rng(pid)
    noise = lambda span: r.uniform(-span, span)
    age = 2026 - row["year"]
    if not row["area"] and club_missing(pid):
        row["area"] = "キューバ"
    country = COUNTRIES.get(row["area"], "JP")
    region = row["area"].rstrip("府県") if row["area"] else None
    if region == "東京都":
        region = "東京"
    geo = [country, "JP-%02d" % (PREF.index(region) + 1) if region in PREF else None]
    arm = row["group"] == "投手"
    primary = {"投手": "P", "捕手": "C"}.get(row["group"])
    positions = collections.Counter()
    for k, v in row["field"].items():
        for level, games, *_ in v:
            positions[k] += games * (1 if level == 1 else RULES["farmWeight"])
    if row.get("outfield"):
        primary = row["outfield"]
    if not primary:
        options = (
            ["1B", "2B", "3B", "SS"] if row["group"] == "内野手" else ["LF", "CF", "RF"]
        )
        primary = max(
            options,
            key=lambda p: positions.get(
                dict(zip(POS[2:6], ["一塁手", "二塁手", "三塁手", "遊撃手"])).get(p), 0
            )
            + r.random() * 0.01,
        )
    b, p = obs(row, "b"), obs(row, "p")
    if pid.startswith("initial-"):
        old = json.loads((SEIBU / (pid + ".json")).read_text(encoding="utf8"))
        profile = old["profile"]
        pair = [profile["familyName"], profile["givenName"]]
        primary = (
            profile["primaryPosition"]
            or old["primaryPositionCandidate"]["positionCode"]
        )
        if primary not in POS:
            primary = max(
                (x for x in old["positionSkills"] if x["positionCode"] != "P"),
                key=lambda x: x["familiarity"]["valueMilli"],
            )["positionCode"]
        ability = [
            [x["valueMilli"], x["ceilingMilli"]]
            for x in old["commonAbilities"].values()
        ]
        skills = [
            [
                x["aptitudeMilli"],
                x["familiarity"]["valueMilli"],
                x["familiarity"]["ceilingMilli"],
            ]
            for x in sorted(
                old["positionSkills"], key=lambda z: POS.index(z["positionCode"])
            )
        ]
        growth = old["growthProfile"]
        talent, ambition = growth["talentMilli"], growth["ambitionMilli"]
        start, relief = old["pitchingAptitudes"].values()
        dob = profile["birthDate"]
        pitches = []
        for pitch in old["pitchRepertoires"]:
            if (
                pitch["requiresRarePitchReview"]
                or pitch["acquisitionProgressMilli"] < 100000
            ):
                continue
            a = pitch["delivery"]
            pitches.append(
                [
                    pitch["pitchTypeCode"],
                    *[
                        pitch["velocity"][k]
                        for k in ("typicalCentiKph", "maxCentiKph", "spreadCentiKph")
                    ],
                    *pitch["control"].values(),
                    *pitch["repeatability"].values(),
                    a["spinRateRpm"],
                    a["spinSpreadRpm"],
                    *a["spinAxis"].values(),
                    *[
                        a["release"][k]
                        for k in ("lateralMm", "heightMm", "extensionMm")
                    ],
                    "pilot",
                ]
            )
    else:
        local = country == "JP"
        for _ in range(1000):
            pair = [
                r.choice(FAMILY if local else FOREIGN),
                r.choice(GIVEN if local else FIRST),
            ]
            if tuple(pair) not in used:
                break
        dob = "%04d-%02d-%02d" % (row["year"], r.randint(1, 12), r.randint(1, 28))
        talent = clamp(60000 + noise(30000))
        ambition = clamp(62000 + noise(29000))

        def ability_pair(n):
            v = clamp(n * 1000, 10000, 113000)
            room = (max(0, 32 - age) * 1.85 + talent / 10000 + noise(7)) * 1000
            return [v, clamp(v + room, v)]

        def smooth(num, n, prior, scale):
            return (num + prior * scale) / (n + scale)

        pa, ab = b[0], b[1]
        contact = RULES["armBat"] if arm else 58
        contact += (smooth(b[2], ab, 0.242, RULES["abPrior"]) - 0.242) * 275 - (
            smooth(b[12], pa, 0.19, 180) - 0.19
        ) * 60
        power = (32 if arm else 55) + (
            smooth(b[3] + 2 * b[4] + 3 * b[5], ab, 0.112, RULES["abPrior"]) - 0.112
        ) * 225
        eye = (35 if arm else 56) + (smooth(b[9] - b[10], pa, 0.08, 170) - 0.08) * 340
        speed = (
            60
            + noise(14)
            + (7 if primary in ("SS", "CF", "2B") else -4)
            + (b[6] + b[7]) * 40 / (pa + 90)
        )
        steals = speed * 0.55 + 27 + (smooth(b[6], b[6] + b[7], 0.68, 14) - 0.68) * 75
        catching = 71 if primary == "C" else 33
        chances = sum(x[2] + x[3] for v in row["field"].values() for x in v)
        err = sum(x[4] for v in row["field"].values() for x in v)
        glove = 65 + (smooth(chances, chances + err, 0.98, 150) - 0.98) * 235
        length = smooth(p[4], p[0], 2.3, 5)
        start = clamp(
            1000 * (37 + 11 * length + noise(9) if arm else 22 + noise(10)),
            5000,
            107000,
        )
        relief = clamp(
            1000 * (92 - 5 * length + noise(9) if arm else 22 + noise(10)), 5000, 107000
        )
        stamina = (39 + length * 8 if arm else 60) + noise(7)
        skills = []
        for i, pos in enumerate(POS):
            key = [
                "投手",
                "捕手",
                "一塁手",
                "二塁手",
                "三塁手",
                "遊撃手",
                "外野手",
                "外野手",
                "外野手",
            ][i]
            exposure = positions[key]
            if i >= 6 and primary != pos:
                exposure *= 0.18
            base = 78 if pos == primary else 55 if exposure else 30
            fit = clamp((base + noise(14)) * 1000)
            learned = clamp(
                (base * 0.54 + noise(10) + exposure / (exposure + 32) * 47) * 1000
            )
            skills.append(
                [fit, learned, clamp(learned + 1000 * (22 + noise(15)), learned)]
            )
        ability = [
            ability_pair(n + noise(6))
            for n in [
                contact,
                contact,
                power,
                power,
                eye,
                53 + min(25, b[8]),
                speed,
                steals,
                speed * 0.65 + 20,
                62 + noise(10),
                glove,
                64 + noise(16),
                glove + noise(9),
                62 + noise(10),
                catching,
                catching,
                catching,
                stamina,
                65 + noise(13),
                65 + noise(16),
                60 + noise(10),
                60 + noise(10),
            ]
        ]
        pitches = []
        if arm:
            control = (
                64 + (0.08 - smooth(p[6] - p[7], p[3], 0.08, RULES["bfPrior"])) * 310
            )
            repeat = 68 + (smooth(p[8], p[3], 0.19, RULES["bfPrior"]) - 0.19) * 115
            for code in dict.fromkeys(
                [*row["pitch"], "fastball", "slider", "fork", "curve"]
            ):
                refs = row["pitch"].get(code, [])
                measured = bool(refs)
                if not measured and len(pitches) >= RULES["minimumTypes"]:
                    continue
                if not measured and len(pitches) < len(row["pitch"]):
                    continue
                mean, rpm, x, y, z = RULES["shape"][code]
                level, n, peak, typical = refs[0] if measured else [0, 0, 0, 0]
                if measured and (peak < typical or typical < 7000 or peak > 17500):
                    continue
                if measured and n < 4 and len(row["pitch"]) > 3:
                    continue
                velocity = typical if measured else clamp(mean + noise(470))
                axis = [x + noise(0.09), y + noise(0.08), z + noise(0.07)]
                pitches.append(
                    [
                        code,
                        velocity,
                        peak if measured else velocity + clamp(530 + noise(150)),
                        clamp(450 + noise(80)),
                        *ability_pair(control + noise(7)),
                        *ability_pair(repeat + noise(7)),
                        clamp(rpm + noise(230)),
                        clamp(150 + noise(45)),
                        *[round(v * 1000000 / math.hypot(*axis)) for v in axis],
                        clamp(450 + noise(105)) * -1,
                        clamp(row["height"] * 10 + noise(105)),
                        clamp(1700 + noise(100)),
                        level,
                        n,
                    ]
                )
            pitches.sort(key=lambda v: -v[1])
    # 元資料の能力尺度を現在の通常日程の入力尺度に換算。上限との差を残し、試合後の統計は触らない。
    if not arm:
        for i, offset in enumerate(RULES["battingScaleMilli"]):
            ability[i] = [clamp(v + offset) for v in ability[i]]
    for pitch in pitches:
        pitch[4:6] = [clamp(v + RULES["controlScaleMilli"]) for v in pitch[4:6]]
    used.add(tuple(pair))
    assert bool(pitches) == arm and primary in POS, pid
    peak = r.randint(-3, 3)
    return dict(
        id=pid,
        name=pair,
        birth=dob,
        origin=geo,
        hands=[row["throw"], row["bat"]],
        size=[row["height"], row["weight"]],
        primary=primary,
        ability=ability,
        defense=skills,
        aptitudes=[start, relief],
        growth=[talent, ambition, 28 + peak, 32 + peak, 35 + peak],
        pitches=pitches,
        basis=(
            "pilot"
            if pid.startswith("initial-")
            else "supplement" if row.get("filler") else "public"
        ),
        samples=[
            (row["usage"].get(key) or [None] * 10)[i]
            for key, i in [("b1", 0), ("b2", 0), ("p1", 3), ("p2", 3)]
        ],
        positionBasis=(
            "pilot"
            if pid.startswith("initial-")
            else (
                "estimated"
                if row.get("outfield")
                or not primary in ["P", "C"]
                and not positions[
                    {
                        "1B": "一塁手",
                        "2B": "二塁手",
                        "3B": "三塁手",
                        "SS": "遊撃手",
                    }.get(primary)
                ]
                else "official"
            )
        ),
        drafted=row.get("draft"),
    )


def main():
    source = json.loads(Path(sys.argv[1]).read_text(encoding="utf8"))
    DEST.mkdir(parents=True, exist_ok=True)
    used = set()
    for club, team in sorted(source.items(), key=lambda x: x[0] != "club-h"):
        while len(team) < 70:
            team.append(
                dict(
                    id=f"np26-fill-{club}-{len(team)+1}",
                    year=2002 + len(team) % 3,
                    height=177,
                    weight=79,
                    area=None,
                    group="外野手" if len(team) % 2 else "内野手",
                    throw="R",
                    bat="L",
                    field={},
                    usage={},
                    pitch={},
                    filler=True,
                )
            )
        # 公開守備表の「外野手」を区別するための推定。主力の出場量、盗塁企図、補殺を利用。
        fielders = [v for v in team if v["group"] == "外野手" and club != "club-h"]

        def center(r):
            b = obs(r, "b")
            return (b[6] + b[7]) / (b[0] + 100)

        def right(r):
            lines = r["field"].get("外野手", [])
            return sum(v[3] for v in lines) / (sum(v[1] for v in lines) + 40)

        for pos, score in [("CF", center), ("RF", right), ("LF", center)]:
            for row in sorted(fielders, key=score, reverse=True)[
                : max(
                    2, len(fielders) // (3 if pos == "CF" else 2 if pos == "RF" else 1)
                )
            ]:
                row["outfield"] = pos
                fielders.remove(row)
        players = [assessment(row, used) for row in team]
        counts = collections.Counter(p["primary"] for p in players)
        print(counts)
        assert all(counts[pos] >= 2 for pos in POS)
        print(club, len(players), sum(len(p["pitches"]) for p in players))
        assert len(players) == 70
        with (DEST / (club + ".json")).open("w", encoding="utf8", newline="\n") as out:
            out.write("[\n")
            for j, player in enumerate(players):
                out.write("  {\n")
                for i, (key, v) in enumerate(player.items()):
                    sep = "," if i + 1 < len(player) else ""
                    out.write(
                        '    "'
                        + key
                        + '": '
                        + json.dumps(v, ensure_ascii=False)
                        + sep
                        + "\n"
                    )
                out.write("  }" + ("," if j < 69 else "") + "\n")
            out.write("]\n")


if __name__ == "__main__":
    main()
