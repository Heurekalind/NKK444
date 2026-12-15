import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readSheet } from "read-excel-file/node";
import writeXlsxFile from "write-excel-file/node";
import { projectedCollection } from "../src/geojson.ts";
import { prepareImported, readAreaPhase, readCanonical, readPointRows } from "../src/imports.ts";
import { copyToPhase, fileStem, nextObjectNumber, nextSubarea, sortFeatures, summarize } from "../src/measures.ts";
import { collection, collectionValid, geodesicArea, makeCatalogs, mergeId, normalizeWinding, timestampNow, validate, validateNewLocation } from "../src/model.ts";
import { emailSummary, workspaceStem } from "../src/measures.ts";
import { attributeMatch, changeAttribute, changeGeometry, rowProperties } from "../src/records.ts";
import { exportWorkbook, readWorkbookRows } from "../src/workbook.ts";
import type { Candidate, Feature, Geometry, Phase } from "../src/model.ts";

const sourceFile = (name: string) => new URL(`../../${name}`, import.meta.url);
const csv = (name: string) => readFileSync(sourceFile(name), "utf8");
const catalogs = makeCatalogs(csv("Genus_species_global_tree_search_clean.csv"), csv("excluded_plants.csv"), csv("biotope_codes.csv"));
const stamp = "2026-02-28T10:15:00+01:00";
const identity = { grant_number: 125, nkk_objectnumber: "00001", intervention_ident: "B2", start_intervention: 2025 };
const point = (measure = "B2", species = "Quercus robur", object = "00001"): Feature => {
  const id = { ...identity, intervention_ident: measure, nkk_objectnumber: object };
  const planting = measure === "B4" ? {} : { planting_year: 2025, plant_age: 4 };
  return {
    type: "Feature", geometry: { type: "Point", coordinates: [13.40127, 52.50178] },
    properties: { ...id, merge_id: mergeId(id), species, timestamp: stamp, diameter: 30, ...planting },
  };
};
const polygon: Geometry = { type: "Polygon", coordinates: [[[13.4, 52.5], [13.401, 52.5], [13.4, 52.501], [13.4, 52.5]]] };
const area = (phase: Phase, biotope_code: string, biotope_grade: number, subarea_number = 1, area_size = 100, object = "00001"): Feature => {
  const id = { ...identity, intervention_ident: "A3", nkk_objectnumber: object };
  return { type: "Feature", geometry: polygon, properties: {
    ...id, merge_id: mergeId(id), phase, timestamp: stamp, subarea_number, area_size, biotope_code, biotope_grade,
  } };
};
const rows = (...features: Feature[]) => features.map((data, i) => ({ data: structuredClone(data), source: "Test", row: `r${i}` }));
const check = (...features: Feature[]) => validate(features.map(data => ({ data, source: "Test" })), catalogs).issues;

test("the full schema checks timestamps, coordinate order and geometry-specific properties", () => {
  const p = point();
  assert.equal(collectionValid(collection([p])), true);
  assert.equal(collectionValid(collection([{ ...p, properties: { ...p.properties, timestamp: "2025-02-29T10:00:00+01:00" } }])), false);
  assert.equal(collectionValid(collection([{ ...p, properties: { ...p.properties, report_date: "2026-02-28" } as Feature["properties"] }])), false);
  assert.equal(collectionValid(collection([{ ...p, geometry: { type: "Point", coordinates: [52, 94] } }])), false);
  assert.equal(collectionValid(collection([{ ...p, geometry: polygon }])), false);
  assert.match(timestampNow(new Date(2026, 11, 15, 9, 5, 7)), /^2026-12-15T09:05:07[+-]\d{2}:\d{2}$/);
  assert.equal(collectionValid(collection([{ ...p, properties: { ...p.properties, timestamp: timestampNow() } }])), true);
  const open = area("pre", "02.01.01.01", 17);
  open.geometry = { type: "Polygon", coordinates: [[[13, 52], [13.1, 52], [13.1, 52.1], [13, 52.1]]] };
  assert.equal(validate([{ data: open, source: "Test" }], catalogs).features.length, 0);
});

test("B4 needs neither planting year nor plant age, B2 and B3EB need both", () => {
  assert.deepEqual(check(point("B4")), []);
  const b2 = point("B2");
  delete (b2.properties as { planting_year?: number }).planting_year;
  assert.ok(check(b2).some(issue => issue.field === "planting_year" && /Pflanzjahr“ fehlt/.test(issue.message)));
  const b3 = point("B3EB");
  delete (b3.properties as { plant_age?: number }).plant_age;
  assert.ok(check(b3).some(issue => issue.field === "plant_age"));
});

