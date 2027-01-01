"""0.9.2.5 比較集計。年単位で原集計を読み込み、複数年の試合ブロックを展開しない。"""
import argparse
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path
from statistics import fmean
from xml.sax.saxutils import escape

ROOT = Path(".tmp/reboot-qa")
REPORT = Path("reports/reboot-balance-0.9.2.5")
SEEDS = [9251, 9252]
MODELS = ["r924", "final925"]
LEVELS = {"first": "一軍", "farm": "二軍"}
GROUPS = {"highSchool": "高卒", "university": "大卒", "corporate": "社会人", "independent": "独立"}
AGES = ["〜20", "21–24", "25–29", "30–34", "35–39", "40〜"]


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_rows(path, rows):
    if rows:
        with path.open("w", encoding="utf-8", newline="") as f:
            columns = dict.fromkeys(key for row in rows for key in row)
            w = csv.DictWriter(f, fieldnames=list(columns), lineterminator="\n")
            w.writeheader()
            for row in rows:
                w.writerow({k: round(v, 5) if isinstance(v, float) else v for k, v in row.items()})


def mean(items):
    x = [v for v in items if v is not None]
    return fmean(x) if x else None


def quant(items, p):
    x = sorted(i for i in items if i is not None)
    if not x:
        return None
    k = (len(x) - 1) * p
    a = int(k)
    return x[a] + (k - a) * (x[min(a + 1, len(x) - 1)] - x[a])


def band(age):
    return AGES[sum(age >= b for b in (21, 25, 30, 35, 40))]


def pitching_outs(ip):
    if ip in (None, "+", ""):
        return 0
    major, _, minor = ip.partition(".")
    assert minor in ("", "0", "1", "2")
    return int(major or 0) * 3 + int(minor or 0)


def reference(path):
    """期末支配下の2026年参考行。公開表の個人行から非識別集計のみを保存する。"""
    clubs = read(path)
    assert len(clubs) == 12 and sum(map(len, clubs.values())) == 835
    out = {}
    for n, level in enumerate(LEVELS, 1):
        ages = {a: Counter() for a in AGES}
        samples = defaultdict(list)
        for team in clubs.values():
            club = Counter()
            for p in team:
                age = ages[band(2026 - p["year"])]
                b = p["usage"].get(f"b{n}")
                a = p["usage"].get(f"p{n}")
                if b and b[0] and b[0] != "+":
                    pa, ab, h = map(int, b[:3])
                    age["pa"] += pa
                    club.update(ab=ab, h=h, hr=int(b[5]))
                    if pa >= 100 and ab:
                        samples["AVG"].append(h / ab)
                        samples["HR"].append(int(b[5]))
                        samples["SB"].append(int(b[6]))
                if a:
                    o = pitching_outs(a[4])
                    age["outs"] += o
                    if o and a[9] not in (None, "", "+"):
                        club.update(o=o, er=int(a[9]))
                        if o >= 90:
                            samples["ERA"].append(27 * int(a[9]) / o)
            samples["clubAVG"].append(club["h"] / club["ab"])
            samples["clubERA"].append(club["er"] * 27 / club["o"])
        out[level] = dict(ages=ages, dist={
            k: [len(v)] + [round(quant(v, q), 5) for q in (.1, .5, .9)]
            for k, v in samples.items()
        })
    return out


def rates(state):
    t = Counter(state["t"])
    g = t["games"] * 2
    return dict(state["a"], d=t["doubles"]/g, tr=t["triples"]/g, steals=t["steals"]/g,
                sf=t["sacrificeFlies"]/g, cg=t["completeGames"], so=t["shutouts"],
                rp=t["RP"]/g, repeat=t["consecutive"]/t["RP"], multi=t["multi"]/t["RP"],
                apps=state["top"]["apps"], pitches=t["p"], pa=t["plateAppearances"],
                games=t["games"], xbh=t["homeRuns"]+t["doubles"]+t["triples"])


def collect_players(players, level, samples):
    """同年の途中移籍は年度合計で1人。投打の出場基準を別々に適用。"""
    for p in players:
        b, a, field = p.get(level) or (None, None, [])
        if b and b["plateAppearances"] >= 100 and b["atBats"]:
            samples["AVG"].append(b["hits"]/b["atBats"])
            samples["HR"].append(b["homeRuns"])
            samples["SB"].append(b["steals"])
        if a and a["outsRecorded"] >= 90:
            samples["ERA"].append(a["earnedRuns"]*27/a["outsRecorded"])
        if field and sum(f["fieldingOuts"] for f in field) >= 300:
            samples["E"].append(sum(f["errors"] for f in field))


