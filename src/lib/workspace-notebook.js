// Native starter syntax adapted from OpenGeo app/src/lib/publicationDrafts.js.
// These portable authored sources contain no source-document custody or grants.
import {parseNotebookCells} from './workspace-notebook-cells.js';

export const notebookMaxBytes = 150000;
export const notebookMaxFiles = 64;
export const notebookFormats = Object.freeze([
  {id: "observable", label: "Observable Notebook", description: "Native Notebook Kit HTML with Markdown and JavaScript cells.", entryPath: "index.html"},
  {id: "framework", label: "Observable Framework", description: "A Framework source project with Markdown, configuration and package metadata.", entryPath: "src/index.md"},
  {id: "jupyter", label: "Jupyter / IPython", description: "Native Python notebook source. Edit cells and retain saved outputs.", entryPath: "index.ipynb"},
  {id: "r", label: "R Notebook", description: "Native Jupyter notebook source for R using IRkernel.", entryPath: "index.ipynb"}
].map(value => Object.freeze(value)));

const encoder = new TextEncoder();
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (message, status = 400) => {throw Object.assign(new TypeError(message), {status, statusCode: status});};
const formatFor = value => notebookFormats.find(format => format.id === value) || fail("Choose a supported notebook format.");
const json = value => JSON.stringify(value, null, 2) + "\n";
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[character]));

function titleFor(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 300 || /[\x00-\x1f\x7f]/.test(value)) fail("Enter a notebook title of at most 300 characters.");
  return value.trim();
}

function keys(value, allowed, label) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) fail(`${label} contains unsupported fields.`);
}

