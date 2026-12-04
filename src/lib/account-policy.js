// Account purpose, subscription eligibility and authority are separate facts.
// This module is shared by the server and presentation; it grants no content access.
export const accountKinds = Object.freeze(['private', 'team', 'pro', 'enterprise', 'client']);
export const accountKindLabels = Object.freeze({private:'Private Account', team:'Team Account', pro:'Pro Account', enterprise:'Enterprise Account', client:'Client Account'});
export const accountUsageRoles = Object.freeze(['lender','client_project','practitioner']);
export const accountUsageRoleLabels = Object.freeze({lender:'Lender / finance institution',client_project:'Client / project',practitioner:'Individual expert / practitioner'});
// Institution and project mappings are separate controlled inputs.
// Use an explicit account usage role when no generic account-kind default applies.
const lenderReferences = new Set();
const clientProjectReferences = new Set();
export function accountUsageRole(account) {
  if (!account || typeof account !== 'object') return null;
  // An invalid explicit classification never silently becomes a default.
  if (account.account_usage_role !== undefined) return accountUsageRoles.includes(account.account_usage_role) ? account.account_usage_role : null;
  if (account.institution_reference_id !== undefined) return lenderReferences.has(account.institution_reference_id) ? 'lender' : clientProjectReferences.has(account.institution_reference_id) ? 'client_project' : null;
  if (accountKind(account) === 'private') return 'practitioner';
  if (accountKind(account) === 'client') return 'client_project';
  return null;
}
export function assertAccountUsageRole(account) {
  if (account?.account_usage_role !== undefined && !accountUsageRoles.includes(account.account_usage_role)) throw new TypeError('Choose a lender, client/project or individual expert/practitioner account usage role.');
  return account;
}
export function accountUsageRoleSource(account) {
  if (account?.account_usage_role !== undefined) return accountUsageRoles.includes(account.account_usage_role) ? 'explicit' : 'unclassified';
  if (!accountUsageRole(account)) return 'unclassified';
  return account?.institution_reference_id !== undefined ? 'institution_reference' : 'account_kind';
}
export const accountTierEligibility = Object.freeze({private:['community','team','pro','enterprise'], team:['team'], pro:['pro'], enterprise:['enterprise'], client:['client']});
export const accountTierLimits = Object.freeze({
  community:Object.freeze({projects:3, compute_units:80, storage_bytes:2 * 1000 ** 3}),
  team:Object.freeze({projects:25, compute_units:600, storage_bytes:50 * 1000 ** 3}),
  pro:Object.freeze({projects:25, compute_units:600, storage_bytes:50 * 1000 ** 3}),
  enterprise:Object.freeze({projects:null, compute_units:null, storage_bytes:null})
});
export const accountMemberRoles = Object.freeze(['owner','co_owner','administrator','editor','viewer','member','account_admin']);
const exact = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = message => {throw new TypeError(message);};
const canonicalTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
export function accountKind(account) {
  if (account?.type === 'personal') return 'private';
  if (accountKinds.includes(account?.account_kind)) return account.account_kind;
  return ({client_org:'client', consulting_firm:'pro'})[account?.type] || null;
}
export function capabilityTier(account) {
  return account?.capability_tier || ({individual:'community', private:'community', productive:'team', powerful:'enterprise'})[account?.billing_plan] || account?.billing_plan || null;
}
export function assertAccountDefinition(account, {allowLegacy = true} = {}) {
  if (!object(account)) invalid('An account definition is required.');
  assertAccountUsageRole(account);
  if (account.policy_version === undefined && allowLegacy) return account;
  if (account.policy_version !== 1 || !accountKinds.includes(account.account_kind) ||
      !accountTierEligibility[account.account_kind].includes(account.capability_tier) ||
      ![account.account_id,account.workspace_id,account.owner_user_id,account.created_by].every(exact) ||
      account.billing_plan !== account.capability_tier ||
      (account.account_kind === 'private') !== (account.type === 'personal') ||
      account.account_kind !== 'private' && !['client_org','consulting_firm','organization'].includes(account.type) ||
      !['active','suspended','archived'].includes(account.status)) invalid('The account kind, tier, owner and security workspace must be consistent.');
  if (account.account_kind === 'client' && (!exact(account.created_from_account_id) || account.billing_mode !== 'contributor' || account.client_state !== 'holding'))
    invalid('A client holding account requires its creating account and contributor billing boundary.');
  if (account.account_kind !== 'client' && (account.billing_mode !== 'self' || account.client_state !== undefined))
    invalid('An owned account uses its own entitlements.');
  if (account.institution_reference_id !== undefined && (account.account_kind !== 'enterprise' || typeof account.institution_reference_id !== 'string' || !/^[a-z][a-z0-9_]{0,95}$/.test(account.institution_reference_id)))
    invalid('An institution reference requires an explicitly provisioned Enterprise account and exact reference identity.');
  return account;
}
export function activeAccountMember(account, member, userId, now = Date.now()) {
  if (!Number.isFinite(now) || !object(member) || !exact(userId) || member.user_id !== userId || member.status !== 'active' ||
      member.account_id !== undefined && member.account_id !== account.account_id ||
      !accountMemberRoles.includes(member.role) && !(account.policy_version===undefined && member.role==='reviewer')) return false;
  for (const [field, future] of [['not_before',true],['expires_at',false]]) {
    if (member[field] === undefined || member[field] === null) continue;
    const time = Date.parse(member[field]);
    if (!Number.isFinite(time) || (future ? time > now : time <= now)) return false;
  }
  if (member.role === 'owner' && userId !== account.owner_user_id || accountKind(account) === 'private' && member.role === 'co_owner') return false;
  if (account.policy_version === 1 && (member.membership_version !== 1 || member.account_id !== account.account_id || !canonicalTime(member.accepted_at) || Date.parse(member.accepted_at)>now)) return false;
  return true;
}
export function accountMemberCan(account, member, userId, action, now = Date.now()) {
  if (!activeAccountMember(account,member,userId,now)) return false;
  if (action === 'view_account') return true;
  if (action === 'transfer_account') return accountKind(account) !== 'private' && userId === account.owner_user_id && member.role === 'owner';
  const controller = userId === account.owner_user_id && ['owner','account_admin'].includes(member.role) ||
    accountKind(account) !== 'private' && ['co_owner','administrator','account_admin'].includes(member.role);
  const ownershipController=userId===account.owner_user_id && ['owner','account_admin'].includes(member.role) || accountKind(account)!=='private' && member.role==='co_owner';
  if (['manage_account','manage_members'].includes(action)) return controller;
  if (['manage_ownership','manage_billing','create_accounts'].includes(action)) return ownershipController;
  if (action === 'create_client_accounts') return ownershipController && ['private','pro','enterprise'].includes(accountKind(account));
  if (action === 'create_project' || action === 'create_notebook') return controller || ['editor','member'].includes(member.role);
  // Account roles never confer resource access or professional responsibility.
  return false;
}
export function accountEntitlement(account) {
  assertAccountDefinition(account,{allowLegacy:false});
  const limits=accountTierLimits[account.capability_tier];
  return {schema_version:1, account_id:account.account_id, workspace_id:account.workspace_id, status:'active', plan:account.capability_tier,
    billing_mode:account.billing_mode, can_create_projects:Boolean(limits), can_invite_editors:account.capability_tier !== 'community',
    can_create_client_accounts:['private','pro','enterprise'].includes(account.account_kind), storage_writes:Boolean(limits),
    max_private_projects:limits?.projects ?? null, monthly_compute_units:limits ? limits.compute_units : 0, storage_bytes:limits ? limits.storage_bytes : 0};
}
export function assertAccountEntitlement(account, entitlement) {
  assertAccountDefinition(account,{allowLegacy:false});
  const expected=accountEntitlement(account);
  if (!object(entitlement) || entitlement.schema_version !== 1 || entitlement.account_id !== account.account_id || entitlement.workspace_id !== account.workspace_id ||
      entitlement.plan !== account.capability_tier || entitlement.billing_mode !== account.billing_mode || !['active','suspended'].includes(entitlement.status))
    invalid('The entitlement must belong to this exact account, workspace and tier.');
  for (const field of ['can_create_projects','can_invite_editors','can_create_client_accounts','storage_writes']) {
    if (typeof entitlement[field] !== 'boolean' || entitlement[field] && !expected[field]) invalid('An entitlement cannot exceed its account tier.');
  }
  for (const field of ['max_private_projects','monthly_compute_units','storage_bytes']) {
    const limit=entitlement[field], ceiling=expected[field];
    if (limit === null ? ceiling !== null : !Number.isSafeInteger(limit) || limit < 0 || ceiling !== null && limit > ceiling)
      invalid('Account capacity must be bounded by its approved tier.');
  }
  return entitlement;
}
export function assertClientContribution(value, {client, contributor, now = Date.now()} = {}) {
  assertAccountDefinition(client,{allowLegacy:false});
  assertAccountDefinition(contributor);
  if (!Number.isFinite(now) || client.account_kind !== 'client' || !object(value) || value.schema_version !== 1 || value.client_account_id !== client.account_id || value.contributor_account_id===client.account_id ||
      value.contributor_account_id !== contributor?.account_id || !['private','pro','enterprise'].includes(accountKind(contributor)) ||
      contributor.status !== 'active' || value.status !== 'accepted' || ![value.contribution_id,value.accepted_by,value.authorized_by].every(exact) ||
      !canonicalTime(value.expires_at) || Date.parse(value.expires_at) <= now || !Array.isArray(value.spender_user_ids) ||
      !value.spender_user_ids.length || value.spender_user_ids.length > 20 || value.spender_user_ids.some(userId=>!exact(userId)) ||
      new Set(value.spender_user_ids).size !== value.spender_user_ids.length || !object(value.allowances) || Object.keys(value.allowances).length!==3 ||
      Object.keys(value.allowances).some(field=>!['projects','storage_bytes','compute_units'].includes(field)) ||
      Object.values(value.allowances).some(limit=>!Number.isSafeInteger(limit) || limit < 0)) invalid('A current accepted contribution with an exact payer and bounded allowances is required.');
  const limits=accountTierLimits[capabilityTier(contributor)];
  if (!limits || Object.entries(value.allowances).some(([unit,limit])=>limits[unit]!==null && limit>limits[unit])) invalid('Contributed allowances cannot exceed the contributing account tier.');
  return value;
}
export function assertClientTransfer(value, {client, incomingOwner, now = Date.now()} = {}) {
  assertAccountDefinition(client,{allowLegacy:false});
  if (client.account_kind !== 'client' || !object(value) || value.schema_version !== 1 || value.status !== 'accepted' ||
      value.client_account_id !== client.account_id || value.from_owner_user_id !== client.owner_user_id ||
      !exact(value.transfer_id) || !['team','pro','enterprise'].includes(value.target_kind) ||
      !accountTierEligibility[value.target_kind].includes(value.target_tier) || !Number.isSafeInteger(value.account_revision) || value.account_revision < 1 ||
      incomingOwner?.type !== 'personal' || incomingOwner.status !== 'active' || value.to_owner_user_id !== incomingOwner.owner_user_id ||
      value.accepted_by !== incomingOwner.owner_user_id || !canonicalTime(value.expires_at) || Date.parse(value.expires_at) <= now)
    invalid('An accepted, revision-bound conversion to a Team, Pro or Enterprise account and an exact private owner is required.');
  return value;
}
