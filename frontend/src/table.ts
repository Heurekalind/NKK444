import { rowDescription, rowTitle } from "./measures.ts";
import { geometryType } from "./records.ts";
import { button, element, icon } from "./ui.ts";
import type { Issue } from "./model.ts";
import type { WorkspaceRow } from "./records.ts";

const pageSize = 30;
export function createTable(root: HTMLElement, actions: {
  select: (key: string) => void; zoom: (key: string) => void; remove: (key: string) => void;
}) {
  const table = element("table");
  const head = element("thead");
  const header = element("tr");
  for (const name of ["Standort", "Status"]) {
    const label = element("th", name);
    label.scope = "col";
    header.append(label);
  }
  const body = element("tbody");
  head.append(header);
  table.append(head, body);
  const footer = element("div", "", "table-page");
  const previous = button("Zurück", () => { page--; draw(); });
  const next = button("Weiter", () => { page++; draw(); });
  const counter = element("span");
  footer.append(previous, counter, next);
  root.append(table);
  root.after(footer);
  let listed: WorkspaceRow[] = [];
  let selected: string | undefined;
  let page = 0;
  let empty = "";
  let diagnostics = new Map<string, Issue[]>();
  type View = { row: WorkspaceRow; node: HTMLTableRowElement; badge: HTMLElement;
    description: HTMLElement; select: HTMLButtonElement; zoom: HTMLButtonElement; remove: HTMLButtonElement };
  const displayed = new Map<string, View>();

  function decorate() {
    for (const [id, view] of displayed) {
      const issues = diagnostics.get(id) ?? [];
      const errors = issues.filter(issue => !issue.warning && !issue.incompletePhases).length;
      const warnings = issues.filter(issue => issue.warning).length;
      const pending = issues.some(issue => issue.incompletePhases);
      const title = rowTitle(view.row);
      view.select.textContent = title;
      view.select.title = title;
      view.zoom.setAttribute("aria-label", `Karte auf ${title} zoomen`);
      view.remove.setAttribute("aria-label", `${title} löschen`);
      view.description.textContent = geometryType(view.row) ? rowDescription(view.row) : "Lage fehlt – bitte neu zeichnen";
      view.description.title = view.description.textContent;
      view.node.classList.toggle("selected-row", selected === id);
      view.node.classList.toggle("invalid-row", errors > 0);
      view.select.setAttribute("aria-pressed", String(selected === id));
      view.badge.textContent = errors ? `${errors} Fehler` : pending ? "Phasen fehlen" :
        warnings ? `${warnings} ${warnings === 1 ? "Hinweis" : "Hinweise"}` : "Gültig";
      view.badge.className = `badge ${errors ? "badge-error" : pending || warnings ? "badge-warning" : "badge-ok"}`;
      view.zoom.disabled = issues.some(issue => issue.field === "geometry" && !issue.warning);
    }
  }

  function draw() {
    displayed.clear();
    body.replaceChildren();
    if (!listed.length) {
      const row = element("tr");
      const cell = element("td", empty, "empty-cell");
      cell.colSpan = 2;
      row.append(cell);
      body.append(row);
    }
    for (const row of listed.slice(page * pageSize, (page + 1) * pageSize)) {
      const node = element("tr");
      const select = button(row.source, () => actions.select(row.row), "row-select");
      select.setAttribute("aria-controls", "location-details");
      const zoom = button("", () => actions.zoom(row.row), "icon-button");
      zoom.append(icon("zoom"));
      zoom.title = "Auf der Karte zeigen";
      const remove = button("", () => actions.remove(row.row), "icon-button danger");
      remove.append(icon("trash"));
      remove.title = "Löschen";
      const name = element("td");
      const description = element("small", "", "row-description");
      name.append(select, description);
      const status = element("td", "", "row-status");
      const badge = element("span", "", "badge");
      const tools = element("div", "", "row-actions");
      tools.append(zoom, remove);
      status.append(badge, tools);
      node.append(name, status);
      node.addEventListener("click", event => {
        if (!(event.target instanceof HTMLButtonElement)) actions.select(row.row);
      });
      displayed.set(row.row, { row, node, badge, description, select, zoom, remove });
      body.append(node);
    }
    const paged = listed.length > pageSize;
    counter.textContent = !listed.length ? "Keine Einträge" : paged
      ? `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, listed.length)} von ${listed.length}` : `${listed.length} ${listed.length === 1 ? "Eintrag" : "Einträge"}`;
    previous.hidden = next.hidden = !paged;
    previous.disabled = page === 0;
    next.disabled = (page + 1) * pageSize >= listed.length;
    decorate();
  }

  draw();
  return {
    update(rows: WorkspaceRow[], issues: Issue[], active: string | undefined, force = false, emptyText = "") {
      const unchanged = rows.length === listed.length && rows.every((row, index) => row === listed[index]) && emptyText === empty;
      listed = rows;
      selected = active;
      empty = emptyText;
      diagnostics = new Map();
      for (const issue of issues) {
        if (!issue.row) continue;
        const rowIssues = diagnostics.get(issue.row) ?? [];
        rowIssues.push(issue);
        diagnostics.set(issue.row, rowIssues);
      }
      page = Math.min(page, Math.max(0, Math.ceil(listed.length / pageSize) - 1));
      if (!unchanged || force) draw();
      else decorate();
    },
    reveal(key: string) {
      const index = listed.findIndex(row => row.row === key);
      if (index === -1) return;
      if (page !== Math.floor(index / pageSize)) {
        page = Math.floor(index / pageSize);
        draw();
      }
      displayed.get(key)?.node.scrollIntoView({ block: "nearest", inline: "nearest" });
    },
    focus(key: string) {
      displayed.get(key)?.select.focus();
    },
  };
}