function pathFor(value) {
  if (typeof value !== "string" || !value || value.length > 240 || /[\x00-\x1f\x7f\\:%?#]/.test(value) || value.startsWith("/") ||
      value.split("/").some(part => !part || [".", "..", ".git", "node_modules", ".observablehq"].includes(part))) fail("Notebook files need safe relative paths without traversal or installed dependencies.");
  return value;
}

/** Construct source only; saving, installing, building and execution are separate. */
export function createNotebookSource({format, title}) {
  const selected = formatFor(format), name = titleFor(title);
  if (format === "observable") return {files: [{path: selected.entryPath, content:
    `<!doctype html>\n<notebook>\n<title>${escapeHtml(name)}</title>\n</notebook>\n`}]};
  if (format === "framework") return {files: [
    {path: selected.entryPath, content: ""},
    {path: "observablehq.config.js", content: `export default {\n  title: ${JSON.stringify(name)},\n  root: "src"\n};\n`},
    {path: "package.json", content: json({name: "notebook-project", private: true, type: "module", scripts: {dev: "observable preview", build: "observable build"}, dependencies: {"@observablehq/framework": "1.13.4"}})}
  ]};
  const r = format === "r";
  return {files: [{path: selected.entryPath, content: json({nbformat: 4, nbformat_minor: 5,
    metadata: {kernelspec: {name: r ? "ir" : "python3", display_name: r ? "R" : "Python 3", language: r ? "R" : "python"}, language_info: {name: r ? "R" : "python"}},
    cells: []
  })}]};
}

const notebookText = value => typeof value === "string" || Array.isArray(value) && value.every(line => typeof line === "string");
function validateJupyter(source, format) {
  let notebook;
  try {notebook = JSON.parse(source.replace(/^\uFEFF/, ""));} catch {fail("Choose valid Jupyter notebook JSON in nbformat 4.");}
  if (!object(notebook) || notebook.nbformat !== 4 || !Number.isInteger(notebook.nbformat_minor) || notebook.nbformat_minor < 0 || !object(notebook.metadata) || !Array.isArray(notebook.cells) || notebook.cells.length > 1000) fail("Choose a Jupyter notebook in nbformat 4 with at most 1,000 cells.");
  const ids = new Set();
  for (const cell of notebook.cells) {
    if (!object(cell) || !["markdown", "code", "raw"].includes(cell.cell_type) || !object(cell.metadata) || !notebookText(cell.source) ||
        cell.attachments !== undefined && !object(cell.attachments)) fail("The notebook contains an invalid cell.");
    if (cell.id !== undefined) {
      if (typeof cell.id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(cell.id) || ids.has(cell.id)) fail("Notebook cell IDs must be valid and unique.");
      ids.add(cell.id);
    }
    if (cell.cell_type === "code" && (!Array.isArray(cell.outputs) || cell.execution_count !== null && (!Number.isInteger(cell.execution_count) || cell.execution_count < 0))) fail("Code cells must retain valid saved outputs and execution counts.");
  }
  const languages = [notebook.metadata.language_info?.name, notebook.metadata.kernelspec?.language].filter(value => value !== undefined);
  if (languages.some(value => typeof value !== "string" || value.length > 100)) fail("Notebook language metadata is invalid.");
  const r = languages.some(value => value.toLowerCase() === "r") || notebook.metadata.kernelspec?.name === "ir";
  if (format === "r" && (!r || languages.some(value => value.toLowerCase() !== "r")) || format === "jupyter" && r) fail("The notebook language must match the selected Python/Jupyter or R format.");
}

/** Strict authored content boundary shared by local and hosted persistence. */
export function normalizeNotebookInput(value) {
  keys(value, ["title", "format", "projectId", "purpose", "files"], "Notebook content");
  const title = titleFor(value.title), selected = formatFor(value.format);
  const projectId = value.projectId === undefined ? "" : value.projectId;
  if (typeof projectId !== "string" || projectId.length > 192 || projectId && !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(projectId)) fail("Choose a valid project reference.");
  if (value.purpose !== undefined && !['general','research'].includes(value.purpose)) fail('Choose General or Research as the notebook type.');
  if (value.purpose === 'research' && !projectId) fail('A Research notebook belongs in a project folder. Choose a project.');
  if (!Array.isArray(value.files) || !value.files.length || value.files.length > notebookMaxFiles) fail(`Notebook source must contain between 1 and ${notebookMaxFiles} files.`);
  const paths = new Set();
  const files = value.files.map(file => {
    keys(file, ["path", "content"], "Notebook file");
    const path = pathFor(file.path);
    if (paths.has(path.toLowerCase())) fail("Notebook file paths must be unique.");
    paths.add(path.toLowerCase());
    if (typeof file.content !== "string" || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(file.content)) fail("Notebook files must contain text source.");
    return {path, content: file.content};
  });
  const entry = files.find(file => file.path === selected.entryPath);
  if (!entry) fail(`Include the ${selected.entryPath} notebook entry file.`);
  if (selected.id !== "framework" && files.length !== 1) fail("This notebook format retains one native source file. Use a Framework project for multiple source files.");
  const normalized = {title, format: selected.id, projectId, ...(value.purpose === undefined ? {} : {purpose:value.purpose}), files};
  if (encoder.encode(JSON.stringify(normalized)).byteLength > notebookMaxBytes) fail(`Notebook source is limited to ${notebookMaxBytes.toLocaleString("en-US")} bytes of JSON.`, 413);
  if (selected.id === "jupyter" || selected.id === "r") validateJupyter(entry.content, selected.id);
  if (selected.id === "observable") {
    try {parseNotebookCells("observable", entry.content);}
    catch (error) {fail(`Choose native Observable Notebook Kit HTML. ${error.message}`);}
  }
  return normalized;
}

// Deterministic, uncompressed ZIP for the bounded UTF-8 source tree. No build
// files, dependencies, credentials or other project contents are read or copied.
const crcTable = Uint32Array.from({length: 256}, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  return value >>> 0;
});
function zipSource(files) {
  const chunks = [], directories = [];let offset = 0;
  for (const file of [...files].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)) {
    const name = encoder.encode(file.path), bytes = encoder.encode(file.content);let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ crc >>> 8;
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = new Uint8Array(30), header = new Uint8Array(46), l = new DataView(local.buffer), h = new DataView(header.buffer);
    l.setUint32(0, 0x04034b50, true);l.setUint16(4, 20, true);l.setUint16(6, 0x800, true);l.setUint16(12, 33, true);
    l.setUint32(14, crc, true);l.setUint32(18, bytes.length, true);l.setUint32(22, bytes.length, true);l.setUint16(26, name.length, true);
    h.setUint32(0, 0x02014b50, true);h.setUint16(4, 20, true);h.setUint16(6, 20, true);h.setUint16(8, 0x800, true);h.setUint16(14, 33, true);
    h.setUint32(16, crc, true);h.setUint32(20, bytes.length, true);h.setUint32(24, bytes.length, true);h.setUint16(28, name.length, true);h.setUint32(42, offset, true);
    chunks.push(local, name, bytes);directories.push(header, name);offset += local.length + name.length + bytes.length;
  }
  const directorySize = directories.reduce((sum, part) => sum + part.length, 0), end = new Uint8Array(22), view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);view.setUint16(8, files.length, true);view.setUint16(10, files.length, true);view.setUint32(12, directorySize, true);view.setUint32(16, offset, true);
  const result = new Uint8Array(offset + directorySize + end.length);let position = 0;
  for (const part of [...chunks, ...directories, end]) {result.set(part, position);position += part.length;}
  return result;
}

/** Download original native source; no source or kernel is executed. */
export function notebookDownload(notebook) {
  const normalized = normalizeNotebookInput(Object.fromEntries(["title", "format", "projectId", "files"].map(key => [key, notebook[key]])));
  const stem = normalized.title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "notebook";
  if (normalized.format === "framework") return {filename: `${stem}.zip`, mimeType: "application/zip", bytes: zipSource(normalized.files)};
  const html = normalized.format === "observable";
  return {filename: `${stem}.${html ? "html" : "ipynb"}`, mimeType: html ? "text/html; charset=utf-8" : "application/x-ipynb+json", bytes: encoder.encode(normalized.files[0].content)};
}
