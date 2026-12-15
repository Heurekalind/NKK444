import Ajv from "ajv";
import addFormats from "ajv-formats";
import Papa from "papaparse";
import core from "../../model/schema/project_core_schema_nkk.json" with { type: "json" };
import featureSchema from "../../model/schema/feature_project_schema_nkk.json" with { type: "json" };
import collectionSchema from "../../model/schema/feature_collection_schema_nkk.json" with { type: "json" };
import type { ErrorObject } from "ajv";

export type Position = [number, number];
export type Geometry =
  | { type: "Point"; coordinates: Position }
  | { type: "LineString"; coordinates: Position[] }
  | { type: "MultiLineString"; coordinates: Position[][] }
  | { type: "Polygon"; coordinates: Position[][] }
  | { type: "MultiPolygon"; coordinates: Position[][][] };
export type Identity = {
  nkk_objectnumber: string;
  grant_number: number;
  intervention_ident: string;
  start_intervention: number;
};
type Common = Identity & { merge_id: string; timestamp: string };
export type PointProperties = Common & { species: string; diameter: number; planting_year?: number; plant_age?: number };
export type AreaProperties = Common & {
  phase: Phase; subarea_number: number; area_size: number; biotope_code: string; biotope_grade: number;
};
export type Feature = { type: "Feature"; id?: string | number; geometry: Geometry; properties: PointProperties | AreaProperties };
export type Collection = { type: "FeatureCollection"; features: Feature[] };
export type Issue = { code: string; source: string; message: string; warning?: boolean; row?: string; field?: string; incompletePhases?: boolean };
export type Candidate = { data: unknown; source: string; row?: string };

export const phases = ["pre", "post", "prog"] as const;
export type Phase = typeof phases[number];
export const phaseLabels = { pre: "Vor Umsetzung", post: "Nach Umsetzung", prog: "Prognose" };
export const interventionLabels: Record<string, string> = {
  B2: "B.2 – Straßenbaumpflanzung", B3EB: "B.3 – Einzelbaumpflanzung", B4: "B.4 – Standortoptimierung von Bestandsbäumen",
  A3: "A.3 – Aufwertung von Grünflächen", B3H: "B.3 – Sträucher und Hecken", C1: "C.1 – Kleine Parkanlagen",
  C2: "C.2 – Naturerfahrungsraum", C: "C.3 – Urbane Waldgärten", C4: "C.4 – Urbane Wälder",
  C5: "C.5 – Renaturierung von Kleingewässern", D2: "D.2 – Entsiegelung",
};
export const fields = core.definitions;
export const pointMeasures: readonly string[] = fields.point.properties.intervention_ident.enum;
export const areaMeasures: readonly string[] = fields.area.properties.intervention_ident.enum;
/** B.4 cares for existing trees, so planting year and age do not apply. */
export const needsPlanting = (measure: unknown) => measure === "B2" || measure === "B3EB";
export const mergeId = (p: Identity) => `${p.grant_number}_${p.intervention_ident}_${p.start_intervention}_${p.nkk_objectnumber}`;
export const collection = (features: Feature[]): Collection => ({ type: "FeatureCollection", features });
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const isArea = (p: Feature["properties"]): p is AreaProperties => "phase" in p;
export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Local time with offset, e.g. 2026-12-15T14:03:22+01:00 (RFC 3339, as required by the schema). */
export function timestampNow(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const zone = `${offset >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${zone}`;
}

export function labelFor(field: string): string {
  const all: Record<string, { title?: string; $ref?: string }> = { ...fields, ...fields.point.properties, ...fields.area.properties };
  const ref = all[field]?.$ref?.split("/").at(-1);
  const definitions: Record<string, { title: string }> = fields;
  return all[field]?.title ?? (ref ? definitions[ref]?.title : undefined) ?? ({
    latitude: "Breitengrad", longitude: "Längengrad", geometry: "Lage (Geometrie)", number_subareas: "Anzahl Teilflächen",
  } as Record<string, string>)[field] ?? field;
}

