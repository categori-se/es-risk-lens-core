// Native membership remains app-owned. A shared registry needs an explicit adapter.
export async function mappedTeamEligibility({canonicalTeamId,fail}){if(canonicalTeamId===undefined)return{eligible:true,until:Infinity,mapped:false};fail(503,'No customer shared Team registry adapter is configured.');}