test("plant rules distinguish invalid names, excluded B2/B3EB species, and B4 warnings", () => {
  assert.equal(check(point("B2", "Quercus rober"))[0]?.code, "Error_a");
  assert.match(check(point("B2", "Quercus rober"))[0]!.message, /Tippfehler/);
  assert.equal(check(point("B2", "Ailanthus altissima"))[0]?.code, "Error_b");
  assert.equal(check(point("B3EB", "Ailanthus altissima"))[0]?.code, "Error_b");
  assert.equal(check(point("B4", "Ailanthus altissima"))[0]?.warning, true);
  assert.match(check({ ...point(), properties: { ...point().properties, merge_id: "99_B2_2025_00007" } })[0]!.message, /Flächenbezeichner/);
});

test("messages name the field in plain language", () => {
  const p = point();
  const issues = check({ ...p, properties: { ...p.properties, diameter: 12.5, grant_number: -1 } as Feature["properties"] });
  assert.ok(issues.some(issue => issue.message === "„Brusthöhendurchmesser (cm)“ muss eine ganze Zahl ohne Komma sein (z. B. 30)."));
  assert.ok(issues.some(issue => issue.message === "„Zuschussnummer“ muss mindestens 0 sein."));
  const phase = check({ ...area("pre", "02.01.01.01", 17), properties: { ...area("pre", "02.01.01.01", 17).properties, phase: "IST" } as Feature["properties"] });
  assert.ok(phase.some(issue => /Vor Umsetzung, Nach Umsetzung, Prognose/.test(issue.message)));
});

test("GeoJSON export normalizes outer rings and holes to opposite winding", () => {
  const exterior = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]] as [number, number][];
  const hole = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]] as [number, number][];
  const geometry: Geometry = { type: "MultiPolygon", coordinates: [[exterior, hole]] };
  assert.deepEqual(normalizeWinding(geometry).coordinates, [[[...exterior].reverse(), [...hole].reverse()]]);
});

test("drawn areas are measured in square metres", () => {
  const dLat = 100 / 111_320;
  const dLon = 100 / (111_320 * Math.cos(52.5 * Math.PI / 180));
  const square: Geometry = { type: "Polygon", coordinates: [[[13.4, 52.5], [13.4 + dLon, 52.5], [13.4 + dLon, 52.5 + dLat], [13.4, 52.5 + dLat], [13.4, 52.5]]] };
  assert.ok(Math.abs(geodesicArea(square) - 10_000) < 100, String(geodesicArea(square)));
  assert.equal(geodesicArea({ type: "Point", coordinates: [13.4, 52.5] }), 0);
});

test("phases may split or merge but require known codes and strictly increasing unrounded weighted values", () => {
  const pre = area("pre", "02.01.01.02", 15);
  const postA = area("post", "02.01.01.02", 15, 1, 99_999_999_999_998);
  const postB = area("post", "02.01.01.01", 17, 2, 1);
  const prog = area("prog", "02.01.01.01.02", 19);
  assert.deepEqual(check(pre, postA, postB, prog), []);
  assert.match(check(pre, postA, prog)[0]!.message, /steigen/);
  assert.match(check(pre, postA, postB)[0]!.message, /fehlen noch Berichtsphasen/);
  assert.match(check(pre, postA, { ...postB, properties: { ...postB.properties, biotope_grade: 16 } } as Feature, prog)[0]!.message, /BKompV Anlage 2 gilt 17/);
  assert.ok(check(pre, postA, postB, postB, prog).some(issue => /bereits/.test(issue.message)));
  assert.match(check(area("pre", "99.99", 15))[0]!.message, /nicht in der Liste der BKompV Anlage 2/);
  const ambiguous = { ...catalogs, biotopes: new Map([...catalogs.biotopes, ["99.99", [15, 18]]]) };
  const twoGrades = validate([pre, postA, postB, area("prog", "99.99", 18)].map(data => ({ data, source: "Test" })), ambiguous).issues;
  assert.ok(twoGrades.some(issue => issue.warning));
});

