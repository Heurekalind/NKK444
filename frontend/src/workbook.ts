import { numeric } from "./imports.ts";
import { fields, labelFor, phaseLabels, phases, timestampNow } from "./model.ts";
import { fileStem, measureName, sortFeatures, summarize } from "./measures.ts";
import type { MeasureSummary } from "./measures.ts";
import type { Candidate, Feature, Issue } from "./model.ts";

const textFields = new Set(["nkk_objectnumber", "intervention_ident", "merge_id", "timestamp", "species", "phase", "biotope_code"]);
/** Column order of the location sheet: measure level, object, area inputs, tree inputs, automatic fields. */
export const attributeKeys = ["intervention_ident", "grant_number", "start_intervention", "nkk_objectnumber", "merge_id",
  "phase", "subarea_number", "area_size", "biotope_code", "biotope_grade", "species", "diameter", "planting_year", "plant_age", "timestamp"];
const legacyKeys = ["nkk_objectnumber", "grant_number", "intervention_ident", "start_intervention", "merge_id", "report_date",
  "species", "diameter", "planting_year", "plant_age", "phase", "subarea_number", "area_size", "biotope_code", "biotope_grade"];
const layouts = [
  { title: "NKK444 Standortmodell v2", keys: attributeKeys },
  { title: "NKK444 Standortmodell v1", keys: legacyKeys },
];
const geometryChunk = 30_000;
export const excelMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const stringValue = (value: unknown) => typeof value === "string" ? value.trim() : value == null ? "" : String(value);

export function attributeValue(key: string, value: unknown) {
  return textFields.has(key) ? stringValue(value) : numeric(value);
}

type Cell = string | number | null;
export function workbookRows(features: Feature[]): Cell[][] {
  const geometries = features.map(({ geometry }) => {
    const value = JSON.stringify(geometry);
    const chunks: string[] = [];
    for (let i = 0; i < value.length; i += geometryChunk) chunks.push(value.slice(i, i + geometryChunk));
    return chunks;
  });
  const chunkCount = geometries.reduce((max, parts) => Math.max(parts.length, max), 1);
  const columns = ["feature_id", ...attributeKeys, "geometry"];
  const headers = [...columns, ...Array.from({ length: chunkCount - 1 }, (_, i) => `geometry_${i + 2}`)];
  return [[layouts[0]!.title], headers, headers.map(key => key === "feature_id" ? "GeoJSON-ID (JSON)" :
    key.startsWith("geometry") ? "Geometrie (WGS84, JSON)" : labelFor(key)),
  ...features.map((feature, index) => [
    feature.id === undefined ? null : JSON.stringify(feature.id),
    ...attributeKeys.map(key => Object.hasOwn(feature.properties, key) ? Reflect.get(feature.properties, key) as string | number : null),
    ...geometries[index]!,
  ])];
}

function parsedCell(text: string) {
  try { return JSON.parse(text) as unknown; }
  catch { return text; }
}

export function readWorkbookRows(rows: readonly (readonly unknown[])[], fileName: string): { candidates: Candidate[]; issues: Issue[] } {
  const header = rows[1] ?? [];
  const length = header.reduce<number>((last, value, index) => stringValue(value) !== "" ? index + 1 : last, 0);
  const layout = layouts.find(layout => rows[0]?.[0] === layout.title);
  const columns = layout ? ["feature_id", ...layout.keys, "geometry"] : [];
  if (!layout || columns.some((key, i) => header[i] !== key) ||
      header.slice(columns.length, length).some((key, i) => key !== `geometry_${i + 2}`)) {
    return { candidates: [], issues: [{ code: "Error_d", source: fileName, message: "Diese Datei ist keine vom Standorttool exportierte NKK444-Arbeitsmappe, oder ihre Kopfzeilen wurden verändert. Für die Punktvorlage wählen Sie bitte das Format „Punktvorlage (Excel)“." }] };
  }
  const candidates: Candidate[] = [];
  const issues: Issue[] = [];
  rows.slice(3).forEach((cells, index) => {
    if (!cells.some(cell => stringValue(cell) !== "")) return;
    const source = `${fileName}, Zeile ${index + 4}`;
    if (cells.slice(length).some(cell => stringValue(cell) !== "")) {
      issues.push({ code: "Error_d", source, message: "In dieser Zeile stehen Angaben rechts außerhalb der Tabellenspalten. Bitte verschieben oder löschen Sie diese." });
    }
    const properties = Object.fromEntries(layout.keys.flatMap((key, i) => {
      const cell = cells[i + 1];
      if (stringValue(cell) === "" || key === "report_date") return [];
      return [[key, cell instanceof Date && key === "timestamp" ? cell.toISOString() : attributeValue(key, cell)]];
    }));
    const coordinates = cells.slice(columns.length - 1, length).map(stringValue).join("");
    const geometry = parsedCell(coordinates);
    const id = stringValue(cells[0]);
    const data = { type: "Feature", properties, geometry, ...(id ? { id: parsedCell(id) } : {}) };
    candidates.push({ data, source });
  });
  return { candidates, issues };
}

type SheetCell = { value: string | number; fontWeight?: "bold"; format?: string; wrap?: boolean; backgroundColor?: string } | null;
const bold = (value: string): SheetCell => ({ value, fontWeight: "bold", backgroundColor: "#E4EFE9" });
const cell = (value: string | number | null | undefined, format?: string): SheetCell =>
  value == null || value === "" ? null : { value, ...(format ? { format } : {}) };

