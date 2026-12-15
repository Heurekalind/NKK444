import Papa from "papaparse";
import descriptionsCsv from "../../input_desctriptions.csv?raw";
import { fields, labelFor } from "./model.ts";
import { element } from "./ui.ts";
import type { Catalogs } from "./model.ts";

let controlId = 0;
const nextId = (prefix: string) => `${prefix}-${++controlId}`;

const provided = new Map(Papa.parse<string[]>(descriptionsCsv.replace(/^﻿/, ""), { delimiter: ";", skipEmptyLines: "greedy" })
  .data.slice(1).map(([key, text]) => [key?.trim() ?? "", text?.trim() ?? ""]));

const extra: Record<string, string> = {
  nkk_objectnumber: "Tragen Sie die Objektnummer selbst ein, je Maßnahme fortlaufend ab 00001. Kurze Eingaben wie 7 werden zu 00007 ergänzt. Bei Bäumen darf jede Nummer nur einmal vorkommen; bei Flächen bilden alle Teilflächen und Berichtsphasen mit derselben Nummer ein Objekt.",
  start_intervention: "Jahr, in dem die Umsetzung der Maßnahme beginnt. Es wird Teil des Flächenbezeichners.",
  subarea_number: "Nummer der Teilfläche innerhalb des Objekts und der Berichtsphase. Sie wird automatisch vorgeschlagen; jede Nummer darf je Phase nur einmal vorkommen.",
  biotope_grade: "Wird automatisch aus dem Biotoptyp-Code gemäß BKompV Anlage 2 ergänzt.",
  merge_id: "Wird automatisch aus Zuschussnummer, Maßnahmenkürzel, Jahr des Maßnahmenbeginns und Objektnummer gebildet, z. B. 125_B2_2025_00007.",
  timestamp: "Zeitpunkt der Erfassung bzw. der letzten Änderung. Wird automatisch gesetzt.",
};

type Rule = { minimum?: number; maximum?: number };
function range(key: string, kind: "point" | "area" | undefined) {
  const area = fields.area.properties as unknown as Record<string, Rule | undefined>;
  const properties = kind === "area" ? area : fields.point.properties as unknown as Record<string, Rule | undefined>;
  const rule = key === "grant_number" ? fields.grant_number : properties[key] ?? area[key];
  if (rule?.minimum === undefined) return "";
  return rule.maximum === undefined ? ` Ganze Zahl ab ${rule.minimum}.` : ` Ganze Zahl von ${rule.minimum} bis ${rule.maximum.toLocaleString("de-DE")}.`;
}

/** Explanation shown behind the info button of a field. */
export function describe(key: string, kind?: "point" | "area") {
  const text = provided.get(key) ?? extra[key] ?? "";
  return `${text}${["grant_number", "start_intervention", "diameter", "planting_year", "plant_age", "area_size"].includes(key) ? range(key, kind) : ""}`.trim();
}

const openTips = new Set<() => void>();
document.addEventListener("click", event => {
  for (const close of openTips) close();
  void event;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape") for (const close of openTips) close();
});

/** A small "i" button that shows the field explanation on click, tap or hover. */
export function infoButton(label: string, text: string) {
  const wrap = element("span", "", "info");
  const toggle = element("button", "i", "info-button");
  toggle.type = "button";
  toggle.setAttribute("aria-label", `Erläuterung zu ${label}`);
  toggle.setAttribute("aria-expanded", "false");
  const tip = element("span", "", "info-tip");
  tip.id = nextId("info");
  tip.setAttribute("role", "status");
  toggle.setAttribute("aria-controls", tip.id);
  const close = () => {
    wrap.classList.remove("open");
    toggle.setAttribute("aria-expanded", "false");
    tip.textContent = "";
    openTips.delete(close);
  };
  // Open towards the side with more room, so that the tip never leaves its dialog or panel.
  const place = () => {
    const box = (wrap.closest("dialog, .panel, form") ?? document.body).getBoundingClientRect();
    const at = toggle.getBoundingClientRect();
    wrap.classList.toggle("tip-end", at.left - box.left > box.width / 2);
  };
  toggle.addEventListener("click", event => {
    event.stopPropagation();
    if (wrap.classList.contains("open")) return close();
    for (const other of openTips) other();
    place();
    wrap.classList.add("open");
    toggle.setAttribute("aria-expanded", "true");
    tip.textContent = text;
    openTips.add(close);
  });
  wrap.addEventListener("mouseenter", () => {
    place();
    if (!tip.textContent) tip.textContent = text;
  });
  wrap.addEventListener("mouseleave", () => { if (!wrap.classList.contains("open")) tip.textContent = ""; });
  wrap.append(toggle, tip);
  return wrap;
}

