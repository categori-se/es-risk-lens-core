import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {chmodSync, lstatSync} from 'node:fs';
import {join} from 'node:path';
import {normalizeWorkspaceNotebookBody, workspaceNotebookProjection} from './workspace-notebooks.mjs';

const fail = (status, message) => {throw Object.assign(new Error(message), {status});};
const identifier = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value)) fail(400, 'Choose an exact notebook identifier.');
  return value;
};

/** Local account routing serves one computer owner; it is not hosted identity. */
export function createLocalWorkspaceNotebookStore({directory, accountId, custodyId, getProject}) {
  for (const name of ['workspace-notebooks.sqlite', 'workspace-notebooks.sqlite-wal', 'workspace-notebooks.sqlite-shm']) {
    try {
      const stat = lstatSync(join(directory, name));
      if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) fail(409, 'Notebook storage cannot use linked files.');
    } catch (error) {if (error.code !== 'ENOENT') throw error;}
  }
  const path = join(directory, 'workspace-notebooks.sqlite'), db = new DatabaseSync(path);
  const schema = db.prepare('PRAGMA user_version').get().user_version;
  if (schema !== 0 && schema !== 1) {db.close();fail(409, 'Unsupported local notebook storage schema.');}
  try {
    db.exec('PRAGMA user_version=1; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS notebook_custody (id INTEGER PRIMARY KEY CHECK(id=1), custody_id TEXT NOT NULL); CREATE TABLE IF NOT EXISTS notebooks (id TEXT PRIMARY KEY, json TEXT NOT NULL);');
    const custody = db.prepare('SELECT custody_id FROM notebook_custody WHERE id=1').get();
    if (custody && custody.custody_id !== custodyId) fail(409, 'The notebook database belongs to another storage account.');
    if (!custody) db.prepare('INSERT INTO notebook_custody (id,custody_id) VALUES (1,?)').run(custodyId);
    chmodSync(path, 0o600);
  } catch (error) {db.close();throw error;}
  const checkProject = projectId => {if (projectId) getProject(identifier(projectId));};
  const read = notebookId => {
    const row = db.prepare('SELECT json FROM notebooks WHERE id=?').get(identifier(notebookId));
    if (!row) fail(404, 'This private notebook is unavailable in the selected account.');
    const value = JSON.parse(row.json);
    if (value.id !== notebookId || value.accountId !== accountId || value.ownerUserId !== 'local-owner' || value.visibility !== 'private')
      fail(409, 'Notebook custody is inconsistent with the selected account.');
    checkProject(value.projectId);return value;
  };
  const transaction = work => {db.exec('BEGIN IMMEDIATE');try {const value = work();db.exec('COMMIT');return value;} catch (error) {db.exec('ROLLBACK');throw error;}};
  return {
    list(query = {}) {
      if (!query || typeof query !== 'object' || Array.isArray(query) || Object.keys(query).some(name => name !== 'after')) fail(400, 'Use a notebook page cursor only.');
      const after = query.after === undefined ? '' : identifier(query.after);
      const rows = db.prepare('SELECT id FROM notebooks WHERE id>? ORDER BY id LIMIT 21').all(after), page = rows.slice(0, 20);
      const notebooks = page.map(row => workspaceNotebookProjection(read(row.id), {summary: true}));
      return {notebooks, hasMore: rows.length > 20, nextCursor: rows.length > 20 ? page.at(-1).id : null};
    },
    create(body) {
      const content = normalizeWorkspaceNotebookBody(body, {fail});checkProject(content.projectId);
      return transaction(() => {
        const at = new Date().toISOString(), value = {id: randomUUID(), accountId, ownerUserId: 'local-owner', revision: 1,
          ...content, createdAt: at, updatedAt: at, visibility: 'private'};
        db.prepare('INSERT INTO notebooks (id,json) VALUES (?,?)').run(value.id, JSON.stringify(value));
        return {notebook: workspaceNotebookProjection(value)};
      });
    },
    get(notebookId) {return {notebook: workspaceNotebookProjection(read(notebookId))};},
    save(notebookId, body) {
      const content = normalizeWorkspaceNotebookBody(body, {saving: true, fail});checkProject(content.projectId);
      return transaction(() => {
        const previous = read(notebookId);
        if (previous.revision !== body.expectedRevision) fail(409, 'This notebook changed. Reopen it before saving; retain your draft for review.');
        const value = {...previous, ...content, revision: previous.revision + 1, updatedAt: new Date().toISOString()};
        db.prepare('UPDATE notebooks SET json=? WHERE id=?').run(JSON.stringify(value), value.id);
        return {notebook: workspaceNotebookProjection(value)};
      });
    },
    close() {db.close();}
  };
}
