// Capabilities that expose a shared lifecycle can retain the application shell.
export const managedApplicationPages=Object.freeze({
 'templates':'Template Studio',
 'account-context':'Portfolio Context','licenses':'Licensing, attribution and source records',
 'library':'Practitioner Library','resource-portal':'Project Resource Portal',
 'portfolio-benchmark':'Portfolio Comparisons','frameworks':'Compare framework editions',
 'audits':'Requirements and audits','practice':'Professional workflows','sectors':'Sector risk profiles',
 'articles':'Published library'
});
// Demo scoped pages use in-browser fixtures; the hosted editors retain their
// existing standalone lifecycle until they expose a shared leave guard.
export const scopedDemoApplicationPages=Object.freeze({
 'publications':'Publication Studio','lifecycle':'Project lifecycle',
 'engagements':'Professional engagements','assistant':'Project Assistant','oversight':'E&S Oversight',
 'fieldwork':'Field records'
});
export const isManagedApplicationPage=id=>Object.hasOwn(managedApplicationPages,id);
export const isScopedDemoApplicationPage=id=>Object.hasOwn(scopedDemoApplicationPages,id);