const ajv = new Ajv({ allErrors: true });
addFormats(ajv);
ajv.addSchema([core, featureSchema]);
const featureValid = ajv.compile<Feature>(featureSchema);
export const collectionValid = ajv.compile<Collection>(collectionSchema);

export type Catalogs = { species: Set<string>; excluded: Set<string>; biotopes: Map<string, number[]> };
export function makeCatalogs(speciesCsv: string, excludedCsv: string, biotopeCsv: string): Catalogs {
  const parse = (input: string, delimiter: string, headers: string[]) => {
    const result = Papa.parse<string[]>(input, { delimiter, skipEmptyLines: "greedy" });
    const header = result.data.shift();
    if (result.errors.length || header?.join("|") !== headers.join("|") ||
        !result.data.length || result.data.some(row => row.length !== headers.length)) {
      throw new Error(`Referenzliste „${headers.join(", ")}“ hat ein ungültiges Format.`);
    }
    return result.data;
  };
  const species = new Set(parse(speciesCsv, ",", ["genus_specificEpithet"]).map(row => row[0]!.trim()));
  const excluded = new Set(parse(excludedCsv, ",", ["excluded_plants"]).map(row => row[0]!.trim().toLowerCase()));
  const biotopes = new Map<string, number[]>();
  for (const [rawCode, rawGrade] of parse(biotopeCsv, ";", ["bitope_code", "biotope_grade"])) {
    const code = rawCode?.trim();
    const grade = Number(rawGrade);
    if (!code || !rawGrade?.trim() || !Number.isInteger(grade) || grade < 0 || grade > 24) {
      throw new Error(`Referenzliste enthält einen ungültigen Biotopwert: ${code}.`);
    }
    const grades = biotopes.get(code) ?? [];
    if (!grades.includes(grade)) grades.push(grade);
    biotopes.set(code, grades);
  }
  return { species, excluded, biotopes };
}

/** The reference grade if the BKompV list assigns exactly one value to the code. */
export const referenceGrade = (catalogs: Catalogs, code: unknown) => {
  const grades = typeof code === "string" ? catalogs.biotopes.get(code.trim()) : undefined;
  return grades?.length === 1 ? grades[0] : undefined;
};

function schemaField(error: ErrorObject): string | undefined {
  if (error.instancePath.startsWith("/geometry")) return "geometry";
  return error.params.missingProperty ?? error.params.additionalProperty ?? error.instancePath.split("/")[2];
}

const examples: Record<string, string> = {
  grant_number: "z. B. 125", start_intervention: "z. B. 2025", diameter: "z. B. 30", planting_year: "z. B. 2025",
  plant_age: "z. B. 4", area_size: "z. B. 250", subarea_number: "z. B. 1",
};