/** Area-weighted biotope value per object and phase, in one row per object. */
function biotopeSheet(features: Feature[]): SheetCell[][] {
  const rows: SheetCell[][] = [
    [{ value: "Flächengewichteter Biotopwert = Summe (Fläche × Biotopwert) ÷ Summe Fläche über alle Teilflächen einer Phase. Die Einzelwerte stehen im Blatt „Standorte“.", wrap: true }],
    ["Zuschussnummer", "Maßnahme", "Maßnahmenbeginn", "Objektnummer", "Flächenbezeichner",
      ...phases.flatMap(phase => [`${phaseLabels[phase]}: Teilflächen`, `${phaseLabels[phase]}: Fläche (m²)`, `${phaseLabels[phase]}: Summe Fläche × Biotopwert`, `${phaseLabels[phase]}: Biotopwert gewichtet`]),
      "Biotopwert steigt"].map(bold),
  ];
  type Value = { parts: number; area: number; weighted: number; mean: number } | undefined;
  const row = (summary: MeasureSummary, object: string, label: string, values: Value[], strong = false) => {
    const means = values.map(value => value?.mean);
    const rising = means.every(mean => mean !== undefined) && means[0]! < means[1]! && means[1]! < means[2]!;
    const cells = [cell(Number(summary.measure.grant_number)), cell(measureName(summary.measure.intervention_ident)),
      cell(Number(summary.measure.start_intervention)), cell(object), cell(label),
      ...values.flatMap(value => [cell(value?.parts), cell(value?.area, "#,##0"), cell(value?.weighted, "#,##0"), cell(value?.mean, "0.0000")]),
      cell(means.some(mean => mean === undefined) ? "Phasen unvollständig" : rising ? "Ja" : "Nein")];
    return strong ? cells.map(item => item && { ...item, fontWeight: "bold" as const }) : cells;
  };
  for (const summary of summarize(features).filter(summary => summary.kind === "area")) {
    for (const object of summary.means) rows.push(row(summary, object.object, object.mergeId, phases.map(phase => object.values.get(phase))));
    // All subareas of the measure together: the same formula over every object of the phase.
    const totals = phases.map(phase => {
      const values = summary.means.flatMap(object => object.values.get(phase) ?? []);
      if (!values.length) return undefined;
      const area = values.reduce((sum, value) => sum + value.area, 0);
      const weighted = values.reduce((sum, value) => sum + value.weighted, 0);
      return { parts: values.reduce((sum, value) => sum + value.parts, 0), area, weighted, mean: area ? weighted / area : 0 };
    });
    if (summary.means.length > 1) rows.push(row(summary, "alle", "Gesamte Maßnahme", totals, true));
  }
  return rows;
}

function measureSheet(features: Feature[], exported: string): SheetCell[][] {
  const rows: SheetCell[][] = [[
    "Zuschussnummer", "Maßnahme", "Maßnahmenbeginn", "Objektnummern", "Baumstandorte",
    ...phases.flatMap(phase => [`${phaseLabels[phase]}: Flächen`, `${phaseLabels[phase]}: Teilflächen`, `${phaseLabels[phase]}: Fläche (m²)`]),
    "Dateiname", "Exportzeitpunkt",
  ].map(bold)];
  for (const summary of summarize(features)) {
    const objects = [...summary.objects].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
    rows.push([cell(Number(summary.measure.grant_number)), cell(measureName(summary.measure.intervention_ident)),
      cell(Number(summary.measure.start_intervention)), cell(objects.length > 1 ? `${objects[0]} bis ${objects.at(-1)} (${objects.length})` : objects[0]),
      cell(summary.kind === "point" ? summary.points : null),
      ...summary.phases.flatMap(phase => summary.kind === "area" ? [cell(phase.objects), cell(phase.subareas), cell(phase.area, "#,##0")] : [null, null, null]),
      cell(fileStem(summary)), cell(exported)]);
  }
  return rows;
}

export const pointKeys = attributeKeys.filter(key => Object.hasOwn(fields.point.properties, key));
export const areaKeys = attributeKeys.filter(key => Object.hasOwn(fields.area.properties, key));
type Sheet = { data: SheetCell[][]; sheet: string; stickyRowsCount: number; columns: { width: number }[] };

/** Sheets for write-excel-file: the re-importable location sheet first, then the overviews. */
export function exportWorkbook(features: Feature[], exported = timestampNow()) {
  if (features.length > 1_048_573) throw new Error("Die maximale Zeilenzahl für eine Excel-Arbeitsmappe wurde überschritten.");
  const sorted = sortFeatures(features);
  const locations = workbookRows(sorted).map((row, index) => row.map(value => value == null ? null :
    ({ value, ...(index <= 2 ? { fontWeight: "bold" as const } : {}) })));
  const widths = (count: number, first = 16) => Array.from({ length: count }, (_, i) => ({ width: i === 0 ? first : 16 }));
  const sheets: Sheet[] = [
    { data: locations, sheet: "Standorte", stickyRowsCount: 3, columns: [{ width: 12 }, { width: 14 }, ...widths(attributeKeys.length - 1), { width: 40 }] },
    { data: measureSheet(sorted, exported), sheet: "Maßnahmen", stickyRowsCount: 1, columns: widths(16, 14) },
  ];
  if (sorted.some(feature => "phase" in feature.properties)) {
    sheets.push({ data: biotopeSheet(sorted), sheet: "Biotopwerte", stickyRowsCount: 2, columns: widths(18, 14) });
  }
  return sheets;
}
