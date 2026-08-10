#!/usr/bin/env python3
"""Read-only extraction of ARSAM canonical workbook JSON -> compact structured
source file for the panel-admin finance control plane.

Reads (read-only):  /Users/karaca/DEV/arsam_xls_json/{tables,periods.json,_stats.json}
Writes:             <worktree>/src/data/finance/financeSource.json

No value is invented: every number/string emitted here is copied from the
canonical JSON conversion of Masterplan v16. Broken Excel results (#REF!,
#VALUE!, #DIV/0!) are preserved verbatim as evidence.
"""
import json
import os
import sys
from collections import Counter, OrderedDict

SRC = "/Users/karaca/DEV/arsam_xls_json"
OUT = sys.argv[1]

MONTH_KEYS = None  # filled from a timeseries table schema


def load(rel):
    with open(os.path.join(SRC, rel), encoding="utf-8") as fh:
        return json.load(fh)


def cell(rec, key):
    v = rec.get(key)
    if isinstance(v, dict):
        return v.get("v")
    return v


def formula(rec, key):
    v = rec.get(key)
    if isinstance(v, dict):
        return v.get("f")
    return None


def is_err(v):
    return isinstance(v, str) and v.startswith("#")


def period_cols(table):
    return [c for c in table["schema"]["columns"] if c.get("role") == "period"]


def series(rec, pcols):
    """Monthly series preserving error strings; None for blank."""
    out = []
    for c in pcols:
        v = cell(rec, c["key"])
        if v is None or v == "":
            out.append(None)
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            out.append(round(v, 2))
        else:
            out.append(v)
    return out


def err_census(vals):
    c = Counter(v for v in vals if is_err(v))
    return dict(c)


def yearly_from(vals, months):
    """Sum numeric-only values per calendar year; report skipped/error cells."""
    acc = OrderedDict()
    for v, m in zip(vals, months):
        y = m["year"]
        slot = acc.setdefault(y, {"sum": 0.0, "numeric": 0, "errors": 0, "blank": 0})
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            slot["sum"] += v
            slot["numeric"] += 1
        elif is_err(v):
            slot["errors"] += 1
        else:
            slot["blank"] += 1
    for slot in acc.values():
        slot["sum"] = round(slot["sum"], 2)
    return acc


# --------------------------------------------------------------------------
# 03 Takvim — canonical monthly axis
# --------------------------------------------------------------------------
periods = load("periods.json")
canon = periods.get("canonicalMonthly") or periods.get("canonical") or []
if not canon:
    # fall back to the axis carried by a timeseries table
    t = load("tables/gelir_senaryosu__metrik_t1.json")
    canon = [c["periodCanonical"] for c in period_cols(t)]

gelir = load("tables/gelir_senaryosu__metrik_t1.json")
GP = period_cols(gelir)
MONTH_KEYS = [c["key"] for c in GP]

TR_MONTH = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"]
months = []
for i, c in enumerate(GP):
    ym = c["periodCanonical"]
    y, m = ym.split("-")
    months.append({
        "index": i,
        "ym": ym,
        "label": c["label"],
        "shortLabel": f"{TR_MONTH[int(m) - 1]} {y[2:]}",
        "year": int(y),
        "month": int(m),
        "quarter": f"{y}-Q{(int(m) - 1) // 3 + 1}",
        "halfYear": f"{y}-H{1 if int(m) <= 6 else 2}",
    })

years = sorted({m["year"] for m in months})
quarters = []
for m in months:
    if not quarters or quarters[-1]["key"] != m["quarter"]:
        quarters.append({"key": m["quarter"], "year": m["year"], "months": []})
    quarters[-1]["months"].append(m["ym"])


# --------------------------------------------------------------------------
# 06 Gelir Modelleri — GELİR SENARYOSU
# --------------------------------------------------------------------------
def timeseries_rows(table, key_field, keep_monthly=True):
    pcols = period_cols(table)
    rows = []
    for rec in table["records"]:
        label = cell(rec, key_field)
        if label is None:
            continue
        vals = series(rec, pcols)
        f = None
        for c in pcols:
            f = formula(rec, c["key"])
            if f:
                break
        row = {
            "label": str(label).strip(),
            "section": rec.get("_section"),
            "role": rec.get("_role"),
            "sourceRow": rec.get("_row"),
            "sampleFormula": f,
            "errors": err_census(vals),
            "errorCount": sum(1 for v in vals if is_err(v)),
            "cellCount": len(vals),
            "yearly": yearly_from(vals, months),
        }
        if keep_monthly:
            row["monthly"] = vals
        rows.append(row)
    return rows


revenue_rows = timeseries_rows(gelir, "metrik")

