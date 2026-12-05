import {documentProjectScope} from './document-project-association.js';
import {demoProjectGroups} from "./demo-project-groups.js";
import {getSourceProvenance} from "./source-reference-provenance.js";
import {documentFileDisplay} from './document-display-name.js';
import {accountUsageRole} from './account-policy.js';

// Presentation identities and dated public transaction references. They are not
// account IDs, permissions, mandates, findings or a statement of current debt.
const freeze = value => {if (value && typeof value === "object" && !Object.isFrozen(value)) {Object.freeze(value);Object.values(value).forEach(freeze);}return value;};
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => typeof value === "string" ? value : "";
const unique = values => [...new Set(values)];
const copy = value => structuredClone(value);
const publicSourceFor = url => {if (!url) return null;try {return getSourceProvenance(url);} catch {return null;}};

export const institutionDirectory = freeze([]);
const institutions = new Map(institutionDirectory.map(item => [item.id, item]));

export function getInstitution(id) {return institutions.get(id) || null;}

// Deliberate identity associations for the existing fixtures. No label matching,
// custody UUID guessing, or generation of accounts from a financier roster.
const bindings = freeze({});
const accountInstitutions = freeze({});
const groups = new Map(demoProjectGroups.map(group => [group.id, group]));
const profiles = new Map();
const projectId = project => text(project?.project_id || project?.id);
const accountIdOf = project => text(project?.account_id || project?.accountId);
function binding(project) {
  const id = typeof project === "string" ? project : projectId(project);
  if (Object.hasOwn(bindings, id)) return {canonicalProjectId: bindings[id][0], institutionId: bindings[id][1]};
  if (!object(project)) return null;
  const explicit = text(project.institution_id || project.institutionId);
  // An invalid explicit identity fails closed rather than falling back to an
  // account association that could conceal the conflict.
  const institutionId = explicit || accountInstitutions[accountIdOf(project)] || "";
  if (!getInstitution(institutionId)) return null;
  return {canonicalProjectId: text(project.canonical_project_id || project.canonicalProjectId) || id, institutionId};
}
const source = (canonicalId, id) => {
  const item = profiles.get(canonicalId)?.sources.find(item => item.id === id);
  if (!item) throw Error(`Missing verified public transaction source: ${canonicalId}/${id}`);
  return {id: `${canonicalId}:${id}`, title: item.title, url: item.url, ...(item.publisher ? {publisher: item.publisher} : {}), ...(item.locator ? {locator: item.locator} : {})};
};
const reference = (canonicalId, url) => {
  const item = profiles.get(canonicalId)?.publicReferences.find(item => item.url === url);
  if (!item) throw Error(`Missing verified public transaction reference: ${url}`);
  return {title: item.title, url: item.url, ...(item.publisher ? {publisher: item.publisher} : {}), ...(item.locator ? {locator: item.locator} : {})};
};
const transaction = (canonicalProjectId, institutionId, id, title, fields) => ({id, canonicalProjectId, institutionId, title, externalId: null, phaseId: null, role: "unspecified", status: "disclosed", date: null, dateBasis: "No exact transaction date established here.", note: "Dated public context; no current outstanding exposure, account access or compliance conclusion is inferred.", ...fields});
const transactionReferences = freeze([]);
const transactionsFor = (canonical, institution) => transactionReferences.filter(item => item.canonicalProjectId === canonical && item.institutionId === institution);

function inputRecords(input) {
  if (Array.isArray(input)) return input;
  if (object(input) && Array.isArray(input.reviews)) return input.reviews;
  if (object(input) && Array.isArray(input.projects)) return input.projects;
  return input ? [input] : [];
}

/** Public identity chips for only the supplied records. A group roster alone does not expand records. */
export function getProjectInstitutions(input) {
  const result = new Map();
  for (const project of inputRecords(input)) {
    const match = binding(project);if (!match) continue;
    const institution = getInstitution(match.institutionId), id = typeof project === "string" ? project : projectId(project);
    if (!id) continue;
    if (!result.has(institution.id)) result.set(institution.id, {...copy(institution), institutionId: institution.id, institution: copy(institution), href: `/institution?id=${encodeURIComponent(institution.id)}`, visibleProjectIds: [], transactions: []});
    const entry = result.get(institution.id);entry.visibleProjectIds.push(id);
    for (const transaction of transactionsFor(match.canonicalProjectId, institution.id)) if (!entry.transactions.some(item => item.id === transaction.id)) entry.transactions.push(copy(transaction));
  }
  return freeze([...result.values()].map(item => ({...item, visibleProjectIds: unique(item.visibleProjectIds)})));
}

