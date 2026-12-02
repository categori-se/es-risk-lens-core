// One notebook catalogue; type, source format, folder and access are separate.
export const notebookType = row => row.purpose === 'research' || row.editor === 'project-notes' ? 'research' : 'general';
export const notebookTypeLabel = row => notebookType(row) === 'research' ? 'Research' : 'General';
export function projectNotesSummary({id,accountId,projectId,projectName,notebook={},notes='',href,accessLabel}) {
  const entries=Array.isArray(notebook.sourceNotes)?notebook.sourceNotes:[];
  if(!entries.length && !String(notebook.research_notes||'').trim() && !String(notes||'').trim())return null;
  const updatedAt=entries.map(note=>note.updatedAt).filter(value=>typeof value==='string'&&Number.isFinite(Date.parse(value))).sort().at(-1)||'';
  return {id,accountId,projectId,projectName,title:`${projectName} — Research notebook`,purpose:'research',editor:'project-notes',formatLabel:'Project notes',updatedAt,href,accessLabel};
}
