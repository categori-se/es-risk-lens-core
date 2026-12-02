import {accountContextTemplate,validateAccountContext} from './account-context-config.js';

export function withAccountContextConsole(adapter,win) {
  async function scope(){const c=await adapter.getContext();if(!c?.capabilities?.navigation||!c.accountId)throw Error('Choose an authorized account before configuring portfolio context.');return {mode:c.mode,actorId:c.actorId||(c.mode==='local'?'local-owner':''),accountId:c.accountId};}
  return {...adapter,getContext(){const c=adapter.getContext();return {...c,capabilities:{...c.capabilities,portfolio:Boolean(win&&c.capabilities?.navigation&&c.accountId)}};},
    async portfolio(action,input){
      const selected=await scope();
      if(action==='template')return accountContextTemplate(selected.accountId);
      if(action==='status'){const api=adapter.portfolioApi?.();if(!api?.getAccountPortfolio)throw Error('Open account context to connect its account-level portfolio service.');const value=await api.getAccountPortfolio(selected.accountId);return {accountId:selected.accountId,enabled:value.enabled,configured:!!value.edition||value.imports.some(x=>x.status==='active'),edition:value.edition,imports:value.imports,storage:selected.mode==='preview'?'Demo session account configuration':'Account-level portfolio service'};}
      const operations={enable:'enable',share:'policy',request:'request',approve:'decide',decline:'decide',revoke:'revoke','import-shared':'import','import-public':'import-public','remove-import':'remove-import'};
      if(Object.hasOwn(operations,action)){if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Supply operation fields as a JSON object.');const api=adapter.portfolioApi?.();if(!api?.accountPortfolioCommand)throw Error('The account sharing service is unavailable.');const previous=await api.getAccountPortfolio(selected.accountId),body={...input,...(action==='share'?{allowedAccountIds:input.allowedAccountIds||[]}:{}),...(['approve','decline'].includes(action)?{approve:action==='approve'}:{}),operation:operations[action],expectedRevision:previous.revision};if(JSON.stringify(await scope())!==JSON.stringify(selected))throw Error('The selected account changed. Repeat the operation in its intended account.');const result=await api.accountPortfolioCommand(selected.accountId,body);if(action==='enable')win.document?.querySelector('.route-app')?.dispatchEvent(new win.CustomEvent('esia-portfolio-feature',{bubbles:true,detail:{accountId:selected.accountId,enabled:result.enabled}}));win.dispatchEvent(new win.CustomEvent('esia-portfolio-sharing-changed'));return result;}
      if(action==='validate'||action==='import'){
        const profile=validateAccountContext(input,selected);
        if(action==='validate')return {accountId:selected.accountId,valid:true,records:profile.records.length,source:profile.source};
        if(selected.mode==='local')throw Error('Local console supports portfolio templates and validation. Enable session imports in the hosted account context UI; this command does not create native account records.');
        // Re-read scope after validation; no command may carry a stale account.
        if(JSON.stringify(await scope())!==JSON.stringify(selected))throw Error('The selected account changed. Validate again.');
        const api=adapter.portfolioApi?.();if(!api?.getAccountPortfolio||!api.accountPortfolioCommand)throw Error('Account portfolio service is unavailable; no session-only substitute was created.');
        const previous=await api.getAccountPortfolio(selected.accountId);if(JSON.stringify(await scope())!==JSON.stringify(selected))throw Error('The selected account changed. Review the import again.');await api.accountPortfolioCommand(selected.accountId,{operation:'configure',expectedRevision:previous.revision,configuration:{title:profile.source.title,sourceIds:[],profile}});win.dispatchEvent(new win.CustomEvent('esia-portfolio-sharing-changed'));
        return {accountId:selected.accountId,configured:true,records:profile.records.length,storage:selected.mode==='preview'?'Demo session account configuration':'Account-level portfolio configuration; sharing remains unchanged.'};
      }
      if(action==='open'||action==='setup'){
        const query=new URLSearchParams({workspaceAccount:selected.accountId});if(selected.mode==='preview')query.set('preview','demo');
        const path='/account-context?'+query+(action==='setup'?'#setup':'');
        if(typeof adapter.openPortfolioContext!=='function')throw Error('Account context navigation is unavailable in this shell.');
        await adapter.openPortfolioContext(path);return {opened:path};
      }
      throw Error('Use portfolio status, template, validate, import, setup or open.');
    }};
}
