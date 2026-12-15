import speciesUrl from "../../Genus_species_global_tree_search_clean.csv?url";
import excludedCsv from "../../excluded_plants.csv?raw";
import biotopeCsv from "../../biotope_codes.csv?raw";
import pointTemplate from "../../NKK444_point_data_template.xlsx?url";
import { createAttributeDetails, describeFields, openAttributes } from "./attributes.ts";
import { prepareImported, readAreaPhase, readCanonical, readPointRows } from "./imports.ts";
import { createMap } from "./map.ts";
import { measureProblems, openMeasureDialog } from "./measureDialog.ts";
import {
  compareRows, copyToPhase, drawTypeFor, kindNoun, measureGroups, measureKey, measureKind, measureName, measureOf,
  rowTitle, sameMeasure,
} from "./measures.ts";
import { areaMeasures, drawableGeometry, errorText, interventionLabels, labelFor, makeCatalogs, phaseLabels, phases, pointMeasures, validate, validateNewLocation } from "./model.ts";
import { exportResult } from "./output.ts";
import { attributeMatch, changeAttribute, changeGeometry, geometryType, isPhase, removeObsoleteFields, rowGeometry, rowProperties, stringCell } from "./records.ts";
import { createTable } from "./table.ts";
import { button, byId, element, icon } from "./ui.ts";
import { attributeKeys, readWorkbookRows } from "./workbook.ts";
import type { DrawType } from "./map.ts";
import type { Measure, MeasureKind } from "./measures.ts";
import type { Candidate, Geometry, Issue, Phase } from "./model.ts";
import type { ExportFormat } from "./output.ts";
import type { MapRow, WorkspaceRow } from "./records.ts";

const drawTypes = { Point: "Punkt", LineString: "Linie", Polygon: "Fläche" } as const;

function appendGeometry(geometry: Geometry, part: Geometry): Geometry {
  if (part.type === "Polygon") {
    if (geometry.type === "Polygon") return { type: "MultiPolygon", coordinates: [geometry.coordinates, part.coordinates] };
    if (geometry.type === "MultiPolygon") return { type: "MultiPolygon", coordinates: [...geometry.coordinates, part.coordinates] };
  }
  if (part.type === "LineString") {
    if (geometry.type === "LineString") return { type: "MultiLineString", coordinates: [geometry.coordinates, part.coordinates] };
    if (geometry.type === "MultiLineString") return { type: "MultiLineString", coordinates: [...geometry.coordinates, part.coordinates] };
  }
  throw new Error("Der neue Geometrieteil hat einen anderen Typ.");
}

