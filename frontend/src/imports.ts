import { readGeoJson } from "./geojson.ts";
import { errorText, isRecord, labelFor, mergeId, needsPlanting, phaseLabels, referenceGrade, timestampNow } from "./model.ts";
import type { Candidate, Catalogs, Identity, Issue, Phase } from "./model.ts";

type ImportResult = { candidates: Candidate[]; issues: Issue[] };
type Row = Record<string, unknown>;
const identityColumns = ["nkk_objectnumber", "grant_number", "intervention_ident", "start_intervention"];
const pointInputs = ["species", "diameter", "planting_year", "plant_age", "latitude", "longitude"];
// Current template: column D holds a report date, which is no longer collected; older templates had the start year there.
export const pointHeaders = ["nkk_objectnumber", "grant_number", "intervention_ident", "report_date", ...pointInputs, "merge_id"];
const legacyPointHeaders = [...identityColumns, ...pointInputs, "merge_id"];
const filled = (value: unknown) => value != null && (typeof value !== "string" || value.trim() !== "");
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
/** Codes such as 41.01 may arrive as numbers from GIS attribute tables. */
const codeText = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? String(value) : text(value);
export const numeric = (value: unknown) => typeof value === "number" ? value :
  /^[+-]?\d+(?:[.,]\d+)?$/.test(text(value)) ? Number(text(value).replace(",", ".")) : NaN;
export const objectNumber = (value: unknown) => {
  const number = typeof value === "number" ? String(value) : text(value);
  return /^\d{1,5}$/.test(number) ? number.padStart(5, "0") : number;
};
const identity = (row: Row, start?: unknown): Identity => ({
  nkk_objectnumber: objectNumber(row.nkk_objectnumber),
  grant_number: numeric(row.grant_number),
  intervention_ident: text(row.intervention_ident),
  start_intervention: numeric(filled(row.start_intervention) ? row.start_intervention : start),
});
const startMissing = "Das Jahr des Maßnahmenbeginns fehlt. Die aktuelle Vorlage enthält diese Spalte nicht – bitte tragen Sie das Jahr im Importformular ein.";
const templateMismatch = (template: string, detail: string) =>
  `Die Datei passt nicht zur ${template}. ${detail} Bitte laden Sie die aktuelle Vorlage in der Anleitung herunter und übertragen Sie Ihre Daten, ohne Spalten umzubenennen, zu verschieben oder zu löschen.`;

export function readPointRows(rows: readonly (readonly unknown[])[], fileName: string, start?: unknown): ImportResult {
  const candidates: Candidate[] = [];
  const issues: Issue[] = [];
  const keys = rows[5];
  const headers = [pointHeaders, legacyPointHeaders].find(headers =>
    keys && headers.every((key, index) => keys[index] === key) && !keys.slice(headers.length).some(filled));
  if (!headers) {
    return { candidates, issues: [{ code: "Error_d", source: fileName, message: templateMismatch("Punktvorlage", "In Zeile 6 stehen nicht die erwarteten Spaltennamen.") }] };
  }
  rows.slice(7).forEach((cells, index) => {
    const source = `${fileName}, Zeile ${index + 8}`;
    if (cells.slice(headers.length).some(filled)) {
      issues.push({ code: "Error_d", source, message: "In dieser Zeile stehen Angaben rechts außerhalb der Vorlagenspalten. Bitte verschieben oder löschen Sie diese." });
    }
    if (!cells.slice(0, headers.length - 1).some(filled)) return;
    const row = Object.fromEntries(headers.map((key, position) => [key, cells[position]]));
    const id = identity(row, start);
    if (!Number.isFinite(id.start_intervention)) issues.push({ code: "Error_c", source, message: startMissing });
    const optional = Object.fromEntries((["planting_year", "plant_age"] as const)
      .filter(key => filled(row[key]) || needsPlanting(id.intervention_ident)).map(key => [key, numeric(row[key])]));
    candidates.push({ source, data: {
      type: "Feature",
      geometry: { type: "Point", coordinates: [numeric(row.longitude), numeric(row.latitude)] },
      properties: { ...id, merge_id: mergeId(id), species: text(row.species), diameter: numeric(row.diameter), ...optional },
    } });
  });
  return { candidates, issues };
}

