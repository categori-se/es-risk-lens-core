// Shared in-memory filtering of an already authorized metadata index.
export function searchWorkspaceItems(items,query=''){
  const terms=String(query).trim().toLocaleLowerCase().slice(0,300).split(/\s+/).filter(Boolean);
  return items.filter(item=>terms.every(term=>`${item.kind} ${item.label} ${item.detail}`.toLocaleLowerCase().includes(term))).slice(0,30);
}
