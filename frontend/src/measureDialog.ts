import { fieldLabel } from "./controls.ts";
import { kindNoun, measureKind, measureName, startRange } from "./measures.ts";
import { areaMeasures, interventionLabels, pointMeasures } from "./model.ts";
import { button, element } from "./ui.ts";
import type { Measure } from "./measures.ts";

/** Problems with the measure facts, keyed by field; empty when the measure can be used for new locations. */
export function measureProblems(measure: Measure) {
  const problems: Partial<Record<keyof Measure, string>> = {};
  const kind = measureKind(measure.intervention_ident);
  if (!kind) problems.intervention_ident = "Bitte wählen Sie eine Maßnahme aus der Liste.";
  if (!/^\d{1,8}$/.test(measure.grant_number)) problems.grant_number = "Bitte geben Sie die Zuschussnummer als ganze Zahl mit höchstens acht Ziffern ein, z. B. 125.";
  const { min, max } = startRange(kind);
  const start = Number(measure.start_intervention);
  if (!/^\d{4}$/.test(measure.start_intervention) || start < min || start > max) {
    problems.start_intervention = `Bitte geben Sie das Jahr des Maßnahmenbeginns vierstellig ein (${min} bis ${max}), z. B. 2025.`;
  }
  return problems;
}

type MeasureDialog = {
  measure: Measure; mode: "new" | "edit"; count: number;
  save: (measure: Measure) => void; cancel: () => void;
};

/**
 * Second part of step 1: after choosing a measure, its grant number and start year are entered once.
 * In edit mode the change applies to every location of the measure.
 */
export function openMeasureDialog(dialog: HTMLDialogElement, { measure, mode, count, save, cancel }: MeasureDialog) {
  const kind = measureKind(measure.intervention_ident);
  const noun = kind === "point" ? "Baumstandorte" : "Flächen und Teilflächen";
  const form = element("form", "", "dialog-form");
  const head = element("header", "", "dialog-head");
  const heading = element("h2", mode === "new" ? "Angaben zur Maßnahme" : "Maßnahmenangaben ändern");
  heading.id = "measure-dialog-title";
  const intro = element("p", mode === "new"
    ? `Diese Angaben gelten für alle ${noun} dieser Maßnahme und werden nur einmal abgefragt. Danach ${kind === "point" ? "setzen Sie die Baumstandorte" : "zeichnen Sie die Teilflächen"} auf der Karte.`
    : `Die Änderung gilt für ${count === 1 ? `den erfassten ${kindNoun(kind, 1)}` : `alle ${count} erfassten ${kindNoun(kind)}`} dieser Maßnahme.`, "dialog-intro");
  const grid = element("div", "", "fields two-columns");
  const inputs = new Map<keyof Measure, { control: HTMLInputElement | HTMLSelectElement; feedback: HTMLElement }>();
  const add = (key: keyof Measure, control: HTMLInputElement | HTMLSelectElement) => {
    const container = element("div", "", key === "intervention_ident" ? "field wide" : "field");
    control.id = `massnahme-${key}`;
    control.setAttribute("aria-required", "true");
    const feedback = element("span", "", "field-feedback error-text");
    feedback.id = `${control.id}-meldung`;
    control.setAttribute("aria-describedby", feedback.id);
    container.append(fieldLabel(key, control.id, kind), control, feedback);
    grid.append(container);
    inputs.set(key, { control, feedback });
  };
  if (mode === "edit") {
    const select = element("select");
    const allowed = kind === "point" ? pointMeasures : kind === "area" ? areaMeasures : [...pointMeasures, ...areaMeasures];
    select.append(...allowed.map(code => new Option(interventionLabels[code] ?? code, code)));
    if (!allowed.includes(measure.intervention_ident)) select.prepend(new Option("Bitte auswählen", ""));
    select.value = allowed.includes(measure.intervention_ident) ? measure.intervention_ident : "";
    add("intervention_ident", select);
  }
  for (const key of ["grant_number", "start_intervention"] as const) {
    const input = element("input");
    input.inputMode = "numeric";
    input.value = measure[key];
    input.placeholder = key === "grant_number" ? "z. B. 125" : "z. B. 2025";
    add(key, input);
  }
  let submitted = false;
  const current = (): Measure => ({
    intervention_ident: inputs.get("intervention_ident")?.control.value ?? measure.intervention_ident,
    grant_number: inputs.get("grant_number")!.control.value.trim(),
    start_intervention: inputs.get("start_intervention")!.control.value.trim(),
  });
  const check = () => {
    const problems = measureProblems(current());
    for (const [key, { control, feedback }] of inputs) {
      const message = submitted ? problems[key] ?? "" : "";
      feedback.textContent = message;
      control.setAttribute("aria-invalid", String(Boolean(message)));
    }
    return problems;
  };
  form.addEventListener("input", check);
  const foot = element("footer", "", "dialog-foot");
  const submit = element("button", mode === "new" ? "Weiter zur Standorterfassung" : "Änderung übernehmen", "primary");
  submit.type = "submit";
  foot.append(button("Abbrechen", () => {
    dialog.close();
    cancel();
  }), submit);
  head.append(element("p", measureName(measure.intervention_ident), "dialog-eyebrow"), heading, intro);
  const body = element("div", "", "dialog-body");
  body.append(grid);
  form.append(head, body, foot);
  form.addEventListener("submit", event => {
    event.preventDefault();
    submitted = true;
    const problems = check();
    const first = (Object.keys(problems) as (keyof Measure)[])[0];
    if (first) {
      inputs.get(first)?.control.focus();
      return;
    }
    dialog.close();
    save(current());
  });
  dialog.oncancel = () => cancel();
  dialog.replaceChildren(form);
  dialog.showModal();
  inputs.get("grant_number")?.control.focus();
}
