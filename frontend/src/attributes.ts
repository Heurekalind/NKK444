import { biotopeSuggestions, combobox, describe, fieldLabel, infoButton, speciesSuggestions } from "./controls.ts";
import { areaObjects, locationFields, measureKey, measureName, measureOf, nextObjectNumber, nextSubarea, rowTitle } from "./measures.ts";
import { geodesicArea, labelFor, phaseLabels, phases, timestampNow } from "./model.ts";
import { changeAttribute, rowProperties, stringCell } from "./records.ts";
import { button, element } from "./ui.ts";
import { areaKeys, pointKeys } from "./workbook.ts";
import type { Measure, MeasureKind } from "./measures.ts";
import type { Catalogs, Geometry, Issue, Phase } from "./model.ts";
import type { WorkspaceRow } from "./records.ts";

type AttributeControl = HTMLInputElement | HTMLSelectElement;
export const describeFields = (point: boolean) => point ? pointKeys : areaKeys;
const numericKeys = new Set(["nkk_objectnumber", "grant_number", "start_intervention", "diameter", "planting_year", "plant_age", "subarea_number", "area_size"]);
const examples: Record<string, string> = {
  species: "z. B. Quercus robur", diameter: "z. B. 30", planting_year: "z. B. 2025", plant_age: "z. B. 4",
  area_size: "z. B. 250", biotope_code: "z. B. 41.01.01", subarea_number: "z. B. 1",
};
/** Field order per kind: the object number first, wide fields placed so that every row of the grid is filled. */
const fieldOrder: Record<MeasureKind, string[]> = {
  point: ["species", "nkk_objectnumber", "diameter", "planting_year", "plant_age"],
  area: ["nkk_objectnumber", "phase", "subarea_number", "area_size", "biotope_code"],
};
const wideFields: Record<string, string> = { species: "wide", biotope_code: "wide" };
let formId = 0;
/** Phase last used for a new area per measure, so that further subareas of the same phase need fewer clicks. */
const lastPhase = new Map<string, Phase>();

function options(control: HTMLSelectElement, values: readonly (readonly [string, string])[], value: string, blank = "Bitte auswählen") {
  const entries = values.map(([key, title]) => new Option(title, key));
  if (value && !values.some(([key]) => key === value)) entries.push(new Option(`${value} (ungültig)`, value));
  control.replaceChildren(...(blank ? [new Option(blank, "")] : []), ...entries);
  control.value = value;
}

const describeObject = (counts: Map<Phase, number>) => phases.filter(phase => counts.has(phase))
  .map(phase => `${phaseLabels[phase]}: ${counts.get(phase)} ${counts.get(phase) === 1 ? "Teilfläche" : "Teilflächen"}`).join(", ");

/** Existing objects of the measure, offered while typing the object number of a subarea. */
function objectSuggestions(row: WorkspaceRow, rows: () => WorkspaceRow[]) {
  return (query: string) => {
    const digits = query.replace(/\D/g, "").replace(/^0+/, "");
    return areaObjects(rows(), measureOf(row))
      .filter(([object]) => !digits || object.replace(/^0+/, "").startsWith(digits))
      .map(([object, counts]) => ({ value: object, label: `Objekt ${object}${counts.size ? ` – ${describeObject(counts)}` : ""}` }));
  };
}

type FormOptions = {
  row: WorkspaceRow; kind: MeasureKind; catalogs: Catalogs; rows: () => WorkspaceRow[]; isNew: boolean;
  change: (key: string, value: string) => void;
};

