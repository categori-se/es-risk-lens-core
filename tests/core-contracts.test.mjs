import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceReview,documentAttributes,aiContracts} from '../index.js';

test('identical publication bytes preserve account custody and require a separate retention decision',()=>{
 const left={artifact_id:'client-record',account_id:'client',project_id:'riverbend',original:{sha256:'a'.repeat(64),size_bytes:64}};
 const right={...left,artifact_id:'lender-record',account_id:'lender'};
 assert.equal(sourceReview.sourceCopyComparison(left,right).status,'identical_bytes');
 assert.equal(sourceReview.sourceCopyComparison(left,{...right,artifact_id:left.artifact_id}).status,'unresolved');
 assert.equal(sourceReview.sourceCopyComparison(left,{...left}).status,'shared_reference');
 assert.equal(sourceReview.sourceCopyComparison(left,{...right,original:{...right.original,size_bytes:65}}).status,'different_bytes');
 assert.equal(sourceReview.sourceCopyComparison(left,{...right,original:null}).status,'unresolved');
 assert.ok(sourceReview.sourceUseRights.some(([id])=>id==='training'));
 assert.ok(sourceReview.sourceRelationshipTypes.some(([id])=>id==='client_evidence_used_by_lender'));
 assert.ok(sourceReview.sourceRelationshipTypes.some(([id])=>id==='amends_esap_agreement'));
});

test('document discovery keeps author and monitoring roles separate and cannot assign source-use rights',()=>{
 const normalized=documentAttributes.normalizeDocumentAttributes({schemaVersion:1,documentTypes:['ESIA','ESAP','Monitoring report'],authorRoles:['lender'],monitoringRoles:['independent'],countries:['Turkey'],managementPlans:['RAP','BAP']});
 assert.deepEqual(normalized.documentTypes,['esia','esap','monitoring_report']);
 assert.deepEqual(normalized.authorRoles,['lender']);assert.deepEqual(normalized.monitoringRoles,['independent']);
 assert.deepEqual(normalized.countries,['Türkiye']);assert.deepEqual(normalized.managementPlans,['resettlement_plan','biodiversity']);
 assert.throws(()=>documentAttributes.normalizeDocumentAttributes({schemaVersion:1,rights:{training:true}}));
});

test('an AI payload cannot promote itself from a draft to a human-approved conclusion',()=>{
 const skill={outputSchema:'risk-lens-synthetic-draft-v1',allowedKinds:[]};
 const result=aiContracts.validateEsAiOutput({schema:skill.outputSchema,state:'approved',answer:'Synthetic answer',citations:[],items:[]},{skill});
 assert.equal(result.valid,false);assert.ok(result.errors.some(error=>error.code==='human_authority'));
 const noContext=aiContracts.validateEsAiOutput({schema:skill.outputSchema,state:'ai_draft',answer:'Synthetic answer',citations:[],items:[]});
 assert.equal(noContext.valid,false);assert.ok(noContext.errors.some(error=>error.code==='skill_required'));
});