function schemaMessage(error: ErrorObject): string {
  const field = schemaField(error);
  if (error.instancePath.startsWith("/geometry") || field === "geometry") {
    return "Die Lage des Standorts fehlt oder ist ungültig. Zeichnen Sie den Standort neu oder prüfen Sie die Koordinaten (Dezimalgrad, z. B. 52,50178 und 13,40127).";
  }
  const label = field ? `„${labelFor(field)}“` : "Eine Angabe";
  const example = field && examples[field] ? ` (${examples[field]})` : "";
  switch (error.keyword) {
    case "required": return `${label} fehlt. Bitte ergänzen Sie diese Angabe.`;
    case "minLength": return `${label} ist leer. Bitte ergänzen Sie diese Angabe.`;
    case "additionalProperties": return `Das Feld „${field}“ gehört nicht zur NKK444-Vorlage. Entfernen Sie es über „Vorlagenfremde Felder entfernen“ oder in der Datei.`;
    case "type": return error.params.type === "integer"
      ? `${label} muss eine ganze Zahl ohne Komma sein${example}.` : `${label} hat ein ungültiges Format.`;
    case "minimum": return `${label} muss mindestens ${error.params.limit} sein.`;
    case "maximum": return `${label} darf höchstens ${error.params.limit} sein.`;
    case "format": return field === "timestamp" ? "Der Zeitstempel ist ungültig. Er wird beim nächsten Bearbeiten automatisch neu gesetzt." : `${label} hat ein ungültiges Format.`;
    case "enum": {
      const allowed = (error.params.allowedValues as string[] | undefined) ?? [];
      const names = field === "phase" ? allowed.map(value => phaseLabels[value as Phase] ?? value)
        : field === "intervention_ident" ? allowed.map(value => interventionLabels[value] ?? value) : allowed;
      return `${label} passt nicht. Möglich sind: ${names.join(", ")}.`;
    }
    case "pattern":
      if (field === "nkk_objectnumber") return "Die Objektnummer muss aus bis zu fünf Ziffern bestehen, z. B. 00007.";
      if (field === "merge_id") return "Der Flächenbezeichner ist unvollständig. Er wird automatisch gebildet, sobald Maßnahme, Zuschussnummer, Jahr des Maßnahmenbeginns und Objektnummer gültig sind.";
      return `${label} hat ein ungültiges Format.`;
    default: return `${label}: Bitte prüfen Sie Ihre Eingabe entsprechend der Anleitung.`;
  }
}

function signedRingArea(ring: Position[]) {
  const [x0, y0] = ring[0]!;
  return ring.slice(1).reduce((area, [x, y], i) => {
    const [prevX, prevY] = ring[i]!;
    return area + (prevX - x0) * (y - y0) - (x - x0) * (prevY - y0);
  }, 0);
}

function validGeometry(geometry: Geometry): boolean {
  const key = (position: Position) => position.join(",");
  const line = (positions: Position[]) => new Set(positions.map(key)).size >= 2;
  const polygon = (rings: Position[][]) => rings.every(ring =>
    key(ring[0]!) === key(ring.at(-1)!) && new Set(ring.map(key)).size >= 3 && signedRingArea(ring) !== 0);
  switch (geometry.type) {
    case "Point": return true;
    case "LineString": return line(geometry.coordinates);
    case "MultiLineString": return geometry.coordinates.every(line);
    case "Polygon": return polygon(geometry.coordinates);
    case "MultiPolygon": return geometry.coordinates.every(polygon);
  }
}

const geometryValid = ajv.compile<Geometry>({ $ref: "feature_project_schema_nkk.json#/properties/geometry" });
export function drawableGeometry(value: unknown): Geometry | null {
  return geometryValid(value) && validGeometry(value) ? value : null;
}

export function normalizeWinding(geometry: Geometry): Geometry {
  const orient = (rings: Position[][]) => rings.map((ring, i) =>
    (signedRingArea(ring) > 0) === (i === 0) ? ring : [...ring].reverse());
  if (geometry.type === "Polygon") return { ...geometry, coordinates: orient(geometry.coordinates) };
  if (geometry.type === "MultiPolygon") return { ...geometry, coordinates: geometry.coordinates.map(orient) };
  return geometry;
}

/** Spherical polygon area in m² (same approximation as turf.js), 0 for points and lines. */
export function geodesicArea(geometry: Geometry): number {
  const radius = 6378137;
  const rad = (degrees: number) => degrees * Math.PI / 180;
  const ring = (points: Position[]) => {
    const n = points.length;
    if (n <= 2) return 0;
    let total = 0;
    for (let i = 0; i < n; i++) {
      const [lower, middle, upper] = i === n - 2 ? [n - 2, n - 1, 0] : i === n - 1 ? [n - 1, 0, 1] : [i, i + 1, i + 2];
      total += (rad(points[upper]![0]) - rad(points[lower]![0])) * Math.sin(rad(points[middle]![1]));
    }
    return Math.abs(total * radius * radius / 2);
  };
  const polygon = (rings: Position[][]) => rings.reduce((sum, points, i) => i === 0 ? ring(points) : sum - ring(points), 0);
  if (geometry.type === "Polygon") return polygon(geometry.coordinates);
  if (geometry.type === "MultiPolygon") return geometry.coordinates.reduce((sum, rings) => sum + polygon(rings), 0);
  return 0;
}

