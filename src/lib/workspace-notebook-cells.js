// Native document editing only: these adapters never evaluate notebook source.
// The separate cell/source views follow the same approach as the local
// docs-manager project; all parsing here is dependency-free and inert.
export const MAX_NOTEBOOK_SOURCE_BYTES = 2 * 1024 * 1024;
export const MAX_NOTEBOOK_CELLS = 1000;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nativeId = /^[A-Za-z0-9_-]{1,64}$/;
const staleKey = 'esia_workspace_outputs_stale';
const languages = new Map([
  ['module', 'javascript'], ['text/javascript', 'javascript'], ['application/javascript', 'javascript'],
  ['application/vnd.observable.javascript', 'javascript'], ['text/x-typescript', 'typescript'],
  ['text/x-python', 'python'], ['text/x-r', 'r'], ['application/sql', 'sql'],
  ['text/html', 'html'], ['text/markdown', 'markdown']
]);
const observableTypes = new Map([
  ['js', 'module'], ['ts', 'text/x-typescript'], ['ojs', 'application/vnd.observable.javascript'],
  ['md', 'text/markdown'], ['html', 'text/html'], ['tex', 'application/x-tex'],
  ['dot', 'text/vnd.graphviz'], ['sql', 'application/sql'], ['sql.view', 'application/sql+view'],
  ['node', 'application/vnd.node.javascript'], ['python', 'text/x-python'], ['r', 'text/x-r']
]);
const observableModes = new Map([...observableTypes].map(([mode, type]) => [type, mode]));

function boundedSource(source) {
  if (typeof source !== 'string') throw new Error('Notebook source must be text.');
  if (source.length > MAX_NOTEBOOK_SOURCE_BYTES || new TextEncoder().encode(source).length > MAX_NOTEBOOK_SOURCE_BYTES) {
    throw new Error('Notebook source must be no larger than 2 MiB.');
  }
  return source;
}

function text(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every(line => typeof line === 'string')) return value.join('');
  throw new Error('Notebook cell source must be text or an array of text lines.');
}

function requestedCells(cells) {
  if (!Array.isArray(cells) || cells.length > MAX_NOTEBOOK_CELLS) throw new Error('Use an array of no more than 1,000 notebook cells.');
  const ids = new Set();
  for (const cell of cells) {
    if (!isObject(cell) || typeof cell.id !== 'string' || !cell.id || cell.id.length > 128 || ids.has(cell.id)) {
      throw new Error('Each notebook cell needs a unique text id.');
    }
    if (!['markdown', 'code', 'raw'].includes(cell.type)) throw new Error('Choose Markdown, Code or Raw for the cell type.');
    boundedSource(cell.source);
    ids.add(cell.id);
  }
  return cells;
}

function jupyterDocument(source) {
  let document;
  try { document = JSON.parse(boundedSource(source).replace(/^\uFEFF/, '')); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error('Invalid Jupyter notebook JSON.');
    throw error;
  }
  if (!isObject(document) || document.nbformat !== 4 || !Number.isInteger(document.nbformat_minor) || document.nbformat_minor < 0 || !isObject(document.metadata) || !Array.isArray(document.cells)) {
    throw new Error('Use a Jupyter notebook in nbformat 4 with metadata and a cells array.');
  }
  if (document.cells.length > MAX_NOTEBOOK_CELLS) throw new Error('Use no more than 1,000 notebook cells.');
  const ids = new Set();
  const language = document.metadata.language_info?.name || document.metadata.kernelspec?.language || 'python';
  const cells = document.cells.map((cell, index) => {
    if (!isObject(cell) || !['markdown', 'code', 'raw'].includes(cell.cell_type) || !isObject(cell.metadata)) throw new Error(`Cell ${index + 1} has an invalid type or metadata.`);
    if (cell.id !== undefined && (typeof cell.id !== 'string' || !nativeId.test(cell.id) || ids.has(cell.id))) throw new Error(`Cell ${index + 1} has an invalid or duplicate id.`);
    if (cell.id !== undefined) ids.add(cell.id);
    if (cell.cell_type === 'code' && (!Array.isArray(cell.outputs) || cell.execution_count !== null && (!Number.isInteger(cell.execution_count) || cell.execution_count < 0))) {
      throw new Error(`Cell ${index + 1} has invalid saved outputs or an execution count.`);
    }
    if (cell.attachments !== undefined && !isObject(cell.attachments)) throw new Error(`Cell ${index + 1} has invalid attachments.`);
    return {
      id: cell.id ?? `index:${index}`, type: cell.cell_type,
      language: cell.cell_type === 'code' ? String(language) : cell.cell_type,
      source: text(cell.source),
      ...(cell.cell_type === 'code' ? {outputs: cell.outputs, executionCount: cell.execution_count, outputsStale: document.metadata[staleKey] === true} : {}),
      native: cell
    };
  });
  return {document, cells};
}

