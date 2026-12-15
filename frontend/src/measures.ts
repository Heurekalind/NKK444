import { areaMeasures, fields, interventionLabels, isArea, needsPlanting, phaseLabels, phases, pointMeasures, timestampNow, weightedGrade } from "./model.ts";
import { isPhase, rowProperties, stringCell } from "./records.ts";
import type { AreaProperties, Candidate, Feature, Phase } from "./model.ts";

/** The facts that are the same for every location of a measure; entered once in the measure dialog. */
export type Measure = { intervention_ident: string; grant_number: string; start_intervention: string };
export type MeasureKind = "point" | "area";
export const measureFields = ["intervention_ident", "grant_number", "start_intervention"] as const;

export const measureKind = (ident: string): MeasureKind | undefined =>
  pointMeasures.includes(ident) ? "point" : areaMeasures.includes(ident) ? "area" : undefined;
/** Trees are captured as points, all other measures as areas. */
export const drawTypeFor = (kind: MeasureKind) => kind === "point" ? "Point" as const : "Polygon" as const;
export const kindNoun = (kind: MeasureKind | undefined, count = 2) => kind === "point"
  ? count === 1 ? "Baumstandort" : "Baumstandorte" : count === 1 ? "Teilfläche" : "Teilflächen";

/** Location-level inputs for a measure, in form order. Object numbers are handled separately. */
export function locationFields(ident: string, kind: MeasureKind) {
  if (kind === "area") return ["phase", "subarea_number", "area_size", "biotope_code"];
  return needsPlanting(ident) || !pointMeasures.includes(ident) ? ["species", "diameter", "planting_year", "plant_age"] : ["species", "diameter"];
}

export function startRange(kind: MeasureKind | undefined) {
  const rule = kind === "area" ? fields.area.properties.start_intervention : fields.point.properties.start_intervention;
  return { min: rule.minimum, max: rule.maximum };
}

export const measureOf = (row: Candidate): Measure => {
  const p = rowProperties(row);
  return { intervention_ident: stringCell(p.intervention_ident), grant_number: stringCell(p.grant_number), start_intervention: stringCell(p.start_intervention) };
};
export const measureKey = (measure: Measure) => `${measure.grant_number}_${measure.intervention_ident}_${measure.start_intervention}`;
export const sameMeasure = (row: Candidate, measure: Measure) => measureKey(measureOf(row)) === measureKey(measure);
export const measureName = (ident: string) => interventionLabels[ident] ?? (ident ? `Maßnahme „${ident}“ (unbekannt)` : "Maßnahme fehlt");
export function measureTitle(measure: Measure) {
  return `${measureName(measure.intervention_ident)} · Zuschussnr. ${measure.grant_number || "fehlt"} · Beginn ${measure.start_intervention || "fehlt"}`;
}