export function weightedGrade(parts: AreaProperties[]) {
  let total = 0n;
  let weighted = 0n;
  for (const part of parts) {
    const size = BigInt(part.area_size);
    total += size;
    weighted += size * BigInt(part.biotope_grade);
  }
  return { weighted, total, mean: Number(weighted) / Number(total) };
}

function catalogIssues(data: unknown, catalogs: Catalogs, add: (code: string, message: string, warning: boolean, field: string) => void) {
  if (!isRecord(data) || !isRecord(data.geometry) || !isRecord(data.properties)) return;
  const p = data.properties;
  if (data.geometry.type === "Point") {
    if (typeof p.species !== "string" || !p.species.trim()) return;
    if (!catalogs.species.has(p.species)) {
      add("Error_a", `„${p.species}“ ist nicht in der Artenliste. Bitte geben Sie den Gattungs- und Artnamen nach den Bestimmungen der Anleitung ein (z. B. Quercus robur) und achten Sie auf Tippfehler. Wählen Sie am besten einen Vorschlag aus der Liste.`, false, "species");
    }
    if (catalogs.excluded.has(p.species.toLowerCase())) {
      const measure = p.intervention_ident;
      if (measure === "B4") add("Hinweis", `„${p.species}“ steht auf der Liste nicht förderfähiger Gehölze. Bei B.4 (Bestandsbäume) ist das zulässig und wird nur als Hinweis gemeldet.`, true, "species");
      if (measure === "B2" || measure === "B3EB") add("Error_b", `„${p.species}“ steht auf der Liste nicht förderfähiger Gehölze und ist für B.2 und B.3 (Einzelbaum) ausgeschlossen. Bitte erfassen Sie nur förderfähige Gehölze.`, false, "species");
    }
  } else if (typeof p.biotope_code === "string" && p.biotope_code.trim()) {
    const grades = catalogs.biotopes.get(p.biotope_code);
    if (!grades) add("Error_c", `Biotoptyp-Code „${p.biotope_code}“ steht nicht in der Liste der BKompV Anlage 2. Bitte prüfen Sie die Schreibweise (z. B. 41.01.01) und wählen Sie einen Vorschlag aus der Liste.`, false, "biotope_code");
    else if (typeof p.biotope_grade === "number" && Number.isInteger(p.biotope_grade)) {
      if (!grades.includes(p.biotope_grade)) add("Error_c", `Biotopwert ${p.biotope_grade} passt nicht zu Code „${p.biotope_code}“. Laut BKompV Anlage 2 gilt ${grades.join(" oder ")}.`, false, "biotope_grade");
      else if (grades.length > 1) add("Hinweis", `Für „${p.biotope_code}“ sind mehrere Biotopwerte hinterlegt (${grades.join(", ")}). Bitte prüfen Sie den gewählten Wert ${p.biotope_grade}.`, true, "biotope_grade");
    }
  }
}

/** Object numbers per measure should run 1, 2, 3, … without gaps. */
function numberingIssues(features: Feature[]): Issue[] {
  const measures = new Map<string, Set<number>>();
  for (const { properties: p } of features) {
    const key = `${p.grant_number}_${p.intervention_ident}_${p.start_intervention}`;
    const numbers = measures.get(key) ?? new Set<number>();
    numbers.add(Number(p.nkk_objectnumber));
    measures.set(key, numbers);
  }
  return [...measures].flatMap(([key, numbers]) => {
    const missing: string[] = [];
    for (let n = 1; n < Math.max(...numbers); n++) if (!numbers.has(n)) missing.push(String(n).padStart(5, "0"));
    if (!missing.length) return [];
    const list = missing.length > 5 ? `${missing.slice(0, 5).join(", ")} und ${missing.length - 5} weitere` : missing.join(", ");
    return [{ code: "Hinweis", source: `Maßnahme ${key}`, warning: true,
      message: `Die Objektnummern sind nicht fortlaufend (es fehlen ${list}). Bitte vergeben Sie die Objektnummern lückenlos ab 00001.` }];
  });
}

