const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value) && !value.split('.').some(part => ['__proto__','prototype','constructor'].includes(part));

/** Shared native/hosted vocabulary; resource authorization stays in adapters. */
export function reviewPolicyRequest(path, method = 'GET') {
  if (typeof path !== 'string' || !path.startsWith('/api/review-signoff-policies') || path.includes('\\') || /[\x00-\x20\x7f]|%2e|%2f|%5c/i.test(path) || path.split('/').some(part=>part==='.'||part==='..')) return null;
  let url;
  try {url = new URL(path,'https://review.invalid');} catch {return null;}
  if (url.origin !== 'https://review.invalid' || url.hash) return null;
  const match = /^\/api\/review-signoff-policies(?:\/([^/]+)(?:\/(signoffs|evaluate|submissions)(?:\/([^/]+)\/decisions)?)?)?$/.exec(url.pathname);
  if (!match) return null;
  let id, submissionId;
  try {id = match[1] && decodeURIComponent(match[1]);submissionId = match[3] && decodeURIComponent(match[3]);} catch {return null;}
  if ((id && !identifier(id)) || (submissionId && !identifier(submissionId))) return null;
  if (url.search && !(method === 'GET' && id && !match[2] && [...url.searchParams.keys()].every(key=>key==='revision') && url.searchParams.getAll('revision').length===1 && /^[1-9][0-9]*$/.test(url.searchParams.get('revision')) && Number.isSafeInteger(Number(url.searchParams.get('revision'))))) return null;
  if (!id && method === 'GET') return {operation:'policy-list'};
  if (!id && method === 'POST') return {operation:'policy-save'};
  if (!match[2] && id === 'backup' && method === 'GET') return {operation:'policy-backup'};
  if (!match[2] && id === 'restore' && method === 'POST') return {operation:'policy-restore'};
  if (!match[2] && method === 'GET') return {operation:'policy-get',policyId:id,...(url.search ? {revision:Number(url.searchParams.get('revision'))} : {})};
  if (method !== 'POST') return null;
  if (submissionId && match[2] === 'submissions') return {operation:'policy-decide',policyId:id,submissionId};
  if (submissionId) return null;
  const operation = {signoffs:'policy-sign',evaluate:'policy-evaluate',submissions:'policy-submit'}[match[2]];
  return operation ? {operation,policyId:id} : null;
}