export function measureGroups<T extends Candidate>(rows: T[]) {
  const groups = new Map<string, { measure: Measure; rows: T[] }>();
  for (const row of rows) {
    const measure = measureOf(row);
    const key = measureKey(measure);
    const group = groups.get(key) ?? { measure, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return groups;
}

const objectValue = (row: Candidate) => stringCell(rowProperties(row).nkk_objectnumber);
const formatNumber = (value: number) => String(value).padStart(5, "0");

export function nextObjectNumber(rows: Candidate[], measure: Measure) {
  const numbers = rows.filter(row => sameMeasure(row, measure)).map(row => Number(objectValue(row))).filter(Number.isInteger);
  return formatNumber(Math.max(0, ...numbers) + 1);
}

/** Area objects of a measure with their subarea count per phase, sorted by number. */
export function areaObjects(rows: Candidate[], measure: Measure) {
  const objects = new Map<string, Map<Phase, number>>();
  for (const row of rows) {
    const p = rowProperties(row);
    if (!sameMeasure(row, measure) || !objectValue(row)) continue;
    const counts = objects.get(objectValue(row)) ?? new Map<Phase, number>();
    if (isPhase(p.phase)) counts.set(p.phase, (counts.get(p.phase) ?? 0) + 1);
    objects.set(objectValue(row), counts);
  }
  return [...objects].sort(([a], [b]) => a.localeCompare(b, "de", { numeric: true }));
}

export function nextSubarea(rows: Candidate[], measure: Measure, object: string, phase: string) {
  const used = rows.filter(row => sameMeasure(row, measure) && objectValue(row) === object && rowProperties(row).phase === phase)
    .map(row => Number(rowProperties(row).subarea_number)).filter(Number.isInteger);
  let next = 1;
  while (used.includes(next)) next++;
  return next;
}

/**
 * Copies area rows into another reporting phase, for areas whose outline stays the same.
 * Subarea numbers are kept where free in the target phase.
 */
export function copyToPhase(sources: Candidate[], all: Candidate[], target: Phase) {
  const taken = new Map<string, Set<number>>();
  const used = (object: string) => {
    if (!taken.has(object)) {
      taken.set(object, new Set(all.filter(row => objectValue(row) === object && rowProperties(row).phase === target &&
        sameMeasure(row, measureOf(sources[0]!))).map(row => Number(rowProperties(row).subarea_number))));
    }
    return taken.get(object)!;
  };
  return sources.map(source => {
    const p = rowProperties(source);
    const numbers = used(objectValue(source));
    let subarea = Number(p.subarea_number);
    if (!Number.isInteger(subarea) || subarea < 1 || numbers.has(subarea)) {
      subarea = 1;
      while (numbers.has(subarea)) subarea++;
    }
    numbers.add(subarea);
    const data = structuredClone(source.data) as { properties: Record<string, unknown> };
    data.properties = { ...data.properties, phase: target, subarea_number: subarea, timestamp: timestampNow() };
    return { data, source: `Kopie von ${source.source}` };
  });
}

export function rowTitle(row: Candidate) {
  const p = rowProperties(row);
  const object = stringCell(p.nkk_objectnumber);
  if (!object) return row.source;
  return isPhase(p.phase) || p.subarea_number !== undefined
    ? `Objekt ${object} · Teilfläche ${stringCell(p.subarea_number) || "–"}` : `Objekt ${object}`;
}

export function rowDescription(row: Candidate) {
  const p = rowProperties(row);
  if (isPhase(p.phase)) return [phaseLabels[p.phase], stringCell(p.biotope_code), p.area_size ? `${stringCell(p.area_size)} m²` : ""].filter(Boolean).join(" · ");
  return stringCell(p.species);
}

const phaseOrder = (value: unknown) => isPhase(value) ? phases.indexOf(value) : phases.length;
export function compareRows(a: Candidate, b: Candidate) {
  const pa = rowProperties(a);
  const pb = rowProperties(b);
  return measureKey(measureOf(a)).localeCompare(measureKey(measureOf(b)), "de", { numeric: true }) ||
    objectValue(a).localeCompare(objectValue(b), "de", { numeric: true }) ||
    phaseOrder(pa.phase) - phaseOrder(pb.phase) ||
    Number(pa.subarea_number ?? 0) - Number(pb.subarea_number ?? 0);
}

export const sortFeatures = (features: Feature[]) => [...features].sort((a, b) => compareRows({ data: a, source: "" }, { data: b, source: "" }));

export type MeasureSummary = {
  measure: Measure; kind: MeasureKind; features: Feature[]; points: number; objects: string[];
  phases: { phase: Phase; objects: number; subareas: number; area: number }[];
  means: { object: string; mergeId: string; values: Map<Phase, { parts: number; area: number; weighted: number; mean: number }> }[];
};

/** Counts per measure (and per phase for areas), as listed in the email and the Excel overview. */
export function summarize(features: Feature[]): MeasureSummary[] {
  const groups = measureGroups(sortFeatures(features).map(data => ({ data, source: "" })));
  return [...groups.values()].map(({ measure, rows }) => {
    const items = rows.map(row => row.data as Feature);
    const areas = items.map(item => item.properties).filter(isArea);
    const kind: MeasureKind = areas.length ? "area" : "point";
    const objects = [...new Set(items.map(item => item.properties.nkk_objectnumber))];
    const byObject = new Map<string, Map<Phase, AreaProperties[]>>();
    for (const p of areas) {
      const parts = byObject.get(p.nkk_objectnumber) ?? new Map<Phase, AreaProperties[]>();
      parts.set(p.phase, [...(parts.get(p.phase) ?? []), p]);
      byObject.set(p.nkk_objectnumber, parts);
    }
    return {
      measure, kind, features: items, objects, points: items.length - areas.length,
      phases: phases.map(phase => {
        const parts = areas.filter(p => p.phase === phase);
        return { phase, objects: new Set(parts.map(p => p.nkk_objectnumber)).size, subareas: parts.length, area: parts.reduce((sum, p) => sum + p.area_size, 0) };
      }),
      means: [...byObject].map(([object, parts]) => ({
        object, mergeId: [...parts.values()][0]![0]!.merge_id,
        values: new Map([...parts].map(([phase, list]) => {
          const grade = weightedGrade(list);
          return [phase, { parts: list.length, area: Number(grade.total), weighted: Number(grade.weighted), mean: grade.mean }];
        })),
      })),
    };
  });
}

/** File name stem: merge ID (object range if several) and export date, e.g. 125_B2_2025_00001-00012_20261215. */
export function fileStem(summary: Pick<MeasureSummary, "measure" | "objects">, date = new Date()) {
  const stamp = timestampNow(date).slice(0, 10).replaceAll("-", "");
  const sorted = [...summary.objects].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
  const objects = sorted.length > 1 ? `${sorted[0]}-${sorted.at(-1)}` : sorted[0] ?? "";
  return [measureKey(summary.measure), objects, stamp].filter(Boolean).join("_");
}

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** Name for files that cover the whole workspace: the single measure's stem, otherwise the grant numbers. */
export function workspaceStem(summaries: MeasureSummary[], date = new Date()) {
  if (summaries.length === 1) return fileStem(summaries[0]!, date);
  const grants = [...new Set(summaries.map(summary => summary.measure.grant_number))].join("-");
  return `${grants}_NKK444_${timestampNow(date).slice(0, 10).replaceAll("-", "")}`;
}

/** Counts per grant and measure (trees) or per grant, measure and reporting phase (areas). */
export function emailSummary(summaries: MeasureSummary[]) {
  return summaries.map(({ measure, kind, points, phases }) => {
    const head = `- Zuschussnummer ${measure.grant_number} · ${measureName(measure.intervention_ident)} (Maßnahmenbeginn ${measure.start_intervention})`;
    if (kind === "point") return `${head}: ${count(points, "Baumstandort", "Baumstandorte")}`;
    return [head, ...phases.map(phase => `  - ${phaseLabels[phase.phase]}: ${count(phase.objects, "Fläche", "Flächen")} mit ${count(phase.subareas, "Teilfläche", "Teilflächen")}`)].join("\n");
  }).join("\n");
}