export function validate(candidates: Candidate[], catalogs: Catalogs, { allowIncompletePhases = false, numbering = true } = {}): { features: Feature[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const features: Feature[] = [];
  type Report = { parts: AreaProperties[]; numbers: Set<number> };
  const points = new Set<string>();
  const areas = new Map<string, { reports: Map<Phase, Report>; rows: Candidate[] }>();
  const add = (code: string, candidate: Pick<Candidate, "row" | "source">, message: string, warning = false, field?: string,
    incompletePhases?: boolean) => issues.push({ code, row: candidate.row, source: candidate.source, message, warning, field, incompletePhases });
  if (!candidates.length) add("Error_c", { source: "Datensatz" }, "Es wurden noch keine Standorte erfasst.");

  for (const candidate of candidates) {
    const { data } = candidate;
    const checkCatalogs = () => catalogIssues(data, catalogs, (code, message, warning, field) => add(code, candidate, message, warning, field));
    if (!featureValid(data)) {
      const seen = new Set<string>();
      for (const error of featureValid.errors ?? []) {
        if (error.keyword === "if") continue;
        const message = schemaMessage(error);
        if (seen.has(message)) continue;
        seen.add(message);
        add("Error_c", candidate, message, false, schemaField(error));
      }
      checkCatalogs();
      continue;
    }
    if (!validGeometry(data.geometry)) {
      add("Error_c", candidate, "Die gezeichnete Form ist ungültig: Eine Fläche braucht mindestens drei verschiedene Eckpunkte und muss geschlossen sein. Bitte zeichnen Sie sie neu.", false, "geometry");
      continue;
    }
    features.push(data);
    const p = data.properties;
    if (p.merge_id !== mergeId(p)) add("Error_c", candidate, `Der Flächenbezeichner passt nicht zu den Angaben (erwartet: ${mergeId(p)}).`, false, "merge_id");

    if (!isArea(p)) {
      if (points.has(p.merge_id)) add("Error_c", candidate, `Die Objektnummer ${p.nkk_objectnumber} ist in dieser Maßnahme mehrfach vergeben. Jeder Baumstandort braucht eine eigene Nummer – bitte wählen Sie eine noch freie Nummer.`, false, "nkk_objectnumber");
      points.add(p.merge_id);
      checkCatalogs();
      continue;
    }

    checkCatalogs();
    const group = areas.get(p.merge_id) ?? { reports: new Map<Phase, Report>(), rows: [] };
    const report = group.reports.get(p.phase) ?? { parts: [], numbers: new Set<number>() };
    if (report.numbers.has(p.subarea_number)) add("Error_c", candidate, `Teilfläche ${p.subarea_number} gibt es für Objekt ${p.nkk_objectnumber} in der Phase „${phaseLabels[p.phase]}“ bereits. Bitte vergeben Sie eine andere Teilflächennummer.`, false, "subarea_number");
    report.numbers.add(p.subarea_number);
    report.parts.push(p);
    group.reports.set(p.phase, report);
    group.rows.push(candidate);
    areas.set(p.merge_id, group);
  }

  for (const [id, { reports, rows }] of areas) {
    const groupIssue = (message: string, incompletePhases = false) => {
      const warning = incompletePhases && allowIncompletePhases;
      const editable = rows.filter(row => row.row !== undefined);
      for (const row of editable.length ? editable : [{ source: id }]) add(warning ? "Hinweis" : "Error_c", row, message, warning, undefined, incompletePhases);
    };
    const missing = phases.filter(phase => !reports.has(phase));
    if (missing.length) {
      groupIssue(`Für dieses Objekt fehlen noch Berichtsphasen: ${missing.map(phase => phaseLabels[phase]).join(", ")}. Ergänzen Sie diese vor dem Export, z. B. über „In andere Berichtsphase kopieren“.`, true);
      continue;
    }
    const [pre, post, prog] = phases.map(phase => weightedGrade(reports.get(phase)!.parts)) as
      [ReturnType<typeof weightedGrade>, ReturnType<typeof weightedGrade>, ReturnType<typeof weightedGrade>];
    if (pre.weighted * post.total >= post.weighted * pre.total || post.weighted * prog.total >= prog.weighted * post.total) {
      const format = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 4 });
      groupIssue(`Der flächengewichtete Biotopwert muss von Phase zu Phase steigen (vor Umsetzung < nach Umsetzung < Prognose). Aktuell: ${[pre, post, prog].map(p => format.format(p.mean)).join(" / ")}.`);
    }
  }
  if (numbering) issues.push(...numberingIssues(features));
  // The biotope value is derived from the code: while the code is missing or unknown, only the code is reported.
  const badCode = new Set(issues.filter(issue => issue.field === "biotope_code" && !issue.warning).map(issue => issue.row ?? issue.source));
  return { features, issues: issues.filter(issue => issue.field !== "biotope_grade" || !badCode.has(issue.row ?? issue.source)) };
}