// Read tags as strings and skip raw script bodies and comments. A script or
// <notebook> literal inside cell source cannot become markup in this parser.
function nextTag(source, start) {
  let cursor = start;
  while (cursor < source.length) {
    const index = source.indexOf('<', cursor);
    if (index < 0) return null;
    if (source.startsWith('<!--', index)) {
      const end = source.indexOf('-->', index + 4);
      if (end < 0) throw new Error('The notebook contains an unclosed HTML comment.');
      cursor = end + 3;
      continue;
    }
    const match = /^<(\/?)\s*([A-Za-z][\w:-]*)(?=[\s/>])/.exec(source.slice(index));
    if (!match) {cursor = index + 1; continue;}
    let quote = '';
    for (let end = index + match[0].length; end < source.length; end++) {
      const character = source[end];
      if (quote) {if (character === quote) quote = '';}
      else if (character === '"' || character === "'") quote = character;
      else if (character === '>') return {start: index, end: end + 1, raw: source.slice(index, end + 1), name: match[2].toLowerCase(), closing: Boolean(match[1]), attributeStart: match[0].length};
    }
    throw new Error('The notebook contains an unclosed HTML tag.');
  }
  return null;
}

function attribute(tag, name) {
  const pattern = /([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const attributes = tag.raw.slice(tag.attributeStart, -1);
  let match;
  while ((match = pattern.exec(attributes))) {
    if (match[1].toLowerCase() === name) return match[2] ?? match[3] ?? match[4] ?? '';
  }
}

function observableDocument(source) {
  boundedSource(source);
  let cursor = 0, opened = false, closed = false, closeStart, tag;
  const cells = [], ids = new Set();
  while ((tag = nextTag(source, cursor))) {
    cursor = tag.end;
    if (tag.name === 'notebook') {
      if (tag.closing) {
        if (!opened || closed) throw new Error('The Observable notebook has an unexpected closing tag.');
        closed = true; closeStart = tag.start;
      } else {
        if (opened) throw new Error('Use one Observable <notebook> document.');
        opened = true;
      }
    }
    if (tag.name !== 'script' || tag.closing) continue;
    const pattern = /<\/script\s*>/ig;
    pattern.lastIndex = tag.end;
    const end = pattern.exec(source);
    if (!end) throw new Error('A notebook cell is missing its closing </script> tag.');
    cursor = pattern.lastIndex;
    if (!opened || closed) continue;
    if (cells.length >= MAX_NOTEBOOK_CELLS) throw new Error('Use no more than 1,000 notebook cells.');
    const id = attribute(tag, 'id') || `index:${cells.length}`;
    if (id.length > 128 || ids.has(id)) throw new Error('Observable notebook cells must have unique ids.');
    ids.add(id);
    const nativeType = (attribute(tag, 'type') || 'module').toLowerCase();
    const body = source.slice(tag.end, end.index);
    cells.push({id, type: nativeType === 'text/markdown' ? 'markdown' : 'code', language: languages.get(nativeType) || nativeType,
      source: body.replace(/<\\(?=\\*\/script(?:\s|>))/gi, '<'), nativeType,
      mode: observableModes.get(nativeType) || (languages.get(nativeType) === 'javascript' ? 'js' : nativeType),
      pinned: attribute(tag, 'pinned') !== undefined, hidden: attribute(tag, 'hidden') !== undefined,
      ...(attribute(tag, 'output') !== undefined ? {output: attribute(tag, 'output')} : {}),
      ...(attribute(tag, 'database') !== undefined ? {database: attribute(tag, 'database')} : {}),
      ...(attribute(tag, 'format') !== undefined ? {format: attribute(tag, 'format')} : {}),
      native: {tag, end: cursor, body, close: end[0]}});
  }
  if (!opened || !closed) throw new Error('Use Observable Notebook Kit HTML with opening and closing <notebook> tags.');
  return {cells, closeStart};
}

export function parseNotebookCells(format, source) {
  boundedSource(source);
  const parsed = format === 'observable' ? observableDocument(source)
    : ['jupyter', 'r'].includes(format) ? jupyterDocument(source)
      : format === 'framework' ? {cells: []} : null;
  if (!parsed) throw new Error('Choose a supported notebook format.');
  return parsed.cells.map(({native, ...cell}) => cell);
}

function updateJupyter(source, cells) {
  const parsed = jupyterDocument(source), originals = new Map(parsed.cells.map(cell => [cell.id, cell]));
  const before = parsed.cells.filter(cell => cell.type === 'code').map(cell => [cell.id, cell.source]);
  let changed = parsed.cells.length !== cells.length;
  const next = cells.map((cell, index) => {
    const previous = originals.get(cell.id);
    if (!previous && !nativeId.test(cell.id)) throw new Error('New Jupyter cell ids must use 1–64 letters, numbers, hyphens or underscores.');
    const native = previous ? previous.native : {id: cell.id, metadata: {}, source: ''};
    if (previous?.type !== cell.type) {
      if (native.outputs?.length || cell.type === 'code' && Object.keys(native.attachments || {}).length) {
        throw new Error('This cell has saved outputs or attachments. Preserve its type, or deliberately clear those fields in the JSON source first.');
      }
      if (cell.type === 'code') {native.outputs = []; native.execution_count = null;}
      else {delete native.outputs; delete native.execution_count;}
    }
    if (!previous || previous.source !== cell.source) native.source = cell.source;
    native.cell_type = cell.type;
    changed ||= parsed.cells[index]?.id !== cell.id || previous?.type !== cell.type || previous?.source !== cell.source;
    return native;
  });
  if (!changed) return source;
  const after = cells.filter(cell => cell.type === 'code').map(cell => [cell.id, cell.source]);
  if (JSON.stringify(before) !== JSON.stringify(after)) parsed.document.metadata[staleKey] = true;
  parsed.document.cells = next;
  return boundedSource(JSON.stringify(parsed.document, null, 2) + '\n');
}

const escapeAttribute = value => value.replace(/[&"<>]/g, character => ({'&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;'}[character]));

// Edit only the selected attribute token. A string such as data-note="type=x"
// must never be mistaken for the script's actual type attribute.
function setObservableAttribute(open, name, value) {
  const tag = nextTag(open, 0), attributes = open.slice(tag.attributeStart, -1);
  const pattern = /([^\s=<>/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match;
  while ((match = pattern.exec(attributes))) {
    if (match[1].toLowerCase() !== name) continue;
    const start = tag.attributeStart + match.index, end = start + match[0].length;
    return open.slice(0, start) + (value === false ? '' : value === true ? name : `${name}="${escapeAttribute(value)}"`) + open.slice(end);
  }
  return value === false ? open : open.replace(/>$/, ` ${value === true ? name : `${name}="${escapeAttribute(value)}"`}>`);
}

function updateObservable(source, cells) {
  if (cells.some(cell => cell.type === 'raw')) throw new Error('Observable cells support Markdown or Code.');
  const parsed = observableDocument(source), originals = new Map(parsed.cells.map(cell => [cell.id, cell]));
  const render = cell => {
    const existing = originals.get(cell.id), previous = existing || (typeof cell.duplicateOf === 'string' ? originals.get(cell.duplicateOf) : null);
    if (!existing && !nativeId.test(cell.id)) throw new Error('New Observable cell ids must use 1–64 letters, numbers, hyphens or underscores.');
    const requestedMode = cell.type === 'code' && cell.mode && cell.mode !== 'md' ? cell.mode : null;
    if (requestedMode && !observableTypes.has(requestedMode) && requestedMode !== previous?.mode) throw new Error('Choose a supported Observable cell language.');
    for (const name of ['pinned', 'hidden']) if (cell[name] !== undefined && typeof cell[name] !== 'boolean') throw new Error(`Observable ${name} must be a boolean.`);
    const nativeType = cell.type === 'markdown' ? 'text/markdown' : requestedMode && observableTypes.has(requestedMode) && (requestedMode !== previous?.mode || previous?.type !== 'code') ? observableTypes.get(requestedMode) : previous?.type === 'code' ? previous.nativeType : 'module';
    const safeSource = cell.source.replace(/<(?=\\*\/script(?:\s|>))/gi, '<\\');
    if (!previous) return `<script id="${escapeAttribute(cell.id)}" type="${nativeType}"${cell.pinned ? ' pinned' : ''}${cell.hidden ? ' hidden' : ''}>${safeSource}</script>`;
    let open = previous.native.tag.raw;
    if (!existing) open = setObservableAttribute(open, 'id', cell.id);
    if (previous.nativeType !== nativeType) open = setObservableAttribute(open, 'type', nativeType);
    for (const name of ['pinned', 'hidden']) if (cell[name] !== undefined && cell[name] !== previous[name]) open = setObservableAttribute(open, name, cell[name]);
    return open + (previous.source === cell.source ? previous.native.body : safeSource) + previous.native.close;
  };
  if (!parsed.cells.length) return cells.length ? boundedSource(source.slice(0, parsed.closeStart) + cells.map(render).join('\n') + '\n' + source.slice(parsed.closeStart)) : source;
  let result = source.slice(0, parsed.cells[0].native.tag.start);
  for (let index = 0; index < Math.max(parsed.cells.length, cells.length); index++) {
    if (cells[index]) result += render(cells[index]);
    if (parsed.cells[index]) result += source.slice(parsed.cells[index].native.end, parsed.cells[index + 1]?.native.tag.start ?? parsed.closeStart);
    else result += '\n';
  }
  return boundedSource(result + source.slice(parsed.closeStart));
}

export function updateNotebookCells(format, source, cells) {
  requestedCells(cells);
  if (format === 'observable') return updateObservable(source, cells);
  if (['jupyter', 'r'].includes(format)) return updateJupyter(source, cells);
  throw new Error('Use the source-file editor for this notebook format.');
}