/** Inputs for the location level of one measure, plus the automatically filled values. */
function locationForm({ row, kind, catalogs, rows, isNew, change }: FormOptions) {
  const id = `standort-${++formId}`;
  const ident = stringCell(rowProperties(row).intervention_ident);
  const area = element("div", "", "form-area");
  const grid = element("div", "", "fields attribute-fields");
  area.append(grid);
  const controls = new Map<string, { control: AttributeControl; feedback: HTMLElement }>();
  const allowed = locationFields(ident, kind);
  const keys = fieldOrder[kind].filter(key => key === "nkk_objectnumber" || allowed.includes(key));
  for (const key of keys) {
    const name = `${id}-${key}`;
    const container = element("div", "", `field ${wideFields[key] ?? ""}`.trim());
    const control = key === "phase" ? element("select") : element("input");
    control.id = name;
    if (control instanceof HTMLInputElement) {
      if (numericKeys.has(key)) control.inputMode = "numeric";
      if (examples[key]) control.placeholder = examples[key];
      if (key === "nkk_objectnumber") control.maxLength = 5;
    }
    const feedback = element("span", "", "field-feedback");
    feedback.id = `${name}-meldung`;
    feedback.setAttribute("aria-live", "polite");
    control.setAttribute("aria-describedby", feedback.id);
    control.setAttribute("aria-required", "true");
    control.addEventListener(control instanceof HTMLSelectElement ? "change" : "input", () => change(key, control.value));
    // Short numbers are completed to five digits; show the stored form once the user leaves the field.
    if (key === "nkk_objectnumber") control.addEventListener("change", () => { control.value = stringCell(rowProperties(row).nkk_objectnumber); });
    container.append(fieldLabel(key, name, kind));
    if (control instanceof HTMLInputElement && key === "biotope_code") container.append(combobox(control, biotopeSuggestions(catalogs)));
    else if (control instanceof HTMLInputElement && key === "species") container.append(combobox(control, speciesSuggestions(catalogs)));
    else if (control instanceof HTMLInputElement && key === "nkk_objectnumber" && kind === "area") container.append(combobox(control, objectSuggestions(row, rows)));
    else container.append(control);
    container.append(feedback);
    grid.append(container);
    controls.set(key, { control, feedback });
  }

  const automatic = element("dl", "", "auto-values");
  const autoKeys = [...(kind === "area" ? ["biotope_grade"] : []), "merge_id", "timestamp"];
  const outputs = new Map<string, HTMLElement>();
  for (const key of autoKeys) {
    const term = element("dt");
    term.append(element("span", labelFor(key)), infoButton(labelFor(key), describe(key, kind)));
    const value = element("dd");
    outputs.set(key, value);
    automatic.append(term, value);
  }
  const autoBox = element("section", "", "detail-section auto-box");
  autoBox.append(element("h3", "Automatisch ergänzt", "section-title"), automatic);

  return {
    grid: area, autoBox, controls,
    refresh(issues: Issue[], forceKeys: string[] = []) {
      const properties = rowProperties(row);
      for (const [key, { control, feedback }] of controls) {
        const value = stringCell(properties[key]);
        if (control !== document.activeElement || forceKeys.includes(key)) {
          if (control instanceof HTMLSelectElement) options(control, phases.map(phase => [phase, phaseLabels[phase]] as const), value);
          else if (control.value !== value) control.value = value;
        }
        if (key === "nkk_objectnumber" && control instanceof HTMLInputElement) {
          control.placeholder = `z. B. ${nextObjectNumber(rows().filter(item => item !== row), measureOf(row))}`;
        }
        const relevant = issues.filter(issue => issue.field === key);
        const error = relevant.some(issue => !issue.warning);
        control.setAttribute("aria-invalid", String(error));
        const text = relevant.map(issue => issue.message).join(" ");
        if (feedback.textContent !== text) feedback.textContent = text;
        feedback.className = `field-feedback ${error ? "error-text" : "warning-text"}`;
      }
      for (const [key, output] of outputs) {
        const value = stringCell(properties[key]);
        const missing = key === "biotope_grade" ? "folgt aus dem Biotoptyp-Code" : key === "timestamp" && isNew ? "wird beim Übernehmen gesetzt"
          : key === "merge_id" ? "folgt aus der Objektnummer" : "noch unvollständig";
        output.textContent = value ? key === "timestamp" ? displayTime(value) : value : missing;
        output.classList.toggle("pending", !value);
        const problems = issues.filter(issue => issue.field === key && !(isNew && key === "merge_id"));
        output.classList.toggle("error-text", problems.some(issue => !issue.warning));
        output.title = problems.length ? problems.map(issue => issue.message).join(" ") : key === "timestamp" ? value : "";
      }
    },
  };
}

