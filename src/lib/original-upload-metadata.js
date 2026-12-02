import {normalizeTags} from './concept-tags.js';
import {assertEngagement,boundedText,exactKeys,isObject} from './engagement-domain.js';
import {publicIntakeRecordUrl} from './transaction-intake.js';

// Pure descriptive validation shared by local intake and authenticated upload.
// Importing it never loads sign-in, request or object-storage adapters.
export function normalizeOriginalUploadMetadata(value,{profile='descriptive'}={}){
 if(profile==='transaction_intake_manual_original')return normalizeTransactionIntakeUploadMetadata(value);
 assertEngagement(profile==='descriptive','Choose a supported original metadata profile.');
 if(value===undefined||value===null)return null;
 exactKeys(value,['title','description','tags'],'Original document metadata');
 const rawTags=value.tags??[];
 assertEngagement(typeof rawTags==='string'||Array.isArray(rawTags)&&rawTags.length<=50&&rawTags.every(tag=>typeof tag==='string'||isObject(tag)&&typeof tag.label==='string'),'Use up to 50 supported document concept tags.');
 const metadata={title:boundedText(value.title,'Document title',{required:true,max:2000}),description:boundedText(value.description,'Document description',{max:12000}),tags:normalizeTags(rawTags)};
 assertEngagement(JSON.stringify(metadata).length<=20_000,'Original metadata must be bounded portable JSON.');
 return metadata;
}

/** Source provenance is an owner claim. It never grants processing rights or
 * changes an existing original, protected case or source authority layer. */
export function normalizeTransactionIntakeUploadMetadata(value){
 exactKeys(value,['title','description','tags','sourceKind','sourceUrl','intakeId','sourceScope','manualSourceClaim','aiPermission','trainingPermission','redistributionPermission'],'Transaction intake original metadata');
 const safe=id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,191}$/.test(id)&&!id.includes('..'),claim=value.manualSourceClaim;
 assertEngagement(value.sourceKind==='public_research'&&value.sourceScope==='owner_reported_manual_source'&&safe(value.intakeId)&&isObject(claim),'Use an exact owner-reported intake source.');
 exactKeys(claim,['schemaVersion','kind','accountId','projectId','recordId','publicSourceConfirmed','reviewState'],'Manual source claim');
 assertEngagement(claim.schemaVersion===1&&claim.kind==='transaction_intake_original'&&[claim.accountId,claim.projectId,claim.recordId].every(safe)&&claim.publicSourceConfirmed===true&&claim.reviewState==='unreviewed','Confirm this exact public source without an approval override.');
 assertEngagement(['aiPermission','trainingPermission','redistributionPermission'].every(key=>value[key]===null),'Source processing rights remain unresolved.');
 const descriptive=normalizeOriginalUploadMetadata({title:value.title,description:value.description,tags:value.tags}),sourceUrl=publicIntakeRecordUrl(value.sourceUrl),metadata={...descriptive,sourceKind:'public_research',sourceUrl,intakeId:value.intakeId,sourceScope:'owner_reported_manual_source',manualSourceClaim:structuredClone(claim),aiPermission:null,trainingPermission:null,redistributionPermission:null};
 assertEngagement(JSON.stringify(metadata).length<=20_000,'Original metadata must be bounded portable JSON.');return metadata;
}
