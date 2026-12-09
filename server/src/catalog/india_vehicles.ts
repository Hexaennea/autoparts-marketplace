// Vehicle master data for the Indian market: makes, models, generations and powertrains.
//
// One "variant" here is one powertrain of one generation (engine + fuel + gearbox over a year
// range), which is the level parts fitment is defined at. It is NOT a trim list (LXi / VXi / ZXi):
// trims of the same engine share their mechanical parts.
//
// The data is kept as text so it stays readable and easy to extend:
//
//   = Make | Country
//   # Model | body type            (hatchback, sedan, suv, muv, pickup, coupe, van)
//   Generation | 2018-2024 | label, fuel, gearbox, cc, engine code, years; next powertrain; ...
//
//   fuel     P petrol · D diesel · C CNG · E electric · H hybrid
//   gearbox  M manual · A automatic · AMT · CVT · DCT   ("M/AMT" = one variant for each)
//   cc       engine displacement (0 for electric)
//   engine code and years are optional; years default to the generation's ("2018-" = still on sale)
//   "-" as the generation means the model has only one.
//
// Sources: manufacturer brochures and press material as generally known up to early 2026. Year
// ranges are model years on sale in India and can be a year off for run-out stock; admins can
// correct any row in Admin -> Vehicles & catalogue. services/master_data.ts loads it.

export type Fuel = "petrol" | "diesel" | "cng" | "electric" | "hybrid";
export type Transmission = "manual" | "automatic" | "amt" | "cvt" | "dct";
export const BODY_TYPES = ["hatchback", "sedan", "suv", "muv", "pickup", "coupe", "van"] as const;

export interface CatalogVariant {
  /** Stable identity of this row (stored in variants.catalog_key), so a re-run never duplicates it. */
  key: string;
  name: string;
  generation: string | null;
  yearFrom: number;
  yearTo: number | null;
  fuel: Fuel;
  transmission: Transmission;
  engineCc: number | null;
  engineCode: string | null;
}
export interface CatalogModel { name: string; bodyType: (typeof BODY_TYPES)[number]; variants: CatalogVariant[] }
export interface CatalogMake { name: string; country: string; models: CatalogModel[] }

const FUELS: Record<string, Fuel> = { P: "petrol", D: "diesel", C: "cng", E: "electric", H: "hybrid" };
const GEARBOXES: Record<string, Transmission> = { M: "manual", A: "automatic", AMT: "amt", CVT: "cvt", DCT: "dct" };
const YEARS = /^(\d{4})-(\d{4})?$/;

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9.+]+/g, "-").replace(/^-+|-+$/g, "") || "x";

/** Parse the text format above. Throws with the line number on any mistake, so bad data never loads silently. */
export function parseVehicles(text: string): CatalogMake[] {
  const makes: CatalogMake[] = [];
  const keys = new Set<string>();
  let make: CatalogMake | null = null;
  let model: CatalogModel | null = null;
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const fail = (why: string): never => { throw new Error(`Vehicle data line ${i + 1}: ${why} -> ${line}`); };
    if (line.startsWith("= ")) {
      const [name, country] = line.slice(2).split("|").map((s) => s.trim());
      if (!name || !country) fail("expected '= Make | Country'");
      if (makes.some((m) => m.name === name)) fail("make listed twice");
      make = { name: name!, country: country!, models: [] };
      makes.push(make);
      model = null;
    } else if (line.startsWith("# ")) {
      if (!make) fail("model before any make");
      const [name, body] = line.slice(2).split("|").map((s) => s.trim());
      if (!name || !(BODY_TYPES as readonly string[]).includes(body ?? "")) fail("expected '# Model | body type'");
      if (make!.models.some((m) => m.name === name)) fail("model listed twice");
      model = { name: name!, bodyType: body as CatalogModel["bodyType"], variants: [] };
      make!.models.push(model);
    } else {
      if (!make || !model) fail("generation before any model");
      const parts = line.split("|").map((s) => s.trim());
      if (parts.length !== 3) fail("expected 'Generation | years | powertrains'");
      const generation = parts[0] === "-" ? null : parts[0]!;
      const span = YEARS.exec(parts[1]!);
      if (!span) fail("bad year range");
      const genFrom = Number(span![1]);
      const genTo = span![2] ? Number(span![2]) : null;
      for (const entry of parts[2]!.split(";")) {
        const f = entry.split(",").map((s) => s.trim());
        if (f.length < 4) fail(`powertrain needs 'label, fuel, gearbox, cc' (${entry.trim()})`);
        const [label, fuelCode, gearboxes, cc, ...rest] = f as [string, string, string, string, ...string[]];
        const fuel = FUELS[fuelCode];
        if (!label || !fuel || !/^\d+$/.test(cc)) fail(`bad powertrain (${entry.trim()})`);
        let yearFrom = genFrom;
        let yearTo = genTo;
        let engineCode: string | null = null;
        for (const extra of rest) {
          if (!extra) continue;
          const y = YEARS.exec(extra);
          if (y) { yearFrom = Number(y[1]); yearTo = y[2] ? Number(y[2]) : null; }
          else if (engineCode === null) engineCode = extra;
          else fail(`unexpected '${extra}'`);
        }
        if (yearFrom < 1950 || yearFrom > 2100 || (yearTo !== null && yearTo < yearFrom)) fail(`bad years (${entry.trim()})`);
        for (const g of gearboxes.split("/")) {
          const transmission = GEARBOXES[g.trim()];
          if (!transmission) fail(`unknown gearbox '${g}'`);
          // "1.2 Kappa CVT, P, CVT" -> name "1.2 Kappa": the gearbox is shown from its own column.
          const name = label.replace(/\s+(AT|AMT|AGS|CVT|DCT|DCA)$/, "") || label;
          const key = [slug(make!.name), slug(model!.name), slug(generation ?? "-"), slug(name), fuel![0], transmission, yearFrom].join("/");
          if (keys.has(key)) fail(`duplicate powertrain (${key})`);
          keys.add(key);
          model!.variants.push({
            key, name, generation, yearFrom, yearTo, fuel: fuel!, transmission: transmission!,
            engineCc: Number(cc) > 0 ? Number(cc) : null, engineCode,
          });
        }
      }
    }
  }
  for (const m of makes) {
    if (!m.models.length) throw new Error(`Vehicle data: ${m.name} has no models`);
    for (const mo of m.models) if (!mo.variants.length) throw new Error(`Vehicle data: ${m.name} ${mo.name} has no powertrains`);
  }
  return makes;
}

let parsed: CatalogMake[] | null = null;
/** The catalogue, parsed once on first use. */
export function indiaVehicles(): CatalogMake[] {
  parsed ??= parseVehicles(INDIA_VEHICLES_TEXT);
  return parsed;
}

