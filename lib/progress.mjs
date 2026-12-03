import { issueKey, isTaskIssue, issueStatus } from './core.mjs';

export function shanghaiMonth(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit' }).formatToParts(date);
  return `${parts.find(part => part.type === 'year').value}-${parts.find(part => part.type === 'month').value}`;
}

export function monthlyProgress(issues, changes, records, now = new Date()) {
  const month = shanghaiMonth(now);
  const today = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', day: '2-digit' }).format(new Date(now));
  const inMonth = value => value && (/^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value.slice(0, 7) === month && value <= `${month}-${today}`
    : shanghaiMonth(value) === month && Date.parse(value) <= new Date(now).getTime());
  const tasks = issues.filter(isTaskIssue);
  const completedAt = new Map();
  for (const change of changes) {
    const key = issueKey(change).toLowerCase();
    if (change.to === 'done' && Date.parse(change.occurredAt) <= new Date(now).getTime()
      && (!completedAt.has(key) || Date.parse(change.occurredAt) > Date.parse(completedAt.get(key)))) completedAt.set(key, change.occurredAt);
  }
  const done = tasks.filter(issue => issueStatus(issue) === 'done');
  const completionDate = issue => completedAt.get(issueKey(issue).toLowerCase()) || issue.closed_at;
  return {
    month,
    created: tasks.filter(issue => inMonth(issue.created_at)),
    completed: done.filter(issue => inMonth(completionDate(issue)))
      .sort((a, b) => Date.parse(completionDate(b)) - Date.parse(completionDate(a))),
    inProgress: tasks.filter(issue => issueStatus(issue) === 'doing'),
    records: records.filter(record => inMonth(record.date)),
    undatedCompletions: done.filter(issue => !Number.isFinite(Date.parse(completionDate(issue))))
  };
}
