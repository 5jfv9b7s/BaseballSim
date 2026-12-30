"""オフラインの公開成績表を中間表に変換する。引数はHTML保存先と西武の対応表。"""

from pathlib import Path
import sys, re, json

from bs4 import BeautifulSoup

root = Path(sys.argv[1])


def page(n):
    return BeautifulSoup(
        (root / (n + ".html")).read_text(encoding="utf8"), "html.parser"
    )


def cells(row):
    return [v.get_text(strip=True) for v in row.select("td,th")]


import unicodedata as ud, hashlib, collections, random

teams = "s g t db c d h l f m b e".split()
# 東はパを基本に固定IDのまま6球団を割り当てる
clubs = [
    "sakura",
    "takamine",
    "nishino",
    "nanpu",
    "seiran",
    "hokuto",
    "asagiri",
    "club-h",
    "club-a",
    "minato",
    "yamato",
    "kohaku",
]
names = {team: page("rst_" + team).title.text.split(" ")[0] for team in teams}


def clean(n):
    return re.sub(
        r"[\s*#・.]",
        "",
        ud.normalize("NFKC", n).replace("髙", "高").replace("﨑", "崎"),
    )


rows = {}
out = {}
pilot = {
    x["sourcePlayerId"]: x for x in json.loads(Path(sys.argv[2]).read_text("utf8"))
}
countries = json.loads((root / "origins.json").read_text("utf8"))
origin = {}
for f in root.glob("from*.html"):
    for item in page(f.stem).select(".player-card"):
        n = item.select_one(".player-name")
        t = item.select_one(".player-team")
        if n and t:
            origin[clean(t.text), clean(n.text)] = countries[int(f.stem.split("-")[1])]
print("identified", len(origin))
for team, club in zip(teams, clubs):
    s = page("rst_" + team)
    assert "シーズン終了" in s.select_one(".rosterUpdate").text
    table = s.select_one(".rosterRegister").find_parent("table")
    out[club] = []
    for r in table.select("tr"):
        x = cells(r)
        if r.find("th"):
            group = x[1]
            continue
        if group == "監督" or "rosterPlayer" not in r["class"]:
            continue
        no, name, birth, h, w, throw, bat, note = x
        src = r.a["href"].split("/")[-1].split(".")[0]
        key = clean(name)
        pid = "np26-" + hashlib.sha256(("reboot-2026:" + src).encode()).hexdigest()[:12]
        area = origin.get((clean(names[team]), key))
        if team == "l":
            assert src in pilot, src
            pid = pilot[src]["playerId"]
            area = pilot[src]["referenceOrigin"]
        assert (team, key) not in rows
        value = {
            "id": pid,
            "year": int(birth[:4]),
            "height": int(h),
            "weight": int(w),
            "throw": "L" if throw == "左" else "R",
            "bat": {"右": "R", "左": "L", "両": "S", "左右": "S"}[bat],
            "area": area,
            "group": group,
            "field": {},
            "pitch": {},
            "usage": {},
        }
        if team == "l":
            value["draft"] = (
                int(pilot[src]["referenceDraft"][:4])
                if re.match(r"\d{4}", pilot[src]["referenceDraft"] or "")
                else None
            )
        out[club].append(value)
        rows[team, key] = value
    for kind in ["idb", "idp", "idf"]:
        for level in [1, 2]:
            for table in page(kind + str(level) + "_" + team).select("table.tablefix2"):
                for r in table.select("tr:has(td)"):
                    x = cells(r)
                    current = rows.get((team, clean(x[0])))
                    if not current:
                        continue
                    if kind == "idf":
                        pos = table.find_previous("h5").text
                        current["field"].setdefault(pos, []).append(
                            [level, *map(int, x[1:5])]
                        )
                    else:
                        keys = (
                            "打席 打数 安打 二塁打 三塁打 本塁打 盗塁 盗塁刺 犠打 四球 故意四 死球 三振"
                            if kind == "idb"
                            else "登板 セーブ ホールド 打者 投球回 本塁打 四球 故意四 三振 自責点"
                        )
                        values = dict(zip(cells(table.select_one("tr")), x))
                        current["usage"][kind[-1] + str(level)] = [
                            values.get(k) for k in keys.split()
                        ]
    print(
        team,
        names[team],
        len(out[club]),
        sum(p["area"] is not None for p in out[club]),
        sum(bool(p["usage"]) for p in out[club]),
        flush=True,
    )
for tag, code in zip(
    "ストレート スライダー フォーク カットボール チェンジアップ ツーシーム カーブ シュート シンカー".split(),
    "fastball slider fork cutter changeup twoSeamer curve shuuto sinker".split(),
):
    for level in ["1st", "2nd"]:
        for r in page(tag + level).select("tr[data-team]"):
            tid = int(
                r.select_one('a[href*="/team/"]')["href"].split("/")[2].split("?")[0]
            )
            if tid > 12:
                continue
            name = clean(r.select_one("a").text)
            p = rows.get((teams[tid - 1], name))
            if not p:
                continue
            x = cells(r)
            try:
                args = [
                    int(level[0]),
                    int(x[2]),
                    round(float(x[4]) * 100),
                    round(float(x[5]) * 100),
                ]
            except ValueError:
                continue
            p["pitch"].setdefault(code, []).append(args)
print(
    [
        (k, sum(bool(p["pitch"]) for p in ps), sum(p["group"] == "投手" for p in ps))
        for k, ps in out.items()
    ]
)
assert len(rows) == len(set(p["id"] for p in rows.values()))
(root / "parsed.json").write_text(json.dumps(out, ensure_ascii=False), "utf8")
print("unmatched areas:", [p["id"] for p in rows.values() if not p["area"]])
