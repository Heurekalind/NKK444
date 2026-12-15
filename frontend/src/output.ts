import template from "../../nkk_email_template.md?raw";
import { projectedCollection } from "./geojson.ts";
import { emailSummary, fileStem, sortFeatures, summarize, workspaceStem } from "./measures.ts";
import { collection, normalizeWinding } from "./model.ts";
import type { Feature, Issue } from "./model.ts";
import { excelMime, exportWorkbook } from "./workbook.ts";

type Attachment = { name: string; type: string; bytes: Uint8Array<ArrayBuffer> };
const encode = (text: string) => new TextEncoder().encode(text);
const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

function base64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text).match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function geoJson(stem: string, features: Feature[], format: "wgs84" | "utm"): Attachment {
  const data = collection(features.map(feature => ({ ...feature, geometry: normalizeWinding(feature.geometry) })));
  return {
    name: `${stem}${format === "wgs84" ? "_WGS84" : "_EPSG25832"}.geojson`,
    type: format === "wgs84" ? "application/geo+json" : "application/json",
    bytes: encode(JSON.stringify(format === "utm" ? projectedCollection(data) : data, null, 2)),
  };
}

function download({ name, type, bytes }: Attachment) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export type ExportFormat = "zip" | "xlsx" | "wgs84" | "utm" | "email";
export const bundleOptions = { geojson: true, excel: true };

async function workbook(name: string, features: Feature[]): Promise<Attachment> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const blob = await writeXlsxFile(exportWorkbook(features)).toBlob();
  return { name: `${name}.xlsx`, type: excelMime, bytes: new Uint8Array(await blob.arrayBuffer()) };
}

export async function exportResult(format: ExportFormat, features: Feature[], warnings: Issue[],
  options = bundleOptions, stillCurrent = () => true, originalExcel?: File) {
  const sorted = sortFeatures(features);
  const summaries = summarize(sorted);
  const base = workspaceStem(summaries);
  const perMeasure = (kind: "wgs84" | "utm") => summaries.map(summary => geoJson(fileStem(summary), summary.features, kind));
  const save = (file: Attachment) => {
    if (!stillCurrent()) throw new Error("Die Daten wurden während des Exports geändert. Bitte exportieren Sie erneut.");
    download(file);
  };
  if (format === "xlsx") {
    save(await workbook(base, sorted));
    return { message: "Excel-Arbeitsmappe zum Download bereitgestellt.", backup: true };
  }
  if (format === "zip") {
    if (!options.geojson && !options.excel) throw new Error("Bitte wählen Sie mindestens ein Format für das ZIP aus.");
    const files = options.geojson ? perMeasure("wgs84") : [];
    if (options.excel) files.push(await workbook(base, sorted));
    const { zip } = await import("fflate");
    const bytes = await new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => zip(
      Object.fromEntries(files.map(file => [file.name, file.bytes])), (error, bytes) => error ? reject(error) : resolve(new Uint8Array(bytes))));
    save({ name: `${base}.zip`, type: "application/zip", bytes });
    return { message: "ZIP zum Download bereitgestellt.", backup: true };
  }
  if (format !== "email") {
    const files = perMeasure(format);
    for (const file of files) save(file);
    return { message: `${count(files.length, "Datei", "Dateien")} zum Download bereitgestellt (eine je Maßnahme).`, backup: files.length === 1 };
  }
  const boundary = `nkk444-${crypto.randomUUID()}`;
  const body = template.replace(/^.*\*massnahmen_uebersicht\*.*$/m, emailSummary(summaries)).replace(/ {2,}$/gm, "").trim() +
    (warnings.length ? `\n\nHinweise aus der Prüfung:\n${warnings.map(issue => `- ${issue.source}: ${issue.message}`).join("\n")}` : "");
  const subject = "Natürlicher Klimaschutz in Kommunen – Standortdaten";
  const parts = [`Subject: =?UTF-8?B?${base64(encode(subject)).replaceAll("\r\n", "")}?=`,
    "MIME-Version: 1.0", "X-Unsent: 1", `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", base64(encode(body))];
  const files = perMeasure("utm");
  files.push(await workbook(base, sorted));
  if (originalExcel) {
    files.push({ name: `${base}_Punktvorlage.xlsx`, type: excelMime, bytes: new Uint8Array(await originalExcel.arrayBuffer()) });
  }
  for (const file of files) parts.push(`--${boundary}`, `Content-Type: ${file.type}`,
    "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${file.name}"`, "", base64(file.bytes));
  parts.push(`--${boundary}--`, "");
  save({ name: `${base}_Einreichung.eml`, type: "message/rfc822", bytes: encode(parts.join("\r\n")) });
  return { message: "Öffnen Sie den E-Mail-Entwurf, ergänzen Sie die Empfängeradresse und prüfen Sie die Anhänge. Es wurde nichts versendet.", backup: true };
}
