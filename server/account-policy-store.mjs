import {assertAccountDefinition, assertAccountEntitlement, assertAccountUsageRole, activeAccountMember} from '../src/lib/account-policy.js';
import {validateWorkspaceParticipation} from '../vendor/workspace-contracts/src/index.js';

// Shared by memory and DynamoDB stores. A caller cannot bypass these invariants
// through another covered writer or turn a label edit into an ownership transfer.
export async function prepareAccountBoundaryTransaction(input,{get,conflict}) {
  const operations=[...input],byKey=new Map(operations.map(item=>[JSON.stringify([item.pk,item.sk]),item]));
  const find=(pk,sk)=>byKey.get(JSON.stringify([pk,sk]));
  const requireAccount=async accountId=>{
    const pk=`ACCOUNT#${accountId}`,profile=find(pk,'PROFILE'),existing=await get(pk,'PROFILE');
    if (existing && !profile) {
      const check={pk,sk:'PROFILE',expected:existing.revision};operations.push(check);byKey.set(JSON.stringify([pk,'PROFILE']),check);
    }
    return {profile,existing,account:profile?.put?.value||existing?.value};
  };
  try {
    for (const operation of input) {
      if (!operation.put && !operation.delete) continue;
      if (operation.pk.startsWith('ACCOUNT#') && operation.sk==='PROFILE') {
        const previous=await get(operation.pk,'PROFILE'),value=operation.put?.value;
        if (value) assertAccountUsageRole(value);
        if (previous?.value.policy_version===1) {
          if (!value) throw Error('Versioned account custody cannot be deleted.');
          assertAccountDefinition(value,{allowLegacy:false});
          for (const field of ['policy_version','account_id','workspace_id','owner_user_id','account_kind','capability_tier','billing_plan','billing_mode','client_state','created_from_account_id','created_by','institution_reference_id']) {
            if (previous.value[field]!==value[field]) throw Error('Account ownership, kind and entitlements require a dedicated accepted transition.');
          }
        } else if (value?.policy_version!==undefined) {
          assertAccountDefinition(value,{allowLegacy:false});
          if (previous) throw Error('Legacy account policy migration requires an explicit reviewed operation.');
          const workspace=find(`WORKSPACE#${value.workspace_id}`,'PROFILE')?.put?.value;
          const participant=find(`WORKSPACE#${value.workspace_id}`,`MEMBER#${value.owner_user_id}`)?.put?.value;
          const member=find(operation.pk,`MEMBER#${value.owner_user_id}`)?.put?.value;
          const features=find(`WORKSPACE#${value.workspace_id}`,'ENTITLEMENT')?.put?.value;
          const user=await get(`USER#${value.owner_user_id}`,'PROFILE');
          const approval=input.find(item=>item.pk.startsWith('ACCOUNT_AUTHORIZATION#') && item.sk==='PROFILE' && item.put?.value.status==='consumed' && item.put.value.account_id===value.account_id)?.put?.value;
          if (workspace?.identity?.workspace_id!==value.workspace_id || workspace.identity.status!=='active' || workspace.account_id!==value.account_id || workspace.owner_user_id!==value.owner_user_id ||
              participant?.identity?.user_id!==value.owner_user_id || participant.identity.workspace_id!==value.workspace_id || participant.identity.mode!=='member' || participant.identity.status!=='active' || participant.role!=='owner' ||
              !activeAccountMember(value,member,value.owner_user_id,Date.parse(member?.accepted_at)) || member.role!=='owner' ||
              user?.value.status!=='active' || user.value.user_id!==value.owner_user_id || user.value.identity?.status!=='active' ||
              typeof user.value.email!=='string' || user.value.email.length>320 || !/^[^\s@]+@[^\s@]+$/.test(user.value.email) ||
              approval?.user_id!==value.owner_user_id || approval.account_kind!==value.account_kind || approval.capability_tier!==value.capability_tier || approval.workspace_id!==value.workspace_id || approval.source_account_id!==value.created_from_account_id || approval.institution_reference_id!==value.institution_reference_id)
            throw Error('Account, workspace, primary owner and paid-plan authorization must be created atomically.');
          assertAccountEntitlement(value,features);
        }
      }
      if (operation.pk.startsWith('ACCOUNT#') && operation.sk.startsWith('MEMBER#')) {
        const {account}=await requireAccount(operation.pk.slice('ACCOUNT#'.length));
        if (account?.policy_version!==1) continue;
        const previous=await get(operation.pk,operation.sk),value=operation.put?.value;
        if (operation.delete || !operation.put || operation.put.value.status==='active' && !activeAccountMember(account,operation.put.value,operation.sk.slice('MEMBER#'.length),Date.parse(operation.put.value.accepted_at)))
          throw Error('A versioned account requires explicit, accepted, scope-consistent membership.');
        if (operation.sk===`MEMBER#${account.owner_user_id}` && (operation.put.value.status!=='active' || operation.put.value.role!=='owner')) throw Error('The exact primary owner cannot be revoked or replaced through a member edit.');
        if (value.status==='active' && value.user_id!==account.owner_user_id && (!previous || previous.value.status!=='active' || previous.value.role!==value.role)) {
          const invitation=find(`ACCOUNT_INVITATION#${value.invitation_id}`,'PROFILE')?.put?.value;
          if (invitation?.status!=='accepted' || invitation.account_id!==account.account_id || invitation.recipient_user_id!==value.user_id ||
              invitation.accepted_by!==value.user_id || invitation.role!==value.role || invitation.member_revision!==(previous?.revision??null))
            throw Error('A new account role requires the exact recipient acceptance in the same transaction.');
        }
        if (value.status==='active') {
          const participant=find(`WORKSPACE#${account.workspace_id}`,`MEMBER#${value.user_id}`)?.put||await get(`WORKSPACE#${account.workspace_id}`,`MEMBER#${value.user_id}`);
          if (participant?.value.identity?.status!=='active' || participant.value.role!==value.role || participant.value.identity.user_id!==value.user_id || participant.value.identity.workspace_id!==account.workspace_id)
            throw Error('Account and security-workspace roles must change together.');
        }
      }
      if (operation.pk.startsWith('WORKSPACE#') && operation.sk==='PROFILE') {
        const previous=await get(operation.pk,'PROFILE'),candidate=operation.put?.value||previous?.value;
        if (candidate?.account_id) {
          const {account}=await requireAccount(candidate.account_id);
          if (account?.policy_version===1 && (!operation.put || operation.delete || candidate.account_id!==account.account_id ||
              candidate.identity?.workspace_id!==account.workspace_id || candidate.owner_user_id!==account.owner_user_id ||
              previous && previous.value.account_id!==candidate.account_id)) throw Error('The workspace must preserve its exact account and primary-owner custody.');
        }
      }
      if (operation.pk.startsWith('WORKSPACE#') && operation.sk.startsWith('MEMBER#') && operation.put?.value.identity?.status==='active') {
        const workspace=find(operation.pk,'PROFILE')?.put||await get(operation.pk,'PROFILE');
        if(workspace?.value.account_id){
          const {account}=await requireAccount(workspace.value.account_id);
          if(account?.policy_version===1){
            const userId=operation.sk.slice('MEMBER#'.length),membership=find(`ACCOUNT#${account.account_id}`,`MEMBER#${userId}`)?.put||await get(`ACCOUNT#${account.account_id}`,`MEMBER#${userId}`);
            const value=operation.put.value;
            if(validateWorkspaceParticipation(value.identity).length || value.identity.mode!=='member' || value.identity.user_id!==userId || value.identity.workspace_id!==account.workspace_id ||
                !activeAccountMember(account,membership?.value,userId,Date.parse(membership?.value.accepted_at)) || membership.value.role!==value.role)
              throw Error('An active workspace participation requires its exact accepted account role.');
          }
        }
      }
      if (operation.pk.startsWith('ACCOUNT_AUTHORIZATION#') && operation.sk==='PROFILE') {
        const previous=await get(operation.pk,'PROFILE'),value=operation.put?.value;
        if (previous) {
          if (!value || operation.delete || previous.value.status!=='approved' || value.status!=='consumed' ||
              !find(`ACCOUNT#${value.account_id}`,'PROFILE')?.put ||
              ['account_id','workspace_id','user_id','account_kind','capability_tier','source_account_id','expires_at','institution_reference_id'].some(field=>value[field]!==previous.value[field]))
            throw Error('A provisioning authorization can be consumed once for its exact approved account.');
        }
      }
      if (operation.pk.startsWith('WORKSPACE#') && operation.sk==='ENTITLEMENT') {
        const workspace=find(operation.pk,'PROFILE')?.put||await get(operation.pk,'PROFILE');
        if (!workspace?.value.account_id) continue;
        const {account}=await requireAccount(workspace.value.account_id);
        if (account?.policy_version===1) {
          if (!operation.put || operation.delete) throw Error('Versioned entitlements require a deliberate lifecycle transition.');
          assertAccountEntitlement(account,operation.put.value);
        }
      }
    }
    if (operations.length>100) throw Error('Account boundary checks exceed the transaction limit.');
    return operations;
  } catch (error) {throw conflict(error.message);}
}