export const INDIA_VEHICLES_TEXT = `
= Maruti Suzuki | India
# 800 | hatchback
- | 1986-2014 | 0.8 MPFI, P, M, 796, F8B
# Omni | van
- | 1984-2019 | 0.8, P, M, 796, F8B
# Gypsy | suv
MG410 | 1985-1996 | 1.0, P, M, 970, F10A
King | 1996-2019 | 1.3, P, M, 1298, G13BB
# Zen | hatchback
1st gen | 1993-2006 | 1.0, P, M, 993, G10B; 1.0 AT, P, A, 993, G10B, 1996-2003; 1.5 D, D, M, 1527, TUD5, 1998-2004
# Zen Estilo | hatchback
- | 2006-2013 | 1.1, P, M, 1061, F10D, 2006-2009; 1.0 K-Series, P, M, 998, K10B, 2009-2013
# Esteem | sedan
- | 1994-2007 | 1.3, P, M, 1298, G13BB; 1.5 D, D, M, 1527, TUD5, 1998-2004
# Baleno | hatchback
Sedan (1999) | 1999-2007 | 1.6, P, M, 1590, G16B
1st gen | 2015-2022 | 1.2 K-Series, P, M/CVT, 1197, K12M; 1.3 DDiS, D, M, 1248, D13A, 2015-2020; 1.0 Boosterjet RS, P, M, 998, K10C, 2017-2020
2nd gen | 2022- | 1.2 DualJet, P, M/AMT, 1197, K12N; 1.2 S-CNG, C, M, 1197, K12N
# Alto | hatchback
1st gen | 2000-2012 | 0.8, P, M, 796, F8D; 1.1, P, M, 1061, F10D, 2000-2004
# Alto 800 | hatchback
- | 2012-2023 | 0.8, P, M, 796, F8D; 0.8 CNG, C, M, 796, F8D
# Alto K10 | hatchback
1st gen | 2010-2014 | 1.0 K-Series, P, M, 998, K10B
2nd gen | 2014-2020 | 1.0 K-Series, P, M/AMT, 998, K10B; 1.0 CNG, C, M, 998, K10B
3rd gen | 2022- | 1.0 DualJet, P, M/AMT, 998, K10C; 1.0 S-CNG, C, M, 998, K10C
# Wagon R | hatchback
1st gen | 1999-2010 | 1.1, P, M, 1061, F10D
2nd gen | 2010-2019 | 1.0 K-Series, P, M, 998, K10B; 1.0 K-Series AMT, P, AMT, 998, K10B, 2015-2019; 1.0 CNG, C, M, 998, K10B
3rd gen | 2019- | 1.0, P, M/AMT, 998, K10C; 1.2, P, M/AMT, 1197, K12N; 1.0 S-CNG, C, M, 998, K10C
# A-Star | hatchback
- | 2008-2014 | 1.0 K-Series, P, M, 998, K10B; 1.0 K-Series AT, P, A, 998, K10B, 2010-2014
# Ritz | hatchback
- | 2009-2017 | 1.2 K-Series, P, M, 1197, K12M; 1.2 K-Series AT, P, A, 1197, K12M, 2013-2017; 1.3 DDiS, D, M, 1248, D13A
# Swift | hatchback
1st gen | 2005-2011 | 1.3, P, M, 1298, G13BB, 2005-2010; 1.2 K-Series, P, M, 1197, K12M, 2010-2011; 1.3 DDiS, D, M, 1248, D13A, 2007-2011
2nd gen | 2011-2018 | 1.2 K-Series, P, M, 1197, K12M; 1.3 DDiS, D, M, 1248, D13A
3rd gen | 2018-2024 | 1.2 K-Series, P, M/AMT, 1197, K12M; 1.3 DDiS, D, M/AMT, 1248, D13A, 2018-2020; 1.2 S-CNG, C, M, 1197, K12N, 2022-2024
4th gen | 2024- | 1.2 Z-Series, P, M/AMT, 1197, Z12E; 1.2 Z-Series S-CNG, C, M, 1197, Z12E
# Dzire | sedan
1st gen (Swift Dzire) | 2008-2012 | 1.3, P, M, 1298, G13BB, 2008-2010; 1.2 K-Series, P, M, 1197, K12M, 2010-2012; 1.3 DDiS, D, M, 1248, D13A
2nd gen (Swift Dzire) | 2012-2017 | 1.2 K-Series, P, M/A, 1197, K12M; 1.3 DDiS, D, M, 1248, D13A; 1.3 DDiS AGS, D, AMT, 1248, D13A, 2016-2017
3rd gen | 2017-2024 | 1.2 K-Series, P, M/AMT, 1197, K12M; 1.3 DDiS, D, M/AMT, 1248, D13A, 2017-2020; 1.2 S-CNG, C, M, 1197, K12N, 2022-2024
4th gen | 2024- | 1.2 Z-Series, P, M/AMT, 1197, Z12E; 1.2 Z-Series S-CNG, C, M, 1197, Z12E
# SX4 | sedan
- | 2007-2014 | 1.6 VVT, P, M/A, 1586, M16A; 1.3 DDiS, D, M, 1248, D13A, 2011-2014; 1.6 CNG, C, M, 1586, M16A, 2010-2014
# Ciaz | sedan
- | 2014-2025 | 1.4 K-Series, P, M/A, 1373, K14B, 2014-2018; 1.5 K-Series, P, M/A, 1462, K15B, 2018-2025; 1.3 DDiS SHVS, D, M, 1248, D13A, 2014-2020; 1.5 DDiS, D, M, 1498, E15A, 2019-2020
# Kizashi | sedan
- | 2011-2014 | 2.4, P, M/CVT, 2393, J24B
# Ertiga | muv
1st gen | 2012-2018 | 1.4 K-Series, P, M, 1373, K14B; 1.4 K-Series AT, P, A, 1373, K14B, 2015-2018; 1.3 DDiS, D, M, 1248, D13A; 1.4 CNG, C, M, 1373, K14B, 2013-2018
2nd gen | 2018- | 1.5 K-Series, P, M/A, 1462, K15B; 1.5 S-CNG, C, M, 1462, K15B; 1.3 DDiS, D, M, 1248, D13A, 2018-2019; 1.5 DDiS, D, M, 1498, E15A, 2019-2020
# XL6 | muv
- | 2019- | 1.5 K-Series, P, M/A, 1462, K15C; 1.5 S-CNG, C, M, 1462, K15C, 2023-
# Brezza | suv
1st gen (Vitara Brezza) | 2016-2022 | 1.3 DDiS, D, M, 1248, D13A, 2016-2020; 1.3 DDiS AGS, D, AMT, 1248, D13A, 2018-2020; 1.5 K-Series, P, M/A, 1462, K15B, 2020-2022
2nd gen | 2022- | 1.5 K-Series, P, M/A, 1462, K15C; 1.5 S-CNG, C, M, 1462, K15C, 2023-
# S-Cross | suv
- | 2015-2022 | 1.3 DDiS 200, D, M, 1248, D13A, 2015-2020; 1.6 DDiS 320, D, M, 1598, D16AA, 2015-2017; 1.5 K-Series, P, M/A, 1462, K15B, 2020-2022
# Grand Vitara | suv
XL-7 | 2003-2007 | 2.7 V6, P, M/A, 2737, H27A
2nd gen (import) | 2007-2015 | 2.0, P, M/A, 1995, J20A, 2007-2009; 2.4, P, M/A, 2393, J24B, 2009-2015
3rd gen | 2022- | 1.5 K-Series Smart Hybrid, P, M/A, 1462, K15C; 1.5 Strong Hybrid, H, CVT, 1490, M15D-FXE; 1.5 S-CNG, C, M, 1462, K15C, 2023-
# Ignis | hatchback
- | 2017- | 1.2 K-Series, P, M/AMT, 1197, K12M; 1.3 DDiS, D, M/AMT, 1248, D13A, 2017-2018
# Celerio | hatchback
1st gen | 2014-2021 | 1.0 K-Series, P, M/AMT, 998, K10B; 1.0 CNG, C, M, 998, K10B; 0.8 DDiS 125, D, M, 793, E08A, 2015-2017
2nd gen | 2021- | 1.0 DualJet, P, M/AMT, 998, K10C; 1.0 S-CNG, C, M, 998, K10C, 2022-
# S-Presso | hatchback
- | 2019- | 1.0, P, M/AMT, 998, K10C; 1.0 S-CNG, C, M, 998, K10C
# Eeco | van
- | 2010- | 1.2, P, M, 1196, G12B, 2010-2022; 1.2 CNG, C, M, 1196, G12B, 2010-2022; 1.2 K-Series, P, M, 1197, K12N, 2022-; 1.2 K-Series S-CNG, C, M, 1197, K12N, 2022-
# Versa | van
- | 2001-2010 | 1.3, P, M, 1298, G13BB
# Fronx | suv
- | 2023- | 1.2 DualJet, P, M/AMT, 1197, K12N; 1.0 Boosterjet, P, M/A, 998, K10C; 1.2 S-CNG, C, M, 1197, K12N
# Jimny | suv
- | 2023- | 1.5 K-Series, P, M/A, 1462, K15B
# Invicto | muv
- | 2023- | 2.0 Strong Hybrid, H, CVT, 1987, M20A-FXS
# Victoris | suv
- | 2025- | 1.5 K-Series Smart Hybrid, P, M/A, 1462, K15C; 1.5 Strong Hybrid, H, CVT, 1490, M15D-FXE; 1.5 S-CNG, C, M, 1462, K15C
# e Vitara | suv
- | 2026- | 49 kWh, E, A, 0; 61 kWh, E, A, 0

= Hyundai | South Korea
# Santro | hatchback
1st gen (Santro Xing) | 1998-2014 | 1.0, P, M, 999, G4HC, 1998-2003; 1.1, P, M, 1086, G4HG, 2003-2014; 1.1 AT, P, A, 1086, G4HG, 2003-2008; 1.1 CNG, C, M, 1086, G4HG, 2010-2014
2nd gen | 2018-2022 | 1.1, P, M/AMT, 1086, G4HG; 1.1 CNG, C, M, 1086, G4HG
# Eon | hatchback
- | 2011-2019 | 0.8, P, M, 814, G3HA; 1.0 Kappa, P, M, 998, G3LA, 2014-2019
# i10 | hatchback
- | 2007-2017 | 1.1 iRDE, P, M, 1086, G4HG; 1.2 Kappa, P, M/A, 1197, G4LA, 2008-2017
# Grand i10 | hatchback
- | 2013-2021 | 1.2 Kappa, P, M/A, 1197, G4LA; 1.1 U2 CRDi, D, M, 1120, D3FA, 2013-2017; 1.2 U2 CRDi, D, M, 1186, D3FA, 2017-2020; 1.2 CNG, C, M, 1197, G4LA, 2019-2021
# Grand i10 Nios | hatchback
- | 2019- | 1.2 Kappa, P, M/AMT, 1197, G4LA; 1.2 U2 CRDi, D, M/AMT, 1186, D3FA, 2019-2023; 1.0 Turbo GDi, P, M, 998, G3LC, 2020-2023; 1.2 CNG, C, M, 1197, G4LA
# Getz | hatchback
- | 2004-2010 | 1.3, P, M, 1341, G4EA; 1.1, P, M, 1086, G4HG, 2007-2010; 1.5 CRDi, D, M, 1493, D3EA, 2007-2010
# i20 | hatchback
1st gen | 2008-2014 | 1.2 Kappa, P, M, 1197, G4LA; 1.4 Gamma, P, A, 1396, G4FA; 1.4 U2 CRDi, D, M, 1396, D4FC
2nd gen (Elite i20) | 2014-2020 | 1.2 Kappa, P, M, 1197, G4LA; 1.2 Kappa CVT, P, CVT, 1197, G4LA, 2018-2020; 1.4 Gamma, P, A, 1368, G4LC, 2016-2018; 1.4 U2 CRDi, D, M, 1396, D4FC
3rd gen | 2020- | 1.2 Kappa, P, M/CVT, 1197, G4LA; 1.0 Turbo GDi, P, M/DCT, 998, G3LC, 2020-2023; 1.5 U2 CRDi, D, M, 1493, D4FA, 2020-2023
# i20 Active | hatchback
- | 2015-2020 | 1.2 Kappa, P, M, 1197, G4LA; 1.4 U2 CRDi, D, M, 1396, D4FC
# Accent | sedan
- | 1999-2013 | 1.5, P, M, 1495, G4EC; 1.6, P, M, 1599, G4ED, 2004-2011; 1.5 CRDi, D, M, 1493, D3EA, 2002-2007; 1.5 CNG, C, M, 1495, G4EC, 2010-2013
# Xcent | sedan
- | 2014-2020 | 1.2 Kappa, P, M/A, 1197, G4LA; 1.1 U2 CRDi, D, M, 1120, D3FA, 2014-2017; 1.2 U2 CRDi, D, M, 1186, D3FA, 2017-2020; 1.2 CNG, C, M, 1197, G4LA, 2019-2020
# Aura | sedan
- | 2020- | 1.2 Kappa, P, M/AMT, 1197, G4LA; 1.2 U2 CRDi, D, M/AMT, 1186, D3FA, 2020-2023; 1.0 Turbo GDi, P, M, 998, G3LC, 2020-2023; 1.2 CNG, C, M, 1197, G4LA
# Verna | sedan
1st gen | 2006-2011 | 1.6 VTVT, P, M/A, 1599, G4ED; 1.5 CRDi, D, M/A, 1493, D4FA
2nd gen (Fluidic) | 2011-2017 | 1.4 VTVT, P, M, 1396, G4FA; 1.6 VTVT, P, M/A, 1591, G4FC; 1.4 CRDi, D, M, 1396, D4FC; 1.6 CRDi, D, M/A, 1582, D4FB
3rd gen | 2017-2023 | 1.6 VTVT, P, M/A, 1591, G4FC, 2017-2020; 1.4 VTVT, P, M, 1368, G4LC, 2018-2020; 1.6 CRDi, D, M/A, 1582, D4FB, 2017-2020; 1.4 CRDi, D, M, 1396, D4FC, 2018-2020; 1.5 MPi, P, M/CVT, 1497, G4FL, 2020-2023; 1.5 CRDi, D, M/A, 1493, D4FA, 2020-2023; 1.0 Turbo GDi, P, DCT, 998, G3LC, 2020-2023
4th gen | 2023- | 1.5 MPi, P, M/CVT, 1497, G4FL; 1.5 Turbo GDi, P, M/DCT, 1482, G4FP
# Elantra | sedan
3rd gen | 2004-2007 | 1.8, P, M, 1795, G4GB; 2.0 CRDi, D, M, 1991, D4EA
5th gen | 2012-2016 | 1.8 Nu, P, M/A, 1797, G4NB; 1.6 CRDi, D, M/A, 1582, D4FB
6th gen | 2016-2022 | 2.0 Nu, P, M/A, 1999, G4NH; 1.6 CRDi, D, M/A, 1582, D4FB, 2016-2019; 1.5 CRDi, D, M/A, 1493, D4FA, 2020-2022
# Sonata | sedan
4th gen (Sonata Gold) | 2001-2005 | 2.4, P, M/A, 2351, G4JS; 2.7 V6, P, A, 2656, G6BA
5th gen (Embera) | 2005-2009 | 2.4, P, M/A, 2359, G4KC; 2.0 CRDi, D, M/A, 1991, D4EA
6th gen (Transform / Fluidic) | 2009-2015 | 2.4 GDi, P, M/A, 2359, G4KJ
# Creta | suv
1st gen | 2015-2020 | 1.6 VTVT, P, M/A, 1591, G4FG; 1.4 CRDi, D, M, 1396, D4FC; 1.6 CRDi, D, M/A, 1582, D4FB
2nd gen | 2020-2024 | 1.5 MPi, P, M/CVT, 1497, G4FL; 1.5 CRDi, D, M/A, 1493, D4FA; 1.4 Turbo GDi, P, DCT, 1353, G4LD, 2020-2023
2nd gen facelift | 2024- | 1.5 MPi, P, M/CVT, 1497, G4FL; 1.5 CRDi, D, M/A, 1493, D4FA; 1.5 Turbo GDi, P, DCT, 1482, G4FP
# Creta Electric | suv
- | 2025- | 42 kWh, E, A, 0; 51.4 kWh, E, A, 0
# Venue | suv
1st gen | 2019-2025 | 1.2 Kappa, P, M, 1197, G4LA; 1.0 Turbo GDi, P, M/DCT, 998, G3LC; 1.4 CRDi, D, M, 1396, D4FC, 2019-2020; 1.5 CRDi, D, M, 1493, D4FA, 2020-2025
2nd gen | 2025- | 1.2 Kappa, P, M, 1197, G4LA; 1.0 Turbo GDi, P, M/DCT, 998, G3LC; 1.5 CRDi, D, M/A, 1493, D4FA
# Exter | suv
- | 2023- | 1.2 Kappa, P, M/AMT, 1197, G4LA; 1.2 CNG, C, M, 1197, G4LA
# Alcazar | suv
- | 2021- | 2.0 MPi, P, M/A, 1999, G4NH, 2021-2023; 1.5 Turbo GDi, P, M/DCT, 1482, G4FP, 2023-; 1.5 CRDi, D, M/A, 1493, D4FA
# Tucson | suv
1st gen | 2005-2010 | 2.0 CRDi, D, M/A, 1991, D4EA
3rd gen | 2016-2022 | 2.0 Nu, P, M/A, 1999, G4NH; 2.0 CRDi, D, M/A, 1995, D4HA
4th gen | 2022- | 2.0 Nu, P, A, 1999, G4NH; 2.0 CRDi, D, A, 1997, D4HD
# Santa Fe | suv
2nd gen | 2010-2014 | 2.2 CRDi, D, M/A, 2199, D4HB
3rd gen | 2014-2017 | 2.2 CRDi, D, M/A, 2199, D4HB
# Terracan | suv
- | 2003-2007 | 2.9 CRDi, D, M, 2902, J3
# Kona Electric | suv
- | 2019-2024 | 39.2 kWh, E, A, 0
# Ioniq 5 | suv
- | 2023- | 72.6 kWh, E, A, 0

= Tata | India
# Indica | hatchback
V1 / V2 | 1998-2012 | 1.4 Petrol, P, M, 1405; 1.2 Xeta, P, M, 1193, , 2006-2012; 1.4 Diesel / DiCOR, D, M, 1405
eV2 | 2011-2018 | 1.4 CR4, D, M, 1396; 1.2 Xeta, P, M, 1193; 1.2 CNG, C, M, 1193
# Indica Vista | hatchback
- | 2008-2015 | 1.2 Safire, P, M, 1172; 1.4 Safire 90, P, M, 1368; 1.3 Quadrajet, D, M, 1248; 1.4 TDI, D, M, 1405
# Bolt | hatchback
- | 2014-2019 | 1.2 Revotron Turbo, P, M, 1193; 1.3 Quadrajet, D, M, 1248
# Indigo | sedan
- | 2002-2010 | 1.4 Petrol, P, M, 1396; 1.4 TDI / DiCOR, D, M, 1405
# Indigo eCS | sedan
- | 2008-2018 | 1.2 MPFI, P, M, 1193; 1.4 TDI, D, M, 1405; 1.4 CR4, D, M, 1396; 1.2 CNG, C, M, 1193
# Indigo Manza | sedan
- | 2009-2016 | 1.4 Safire, P, M, 1368; 1.3 Quadrajet, D, M, 1248
# Zest | sedan
- | 2014-2019 | 1.2 Revotron Turbo, P, M, 1193; 1.3 Quadrajet, D, M/AMT, 1248
# Nano | hatchback
- | 2009-2018 | 0.6, P, M, 624; 0.6 Easy Shift, P, AMT, 624, , 2015-2018; 0.6 CNG, C, M, 624, , 2013-2018
# Tiago | hatchback
1st gen | 2016- | 1.2 Revotron, P, M/AMT, 1199; 1.05 Revotorq, D, M, 1047, , 2016-2020; 1.2 iCNG, C, M, 1199, , 2022-; 1.2 iCNG AMT, C, AMT, 1199, , 2024-
# Tiago EV | hatchback
- | 2022- | 19.2 kWh, E, A, 0; 24 kWh, E, A, 0
# Tigor | sedan
- | 2017- | 1.2 Revotron, P, M/AMT, 1199; 1.05 Revotorq, D, M, 1047, , 2017-2020; 1.2 iCNG, C, M, 1199, , 2022-; 1.2 iCNG AMT, C, AMT, 1199, , 2024-
# Tigor EV | sedan
- | 2019- | 21.5 kWh, E, A, 0, , 2019-2021; 26 kWh, E, A, 0, , 2021-
# Altroz | hatchback
- | 2020- | 1.2 Revotron, P, M, 1199; 1.2 Revotron DCA, P, DCT, 1199, , 2022-; 1.2 iTurbo, P, M, 1199, , 2021-; 1.5 Revotorq, D, M, 1497; 1.2 iCNG, C, M, 1199, , 2023-
# Punch | suv
1st gen | 2021- | 1.2 Revotron, P, M/AMT, 1199; 1.2 iCNG, C, M, 1199, , 2023-
# Punch EV | suv
- | 2024- | 25 kWh, E, A, 0; 35 kWh, E, A, 0
# Nexon | suv
1st gen | 2017-2023 | 1.2 Revotron Turbo, P, M, 1199; 1.2 Revotron Turbo AMT, P, AMT, 1199, , 2018-2023; 1.5 Revotorq, D, M, 1497; 1.5 Revotorq AMT, D, AMT, 1497, , 2018-2023
2nd gen | 2023- | 1.2 Revotron Turbo, P, M/AMT/DCT, 1199; 1.5 Revotorq, D, M/AMT, 1497; 1.2 iCNG Turbo, C, M, 1199, , 2024-
# Nexon EV | suv
1st gen | 2020-2023 | 30.2 kWh, E, A, 0; 40.5 kWh Max, E, A, 0, , 2022-2023
2nd gen | 2023- | 30 kWh MR, E, A, 0; 40.5 kWh LR, E, A, 0; 45 kWh, E, A, 0, , 2024-
# Curvv | suv
- | 2024- | 1.2 Revotron Turbo, P, M/DCT, 1199; 1.2 Hyperion Turbo GDi, P, M/DCT, 1199; 1.5 Kryojet, D, M/DCT, 1497
# Curvv EV | suv
- | 2024- | 45 kWh, E, A, 0; 55 kWh, E, A, 0
# Harrier | suv
- | 2019- | 2.0 Kryotec, D, M, 1956; 2.0 Kryotec AT, D, A, 1956, , 2020-
# Harrier EV | suv
- | 2025- | 65 kWh, E, A, 0; 75 kWh, E, A, 0
# Safari | suv
1st gen | 1998-2012 | 2.0 TCIC, D, M, 1948, 483DL, 1998-2005; 3.0 DiCOR, D, M, 2956, , 2005-2007; 2.2 DiCOR, D, M, 2179, , 2007-2012
Storme | 2012-2019 | 2.2 VariCOR, D, M, 2179
2nd gen | 2021- | 2.0 Kryotec, D, M/A, 1956
# Hexa | suv
- | 2017-2020 | 2.2 Varicor, D, M/A, 2179
# Aria | muv
- | 2010-2017 | 2.2 DiCOR / VariCOR, D, M, 2179
# Sumo | muv
Sumo / Victa | 1994-2011 | 2.0 Diesel, D, M, 1948, 483DL
Sumo Gold | 2011-2019 | 3.0 CR4, D, M, 2956
# Sumo Grande | muv
Grande / Movus | 2008-2016 | 2.2 DiCOR, D, M, 2179
# Xenon | pickup
- | 2007-2018 | 2.2 DiCOR, D, M, 2179
# Sierra | suv
1st gen | 1991-2003 | 2.0 Diesel, D, M, 1948, 483DL
2nd gen | 2025- | 1.5 Revotron, P, M/DCT, 1498; 1.5 Hyperion Turbo GDi, P, A, 1498; 1.5 Kryojet, D, M/A, 1497

= Mahindra | India
# Scorpio | suv
1st gen | 2002-2014 | 2.6 CRDe, D, M, 2609, , 2002-2008; 2.2 mHawk, D, M, 2179, , 2006-2014; 2.2 mHawk AT, D, A, 2179, , 2008-2014; 2.5 m2DICR, D, M, 2523
2nd gen | 2014-2022 | 2.2 mHawk, D, M, 2179; 2.2 mHawk AT, D, A, 2179, , 2015-2017; 2.5 m2DICR, D, M, 2523, , 2014-2020
# Scorpio Classic | suv
- | 2022- | 2.2 mHawk, D, M, 2184
# Scorpio-N | suv
1st gen | 2022- | 2.0 mStallion TGDi, P, M/A, 1997; 2.2 mHawk, D, M/A, 2184
# Scorpio Getaway | pickup
- | 2007-2022 | 2.6 CRDe, D, M, 2609, , 2007-2009; 2.2 mHawk, D, M, 2179, , 2009-2022
# Bolero | suv
- | 2000- | 2.5 DI / m2DiCR, D, M, 2523, , 2000-2020; 1.5 mHawk75, D, M, 1493, , 2016-
# Bolero Neo | suv
- | 2021- | 1.5 mHawk100, D, M, 1493
# Bolero Neo Plus | suv
- | 2024- | 2.2 mHawk, D, M, 2184
# TUV300 | suv
- | 2015-2020 | 1.5 mHawk, D, M/AMT, 1493
# TUV300 Plus | suv
- | 2018-2020 | 2.2 mHawk, D, M, 2179
# XUV500 | suv
- | 2011-2021 | 2.2 mHawk, D, M, 2179; 2.2 mHawk AT, D, A, 2179, , 2015-2021; 2.2 Petrol AT, P, A, 2179, , 2017-2019
# XUV700 | suv
1st gen | 2021- | 2.0 mStallion TGDi, P, M/A, 1997; 2.2 mHawk, D, M/A, 2184
# XUV300 | suv
- | 2019-2024 | 1.2 Turbo, P, M, 1197; 1.2 Turbo AMT, P, AMT, 1197, , 2021-2024; 1.2 TGDi, P, M, 1197, , 2022-2024; 1.5 Diesel, D, M/AMT, 1497
# XUV 3XO | suv
- | 2024- | 1.2 Turbo, P, M/A, 1197; 1.2 TGDi, P, M/A, 1197; 1.5 Diesel, D, M/AMT, 1497
# XUV400 | suv
- | 2023- | 34.5 kWh, E, A, 0; 39.4 kWh, E, A, 0
# KUV100 | hatchback
- | 2016-2023 | 1.2 mFalcon G80, P, M, 1198; 1.2 mFalcon D75, D, M, 1198, , 2016-2020
# Thar | suv
1st gen | 2010-2019 | 2.5 CRDe, D, M, 2498; 2.5 DI, D, M, 2523
2nd gen | 2020- | 2.0 mStallion TGDi, P, M/A, 1997; 2.2 mHawk, D, M/A, 2184; 1.5 Diesel RWD, D, M, 1497, , 2023-
# Thar Roxx | suv
- | 2024- | 2.0 mStallion TGDi, P, M/A, 1997; 2.2 mHawk, D, M/A, 2184
# Marazzo | muv
- | 2018-2024 | 1.5 Diesel, D, M, 1497
# Xylo | muv
- | 2009-2019 | 2.5 mEagle / mDI CRDe, D, M, 2498; 2.2 mHawk, D, M, 2179, , 2012-2019
# Quanto | suv
- | 2012-2016 | 1.5 mCR100, D, M, 1493
# NuvoSport | suv
- | 2016-2018 | 1.5 mHawk100, D, M/AMT, 1493
# Verito | sedan
- | 2011-2019 | 1.4 Petrol, P, M, 1390, K7J; 1.5 dCi, D, M, 1461, K9K
# Verito Vibe | hatchback
- | 2013-2019 | 1.5 dCi, D, M, 1461, K9K
# Logan | sedan
- | 2007-2011 | 1.4 Petrol, P, M, 1390, K7J; 1.6 Petrol, P, M, 1598, K7M; 1.5 dCi, D, M, 1461, K9K
# Rexton | suv
- | 2012-2017 | 2.7 XVT, D, M/A, 2696
# Alturas G4 | suv
- | 2018-2022 | 2.2 Diesel, D, A, 2157
# e2o | hatchback
- | 2013-2019 | Electric, E, A, 0
# e-Verito | sedan
- | 2016-2022 | Electric, E, A, 0
# BE 6 | suv
- | 2025- | 59 kWh, E, A, 0; 79 kWh, E, A, 0
# XEV 9e | suv
- | 2025- | 59 kWh, E, A, 0; 79 kWh, E, A, 0
# XEV 9S | suv
- | 2025- | 59 kWh, E, A, 0; 70 kWh, E, A, 0; 79 kWh, E, A, 0

= Toyota | Japan
# Qualis | muv
- | 2000-2005 | 2.4 Diesel, D, M, 2446, 2L; 2.0 Petrol, P, M, 1998, 1RZ-E
# Innova | muv
- | 2005-2016 | 2.5 D-4D, D, M, 2494, 2KD-FTV; 2.0 Petrol, P, M/A, 1998, 1TR-FE
# Innova Crysta | muv
2nd gen | 2016- | 2.4 Diesel, D, M, 2393, 2GD-FTV; 2.4 Diesel AT, D, A, 2393, 2GD-FTV, 2016-2022; 2.8 Diesel AT, D, A, 2755, 1GD-FTV, 2016-2020; 2.7 Petrol, P, M/A, 2694, 2TR-FE, 2016-2022
# Innova Hycross | muv
- | 2022- | 2.0 Petrol, P, CVT, 1987, M20A-FKS; 2.0 Strong Hybrid, H, CVT, 1987, M20A-FXS
# Fortuner | suv
1st gen | 2009-2016 | 3.0 D-4D, D, M/A, 2982, 1KD-FTV; 2.5 D-4D, D, M/A, 2494, 2KD-FTV, 2012-2016
2nd gen | 2016- | 2.8 Diesel, D, M/A, 2755, 1GD-FTV; 2.7 Petrol, P, M/A, 2694, 2TR-FE
# Corolla | sedan
- | 2003-2008 | 1.8 Petrol, P, M/A, 1794, 1ZZ-FE
# Corolla Altis | sedan
1st gen | 2008-2014 | 1.8 Dual VVT-i, P, M/A, 1798, 2ZR-FE; 1.4 D-4D, D, M, 1364, 1ND-TV, 2010-2014
2nd gen | 2014-2020 | 1.8 Dual VVT-i, P, M/CVT, 1798, 2ZR-FE; 1.4 D-4D, D, M, 1364, 1ND-TV
# Camry | sedan
XV30 | 2002-2006 | 2.4 Petrol, P, M/A, 2362, 2AZ-FE
XV40 | 2006-2012 | 2.4 Petrol, P, M/A, 2362, 2AZ-FE
XV50 | 2012-2019 | 2.5 Petrol, P, A, 2494, 2AR-FE; 2.5 Hybrid, H, CVT, 2494, 2AR-FXE, 2013-2019
XV70 | 2019-2024 | 2.5 Hybrid, H, CVT, 2487, A25A-FXS
XV80 | 2024- | 2.5 Hybrid, H, CVT, 2487, A25A-FXS
# Etios | sedan
- | 2010-2020 | 1.5 Petrol, P, M, 1496, 2NR-FE; 1.4 D-4D, D, M, 1364, 1ND-TV, 2011-2020
# Etios Liva | hatchback
- | 2011-2020 | 1.2 Petrol, P, M, 1197, 3NR-FE; 1.5 Petrol, P, M, 1496, 2NR-FE; 1.4 D-4D, D, M, 1364, 1ND-TV
# Etios Cross | hatchback
- | 2014-2020 | 1.2 Petrol, P, M, 1197, 3NR-FE; 1.5 Petrol, P, M, 1496, 2NR-FE; 1.4 D-4D, D, M, 1364, 1ND-TV
# Yaris | sedan
- | 2018-2021 | 1.5 Dual VVT-i, P, M/CVT, 1496, 2NR-FE
# Glanza | hatchback
1st gen | 2019-2022 | 1.2 K-Series, P, M/CVT, 1197, K12N
2nd gen | 2022- | 1.2 K-Series, P, M/AMT, 1197, K12N; 1.2 E-CNG, C, M, 1197, K12N
# Urban Cruiser | suv
- | 2020-2022 | 1.5 K-Series, P, M/A, 1462, K15B
# Urban Cruiser Hyryder | suv
- | 2022- | 1.5 Neo Drive, P, M/A, 1462, K15C; 1.5 Strong Hybrid, H, CVT, 1490, M15D-FXE; 1.5 E-CNG, C, M, 1462, K15C, 2023-
# Urban Cruiser Taisor | suv
- | 2024- | 1.2 K-Series, P, M/AMT, 1197, K12N; 1.0 Turbo, P, M/A, 998, K10C; 1.2 E-CNG, C, M, 1197, K12N
# Rumion | muv
- | 2023- | 1.5 K-Series, P, M/A, 1462, K15C; 1.5 E-CNG, C, M, 1462, K15C
# Hilux | pickup
- | 2022- | 2.8 Diesel, D, M/A, 2755, 1GD-FTV
# Land Cruiser Prado | suv
- | 2004-2020 | 3.0 D-4D, D, A, 2982, 1KD-FTV
# Land Cruiser | suv
200 Series | 2009-2021 | 4.5 V8 Diesel, D, A, 4461, 1VD-FTV
300 Series | 2022- | 3.3 V6 Diesel, D, A, 3346, F33A-FTV
# Vellfire | muv
- | 2020- | 2.5 Hybrid, H, CVT, 2494, 2AR-FXE, 2020-2023; 2.5 Hybrid (new gen), H, CVT, 2487, A25A-FXS, 2023-
# Prius | hatchback
- | 2010-2020 | 1.8 Hybrid, H, CVT, 1798, 2ZR-FXE

= Honda | Japan
# City | sedan
1st gen | 1998-2003 | 1.3, P, M, 1343, D13B; 1.5, P, M, 1493, D15B
2nd gen (City ZX) | 2003-2008 | 1.5 i-DSI, P, M/CVT, 1497, L15A; 1.5 VTEC, P, M, 1497, L15A, 2004-2008
3rd gen | 2008-2014 | 1.5 i-VTEC, P, M/A, 1497, L15A7
4th gen | 2014-2023 | 1.5 i-VTEC, P, M/CVT, 1497, L15Z1; 1.5 i-DTEC, D, M, 1498, N15A1, 2014-2020
5th gen | 2020- | 1.5 i-VTEC, P, M/CVT, 1498, L15ZF; 1.5 i-DTEC, D, M, 1498, N15A, 2020-2023; 1.5 e:HEV Hybrid, H, CVT, 1498, LEB-H5, 2022-
# Civic | sedan
8th gen | 2006-2013 | 1.8 i-VTEC, P, M/A, 1799, R18A1
10th gen | 2019-2020 | 1.8 i-VTEC, P, CVT, 1799, R18Z1; 1.6 i-DTEC, D, M, 1597, N16A
# Accord | sedan
6th gen | 2001-2003 | 2.3 VTEC, P, M/A, 2254, F23A
7th gen | 2003-2008 | 2.4 i-VTEC, P, M/A, 2354, K24A; 3.0 V6, P, A, 2997, J30A
8th gen | 2008-2013 | 2.4 i-VTEC, P, M/A, 2354, K24Z; 3.5 V6, P, A, 3471, J35Z
9th gen | 2016-2020 | 2.0 Hybrid, H, CVT, 1993, LFA
# Amaze | sedan
1st gen | 2013-2018 | 1.2 i-VTEC, P, M/A, 1198, L12B; 1.5 i-DTEC, D, M, 1498, N15A
2nd gen | 2018-2024 | 1.2 i-VTEC, P, M/CVT, 1199, L12B; 1.5 i-DTEC, D, M/CVT, 1498, N15A, 2018-2023
3rd gen | 2024- | 1.2 i-VTEC, P, M/CVT, 1199, L12B
# Brio | hatchback
- | 2011-2019 | 1.2 i-VTEC, P, M/A, 1198, L12B
# Jazz | hatchback
1st gen | 2009-2013 | 1.2 i-VTEC, P, M, 1198, L12B
2nd gen | 2015-2023 | 1.2 i-VTEC, P, M/CVT, 1199, L12B; 1.5 i-DTEC, D, M, 1498, N15A, 2015-2020
# Mobilio | muv
- | 2014-2017 | 1.5 i-VTEC, P, M, 1497, L15Z; 1.5 i-DTEC, D, M, 1498, N15A
# BR-V | suv
- | 2016-2020 | 1.5 i-VTEC, P, M/CVT, 1497, L15Z; 1.5 i-DTEC, D, M, 1498, N15A
# WR-V | suv
- | 2017-2023 | 1.2 i-VTEC, P, M, 1199, L12B; 1.5 i-DTEC, D, M, 1498, N15A
# CR-V | suv
2nd gen | 2003-2006 | 2.0 i-VTEC, P, M/A, 1998, K20A
3rd gen | 2006-2013 | 2.0 i-VTEC, P, M/A, 1997, R20A; 2.4 i-VTEC, P, A, 2354, K24Z
4th gen | 2013-2018 | 2.0 i-VTEC, P, M/A, 1997, R20A; 2.4 i-VTEC, P, A, 2354, K24Z
5th gen | 2018-2020 | 2.0 i-VTEC, P, CVT, 1997, R20A; 1.6 i-DTEC, D, A, 1597, N16A
# Elevate | suv
- | 2023- | 1.5 i-VTEC, P, M/CVT, 1498, L15ZF

= Kia | South Korea
# Seltos | suv
1st gen | 2019-2023 | 1.5 MPi, P, M/CVT, 1497, G4FL; 1.4 Turbo GDi, P, M/DCT, 1353, G4LD, 2019-2022; 1.5 CRDi, D, M/A, 1493, D4FA
facelift | 2023-2025 | 1.5 MPi, P, M/CVT, 1497, G4FL; 1.5 Turbo GDi, P, M/DCT, 1482, G4FP; 1.5 CRDi, D, M/A, 1493, D4FA
2nd gen | 2026- | 1.5 MPi, P, M/CVT, 1497, G4FL; 1.5 Turbo GDi, P, M/DCT, 1482, G4FP; 1.5 CRDi, D, M/A, 1493, D4FA
# Sonet | suv
1st gen | 2020- | 1.2 Kappa, P, M, 1197, G4LA; 1.0 Turbo GDi, P, M/DCT, 998, G3LC; 1.5 CRDi, D, M/A, 1493, D4FA
# Carens | muv
- | 2022- | 1.5 MPi, P, M, 1497, G4FL; 1.4 Turbo GDi, P, M/DCT, 1353, G4LD, 2022-2023; 1.5 Turbo GDi, P, M/DCT, 1482, G4FP, 2023-; 1.5 CRDi, D, M/A, 1493, D4FA
# Carens Clavis | muv
- | 2025- | 1.5 MPi, P, M, 1497, G4FL; 1.5 Turbo GDi, P, M/DCT, 1482, G4FP; 1.5 CRDi, D, M/A, 1493, D4FA
# Carens Clavis EV | muv
- | 2025- | 42 kWh, E, A, 0; 51.4 kWh, E, A, 0
# Carnival | muv
3rd gen | 2020-2023 | 2.2 CRDi, D, A, 2199, D4HB
4th gen | 2024- | 2.2 CRDi, D, A, 2151, D4HE
# Syros | suv
- | 2025- | 1.0 Turbo GDi, P, M/DCT, 998, G3LC; 1.5 CRDi, D, M/A, 1493, D4FA
# EV6 | suv
- | 2022- | 77.4 kWh, E, A, 0, , 2022-2025; 84 kWh, E, A, 0, , 2025-
# EV9 | suv
- | 2024- | 99.8 kWh, E, A, 0

= Renault | France
# Kwid | hatchback
- | 2015- | 0.8 SCe, P, M, 799, BR08, 2015-2023; 1.0 SCe, P, M/AMT, 999, BR10, 2016-
# Triber | muv
- | 2019- | 1.0 Energy, P, M/AMT, 999, BR10
# Kiger | suv
- | 2021- | 1.0 Energy, P, M/AMT, 999, BR10; 1.0 Turbo, P, M/CVT, 999, HRA0
# Duster | suv
1st gen | 2012-2022 | 1.6 Petrol, P, M, 1598, K4M, 2012-2019; 1.5 Petrol, P, M/CVT, 1498, H4K, 2019-2022; 1.3 Turbo, P, M/CVT, 1330, H5H, 2020-2022; 1.5 dCi 85, D, M, 1461, K9K, 2012-2020; 1.5 dCi 110, D, M, 1461, K9K, 2012-2020; 1.5 dCi 110 AMT, D, AMT, 1461, K9K, 2016-2020
3rd gen | 2026- | 1.0 Turbo, P, M, 999; 1.3 Turbo, P, M/DCT, 1333
# Captur | suv
- | 2017-2020 | 1.5 Petrol, P, M, 1498, H4K; 1.5 dCi, D, M, 1461, K9K
# Lodgy | muv
- | 2015-2020 | 1.5 dCi, D, M, 1461, K9K
# Scala | sedan
- | 2012-2017 | 1.5 Petrol, P, M/CVT, 1498, HR15DE; 1.5 dCi, D, M, 1461, K9K
# Pulse | hatchback
- | 2012-2017 | 1.2 Petrol, P, M, 1198, HR12DE; 1.5 dCi, D, M, 1461, K9K
# Fluence | sedan
- | 2011-2017 | 2.0 Petrol, P, CVT, 1997, M4R; 1.5 dCi, D, M, 1461, K9K
# Koleos | suv
- | 2011-2017 | 2.0 dCi, D, M/A, 1995, M9R

= Nissan | Japan
# Micra | hatchback
- | 2010-2020 | 1.2 Petrol, P, M/CVT, 1198, HR12DE; 1.5 dCi, D, M, 1461, K9K
# Sunny | sedan
- | 2011-2020 | 1.5 Petrol, P, M/CVT, 1498, HR15DE; 1.5 dCi, D, M, 1461, K9K
# Terrano | suv
- | 2013-2020 | 1.6 Petrol, P, M, 1598, K4M; 1.5 dCi, D, M, 1461, K9K; 1.5 dCi AMT, D, AMT, 1461, K9K, 2016-2020
# Kicks | suv
- | 2019-2023 | 1.5 Petrol, P, M, 1498, H4K; 1.3 Turbo, P, M/CVT, 1330, HR13DDT, 2020-2023; 1.5 dCi, D, M, 1461, K9K, 2019-2020
# Magnite | suv
- | 2020- | 1.0 Petrol, P, M/AMT, 999, B4D; 1.0 Turbo, P, M/CVT, 999, HRA0
# Evalia | muv
- | 2012-2015 | 1.5 dCi, D, M, 1461, K9K
# Teana | sedan
- | 2007-2014 | 2.5 V6, P, CVT, 2496, VQ25DE
# X-Trail | suv
T30 / T31 | 2005-2014 | 2.0 dCi / 2.2 dCi, D, M/A, 1995, M9R
T33 | 2024- | 1.5 VC-Turbo, P, CVT, 1497, KR15DDT

= Datsun | Japan
# Go | hatchback
- | 2014-2022 | 1.2 Petrol, P, M, 1198, HR12DE; 1.2 Petrol CVT, P, CVT, 1198, HR12DE, 2019-2022
# Go Plus | muv
- | 2015-2022 | 1.2 Petrol, P, M, 1198, HR12DE; 1.2 Petrol CVT, P, CVT, 1198, HR12DE, 2019-2022
# redi-GO | hatchback
- | 2016-2022 | 0.8 Petrol, P, M, 799, BR08; 1.0 Petrol, P, M/AMT, 999, BR10, 2017-2022

= Volkswagen | Germany
# Polo | hatchback
- | 2010-2022 | 1.2 MPI, P, M, 1198, CGPA, 2010-2020; 1.0 MPI, P, M, 999, CHYB, 2018-2022; 1.0 TSI, P, M/A, 999, 2020-2022; 1.2 TSI GT, P, DCT, 1197, CBZB, 2013-2020; 1.6 MPI, P, M, 1598, CFNA, 2010-2013; 1.2 TDI, D, M, 1199, CFWA, 2010-2014; 1.5 TDI, D, M, 1498, 2014-2020
# Vento | sedan
- | 2010-2022 | 1.6 MPI, P, M/A, 1598, CFNA, 2010-2020; 1.2 TSI, P, DCT, 1197, CBZB, 2013-2020; 1.0 TSI, P, M/A, 999, 2020-2022; 1.6 TDI, D, M, 1598, 2010-2014; 1.5 TDI, D, M/DCT, 1498, 2014-2020
# Ameo | sedan
- | 2016-2020 | 1.2 MPI, P, M, 1198, CGPA, 2016-2018; 1.0 MPI, P, M, 999, CHYB, 2018-2020; 1.5 TDI, D, M/DCT, 1498
# Virtus | sedan
- | 2022- | 1.0 TSI, P, M/A, 999; 1.5 TSI EVO, P, M/DCT, 1498
# Taigun | suv
- | 2021- | 1.0 TSI, P, M/A, 999; 1.5 TSI EVO, P, M/DCT, 1498
# Tiguan | suv
2nd gen | 2017-2025 | 2.0 TDI, D, DCT, 1968, , 2017-2020; 2.0 TSI, P, DCT, 1984, , 2020-2025
3rd gen | 2025- | 2.0 TSI, P, DCT, 1984
# T-Roc | suv
- | 2020-2022 | 1.5 TSI EVO, P, DCT, 1498
# Jetta | sedan
5th gen | 2008-2011 | 1.6 MPI, P, M, 1595; 1.9 TDI, D, M/DCT, 1896; 2.0 TDI, D, M/DCT, 1968
6th gen | 2011-2017 | 1.4 TSI, P, M, 1390; 2.0 TDI, D, M/DCT, 1968
# Passat | sedan
B6 | 2007-2010 | 2.0 TDI, D, DCT, 1968; 1.8 TSI, P, DCT, 1798
B7 | 2011-2014 | 2.0 TDI, D, DCT, 1968
B8 | 2017-2020 | 2.0 TDI, D, DCT, 1968
# Beetle | coupe
- | 2009-2018 | 2.0 Petrol, P, A, 1984, , 2009-2012; 1.4 TSI, P, DCT, 1395, , 2015-2018
# Golf GTI | hatchback
- | 2025- | 2.0 TSI, P, DCT, 1984

= Skoda | Czech Republic
# Octavia | sedan
1st gen | 2001-2010 | 1.9 TDI, D, M, 1896, ALH; 2.0 Petrol, P, M, 1984; 1.8 Turbo RS, P, M, 1781
3rd gen | 2013-2020 | 1.4 TSI, P, M, 1395; 1.8 TSI, P, DCT, 1798; 2.0 TDI, D, M/DCT, 1968
4th gen | 2021-2023 | 2.0 TSI, P, DCT, 1984
# Laura | sedan
- | 2005-2013 | 1.9 TDI, D, M/DCT, 1896; 2.0 TDI, D, M/DCT, 1968; 1.8 TSI, P, M, 1798
# Superb | sedan
1st gen | 2004-2009 | 2.8 V6, P, A, 2771; 2.5 TDI, D, A, 2496
2nd gen | 2009-2016 | 1.8 TSI, P, M/DCT, 1798; 2.0 TDI, D, DCT, 1968
3rd gen | 2016-2023 | 1.8 TSI, P, M/DCT, 1798, , 2016-2020; 2.0 TSI, P, DCT, 1984, , 2020-2023; 2.0 TDI, D, DCT, 1968, , 2016-2020
# Fabia | hatchback
- | 2008-2013 | 1.2 MPI, P, M, 1198; 1.6 MPI, P, M, 1598, , 2010-2013; 1.4 TDI, D, M, 1422, , 2008-2010; 1.2 TDI, D, M, 1199, , 2010-2013
# Rapid | sedan
- | 2011-2021 | 1.6 MPI, P, M/A, 1598, CFNA, 2011-2020; 1.0 TSI, P, M/A, 999, , 2020-2021; 1.6 TDI, D, M, 1598, , 2011-2014; 1.5 TDI, D, M/DCT, 1498, , 2014-2020
# Yeti | suv
- | 2010-2017 | 2.0 TDI, D, M, 1968
# Kodiaq | suv
1st gen | 2017-2024 | 2.0 TDI, D, DCT, 1968, , 2017-2020; 2.0 TSI, P, DCT, 1984, , 2022-2024
2nd gen | 2025- | 2.0 TSI, P, DCT, 1984
# Karoq | suv
- | 2020-2021 | 1.5 TSI, P, DCT, 1498
# Kushaq | suv
- | 2021- | 1.0 TSI, P, M/A, 999; 1.5 TSI, P, M/DCT, 1498
# Slavia | sedan
- | 2022- | 1.0 TSI, P, M/A, 999; 1.5 TSI, P, M/DCT, 1498
# Kylaq | suv
- | 2025- | 1.0 TSI, P, M/A, 999

= MG | United Kingdom
# Hector | suv
- | 2019- | 1.5 Turbo, P, M, 1451; 1.5 Turbo DCT, P, DCT, 1451, , 2019-2021; 1.5 Turbo CVT, P, CVT, 1451, , 2021-; 2.0 Diesel, D, M, 1956
# Hector Plus | suv
- | 2020- | 1.5 Turbo, P, M/CVT, 1451; 2.0 Diesel, D, M, 1956
# Astor | suv
- | 2021- | 1.5 Petrol, P, M/CVT, 1498; 1.3 Turbo, P, A, 1349, , 2021-2024
# Gloster | suv
- | 2020- | 2.0 Turbo Diesel, D, A, 1996; 2.0 Twin Turbo Diesel, D, A, 1996
# ZS EV | suv
- | 2020- | 44.5 kWh, E, A, 0, , 2020-2022; 50.3 kWh, E, A, 0, , 2022-
# Comet EV | hatchback
- | 2023- | 17.3 kWh, E, A, 0
# Windsor EV | suv
- | 2024- | 38 kWh, E, A, 0; 52.9 kWh Pro, E, A, 0, , 2025-
# Cyberster | coupe
- | 2025- | 77 kWh, E, A, 0
# M9 | muv
- | 2025- | 90 kWh, E, A, 0

= Citroen | France
# C5 Aircross | suv
- | 2021- | 2.0 Diesel, D, A, 1997, DW10FC
# C3 | hatchback
- | 2022- | 1.2 PureTech 82, P, M, 1198, EB2FA; 1.2 Turbo 110, P, M/A, 1199, EB2DTS
# eC3 | hatchback
- | 2023- | 29.2 kWh, E, A, 0
# Aircross | suv
- | 2023- | 1.2 Turbo 110, P, M/A, 1199, EB2DTS; 1.2 PureTech 82, P, M, 1198, EB2FA, 2024-
# Basalt | suv
- | 2024- | 1.2 PureTech 82, P, M, 1198, EB2FA; 1.2 Turbo 110, P, M/A, 1199, EB2DTS

= Jeep | United States
# Compass | suv
- | 2017- | 1.4 MultiAir Turbo, P, M/DCT, 1368, , 2017-2022; 2.0 Multijet, D, M/A, 1956
# Meridian | suv
- | 2022- | 2.0 Multijet, D, M/A, 1956
# Wrangler | suv
JK | 2016-2019 | 3.6 V6, P, A, 3604; 2.8 CRD, D, A, 2776
JL | 2019- | 2.0 Turbo, P, A, 1995
# Grand Cherokee | suv
WK2 | 2016-2020 | 3.0 V6 Diesel, D, A, 2987
WL | 2022- | 2.0 Turbo, P, A, 1995

= Ford | United States
# Ikon | sedan
- | 1999-2011 | 1.3 Rocam, P, M, 1299; 1.6 Rocam, P, M, 1597; 1.8 Diesel, D, M, 1753, , 1999-2008; 1.4 TDCi, D, M, 1399, , 2008-2011
# Fusion | hatchback
- | 2004-2010 | 1.6 Duratec, P, M, 1596; 1.4 TDCi, D, M, 1399
# Fiesta | sedan
Classic | 2005-2015 | 1.4 Duratec, P, M, 1388; 1.6 Duratec, P, M, 1596; 1.4 TDCi, D, M, 1399
6th gen | 2011-2015 | 1.5 Ti-VCT, P, M/DCT, 1499; 1.5 TDCi, D, M, 1498
# Figo | hatchback
1st gen | 2010-2015 | 1.2 Duratec, P, M, 1196; 1.4 TDCi, D, M, 1399
2nd gen | 2015-2021 | 1.2 Ti-VCT, P, M, 1196, , 2015-2019; 1.2 Dragon, P, M, 1194, , 2019-2021; 1.5 Ti-VCT, P, DCT, 1499, , 2015-2019; 1.2 Dragon AT, P, A, 1194, , 2021-2021; 1.5 TDCi, D, M, 1498
# Aspire | sedan
- | 2015-2021 | 1.2 Ti-VCT, P, M, 1196, , 2015-2018; 1.2 Dragon, P, M, 1194, , 2018-2021; 1.5 Ti-VCT, P, DCT, 1499, , 2015-2018; 1.5 Dragon AT, P, A, 1497, , 2018-2020; 1.5 TDCi, D, M, 1498; 1.2 CNG, C, M, 1194, , 2019-2020
# Freestyle | hatchback
- | 2018-2021 | 1.2 Dragon, P, M, 1194; 1.5 TDCi, D, M, 1498
# EcoSport | suv
- | 2013-2021 | 1.5 Ti-VCT, P, M/DCT, 1499, , 2013-2017; 1.5 Dragon, P, M/A, 1497, , 2017-2021; 1.0 EcoBoost, P, M, 999, , 2013-2020; 1.5 TDCi, D, M, 1498
# Endeavour | suv
1st gen | 2003-2015 | 2.5 TDCi, D, M, 2499; 3.0 TDCi, D, A, 2953, , 2007-2015
2nd gen | 2016-2021 | 2.2 TDCi, D, M/A, 2198, , 2016-2020; 3.2 TDCi, D, A, 3198, , 2016-2020; 2.0 EcoBlue, D, A, 1996, , 2020-2021
# Mustang | coupe
- | 2016-2021 | 5.0 V8, P, A, 4951

= Chevrolet | United States
# Spark | hatchback
- | 2007-2017 | 1.0 Petrol, P, M, 995
# Beat | hatchback
- | 2010-2017 | 1.2 Petrol, P, M, 1199; 1.0 TCDi, D, M, 936, , 2011-2017
# Aveo | sedan
- | 2006-2012 | 1.4 Petrol, P, M, 1399; 1.6 Petrol, P, M, 1598
# Aveo U-VA | hatchback
- | 2006-2012 | 1.2 Petrol, P, M, 1150
# Sail | sedan
- | 2013-2017 | 1.2 Petrol, P, M, 1199; 1.3 TCDi, D, M, 1248
# Sail U-VA | hatchback
- | 2012-2017 | 1.2 Petrol, P, M, 1199; 1.3 TCDi, D, M, 1248
# Optra | sedan
- | 2003-2012 | 1.6 Petrol, P, M, 1598; 1.8 Petrol, P, M/A, 1799; 2.0 TCDi (Magnum), D, M, 1991, , 2007-2012
# Cruze | sedan
- | 2009-2017 | 2.0 VCDi, D, M/A, 1991, , 2009-2012; 2.0 VCDi (new), D, M/A, 1998, , 2012-2017
# Enjoy | muv
- | 2013-2017 | 1.4 Petrol, P, M, 1399; 1.3 TCDi, D, M, 1248
# Tavera | muv
- | 2004-2017 | 2.5 Diesel, D, M, 2499, 4JA1; 2.0 Neo 3, D, M, 1994, , 2012-2017
# Captiva | suv
- | 2008-2017 | 2.0 VCDi, D, M/A, 1991, , 2008-2012; 2.2 Diesel, D, M/A, 2231, , 2012-2017
# Trailblazer | suv
- | 2015-2017 | 2.8 Duramax, D, A, 2776

= Fiat | Italy
# Uno | hatchback
- | 1996-2004 | 1.2 Petrol, P, M, 1242; 1.7 Diesel, D, M, 1697
# Palio | hatchback
1st gen | 2001-2007 | 1.2 Petrol, P, M, 1242; 1.6 Petrol, P, M, 1596; 1.9 Diesel, D, M, 1910
Palio Stile | 2007-2010 | 1.1 Petrol, P, M, 1108; 1.3 Multijet, D, M, 1248
# Siena | sedan
Siena / Petra | 1999-2008 | 1.2 Petrol, P, M, 1242; 1.6 Petrol, P, M, 1596; 1.9 Diesel, D, M, 1910
# Punto | hatchback
Grande Punto / Punto Evo | 2009-2018 | 1.2 FIRE, P, M, 1172; 1.4 FIRE, P, M, 1368; 1.3 Multijet, D, M, 1248; 1.4 T-Jet Abarth, P, M, 1368, , 2015-2018
# Linea | sedan
- | 2009-2018 | 1.4 FIRE, P, M, 1368; 1.4 T-Jet, P, M, 1368; 1.3 Multijet, D, M, 1248
# Avventura | hatchback
Avventura / Urban Cross | 2014-2018 | 1.4 FIRE, P, M, 1368; 1.3 Multijet, D, M, 1248

= Mitsubishi | Japan
# Lancer | sedan
- | 1998-2012 | 1.5 Petrol, P, M/A, 1468, 4G15; 2.0 Diesel, D, M, 1998, 4D68
# Cedia | sedan
- | 2006-2013 | 2.0 Petrol, P, M, 1999, 4G94
# Pajero | suv
Pajero SFX | 2002-2012 | 2.8 TD, D, M, 2835, 4M40
# Pajero Sport | suv
- | 2012-2020 | 2.5 DI-D, D, M/A, 2477, 4D56
# Montero | suv
- | 2007-2019 | 3.2 DI-D, D, A, 3200, 4M41
# Outlander | suv
2nd gen | 2008-2013 | 2.4 Petrol, P, CVT, 2360, 4B12
3rd gen | 2018-2020 | 2.4 Petrol, P, CVT, 2360, 4B12

= Isuzu | Japan
# D-Max V-Cross | pickup
- | 2016- | 2.5 Diesel, D, M, 2499, 4JK1, 2016-2019; 1.9 DDi, D, M/A, 1898, RZ4E, 2019-
# MU-7 | suv
- | 2013-2017 | 3.0 Diesel, D, M/A, 2999, 4JJ1
# mu-X | suv
- | 2017- | 3.0 Diesel, D, A, 2999, 4JJ1, 2017-2020; 1.9 DDi, D, A, 1898, RZ4E, 2018-

= Force Motors | India
# Gurkha | suv
1st gen | 2013-2020 | 2.6 Diesel, D, M, 2596
2nd gen | 2021- | 2.6 FM CR, D, M, 2596
# Force One | suv
- | 2011-2016 | 2.2 FMTECH, D, M, 2149
# Trax | muv
Trax / Toofan / Cruiser | 2000- | 2.6 Diesel, D, M, 2596

= Hindustan Motors | India
# Ambassador | sedan
- | 1990-2014 | 1.5 Diesel, D, M, 1489; 1.8 Isuzu Petrol, P, M, 1817, 4ZB1, 1992-2014; 2.0 Isuzu Diesel, D, M, 1995, 4FC1, 1999-2014
# Contessa | sedan
- | 1984-2002 | 1.8 Isuzu Petrol, P, M, 1817, 4ZB1; 2.0 Isuzu Diesel, D, M, 1995, 4FC1, 1990-2002

= Premier | India
# Padmini | sedan
- | 1973-2001 | 1.1 Petrol, P, M, 1089
# Rio | suv
- | 2009-2018 | 1.2 Petrol, P, M, 1173; 1.3 Multijet, D, M, 1248; 1.5 Diesel, D, M, 1489

= Daewoo | South Korea
# Matiz | hatchback
- | 1998-2002 | 0.8 Petrol, P, M, 796
# Cielo | sedan
- | 1995-2002 | 1.5 Petrol, P, M/A, 1498

= Opel | Germany
# Astra | sedan
- | 1996-2003 | 1.6 Petrol, P, M, 1598; 1.7 TD, D, M, 1686
# Corsa | sedan
Corsa / Sail / Swing | 2000-2006 | 1.4 Petrol, P, M, 1389; 1.6 Petrol, P, M, 1598

= BYD | China
# e6 | muv
- | 2021-2024 | 71.7 kWh, E, A, 0
# eMax 7 | muv
- | 2024- | 55.4 kWh, E, A, 0; 71.8 kWh, E, A, 0
# Atto 3 | suv
- | 2022- | 60.48 kWh, E, A, 0; 49.92 kWh, E, A, 0, , 2024-
# Seal | sedan
- | 2024- | 61.44 kWh, E, A, 0; 82.56 kWh, E, A, 0
# Sealion 7 | suv
- | 2025- | 82.56 kWh, E, A, 0

= Tesla | United States
# Model Y | suv
- | 2025- | Rear-Wheel Drive, E, A, 0; Long Range RWD, E, A, 0

= VinFast | Vietnam
# VF 6 | suv
- | 2025- | 59.6 kWh, E, A, 0
# VF 7 | suv
- | 2025- | 59.6 kWh, E, A, 0; 70.8 kWh, E, A, 0

= Mercedes-Benz | Germany
# A-Class | hatchback
W176 | 2013-2019 | A 180, P, DCT, 1595, M270; A 200 CDI / A 200d, D, DCT, 2143, OM651
# A-Class Limousine | sedan
V177 | 2021- | A 200, P, DCT, 1332, M282; A 200d, D, DCT, 1950, OM654
# B-Class | hatchback
W246 | 2012-2018 | B 180, P, DCT, 1595, M270; B 200 CDI, D, DCT, 2143, OM651
# CLA | sedan
C117 | 2015-2020 | CLA 200, P, DCT, 1991, M270; CLA 200d, D, DCT, 2143, OM651
# C-Class | sedan
W203 | 2001-2007 | C 180 / C 200 Kompressor, P, M/A, 1796, M271; C 220 CDI, D, A, 2148, OM646
W204 | 2007-2014 | C 200 CGI, P, A, 1796, M271; C 220 CDI, D, A, 2143, OM651; C 250 CDI, D, A, 2143, OM651
W205 | 2014-2022 | C 200, P, A, 1991, M274, 2014-2018; C 200 (1.5), P, A, 1497, M264, 2018-2022; C 220d, D, A, 2143, OM651, 2014-2018; C 220d (OM654), D, A, 1950, OM654, 2018-2022; C 300d, D, A, 1950, OM654, 2018-2022
W206 | 2022- | C 200, P, A, 1496, M254; C 220d, D, A, 1993, OM654M; C 300d, D, A, 1993, OM654M
# E-Class | sedan
W124 | 1995-1998 | E 220, P, M, 2199, M111; E 250 D, D, M, 2497, OM605
W210 | 1998-2002 | E 240, P, A, 2398, M112; E 220 CDI, D, A, 2151, OM611
W211 | 2002-2009 | E 200 Kompressor, P, A, 1796, M271; E 280, P, A, 2996, M272; E 220 CDI, D, A, 2148, OM646; E 280 CDI, D, A, 2987, OM642
W212 | 2009-2017 | E 200 CGI, P, A, 1796, M271, 2009-2013; E 200, P, A, 1991, M274, 2013-2017; E 220 CDI, D, A, 2143, OM651; E 250 CDI, D, A, 2143, OM651; E 350 CDI, D, A, 2987, OM642
W213 | 2017-2024 | E 200, P, A, 1991, M264; E 220d, D, A, 1950, OM654; E 350d, D, A, 2987, OM642, 2017-2021; E 350d (OM656), D, A, 2925, OM656, 2021-2024
W214 | 2024- | E 200, P, A, 1999, M254; E 220d, D, A, 1993, OM654M; E 450, P, A, 2999, M256
# S-Class | sedan
W220 | 2000-2005 | S 320 / S 350, P, A, 3199, M112; S 320 CDI, D, A, 3222, OM613
W221 | 2005-2013 | S 350, P, A, 3498, M272; S 350 CDI, D, A, 2987, OM642; S 500, P, A, 5461, M273
W222 | 2014-2020 | S 350d, D, A, 2987, OM642; S 400 / S 450, P, A, 2996, M276; S 500, P, A, 4663, M278
W223 | 2021- | S 350d, D, A, 2925, OM656; S 450, P, A, 2999, M256
# GLA | suv
X156 | 2014-2020 | GLA 200, P, DCT, 1991, M270; GLA 200d / 220d, D, DCT, 2143, OM651
H247 | 2021- | GLA 200, P, DCT, 1332, M282; GLA 220d, D, DCT, 1950, OM654
# GLB | suv
X247 | 2022- | GLB 200, P, DCT, 1332, M282; GLB 220d, D, DCT, 1950, OM654
# GLC | suv
X253 | 2016-2023 | GLC 200 / 300, P, A, 1991, M274; GLC 220d, D, A, 2143, OM651, 2016-2019; GLC 220d (OM654), D, A, 1950, OM654, 2019-2023
X254 | 2023- | GLC 300, P, A, 1999, M254; GLC 220d, D, A, 1993, OM654M
# M-Class | suv
W163 | 2002-2005 | ML 270 CDI, D, A, 2688, OM612; ML 320 / 350, P, A, 3199, M112
W164 | 2006-2011 | ML 320 / 350 CDI, D, A, 2987, OM642; ML 350, P, A, 3498, M272
W166 | 2012-2015 | ML 250 CDI, D, A, 2143, OM651; ML 350 CDI, D, A, 2987, OM642
# GLE | suv
W166 | 2015-2019 | GLE 250d, D, A, 2143, OM651; GLE 350d, D, A, 2987, OM642
V167 | 2020- | GLE 300d, D, A, 1950, OM654; GLE 400d / 450d, D, A, 2925, OM656; GLE 450, P, A, 2999, M256
# GLS | suv
X166 (GL-Class / GLS) | 2013-2019 | GL / GLS 350d, D, A, 2987, OM642; GLS 400, P, A, 2996, M276
X167 | 2020- | GLS 400d / 450d, D, A, 2925, OM656; GLS 450, P, A, 2999, M256
# G-Class | suv
W463 | 2011-2018 | G 63 AMG, P, A, 5461, M157
W463A | 2018- | G 350d / 400d, D, A, 2925, OM656; G 63 AMG, P, A, 3982, M177
# V-Class | van
W447 | 2019-2022 | V 220d, D, A, 2143, OM651
# EQC | suv
- | 2020-2022 | 80 kWh, E, A, 0
# EQS | sedan
- | 2022- | 107.8 kWh, E, A, 0
# EQB | suv
- | 2022- | 66.5 kWh, E, A, 0
# EQE SUV | suv
- | 2023- | 90.6 kWh, E, A, 0
# EQA | suv
- | 2024- | 70.5 kWh, E, A, 0

= BMW | Germany
# 1 Series | hatchback
F20 | 2013-2017 | 116i, P, A, 1598, N13; 118d, D, A, 1995, N47
# 2 Series Gran Coupe | sedan
F44 | 2020-2025 | 220i, P, DCT, 1998, B48; 220d, D, A, 1995, B47
F74 | 2025- | 218 M Sport, P, DCT, 1499, B38
# 3 Series | sedan
E46 | 2000-2006 | 318i, P, M/A, 1995, N42; 325i, P, A, 2494, M54; 320d, D, M/A, 1995, M47
E90 | 2006-2012 | 320i, P, A, 1995, N46; 325i, P, A, 2497, N52; 320d, D, A, 1995, N47
F30 | 2012-2019 | 320i, P, A, 1997, N20; 328i / 330i, P, A, 1997, N20; 320d, D, A, 1995, N47, 2012-2015; 320d (B47), D, A, 1995, B47, 2015-2019
G20 | 2019- | 330i / 330Li, P, A, 1998, B48; 320d / 320Ld, D, A, 1995, B47; M340i, P, A, 2998, B58
# 3 Series GT | hatchback
F34 | 2014-2020 | 320d, D, A, 1995, B47; 330i, P, A, 1998, B48
# 5 Series | sedan
E39 | 2000-2003 | 523i / 525i, P, A, 2494, M54; 530d, D, A, 2926, M57
E60 | 2003-2010 | 520d, D, A, 1995, N47; 525i, P, A, 2497, N52; 525d / 530d, D, A, 2993, M57; 530i, P, A, 2996, N52
F10 | 2010-2017 | 520d, D, A, 1995, N47; 525d, D, A, 1995, N47; 530d, D, A, 2993, N57; 520i / 523i, P, A, 1997, N20; 535i, P, A, 2979, N55
G30 | 2017-2024 | 520d, D, A, 1995, B47; 530i, P, A, 1998, B48; 530d, D, A, 2993, B57
G60 | 2024- | 530Li, P, A, 1998, B48
# 6 Series GT | hatchback
G32 | 2018-2024 | 630i, P, A, 1998, B48; 620d, D, A, 1995, B47; 630d, D, A, 2993, B57
# 7 Series | sedan
E65 / E66 | 2002-2008 | 730Ld, D, A, 2993, M57; 740Li / 750Li, P, A, 4799, N62
F01 / F02 | 2009-2015 | 730Ld, D, A, 2993, N57; 740Li, P, A, 2979, N55; 750Li, P, A, 4395, N63
G11 / G12 | 2016-2022 | 730Ld, D, A, 2993, B57; 740Li, P, A, 2998, B58
G70 | 2023- | 740i, P, A, 2998, B58; 740d, D, A, 2993, B57
# X1 | suv
E84 | 2010-2015 | sDrive18i, P, A, 1995, N46; sDrive20d, D, A, 1995, N47
F48 | 2016-2022 | sDrive20i, P, A/DCT, 1998, B48; sDrive20d, D, A, 1995, B47
U11 | 2023- | sDrive18i, P, DCT, 1499, B38; sDrive18d, D, DCT, 1995, B47
# X3 | suv
E83 | 2004-2010 | 2.5i / 3.0i, P, A, 2996, N52; 2.0d, D, A, 1995, N47; 3.0d, D, A, 2993, M57
F25 | 2011-2017 | xDrive20d, D, A, 1995, N47; xDrive30d, D, A, 2993, N57; xDrive28i, P, A, 1997, N20
G01 | 2018-2024 | xDrive20d, D, A, 1995, B47; xDrive30i, P, A, 1998, B48
G45 | 2025- | 20 xDrive, P, A, 1998, B48; 20d xDrive, D, A, 1995, B47
# X4 | suv
G02 | 2019-2024 | xDrive30i, P, A, 1998, B48; xDrive20d, D, A, 1995, B47; xDrive30d, D, A, 2993, B57
# X5 | suv
E53 | 2001-2006 | 3.0i, P, A, 2979, M54; 3.0d, D, A, 2993, M57; 4.4i, P, A, 4398, N62
E70 | 2007-2013 | xDrive30d, D, A, 2993, N57; xDrive50i, P, A, 4395, N63
F15 | 2014-2018 | xDrive30d, D, A, 2993, N57; xDrive35i, P, A, 2979, N55
G05 | 2019- | xDrive30d, D, A, 2993, B57; xDrive40i, P, A, 2998, B58
# X6 | suv
E71 | 2009-2014 | xDrive30d / 40d, D, A, 2993, N57; xDrive50i, P, A, 4395, N63
F16 | 2015-2019 | xDrive40d, D, A, 2993, N57; xDrive35i, P, A, 2979, N55
G06 | 2020- | xDrive40i, P, A, 2998, B58
# X7 | suv
G07 | 2019- | xDrive30d / 40d, D, A, 2993, B57; xDrive40i, P, A, 2998, B58
# Z4 | coupe
E89 | 2009-2016 | sDrive35i, P, DCT, 2979, N54
G29 | 2019- | sDrive20i, P, A, 1998, B48; M40i, P, A, 2998, B58
# iX | suv
- | 2021- | xDrive40 (76.6 kWh), E, A, 0; xDrive50 (111.5 kWh), E, A, 0
# i4 | sedan
- | 2022- | eDrive35 (70.2 kWh), E, A, 0; eDrive40 (83.9 kWh), E, A, 0
# iX1 | suv
- | 2023- | 66.4 kWh, E, A, 0
# i5 | sedan
- | 2024- | M60 xDrive (83.9 kWh), E, A, 0
# i7 | sedan
- | 2023- | xDrive60 (101.7 kWh), E, A, 0

= Audi | Germany
# A3 | sedan
8V | 2014-2020 | 35 TFSI (1.4 TFSI), P, DCT, 1395, CZEA; 40 TFSI (1.8 TFSI), P, DCT, 1798, CJSA, 2014-2017; 35 TDI (2.0 TDI), D, DCT, 1968, CRLB
# A4 | sedan
B6 | 2002-2005 | 1.8T, P, M/CVT, 1781; 1.9 TDI, D, M/CVT, 1896
B7 | 2005-2008 | 1.8T, P, CVT, 1781, BFB; 2.0 TDI, D, CVT, 1968, BLB
B8 | 2008-2016 | 1.8 TFSI, P, CVT, 1798, CDHB; 2.0 TDI, D, CVT, 1968, CAGA; 3.0 TDI, D, A, 2967
B9 | 2016- | 30 TFSI (1.4 TFSI), P, DCT, 1395, CVNA, 2016-2020; 35 TDI (2.0 TDI), D, DCT, 1968, DETA, 2017-2020; 40 TFSI (2.0 TFSI), P, DCT, 1984, , 2021-
# A5 | coupe
Sportback / S5 | 2017- | S5 3.0 TFSI, P, A, 2995; 40 TDI (2.0 TDI), D, DCT, 1968, , 2017-2020
# A6 | sedan
C5 | 2000-2004 | 2.4 / 2.8 V6, P, CVT, 2393; 2.5 TDI, D, A, 2496
C6 | 2004-2011 | 2.7 TDI, D, A, 2698; 3.0 TDI, D, A, 2967; 2.8 FSI, P, A, 2773; 2.0 TDI, D, CVT, 1968, , 2009-2011
C7 | 2011-2019 | 35 TDI (2.0 TDI), D, CVT/DCT, 1968; 35 TFSI (2.0 / 1.8 TFSI), P, CVT/DCT, 1984; 50 TDI (3.0 TDI), D, DCT, 2967
C8 | 2019- | 45 TFSI (2.0 TFSI), P, DCT, 1984; 40 TDI (2.0 TDI), D, DCT, 1968, , 2019-2020
# A8 | sedan
D3 | 2004-2010 | 3.0 TDI, D, A, 2967; 4.2 FSI, P, A, 4163
D4 | 2011-2018 | 50 TDI (3.0 TDI), D, A, 2967; 60 TDI (4.2 TDI), D, A, 4134
D5 | 2020- | 55 TFSI (3.0 TFSI), P, A, 2995
# Q2 | suv
- | 2020-2022 | 40 TFSI (2.0 TFSI), P, DCT, 1984
# Q3 | suv
8U | 2012-2020 | 35 TDI (2.0 TDI), D, M/DCT, 1968; 30 TFSI (1.4 TFSI), P, DCT, 1395, , 2017-2020; 2.0 TFSI, P, DCT, 1984, , 2012-2015
F3 | 2022- | 40 TFSI (2.0 TFSI), P, DCT, 1984
# Q5 | suv
8R | 2009-2017 | 2.0 TDI, D, DCT, 1968; 3.0 TDI, D, DCT, 2967; 2.0 TFSI, P, A, 1984
FY | 2018- | 40 TDI (2.0 TDI), D, DCT, 1968, DETA, 2018-2020; 45 TFSI (2.0 TFSI), P, DCT, 1984
# Q7 | suv
4L | 2006-2015 | 3.0 TDI, D, A, 2967; 4.2 TDI, D, A, 4134
4M | 2015- | 45 TDI (3.0 TDI), D, A, 2967, , 2015-2020; 40 TFSI (2.0 TFSI), P, A, 1984, , 2017-2020; 55 TFSI (3.0 TFSI), P, A, 2995, , 2022-
# Q8 | suv
- | 2020- | 55 TFSI (3.0 TFSI), P, A, 2995
# TT | coupe
- | 2006-2018 | 2.0 TFSI, P, DCT, 1984
# e-tron | suv
e-tron | 2021-2023 | 50 (71 kWh), E, A, 0; 55 (95 kWh), E, A, 0
Q8 e-tron | 2023- | 55 (114 kWh), E, A, 0
# e-tron GT | sedan
- | 2021- | 93 kWh, E, A, 0

= Volvo | Sweden
# S60 | sedan
2nd gen | 2011-2019 | D4 2.0 Diesel, D, A, 1984, D5204T; D5 2.4 Diesel, D, A, 2400, D5244T
3rd gen | 2021-2023 | T4 2.0 Petrol, P, A, 1969, B4204T
# S80 | sedan
- | 2007-2016 | D5 2.4 Diesel, D, A, 2400, D5244T
# S90 | sedan
- | 2016- | D4 2.0 Diesel, D, A, 1969, D4204T, 2016-2021; B5 2.0 Mild Hybrid, P, A, 1969, B420T, 2021-
# V40 | hatchback
- | 2013-2019 | D3 2.0 Diesel, D, A, 1969, D4204T
# XC40 | suv
- | 2018- | D4 2.0 Diesel, D, A, 1969, D4204T, 2018-2020; T4 2.0 Petrol, P, A, 1969, B4204T, 2019-2022; B4 2.0 Mild Hybrid, P, A, 1969, B420T, 2022-
# XC40 Recharge | suv
- | 2022- | 78 kWh, E, A, 0
# C40 Recharge | suv
- | 2023- | 78 kWh, E, A, 0
# EX30 | suv
- | 2025- | 69 kWh, E, A, 0
# XC60 | suv
1st gen | 2011-2017 | D4 / D5 2.4 Diesel, D, A, 2400, D5244T
2nd gen | 2017- | D5 2.0 Diesel, D, A, 1969, D4204T, 2017-2021; B5 2.0 Mild Hybrid, P, A, 1969, B420T, 2021-
# XC90 | suv
1st gen | 2007-2015 | D5 2.4 Diesel, D, A, 2400, D5244T; 3.2 Petrol, P, A, 3192, B6324S
2nd gen | 2015- | D5 2.0 Diesel, D, A, 1969, D4204T, 2015-2021; T8 Recharge Plug-in Hybrid, H, A, 1969, B4204T; B5 / B6 2.0 Mild Hybrid, P, A, 1969, B420T, 2021-

= Jaguar | United Kingdom
# XF | sedan
X250 | 2009-2015 | 2.2 Diesel, D, A, 2179; 3.0 V6 Diesel, D, A, 2993; 2.0 Petrol, P, A, 1999
X260 | 2016-2023 | 2.0 Ingenium Diesel, D, A, 1999; 2.0 Ingenium Petrol, P, A, 1997
# XE | sedan
- | 2016-2023 | 2.0 Ingenium Diesel, D, A, 1999; 2.0 Petrol, P, A, 1997
# XJ | sedan
X351 | 2010-2019 | 3.0 V6 Diesel, D, A, 2993; 2.0 Petrol, P, A, 1999
# F-Pace | suv
- | 2016- | 2.0 Ingenium Diesel, D, A, 1999; 2.0 Ingenium Petrol, P, A, 1997
# F-Type | coupe
- | 2013-2024 | 2.0 Petrol, P, A, 1997; 3.0 V6 Supercharged, P, A, 2995; 5.0 V8 Supercharged, P, A, 5000
# I-Pace | suv
- | 2021-2024 | 90 kWh, E, A, 0

= Land Rover | United Kingdom
# Freelander 2 | suv
- | 2009-2015 | 2.2 TD4 / SD4, D, A, 2179
# Discovery Sport | suv
- | 2015- | 2.2 TD4 / SD4, D, A, 2179, , 2015-2016; 2.0 Ingenium Diesel, D, A, 1999, , 2016-; 2.0 Ingenium Petrol, P, A, 1997, , 2017-
# Discovery | suv
Discovery 3 | 2005-2009 | 2.7 TDV6, D, A, 2720
Discovery 4 | 2009-2016 | 3.0 TDV6 / SDV6, D, A, 2993
Discovery 5 | 2017- | 3.0 Diesel, D, A, 2993; 2.0 Si4 Petrol, P, A, 1997
# Range Rover Evoque | suv
L538 | 2011-2019 | 2.2 SD4 / TD4, D, A, 2179, , 2011-2016; 2.0 Ingenium Diesel, D, A, 1999, , 2016-2019; 2.0 Si4 Petrol, P, A, 1998
L551 | 2020- | 2.0 Ingenium Diesel, D, A, 1997; 2.0 Ingenium Petrol, P, A, 1997
# Range Rover Velar | suv
- | 2017- | 2.0 Ingenium Diesel, D, A, 1997; 2.0 Ingenium Petrol, P, A, 1997
# Range Rover Sport | suv
L320 | 2005-2013 | 2.7 TDV6, D, A, 2720; 3.0 TDV6 / SDV6, D, A, 2993
L494 | 2013-2022 | 3.0 SDV6, D, A, 2993; 3.0 V6 Supercharged, P, A, 2995; 2.0 Si4 Petrol, P, A, 1997; 5.0 V8 Supercharged, P, A, 4999
L461 | 2022- | 3.0 Diesel (D300 / D350), D, A, 2997; 3.0 Petrol (P400), P, A, 2996
# Range Rover | suv
L322 | 2002-2012 | 3.6 TDV8, D, A, 3628; 4.4 TDV8, D, A, 4367
L405 | 2013-2021 | 3.0 TDV6, D, A, 2993; 4.4 SDV8, D, A, 4367; 5.0 V8 Supercharged, P, A, 4999
L460 | 2022- | 3.0 Diesel (D350), D, A, 2997; 3.0 Petrol (P400), P, A, 2996; 4.4 V8 (P530), P, A, 4395
# Defender | suv
L663 | 2020- | 2.0 Petrol (P300), P, A, 1997; 3.0 Petrol (P400), P, A, 2996; 3.0 Diesel (D300), D, A, 2997

= Lexus | Japan
# ES | sedan
- | 2017- | ES 300h, H, CVT, 2487, A25A-FXS
# NX | suv
1st gen | 2018-2021 | NX 300h, H, CVT, 2494, 2AR-FXE
2nd gen | 2022- | NX 350h, H, CVT, 2487, A25A-FXS
# RX | suv
4th gen | 2017-2022 | RX 450h, H, CVT, 3456, 2GR-FXS
5th gen | 2023- | RX 350h, H, CVT, 2487, A25A-FXS; RX 500h, H, A, 2393, T24A-FTS
# LX | suv
LX 570 / 450d | 2017-2021 | LX 450d, D, A, 4461, 1VD-FTV; LX 570, P, A, 5663, 3UR-FE
LX 500d | 2022- | LX 500d, D, A, 3346, F33A-FTV
# LS | sedan
- | 2018- | LS 500h, H, CVT, 3456, 8GR-FXS
# LM | muv
- | 2024- | LM 350h, H, CVT, 2487, A25A-FXS

= Mini | United Kingdom
# Cooper | hatchback
R56 | 2012-2014 | Cooper 1.6, P, A, 1598, N16; Cooper S 1.6 Turbo, P, A, 1598, N18
F56 | 2014-2024 | Cooper D 1.5, D, A, 1496, B37; Cooper S 2.0, P, A/DCT, 1998, B48
F66 | 2024- | Cooper S 2.0, P, DCT, 1998, B48
# Countryman | suv
R60 | 2012-2017 | Cooper D 2.0, D, A, 1995, N47; Cooper S 1.6 Turbo, P, A, 1598, N18
F60 | 2018-2024 | Cooper S 2.0, P, A/DCT, 1998, B48; Cooper SD 2.0, D, A, 1995, B47, 2018-2020
U25 | 2024- | Countryman Electric (66.45 kWh), E, A, 0

= Porsche | Germany
# Cayenne | suv
92A | 2011-2017 | 3.0 V6 Diesel, D, A, 2967; 3.6 V6, P, A, 3598
9YA | 2018- | 3.0 V6, P, A, 2995
# Macan | suv
- | 2014- | 2.0 Petrol, P, DCT, 1984; Macan S V6, P, DCT, 2894
# Panamera | sedan
1st gen | 2009-2016 | 3.0 V6 Diesel, D, A, 2967, , 2011-2016; 3.6 V6, P, DCT, 3605
2nd gen | 2017- | 2.9 V6, P, DCT, 2894
# 911 | coupe
991 / 992 | 2012- | Carrera 3.0, P, DCT, 2981
# Taycan | sedan
- | 2021- | 79.2 kWh, E, A, 0; 93.4 kWh, E, A, 0

= Bentley | United Kingdom
# Continental GT | coupe
- | 2003- | 6.0 W12, P, A, 5998; 4.0 V8, P, A, 3993, , 2012-
# Flying Spur | sedan
- | 2005- | 6.0 W12, P, A, 5998; 4.0 V8, P, A, 3993, , 2014-
# Bentayga | suv
- | 2016- | 4.0 V8, P, A, 3996; 6.0 W12, P, A, 5950

= Rolls-Royce | United Kingdom
# Ghost | sedan
1st gen | 2010-2020 | 6.6 V12, P, A, 6592
2nd gen | 2020- | 6.75 V12, P, A, 6749
# Phantom | sedan
- | 2003- | 6.75 V12, P, A, 6749
# Cullinan | suv
- | 2018- | 6.75 V12, P, A, 6749

= Lamborghini | Italy
# Urus | suv
- | 2018- | 4.0 V8, P, A, 3996
# Huracan | coupe
- | 2014-2024 | 5.2 V10, P, DCT, 5204

= Ferrari | Italy
# Roma | coupe
- | 2021- | 3.9 V8, P, DCT, 3855
# Portofino | coupe
- | 2018-2023 | 3.9 V8, P, DCT, 3855

= Maserati | Italy
# Ghibli | sedan
- | 2015-2023 | 3.0 V6 Diesel, D, A, 2987; 3.0 V6, P, A, 2979
# Levante | suv
- | 2018- | 3.0 V6 Diesel, D, A, 2987; 3.0 V6, P, A, 2979

= Aston Martin | United Kingdom
# DBX | suv
- | 2021- | 4.0 V8, P, A, 3982
# Vantage | coupe
- | 2018- | 4.0 V8, P, A, 3982
`;