async function start() {
  const species = await fetch(speciesUrl);
  if (!species.ok) throw new Error(`Die Artenliste konnte nicht geladen werden (HTTP ${species.status}). Bitte laden Sie die Seite neu.`);
  const catalogs = makeCatalogs(await species.text(), excludedCsv, biotopeCsv);
  const dialog = byId("attribute-dialog", "dialog");
  const measureDialog = byId("measure-dialog", "dialog");
  const unsavedWork = byId("unsaved-work", "div");
  const summary = byId("result-summary", "p");
  const downloads = byId("downloads", "fieldset");
  const exportMessage = byId("export-message", "p");
  const issuesList = byId("issues", "ul");
  const details = byId("location-details", "aside");
  const detailFields = byId("detail-fields", "div");
  const selectionActions = byId("selection-actions", "div");
  const measureSelect = byId("measure-select", "select");
  const measureActive = byId("measure-active", "div");
  const drawHint = byId("draw-hint", "span");
  const tableIntro = byId("table-intro", "p");
  let editable: WorkspaceRow[] = [];
  let sourceErrors: Issue[] = [];
  let selected: string | undefined;
  let active: Measure | undefined;
  let sequence = 0;
  let version = 0;
  let exportedVersion = 0;
  let mapDraft = false;
  let exporting = false;
  let checked: ReturnType<typeof validate>;
  let originalExcel: { file: File; version: number } | undefined;
  let lastSelection: WorkspaceRow | undefined;
  let selectionShape = "";
  let detailShape = "";
  let refreshDetails: ((issues: Issue[]) => void) | undefined;
  const zipGeoJson = byId("zip-geojson", "input");
  const zipExcel = byId("zip-excel", "input");
  const zipButton = downloads.querySelector<HTMLButtonElement>("[data-export=zip]")!;
  const map = createMap(key => {
    const row = editable.find(item => item.row === key);
    if (row && (!active || !sameMeasure(row, active))) active = measureOf(row);
    select(key, true);
  }, dirty => {
    mapDraft = dirty;
    syncLeaveWarning();
  });
  dialog.addEventListener("close", syncLeaveWarning);

  function warnBeforeLeaving(event: BeforeUnloadEvent) {
    event.preventDefault();
    event.returnValue = true;
  }

  function syncLeaveWarning() {
    const warn = mapDraft || dialog.open || (editable.length > 0 && version !== exportedVersion);
    if (unsavedWork.hidden === !warn) return;
    unsavedWork.hidden = !warn;
    // Firefox can restore clean pages from its back/forward cache only without this listener.
    if (warn) window.addEventListener("beforeunload", warnBeforeLeaving);
    else window.removeEventListener("beforeunload", warnBeforeLeaving);
  }

  function bindRow(candidate: Candidate): WorkspaceRow {
    return { ...candidate, row: `standort-${++sequence}` };
  }

  function removeRow(row: WorkspaceRow) {
    if (!window.confirm(`${rowTitle(row)} wirklich löschen? Das lässt sich nicht rückgängig machen.`)) return;
    map.stopDraw();
    editable = editable.filter(item => item !== row);
    if (selected === row.row) selected = undefined;
    update(true, true);
  }

  const table = createTable(byId("table-scroll", "div"), {
    select: key => select(key, false),
    zoom: key => { select(key, false); map.fit(key); },
    remove: key => { const row = editable.find(item => item.row === key); if (row) removeRow(row); },
  });
  byId("close-details", "button").addEventListener("click", () => {
    const key = selected;
    selected = undefined;
    refreshViews();
    if (key) table.focus(key);
  });

  // Step 1: choose the measure, then enter its grant number and start year once.
  function renderMeasures() {
    const groups = measureGroups(editable);
    if (active && !groups.has(measureKey(active))) groups.set(measureKey(active), { measure: active, rows: [] });
    const current = element("optgroup");
    current.label = "Bereits erfasste Maßnahmen";
    for (const [key, { measure, rows }] of [...groups].sort(([a], [b]) => a.localeCompare(b, "de", { numeric: true }))) {
      const kind = measureKind(measure.intervention_ident);
      current.append(new Option(`${measureName(measure.intervention_ident)} – Zuschuss ${measure.grant_number || "?"}, Beginn ${measure.start_intervention || "?"} (${rows.length} ${kindNoun(kind, rows.length)})`, `group:${key}`));
    }
    const fresh = (label: string, codes: readonly string[]) => {
      const group = element("optgroup");
      group.label = label;
      group.append(...codes.map(code => new Option(interventionLabels[code] ?? code, `new:${code}`)));
      return group;
    };
    measureSelect.replaceChildren(new Option("Bitte Maßnahme wählen …", ""), ...(groups.size ? [current] : []),
      fresh("Neue Maßnahme mit Baumstandorten (Punkte)", pointMeasures), fresh("Neue Maßnahme mit Flächen", areaMeasures));
    measureSelect.value = active ? `group:${measureKey(active)}` : "";

    measureActive.replaceChildren();
    const kind = active ? measureKind(active.intervention_ident) : undefined;
    const members = active ? editable.filter(row => sameMeasure(row, active!)) : [];
    const problems = active ? measureProblems(active) : {};
    const usable = active && !Object.keys(problems).length;
    if (active) {
      const facts = element("dl", "", "stats");
      for (const [label, value] of [["Zuschussnummer", active.grant_number], ["Maßnahmenbeginn", active.start_intervention],
        ["Erfasst", `${members.length} ${kindNoun(kind, members.length)}`]]) {
        const stat = element("div", "", "stat");
        stat.append(element("dt", label), element("dd", value || "fehlt", value ? "" : "error-text"));
        facts.append(stat);
      }
      measureActive.append(facts, button("Maßnahmenangaben ändern", () => editMeasure(active!)));
      if (!usable) measureActive.append(element("p", Object.values(problems).join(" "), "error-text measure-problem"));
    }
    for (const control of document.querySelectorAll<HTMLButtonElement>("[data-draw]")) {
      control.hidden = !usable || !kind || control.dataset.draw !== drawTypeFor(kind);
    }
    drawHint.textContent = !active ? "Wählen Sie zuerst oben unter 1 die Maßnahme."
      : !usable ? "Vervollständigen Sie zuerst die Maßnahmenangaben."
      : kind === "point" ? "Klicken Sie auf „Baumstandort setzen“ und dann auf die Karte." : "Zeichnen Sie jede Teilfläche einzeln.";
    tableIntro.textContent = active
      ? `Die Liste zeigt die ${kindNoun(kind)} der gewählten Maßnahme. Wählen Sie einen Eintrag, um ihn zu bearbeiten.`
      : "Wählen Sie einen Standort in der Liste oder auf der Karte, um seine Angaben zu sehen und zu bearbeiten.";
  }

  measureSelect.addEventListener("change", () => {
    const value = measureSelect.value;
    if (value.startsWith("group:")) {
      const group = measureGroups(editable).get(value.slice(6));
      active = group?.measure ?? active;
      selected = undefined;
      map.stopDraw();
      refreshViews(true);
      map.fit();
    } else if (value.startsWith("new:")) {
      const ident = value.slice(4);
      openMeasureDialog(measureDialog, {
        measure: { intervention_ident: ident, grant_number: active?.grant_number ?? "", start_intervention: "" }, mode: "new", count: 0,
        save: measure => {
          active = measure;
          selected = undefined;
          map.stopDraw();
          refreshViews(true);
        },
        cancel: () => renderMeasures(),
      });
    } else {
      active = undefined;
      refreshViews(true);
    }
  });

  function editMeasure(measure: Measure) {
    const members = editable.filter(row => sameMeasure(row, measure));
    openMeasureDialog(measureDialog, {
      measure, mode: "edit", count: members.length,
      save: next => {
        for (const row of members) for (const key of ["intervention_ident", "grant_number", "start_intervention"] as const) {
          if (measureOf(row)[key] !== next[key]) changeAttribute(row, key, next[key]);
        }
        active = next;
        update(true, true, selected);
      },
      cancel: () => undefined,
    });
  }

  const filters = byId("table-filters", "div");
  const filtersList: { field: HTMLSelectElement; operation: HTMLSelectElement; value: HTMLInputElement }[] = [];
  function addFilter() {
    const filter = element("div", "", "filter-row");
    const field = element("select");
    const operation = element("select");
    const value = element("input");
    field.setAttribute("aria-label", "Filterattribut");
    operation.setAttribute("aria-label", "Vergleich");
    value.setAttribute("aria-label", "Filterwert");
    value.placeholder = "Suchbegriff";
    field.append(...["nkk_objectnumber", "phase", "biotope_code", "species", "geometry", ...attributeKeys.filter(key =>
      !["nkk_objectnumber", "phase", "biotope_code", "species"].includes(key))].map(key => new Option(labelFor(key), key)));
    operation.append(new Option("enthält", "contains"), new Option("ist genau", "exact"));
    const entry = { field, operation, value };
    filtersList.push(entry);
    filter.append(field, operation, value, button("Entfernen", () => {
      filtersList.splice(filtersList.indexOf(entry), 1);
      filter.remove();
      refreshViews();
    }));
    for (const control of [field, operation, value]) control.addEventListener("input", () => refreshViews());
    filters.append(filter);
    value.focus();
  }
  const addFilterButton = button("+ Filter", addFilter, "small");
  addFilterButton.title = "Filter ändern nur die Anzeige, nicht die Prüfung oder den Export.";
  byId("list-tools", "div").append(addFilterButton);

  function rowKind(row: WorkspaceRow): MeasureKind | undefined {
    const ident = stringCell(rowProperties(row).intervention_ident);
    const type = geometryType(row);
    return measureKind(ident) ?? (type === "Point" ? "point" : type ? "area" : Object.hasOwn(rowProperties(row), "phase") ? "area" : undefined);
  }

  function refreshViews(force = false, retain?: string) {
    renderMeasures();
    const matches = (row: WorkspaceRow) => row.row === retain || filtersList.every(({ field, operation, value }) => attributeMatch(row, field.value, operation.value, value.value));
    const inMeasure = (row: WorkspaceRow) => !active || sameMeasure(row, active) || row.row === retain;
    const filtered = editable.filter(row => inMeasure(row) && matches(row)).sort(compareRows);
    if (!filtered.some(row => row.row === selected)) selected = undefined;
    const emptyText = !editable.length ? "Noch keine Standorte. Wählen Sie oben eine Maßnahme und zeichnen Sie auf der Karte, oder laden Sie eine Datei."
      : active ? "Für diese Maßnahme sind noch keine Standorte erfasst (oder der Filter blendet sie aus)." : "Keine Standorte sichtbar.";
    table.update(filtered, checked.issues, selected, force, emptyText);
    const rows: MapRow[] = editable.filter(matches).flatMap(row => {
      const geometry = drawableGeometry(rowGeometry(row));
      if (!geometry) return [];
      const p = rowProperties(row);
      const phase = isPhase(p.phase) ? p.phase : undefined;
      const other = active && !sameMeasure(row, active);
      return [{ key: row.row, geometry, color: other ? "other" : geometry.type === "Point" ? "point" : phase ?? "unknown",
        label: [other ? measureName(stringCell(p.intervention_ident)) : "", rowTitle(row), phase ? phaseLabels[phase] : stringCell(p.species)].filter(Boolean).join(" · ") }];
    });
    map.show(rows, selected);
    const row = filtered.find(row => row.row === selected);
    const rowIssues = row ? checked.issues.filter(issue => issue.row === row.row) : [];
    const geometry = row ? drawableGeometry(rowGeometry(row)) : null;
    const kind = row ? rowKind(row) : undefined;
    const shape = row ? `${kind}/${stringCell(rowProperties(row).intervention_ident)}/${measureKey(measureOf(row))}` : "";
    if (row && (row !== lastSelection || shape !== detailShape)) {
      detailShape = shape;
      refreshDetails = createAttributeDetails(detailFields, row, {
        kind, catalogs, rows: () => editable,
        change: (key, value) => {
          changeAttribute(row, key, value, catalogs);
          update(true, false, row.row);
        },
        editMeasure: () => editMeasure(measureOf(row)),
      });
    } else if (!row) {
      detailFields.replaceChildren();
      refreshDetails = undefined;
    }
    details.hidden = !row;
    details.parentElement?.classList.toggle("has-details", !!row);
    refreshDetails?.(rowIssues);
    const allowed = kind === undefined ? attributeKeys : describeFields(kind === "point");
    const repair = row && (Object.keys(rowProperties(row)).some(key => !allowed.includes(key)) ||
      rowIssues.some(issue => issue.message.includes("gehört nicht zur NKK444-Vorlage")));
    const actionShape = `${shape}/${geometry?.type}/${Boolean(repair)}/${stringCell(row ? rowProperties(row).phase : "")}/${stringCell(row ? rowProperties(row).nkk_objectnumber : "")}`;
    if (!force && row === lastSelection && actionShape === selectionShape) return;
    lastSelection = row;
    selectionShape = actionShape;
    selectionActions.replaceChildren();
    if (!row) return;
    renderActions(row, kind, geometry, Boolean(repair), allowed);
  }

  function renderActions(row: WorkspaceRow, kind: MeasureKind | undefined, geometry: Geometry | null, repair: boolean, allowed: string[]) {
    const applyGeometry = (newGeometry: Geometry) => { changeGeometry(row, newGeometry); update(true, true); };
    const shapeTools = element("section", "", "detail-section");
    shapeTools.append(element("h3", "Lage auf der Karte", "section-title"));
    const shapeButtons = element("div", "", "action-grid");
    if (geometry) {
      shapeButtons.append(button(geometry.type === "Point" ? "Standort verschieben" : "Stützpunkte verschieben", () => {
        map.fit(row.row);
        map.editGeometry(geometry, applyGeometry);
      }));
    }
    const option: DrawType = kind === "point" ? "Point" : geometry?.type === "LineString" || geometry?.type === "MultiLineString" ? "LineString" : "Polygon";
    shapeButtons.append(button(kind === "point" ? "Standort neu setzen" : `${drawTypes[option]} neu zeichnen`, () => map.startDraw(option, applyGeometry)));
    if (geometry && geometry.type !== "Point") {
      shapeButtons.append(button(`Weiteren ${option === "Polygon" ? "Flächenteil" : "Linienteil"} hinzufügen`, () => map.startDraw(option, part => applyGeometry(appendGeometry(geometry, part)))));
    }
    shapeTools.append(shapeButtons);
    selectionActions.append(shapeTools);

    const phase = rowProperties(row).phase;
    if (kind === "area" && isPhase(phase)) {
      const copy = element("section", "", "detail-section copy-phase");
      const object = stringCell(rowProperties(row).nkk_objectnumber);
      copy.append(element("h3", "In andere Berichtsphase kopieren", "section-title"),
        element("p", "Für Flächen, deren Umriss gleich bleibt: Die Kopie übernimmt Lage, Größe und Biotoptyp-Code; passen Sie danach den Code an.", "hint"));
      const target = element("select");
      target.id = `kopie-${row.row}`;
      target.append(...phases.filter(item => item !== phase).map(item => new Option(phaseLabels[item], item)));
      const field = element("div", "", "field");
      const label = element("label", "Zielphase");
      label.htmlFor = target.id;
      field.append(label, target);
      const allParts = element("input");
      allParts.type = "checkbox";
      allParts.checked = true;
      const siblings = editable.filter(item => sameMeasure(item, measureOf(row)) && stringCell(rowProperties(item).nkk_objectnumber) === object && rowProperties(item).phase === phase);
      const scope = element("label", "", "checkbox");
      scope.append(allParts, ` alle ${siblings.length} Teilflächen von Objekt ${object} (${phaseLabels[phase]})`);
      const controls = element("div", "", "inline-form");
      controls.append(field, button("Kopieren", () => {
        const sources = allParts.checked && siblings.length > 1 ? siblings : [row];
        const copies = copyToPhase(sources, editable, target.value as Phase).map(bindRow);
        for (const copy of copies) copy.source = rowTitle(copy);
        editable.push(...copies);
        selected = copies[0]?.row;
        update(true, true, selected);
        if (selected) table.reveal(selected);
        summary.textContent = `${copies.length} ${copies.length === 1 ? "Teilfläche" : "Teilflächen"} nach „${phaseLabels[target.value as Phase]}“ kopiert. Bitte prüfen Sie jetzt den Biotoptyp-Code.`;
      }));
      if (siblings.length > 1) copy.append(scope);
      copy.append(controls);
      selectionActions.append(copy);
    }

    const other = element("section", "", "detail-section detail-danger");
    if (repair) {
      other.append(button("Vorlagenfremde Felder entfernen", () => {
        if (!window.confirm("Alle Felder dieses Standorts entfernen, die nicht zum NKK444-Modell gehören?")) return;
        removeObsoleteFields(row, allowed);
        update(true, true);
      }));
    }
    const remove = button(kind === "area" ? "Teilfläche löschen" : "Standort löschen", () => removeRow(row), "danger");
    remove.prepend(icon("trash"));
    other.append(remove);
    selectionActions.append(other);
  }

  function select(key: string, reveal: boolean) {
    if (selected !== key) {
      selected = key;
      refreshViews(false, key);
    }
    if (reveal) table.reveal(key);
    else if (!details.hidden) details.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  function update(changed = true, force = false, retain?: string) {
    if (changed) version++;
    syncLeaveWarning();
    const result = editable.length ? validate(editable, catalogs) : { features: [], issues: [] };
    checked = { ...result, issues: [...sourceErrors, ...result.issues] };
    const errors = checked.issues.filter(issue => !issue.warning && !issue.incompletePhases).length;
    const rowErrors = new Set(checked.issues.filter(issue => !issue.warning && !issue.incompletePhases && issue.row).map(issue => issue.row)).size;
    const pending = checked.issues.some(issue => issue.incompletePhases);
    const warnings = checked.issues.filter(issue => issue.warning).length;
    downloads.disabled = exporting || errors > 0 || pending || !checked.features.length;
    const notes = warnings ? ` · ${warnings} ${warnings === 1 ? "Hinweis" : "Hinweise"}` : "";
    summary.className = `result-banner ${errors ? "is-error" : pending ? "is-warning" : editable.length ? "is-ok" : "is-empty"}`;
    summary.textContent = errors
      ? `${errors} Fehler bei ${rowErrors} ${rowErrors === 1 ? "Standort" : "Standorten"}${notes}. Bitte korrigieren Sie die rot markierten Angaben; bis dahin ist der Export gesperrt.`
      : pending ? "Bei einigen Flächen fehlen noch Berichtsphasen. Ergänzen Sie diese, um den Export freizuschalten."
      : !editable.length ? "Noch keine Standorte zur Prüfung."
      : `Prüfung bestanden: ${editable.length} ${editable.length === 1 ? "Standort" : "Standorte"}${notes}.`;
    if (!exporting) exportMessage.textContent = "";
    const global = checked.issues.filter(issue => !issue.row);
    issuesList.replaceChildren(...global.map(issue => element("li", `${issue.source}: ${issue.message}`, issue.warning ? "warning-text" : "error-text")));
    refreshViews(force, retain);
  }

  for (const control of document.querySelectorAll<HTMLButtonElement>("[data-draw]")) {
    control.addEventListener("click", () => {
      const type = control.dataset.draw;
      const measure = active;
      const kind = measure ? measureKind(measure.intervention_ident) : undefined;
      if ((type !== "Point" && type !== "Polygon") || !measure || !kind) return;
      map.startDraw(type, geometry => {
        const row = bindRow({ source: `${kind === "point" ? "Baumstandort" : "Teilfläche"} ${sequence + 1}`, data: { type: "Feature", geometry, properties: {} } });
        openAttributes(dialog, {
          row, geometry, measure, kind, catalogs, rows: () => editable,
          validate: () => validateNewLocation(row, editable, catalogs),
          add: item => {
            item.source = rowTitle(item);
            editable.push(item);
            selected = item.row;
            update(true, false, item.row);
            table.reveal(item.row);
          },
          cancel: syncLeaveWarning,
        });
        syncLeaveWarning();
      });
    });
  }

  const upload = element("form");
  const format = element("select");
  format.id = "upload-format";
  format.append(new Option("NKK444-GeoJSON (WGS84 / EPSG:25832)", "canonical"),
    new Option("Vom Standorttool exportierte Excel-Arbeitsmappe (.xlsx)", "workbook"), new Option("Punktvorlage (Excel)", "point"),
    new Option("Flächen aus GIS: 3 GeoJSON-Dateien, eine je Berichtsphase", "area"));
  const formatLabel = element("label", "Dateiformat", "field format-field");
  formatLabel.append(format);
  const uploadFields = element("div", "", "fields two-columns");
  const submit = element("button", "Dateien laden und prüfen", "primary upload-submit");
  submit.type = "submit";
  const uploadStatus = element("div", "", "upload-status");
  uploadStatus.setAttribute("role", "status");
  upload.className = "upload-form";
  upload.append(element("p", "Die Dateien bleiben in Ihrem Browser. Geladene Dateien ersetzen die aktuelle Arbeitsliste.", "hint"), formatLabel, uploadFields, submit, uploadStatus);
  byId("import-form", "div").append(upload);
  let uploadRevision = 0;
  function addUploadField(id: string, label: string, type: "file" | "number", accept?: string) {
    const caption = element("label", label, "field");
    const input = element("input");
    input.id = id;
    input.type = type;
    input.required = type === "file";
    if (type === "number") input.placeholder = "z. B. 2025";
    if (accept) input.accept = accept;
    caption.append(input);
    uploadFields.append(caption);
  }
  const startLabel = "Jahr Maßnahmenbeginn (falls nicht in der Datei)";
  function resetUpload() {
    uploadRevision++;
    uploadStatus.replaceChildren();
    submit.disabled = false;
  }
  function renderUploadFields() {
    uploadFields.replaceChildren();
    if (format.value === "point") {
      addUploadField("point-file", "Ausgefüllte Punktvorlage (.xlsx)", "file", ".xlsx");
      addUploadField("import-start", startLabel, "number");
      const template = element("a", "Aktuelle Punktvorlage herunterladen");
      template.href = pointTemplate;
      template.download = "NKK444_point_data_template.xlsx";
      template.className = "template-link full";
      uploadFields.append(template);
    } else if (format.value === "workbook") {
      addUploadField("workbook-file", "Excel-Arbeitsmappe aus einem früheren Export (.xlsx)", "file", ".xlsx");
    } else if (format.value === "canonical") {
      addUploadField("nkk-file", "NKK444-GeoJSON-Datei", "file", ".geojson,.json");
    } else {
      for (const phase of phases) addUploadField(`geo-${phase}`, `${phaseLabels[phase]} (.geojson)`, "file", ".geojson,.json");
      addUploadField("import-start", startLabel, "number");
      uploadFields.append(element("small", "Verwenden Sie je Phase die mit der Excel-Vorlage verknüpfte GIS-Datei, nicht die Excel-Datei allein.", "full"));
    }
    resetUpload();
  }
  function fileAt(id: string): File {
    const file = byId(id, "input").files?.[0];
    if (!file) throw new Error("Bitte wählen Sie alle erforderlichen Dateien aus.");
    if (file.size > 20 * 1024 * 1024) throw new Error(`${file.name} ist größer als 20 MB und kann nicht geladen werden.`);
    return file;
  }
  async function jsonFrom(file: File): Promise<unknown> {
    try { return JSON.parse((await file.text()).replace(/^﻿/, "")); }
    catch { throw new Error(`${file.name} ist keine lesbare GeoJSON-Datei. Bitte exportieren Sie die Datei erneut als GeoJSON.`); }
  }
  function showUploadIssues(issues: Issue[], lead: string) {
    const list = element("ul");
    list.append(...issues.slice(0, 20).map(issue => element("li", `${issue.source}: ${issue.message}`, issue.warning ? "warning-text" : "error-text")));
    if (issues.length > 20) list.append(element("li", `… und ${issues.length - 20} weitere Meldungen.`));
    uploadStatus.replaceChildren(element("p", lead), ...(issues.length ? [list] : []));
  }

  format.addEventListener("change", renderUploadFields);
  uploadFields.addEventListener("change", resetUpload);
  renderUploadFields();
  upload.addEventListener("submit", async event => {
    event.preventDefault();
    if (editable.length && !window.confirm("Die aktuelle Arbeitsliste durch die geladenen Dateien ersetzen?")) return;
    const revision = ++uploadRevision;
    const currentVersion = version;
    const mode = format.value;
    submit.disabled = true;
    uploadStatus.textContent = "Dateien werden geprüft …";
    const candidates: Candidate[] = [];
    const issues: Issue[] = [];
    let pointExcel: File | undefined;
    function take(result: { candidates: Candidate[]; issues: Issue[] }) {
      for (const candidate of result.candidates) candidates.push(candidate);
      for (const issue of result.issues) issues.push(issue);
    }
    try {
      if (mode === "point" || mode === "workbook") {
        const file = fileAt(mode === "point" ? "point-file" : "workbook-file");
        if (mode === "point") pointExcel = file;
        const { readSheet } = await import("read-excel-file/browser");
        const rows = await readSheet(file, 1);
        take(mode === "point" ? readPointRows(rows, file.name, byId("import-start", "input").value) : readWorkbookRows(rows, file.name));
      } else if (mode === "canonical") {
        const file = fileAt("nkk-file");
        take(readCanonical(await jsonFrom(file), file.name));
      } else {
        const files = phases.map(phase => ({ phase, file: fileAt(`geo-${phase}`) }));
        for (const { phase, file } of files) {
          try { take(readAreaPhase(await jsonFrom(file), phase, file.name, catalogs, byId("import-start", "input").value)); }
          catch (error) { issues.push({ code: "Error_d", source: file.name, message: errorText(error) }); }
        }
      }
    } catch (error) {
      issues.push({ code: "Error_d", source: "Import", message: errorText(error) });
    }
    if (revision !== uploadRevision) return;
    submit.disabled = false;
    if (version !== currentVersion || mapDraft || dialog.open) {
      uploadStatus.textContent = "Die Arbeitsliste wurde inzwischen geändert. Bitte starten Sie den Import erneut.";
      return;
    }
    if (!candidates.length) {
      showUploadIssues(issues, issues.length ? "Es wurden keine Standorte geladen:" : "Die Datei enthält keine Standorte.");
      return;
    }
    editable = candidates.map(bindRow);
    sourceErrors = [...issues, ...prepareImported(editable, catalogs)];
    selected = undefined;
    active = [...measureGroups([...editable].sort(compareRows)).values()][0]?.measure;
    map.stopDraw();
    for (const filter of filtersList) filter.value.value = "";
    update();
    originalExcel = pointExcel ? { file: pointExcel, version } : undefined;
    map.fit();
    const blocking = issues.filter(issue => !issue.warning);
    showUploadIssues(blocking, blocking.length
      ? `${editable.length} Standorte geladen. Einige Zeilen konnten nicht gelesen werden – bitte korrigieren Sie diese in der Datei und laden Sie sie erneut:`
      : `${editable.length} Standorte geladen.`);
  });

  const setZipState = () => { zipButton.disabled = !zipGeoJson.checked && !zipExcel.checked; };
  zipGeoJson.addEventListener("change", setZipState);
  zipExcel.addEventListener("change", setZipState);
  for (const control of downloads.querySelectorAll<HTMLButtonElement>("button[data-export]")) {
    control.addEventListener("click", async () => {
      if (exporting || !checked.features.length || checked.issues.some(issue => !issue.warning)) return;
      const format = control.dataset.export as ExportFormat;
      const snapshot = version;
      exporting = true;
      downloads.disabled = true;
      exportMessage.textContent = "Export wird erstellt …";
      try {
        const result = await exportResult(format, checked.features, checked.issues.filter(issue => issue.warning),
          { geojson: zipGeoJson.checked, excel: zipExcel.checked }, () => version === snapshot,
          originalExcel?.version === snapshot ? originalExcel.file : undefined);
        exportMessage.textContent = result.message;
        if (result.backup && version === snapshot) {
          exportedVersion = snapshot;
          syncLeaveWarning();
        }
      } catch (error) {
        exportMessage.textContent = `Export fehlgeschlagen: ${errorText(error)}`;
      } finally {
        exporting = false;
        downloads.disabled = checked.issues.some(issue => !issue.warning) || !checked.features.length;
      }
    });
  }
  update(false);
}

void start().catch(error => {
  const startup = byId("startup", "div");
  startup.hidden = false;
  startup.textContent = `Das Standorttool konnte nicht gestartet werden: ${errorText(error)}`;
});
