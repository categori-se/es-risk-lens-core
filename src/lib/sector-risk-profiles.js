// Maintained sector risk content and illustrative project references are separately controlled inputs.
export const sectorProfiles=[];
export function getSectorProfile(id){return sectorProfiles.find(profile=>profile.id===id);}
