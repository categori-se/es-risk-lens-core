// This source distribution contains the generic qualification engine only.
// Institution-specific source identities, mappings and acceptance definitions
// are supplied separately by an authorized deployment/content configuration.
export const IFC_QUALIFICATION_SOURCE=Object.freeze({configured:false,frameworkId:null,sha256:null,versionId:null});
export function ifcGapActionQualificationDefinition(){
 throw Object.assign(Error('No institution-specific qualification definition is bundled. Configure an authorized definition through the generic qualification API.'),{status:501});
}