test("biotope values follow the code automatically, also for imported files", () => {
  const [row] = rows(area("pre", "02.01.01.01", 17));
  changeAttribute(row!, "biotope_code", "02.01.01.02", catalogs);
  assert.equal(rowProperties(row!).biotope_grade, 15);
  changeAttribute(row!, "biotope_code", "99.99", catalogs);
  assert.equal(Object.hasOwn(rowProperties(row!), "biotope_grade"), false);

  const legacy = rows(area("pre", "02.01.01.01", 12), area("post", "02.01.01.02", 15));
  const old = legacy[0]!.data as { properties: Record<string, unknown> };
  old.properties.report_date = "2026-02-28";
  delete old.properties.timestamp;
  const notes = prepareImported(legacy, catalogs, stamp);
  assert.deepEqual(notes.map(note => [note.row, note.warning, note.field]), [["r0", true, "biotope_grade"]]);
  assert.match(notes[0]!.message, /12 wurde für Code „02.01.01.01“ durch den Wert 17/);
  assert.equal(rowProperties(legacy[0]!).biotope_grade, 17);
  assert.equal(rowProperties(legacy[0]!).timestamp, stamp);
  assert.equal(Object.hasOwn(rowProperties(legacy[0]!), "report_date"), false);
  const numeric = rows({ ...area("pre", "x", 1), properties: { ...area("pre", "x", 1).properties, biotope_code: 41.01 } } as unknown as Feature);
  prepareImported(numeric, catalogs, stamp);
  assert.equal(rowProperties(numeric[0]!).biotope_code, "41.01");
  const unknown = rows({ ...area("pre", "99.99", 1), properties: { ...area("pre", "99.99", 1).properties, biotope_grade: "x" } } as unknown as Feature);
  prepareImported(unknown, catalogs, stamp);
  assert.equal(Object.hasOwn(rowProperties(unknown[0]!), "biotope_grade"), false);
  assert.deepEqual(validate(unknown, catalogs).issues.filter(issue => issue.row).map(issue => issue.field), ["biotope_code"]);
});

test("point XLSX import reads current and older templates and asks for the start year", async () => {
  const sheet = await readSheet(sourceFile("NKK444_point_data_template.xlsx").pathname, 1);
  assert.equal(readPointRows(sheet, "Punktvorlage").issues.length, 0);
  const cells = [1, 125, "B2", 2026, "Quercus robur", 12, 2025, 3, "52,50001", 13.40001, ""];
  const imported = readPointRows([...sheet.slice(0, 7), [], cells], "Punktvorlage", "2025");
  assert.equal(imported.candidates[0]?.source, "Punktvorlage, Zeile 9");
  const ready = imported.candidates.map((candidate, i) => ({ ...candidate, row: `p${i}` }));
  prepareImported(ready, catalogs, stamp);
  const result = validate(ready, catalogs);
  assert.deepEqual(result.issues, []);
  assert.equal(result.features[0]?.properties.merge_id, "125_B2_2025_00001");
  assert.equal(result.features[0]?.properties.timestamp, stamp);
  assert.deepEqual(result.features[0]?.geometry.coordinates, [13.40001, 52.50001]);
  assert.match(readPointRows([...sheet.slice(0, 7), [], cells], "Punktvorlage").issues[0]!.message, /Maßnahmenbeginns fehlt/);
  const b4 = readPointRows([...sheet.slice(0, 7), [1, 125, "B4", null, "Quercus robur", 40, null, null, 52.5, 13.4, null]], "B4", 2025);
  prepareImported(b4.candidates, catalogs, stamp);
  assert.deepEqual(validate(b4.candidates, catalogs).issues, []);
  const legacy = sheet.slice(0, 7).map(row => [...row]);
  legacy[5]![3] = "start_intervention";
  const old = readPointRows([...legacy, [], [1, 125, "B2", 2025, ...cells.slice(4)]], "Alte Punktvorlage");
  prepareImported(old.candidates, catalogs, stamp);
  assert.deepEqual(validate(old.candidates, catalogs).issues, []);
  sheet[5]![0] = "Objektnummer";
  assert.equal(readPointRows(sheet, "Punktvorlage").issues[0]?.code, "Error_d");
});