def collect_clubs(data, base):
    out = []
    for team in data["clubs"]:
        cid = team["clubId"]
        members = [p for p in data["players"] if p["club"] == cid]
        assert len(members) == team["roster"]
        rank = 1 + sum(t["percentage"] > team["percentage"] for t in data["clubs"]
                       if t["leagueId"] == team["leagueId"])
        out.append(dict(**base, club=cid, name=team["name"], league=team["leagueId"],
                        rank=rank, champion=int(cid == data["champ"]), wins=team["wins"],
                        pct=team["percentage"], diff=team["runsFor"]-team["runsAgainst"],
                        cash=team["cash"], payroll=sum(p["salary"] for p in members),
                        size=len(members), age=mean(p["age"] for p in members),
                        ability=mean(p["ability"] for p in members),
                        original=sum(p["initial"] for p in members)))
    assert len(out) == 12 and sum(t["champion"] for t in out) == 1
    return out


def collect_titles(data, base, leaders):
    out = []
    for key in leaders["2026c"]:
        for league in ("east", "west"):
            if key in ("最多完投", "最多完封", "最多登板"):
                # 個人の年度合計。リーグをまたいだ移籍に備え、全国ピークは別集計。
                continue
            rows = [r for r in data["awards"] if r["title"] == key and r["league"] == league]
            if not rows:
                continue
            assert len({r["value"] for r in rows}) == 1
            out.append(dict(**base, league=league, title=key, value=rows[0]["value"], winners=len(rows)))
    return out


def collect_cohorts(data, recruits, retired):
    year = data["year"]
    for p in data["players"]:
        if p["id"] in recruits:
            r = recruits[p["id"]]
            elapsed = year - r["year"]
            r["seasons"] += 1
            if elapsed <= 5:
                r["pa"] += p["pa"]
                r["outs"] += p["outs"]
                if elapsed == 5:
                    r["gain5"] = p["ability"] - r["start"]
            if not r["arrived"] and (p["pa"] >= 250 or p["outs"] >= 180):
                r["arrived"] = elapsed
    for pid, age, draft, origin in data["retired"]:
        r = recruits.get(pid)
        if r:
            r["retired"] = year
        retired.append((age, year - draft if origin == "draft" and draft else None))
    for p in data["exit"]["signed"]:
        assert p["id"] not in recruits
        recruits[p["id"]] = dict(year=year, start=p["ability"], cap=p["cap"], bg=p["bg"],
                                 pa=0, outs=0, gain5=None, arrived=0, seasons=0, retired=0)


