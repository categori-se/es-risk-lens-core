// Directory context filters run only over projects already visible to the user.
// Storage and permission decisions continue to use their exact native scope.
export function projectHasAccountContext(project, accountId) {
  return project.account_id === accountId ||
    Array.isArray(project.related_account_ids) && project.related_account_ids.includes(accountId);
}

export function projectHasTeamContext(project, teamIds) {
  const selected = teamIds instanceof Set ? teamIds : new Set(teamIds);
  return selected.has(project.team_id) ||
    project.server_authoritative === true && Array.isArray(project.shared_team_ids) &&
      project.shared_team_ids.some(teamId => selected.has(teamId));
}
