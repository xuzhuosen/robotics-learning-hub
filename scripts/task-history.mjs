import { issueKey, isTaskIssue, projectUrl } from '../lib/core.mjs';

const statuses = { backlog: 'backlog', todo: 'backlog', ready: 'ready', 'in progress': 'doing', done: 'done' };
const status = value => statuses[String(value || '').toLowerCase()] || null;

export function buildTaskHistory({ issues, timelines, config, updatedAt }) {
  const changes = [];
  let limited = false;
  for (const issue of issues.filter(isTaskIssue)) {
    const timeline = timelines.get(issueKey(issue).toLowerCase());
    limited ||= Boolean(timeline?.pageInfo?.hasPreviousPage);
    let projectStatus = null, effective = null, closed = false;
    for (const event of [...(timeline?.nodes || [])].filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      if (!Number.isFinite(Date.parse(event.createdAt))) continue;
      let next;
      if (event.__typename === 'ProjectV2ItemStatusChangedEvent') {
        if (!event.project?.public || event.project.url?.toLowerCase() !== projectUrl(config).toLowerCase()) continue;
        if (effective === null) effective = status(event.previousStatus);
        projectStatus = status(event.status) || 'backlog';
        next = closed ? 'done' : projectStatus;
        // An initial field assignment establishes a baseline, not a change.
        if (effective === null && !event.previousStatus) { effective = next; continue; }
      } else if (event.__typename === 'ClosedEvent') {
        closed = true;
        next = 'done';
      } else if (event.__typename === 'ReopenedEvent') {
        closed = false;
        effective ??= 'done';
        next = projectStatus || 'backlog';
      } else continue;
      if (effective !== next) changes.push({
        id: event.id, repository: issue.repository, number: issue.number,
        from: effective, to: next, occurredAt: event.createdAt,
        actor: event.actor?.login || '', source: event.__typename === 'ProjectV2ItemStatusChangedEvent' ? 'project' : 'issue'
      });
      effective = next;
    }
    // A close timestamp is factual even when no Project timeline is available.
    if (!timeline && issue.state === 'closed' && Number.isFinite(Date.parse(issue.closed_at))) changes.push({
      id: `closed:${issueKey(issue)}:${issue.closed_at}`, repository: issue.repository, number: issue.number,
      from: null, to: 'done', occurredAt: issue.closed_at, actor: '', source: 'issue'
    });
  }
  return { updatedAt, limited, changes: changes.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id)) };
}