test("imports actual phase headers, checking part counts and the prognosis header alias", async () => {
  for (const phase of ["pre", "post", "prog"] as const) {
    const sheet = await readSheet(sourceFile(`NKK444_poly_data_template_${phase}.xlsx`).pathname, 1);
    const row = Object.fromEntries(sheet[5]!.map(key => [key, null]));
    assert.equal(Object.hasOwn(row, "start_intervention"), false);
    const { start_intervention: start, ...templateIdentity } = identity;
    const properties = {
      ...row, ...templateIdentity, intervention_ident: "A3", merge_id: "125_A3_SOLL_2045_7",
      [phase === "pre" ? "number_subareas" : `number_subareas_${phase}`]: 2,
      [phase === "pre" ? "report_date_pre" : "report_date_post"]: phase === "prog" ? 2045 : "2026-02-28",
      [`area_size_${phase}1`]: 100, [`biotope_code_${phase}1`]: "02.01.01.01",
      [`area_size_${phase}2`]: 200, [`biotope_code_${phase}2`]: "02.01.01.02",
    };
    const input = { type: "Feature", properties, geometry: polygon };
    assert.match(readAreaPhase(input, phase, "GIS", catalogs, start).issues[0]!.message, /Geometrien stimmen damit aber nicht überein/);
    const matching = { ...input, geometry: { type: "MultiPolygon", coordinates: [polygon.coordinates, polygon.coordinates] } };
    assert.match(readAreaPhase(matching, phase, "GIS", catalogs).issues[0]!.message, /Maßnahmenbeginns fehlt/);
    const result = readAreaPhase(matching, phase, "GIS", catalogs, start);
    assert.deepEqual(result.issues, []);
    assert.equal(result.candidates.length, 2);
    const first = (result.candidates[0]?.data as Feature).properties;
    assert.equal(first.merge_id, "125_A3_2025_00001");
    assert.equal(Object.hasOwn(first, "report_date"), false);
    assert.equal((first as { biotope_grade: number }).biotope_grade, 17);
    const explicit = readAreaPhase({ ...input, properties: { ...properties, subarea_number: 1 } }, phase, "GIS", catalogs, start);
    assert.match(explicit.issues[0]!.message, /nur 1 Geometrien/);
  }
});

test("EPSG:25832 is explicitly marked and can be re-imported without changing point location", () => {
  const original = point();
  const projected = projectedCollection(collection([original]));
  assert.match(projected.crs.properties.name, /25832$/);
  assert.equal(collectionValid(projected), false);
  const projectedPoint = projected.features[0]!.geometry.coordinates as number[];
  assert.ok(Math.abs(projectedPoint[0]! - 798683.586) < 0.01);
  assert.ok(Math.abs(projectedPoint[1]! - 5825959.344) < 0.01);
  const roundtrip = readCanonical(projected, "GIS");
  assert.deepEqual(roundtrip.issues, []);
  const result = validate(roundtrip.candidates, catalogs);
  assert.deepEqual(result.issues, []);
  assert.ok(result.features[0]!.geometry.coordinates.every((value, i) => Math.abs(Number(value) - Number(original.geometry.coordinates[i])) < 1e-8));
  assert.throws(() => readCanonical({ ...projected, crs: { type: "name", properties: { name: "EPSG:3857" } } }, "GIS"), /Nicht unterstütztes CRS/);
});

test("XLSX round trip preserves mixed geometry, identifiers and long coordinate lists", async () => {
  const line = area("post", "02.01.01.01", 17);
  line.id = "001";
  line.geometry = { type: "LineString", coordinates: Array.from({ length: 2_500 }, (_, i) => [13.4 + i / 1e6, 52.5]) };
  const features = [{ ...point(), id: 7 }, area("pre", "02.01.01.02", 15), line, area("prog", "02.01.01.01.02", 19)];
  const sheets = exportWorkbook(features, stamp);
  assert.deepEqual(sheets.map(sheet => sheet.sheet), ["Standorte", "Maßnahmen", "Biotopwerte"]);
  const bytes = await writeXlsxFile(sheets).toBuffer();
  const sheet = await readSheet(bytes, 1);
  assert.ok(sheet[1]?.includes("geometry_2"));
  const imported = readWorkbookRows(sheet, "Projektdaten.xlsx");
  assert.deepEqual(imported.issues, []);
  const result = validate(imported.candidates, catalogs);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.features, sortFeatures(features));
  const biotopes = await readSheet(bytes, "Biotopwerte");
  const values = biotopes.find(row => row[3] === "00001")!;
  assert.deepEqual(values.slice(5, 9), [1, 100, 1500, 15]);
  assert.equal(values.at(-1), "Ja");
  const two = [area("pre", "02.01.01.02", 15, 1, 300), area("pre", "02.01.01.01", 17, 1, 100, "00002")];
  const totals = (await readSheet(await writeXlsxFile(exportWorkbook(two, stamp)).toBuffer(), "Biotopwerte")).find(row => row[4] === "Gesamte Maßnahme")!;
  assert.deepEqual(totals.slice(5, 9), [2, 400, 6200, 15.5]);
});

