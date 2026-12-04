import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {accountPolicy,accountFiles,documentAttributes} from '../index.js';

test('account purpose requires explicit roles or generic account-kind defaults without institution mappings',()=>{
 assert.deepEqual(accountPolicy.accountUsageRoles,['lender','client_project','practitioner']);
 for(const role of accountPolicy.accountUsageRoles)assert.equal(accountPolicy.accountUsageRole({account_usage_role:role}),role);
 assert.equal(accountPolicy.accountUsageRole({account_kind:'private'}),'practitioner');
 assert.equal(accountPolicy.accountUsageRole({account_kind:'client'}),'client_project');
 assert.equal(accountPolicy.accountUsageRole({account_kind:'private',account_usage_role:'invalid'}),null);
 assert.equal(accountPolicy.accountUsageRole({name:'Example lender',account_kind:'enterprise',institution_reference_id:'world_bank'}),null);
 assert.equal(accountPolicy.accountUsageRole({account_kind:'enterprise',institution_reference_id:'bel'}),null);
 assert.equal(accountPolicy.accountUsageRoleSource({account_usage_role:'lender'}),'explicit');
});

test('virtual file directories retain one original across perspectives without changing custody or rights',()=>{
 const source={artifact_id:'synthetic-original',owner:{status:'unknown'},rights:{training:false},original:{sha256:'a'.repeat(64),version_id:'synthetic-v1'},document_attributes:{schemaVersion:1,documentTypes:['management_plan','financing_agreement'],lifecycleStages:['planning','operations']}};
 const before=structuredClone(source);
 assert.deepEqual(accountFiles.documentFileWorkflowMemberships(source,'lender'),['due_diligence','monitoring_supervision']);
 assert.deepEqual(accountFiles.documentFileWorkflowMemberships(source,'client_project'),['planning','implementation_operations']);
 assert.deepEqual(accountFiles.documentFilePurposeMemberships(source),['management_plans','lender_commitments']);
 assert.deepEqual(source,before);
 source.document_attributes.workActivities=['client_implementation'];
 assert.equal(accountFiles.documentFileOrganization(source,'lender').classificationBasis,'related_work_activity_view');
 assert.deepEqual(accountFiles.documentFileWorkflowMemberships(source,'lender'),['monitoring_supervision']);
 source.document_attributes.workActivities=['Custom activity'];
 assert.deepEqual(accountFiles.documentFileWorkflowMemberships(source,'lender'),['unclassified']);
});

test('optional work activities preserve historical normalization and schema contracts',async()=>{
 const legacy={schemaVersion:1,documentTypes:['esia'],authorRoles:[],monitoringRoles:[],managementPlans:[],themes:[],countries:[],regions:[],sectors:[],lifecycleStages:[]};
 assert.equal(JSON.stringify(documentAttributes.normalizeDocumentAttributes(legacy)),JSON.stringify(legacy));
 assert.deepEqual(documentAttributes.normalizeDocumentAttributes({...legacy,workActivities:['Lender monitoring and supervision','lender_monitoring','Custom activity']}).workActivities,['lender_monitoring','Custom activity']);
 assert.deepEqual(documentAttributes.normalizeDocumentAttributes({...legacy,workActivities:[]}).workActivities,[]);
 const schema=JSON.parse(await readFile(new URL('../schemas/document-attributes.schema.json',import.meta.url),'utf8'));
 assert.equal(schema.properties.workActivities.maxItems,30);
 assert.ok(!schema.required.includes('workActivities'));
 const accountSchema=JSON.parse(await readFile(new URL('../schemas/account-policy.schema.json',import.meta.url),'utf8'));
 assert.deepEqual(accountSchema.$defs.account.properties.account_usage_role.enum,accountPolicy.accountUsageRoles);
});
