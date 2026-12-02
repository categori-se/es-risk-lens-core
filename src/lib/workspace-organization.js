import {memberMatchesUser} from './access-model.js';

export function personalAccountForUser(context) {
  return (context.accounts || []).find(account => account.type === 'personal' && account.owner_user_id === context.user?.user_id) ||
    (context.accounts || []).find(account => account.type === 'personal' && account.account_id === context.workspace?.account_id && context.workspace?.owner_user_id === context.user?.user_id);
}

// Presentation only: these labels never grant access or turn an institution
// profile into a security workspace. Callers supply their authorized projection.
export function accountRoleLabel(account, context, now = Date.now()) {
  const owner = ownerId(account, context);
  if (owner && owner === context.user.user_id) return account.type === 'personal' ? 'Owner' : 'Primary owner';
  const member = (context.accountMembers || []).find(row => row.account_id === account.account_id && memberMatchesUser(row, context.user) &&
    (!row.expires_at || Date.parse(row.expires_at) > now) && (!row.not_before || Date.parse(row.not_before) <= now));
  if (!member) return 'Shared access';
  if (account.type === 'personal' && member.role === 'co_owner') return 'Member';
  if (member.mode === 'guest' || member.membership_type === 'guest' || /^guest_/.test(member.role || '')) return /editor/.test(member.role || '') ? 'Guest editor' : 'Guest viewer';
  return ({co_owner:'Co-owner', owner:'Owner role', account_admin:'Administrator', administrator:'Administrator', editor:'Editor', viewer:'Viewer', member:'Member'})[member.role] || 'Member';
}

export function primaryOwnerLabel(account, context) {
  const owner = ownerId(account, context);
  if (!owner) return 'Not recorded';
  if (owner === context.user.user_id) return context.user.name || 'You';
  const member = (context.accountMembers || []).find(row => row.account_id === account.account_id && row.user_id === owner);
  return member?.name || member?.email || 'Recorded account owner';
}
function ownerId(account, context) {
  return account.owner_user_id || (context.workspace?.account_id === account.account_id ? context.workspace.owner_user_id : null);
}

export function accountTeamRows(teams, accountId) {
  const rows = teams.filter(team => team.account_id === accountId);
  const byId = new Map(rows.map(team => [team.team_id, team]));
  const children = new Map(), roots = [];
  for (const team of rows) {
    if (team.parent_team_id && team.parent_team_id !== team.team_id && byId.has(team.parent_team_id)) {
      const siblings = children.get(team.parent_team_id) || [];
      siblings.push(team);children.set(team.parent_team_id, siblings);
    } else roots.push(team);
  }
  const output = [], seen = new Set();
  function visit(team, path = []) {
    if (seen.has(team.team_id)) return;
    seen.add(team.team_id);output.push({team, depth:path.length, path:[...path, team.name]});
    for (const child of (children.get(team.team_id) || []).sort(byName)) visit(child, [...path, team.name]);
  }
  for (const team of roots.sort(byName)) visit(team);
  // Preserve access to legacy incomplete/cyclic structures without inventing a
  // cross-account parent or hiding an existing working area.
  for (const team of rows.sort(byName)) if (!seen.has(team.team_id)) visit(team);
  return output;
}
function byName(a, b) {return a.name.localeCompare(b.name) || a.team_id.localeCompare(b.team_id);}
