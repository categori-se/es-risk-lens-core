// Explicit collection-to-existing-project links, checked against the seed and
// the maintained public project registers. These identify assets, not shared
// financing terms, policy editions, access grants or reviewed training labels.
export const projectIdentityCatalogue = Object.freeze([]);

export function projectIdentityCatalogueLink(origin) {
  if (!['corpus_seed','institution_corpus_copy'].includes(origin?.kind)) return null;
  return projectIdentityCatalogue.find(link=>link.collectionId===origin.collectionId&&link.candidateId===origin.candidateId)||null;
}