# --------------------------------------------------------------------------
# 09 Personel Planı — İK PLANI + OPEX headcount/payroll rows
# --------------------------------------------------------------------------
ik = load("tables/ik_plani__rol_kodu_t1.json")
ik_pcols = period_cols(ik)
roles = []
for rec in ik["records"]:
    code = cell(rec, "rol_kodu")
    name = cell(rec, "rol_adi")
    if not code and not name:
        continue
    start = None
    for c in ik_pcols:
        v = cell(rec, c["key"])
        if v is True or (isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0):
            start = c["periodCanonical"]
            break
    roles.append({
        "roleCode": code,
        "roleName": name,
        "jobFamily": cell(rec, "job_family"),
        "hardware": cell(rec, "donanim"),
        "hardwareCost": cell(rec, "maliyet"),
        "level": cell(rec, "kademe"),
        "title": cell(rec, "unvan"),
        "salary": cell(rec, "maas"),
        "startMonth": start,
        "section": rec.get("_section"),
    })
roles = [r for r in roles if r["roleCode"] or r["roleName"]]

by_level = Counter(r["level"] for r in roles if r["level"])
by_family = Counter(r["jobFamily"] for r in roles if r["jobFamily"])

# --------------------------------------------------------------------------
# 10 OPEX
# --------------------------------------------------------------------------
opex = load("tables/opex__gider_kalemi_t1.json")
opex_rows = timeseries_rows(opex, "gider_kalemi", keep_monthly=False)
# keep monthly only for total / summary rows to bound payload size
opex_full = timeseries_rows(opex, "gider_kalemi", keep_monthly=True)
for r, rf in zip(opex_rows, opex_full):
    if rf["role"] in ("total", "summary"):
        r["monthly"] = rf["monthly"]

marketing = load("tables/dijital_pazarlama__kanal_kalem_t1.json")
marketing_rows = timeseries_rows(marketing, "kanal_kalem", keep_monthly=False)
marketing_full = timeseries_rows(marketing, "kanal_kalem", keep_monthly=True)
for r, rf in zip(marketing_rows, marketing_full):
    if rf["role"] == "total":
        r["monthly"] = rf["monthly"]

# --------------------------------------------------------------------------
# 11 CAPEX
# --------------------------------------------------------------------------
capex = load("tables/capex__kalem_t1.json")
capex_rows = []
for rec in capex["records"]:
    label = cell(rec, "kalem")
    if label is None:
        continue
    capex_rows.append({
        "label": str(label).strip(),
        "section": rec.get("_section"),
        "role": rec.get("_role"),
        "amount": cell(rec, "tutar"),
        "period": cell(rec, "donem"),
        "category": cell(rec, "kategori"),
        "note": cell(rec, "not"),
        "formula": formula(rec, "tutar"),
    })

# --------------------------------------------------------------------------
# 15 Gelir Tablosu (KÂR ZARAR) / 16 Nakit Akışı (NAKİT AKIŞI)
# --------------------------------------------------------------------------
pnl = load("tables/kar_zarar__kalem_t1.json")
pnl_rows = timeseries_rows(pnl, "kalem")
cash = load("tables/nakit_akisi__kalem_t1.json")
cash_rows = timeseries_rows(cash, "kalem")

# --------------------------------------------------------------------------
# 19 KPI Dashboard — DASHBOARD v2 (IFERROR wrapped) + hidden legacy DASHBOARD
# --------------------------------------------------------------------------
dv2 = load("tables/dashboard_v2__3_yillik_p_l_ozet_gelir_bord_t1.json")
dv2_rows = []
for rec in dv2["records"]:
    y = cell(rec, "yil")
    if y is None:
        continue
    dv2_rows.append({
        "year": y,
        "revenue": cell(rec, "gelir"),
        "payroll": cell(rec, "bordro"),
        "otherExpense": cell(rec, "diger_gider"),
        "totalExpense": cell(rec, "toplam_gider"),
        "net": cell(rec, "net"),
        "headcount": cell(rec, "kadro"),
        "cashEnd": cell(rec, "nakit_sonu"),
        "role": rec.get("_role"),
        "usesIferror": bool(formula(rec, "net") and "IFERROR" in str(formula(rec, "net")).upper()),
        "formulaNet": formula(rec, "net"),
    })

dold = load("tables/dashboard__yillik_ozet_t1.json")
dold_rows = []
for rec in dold["records"]:
    y = cell(rec, "yil")
    if y is None:
        continue
    vals = [cell(rec, k) for k in ("gelir", "gider", "net", "kadro", "nakit_sonu")]
    dold_rows.append({
        "year": y,
        "revenue": vals[0], "expense": vals[1], "net": vals[2],
        "headcount": vals[3], "cashEnd": vals[4],
        "errorCount": sum(1 for v in vals if is_err(v)),
        "role": rec.get("_role"),
    })

