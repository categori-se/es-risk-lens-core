import {ES_AI_ASSISTANT_PROFILES, ES_AI_EXECUTION_PROFILES} from './es-ai-contracts.js';
import {ES_AI_SKILLS} from './es-ai-skills.js';
import {intakeUrlContainsCredentials} from './transaction-intake.js';

// This is an application command language. It never evaluates JavaScript,
// starts a process, reads arbitrary local paths, or dispatches model inference.
// Public source uploads use only a file the user explicitly selects.
const MAX_COMMAND = 8000;
const MAX_ROWS = 200;
const OPEN_TARGETS = ['projects', 'assistant', 'engagements', 'files', 'library', 'templates', 'settings'];
const SECRET_KEY = /^(?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret(?:[_-]?key)?|token|password|authorization|credentials?|headers)$/i;
const SECRET_TEXT = /(?:--(?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret(?:[_-]?key)?|token|password|authorization|credentials?)(?:[=\s]|$)|["'](?:api[_-]?key|access[_-]?token|refresh[_-]?token|secret(?:[_-]?key)?|token|password|authorization|credentials?|headers)["']\s*:|\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|authorization)\s*=|\bsk-[A-Za-z0-9_-]{20,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bBearer\s+\S+|https?:\/\/[^\s/@]+:[^\s/@]+@)/i;
const fail = message => {throw new Error(message);};
const json = value => JSON.stringify(value, null, 2);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
const credentialUrl=value=>(String(value).match(/https?:\/\/[^\s"']+/gi)||[]).some(intakeUrlContainsCredentials);

export const APP_CONSOLE_COMMANDS = Object.freeze([
  {command:'help', usage:'help [COMMAND]', description:'Show commands and examples.'},
  {command:'context', usage:'context', description:'Show the current account, project and engagement.'},
  {command:'clear', usage:'clear', description:'Clear this console transcript.'},
  {command:'accounts', usage:'accounts', description:'List accounts you can access.'},
  {command:'projects', usage:'projects', description:'List projects in the selected account.'},
  {command:'engagements', usage:'engagements', description:'List engagements for the selected project.'},
  {command:'use', usage:'use account|project|engagement ID', description:'Select the console target account, project or engagement.'},
  {command:'open', usage:'open projects|assistant|engagements|files|library|templates|settings', description:'Open a workspace screen.'},
  {command:'intake template',usage:'intake template',description:'Print an account-bound transaction intake template.'},
  {command:'intake entities',usage:'intake entities',description:'List available shared project entities.'},
  {command:'intake list',usage:'intake list [--json \'{"limit":"20"}\']',description:'List saved intakes in the selected institution account.'},
  {command:'intake prepare',usage:'intake prepare --json \'{...}\'',description:'Identify a public transaction and assign it to a shared project.'},
  {command:'intake status',usage:'intake status --json \'{"id":"INTAKE_ID","offset":"0","limit":"20"}\'',description:'Read saved progress and one page of public records.'},
  {command:'intake advance',usage:'intake advance --json \'{"id":"INTAKE_ID","request_id":"REQUEST_ID","expected_revision":1}\'',description:'Run and save one bounded discovery or capture step.'},
  {command:'intake retry',usage:'intake retry --json \'{"id":"INTAKE_ID","request_id":"REQUEST_ID","expected_revision":1,"record_id":"RECORD_ID"}\'',description:'Retry one unresolved public record.'},
  {command:'intake link',usage:'intake link --json \'{"id":"INTAKE_ID","request_id":"REQUEST_ID","expected_revision":1,"expected_project_revision":1,"entity":{...}}\'',description:'Correct a transaction’s shared project assignment.'},
  {command:'intake observe',usage:'intake observe --json \'{"id":"INTAKE_ID","request_id":"REQUEST_ID","expected_revision":1,"url":"PUBLIC_URL","title":"Document title","recordType":"document","reason":"Observed source"}\'',description:'Add an observed missing source; association and permissions remain unreviewed.'},
  {command:'intake attach',usage:'intake attach --json \'{"id":"INTAKE_ID","request_id":"REQUEST_ID","expected_revision":1,"record_id":"RECORD_ID","artifact_id":"DOCUMENT_ID","source_version_id":"VERSION","source_sha256":"SHA256","reason":"Manual capture"}\'',description:'Link an exact retained public original in the same transaction project.'},
  {command:'intake upload',usage:'intake upload --json \'{"id":"INTAKE_ID","request_id":"REQUEST_ID","expected_revision":1,"expected_project_revision":1,"record_id":"RECORD_ID","reason":"Manual public capture","confirmed_public_source":true}\'',description:'Choose a public file up to 25 MB, upload it through the native service and attach its exact retained version.'},
  {command:'portfolio enable',usage:'portfolio enable --json \'{"enabled":true}\'',description:'Opt this account into Portfolio Context; owner authority required.'},
  {command:'corpus dossier',usage:'corpus dossier [--json \'{"section":"summary","offset":"0"}\']',description:'Read one page of source-backed records in the selected project.'},
  {command:'corpus custody',usage:'corpus custody [--json \'{"limit":"20"}\']',description:'List excluded file associations for a project you manage.'},
  {command:'corpus custody-history',usage:'corpus custody-history --json \'{"artifact_id":"DOCUMENT_ID","limit":"10"}\'',description:'Inspect retained custody decisions for one exact file.'},
  {command:'corpus custody-preview',usage:'corpus custody-preview --json \'{"artifact_id":"DOCUMENT_ID","operation":"exclude","reason":"channel_unproven_pending_review","rationale":"Source channel requires verification."}\'',description:'Preview a reversible active-file association correction.'},
  {command:'corpus custody-command',usage:'corpus custody-command --json \'{"request_id":"REQUEST_ID",...}\'',description:'Save the exact custody proposal returned by preview, with a stable request ID.'},
  {command:'corpus document-metadata',usage:'corpus document-metadata --json \'{"artifact_id":"DOCUMENT_ID"}\'',description:'Inspect cited, unreviewed metadata for one exact current source original.'},
  {command:'corpus document-attributes',usage:'corpus document-attributes --json \'{"artifact_id":"DOCUMENT_ID","expected_revision":1,"attributes":{"schemaVersion":1,"documentTypes":["esia"]},"note":"Source reviewed"}\'',description:'Save editable document purposes, roles and discovery attributes with revision history.'},
  {command:'corpus document-attribute-history',usage:'corpus document-attribute-history --json \'{"artifact_id":"DOCUMENT_ID"}\'',description:'Read a bounded page of document attribute corrections.'},
  {command:'corpus intake-read',usage:'corpus intake-read --json \'{"artifact_id":"DOCUMENT_ID"}\'',description:'Read one document’s current classification and account intake disposition.'},
  {command:'corpus intake-save',usage:'corpus intake-save --json \'{"artifact_id":"DOCUMENT_ID","request_id":"REQUEST_ID","expected_revision":1,"status":"confirmed","disposition":"included","attributes":{"schemaVersion":1,"documentTypes":["esia"]},"note":"Checked document classification"}\'',description:'Confirm, reclassify or exclude a document from intake; retain original bytes and source rights.'},
  {command:'corpus intake-history',usage:'corpus intake-history --json \'{"artifact_id":"DOCUMENT_ID","limit":"20"}\'',description:'Read a bounded page of retained intake classification decisions.'},
  {command:'corpus ownership-propose',usage:'corpus ownership-propose --json \'{"artifact_id":"DOCUMENT_ID","request_id":"REQUEST_ID","expected_revision":1,"destination_project_id":"DESTINATION_PROJECT_ID","expected_destination_revision":1,"note":"Observed account custody correction"}\'',description:'Propose an account custody correction for a visible associated transaction; never execute a transfer.'},
  {command:'corpus ownership-proposals',usage:'corpus ownership-proposals --json \'{"artifact_id":"DOCUMENT_ID","limit":"20"}\'',description:'Read retained ownership proposals with current access in both account contexts.'},
  {command:'corpus document-search',usage:'corpus document-search --json \'{"country":"Turkey","type":"esia","theme":"biodiversity"}\'',description:'Search one metadata batch across currently authorized project accounts; use after to continue.'},
  {command:'corpus source-review-context',usage:'corpus source-review-context --json \'{"artifact_id":"DOCUMENT_ID"}\'',description:'Get the exact native source anchor for a genuine identity, rights or applicability review.'},
  {command:'corpus read-review',usage:'corpus read-review --json \'{"request_id":"REVIEW_ID","candidate_id":"CANDIDATE_ID"}\'',description:'Read one signed decision and its original-source citations with current access checks.'},
  {command:'corpus institution-analysis',usage:'corpus institution-analysis',description:'Read the current institution and source analysis required before public safeguard capture.'},
  {command:'corpus institution-analysis-preview',usage:'corpus institution-analysis-preview --json \'{...}\'',description:'Preview source-cited institutions, roles and exact source selection; keep unknowns explicit.'},
  {command:'corpus institution-analysis-save',usage:'corpus institution-analysis-save --json \'{"request_id":"REQUEST_ID",...}\'',description:'Retain the exact institution analysis with its source and transaction fences.'},
  {command:'corpus structure',usage:'corpus structure',description:'Read the selected project’s current typed entity binding.'},
  {command:'corpus structure-preview',usage:'corpus structure-preview --json \'{...}\'',description:'Preview an explicit project, component or investment binding.'},
  {command:'corpus structure-save',usage:'corpus structure-save --json \'{"request_id":"REQUEST_ID",...}\'',description:'Save the exact typed entity proposal with a stable request ID.'},
  {command:'corpus relationships',usage:'corpus relationships --json \'{"entity_id":"ENTITY_ID","direction":"incoming","limit":"20"}\'',description:'Read one page of parent or component relationships.'},
  {command:'corpus relationship-preview',usage:'corpus relationship-preview --json \'{...}\'',description:'Preview a dated source-linked or unresolved component relationship.'},
  {command:'corpus relationship-save',usage:'corpus relationship-save --json \'{"request_id":"REQUEST_ID",...}\'',description:'Save the exact relationship proposal without merging entity identities.'},
  {command:'corpus investments',usage:'corpus investments --json \'{"entity_id":"ENTITY_ID","limit":"20"}\'',description:'Read dated institution references and safeguard observations.'},
  {command:'corpus investment-preview',usage:'corpus investment-preview --json \'{...}\'',description:'Preview a dated transaction/component/source observation.'},
  {command:'corpus investment-save',usage:'corpus investment-save --json \'{"request_id":"REQUEST_ID",...}\'',description:'Append the exact dated observation while retaining earlier records.'},
  {command:'corpus public-sources',usage:'corpus public-sources [--json \'{"source_project_id":"SOURCE_PROJECT","limit":"20"}\']',description:'Read public sources shared with members of the selected project.'},
  {command:'corpus public-config',usage:'corpus public-config',description:'Inspect source-sharing configuration for a project you manage.'},
  {command:'corpus sharing-preview',usage:'corpus sharing-preview --json \'{...}\'',description:'Preview selected audiences and public source publication policy.'},
  {command:'corpus sharing-save',usage:'corpus sharing-save --json \'{"request_id":"REQUEST_ID",...}\'',description:'Save the exact public-source sharing proposal.'},
  {command:'corpus visibility-preview',usage:'corpus visibility-preview --json \'{"artifact_id":"DOCUMENT","visibility":"account_only","rationale":"Keep this file in its owning account."}\'',description:'Preview an individual file’s cross-project visibility.'},
  {command:'corpus visibility-save',usage:'corpus visibility-save --json \'{"request_id":"REQUEST_ID",...}\'',description:'Save the exact per-file visibility proposal.'},
  {command:'corpus public-original',usage:'corpus public-original --json \'{"source_project_id":"SOURCE_PROJECT","artifact_id":"DOCUMENT","configuration_revision":1}\'',description:'Get the current mediated read descriptor for one shared public original.'},
  {command:'corpus reviews',usage:'corpus reviews [--json \'{"limit":"10"}\']',description:'List retained human reviews in the selected project.'},
  {command:'corpus preview',usage:'corpus preview --json \'{...}\'',description:'Inspect an exact source-backed record decision before saving it.'},
  {command:'corpus review',usage:'corpus review --json \'{...}\'',description:'Save your explicit human record review under current authority.'},
  {command:'corpus identities',usage:'corpus identities [--json \'{"limit":"5"}\']',description:'List proposed publication and transaction associations.'},
  {command:'corpus association-history',usage:'corpus association-history --json \'{"dataset_id":"DATASET_ID","limit":"10"}\'',description:'Read association decisions and exact IDs for explicit self-corrections.'},
  {command:'corpus propose',usage:'corpus propose --json \'{...}\'',description:'Build a proposed ESIA/action association from selected originals and transaction.'},
  {command:'corpus manifest',usage:'corpus manifest --json \'{"request_id":"REQUEST_ID","manifest":{...}}\'',description:'Retain an exact proposed association without supplying human approval.'},
  {command:'corpus association-preview',usage:'corpus association-preview --json \'{"manifest_reference":{...},"association_id":"ID","availability":"public_information","cutoff":"2020-01-01","label_observation_cutoff":"2021-01-01"}\'',description:'Inspect exact editions, custody and dated scope before deciding.'},
  {command:'corpus association-review',usage:'corpus association-review --json \'{...}\'',description:'Save your association decision and rationale; admission has separate gates.'},
  {command:'corpus policy',usage:'corpus policy --json \'{...}\'',description:'Inspect one exact native policy coverage context.'},
  {command:'corpus policy-command',usage:'corpus policy-command --json \'{...}\'',description:'Review a source-pinned criterion/page or request independent policy signoff.'},
  {command:'corpus expert-preview',usage:'corpus expert-preview --json \'{...}\'',description:'Inspect an exact engagement finding/action before adopting it as an expert label.'},
  {command:'corpus expert-adopt',usage:'corpus expert-adopt --json \'{...}\'',description:'Adopt your explicit source-backed expert label under current professional assignment.'},
  {command:'corpus mapping',usage:'corpus mapping --json \'{...}\'',description:'Review an exact historical action to qualified policy mapping.'},
  {command:'corpus gap-alignment',usage:'corpus gap-alignment --json \'{...}\'',description:'Review a native expert gap to historical action relationship and separate closure evidence.'},
  {command:'corpus gap-graph',usage:'corpus gap-graph --json \'{"candidate_id":"ID","section":"summary","offset":"0"}\'',description:'Read one current authorized page of evidence, requirement, gap, action and completion links.'},
  {command:'portfolio share',usage:'portfolio share --json \'{...}\'',description:'Set owner-controlled sharing rules.'},
  {command:'portfolio request',usage:'portfolio request --json \'{...}\'',description:'Request an exact account portfolio comparison.'},
  {command:'portfolio approve',usage:'portfolio approve --json \'{...}\'',description:'Approve a receiving account’s pending request.'},
  {command:'portfolio decline',usage:'portfolio decline --json \'{...}\'',description:'Decline a pending portfolio request.'},
  {command:'portfolio revoke',usage:'portfolio revoke --json \'{...}\'',description:'Revoke a previously approved comparison.'},
  {command:'portfolio import-shared',usage:'portfolio import-shared --json \'{...}\'',description:'Import an approved source edition into this account.'},
  {command:'portfolio import-public',usage:'portfolio import-public --json \'{...}\'',description:'Import a published source definition into this account.'},
  {command:'portfolio remove-import',usage:'portfolio remove-import --json \'{...}\'',description:'Remove one imported comparison.'},
  {command:'portfolio status', usage:'portfolio status', description:'Show context configuration for the selected account.'},
  {command:'portfolio setup', usage:'portfolio setup', description:'Open guided account portfolio setup.'},
  {command:'portfolio template', usage:'portfolio template', description:'Print the account-bound portfolio JSON template.'},
  {command:'portfolio validate', usage:'portfolio validate --json \'{"format":"esia-account-context-v1",...}\'', description:'Validate an import without saving or fetching sources.'},
  {command:'portfolio import', usage:'portfolio import --json \'{"format":"esia-account-context-v1",...}\'', description:'Enable a validated portfolio in this browser session; large imports use the UI file picker.'},
  {command:'portfolio open', usage:'portfolio open', description:'Open the selected account’s portfolio context.'},
  {command:'agents list', usage:'agents list', description:'List saved agent profiles and defaults.'},
  {command:'agents show', usage:'agents show [--agent ID]', description:'Show saved instructions and preferences.'},
  {command:'agents set', usage:'agents set [--agent ID] [--route ID] [--execution-profile ID] [--skill ID] [--instructions "TEXT"] [--default] [--expected-revision N]', description:'Save agent instructions and defaults.'},
  {command:'agents reset', usage:'agents reset [--agent ID] [--expected-revision N]', description:'Reset one agent to its application defaults.'},
  {command:'models list', usage:'models list', description:'List configured model routes and evaluation status.'},
  {command:'models show', usage:'models show --route ID', description:'Show a configured route and its limits.'},
  {command:'models set', usage:'models set --route ID --model MODEL [--expected-revision HASH]', description:'Change a model while preserving its route controls.'},
  {command:'models add', usage:'models add --json \'{"id":"route-id",...}\' [--expected-revision HASH]', description:'Add one route using complete configuration JSON.'}
].map(item => Object.freeze(item)));

/** Bounded tokenizer with literal quoted strings, without shell expansion. */
export function tokenizeAppCommand(line) {
  if (typeof line !== 'string' || line.length > MAX_COMMAND) fail('Commands must be text of at most 8,000 characters.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(line)) fail('Commands must contain readable text.');
  const tokens = [];
  let token = '', quote = '', escaped = false, started = false;
  for (let index = 0; index < line.length; index++) {
    const character = line[index];
    if (escaped) {token += character; escaped = false; started = true; continue;}
    if (character === '\\' && quote !== "'") {escaped = true; started = true; continue;}
    if (quote) {
      if (character === quote) quote = '';
      else token += character;
      continue;
    }
    if (';|&<>`'.includes(character) || character === '$' && ['(', '{'].includes(line[index + 1]) || /[\r\n]/.test(character)) fail('Shell operators and command substitution are unavailable. Run one application command at a time.');
    if (character === '"' || character === "'") {quote = character; started = true; continue;}
    if (/\s/.test(character)) {
      if (started) {tokens.push(token); token = ''; started = false;}
    } else {token += character; started = true;}
  }
  if (quote || escaped) fail('Close the quoted text or finish the escaped character before running the command.');
  if (started) tokens.push(token);
  if (tokens.length > 100) fail('Use at most 100 arguments in one command.');
  return tokens;
}

function containsSecrets(value, depth = 0) {
  if (depth > 24) return true;
  if (typeof value === 'string') return SECRET_TEXT.test(value)||credentialUrl(value);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, item]) => SECRET_KEY.test(key) || containsSecrets(item, depth + 1));
}

function credentialLike(line) {
  const decoded = line.replace(/\\u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16))).replace(/\\(["'])/g, '$1');
  if (SECRET_TEXT.test(line) || SECRET_TEXT.test(decoded)||credentialUrl(line)||credentialUrl(decoded)) return true;
  // Inspect decoded JSON keys as well, including Unicode-escaped key names.
  try {
    return tokenizeAppCommand(line).some(token => {
      if (!['{', '['].includes(token[0])) return SECRET_TEXT.test(token);
      try {return containsSecrets(JSON.parse(token));} catch {return false;}
    });
  } catch {return false;}
}

/** Use this before echoing input. Never keep rejected credentials in history. */
export function safeAppConsoleEcho(line) {
  if (typeof line !== 'string') return '';
  if (credentialLike(line)) return '[command omitted: credential-like text]';
  return text(line).slice(0, MAX_COMMAND);
}

function parseOptions(tokens, allowed, booleans = []) {
  const options = Object.create(null);
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (!token.startsWith('--')) fail('Use named options for this command. Run help followed by the command name.');
    const separator = token.indexOf('='), key = token.slice(2, separator === -1 ? undefined : separator);
    if (!allowed.includes(key) || Object.hasOwn(options, key)) fail('Unknown, unsupported or duplicate option. Run help followed by the command name.');
    if (booleans.includes(key)) {
      if (separator !== -1) fail('Boolean flags do not take a value.');
      options[key] = true;
    } else {
      const value = separator === -1 ? tokens[++index] : token.slice(separator + 1);
      if (typeof value !== 'string' || value.startsWith('--')) fail('Supply a value for each named option. Quote text containing spaces.');
      options[key] = value;
    }
  }
  return options;
}

function revision(options, current) {
  if (options['expected-revision'] === undefined) return current;
  if (!/^\d+$/.test(options['expected-revision'])) fail('The expected revision must be a nonnegative integer.');
  const value = Number(options['expected-revision']);
  if (!Number.isSafeInteger(value)) fail('The expected revision must be a nonnegative integer.');
  return value;
}

function modelRevision(options, current) {
  const value = options['expected-revision'] === undefined ? current : options['expected-revision'];
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail('The expected model revision must be the exact SHA-256 revision shown by models show.');
  return value;
}

function table(rows, headings) {
  if (!rows.length) return 'No matching records in the current context.';
  const selected = rows.slice(0, MAX_ROWS).map(row => row.map(value => text(value).replace(/[\r\n\t]/g, ' ')));
  const widths = headings.map((heading, index) => Math.min(index === 0 ? 192 : 48, Math.max(heading.length, ...selected.map(row => (row[index] || '').length))));
  const render = row => row.map((value, index) => String(value || '').slice(0, widths[index]).padEnd(widths[index])).join('  ').trimEnd();
  return [render(headings), ...selected.map(render), ...(rows.length > MAX_ROWS ? [`Showing ${MAX_ROWS} of ${rows.length} records. Narrow the application context to see more.`] : [])].join('\n');
}

function helpFor(tokens) {
  if (tokens[0] === 'ai') tokens = tokens.slice(1);
  const name = tokens.join(' '), matching = name ? APP_CONSOLE_COMMANDS.filter(item => item.command === name || item.command.startsWith(name + ' ')) : APP_CONSOLE_COMMANDS;
  if (!matching.length) fail('No help is available for that command. Run help for the command list.');
  const lines = matching.map(item => `${item.usage}\n  ${item.description}`).join('\n');
  if (name === 'agents set' || name === 'agents') return `${lines}\n\nExecution profiles: ${ES_AI_EXECUTION_PROFILES.map(item => item.id).join(', ')}.\nAgent profiles: ${ES_AI_ASSISTANT_PROFILES.map(item => item.id).join(', ')}.\nUse Tab after --skill for task IDs. Quote instructions; an empty string clears them.\nExample: agents set --agent project-assistant --instructions "Cite exact source editions."`;
  if (name === 'models add') return `${lines}\n\nUse the complete JSON shown by models show as a starting point with a new id.\nCredentials belong in the private vault; use credentialRef to reference them.\nChanged routes require a reviewed evaluation before execution.`;
  return `${lines}${name ? '' : '\n\nOptional prefix: ai agents … or ai models …\nTab completes commands and flags. Quotes preserve spaces.\nThis console configures the application; it does not run operating system commands or call AI providers.\nExample: projects → use project PROJECT_ID → agents list'}`;
}

export function createAppConsoleCommands(adapter) {
  const cache = {accounts:[], projects:[], engagements:[], agents:[], routes:[]};
  const descriptions = new WeakMap();
  const scopeKey = selected => JSON.stringify(['mode','identityId','accountId','projectId','engagementId','actorId'].map(key => selected[key] || ''));
  const resetCache = () => Object.keys(cache).forEach(key => {cache[key] = [];});
  async function context(capability) {
    const value = await adapter.getContext();
    if (capability && value?.capabilities?.[capability] !== true) fail(capability === 'aiSettings' ? 'AI settings commands are unavailable in this workspace. Open a supported local workspace to configure agents and models.' : 'This command is unavailable in the current workspace.');
    return value || {};
  }
  async function describe() {
    const selected = await context('aiSettings');
    if (!selected.projectId && !selected.identityId) fail('Select a project first: projects, then use project ID.');
    const description = await adapter.describeAi();
    descriptions.set(description, scopeKey(selected));
    cache.agents = (description.agentSettings?.agents || []).map(item => item.id);
    cache.routes = (description.modelSettings?.routes || description.routes || description.gateway?.routes || []).map(item => item.id);
    return description;
  }
  async function assertDescriptionContext(description) {
    if (descriptions.get(description) !== scopeKey(await context('aiSettings'))) fail('The console target changed while the command was loading. Run the command again in the selected context.');
  }

  async function execute(line) {
    // Check before any adapter call, including context discovery.
    if (typeof line === 'string' && credentialLike(line)) fail('Credentials cannot be entered in the application console. Use the private credential vault.');
    let tokens = tokenizeAppCommand(line);
    if (tokens[0] === 'ai') tokens = tokens.slice(1);
    if (!tokens.length) return {output:''};
    if (tokens[0] === 'help') return {output:helpFor(tokens.slice(1))};
    if (tokens.includes('--help') || tokens.includes('-h')) return {output:helpFor(tokens.filter(value => !value.startsWith('-')).slice(0, ['agents','models'].includes(tokens[0]) ? 2 : 1))};
    const [command, action, ...remaining] = tokens;
    if (['agents','models','portfolio','intake','corpus'].includes(command) && !action) return {output:helpFor([command])};
    if (!APP_CONSOLE_COMMANDS.some(item => item.command === command || item.command === `${command} ${action}`)) fail('Unknown application command. Run help to see available commands.');
    if (command === 'clear') {
      if (tokens.length !== 1) fail('Usage: clear');
      return {output:'', clear:true};
    }
    if (command === 'context') {
      if (tokens.length !== 1) fail('Usage: context');
      const selected = await context();
      return {output:[`Workspace    ${text(selected.mode || 'unknown')}`, `Account      ${text(selected.identityId ? 'My research · Private on this computer' : selected.accountId || '(none)')}`, ...(selected.identityId ? [`Identity     ${text(selected.identityId)}`] : []), `Project      ${text(selected.projectName ? selected.projectName + (selected.projectId ? ' · ' + selected.projectId : '') : selected.projectId || '(none)')}`, `Engagement   ${text(selected.engagementId || '(none)')}`, `Actor        ${text(selected.actorId || '(none)')}`, `AI settings  ${selected.capabilities?.aiSettings ? 'available' : 'unavailable'}`].join('\n')};
    }
    if (['accounts','projects','engagements'].includes(command)) {
      if (tokens.length !== 1) fail(`Usage: ${command}`);
      const selected = await context(command);
      if (command === 'engagements' && !selected.projectId) fail('Select a project before listing its engagements.');
      const records = await adapter[command]();
      cache[command] = records.map(item => item.id);
      return {output:table(records.map(item => [item.id, item.name || item.title || '']), ['ID', 'NAME'])+(command==='projects'&&selected.projectDirectoryState&&selected.projectDirectoryState!=='complete'?'\n\nOnly loaded project records are listed. Use open projects to load the directory.':'')};
    }
    if (command === 'use') {
      if (tokens.length !== 3 || !['account','project','engagement'].includes(action) || !remaining[0]) fail('Usage: use account|project|engagement ID');
      await context(`${action}s`);
      // The adapter checks exact membership using its authorized visible lists.
      await adapter.use(action, remaining[0]);
      resetCache();
      return {output:`Selected ${action}: ${text(remaining[0])}`, contextChanged:true};
    }
    if (command === 'open') {
      if (tokens.length !== 2 || !OPEN_TARGETS.includes(action)) fail(`Usage: open ${OPEN_TARGETS.join('|')}`);
      await context('navigation');
      const path = await adapter.navigate(action);
      return {output:`Opened ${action}.`, ...(typeof path === 'string' ? {navigate:path} : {})};
    }
    if (command === 'portfolio') {
      await context('portfolio');
      const options=parseOptions(remaining,['json']);
      if (['validate','import','enable','share','request','approve','decline','revoke','import-shared','import-public','remove-import'].includes(action) !== (typeof options.json==='string')) fail('Supply --json for portfolio configuration or sharing actions; status, setup, template and open take no options.');
      let input;try {if(options.json)input=JSON.parse(options.json);} catch {fail('Use valid portfolio configuration JSON.');}
      return {output:json(await adapter.portfolio(action,input))};
    }
    if(command==='intake'){
      await context('transactionIntake');
      const options=parseOptions(remaining,['json']);let input;
      if(['template','entities'].includes(action)&&options.json!==undefined)fail('This intake command takes no options.');
      if(!['template','entities','list'].includes(action)&&typeof options.json!=='string')fail('Supply the exact intake request using --json. Start with intake template.');
      try{if(options.json)input=JSON.parse(options.json);}catch{fail('Use valid intake request JSON.');}
      if(input!==undefined&&!plain(input))fail('Use one intake request JSON object.');
      if(input&&containsSecrets(input))fail('Public transaction intake requests cannot contain credentials.');
      if(['status','advance','retry','link','observe','attach','upload'].includes(action)&&(typeof input?.id!=='string'||!input.id||input.id.length>192))fail('Supply the saved intake id.');
      return {output:json(await adapter.intake(action,input))};
    }
    if(command==='corpus'){
      await context('corpusReview');
      const options=parseOptions(remaining,['json']);let input;
      if(!['dossier','reviews','identities','custody','structure','institution-analysis','public-config','public-sources'].includes(action)&&typeof options.json!=='string')fail('Supply the exact selected source request using --json.');
      try{input=options.json?JSON.parse(options.json):{};}catch{fail('Use valid corpus request JSON.');}
      if(!plain(input)||containsSecrets(input))fail('Use one corpus request object without credentials.');
      return {output:json(await adapter.corpus(action,input))};
    }
    if (command === 'agents') {
      const allowed = action === 'set' ? ['agent','route','execution-profile','skill','instructions','default','expected-revision'] : action === 'reset' ? ['agent','expected-revision'] : action === 'show' ? ['agent'] : [];
      const options = parseOptions(remaining, allowed, ['default']);
      if (options['execution-profile'] !== undefined && !ES_AI_EXECUTION_PROFILES.some(item => item.id === options['execution-profile'])) fail('Choose a supported execution profile: economy, balanced, deep or local-only.');
      if (options.skill !== undefined && !['conversation', ...ES_AI_SKILLS.map(item => item.id)].includes(options.skill)) fail('Choose conversation or a registered E&S skill. Use Tab after --skill to list IDs.');
      if (action === 'set' && !Object.keys(options).some(key => !['agent','expected-revision'].includes(key))) fail('Select at least one preference to change. Run help agents set.');
      const description = await describe(), settings = description.agentSettings;
      if (!settings?.agents) fail('Saved agent settings are unavailable in this workspace.');
      if (action === 'list') return {output:table(settings.agents.map(item => [item.id, item.id === settings.defaultAssistantProfileId ? 'default' : '', item.routeId || '(none)', item.executionProfile, item.skillId]), ['AGENT','DEFAULT','ROUTE','PROFILE','TASK'])};
      const id = options.agent || settings.defaultAssistantProfileId, agent = settings.agents.find(item => item.id === id);
      if (!agent) fail('Choose a registered agent profile. Run agents list.');
      if (action === 'show') return {output:json({revision:settings.revision, defaultAssistantProfileId:settings.defaultAssistantProfileId, agent})};
      const expectedRevision = revision(options, settings.revision);
      if (action === 'reset') {
        await assertDescriptionContext(description);
        await adapter.resetAgent({expectedRevision, id});
        return {output:`Reset ${id} to its application defaults.`};
      }
      if (options.route && !cache.routes.includes(options.route)) fail('Choose a configured model route. Run models list.');
      await assertDescriptionContext(description);
      await adapter.saveAgent({expectedRevision, agent:{...agent, ...(options.route !== undefined ? {routeId:options.route} : {}), ...(options['execution-profile'] !== undefined ? {executionProfile:options['execution-profile']} : {}), ...(options.skill !== undefined ? {skillId:options.skill} : {}), ...(options.instructions !== undefined ? {instructions:options.instructions} : {})}, ...(options.default ? {defaultAssistantProfileId:id} : {})});
      return {output:`Saved ${id}${options.default ? ' as the project default' : ''}. Instructions and preferences will apply to its tasks.`};
    }
    const allowed = action === 'show' ? ['route'] : action === 'set' ? ['route','model','expected-revision'] : action === 'add' ? ['json','expected-revision'] : [];
    const options = parseOptions(remaining, allowed);
    let added;
    if (action === 'add') {
      if (!options.json) fail('Supply one complete route with --json. Run help models add.');
      try {added = JSON.parse(options.json);} catch {fail('Route configuration must be valid JSON.');}
      if (!plain(added) || !added.id || Array.isArray(added.routes)) fail('Supply one route JSON object with its own id.');
      if (containsSecrets(added)) fail('Route JSON cannot contain credentials. Use the private credential vault.');
    }
    if (['show','set'].includes(action) && !options.route) fail('Choose a configured route with --route ID.');
    if (action === 'set' && !options.model?.trim()) fail('Supply a model identifier with --model MODEL.');
    const description = await describe(), settings = description.modelSettings;
    const routes = settings?.routes || description.routes || description.gateway?.routes || [];
    if (action === 'list') return {output:table(routes.map(item => [item.id,item.provider,item.model,item.enabled ? 'enabled' : 'disabled',item.evaluation?.status || 'pending']), ['ROUTE','PROVIDER','MODEL','STATE','EVALUATION'])};
    const route = routes.find(item => item.id === options.route);
    if (action !== 'add' && !route) fail('The configured model route was not found. Run models list.');
    if (action === 'show') return {output:json({revision:settings?.revision, route})};
    if (!settings || typeof settings.revision !== 'string' || !/^[a-f0-9]{64}$/.test(settings.revision)) fail('Editable model settings are unavailable in this workspace.');
    if (action === 'add' && routes.some(item => item.id === added.id)) fail('That route already exists. Use models set to change its model.');
    const expectedRevision = modelRevision(options, settings.revision);
    await assertDescriptionContext(description);
    const saved = await adapter.saveModel({expectedRevision, route:action === 'add' ? added : {...route, model:options.model}});
    const updated = saved?.modelSettings || saved;
    if (Array.isArray(updated?.routes)) cache.routes = updated.routes.map(item => item.id);
    return {output:`Saved model route ${text(action === 'add' ? added.id : route.id)}. New or changed routes require a recorded reviewed evaluation before execution.`};
  }

  function complete(line) {
    if (typeof line !== 'string' || line.length > MAX_COMMAND || credentialLike(line)) return [];
    let tokens;
    try {tokens = tokenizeAppCommand(line);} catch {return [];}
    const trailing = /\s$/.test(line), partial = trailing ? '' : tokens.pop() || '';
    const prefix = tokens[0] === 'ai' ? 'ai ' : '';
    if (prefix) tokens.shift();
    const base = [...(prefix ? ['ai'] : []), ...tokens].join(' ');
    const combine = value => (base ? base + ' ' : '') + value;
    let choices = [];
    if (!tokens.length) choices = [...new Set(APP_CONSOLE_COMMANDS.map(item => item.command.split(' ')[0])), 'ai'];
    else if (tokens[0] === 'help') choices = APP_CONSOLE_COMMANDS.map(item => item.command).filter(value => tokens.length === 1 || value.startsWith(tokens.slice(1).join(' ') + ' ')).map(value => tokens.length === 1 ? value : value.slice(tokens.slice(1).join(' ').length + 1));
    else if (tokens.length === 1 && ['agents','models','portfolio','intake','corpus'].includes(tokens[0])) choices = APP_CONSOLE_COMMANDS.filter(item => item.command.startsWith(tokens[0] + ' ')).map(item => item.command.split(' ')[1]);
    else if(tokens[0]==='corpus')choices=tokens.includes('--json')?[]:['--json'];
    else if(tokens[0]==='intake'&&!['template','entities'].includes(tokens[1]))choices=tokens.includes('--json')?[]:['--json'];
    else if (tokens[0] === 'portfolio' && ['validate','import','enable','share','request','approve','decline','revoke','import-shared','import-public','remove-import'].includes(tokens[1])) choices = tokens.includes('--json') ? [] : ['--json'];
    else if (tokens[0] === 'use') choices = tokens.length === 1 ? ['account','project','engagement'] : tokens.length === 2 ? cache[`${tokens[1]}s`] || [] : [];
    else if (tokens[0] === 'open' && tokens.length === 1) choices = OPEN_TARGETS;
    else if (['agents','models'].includes(tokens[0])) {
      const last = tokens.at(-1);
      if (last === '--agent') choices = cache.agents.length ? cache.agents : ES_AI_ASSISTANT_PROFILES.map(item => item.id);
      else if (last === '--route') choices = cache.routes;
      else if (last === '--execution-profile') choices = ES_AI_EXECUTION_PROFILES.map(item => item.id);
      else if (last === '--skill') choices = ['conversation', ...ES_AI_SKILLS.map(item => item.id)];
      else if (tokens[0] === 'agents') choices = tokens[1] === 'set' ? ['--agent','--route','--execution-profile','--skill','--instructions','--default','--expected-revision'] : tokens[1] === 'reset' ? ['--agent','--expected-revision'] : tokens[1] === 'show' ? ['--agent'] : [];
      else choices = tokens[1] === 'set' ? ['--route','--model','--expected-revision'] : tokens[1] === 'add' ? ['--json','--expected-revision'] : tokens[1] === 'show' ? ['--route'] : [];
      choices = choices.filter(value => !value.startsWith('--') || !tokens.includes(value));
    }
    return [...new Set(choices)].filter(value => value.startsWith(partial)).map(combine).slice(0, 100);
  }

  return Object.freeze({execute, complete, resetContext:resetCache});
}
