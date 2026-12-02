// A manual association to an exact existing source version. This record does
// not copy an original or establish substantive evidence or professional review.
import {assertEngagement as assert, boundedText as text, exactKeys, sha256Pattern, stableJson} from './engagement-domain.js';

export const documentLinkLimits = Object.freeze({records:1000,sectionId:192,sectionLabel:500,note:10000});
export const documentLinkFields = Object.freeze(['sourceVersionId','sourceSha256','sectionId','sectionLabel','note','status']);
export const documentLinkInputFields = Object.freeze(['sourceVersionId','sectionId','sectionLabel','note']);
export const documentSectionIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/;

export function normalizeDocumentLink(input) {
  exactKeys(input,documentLinkInputFields,'Section document association');
  const sourceVersionId=text(input.sourceVersionId,'Exact source version',{required:true,max:192}),
    sectionId=text(input.sectionId,'Section identifier',{required:true,max:documentLinkLimits.sectionId});
  assert(sourceVersionId===input.sourceVersionId,'Retain the exact source version identifier.');
  assert(sectionId===input.sectionId&&documentSectionIdPattern.test(sectionId),'Use a portable section identifier of at most 192 letters, digits, dots, underscores, colons or hyphens.');
  return {sourceVersionId,sectionId,sectionLabel:text(input.sectionLabel,'Section label',{required:true,max:documentLinkLimits.sectionLabel}),note:text(input.note,'Section document note',{max:documentLinkLimits.note})};
}

export function validateDocumentLink(record,{project}={}) {
  for(const row of [...(record.history||[]),record]) {
    const normalized=normalizeDocumentLink(Object.fromEntries(documentLinkInputFields.map(key=>[key,row[key]])));
    assert(Object.entries(normalized).every(([key,value])=>stableJson(value)===stableJson(row[key])),'Retain normalized section document association fields.');
    assert(['active','removed'].includes(row.status),'Use an active or removed section document association.');
    const source=project?.resources?.flatMap(resource=>resource.versions||[]).find(version=>version.id===row.sourceVersionId);
    assert(source,'The associated original version does not belong to the engagement source project.',404);
    assert(sha256Pattern.test(row.sourceSha256||'')&&source.sha256===row.sourceSha256,'The section document association must pin the exact original SHA256.');
    assert(row.sourceVersionId===record.sourceVersionId&&row.sourceSha256===record.sourceSha256,'Keep every section document association pinned to its original source version and SHA256.');
  }
}