# --------------------------------------------------------------------------
# Parameters (PARAMETRELER) — model parameters, incl. tax rates
# --------------------------------------------------------------------------
par = load("tables/parametreler__parametre_t1.json")
WANT = {"MAKROEKONOMİK", "PERSONEL", "OFİS", "YATIRIM", "GELİR PARAMETRELERİ",
        "HOŞGELDİN PAKETİ", "SOSYAL BÜTÇE", "CAPEX BİRİM FİYATLARI"}
params = []
for rec in par["records"]:
    sec = rec.get("_section")
    if sec not in WANT:
        continue
    name = cell(rec, "parametre")
    if name is None:
        continue
    params.append({
        "section": sec,
        "name": str(name).strip(),
        "value": cell(rec, "deger"),
        "unit": cell(rec, "birim"),
        "note": cell(rec, "aciklama"),
        "formula": formula(rec, "deger"),
    })

# --------------------------------------------------------------------------
# Contradiction report (ÇELİŞKİ RAPORU) — source-quality provenance
# --------------------------------------------------------------------------
contradictions = []
try:
    cr = load("tables/celiski_raporu__ana_t1.json")
    cols = [c["key"] for c in cr["schema"]["columns"]]
    for rec in cr["records"]:
        row = {k: cell(rec, k) for k in cols}
        if any(v not in (None, "") for v in row.values()):
            contradictions.append(row)
except FileNotFoundError:
    pass

stats = load("_stats.json")

payload = {
    "meta": {
        "source": "Masterplan v16 → arsam_xls_json (read-only canonical conversion)",
        "sourceReport": "RAPOR.md",
        "workbookSheets": len(stats["per_sheet"]),
        "tables": stats["tables"],
        "records": stats["records"],
        "monthCount": len(months),
        "horizon": f"{months[0]['ym']} … {months[-1]['ym']}",
        "currency": "TRY",
        "extractedFrom": [
            "tables/gelir_senaryosu__metrik_t1.json",
            "tables/ik_plani__rol_kodu_t1.json",
            "tables/opex__gider_kalemi_t1.json",
            "tables/dijital_pazarlama__kanal_kalem_t1.json",
            "tables/capex__kalem_t1.json",
            "tables/kar_zarar__kalem_t1.json",
            "tables/nakit_akisi__kalem_t1.json",
            "tables/dashboard_v2__3_yillik_p_l_ozet_gelir_bord_t1.json",
            "tables/dashboard__yillik_ozet_t1.json",
            "tables/parametreler__parametre_t1.json",
            "tables/celiski_raporu__ana_t1.json",
            "periods.json",
            "_stats.json",
        ],
        "note": "Hiçbir tutar/oran üretilmedi; #REF!/#VALUE! sonuçları kanıt olarak korunmuştur.",
    },
    "calendar": {"months": months, "years": years, "quarters": quarters},
    "revenue": {"sheet": gelir["sheet"], "title": gelir["title"], "rows": revenue_rows},
    "personnel": {
        "sheet": ik["sheet"], "title": ik.get("title"),
        "roles": roles,
        "byLevel": dict(by_level), "byFamily": dict(by_family),
        "roleCount": len(roles),
    },
    "opex": {"sheet": opex["sheet"], "title": opex["title"], "rows": opex_rows},
    "marketing": {"sheet": marketing["sheet"], "title": marketing["title"], "rows": marketing_rows},
    "capex": {"sheet": capex["sheet"], "title": capex["title"], "rows": capex_rows},
    "pnl": {"sheet": pnl["sheet"], "title": pnl["title"], "rows": pnl_rows},
    "cash": {"sheet": cash["sheet"], "title": cash["title"], "rows": cash_rows},
    "dashboardV2": {"sheet": dv2["sheet"], "title": dv2["title"], "rows": dv2_rows},
    "dashboardLegacy": {"sheet": dold["sheet"], "title": dold["title"], "hidden": True, "rows": dold_rows},
    "parameters": params,
    "contradictions": contradictions,
}

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, "w", encoding="utf-8") as fh:
    json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))

print("wrote", OUT, os.path.getsize(OUT), "bytes")
print("months", len(months), "revenue rows", len(revenue_rows), "roles", len(roles))
print("opex rows", len(opex_rows), "capex rows", len(capex_rows))
print("pnl rows", len(pnl_rows), "cash rows", len(cash_rows))
print("params", len(params), "contradictions", len(contradictions))