def run(model, seed, years, outputs, samples, pools, leaders):
    recruits = {}
    previous = {}
    for i in range(years):
        year = 2026 + i
        decade = 10 * (i // 10 + 1)
        data = read(ROOT / "balance" / f"{model}-{seed}-{year}.json")
        assert year == data["year"] and data["first"]["t"]["games"] == 858
        assert data["farm"]["t"]["games"] == 720
        base = dict(model=model, seed=seed, year=year, decade=decade)
        players = data["players"]
        assert len({p["id"] for p in players}) == len(players)
        retired = []
        collect_cohorts(data, recruits, retired)
        clubs = collect_clubs(data, base)
        outputs["clubs"].extend(clubs)
        outputs["titles"].extend(collect_titles(data, base, leaders))
        moves = Counter(data["exit"]["moves"])
        records = data["first"]["t"]
        payload = data.get("payload", {})
        assert sum(p["pa"] for p in players) <= records["plateAppearances"]
        assert sum(p["outs"] for p in players) <= records["outsRecorded"]
        outputs["years"].append(dict(
            **base, champ=data["champ"], roster=len(players), promoted=data["promotions"],
            dropped=data["drops"], initial=sum(p["initial"] for p in players),
            age=mean(p["age"] for p in players), cash=mean(data["exit"]["nextCash"]),
            minCash=min(data["exit"]["nextCash"]), membersMin=min(t[1] for t in data["rosters"]),
            membersMax=max(t[1] for t in data["rosters"]), salary=mean(p["salary"] for p in players),
            salary90=quant([p["salary"] for p in players], .9), skill=mean(p["ability"] for p in players),
            draft=data["exit"]["draft"], retired=data["exit"]["retired"], release=data["exit"]["release"],
            trade=moves["trade"], foreign=moves["foreign"], free=moves["free"], fa=moves["fa"],
            injuries=data["injuries"], totalGames=data["games"], seconds=data["seconds"],
            rss=data["maxRssKiB"]/1024, heap=data["heapBytes"]/1048576, pack=payload.get("seconds"),
            mib=payload["games"]/1048576 if payload else None,
            totalMiB=payload["total"]/1048576 if payload else None,
            paCoverage=sum(p["pa"] for p in players)/records["plateAppearances"],
            outCoverage=sum(p["outs"] for p in players)/records["outsRecorded"],
            avg330=sum((b:=p.get("first")) is not None and bool(b[0]) and
                       b[0]["plateAppearances"] >= 443 and b[0]["hits"]/b[0]["atBats"] >= .330 for p in players),
            hr40=sum(p["hr"]>=40 for p in players), k200=sum(p["k"]>=200 for p in players),
            wins15=sum(p["w"]>=15 for p in players), app70=sum(p["apps"]>=70 for p in players),
            maxCG=max(p["first"][1]["completeGames"] for p in players if p.get("first") and p["first"][1]),
            maxSHO=max(p["first"][1]["shutouts"] for p in players if p.get("first") and p["first"][1]),
            pinch=records["pinchAppearances"], runner=records["pinchRuns"], defense=records["defensiveEntries"],
        ))
        for level in LEVELS:
            state = data[level]
            outputs["official"].append(dict(**base, level=level, **rates(state)))
            for role, line in state["roles"].items():
                outputs["roles"].append(dict(**base, level=level, role=role, **line))
            collect_players(players, level, samples[model, decade, level])
        pool = pools[model, decade]
        pool["retired"].extend(retired)
        for p in players:
            # 年度更新の衰退を含めるため、連続する2年の大会終了時点を照合する。
            prior = previous.get(p["id"])
            if prior:
                delta = [v-u for u, v in zip(prior[1], p["end"]["groups"], strict=True)]
                pool["growth"][p["age"]].append(
                    [p["ability"], p["ability"] - prior[0], *delta, p["growth"]]
                )
            group = pool["age"][band(p["age"])]
            group.update(n=1, pa=p["pa"], outs=p["outs"], farmPa=p["farmPa"], farmOuts=p["farmOuts"])
        previous = {p["id"]: (p["ability"], p["end"]["groups"]) for p in players}
    for p in recruits.values():
        if p["year"] + 5 <= year:
            outputs["cohorts"].append(dict(model=model, seed=seed, **p))

def cohort_stats(rows):
    return dict(
        count=len(rows), start=mean(p["start"] for p in rows), cap=mean(p["cap"] for p in rows),
        gain=mean(p["gain5"] for p in rows), observed=sum(p["gain5"] is not None for p in rows),
        pa=mean(p["pa"] for p in rows), ip=mean(p["outs"]/3 for p in rows),
        year1=mean(p["arrived"] == 1 for p in rows),
        year3=mean(0 < p["arrived"] <= 3 for p in rows),
        year5=mean(0 < p["arrived"] <= 5 for p in rows),
        wait=mean(p["arrived"] for p in rows if 0 < p["arrived"] <= 5),
        exit5=mean(0 < p["retired"] <= p["year"] + 5 for p in rows),
    )


def collect(years, leaders):
    samples = defaultdict(lambda: defaultdict(list))
    pools = defaultdict(lambda: {"retired": [], "growth": defaultdict(list), "age": defaultdict(Counter)})
    outputs = defaultdict(list)
    for model in MODELS:
        for seed in SEEDS:
            run(model, seed, years, outputs, samples, pools, leaders)
    for (model, decade, level), metrics in samples.items():
        for key, values in metrics.items():
            outputs["dist"].append(dict(
                model=model, decade=decade, level=level, metric=key, n=len(values),
                p10=quant(values,.1), p50=quant(values,.5), p90=quant(values,.9)))
    for (model, decade), pool in pools.items():
        block = dict(model=model, decade=decade)
        for age, group in sorted(pool["growth"].items()):
            stats = dict(zip(("skill","growth","body","tech","mind","inSeason"), map(mean,zip(*group))))
            outputs["growth"].append(dict(**block, age=age, n=len(group), **stats))
        for age in AGES:
            outputs["usage"].append(dict(**block, age=age, **pool["age"][age]))
        for age, span in pool["retired"]:
            outputs["retired"].append(dict(**block, age=age, span=span))
    for model in MODELS:
        for bg in GROUPS:
            for decade in [0,10,20,30]:
                rows = [r for r in outputs["cohorts"] if r["model"] == model and r["bg"] == bg
                        and (not decade or (r["year"] - 2026)//10 == decade//10-1)]
                if rows:
                    outputs["rookies"].append(dict(model=model, bg=bg, decade=decade, **cohort_stats(rows)))
    del outputs["cohorts"]
    return outputs


def selected(rows, **filters):
    return [r for r in rows if all(r[k] == v for k,v in filters.items())]


def avg(rows, key):
    return mean(r.get(key) for r in rows)


def fmt(v, n=2):
    return "—" if v is None else f"{v:.{n}f}"


def triple(values, n=2):
    return " / ".join(fmt(v, n) for v in values)


def spread(values, n=2):
    return triple([quant(values,q) for q in (.1,.5,.9)], n)


def table(columns, rows):
    def line(row):
        assert len(row) == len(columns.split()), (columns, row)
        return "|" + "|".join(str(v) for v in row) + "|"
    return "\n".join([line(columns.split()),line(["---"]*len(columns.split())),*map(line,rows)])


def summarize(data, ref, leaders, cycles):
    npb = read(Path("reports/reboot-balance-2026-12-29/npb.json"))
    team_reference = read(REPORT/"npb-clubs.json")
    lines = ["# 通常日程の測定表", "旧＝0.9.2.4、改＝0.9.2.5。序盤・中盤・終盤は1〜10年目、11〜20年目、21〜30年目。"
             "各区間はシード9251・9252の年度平均。1年目の欄は各シードの初年度平均。— は比較値または分母なし。"]
    for level, label in LEVELS.items():
        official = selected(data["official"], level=level)
        actual = [x["a"] | {"sf": x["sf"]/x["g"]} for x in npb if x["level"]==level]
        if level == "first":
            for a,y in zip(actual,[2024,2025,2026],strict=True):
                a["cg"] = sum(t["cg"] for lg in "cp" for t in team_reference[str(y)+lg])
        rows = []
        for name, key in zip(
            "打率 出塁率 長打率 OPS BABIP 得点 安打 二塁打 三塁打 本塁打 三振率 四球率 死球率 防御率 WHIP 併殺打 犠飛 失策 盗塁 盗塁成功率 引分率 先発球数 先発回 完投 完封 救援数 救援連投率 回跨ぎ率 最多登板".split(),
            "avg obp slg ops babip r h d tr hr k bb hbp era whip dp sf err steals sb draw sp ip cg so rp repeat multi apps".split(),
            strict=True
        ):
            vals = [a[key] for a in actual if key in a]
            n = 1 if key in ("cg","so","apps","sp") else 3
            row = [name, f"{min(vals):.{n}f}–{max(vals):.{n}f}" if vals else "—"]
            for model in MODELS:
                sample = selected(official, model=model)
                row.append(fmt(avg(selected(sample, year=2026),key),n))
                for decade in (10,20,30):
                    row.append(fmt(avg(selected(sample,decade=decade),key),n))
            rows.append(row)
        lines += [f"## {label}", table("項目 NPB年幅 旧初年 旧序 旧中 旧終 改初年 改序 改中 改終", rows)]
        rows = []
        for key, label, n in [("AVG","打率",3),("HR","本塁打",1),("SB","盗塁",1),("ERA","防御率",2),("E","失策",1)]:
            real = ref[level]["dist"].get(key)
            row = [label, triple(real[1:], n) if real else "—"]
            for model in MODELS:
                for decade in (10,30):
                    v = selected(data["dist"],model=model,decade=decade,level=level,metric=key)
                    row.append(triple([v[0][k] for k in ("p10","p50","p90")],n) if v else "—")
            rows.append(row)
        lines += ["個人ごとの10・50・90パーセンタイル。100打席以上、30投球回以上、守備100回以上。"
                  "NPBの個人比較は2026年の期末名簿で確認できた範囲。",
                  table("成績 NPB 旧序 旧終 改序 改終", rows)]
    lines += ["## 初期査定と試合条件の切り分け"]
    controls = []
    for level in LEVELS:
        for model in ("r924","roster925","r925","final925"):
            rowset = selected(data["controls"], model=model,level=level)
            if rowset:
                controls.append([LEVELS[level],model,*(fmt(avg(rowset,k),3) for k in
                               ("avg","r","hr","dp","sf","era","whip","cg"))])
    lines += ["初年度2シード平均。roster925 は新名簿と旧設定、r925 は第1案、final925 は採用案。",
              table("軍 条件 打率 得点 本塁打 併殺 犠飛 防御率 WHIP 完投",controls)]
    rows = []
    for level in LEVELS:
        for decade in (10,20,30):
            for model in ("r924","r925","final925"):
                key = "trial" if model=="r925" else "official"
                ss = selected(data[key], model=model, level=level, decade=decade)
                if ss:
                    rows.append([LEVELS[level],decade,model,*(fmt(avg(ss,k),3) for k in
                                ("avg","r","hr","tr","dp","sf","era","whip","ip","cg"))])
    lines += ["第1案で打高が残ったため、同じ2シードの10年区間ごとに再比較した。",
              table("軍 区間末 条件 打率 得点 本塁打 三塁打 併殺 犠飛 防御率 WHIP 先発回 完投",rows)]
    lines += ["## タイトルと突出値", "リーグ別受賞値の10・50・90パーセンタイル。同率は1件。中継ぎはHP。"]
    rows = []
    for key in leaders["2026c"]:
        if key in ("最多完投","最多完封","最多登板"):
            continue
        row = [key, spread([v[key] for v in leaders.values()],3 if key=="首位打者" else 2)]
        for model in MODELS:
            for decade in (10,20,30):
                wins = selected(data["titles"], model=model, decade=decade, title=key)
                row.append(spread([w["value"] for w in wins],3 if key=="首位打者" else 2))
        rows.append(row)
    lines += [table("部門 NPB 旧序 旧中 旧終 改序 改中 改終", rows)]
    rows = []
    for model in MODELS:
        for d in (10,20,30):
            ys = selected(data["years"],model=model,decade=d)
            rows.append([model,d,*(fmt(avg(ys,k)) for k in ("avg330","hr40","wins15","k200","app70","maxCG","maxSHO"))])
    lines += ["一軍。規定443打席以上で打率.330、本塁打40、15勝、200奪三振、70登板の各水準に達した年間人数と、個人最多完投・完封の年度平均。",
              table("版 区間末 .330 40本 15勝 200K 70登板 最多完投 最多完封",rows)]
    rows = []
    for model in MODELS:
        for role in ("relief","longRelief","setup","closer"):
            roles = selected(data["roles"],model=model,role=role,level="first")
            total = sum(r["games"] for r in roles)
            if total:
                rows.append([model,role,total,*(fmt(sum(r.get(k,0) for r in roles)/total,3) for k in ("pitches","repeated","spans"))])
    lines += ["一軍の救援登板。前日にも同じ階級で登板した割合と、複数イニングに投球した割合。",
              table("版 役割 登板 延べ球数/登板 連投率 回跨ぎ率",rows)]
    lines += ["## 年齢構成・登録と起用", "一軍の打席割合・投球回割合（%）。名簿参考値は2026年末年齢、試作は開幕日満年齢。"]
    rows = []
    for a in AGES:
        real = ref["first"]["ages"]
        row = [a, triple([100 * real[a].get(k,0)/sum(r.get(k,0) for r in real.values()) for k in ("pa","outs")],1)]
        for model in MODELS:
            for d in (10,20,30):
                shifts = selected(data["usage"],model=model,decade=d)
                group = selected(shifts, age=a)
                row.append(triple([100*group[0].get(k,0)/sum(r.get(k,0) for r in shifts) for k in ("pa","outs")],1) if group else "—")
        rows.append(row)
    lines += [table("年齢 NPB 旧序 旧中 旧終 改序 改中 改終",rows)]
    rows = []
    for r in selected(data["rookies"], decade=0):
        rows.append([r["model"],GROUPS[r["bg"]],r["count"],fmt(r["start"]),fmt(r["cap"]),r["observed"],fmt(r["gain"]),
                     *(fmt(r[k]) for k in ("pa","ip","year1","year3","year5","wait","exit5"))])
    lines += ["ドラフト入団から5年追跡できる世代。定着判定は同一シーズン250打席または60投球回以上を初めて達成した時点。"
              "5年目の成長幅は所属を確認できた人のみ。打席・投球回は入団者1人当たり5年累積。到達年は5年以内の到達者のみ。",
              table("版 区分 入団 初期 上限 5年在籍 増分 打席 投球回 初年率 3年率 5年率 到達年 引退率",rows)]
    for heading, keys in [
        ("登録・補強・世代交代", "roster initial age skill promoted dropped draft retired release trade free foreign fa"),
        ("起用・負傷と収支（万円）","pinch runner defense injuries salary salary90 cash minCash"),
    ]:
        rows=[]
        for model in MODELS:
            for decade in (10,20,30):
                ys=selected(data["years"],model=model,decade=decade)
                rows.append([model,decade,*(fmt(avg(ys,k),1) for k in keys.split())])
        captions = ("所属 初期 年齢 能力 昇格 降格 入団 引退 自由契約 交換 外国人 再契約 FA"
                    if keys.startswith("roster") else "代打 代走 守備固め 負傷 平均年俸 年俸90%点 平均残高 最低残高")
        lines += [heading, table("版 区間末 "+captions,rows)]
    rows=[]
    for model in MODELS:
        for d in (10,20,30):
            retire=selected(data["retired"],model=model,decade=d)
            age=[p["age"] for p in retire]
            span=[p["span"] for p in retire if p["span"] is not None]
            rows.append([model,d,len(age),spread(age,1),len(span),spread(span,1)])
    lines += ["引退年の開幕時満年齢と、指名年が分かるゲーム内新人の指名翌年〜引退年の長さ。いずれも10・50・90パーセンタイル。現役選手は右打切り。",
              table("版 区間末 引退数 年齢 新人数 寿命",rows)]
    rows=[]
    for model in MODELS:
        for seed in SEEDS:
            clubs=selected(data["clubs"],model=model,seed=seed)
            for d in (10,20,30):
                block=selected(clubs,decade=d)
                if not block:
                    continue
                winners=Counter(t["name"] for t in block if t["champion"])
                rows.append([model,seed,d,spread([t["pct"] for t in block],3),spread([t["diff"] for t in block],1),
                             spread([t["ability"] for t in block],1),len(winners),"、".join(k+str(v) for k,v in winners.most_common())])
    lines += ["## 球団差・日本一", table("版 シード 区間末 勝率 得失点差 所属22能力平均 日本一球団数 内訳",rows)]

    npb_clubs = [v for group in team_reference.values() for v in group]
    rows = [["NPB 2024–26",spread([t["pct"] for t in npb_clubs],3),spread([t["cg"] for t in npb_clubs],1)]]
    for model in MODELS:
        for d in (10,20,30):
            sample = selected(data["clubs"],model=model,decade=d)
            if sample:
                rows.append([f"{model} {d}",spread([r["pct"] for r in sample],3),
                             "—"])
    lines += ["球団別の勝率分布。ゲームの球団別完投には、移籍前の完投を正しい球団に帰属するための明細がこの出力に含まれない。全体の完投数は一軍の表に掲載。",
              table("対象 勝率 完投", rows)]
    rows=[]
    for model in MODELS:
        for seed in SEEDS:
            for d in (10,20,30):
                ys=selected(data["years"],model=model,seed=seed,decade=d)
                if ys:
                    rows.append([model,seed,ys[-1]["year"],len(ys),fmt(avg(ys,"seconds")),fmt(avg(ys,"pack")),
                                 fmt(max(y["rss"] for y in ys)),fmt(max(y["heap"] for y in ys)),fmt(ys[-1]["totalMiB"])])
    timing_rows = rows
    rows = []
    for model in MODELS:
        for seed in SEEDS:
            for year in (2035,2045,2055):
                subset=selected(data["years"],model=model,seed=seed,year=year)
                if not subset:
                    continue
                r=subset[0]
                history=[x for x in selected(data["years"],model=model,seed=seed) if x["year"]<=year]
                rows.append([model,seed,year,r["initial"],r["roster"],fmt(r["age"]),fmt(r["skill"]),
                             fmt(r["salary"]),fmt(r["cash"]),len({x["champ"] for x in history}),
                             sum(x["totalGames"] for x in history)])
    lines += ["各年の所属者。優勝球団数はその年までに日本一になった球団の数、試合数は全大会の累積。",
              table("版 シード 年 初期 所属 年齢 能力 年俸万円 残高万円 優勝球団数 試合数",rows)]
    lines += ["## 性能", "秒、MiB。処理時間は区間平均で圧縮を含む。RSSはプロセス開始以来の最大、ヒープは年末観測の区間最大。9252は圧縮なし。",
              table("版 シード 年度末 年数 秒/年 圧縮秒/年 RSS ヒープ 原記録累計",timing_rows)]
    if cycles:
        lines += ["別試験。新版9251の隔離IndexedDB保存と再開。自動保存の参照量と旧世代を含む全圧縮容量。",
                  table("年 試合 日本一 セーブMiB DB圧縮MiB 秒",
                        [[c["year"],c["games"],c["champion"],fmt(c["slot"]/1048576),
                          fmt(c["bytes"]/1048576),fmt(c["seconds"])] for c in cycles])]
    return "\n\n".join(lines)+"\n"

def svg(path, height, lines):
    path.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 {height}" width="1100" height="{height}">\n'
        '<style>text{font:15px sans-serif;fill:#163451}.head{font:bold 19px sans-serif}.small{font:13px sans-serif}</style>\n'
        '<rect width="100%" height="100%" fill="#f6fafc"/>\n'
        + "\n".join(lines) + "\n</svg>\n", encoding="utf-8", newline="\n",
    )


def label(x, y, value, cls="", anchor="start"):
    return f'<text x="{x:.1f}" y="{y}" class="{cls}" text-anchor="{anchor}">{escape(str(value))}</text>'


def line(x1, y1, x2, y2, color, width=1, dotted=False):
    dash = ' stroke-dasharray="6 4"' if dotted else ""
    return (f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" '
            f'stroke="{color}" stroke-width="{width}"{dash}/>')


COLORS = ["#ac4d16","#006b7b"]


def panels(path, charts, footnote):
    out = []
    for index, (title, series, xs, band_range) in enumerate(charts):
        left, top = 80 + 545*(index%2), 95 + 275*(index//2)
        out.append(label(left-50,top-35,title,"head"))
        values = [v for group in series for v in group if v is not None]+list(band_range)
        lo, hi = min(values), max(values)
        pad = max(.001, (hi-lo)/8)
        hi, lo = hi+pad, lo-pad

        def point(i, v):
            return (left+i*435/max(len(xs)-1,1), top+160*(hi-v)/(hi-lo))

        if band_range:
            a, b = (point(0,v)[1] for v in band_range)
            out.append(f'<rect x="{left}" y="{b:.1f}" width="435" height="{a-b:.1f}" fill="#e1ebc8"/>')
        for k in range(5):
            v = lo + (hi-lo)*k/4
            x, y = point(0,v)
            out += [line(x,y,x+435,y,"#c4d3df"),label(x-9,round(y)+4,fmt(v,3 if hi-lo<.15 else 2 if hi-lo<10 else 0),"small","end")]
        if lo < 0 < hi:
            y = point(0,0)[1]
            out.append(line(left,y,left+435,y,"#7f97a7",1.4))
        ticks = sorted({round(i*(len(xs)-1)/5) for i in range(6)})
        for i in ticks:
            x, _ = point(i,lo)
            out.append(label(x,top+191,xs[i],"small","middle"))
        for j, group in enumerate(series):
            last = None
            for i, v in enumerate(group):
                if v is None:
                    last = None
                    continue
                x, y = point(i,v)
                if last:
                    out.append(line(*last,x,y,COLORS[j],2.6,j==0))
                out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.4" fill="{COLORS[j]}"><title>{xs[i]}　{MODELS[j]}　{v:.4f}</title></circle>')
                last = (x,y)
    for i,name in enumerate(("0.9.2.4","0.9.2.5")):
        x = 25+i*133
        out.extend([line(x,22,x+45,22,COLORS[i],3,i==0),label(x+54,27,name)])
    out.append(label(305,27,footnote))
    svg(path,275*((len(charts)+1)//2)+24,out)


def history_chart(path, data):
    out = [label(20,30,"リーグ内勝率順位　／　★ 日本一　　上段 0.9.2.4　下段 0.9.2.5","head")]
    for mi, model in enumerate(MODELS):
        for si, seed in enumerate(SEEDS):
            top = 78+(mi*2+si)*339
            out.append(label(20,top-9,f"{model} ・ {seed}"))
            clubs = selected(data["clubs"],model=model,seed=seed)
            first = sorted(selected(clubs,year=2026),key=lambda t:(t["league"],t["club"]))
            for n, team in enumerate(first):
                y = top+n*24+(9 if n>=6 else 0)
                out.append(label(20,y+17,team["name"],"small"))
                for i, row in enumerate(selected(clubs,club=team["club"])):
                    x = 155+31*i
                    if n==0:
                        out.append(label(x+15,top-9,str(row["year"])[2:],"small","middle"))
                    color = ["#79d2be","#a3dfd6","#cde4ea","#dee5ef","#f7d9ab","#f0b994"][row["rank"]-1]
                    out.append(f'<rect x="{x}" y="{y}" width="30" height="23" fill="{color}"/>')
                    out.append(label(x+15,y+16,str(row["rank"])+("★" if row["champion"] else ""),"small","middle"))
    svg(path,1408,out)


def charts(out, data, refs, years):
    npb = read(Path("reports/reboot-balance-2026-12-29/npb.json"))
    plots = []
    dates = range(2026,2026+years)
    for key, name in (("r","得点 / 試合"),("avg","打率"),("hr","本塁打 / 試合"),("dp","併殺打 / 試合")):
        for level, title in LEVELS.items():
            values = [x["a"][key] for x in npb if x["level"]==level]
            series = [[avg(selected(data["official"],level=level,model=m,year=y), key)
                       for y in dates] for m in MODELS]
            plots.append((title+"　"+name, series, dates, (min(values),max(values))))
    panels(out/"league.svg",plots,"年度ごとの2シード平均　薄緑帯はNPB 2024〜26年の年度幅")
    plots = []
    for key,name in (("skill","22能力平均"),("growth","22能力の年間差"),("body","身体の年間差"),
                     ("tech","技術の年間差"),("mind","判断の年間差")):
        pool = selected(data["growth"],decade=((years-1)//10+1)*10)
        ages = range(19,41)
        series = [[next((r[key] for r in pool if r["age"]==a and r["model"]==m and r["n"]>=10),None)
                   for a in ages] for m in MODELS]
        plots.append((name,series,ages,()))
    plots.append(("初期選手の残存人数",[[avg(selected(data["years"],model=m,year=y),"initial") for y in dates] for m in MODELS],dates,()))
    panels(out/"growth.svg",plots,"終盤の年齢別集計（延べ10人未満を除く）　残存人数のみ全年度の2シード平均")
    history_chart(out/"history.svg",data)
    # 累積件数が十分な個人の裾と中央値。打率・防御率に共通の分母基準を適用。
    lines = [label(24,32,"選手成績の分布　10％点 ━ ● 中央値 ━ 90％点","head")]
    for j,(key,name) in enumerate((("AVG","打率"),("ERA","防御率"),("HR","本塁打"),("SB","盗塁"))):
        for i,(level,title) in enumerate(LEVELS.items()):
            left, top = 25+545*i, 70+235*j
            lines.append(label(left,top,title+"　"+name,"head"))
            rows = [("NPB 2026",refs[level]["dist"][key][1:],"#445973")]
            for k,m in enumerate(MODELS):
                for d in (10,30):
                    v = selected(data["dist"],model=m,level=level,metric=key,decade=d)
                    if v:
                        rows.append((m+(" 序盤" if d==10 else " 終盤"),[v[0][x] for x in ("p10","p50","p90")],COLORS[k]))
            lo = min(x[1][0] for x in rows)
            hi = max(x[1][2] for x in rows)
            for k,(caption,values,color) in enumerate(rows):
                y = top+28+k*35
                x,b,z = [left+115+(v-lo)*197/max(hi-lo,.001) for v in values]
                lines += [label(left,y+5,caption),line(x,y,z,y,color,4),
                          line(x,y-6,x,y+6,color,2),line(z,y-6,z,y+6,color,2),
                          f'<circle cx="{b:.1f}" cy="{y}" r="6" fill="{color}"/>',
                          label(left+337,y+5,triple(values,3 if key=="AVG" else 2 if key=="ERA" else 1))]
    svg(out/"distribution.svg",990,lines)

def initial_audit():
    """旧版の査定値はGitから読み、選手・球種の対応を検査する。"""
    import subprocess

    source = Path("src/data/reboot/initial-2026")
    metrics = []
    changed = set()
    players = pitches = public = 0
    for path in sorted(source.glob("*.json")):
        data = read(path)
        if not isinstance(data,list):
            continue
        old = json.loads(subprocess.check_output([
            "git","-c","safe.directory="+Path.cwd().as_posix(),
            "show","6e1f041:"+path.as_posix(),
        ]))
        assert len(data) == len(old) == 70
        if data != old:
            changed.add(path.stem)
        for a,b in zip(old,data,strict=True):
            for key in ("id","name","birth","origin","hands","size","primary","samples","drafted"):
                assert a.get(key) == b.get(key), (path,key)
            assert len(a["pitches"]) == len(b["pitches"])
            assert len(b["ability"]) == 22 and len(b["defense"]) == 9
            for u,v in zip(a["pitches"],b["pitches"],strict=True):
                assert u[:4] == v[:4] and u[8:] == v[8:]
                pitches += 1
            players += 1
            public += b["basis"] == "public"
        for model,roster in zip(MODELS,(old,data)):
            batters = [p for p in roster if p["primary"] != "P"]
            arms = [v for p in roster for v in p["pitches"]]
            metrics.append(dict(
                model=model,club=path.stem,batters=len(batters),pitches=len(arms),
                skill=mean(v[0]/1000 for p in roster for v in p["ability"]),
                cap=mean(v[1]/1000 for p in roster for v in p["ability"]),
                contact=mean(v[0]/1000 for p in batters for v in p["ability"][:2]),
                power=mean(v[0]/1000 for p in batters for v in p["ability"][2:4]),
                control=mean(v[4]/1000 for v in arms),repeat=mean(v[6]/1000 for v in arms)))
    assert (players,public,pitches)==(840,835,2075) and changed=={"club-h"}
    return metrics


def controls():
    out = []
    for model in ("r924","roster925","r925","final925"):
        for seed in SEEDS:
            raw = read(ROOT / "balance" / f"{model}-{seed}-2026.json")
            if model=="r924" and seed==9251:
                replay = read(ROOT / "balance" / "replay-r924-9251-2026.json")
                for k in ("seconds","maxRssKiB","heapBytes","payload"):
                    raw.pop(k,None)
                    replay.pop(k,None)
                assert replay == raw
            for level in LEVELS:
                out.append(dict(model=model,seed=seed,level=level,**rates(raw[level])))
    return out


def economics(out, data, years):
    dates = range(2026,2026+years)
    plotted = []
    for key, name in (("cash","翌季開始時の平均残高（万円）"),("salary","選手の平均年俸（万円）"),
                      ("age","平均年齢（歳）"),("retired","引退人数"),("draft","入団契約人数"),
                      ("skill","22能力平均")):
        series=[[avg(selected(data["years"],model=m,year=y),key) for y in dates] for m in MODELS]
        plotted.append((name,series,dates,()))
    panels(out/"economics.svg",plotted,"年度別の2シード平均　年俸と能力はシーズン終了時の所属選手")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--years", type=int, default=30, choices=range(1,31))
    parser.add_argument("--npb", type=Path, help="期末名簿の中間表から参考分布を再作成")
    args = parser.parse_args()
    out = REPORT if args.years == 30 else ROOT / "preview925"
    out.mkdir(exist_ok=True, parents=True)
    if args.npb:
        refs = reference(args.npb)
        (REPORT/"npb-players.json").write_text(json.dumps(refs, indent=2, ensure_ascii=False)+"\n",encoding="utf-8")
    refs = read(REPORT/"npb-players.json")
    leaders = read(REPORT/"npb-leaders.json")
    data = collect(args.years, leaders)
    data["assessment"] = initial_audit()
    if args.years == 30:
        assert len(data["years"]) == 120
        assert len(data["clubs"]) == 1440
        assert all(r["membersMax"] <= 70 and r["minCash"] >= 0 for r in data["years"])
        assert all(r["paCoverage"] == r["outCoverage"] == 1 for r in data["years"])
    if args.years==30 or (ROOT/"balance"/"replay-r924-9251-2026.json").exists():
        data["controls"] = controls()
    for i in range(args.years):
        for seed in SEEDS:
            raw = read(ROOT/"balance"/f"r925-{seed}-{2026+i}.json")
            for level in LEVELS:
                data["trial"].append(dict(model="r925",seed=seed,year=2026+i,decade=10*(i//10+1),
                                          level=level, **rates(raw[level])))
    economics(out, data, args.years)
    for key, rows in data.items():
        write_rows(out / (key+".csv"), rows)
    charts(out, data, refs, args.years)
    db = ROOT/"final925-9251.json"
    cycles = read(db) if db.exists() else []
    for c in cycles:
        if c["year"] < 2026 + args.years:
            row = selected(data["years"],model="final925",seed=9251,year=c["year"])[0]
            assert row["champ"] == c["champion"] and row["totalGames"] == c["games"]
    if args.years == 30:
        assert len(cycles) >= 3
        write_rows(out/"saves.csv", [{k:c[k] for k in ("year","games","champion","slot","bytes","seconds")} for c in cycles])
    (out/"measurements.md").write_text(summarize(data,refs,leaders,cycles),encoding="utf-8",newline="\n")
    print(out, len(data["years"]), "seasons", sum(r["totalGames"] for r in data["years"]), "games")


if __name__ == "__main__":
    main()