/** Local date and time for display; the stored value stays ISO 8601. */
function displayTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
}

/** The biotope value follows the code, so a missing value is reported where the user can fix it: at the code. */
function relocateDerived(issues: Issue[]): Issue[] {
  const codeProblem = issues.some(issue => issue.field === "biotope_code" && !issue.warning);
  return issues.flatMap(issue => {
    if (issue.field !== "biotope_grade" || !/fehlt/.test(issue.message)) return [issue];
    return codeProblem ? [] : [{ ...issue, field: "biotope_code",
      message: "Bitte wählen Sie einen Biotoptyp-Code aus der Vorschlagsliste (BKompV Anlage 2). Der Biotopwert wird dann automatisch ergänzt." }];
  });
}

function showIssues(list: HTMLElement, issues: Issue[]) {
  list.replaceChildren(...issues.map(issue => element("li", issue.message, issue.warning || issue.incompletePhases ? "warning-text" : "error-text")));
  list.hidden = !issues.length;
}

/** Fills dependent values after a change: subarea numbers follow object and phase until edited by hand. */
function followUp(row: WorkspaceRow, kind: MeasureKind, key: string, rows: WorkspaceRow[], touched: Set<string>) {
  const p = rowProperties(row);
  if (kind === "area" && (key === "nkk_objectnumber" || key === "phase") && !touched.has("subarea_number")) {
    const others = rows.filter(item => item !== row);
    changeAttribute(row, "subarea_number", String(nextSubarea(others, measureOf(row), stringCell(p.nkk_objectnumber), stringCell(p.phase))));
    return ["subarea_number"];
  }
  return [];
}

export type DetailOptions = {
  kind: MeasureKind | undefined; catalogs: Catalogs; rows: () => WorkspaceRow[];
  change: (key: string, value: string) => void; editMeasure: () => void;
};

export function createAttributeDetails(host: HTMLElement, row: WorkspaceRow, { kind, catalogs, rows, change, editMeasure }: DetailOptions) {
  const p = rowProperties(row);
  const measure = measureOf(row);
  const meta = element("div", "", "detail-meta");
  const title = element("p", "", "detail-title");
  const source = element("p", "", "detail-source");
  meta.append(title, source);
  const diagnostics = element("ul", "", "attribute-issues");
  const measureBox = element("section", "", "detail-section measure-summary");
  const facts = element("dl", "", "fact-list");
  for (const [key, value] of [["intervention_ident", measureName(measure.intervention_ident)], ["grant_number", measure.grant_number],
    ["start_intervention", measure.start_intervention]] as const) {
    facts.append(element("dt", labelFor(key)), element("dd", value || "fehlt", value ? "" : "error-text"));
  }
  const measureHead = element("div", "", "section-head");
  measureHead.append(element("h3", "Maßnahme", "section-title"), button("Ändern", editMeasure, "link-button"));
  measureBox.append(measureHead, facts);
  const resolved = kind ?? (Object.hasOwn(p, "phase") ? "area" : "point");
  const form = locationForm({ row, kind: resolved, catalogs, rows, isNew: false, change });
  const location = element("section", "", "detail-section location-section");
  location.append(element("h3", resolved === "point" ? "Baumstandort" : "Teilfläche", "section-title"), form.grid);
  host.replaceChildren(meta, diagnostics, measureBox, location, form.autoBox);
  return (reported: Issue[]) => {
    const issues = relocateDerived(reported);
    title.textContent = rowTitle(row);
    source.textContent = row.source && row.source !== title.textContent ? `Quelle: ${row.source}` : "";
    form.refresh(issues);
    const measureIssues = issues.filter(issue => issue.field && ["intervention_ident", "grant_number", "start_intervention"].includes(issue.field));
    measureBox.classList.toggle("has-error", measureIssues.some(issue => !issue.warning));
    showIssues(diagnostics, issues.filter(issue => !issue.field || (!form.controls.has(issue.field) && issue.field !== "merge_id")));
  };
}