test("workbooks exported before the timestamp change can still be loaded", () => {
  const legacyKeys = ["nkk_objectnumber", "grant_number", "intervention_ident", "start_intervention", "merge_id", "report_date",
    "species", "diameter", "planting_year", "plant_age", "phase", "subarea_number", "area_size", "biotope_code", "biotope_grade"];
  const p = point().properties as unknown as Record<string, unknown>;
  const cells = [null, ...legacyKeys.map(key => key === "report_date" ? "2026-02-28" : p[key] ?? null), JSON.stringify(point().geometry)];
  const imported = readWorkbookRows([["NKK444 Standortmodell v1"], ["feature_id", ...legacyKeys, "geometry"], [], cells], "alt.xlsx");
  assert.deepEqual(imported.issues, []);
  prepareImported(imported.candidates, catalogs, stamp);
  assert.deepEqual(validate(imported.candidates, catalogs).issues, []);
});

test("editing imported rows updates diagnostics, identifier and timestamp without losing geometry", () => {
  const imported = readCanonical(point("B2", "Ailanthus altissima"), "Standorte.geojson");
  const row = { ...imported.candidates[0]!, row: "test-1" };
  const before = validate([row], catalogs);
  assert.deepEqual(before.issues.map(issue => [issue.code, issue.row, issue.field]), [["Error_b", "test-1", "species"]]);
  assert.equal(attributeMatch(row, "geometry", "exact", "Punkt"), true);
  changeAttribute(row, "species", "Quercus robur");
  changeAttribute(row, "grant_number", "7");
  assert.notEqual(rowProperties(row).timestamp, stamp);
  assert.equal(attributeMatch(row, "grant_number", "exact", "125"), false);
  assert.equal(attributeMatch(row, "grant_number", "exact", "7"), true);
  changeGeometry(row, { type: "Point", coordinates: [13.42, 52.51] });
  const after = validate([row], catalogs);
  assert.deepEqual(after.issues, []);
  assert.equal(after.features[0]?.properties.merge_id, "7_B2_2025_00001");
  assert.deepEqual(after.features[0]?.geometry.coordinates, [13.42, 52.51]);
});

test("object numbers are checked: duplicates are errors, gaps are reported, and the next free number is suggested", () => {
  const measure = { intervention_ident: "B2", grant_number: "125", start_intervention: "2025" };
  const trees = rows(point("B2", "Quercus robur", "00001"), point("B2", "Quercus robur", "00003"), point("B2", "Quercus robur", "00003"));
  assert.equal(nextObjectNumber(trees, measure), "00004");
  const issues = validate(trees, catalogs).issues;
  assert.ok(issues.some(issue => issue.row === "r2" && /mehrfach vergeben/.test(issue.message)));
  assert.ok(issues.some(issue => !issue.row && issue.warning && /es fehlen 00002/.test(issue.message)));
  changeAttribute(trees[1]!, "nkk_objectnumber", "2");
  assert.equal(rowProperties(trees[1]!).nkk_objectnumber, "00002");
  assert.equal(rowProperties(trees[1]!).merge_id, "125_B2_2025_00002");
  assert.deepEqual(validate(trees, catalogs).issues, []);

  const areaMeasure = { ...measure, intervention_ident: "A3" };
  const parts = rows(area("pre", "02.01.01.02", 15, 1, 100, "00001"), area("post", "02.01.01.01", 17, 1, 100, "00001"));
  assert.equal(nextSubarea(parts, areaMeasure, "00001", "pre"), 2);
  assert.equal(nextObjectNumber(parts, areaMeasure), "00002");
});

test("areas can be copied into another reporting phase when the outline stays the same", () => {
  const source = rows(area("pre", "02.01.01.02", 15, 1, 120), area("pre", "02.01.01.02", 15, 2, 80), area("post", "02.01.01.01", 17, 1, 50));
  const copies = copyToPhase(source.slice(0, 2), source, "post");
  assert.deepEqual(copies.map(copy => [rowProperties(copy).phase, rowProperties(copy).subarea_number, rowProperties(copy).area_size]), [["post", 2, 120], ["post", 3, 80]]);
  assert.deepEqual((copies[0]!.data as Feature).geometry, polygon);
  const prog = copyToPhase(source.slice(0, 2), source, "prog");
  assert.deepEqual(prog.map(copy => rowProperties(copy).subarea_number), [1, 2]);
  assert.equal(rowProperties(source[0]!).phase, "pre");
});

