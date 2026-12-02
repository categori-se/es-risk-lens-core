// Downstream applications supply stable section IDs and their own labels. These
// are presentation choices; the engagement store owns links, history and access.
export const defaultDocumentSections = Object.freeze([
  {id: "mandate", label: "Mandate and scope"},
  {id: "evidence", label: "Evidence and review method"},
  {id: "assessment", label: "Assessment and findings"},
  {id: "actions", label: "Actions and commitments"},
  {id: "monitoring", label: "Monitoring"},
  {id: "deliverables", label: "Deliverables"}
].map(Object.freeze));

export function normalizeDocumentSections(sections = defaultDocumentSections) {
  if (!Array.isArray(sections) || !sections.length || sections.length > 100) throw Error("Supply between one and 100 document sections.");
  const ids = new Set();
  return sections.map(section => {
    if (!section || typeof section.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/.test(section.id) || ids.has(section.id) ||
        typeof section.label !== "string" || !section.label.trim() || section.label.length > 500 || /[\x00-\x1f\x7f]/.test(section.label)) throw Error("Use unique stable document section IDs and readable labels.");
    ids.add(section.id);
    return {id: section.id, label: section.label.trim()};
  });
}

export function sectionDocumentLinks(links, sectionId, {includeDescendants = false} = {}) {
  return (links || []).filter(link => !link.restrictedAvailable && typeof link.sectionId === "string" && link.status === "active" && (link.sectionId === sectionId ||
    includeDescendants && link.sectionId.startsWith(`${sectionId}.`)));
}