export function validateNewLocation(draft: Candidate & { row: string }, existing: Candidate[], catalogs: Catalogs) {
  const id = (data: unknown) => isRecord(data) && isRecord(data.properties) ? data.properties.merge_id : undefined;
  const merge = id(draft.data);
  const related = typeof merge === "string" && merge ? existing.filter(candidate => id(candidate.data) === merge) : [];
  const issues = validate([...related, draft], catalogs, { allowIncompletePhases: true, numbering: false }).issues.filter(issue => issue.row === draft.row);
  return [...issues, ...objectNumberHints(draft, existing, issues)];
}

/**
 * Checks the typed object number against the measure right away, before the rest of the draft is complete:
 * a tree number may be used only once, and numbers should continue the sequence without gaps.
 */
function objectNumberHints(draft: Candidate & { row: string }, existing: Candidate[], issues: Issue[]): Issue[] {
  const props = (candidate: Candidate) => isRecord(candidate.data) && isRecord(candidate.data.properties) ? candidate.data.properties : {};
  const p = props(draft);
  if (typeof p.nkk_objectnumber !== "string" || !/^\d{5}$/.test(p.nkk_objectnumber)) return [];
  const number = Number(p.nkk_objectnumber);
  const keys = ["grant_number", "intervention_ident", "start_intervention"];
  const used = existing.filter(candidate => candidate !== draft && keys.every(key => String(props(candidate)[key] ?? "") === String(p[key] ?? "")))
    .map(candidate => Number(props(candidate).nkk_objectnumber)).filter(Number.isInteger);
  const issue = (message: string, warning: boolean): Issue =>
    ({ code: warning ? "Hinweis" : "Error_c", row: draft.row, source: draft.source, field: "nkk_objectnumber", message, warning });
  if (pointMeasures.includes(String(p.intervention_ident)) && used.includes(number)) {
    return issues.some(item => item.field === "nkk_objectnumber" && !item.warning) ? []
      : [issue(`Die Objektnummer ${p.nkk_objectnumber} ist in dieser Maßnahme bereits vergeben. Jeder Baumstandort braucht eine eigene Nummer – bitte wählen Sie eine noch freie Nummer.`, false)];
  }
  const next = Math.max(0, ...used) + 1;
  return !used.includes(number) && number > next
    ? [issue(`Die Objektnummern sollen fortlaufend sein. Die nächste freie Nummer ist ${String(next).padStart(5, "0")}.`, true)] : [];
}