test("email and file names summarise per measure instead of listing every location", () => {
  const features = [point("B2", "Quercus robur", "00001"), point("B2", "Quercus robur", "00002"),
    area("pre", "02.01.01.02", 15, 1, 100, "00001"), area("pre", "02.01.01.02", 15, 2, 100, "00001"), area("post", "02.01.01.01", 17, 1, 200, "00001"),
    area("prog", "02.01.01.01.02", 19, 1, 200, "00001")];
  const summaries = summarize(features);
  const text = emailSummary(summaries);
  assert.match(text, /- Zuschussnummer 125 · B\.2 – Straßenbaumpflanzung \(Maßnahmenbeginn 2025\): 2 Baumstandorte/);
  assert.match(text, / {2}- Vor Umsetzung: 1 Fläche mit 2 Teilflächen/);
  assert.doesNotMatch(text, /125_B2_2025_00001/);
  const date = new Date(2026, 11, 15, 12);
  assert.deepEqual(summaries.map(summary => fileStem(summary, date)), ["125_A3_2025_00001_20261215", "125_B2_2025_00001-00002_20261215"]);
  assert.equal(workspaceStem(summaries, date), "125_NKK444_20261215");
});

test("new location drafts flag unknown species and missing numbers immediately, and reject duplicate points", () => {
  const row = { row: "draft", source: "Punkt", data: point("B2", "Quercus rober") };
  changeAttribute(row, "diameter", "");
  const issues = validateNewLocation(row, [], catalogs);
  assert.ok(issues.some(issue => issue.field === "diameter" && /fehlt/.test(issue.message)));
  assert.ok(issues.some(issue => issue.field === "species" && issue.code === "Error_a"));
  changeAttribute(row, "species", "Quercus robur");
  changeAttribute(row, "diameter", "12");
  assert.deepEqual(validateNewLocation(row, [], catalogs), []);
  const duplicate = validateNewLocation(row, [{ source: "Existing", row: "other", data: point() }] satisfies Candidate[], catalogs);
  assert.ok(duplicate.some(issue => !issue.warning && /mehrfach/.test(issue.message)));
  assert.equal(duplicate.filter(issue => issue.field === "nkk_objectnumber").length, 1);
});

test("a typed object number is checked against the measure while the rest of the draft is still empty", () => {
  const existing = rows(point("B2", "Quercus robur", "00001"), point("B2", "Quercus robur", "00002"));
  const draft = { row: "draft", source: "Neu", data: point("B2", "", "00001") };
  changeAttribute(draft, "diameter", "");
  changeAttribute(draft, "nkk_objectnumber", "2");
  const objectIssues = () => validateNewLocation(draft, existing, catalogs).filter(issue => issue.field === "nkk_objectnumber");
  assert.equal(rowProperties(draft).nkk_objectnumber, "00002");
  assert.deepEqual(objectIssues().map(issue => [issue.warning, /bereits vergeben/.test(issue.message)]), [[false, true]]);
  changeAttribute(draft, "nkk_objectnumber", "00007");
  assert.deepEqual(objectIssues().map(issue => [issue.warning, issue.message]), [[true, "Die Objektnummern sollen fortlaufend sein. Die nächste freie Nummer ist 00003."]]);
  changeAttribute(draft, "nkk_objectnumber", "3");
  assert.deepEqual(objectIssues(), []);
  const other = { row: "b4", source: "Neu", data: point("B4", "", "00001") };
  assert.deepEqual(validateNewLocation(other, existing, catalogs).filter(issue => issue.field === "nkk_objectnumber"), []);
});

test("phase drafts can be added in sequence while export still requires a complete and improving series", () => {
  const pre = { row: "pre", source: "Vorher", data: area("pre", "02.01.01.02", 15) };
  const post = { row: "post", source: "Nachher", data: area("post", "02.01.01.01", 17) };
  const prog = { row: "prog", source: "Prognose", data: area("prog", "02.01.01.01", 17) };
  assert.ok(validateNewLocation(pre, [], catalogs).some(issue => issue.warning && issue.incompletePhases));
  assert.ok(validate([pre], catalogs).issues.some(issue => !issue.warning && issue.incompletePhases));
  assert.ok(validateNewLocation(prog, [pre, post], catalogs).some(issue => !issue.warning && /steigen/.test(issue.message)));
  prog.data = area("prog", "02.01.01.01.02", 19);
  assert.deepEqual(validateNewLocation(prog, [pre, post], catalogs), []);
});
