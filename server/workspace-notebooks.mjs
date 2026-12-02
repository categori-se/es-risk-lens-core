import {record} from './access-store.mjs';
import {normalizeNotebookInput} from '../src/lib/workspace-notebook.js';
import {mappedTeamEligibility} from './ecosystem-groups.mjs';
import {accountMemberCan} from '../src/lib/account-policy.js';

const inputFields = ['title', 'format', 'projectId', 'purpose', 'files'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const permissions = ['view', 'edit', 'export'];
const emptySharing = () => ({accountRole: null, accountExpiresAt: null, teams: []});
const sharedAudience = value => Boolean(value.accountRole || value.teams.length);
const roleRank = role => role === 'edit' ? 2 : role === 'view' ? 1 : 0;
const horizon = value => value === null || value === undefined ? Infinity : Date.parse(value);
export function workspaceNotebookSharingWidens(previous, next) {
  if (next.accountRole && (roleRank(next.accountRole) > roleRank(previous.accountRole) || horizon(next.accountExpiresAt) > horizon(previous.accountExpiresAt))) return true;
  const teams = new Map(previous.teams.map(team => [team.teamId, team]));
  return next.teams.some(team => {const before = teams.get(team.teamId);return !before || roleRank(team.role) > roleRank(before.role) || horizon(team.expiresAt) > horizon(before.expiresAt);});
}

export function normalizeWorkspaceNotebookSharing(value, {now, stored = false, fail}) {
  if (value === undefined && stored) return emptySharing();
  if (!object(value) || Object.keys(value).some(key => !['accountRole', 'accountExpiresAt', 'teams'].includes(key)) ||
      ![null, 'view', 'edit'].includes(value.accountRole) || !Array.isArray(value.teams) || value.teams.length > 10)
    fail(400, 'Choose private, account-member or up to ten explicit Team notebook audiences.');
  const expiry = timestamp => {
    if (timestamp === undefined || timestamp === null) return null;
    if (typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString() !== timestamp || !stored && Date.parse(timestamp) <= now)
      fail(400, 'Choose a future ISO sharing expiry or leave it empty.');
    return timestamp;
  };
  const accountExpiresAt = expiry(value.accountExpiresAt);
  if (!value.accountRole && accountExpiresAt) fail(400, 'Account sharing expiry requires an account audience.');
  const seen = new Set(), teams = value.teams.map(team => {
    if (!object(team) || Object.keys(team).some(key => !['teamId', 'role', 'expiresAt'].includes(key)) ||
        typeof team.teamId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(team.teamId) || seen.has(team.teamId) || !['view', 'edit'].includes(team.role))
      fail(400, 'Choose distinct exact Teams and Viewer or Editor access.');
    seen.add(team.teamId);return {teamId: team.teamId, role: team.role, expiresAt: expiry(team.expiresAt)};
  });
  return {accountRole: value.accountRole, accountExpiresAt, teams: teams.sort((a, b) => a.teamId.localeCompare(b.teamId))};
}

// Native local storage reuses source normalization/projection, while hosted
// audiences remain independent from publication grants and project association.
export function normalizeWorkspaceNotebookBody(body, {saving = false, fail}) {
  if (!object(body) || Object.keys(body).some(name => !inputFields.includes(name) && !(saving && name === 'expectedRevision')))
    fail(400, 'Notebook content cannot set ownership, visibility or permissions.');
  if (saving && (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1)) fail(400, 'An expected notebook revision is required.');
  try {return normalizeNotebookInput(Object.fromEntries(inputFields.filter(name => Object.hasOwn(body, name)).map(name => [name, body[name]])));}
  catch (error) {fail(error.statusCode || error.status || 400, error.message || 'Choose valid notebook source files.');}
}

export function workspaceNotebookProjection(value, {summary = false, canEdit = true, allowedPermissions, sharedTeamIds = []} = {}) {
  const {id, accountId, ownerUserId, revision, title, format, projectId, files, createdAt, updatedAt} = value;
  const sharing = value.sharing;
  return {id, accountId, ownerUserId, revision, title, format, projectId, ...(value.purpose === undefined ? {} : {purpose:value.purpose}), createdAt, updatedAt,
    visibility: sharing && sharedAudience(sharing) ? 'shared' : 'private',
    permissions: allowedPermissions || permissions.filter(action => canEdit || action !== 'edit'), sharedTeamIds: [...sharedTeamIds],
    ...(summary ? {fileCount: files.length} : {files: structuredClone(files)})};
}

export function createWorkspaceNotebookOperations({authenticate, get, commit, update, store, memberWorkspace, resourceAccess, entitlement, teams,
  canonicalEnabled = false, nativeAuthority, instant, iso, newId, id, fail}) {
  const prefixFor = userId => `WORKSPACE_NOTEBOOK#${userId}#`;
  const sharedPrefix = 'WORKSPACE_NOTEBOOK_SHARED#';
  const accountKey = accountId => `ACCOUNT#${accountId}`;
  const profileKey = notebookId => `WORKSPACE_NOTEBOOK#${notebookId}`;
  const sharingFor = value => normalizeWorkspaceNotebookSharing(value.sharing, {now: instant().getTime(), stored: true, fail});
  const configuredTeamIds = sharing => sharing.teams.filter(team => !team.expiresAt || Date.parse(team.expiresAt) > instant().getTime()).map(team => team.teamId);
  const activeWindow = value => {
    for (const [name, future] of [['not_before', true], ['expires_at', false]]) {
      if (value[name] === undefined || value[name] === null) continue;
      const time = Date.parse(value[name]);
      if (!Number.isFinite(time) || (future ? time > instant().getTime() : time <= instant().getTime())) return false;
    }
    return true;
  };
  async function accountScope(principal, accountId, {write = false} = {}) {
    const auth = await authenticate(principal, {enroll: false});accountId = id(accountId);
    const account = await get(auth.ctx, accountKey(accountId), 'PROFILE');
    const membership = await get(auth.ctx, accountKey(accountId), `MEMBER#${auth.userId}`);
    if (account?.value.account_id !== accountId || account.value.status !== 'active' || membership?.value.user_id !== auth.userId ||
        membership.value.status !== 'active' || String(membership.value.role || '').startsWith('guest') || !activeWindow(membership.value))
      fail(403, 'Current active membership in this account is required for notebooks.');
    if (account.value.type === 'personal' && account.value.owner_user_id !== auth.userId) fail(403, 'The primary owner is required for a personal account notebook.');
    if (membership.value.expires_at) auth.ctx.authorityDeadlines.set(`workspace-notebook-account:${accountId}`, Date.parse(membership.value.expires_at));
    let canEdit = false;
    if (account.value.workspace_id) {
      const scoped = await memberWorkspace(auth, account.value.workspace_id);
      if (scoped.workspace.value.account_id !== accountId) fail(403, 'Notebook custody must match the selected account.');
      const expiresAt = scoped.member.value.identity.expires_at;
      if (expiresAt) auth.ctx.authorityDeadlines.set(`workspace-notebook-member:${accountId}`, Date.parse(expiresAt));
      const features = await get(auth.ctx, `WORKSPACE#${account.value.workspace_id}`, 'ENTITLEMENT');
      canEdit = features?.value.status === 'active' && features.value.storage_writes === true;
      if (write) await entitlement(auth, account.value.workspace_id, 'storage_writes');
    } else if(write) fail(503,'This legacy account requires its own provisioned security workspace before new notebook writes.');
    return {auth, account, accountId, canEdit, canCreate:canEdit && accountMemberCan(account.value,membership.value,auth.userId,'create_notebook',instant().getTime())};
  }
  async function projectScope(auth, projectId, action = 'view', owningAccount) {
    if (!projectId) return;
    const result = await resourceAccess(auth, 'project', id(projectId), action),{authorityUntil,target}=result;
    if (owningAccount && target.value.account_id !== owningAccount) fail(403,'Create a Research notebook in the account that owns its project folder.');
    if (authorityUntil !== null) auth.ctx.authorityDeadlines.set(`workspace-notebook-project:${projectId}:${action}`, authorityUntil);
    return result;
  }
  async function teamPath(scope, audience) {
    const until = audience.expiresAt ? Date.parse(audience.expiresAt) : Infinity;
    if (until <= instant().getTime()) return null;
    try {
      const scoped = await teams.scope(scope.auth, audience.teamId), team = scoped.team;
      if (team.value.account_id !== scope.accountId || team.value.workspace_id !== scope.account.value.workspace_id) return null;
      await get(scope.auth.ctx, team.pk, 'MEMBER_SET');
      const member = await get(scope.auth.ctx, team.pk, `MEMBER#${scope.auth.userId}`);
      if (!teams.validMember(member, team.value, scope.auth.userId)) return null;
      const canonical = canonicalEnabled ? await mappedTeamEligibility({get, ctx: scope.auth.ctx, teamId: audience.teamId,
        canonicalTeamId: team.value.canonical_team_id, userId: scope.auth.canonicalUser?.userId, nativeAuthority, now: instant().getTime(), fail}) : {eligible: true, until: Infinity};
      if (!canonical.eligible) return null;
      const memberUntil = member.value.participation.expires_at ? Date.parse(member.value.participation.expires_at) : Infinity;
      return {teamId: audience.teamId, role: audience.role, until: Math.min(until, memberUntil, canonical.until)};
    } catch (error) {if ([403, 404].includes(error.statusCode)) return null;throw error;}
  }
  async function read(scope, notebookId, action = 'view') {
    notebookId = id(notebookId);
    const row = await get(scope.auth.ctx, profileKey(notebookId), 'PROFILE'), value = row?.value;
    if (value?.object_type !== 'workspace_notebook' || value.id !== notebookId || value.accountId !== scope.accountId || value.revision !== row.revision ||
        !['private', 'shared'].includes(value.visibility)) fail(404, 'This notebook is unavailable in the selected account.');
    const sharing = sharingFor(value), owner = value.ownerUserId === scope.auth.userId, sharedTeamIds = owner ? configuredTeamIds(sharing) : [], sharedTeamUntil = new Map();
    const researchProject=value.purpose === 'research' && action !== 'manage_access' ? await projectScope(scope.auth,value.projectId,action === 'edit' ? 'edit' : 'view',scope.accountId) : null;
    const allowed = ['view', 'export'];
    if (owner) {
      if (action !== 'manage_access' && value.purpose !== 'research') await projectScope(scope.auth, value.projectId);
      if (scope.canEdit) allowed.splice(1, 0, 'edit');allowed.push('manage_access');
    } else {
      if (action === 'manage_access') fail(403, 'Only the notebook creator can manage its sharing.');
      const paths = [];
      const accountUntil = sharing.accountExpiresAt ? Date.parse(sharing.accountExpiresAt) : Infinity;
      if (sharing.accountRole && accountUntil > instant().getTime()) paths.push({role: sharing.accountRole, until: accountUntil});
      for (const audience of sharing.teams) {const path = await teamPath(scope, audience);if (path) {paths.push(path);sharedTeamIds.push(path.teamId);sharedTeamUntil.set(path.teamId,path.until);}}
      if (!paths.length) fail(404, 'This notebook is unavailable in the selected account.');
      const eligible = action === 'edit' ? paths.filter(path => path.role === 'edit') : paths;
      if (!eligible.length || action === 'edit' && !scope.canEdit) fail(403, 'Current notebook editing authority is required.');
      const until = Math.max(...eligible.map(path => path.until));
      if (Number.isFinite(until)) scope.auth.ctx.authorityDeadlines.set(`workspace-notebook-sharing:${notebookId}:${action}`, until);
      if (scope.canEdit && paths.some(path => path.role === 'edit')) allowed.splice(1, 0, 'edit');
      // Explicit notebook sharing authorizes these source bytes/reference ID;
      // it does not grant project metadata, source documents or participation.
    }
    if(researchProject&&!researchProject.access.allowed_actions.includes('edit')){const index=allowed.indexOf('edit');if(index>=0)allowed.splice(index,1);}
    if (!allowed.includes(action)) fail(403, 'The requested notebook permission is unavailable.');
    return {row, sharing, allowed, owner, sharedTeamIds, sharedTeamUntil, canWriteSharing: scope.canEdit};
  }
  const projection = (result, summary = false) => workspaceNotebookProjection(result.row.value, {summary, allowedPermissions: result.allowed,
    sharedTeamIds: result.owner ? configuredTeamIds(result.sharing) : result.sharedTeamIds.filter(teamId=>result.sharedTeamUntil.get(teamId)>instant().getTime())});
  const metadataProjection = result => {
    if (!result.owner || !result.allowed.includes('manage_access')) fail(403, 'Only the creator can inspect notebook management metadata.');
    return {...projection(result, true), permissions: ['manage_access'], sourceAvailable: false};
  };
  const sharingProjection = result => ({sharing: structuredClone(result.sharing), revision: result.row.revision, permissions: [...result.allowed],
    canWriteSharing: result.canWriteSharing, canRevokeSharing: result.owner, notebookMetadata: metadataProjection(result)});
  const fork = scope => ({...scope, auth: {...scope.auth, ctx: {...scope.auth.ctx, reads: new Map(scope.auth.ctx.reads),
    providerPrincipals: new Map(scope.auth.ctx.providerPrincipals), authorityDeadlines: new Map(scope.auth.ctx.authorityDeadlines)}}});
  return {
    async workspaceNotebookAuthority(principal, accountId, notebookId, action = 'view') {
      const scope = await accountScope(principal, accountId), result = await read(scope, notebookId, action === 'publish' ? 'view' : action);
      if (action === 'publish' && !result.allowed.includes('manage_access')) fail(403, 'Only the notebook creator can publish its source.');
      return {auth: scope.auth, row: result.row, scope, permissions: [...result.allowed]};
    },
    async listWorkspaceNotebooks(principal, accountId, query = {}) {
      if (!object(query) || Object.keys(query).some(name => name !== 'after')) fail(400, 'Use a notebook page cursor only.');
      let scope = await accountScope(principal, accountId);const after = query.after === undefined ? null : id(query.after);
      const prefixes = [prefixFor(scope.auth.userId), sharedPrefix];
      const pages = await Promise.all(prefixes.map(prefix => store.listPage(accountKey(scope.accountId), prefix, {after: after ? prefix + after : null, limit: 20})));
      const hints = new Map();for (const page of pages) for (const hint of page.rows) {
        const notebookId = hint.value?.id;if (typeof notebookId !== 'string') continue;
        if (!hints.has(notebookId)) hints.set(notebookId, []);hints.get(notebookId).push(hint);
      }
      const candidates = [...hints.keys()].sort(), notebooks = [];let processed = 0, cursor = null;
      for (const notebookId of candidates.slice(0, 20)) {
        const current = fork(scope);let result;
        try {
          for (const hint of hints.get(notebookId)) {
            const index = await get(current.auth.ctx, hint.pk, hint.sk);
            if (index?.value.accountId !== scope.accountId || index.value.id !== notebookId ||
                index.sk !== `${sharedPrefix}${notebookId}` && (index.value.ownerUserId !== current.auth.userId || index.sk !== `${prefixFor(current.auth.userId)}${notebookId}`))
              fail(409, 'The notebook index changed. Reload the account.');
          }
          result = await read(current, notebookId);
        } catch (error) {
          if (![403, 404].includes(error.statusCode)) throw error;
          // Creator management metadata remains discoverable after associated
          // project access is lost, so withdrawal does not depend on old caches.
          // This path never projects source and cannot authorize a recipient.
          try {result = {...await read(current, notebookId, 'manage_access'), metadataOnly: true};}
          catch (managementError) {if (![403, 404].includes(managementError.statusCode)) throw managementError;}
        }
        if (current.auth.ctx.reads.size > 100) {
          if (!processed) fail(413, 'Open this exact notebook; its authority exceeds one list transaction.');break;
        }
        scope = current;processed++;cursor = notebookId;if (result) notebooks.push(result.metadataOnly ? metadataProjection(result) : projection(result, true));
      }
      await commit(scope.auth.ctx);
      const hasMore = processed < candidates.length || pages.some(page => page.nextAfter !== null);
      return {notebooks, hasMore, nextCursor: hasMore ? cursor : null};
    },
    async createWorkspaceNotebook(principal, accountId, body) {
      const content = normalizeWorkspaceNotebookBody(body, {fail}), scope = await accountScope(principal, accountId, {write: true});
      if (!scope.canCreate) fail(403,'The current account role does not permit notebook creation.');
      await projectScope(scope.auth, content.projectId, 'edit',content.purpose === 'research' ? scope.accountId : undefined);const notebookId = `notebook_${newId()}`, at = iso();id(notebookId);
      const value = {object_type: 'workspace_notebook', id: notebookId, accountId: scope.accountId, ownerUserId: scope.auth.userId,
        revision: 1, ...content, createdAt: at, updatedAt: at, visibility: 'private'};
      if (await get(scope.auth.ctx, profileKey(notebookId), 'PROFILE')) fail(409, 'The notebook identifier already exists. Retry creating it.');
      await commit(scope.auth.ctx, [record(profileKey(notebookId), 'PROFILE', value),
        record(accountKey(scope.accountId), `${prefixFor(scope.auth.userId)}${notebookId}`, {id: notebookId, accountId: scope.accountId, ownerUserId: scope.auth.userId})]);
      return {notebook: workspaceNotebookProjection(value, {allowedPermissions: [...permissions, 'manage_access']})};
    },
    async getWorkspaceNotebook(principal, accountId, notebookId) {
      const scope = await accountScope(principal, accountId), result = await read(scope, notebookId);
      await commit(scope.auth.ctx);return {notebook: projection(result)};
    },
    async saveWorkspaceNotebook(principal, accountId, notebookId, body) {
      const content = normalizeWorkspaceNotebookBody(body, {saving: true, fail}), scope = await accountScope(principal, accountId, {write: true});
      const result = await read(scope, notebookId, 'edit'), row = result.row;
      if (row.revision !== body.expectedRevision) fail(409, 'This notebook changed. Reopen it before saving; retain your draft for review.');
      if ((content.purpose || 'general') !== (row.value.purpose || 'general') && row.value.ownerUserId !== scope.auth.userId) fail(403,'Only the notebook creator can change its notebook type.');
      if (content.projectId !== row.value.projectId || content.purpose === 'research') await projectScope(scope.auth, content.projectId, 'edit',content.purpose === 'research' ? scope.accountId : undefined);
      const changed = update(row, {...row.value, ...content, revision: row.revision + 1, updatedAt: iso()});
      await commit(scope.auth.ctx, [changed]);return {notebook: projection({...result, row: changed})};
    },
    async getWorkspaceNotebookSharing(principal, accountId, notebookId) {
      const scope = await accountScope(principal, accountId), result = await read(scope, notebookId, 'manage_access');
      await commit(scope.auth.ctx);return sharingProjection(result);
    },
    async saveWorkspaceNotebookSharing(principal, accountId, notebookId, body) {
      if (!object(body) || !Object.hasOwn(body, 'sharing') || Object.keys(body).some(key => !['expectedRevision', 'sharing'].includes(key)) || !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1)
        fail(400, 'Use an expected notebook revision and explicit sharing settings.');
      const scope = await accountScope(principal, accountId), result = await read(scope, notebookId, 'manage_access'), row = result.row;
      if (row.revision !== body.expectedRevision) fail(409, 'Notebook sharing changed. Refresh before editing it.');
      // Retaining or reducing an existing audience cannot restore an expired
      // grant. Parse historical timestamps first so expiry does not block
      // revocation; any new/wider authority still requires current write rights.
      const sharing = normalizeWorkspaceNotebookSharing(body.sharing, {now: instant().getTime(), stored: true, fail});
      const widening = workspaceNotebookSharingWidens(result.sharing, sharing);
      if (widening) {
        if (!scope.canEdit) fail(403, 'Notebook write entitlement is required to add or widen sharing.');
        if (scope.account.value.workspace_id) await entitlement(scope.auth, scope.account.value.workspace_id, 'storage_writes');
        normalizeWorkspaceNotebookSharing(sharing, {now: instant().getTime(), fail});
      }
      if (scope.account.value.type === 'personal' && widening && sharedAudience(sharing)) fail(403, 'Personal notebooks remain private; use an organization account for team sharing.');
      for (const audience of widening ? sharing.teams : []) {
        const selected = await teams.authority(scope.auth, id(audience.teamId));
        if (selected.team.value.account_id !== scope.accountId || selected.team.value.workspace_id !== scope.account.value.workspace_id)
          fail(403, 'Choose a current Team in the notebook exact account/workspace.');
      }
      const changed = update(row, {...row.value, sharing, visibility: sharedAudience(sharing) ? 'shared' : 'private', revision: row.revision + 1, updatedAt: iso()});
      const key = `${sharedPrefix}${notebookId}`, index = await get(scope.auth.ctx, accountKey(scope.accountId), key), writes = [changed];
      if (sharedAudience(sharing)) writes.push(record(accountKey(scope.accountId), key, {id: notebookId, accountId: scope.accountId, ownerUserId: row.value.ownerUserId}, (index?.revision || 0) + 1));
      else if (index) writes.push(update(index, {...index.value, active: false}));
      let sourceVisible = true;
      try {await projectScope(scope.auth, row.value.projectId);} catch (error) {if (![403, 404].includes(error.statusCode)) throw error;sourceVisible = false;}
      await commit(scope.auth.ctx, writes);return {...sharingProjection({...result, row: changed, sharing}), ...(sourceVisible ? {notebook: projection({...result, row: changed, sharing})} : {})};
    }
  };
}