export function readCanonical(input: unknown, fileName: string): ImportResult {
  const { features, convertGeometry } = readGeoJson(input);
  if (isRecord(input) && input.type === "FeatureCollection" && Object.keys(input).some(key => !["type", "features", "crs"].includes(key))) {
    throw new Error("Die GeoJSON-Datei enthält unbekannte Angaben auf oberster Ebene. Erwartet werden nur „type“, „features“ und bei EPSG:25832 „crs“.");
  }
  const result: ImportResult = { candidates: [], issues: [] };
  features.forEach((value, i) => {
    const source = `${fileName}, Objekt ${i + 1}`;
    try {
      const data = isRecord(value) ? { ...value, geometry: convertGeometry(value.geometry) } : value;
      result.candidates.push({ source, data });
    } catch (error) {
      // An invalid projected geometry is not displayable, but its attributes can still be repaired.
      const geometry = isRecord(value) && isRecord(value.geometry)
        ? { type: value.geometry.type, coordinates: [] } : null;
      result.candidates.push({ source, data: isRecord(value) ? { ...value, geometry } : value });
      result.issues.push({ code: "Hinweis", source, message: `Die Lage konnte nicht übernommen werden (${errorText(error)}). Bitte zeichnen Sie den Standort neu.`, warning: true });
    }
  });
  return result;
}

function areaColumns(phase: Phase) {
  const count = phase === "pre" ? "number_subareas" : `number_subareas_${phase}`;
  const mean = phase === "prog" ? ["mean_grade_post", "mean_grade_prog"] : [`mean_grade_${phase}`];
  const slots = Array.from({ length: 6 }, (_, index) => {
    const n = index + 1;
    const grade = phase === "post" && n === 1 ? ["biotope_grade1", "biotope_grade_post1"] : [`biotope_grade_${phase}${n}`];
    return { area: `area_size_${phase}${n}`, code: `biotope_code_${phase}${n}`, grade };
  });
  return { count, mean, slots };
}

function onePresent(row: Row, columns: string[]) {
  const keys = columns.filter(key => Object.hasOwn(row, key));
  if (keys.length !== 1) throw new Error(`Die Spalte ${columns.join(" bzw. ")} fehlt oder ist doppelt vorhanden.`);
  return keys[0]!;
}

function splitGeometry(value: unknown, count: number): unknown[] {
  if (count === 1) return [value];
  if (!isRecord(value) || !Array.isArray(value.coordinates) || value.coordinates.length !== count ||
      (value.type !== "MultiPolygon" && value.type !== "MultiLineString")) {
    throw new Error(`Laut Spalte „Anzahl Teilflächen“ gibt es ${count} Teilflächen, die Geometrien stimmen damit aber nicht überein. Ordnen Sie jede Teilfläche über das Attribut „subarea_number“ zu oder speichern Sie die Teilflächen in dieser Reihenfolge als Multipolygon.`);
  }
  const type = value.type === "MultiPolygon" ? "Polygon" : "LineString";
  return value.coordinates.map(coordinates => ({ type, coordinates }));
}

