import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyProgress, shanghaiMonth } from '../lib/progress.mjs';
import { buildTaskHistory } from '../scripts/task-history.mjs';
import { normalizeConfig, projectUrl } from '../lib/core.mjs';
import { buildIssueSnapshot } from '../scripts/snapshot.mjs';

const config = normalizeConfig({ owner: 'alice', repo: 'hub', repositories: ['alice/runtime'], project: { owner: 'alice', number: 1 } });
const issue = (number, status = 'backlog', extra = {}) => ({ repository: 'alice/runtime', number, title: `任务 ${number}`, state: 'open', project: { phase: 'start', status }, ...extra });
const event = (id, previousStatus, status, createdAt, extra = {}) => ({ __typename: 'ProjectV2ItemStatusChangedEvent', id, previousStatus, status, createdAt, actor: { login: 'alice', email: 'not-published@example.test' }, project: { url: projectUrl(config), public: true }, ...extra });

test('real status events exclude initial assignments and other Projects, and closing an already Done task is not a second change', () => {
  const timelines = new Map([['alice/runtime#1', { pageInfo: { hasPreviousPage: false }, nodes: [
    event('initial', '', 'Backlog', '2026-11-27T00:00:00Z'),
    event('foreign', 'Backlog', 'In progress', '2026-12-01T00:00:00Z', { project: { url: 'https://github.com/users/alice/projects/2', public: true } }),
    event('private', 'Backlog', 'In progress', '2026-12-01T01:00:00Z', { project: { url: projectUrl(config), public: false } }),
    event('doing', 'Backlog', 'In progress', '2026-12-02T00:00:00Z'),
    event('done', 'In progress', 'Done', '2026-12-03T00:00:00Z'),
    { __typename: 'ClosedEvent', id: 'closed', createdAt: '2026-12-03T00:00:01Z', actor: { login: 'alice' } }
  ] }], ['alice/runtime#9', { nodes: [event('invisible', 'Ready', 'Done', '2026-12-03T00:00:00Z')] }]]);
  const history = buildTaskHistory({ issues: [issue(1, 'done')], timelines, config, updatedAt: '2026-12-03T01:00:00Z' });
  assert.deepEqual(history.changes.map(change => [change.id, change.from, change.to]), [['done', 'doing', 'done'], ['doing', 'backlog', 'doing']]);
  assert.equal(history.limited, false);
  assert.equal(history.changes[0].actor, 'alice');
  assert.doesNotMatch(JSON.stringify(history), /not-published|foreign|private|invisible/);
});

test('close, reopen and subsequent Project changes follow effective board state', () => {
  const timelines = new Map([['alice/runtime#1', { pageInfo: { hasPreviousPage: true }, nodes: [
    event('doing', 'Ready', 'In progress', '2026-12-01T00:00:00Z'),
    { __typename: 'ClosedEvent', id: 'closed', createdAt: '2026-12-01T01:00:00Z' },
    event('while-closed', 'In progress', 'Ready', '2026-12-01T02:00:00Z'),
    { __typename: 'ReopenedEvent', id: 'reopened', createdAt: '2026-12-01T03:00:00Z' }
  ] }]]);
  const history = buildTaskHistory({ issues: [issue(1, 'ready')], timelines, config, updatedAt: '2026-12-03T01:00:00Z' });
  assert.deepEqual(history.changes.map(change => [change.id, change.from, change.to]), [['reopened', 'done', 'ready'], ['closed', 'doing', 'done'], ['doing', 'ready', 'doing']]);
  assert.equal(history.limited, true);
});