function safeSourceUrl(value) {
  try {const url = new URL(value);return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? value : "";} catch {return "";}
}
const field = (value, keys) => keys.map(key => text(value?.[key])).find(Boolean) || "";
function fileProjection(report, project, canonicalProjectId) {
  const id = field(report, ["report_id", "artifact_id", "document_id", "id"]), pid = projectId(project);
  if (!id) return null;
  const ownerInput = object(report.owner) ? report.owner : {}, sharingInput = object(report.sharing) ? report.sharing : {}, retentionInput = object(report.retention) ? report.retention : {};
  const ownerAccount = field(ownerInput, ["accountId", "account_id"]) || text(report.account_id) || accountIdOf(project);
  const ownerName = field(ownerInput, ["name"]);
  const owner = {status: ownerAccount || ownerName ? "recorded" : "unknown", ...(ownerAccount ? {accountId: ownerAccount} : {}), ...(ownerName ? {name: ownerName} : {})};
  const sharing = {status: ["owned", "shared"].includes(sharingInput.status) ? sharingInput.status : "unknown"};
  if (text(sharingInput.label)) sharing.label = sharingInput.label;
  if (object(sharingInput.sourceOwner)) sharing.sourceOwner = {accountId: field(sharingInput.sourceOwner, ["accountId", "account_id"]), name: field(sharingInput.sourceOwner, ["name"])};
  const metadata = {...(object(report.original_metadata) ? report.original_metadata : {}), ...(object(report.source_metadata) ? report.source_metadata : {})};
  const sourceUrl = safeSourceUrl(field(report.provenance, ["sourceUrl"]) || field(report, ["source_url", "sourceUrl"]) || field(metadata, ["sourceUrl", "source_url"]));
  const original = object(report.original) ? report.original : {}, originalReference = object(original.reference) ? original.reference : {};
  // The hosted upload API records an immutable verified original independently
  // from source metadata. Its ready receipt supplies the pin, not a source URL.
  const originalVersionId = field(originalReference, ["version_id"]) || field(original, ["version_id"]);
  const originalHash = field(original, ["sha256"]) || field(originalReference, ["sha256"]);
  const originalResourceId = field(originalReference, ["resource_id"]);
  const readyOriginal = report.content_state === "ready" && originalVersionId && /^[a-f0-9]{64}$/.test(originalHash) && (!originalResourceId || originalResourceId === id);
  const versionId = field(retentionInput, ["versionId"]) || (readyOriginal ? originalVersionId : ""), sha256 = field(retentionInput, ["sha256"]) || (readyOriginal ? originalHash : ""), validPin = versionId && /^[a-f0-9]{64}$/.test(sha256);
  let status = "unverified";
  if (retentionInput.status === "retained" && validPin || !retentionInput.status && readyOriginal && validPin) status = "retained";
  else if (retentionInput.status === "registered") status = "registered";
  else if (sourceUrl) status = "source_link";
  const labels = {retained: "Retained version recorded; current access requires verification", registered: "Registered reference; retained bytes not established", source_link: "Source link; retained bytes not established", unverified: "Retention unverified"};
  const retention = {status, label: labels[status], availability: text(retentionInput.availability) || "not_checked", ...(versionId ? {versionId} : {}), ...(/^[a-f0-9]{64}$/.test(sha256) ? {sha256} : {})};
  const provenanceInput = object(report.provenance) ? report.provenance : {};
  const provenance = {publisher: field(provenanceInput, ["publisher"]) || field(report, ["publisher"]) || field(metadata, ["publisher"]), sourceUrl, sourceHost: sourceUrl ? new URL(sourceUrl).hostname : "", custodyAccountId: ownerAccount, recordedScope: field(metadata,["documentScope", "projectScope", "sourceScope"]), locator: field(provenanceInput, ["locator"]) || field(report, ["locator"]), capturedAt: field(provenanceInput, ["capturedAt"]) || field(retentionInput, ["capturedAt"])};
  const display=documentFileDisplay(report);
  return {id, key: JSON.stringify([pid, id]), projectId: pid, canonicalProjectId, title: display.title, filename: display.filename, filenameBasis:display.filenameBasis, filenameNote:display.filenameNote, type: field(original,["content_type"]) || field(report, ["content_type", "mediaType", "mime_type", "type"]), documentDate: field(report, ["documentDate", "document_date"]) || field(metadata, ["documentDate", "document_date"]), owner, sharing, retention, provenance, publicSource: publicSourceFor(sourceUrl), rightsHolder: field(report, ["rightsHolder", "rights_holder"]) || null, attribution: field(report, ["attribution"]) || field(provenanceInput, ["attribution"]) || null, record: copy(report)};
}