export function readAreaPhase(input: unknown, phase: Phase, fileName: string, catalogs: Catalogs, start?: unknown): ImportResult {
  const { features, convertGeometry } = readGeoJson(input);
  const columns = areaColumns(phase);
  const result: ImportResult = { candidates: [], issues: [] };
  const groups = new Map<string, { count: number; indices: Set<number> }>();
  const issue = (source: string, message: string, code = "Error_c") => result.issues.push({ source, code, message });

  features.forEach((feature, index) => {
    const source = `${fileName}, Objekt ${index + 1}`;
    if (!isRecord(feature) || feature.type !== "Feature" || !isRecord(feature.properties)) {
      issue(source, "Dieses Objekt ist kein GeoJSON-Feature mit Attributen.", "Error_d");
      return;
    }
    const row = feature.properties;
    let slotGrades: string[];
    try {
      onePresent(row, columns.mean);
      slotGrades = columns.slots.map(slot => onePresent(row, slot.grade));
      const required = [...identityColumns.filter(key => key !== "start_intervention"), columns.count, "merge_id", "mean_calculation",
        ...columns.slots.flatMap(slot => [slot.area, slot.code])];
      const missing = required.filter(key => !Object.hasOwn(row, key));
      if (missing.length) throw new Error(`Es fehlen die Spalten ${missing.join(", ")}.`);
    } catch (error) {
      issue(source, templateMismatch(`Vorlage „${phaseLabels[phase]}“`, errorText(error)), "Error_d");
      return;
    }

    try {
      const count = numeric(row[columns.count]);
      if (!Number.isInteger(count) || count < 1 || count > 6) throw new Error(`„${labelFor("number_subareas")}“ muss eine ganze Zahl von 1 bis 6 sein.`);
      const id = identity(row, start);
      if (!Number.isFinite(id.start_intervention)) throw new Error(startMissing);
      // The identifier is derived; template versions differ in how they build it, so it is recomputed here.
      const canonical = mergeId(id);
      const properties = columns.slots.flatMap((slot, i) => {
        const gradeValue = row[slotGrades[i]!];
        const areaValue = row[slot.area];
        const code = codeText(row[slot.code]);
        if (i >= count) {
          if ([gradeValue, areaValue, row[slot.code]].some(filled)) throw new Error(`Für Teilfläche ${i + 1} sind Angaben eingetragen, laut „Anzahl Teilflächen“ gibt es aber nur ${count}.`);
          return [];
        }
        const grade = filled(gradeValue) ? numeric(gradeValue) : referenceGrade(catalogs, code);
        return [{ ...id, merge_id: canonical, phase, subarea_number: i + 1, area_size: numeric(areaValue), biotope_code: code,
          ...(grade === undefined ? {} : { biotope_grade: grade }) }];
      });
      const geometry = convertGeometry(feature.geometry);
      const explicit = filled(row.subarea_number);
      const subarea = numeric(row.subarea_number);
      if (explicit && (!Number.isInteger(subarea) || subarea < 1 || subarea > count)) {
        throw new Error(`Die Teilflächennummer muss zwischen 1 und ${count} liegen.`);
      }
      const selected = explicit ? [properties[subarea - 1]!] : properties;
      const geometries = explicit ? [geometry] : splitGeometry(geometry, count);
      const group = groups.get(canonical) ?? { count, indices: new Set<number>() };
      if (group.count !== count) throw new Error("Für dasselbe Objekt ist in verschiedenen Zeilen eine unterschiedliche Anzahl Teilflächen angegeben.");
      groups.set(canonical, group);
      selected.forEach((p, i) => {
        group.indices.add(p.subarea_number);
        result.candidates.push({ source: `${source}, Teilfläche ${p.subarea_number}`, data: {
          type: "Feature", properties: p, geometry: geometries[i],
        } });
      });
    } catch (error) {
      issue(source, errorText(error));
    }
  });
  for (const [id, { count, indices }] of groups) {
    if (count !== indices.size) issue(`${fileName}, ${id}`, `Es sind ${count} Teilflächen angegeben, aber nur ${indices.size} Geometrien zugeordnet. Bitte ergänzen Sie die fehlenden Teilflächen in der GIS-Datei.`);
  }
  return result;
}

/**
 * Brings imported rows in line with the current model: automatic fields are filled, the report date of earlier
 * versions is dropped and biotope values are compared with BKompV Anlage 2. Corrections are reported as notes.
 */
export function prepareImported<T extends Candidate>(rows: T[], catalogs: Catalogs, now = timestampNow()): Issue[] {
  const issues: Issue[] = [];
  for (const row of rows) {
    if (!isRecord(row.data) || !isRecord(row.data.properties)) continue;
    const p = { ...row.data.properties };
    delete p.report_date;
    if (!filled(p.timestamp)) p.timestamp = now;
    if (typeof p.nkk_objectnumber === "number") p.nkk_objectnumber = objectNumber(p.nkk_objectnumber);
    if (typeof p.biotope_code === "number") p.biotope_code = codeText(p.biotope_code);
    if (typeof p.biotope_code === "string") {
      p.biotope_code = p.biotope_code.trim();
      const expected = referenceGrade(catalogs, p.biotope_code);
      if (expected !== undefined && p.biotope_grade !== expected) {
        if (filled(p.biotope_grade) && Number(p.biotope_grade) !== expected) {
          issues.push({ code: "Hinweis", source: row.source, row: row.row, warning: true, field: "biotope_grade",
            message: `Biotopwert ${String(p.biotope_grade)} wurde für Code „${p.biotope_code}“ durch den Wert ${expected} aus der BKompV Anlage 2 ersetzt.` });
        }
        p.biotope_grade = expected;
      }
      // Without a listed code there is no reference value; the code itself is reported by the check.
      if (!catalogs.biotopes.has(String(p.biotope_code))) delete p.biotope_grade;
    }
    if (identityColumns.every(key => filled(p[key]))) {
      p.merge_id = mergeId({ nkk_objectnumber: String(p.nkk_objectnumber), grant_number: Number(p.grant_number),
        intervention_ident: String(p.intervention_ident), start_intervention: Number(p.start_intervention) });
    }
    row.data = { ...row.data, properties: p };
  }
  return issues;
}