export type NewLocation = {
  row: WorkspaceRow; geometry: Geometry; measure: Measure; kind: MeasureKind; catalogs: Catalogs;
  rows: () => WorkspaceRow[]; validate: () => Issue[]; add: (row: WorkspaceRow) => void; cancel: () => void;
};

/** Dialog for a newly drawn location: only the inputs of the active measure, measure facts are pre-set. */
export function openAttributes(dialog: HTMLDialogElement, { row, geometry, measure, kind, catalogs, rows, validate, add, cancel }: NewLocation) {
  for (const key of ["intervention_ident", "grant_number", "start_intervention"] as const) changeAttribute(row, key, measure[key]);
  if (kind === "area") {
    changeAttribute(row, "phase", lastPhase.get(measureKey(measure)) ?? "pre");
    changeAttribute(row, "subarea_number", String(nextSubarea(rows(), measure, "", stringCell(rowProperties(row).phase))));
    const size = Math.round(geodesicArea(geometry));
    if (size > 0) changeAttribute(row, "area_size", String(size));
  }
  const form = element("form", "", "dialog-form");
  const head = element("header", "", "dialog-head");
  const heading = element("h2", kind === "point" ? "Neuer Baumstandort" : "Neue Teilfläche");
  heading.id = "dialog-title";
  head.append(element("p", `${measureName(measure.intervention_ident)} · Zuschussnummer ${measure.grant_number} · Beginn ${measure.start_intervention}`, "dialog-eyebrow"),
    heading, element("p", kind === "point" ? "Alle Felder sind Pflichtangaben."
      : "Alle Felder sind Pflichtangaben. Die Flächengröße ist aus der Zeichnung vorbelegt und kann angepasst werden.", "dialog-intro"));
  const touched = new Set<string>();
  let submitted = false;
  const diagnostics = element("ul", "", "attribute-issues");
  const status = element("p", "", "attribute-status");
  status.setAttribute("role", "status");
  const attributes = locationForm({ row, kind, catalogs, rows, isNew: true, change: (key, value) => {
    changeAttribute(row, key, value, catalogs);
    touched.add(key);
    refresh(followUp(row, kind, key, rows(), touched));
  } });
  function refresh(forceKeys: string[] = []) {
    const issues = relocateDerived(validate());
    const visible = issues.filter(issue => submitted || (issue.field && touched.has(issue.field)) || issue.warning);
    attributes.refresh(visible, forceKeys);
    showIssues(diagnostics, visible.filter(issue => issue.field !== "merge_id" && (!issue.field || !attributes.controls.has(issue.field))));
    const errors = issues.filter(issue => !issue.warning);
    status.textContent = submitted && errors.length ? "Noch nicht übernommen: Bitte korrigieren Sie die markierten Angaben." : "";
    return errors;
  }
  const body = element("div", "", "dialog-body");
  body.append(diagnostics, attributes.grid, attributes.autoBox);
  const foot = element("footer", "", "dialog-foot");
  const submit = element("button", `${kind === "point" ? "Baumstandort" : "Teilfläche"} übernehmen`, "primary");
  submit.type = "submit";
  foot.append(status, button("Angaben verwerfen", () => {
    dialog.close();
    cancel();
  }), submit);
  form.append(head, body, foot);
  form.addEventListener("submit", event => {
    event.preventDefault();
    submitted = true;
    changeAttribute(row, "timestamp", timestampNow());
    const errors = refresh();
    if (errors.length) {
      const invalid = errors.find(issue => issue.field && attributes.controls.has(issue.field));
      if (invalid?.field) attributes.controls.get(invalid.field)?.control.focus();
      return;
    }
    if (kind === "area") lastPhase.set(measureKey(measure), rowProperties(row).phase as Phase);
    dialog.close();
    add(row);
  });
  dialog.onclose = null;
  dialog.oncancel = event => {
    // Escape must not silently throw away what was typed.
    if (touched.size && !window.confirm("Die eingegebenen Angaben verwerfen?")) {
      event.preventDefault();
      return;
    }
    cancel();
  };
  dialog.replaceChildren(form);
  refresh();
  dialog.showModal();
  [...attributes.controls.values()][0]?.control.focus();
}