/**
 * Caller supplies already-authorized project and report records. Catalog metadata
 * never discovers private contexts, files or accounts. This pure model performs
 * no authorization check and grants nothing; reauthorize every later operation.
 */
export function buildInstitutionPortfolio({institutionId, accountId, accounts = [], projects = [], reports = [], accountFileProjectIds, directDocuments = []} = {}) {
  let institution = institutionId ? getInstitution(institutionId) : null, fallback = false;
  if (!institutionId && typeof accountId === "string") {
    const account = Array.isArray(accounts) && accounts.find(item => object(item) && text(item.account_id || item.id) === accountId);
    if (account) {institution = {id: `account:${accountId}`, name: text(account.name) || accountId, shortName: text(account.name) || accountId, kind: "custody_account", accountId};fallback = true;}
  }
  const notes = ["Only the supplied visible project and file records appear here. Public transaction references do not grant access to another account or its records.", "Historical, proposed, unsigned and cancelled financing are distinct. Transaction counts include disclosed amendments where listed; they do not sum loans, guarantees or current exposure.", "Document custody, sharing and retention remain unverified unless explicitly recorded. A public source link is not proof of archived bytes."];
  if (!institution) return freeze({institution: null, projects: [], transactions: [], reports: [], files: [], summary: {projectCount: 0, projectRecordCount: 0, transactionCount: 0, fileCount: 0, retainedFileCount: 0}, notes: [...notes, "The selected institution or accessible account was not identified."]});
  const viewpointAccount=accounts.find(account=>object(account)&&text(account.account_id||account.id)===accountId)||accounts.find(account=>object(account)&&account.institution_reference_id===institutionId);
  const usageRole=accountUsageRole(viewpointAccount||{institution_reference_id:institution.id});
  institution={...institution,accountUsageRole:usageRole,account_usage_role:usageRole};
  const selected = [], selectedIds = new Set();
  const fileProjectIds=Array.isArray(accountFileProjectIds)?new Set(accountFileProjectIds):null;
  for (const project of Array.isArray(projects) ? projects : []) {
    if (!object(project) || !projectId(project) || selectedIds.has(projectId(project))) continue;
    const match = binding(project);
    if (fallback ? fileProjectIds ? !fileProjectIds.has(projectId(project)) : accountIdOf(project) !== accountId : match?.institutionId !== institution.id) continue;
    selected.push({project, canonicalProjectId: match?.canonicalProjectId || text(project.canonical_project_id || project.canonicalProjectId) || projectId(project)});
    selectedIds.add(projectId(project));
  }
  const entries = new Map();
  for (const {project, canonicalProjectId} of selected) {
    let entry = entries.get(canonicalProjectId);
    if (!entry) {
      const group = groups.get(canonicalProjectId);
      entry = {canonicalProjectId, name: group?.name || text(project.name) || canonicalProjectId, country: group?.country || text(project.country), sector: group?.sector || text(project.sector), records: [], visibleProjectIds: [], transactions: [], reports: [], files: []};entries.set(canonicalProjectId, entry);
    }
    entry.records.push(copy(project));entry.visibleProjectIds.push(projectId(project));
  }
  const selectedById = new Map(selected.map(item => [projectId(item.project), item]));
  const seenFiles = new Set();
  for (const report of Array.isArray(reports) ? reports : []) {
    if (!object(report)) continue;
    const filing=report.artifact_id?documentProjectScope(report):null;
    if(report.document_project_association&&!filing)continue;
    const selection = selectedById.get(filing?.projectId||text(report.project_id || report.projectId));if (!selection) continue;
    // A contradictory explicit account field does not belong to this visible
    // project's file list, even if a report ID or canonical name happens to match.
    const reportAccount = filing?.accountId||text(report.account_id || report.accountId), projectAccount = accountIdOf(selection.project);
    if (reportAccount && projectAccount && reportAccount !== projectAccount) continue;
    const file = fileProjection(report, selection.project, selection.canonicalProjectId);
    if (!file || seenFiles.has(file.key)) continue;
    seenFiles.add(file.key);const entry = entries.get(selection.canonicalProjectId);entry.reports.push(copy(report));entry.files.push(file);
  }
  for (const entry of entries.values()) {
    if (!fallback) entry.transactions = transactionsFor(entry.canonicalProjectId, institution.id).map(item => ({...copy(item), visibleProjectIds: [...entry.visibleProjectIds]}));
    else {
      const seen = new Set();
      for (const record of entry.records) for (const transaction of Array.isArray(record.transactions) ? record.transactions : []) {
        const id = text(transaction?.id || transaction?.transaction_id);
        if (!object(transaction) || !id || seen.has(id) ||
          (transaction.project_id && transaction.project_id !== projectId(record)) ||
          (transaction.account_id && transaction.account_id !== accountIdOf(record))) continue;
        seen.add(id);entry.transactions.push({...copy(transaction), id, visibleProjectIds:[projectId(record)]});
      }
    }
    if (!entry.transactions.length) entry.transactionNote = fallback ? "No institution transaction was inferred from this custody account's name or records." : "No independently identified financing transaction is added for this context.";
  }
  const projected = [...entries.values()], files = projected.flatMap(item => item.files), transactions = projected.flatMap(item => item.transactions), directFiles=[];
  if(fallback){
    const describe=file=>{
      const sourceAccountId=text(file.record.account_id||file.record.accountId)||accountIdOf(selectedById.get(file.projectId)?.project);
      const sourceAccount=accounts.find(item=>text(item.account_id||item.id)===sourceAccountId);
      file.accountContext={kind:sourceAccountId===accountId?'native':'external',accountId:sourceAccountId,accountName:text(sourceAccount?.name)||'Another Account'};
      return file;
    };
    files.forEach(describe);
    for(const document of Array.isArray(directDocuments)?directDocuments:[]){
      if(!object(document)||!text(document.artifact_id)||!text(document.project_id)||!text(document.account_id)||selectedById.has(document.project_id))continue;
      const file=fileProjection(document,{project_id:document.project_id,account_id:document.account_id},'');
      if(!file||seenFiles.has(file.key))continue;
      seenFiles.add(file.key);file.documentOnly=true;describe(file);directFiles.push(file);files.push(file);
    }
  }
  if (fallback) notes.push(fileProjectIds?"File visibility follows your authorized project and document access. Records from other accounts keep their source custody; visibility here does not transfer ownership or establish an account-to-account sharing agreement.":"This page is an exact accessible-account view. Its name is not a verified institutional identity and does not merge it with a catalog institution.");
  return freeze({institution: copy(institution), projects: projected, transactions, ...(fallback ? {fileAccounts: accounts.filter(account => object(account) && text(account.account_id || account.id)).map(account => ({accountId: text(account.account_id || account.id), name: text(account.name) || text(account.account_id || account.id),accountUsageRole:accountUsageRole(account)}))} : {}), reports: projected.flatMap(item => item.reports), files, directFiles,
    summary: {projectCount: projected.length, projectRecordCount: selected.length, transactionCount: transactions.length, fileCount: files.length, retainedFileCount: files.filter(file => file.retention.status === "retained").length}, notes});
}

// Explicit process-level user configuration; metadata grants no custody or access.
export function registerInstitutionDefinition(value){if(!value||typeof value.id!=="string"||!value.id||value.id.length>192||typeof value.name!=="string"||!value.name.trim()||value.name.length>1024||institutions.has(value.id))throw Error("Supply a new institution identifier and name from your permitted configuration.");const definition=freeze(structuredClone(value));institutions.set(value.id,definition);return definition;}