/** Label with info button for a field. */
export function fieldLabel(key: string, target: string, kind?: "point" | "area", title = labelFor(key)) {
  const head = element("div", "", "field-label");
  const label = element("label", title);
  label.htmlFor = target;
  label.title = title;
  head.append(label);
  const text = describe(key, kind);
  if (text) head.append(infoButton(title, text));
  return head;
}

type Suggestion = { value: string; label: string };

/** Attaches a suggestion list to a text input; works the same in every browser and inside dialogs. */
export function combobox(input: HTMLInputElement, search: (query: string) => Suggestion[]) {
  const wrap = element("div", "", "combo");
  const list = element("ul", "", "combo-list");
  list.id = nextId("vorschlaege");
  list.setAttribute("role", "listbox");
  list.hidden = true;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", list.id);
  input.autocomplete = "off";
  let items: Suggestion[] = [];
  let active = -1;
  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  };
  const choose = (item: Suggestion) => {
    input.value = item.value;
    close();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const highlight = (index: number) => {
    active = index;
    list.querySelectorAll("li").forEach((node, i) => node.setAttribute("aria-selected", String(i === index)));
    const node = list.children[index];
    if (node) {
      input.setAttribute("aria-activedescendant", node.id);
      node.scrollIntoView({ block: "nearest" });
    }
  };
  const render = () => {
    items = search(input.value.trim());
    list.replaceChildren(...items.map((item, i) => {
      const option = element("li", item.label);
      option.id = `${list.id}-${i}`;
      option.setAttribute("role", "option");
      option.addEventListener("mousedown", event => {
        event.preventDefault();
        choose(item);
      });
      return option;
    }));
    const exact = items.length === 1 && items[0]!.value === input.value.trim();
    list.hidden = !items.length || exact;
    input.setAttribute("aria-expanded", String(!list.hidden));
    active = -1;
  };
  input.addEventListener("input", event => { if (event.isTrusted) render(); });
  // Opens on click or typing, not on focus, so that a dialog's first field does not cover the fields below it.
  input.addEventListener("click", render);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", event => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (list.hidden) render();
      if (!items.length) return;
      event.preventDefault();
      highlight(event.key === "ArrowDown" ? (active + 1) % items.length : (active - 1 + items.length) % items.length);
    } else if (event.key === "Enter" && !list.hidden && active >= 0) {
      event.preventDefault();
      choose(items[active]!);
    } else if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  input.replaceWith(wrap);
  wrap.append(input, list);
  return wrap;
}

export function biotopeSuggestions(catalogs: Catalogs) {
  const codes = [...catalogs.biotopes].map(([code, grades]) => ({ code, grades, compact: code.replaceAll(".", "") }));
  return (query: string): Suggestion[] => {
    if (!query) return [];
    const compact = query.replaceAll(/[\s.]/g, "");
    const starts = codes.filter(item => item.code.startsWith(query) || item.compact.startsWith(compact));
    const matches = starts.length ? starts : codes.filter(item => item.code.includes(query));
    return matches.slice(0, 30).map(({ code, grades }) => ({ value: code, label: `${code} · Biotopwert ${grades.join(" oder ")}` }));
  };
}

export function speciesSuggestions(catalogs: Catalogs) {
  const all = [...catalogs.species];
  return (query: string): Suggestion[] => {
    const lower = query.toLowerCase();
    if (lower.length < 2) return [];
    const starts = all.filter(name => name.toLowerCase().startsWith(lower));
    const matches = starts.length >= 5 ? starts : [...starts, ...all.filter(name => !starts.includes(name) && name.toLowerCase().includes(lower))];
    return matches.slice(0, 20).map(name => ({ value: name, label: catalogs.excluded.has(name.toLowerCase()) ? `${name} – nicht förderfähig` : name }));
  };
}