test('monthly summary uses Shanghai calendar boundaries, unique currently completed tasks and real completion dates', () => {
  const now = '2026-11-30T16:30:00Z'; // December 1, 00:30 in Shanghai.
  assert.equal(shanghaiMonth(now), '2026-12');
  assert.equal(shanghaiMonth('invalid'), '');
  const issues = [
    issue(1, 'done', { created_at: '2026-11-27T00:00:00Z', updated_at: now }),
    issue(2, 'done', { created_at: '2026-11-30T16:01:00Z' }),
    issue(3, 'doing', { created_at: '2026-11-01T00:00:00Z' }),
    issue(4, 'done', { state: 'closed', closed_at: '2026-11-30T16:05:00Z' }),
    issue(5, 'done', { updated_at: now }), // An edit is not a completion date.
    issue(6, 'done', { title: '[讨论] 不属于任务', state: 'closed', closed_at: '2026-11-30T16:05:00Z' }),
    { ...issue(2, 'done'), repository: 'alice/hub' }
  ];
  const changes = [
    { repository: 'alice/runtime', number: 1, to: 'done', occurredAt: '2026-11-30T15:59:59Z' },
    { repository: 'alice/runtime', number: 2, to: 'done', occurredAt: '2026-11-30T16:02:00Z' },
    { repository: 'alice/runtime', number: 2, to: 'done', occurredAt: '2026-11-30T16:04:00Z' },
    { repository: 'alice/runtime', number: 3, to: 'done', occurredAt: '2026-11-30T16:03:00Z' },
    { repository: 'alice/hub', number: 2, to: 'done', occurredAt: '2026-11-30T15:59:59Z' }
  ];
  const records = [{ date: '2026-12-01' }, { date: '2026-11-30' }, { date: '2026-12-02' }];
  const summary = monthlyProgress(issues, changes, records, now);
  assert.deepEqual(summary.created.map(item => `${item.repository}#${item.number}`), ['alice/runtime#2']);
  assert.deepEqual(summary.completed.map(item => item.number), [4, 2]);
  assert.deepEqual(summary.inProgress.map(item => item.number), [3]);
  assert.deepEqual(summary.records, [{ date: '2026-12-01' }]);
  assert.deepEqual(summary.undatedCompletions.map(item => item.number), [5]);
});

test('snapshot includes creation dates and actual Project history and keeps history on a Project read failure', async () => {
  let fail = false;
  const github = {
    rest: { repos: { get: async () => ({ data: { private: false } }) }, issues: {
      listLabelsForRepo: async () => ({ data: [] }),
      listForRepo: async ({ repo }) => ({ data: repo === 'runtime' ? [issue(1, 'done', { created_at: '2026-11-27T00:00:00Z', closed_at: '2026-12-03T00:00:01Z', state: 'closed' })] : [] })
    } },
    graphql: async () => {
      if (fail) throw new Error('temporarily unavailable');
      return { user: { projectV2: { title: 'Learning', url: projectUrl(config), public: true, items: { pageInfo: { hasNextPage: false }, nodes: [{
        content: { number: 1, repository: { nameWithOwner: 'alice/runtime', isPrivate: false }, timelineItems: { pageInfo: { hasPreviousPage: false }, nodes: [event('done', 'Ready', 'Done', '2026-12-03T00:00:00Z')] } },
        fieldValues: { nodes: [{ name: 'Done', field: { name: 'Status' } }, { name: '01 让鸭子动起来', field: { name: 'Phase' } }] }
      }] } } } };
    }
  };
  const snapshot = await buildIssueSnapshot({ github, config, now: () => '2026-12-03T01:00:00Z' });
  assert.equal(snapshot.issues[0].created_at, '2026-11-27T00:00:00Z');
  assert.equal(snapshot.issues[0].closed_at, '2026-12-03T00:00:01Z');
  assert.equal(snapshot.taskHistory.changes[0].occurredAt, '2026-12-03T00:00:00Z');
  fail = true;
  const retained = await buildIssueSnapshot({ github, config, previous: snapshot, now: () => '2026-12-03T02:00:00Z' });
  assert.deepEqual(retained.taskHistory, snapshot.taskHistory);
  assert.equal(retained.taskHistory.updatedAt, '2026-12-03T01:00:00Z');
  assert.match(retained.warnings[0], /Project 暂未更新/);
});
