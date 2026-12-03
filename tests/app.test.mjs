import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as core from '../lib/core.mjs';
import * as live from '../lib/live.mjs';
import * as progress from '../lib/progress.mjs';
import { renderMarkdown } from '../lib/markdown.mjs';
import { taskIntakeMarker, parseTaskIntake } from '../lib/task-intake.mjs';

async function mount(saved = null, options = {}) {
  const rawConfig = { owner: 'alice', repo: 'hub', repositories: ['alice/runtime', 'alice/rl'], project: { owner: 'alice', number: 1 }, discussions: { enabled: true }, members: options.members };
  const config = core.normalizeConfig(rawConfig);
  const space = JSON.parse(await readFile(new URL('../data/space.json', import.meta.url), 'utf8'));
  const snapshot = { repository: 'alice/hub', updatedAt: '2026-11-26T00:00:00Z', repositories: config.repositories.map(item => ({ repository: `${item.owner}/${item.repo}`, labels: ['software', 'hardware', 'rl', 'simulation', 'platform'] })), project: { config: config.project }, discussionsEnabled: true,
    issues: [...['alice/runtime', 'alice/rl'].map(repository => ({ repository, number: 1, title: `[任务] ${repository}`, body: '<!-- phase:train -->', labels: ['task'], state: 'open', user: { login: 'alice' } })), { repository: 'alice/hub', number: 9, title: '[讨论] 不再展示的历史讨论', body: '旧交流', labels: [] }],
    discussions: [{ source: 'discussion', repository: 'alice/hub', number: 2, title: '训练方向讨论', comments: 3, state: 'open', category: { name: '问答', slug: 'q-a' } }], discussionCategories: ['announcements', 'general', 'ideas', 'polls', 'q-a', 'show-and-tell'].map(slug => ({ slug, name: slug }))
  };
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, { innerHTML: '', textContent: '', classList: { add() {}, remove() {} }, focus() {}, addEventListener() {}, showModal() { this.open = true; }, close() { this.open = false; } });
    return elements.get(selector);
  };
  const events = {}, windowEvents = {}, opened = [];
  const location = { pathname: '/', hash: '#home' };
  const files = { './config.json': rawConfig, './data/space.json': space, './data/records.json': [], './data/issue-snapshot.json': snapshot };
  const requests = [];
  const source = (await readFile(new URL('../app.mjs', import.meta.url), 'utf8')).replace(/^import .*;\r?\n/gm, '');
  const imports = `const { ${Object.keys(core).join(', ')} } = core; const e = escapeHtml; const { readLiveIssues } = live; const { monthlyProgress } = progress;\n`;
  const clockDate = options.now ? class extends Date { constructor(...args) { super(...(args.length ? args : [options.now])); } static now() { return Date.parse(options.now); } } : Date;
  const context = vm.createContext({ core, live, progress, renderMarkdown, taskIntakeMarker, console, Intl, Date: clockDate, URL, URLSearchParams, AbortController, Blob, location,
    setTimeout: () => 0, clearTimeout() {},
    localStorage: { getItem: () => saved && JSON.stringify(saved) },
    document: { querySelector: element, querySelectorAll: () => [], addEventListener: (name, callback) => { events[name] = callback; } },
    window: { addEventListener: (name, callback) => { windowEvents[name] = callback; }, scrollTo() {}, open: url => opened.push(url) },
    FormData: class { constructor(target) { this.values = target.values; } get(key) { return this.values[key] ?? null; } getAll(key) { const value = this.values[key]; return Array.isArray(value) ? value : value ? [value] : []; } },
    fetch: async (url, init) => {
      requests.push({ url, init });
      if (options.fetcher) {
        const response = await options.fetcher(url, init);
        if (response) return response;
      }
      assert.ok(url in files, `Unexpected network request: ${url}`);
      return { ok: true, json: async () => files[url] };
    }
  });
  await vm.runInContext(imports + source, context);
  const route = id => { location.hash = `#${id}`; windowEvents.hashchange(); return element('#main').innerHTML; };
  const click = action => events.click({ target: { closest: () => ({ dataset: { action }, classList: { contains: () => false } }) } });
  const submit = (id, values) => events.submit({ target: { id, values }, preventDefault() {} });
  const selectFilter = (key, value) => events.click({ target: { closest: () => ({ dataset: { taskFilter: key, filterValue: value } }) } });
  const openTask = task => events.click({ target: { closest: () => ({ dataset: { task }, classList: { contains: () => false } }) } });
  return { element, route, click, submit, opened, selectFilter, openTask, files, requests };
}

test('task details render the full Markdown body without duplicate next-step and acceptance sections', async () => {
  const app = await mount();
  const latest = JSON.parse(JSON.stringify(app.files['./data/issue-snapshot.json']));
  latest.issues[0].body = '<!-- duck-lab-task:{"version":1} -->\n### 目标\n**完成标定**\n\n### 操作清单\n- [x] 检查 IMU\n- [ ] 校准零位\n\n' + '完整正文。'.repeat(400) + '\n\n### 结果与证据\n[末尾记录](https://github.com/alice/runtime/issues/2)';
  latest.issues[0].html_url = 'https://github.com/alice/runtime/issues/1';
  app.files['./data/issue-snapshot.json'] = latest;
  await app.click('refresh');
  app.openTask('alice/runtime#1');
  const html = app.element('#modal').innerHTML;
  assert.equal(app.element('#modal').className, 'wide-dialog');
  assert.match(html, /<div class="markdown-body"><h3>目标<\/h3>/);
  assert.match(html, /<strong>完成标定<\/strong>/);
  assert.match(html, /<input checked="" disabled="" type="checkbox">/);
  assert.match(html, /<input disabled="" type="checkbox">/);
  assert.match(html, /<h3>结果与证据<\/h3>/);
  assert.match(html, />末尾记录<\/a>/);
  assert.doesNotMatch(html, /duck-lab-task|detail-block|<h3>下一步|怎样算完成|见关联 Issue/);
  assert.match(html, /close-modal/);
});

test('refresh reads the latest deployed Project fields and Discussions without calling the anonymous API', async () => {
  const app = await mount();
  app.route('board');
  const latest = JSON.parse(JSON.stringify(app.files['./data/issue-snapshot.json']));
  latest.updatedAt = '2026-12-03T07:23:00Z';
  latest.issues[0].project = { phase: 'start', status: 'doing' };
  latest.issues[1].project = { phase: 'train', status: 'done' };
  latest.discussions[0].title = '新发布的讨论';
  app.files['./data/issue-snapshot.json'] = latest;
  app.requests.length = 0;
  await app.click('refresh');
  assert.deepEqual(app.requests.map(item => item.url), ['./data/issue-snapshot.json']);
  assert.equal(app.requests[0].init.cache, 'no-store');
  assert.ok(app.requests[0].init.signal);
  const board = app.element('#main').innerHTML;
  assert.match(board, /数据截至 12\/03 15:23/);
  assert.match(board, /01 · 让鸭子动起来/);
  assert.match(board, /class="dot doing"/);
  assert.match(board, /class="dot done"/);
  assert.match(board, /刷新数据/);
  assert.doesNotMatch(board, /刷新 Issues|限流/);
  assert.match(app.route('activity'), /新发布的讨论/);
});

test('failed or mismatched snapshot refresh keeps cached tasks and never falls back to the anonymous API', async () => {
  let failure = null;
  const app = await mount(null, { fetcher: async url => {
    if (url !== './data/issue-snapshot.json') return;
    if (failure === 'offline') throw new TypeError('网络暂时不可用');
    if (failure === 'http') return { ok: false, status: 503 };
  } });
  app.route('board');
  for (failure of ['offline', 'http', 'mismatch']) {
    if (failure === 'mismatch') app.files['./data/issue-snapshot.json'] = { updatedAt: '2026-12-03T00:00:00Z', issues: [] };
    app.requests.length = 0;
    await app.click('refresh');
    assert.deepEqual(app.requests.map(item => item.url), ['./data/issue-snapshot.json']);
    const board = app.element('#main').innerHTML;
    assert.match(board, /alice\/runtime#1/);
    assert.match(board, /alice\/rl#1/);
    assert.match(board, /继续显示最近可用的数据/);
    assert.doesNotMatch(board, /限流/);
    assert.match(app.route('activity'), /训练方向讨论/);
    app.route('board');
  }
});

test('home shows this month summary and the latest five real task changes after refreshing the snapshot', async () => {
  const app = await mount(null, { now: '2026-12-03T07:00:00Z' });
  assert.match(app.element('#main').innerHTML, /本月进度总结/);
  assert.match(app.element('#main').innerHTML, /暂无任务状态变更记录/);
  const latest = JSON.parse(JSON.stringify(app.files['./data/issue-snapshot.json']));
  latest.issues[0].project = { phase: 'start', status: 'done' };
  latest.issues[0].title = '<img src=x> 已完成装配';
  latest.issues[0].created_at = '2026-11-27T00:00:00Z';
  latest.issues[1].project = { phase: 'start', status: 'doing' };
  latest.issues[1].created_at = '2026-12-01T00:00:00Z';
  latest.taskHistory = { updatedAt: '2026-12-03T01:00:00Z', changes: [
    ...Array.from({ length: 6 }, (_, index) => ({ id: `event-${index}`, repository: 'alice/runtime', number: 1, from: 'doing', to: 'done', occurredAt: `2026-12-0${3 - Math.floor(index / 2)}T00:0${5 - index}:00Z`, actor: '<script>alice</script>' })),
    { id: 'hidden', repository: 'alice/other', number: 1, from: 'ready', to: 'done', occurredAt: '2026-12-03T06:00:00Z', actor: 'unconfigured-user' }
  ] };
  app.files['./data/issue-snapshot.json'] = latest;
  app.files['./data/records.json'].push({ title: '学习记录', date: '2026-12-02', path: 'records/test.md' });
  await app.click('refresh');
  const home = app.element('#main').innerHTML;
  assert.match(home, /2026 \/ 12/);
  for (const label of ['本月新增', '本月完成', 'In progress', '本月记录']) assert.ok(home.includes(`<dt>${label}</dt><dd>1</dd>`));
  assert.equal((home.match(/class="status-transition"/g) || []).length, 5);
  assert.match(home, /12\/03 08:05/);
  assert.match(home, /&lt;img src=x&gt; 已完成装配/);
  assert.match(home, /@&lt;script&gt;alice&lt;\/script&gt;/);
  assert.doesNotMatch(home, /<img src=x>|<script>alice|unconfigured-user|12\/01 08:00/);
});

test('assignee display uses GitHub assignments even when members are missing or stale in local settings', async () => {
  const app = await mount({ owner: 'alice', repo: 'hub', members: [{ name: '旧显示名', github: '' }] });
  const latest = JSON.parse(JSON.stringify(app.files['./data/issue-snapshot.json']));
  latest.issues[0].assignees = [{ login: 'alice' }, { login: '<bob>' }];
  latest.issues[0].project = { phase: 'start', status: 'ready' };
  app.files['./data/issue-snapshot.json'] = latest;
  await app.click('refresh');
  for (const page of ['home', 'board']) {
    const html = app.route(page);
    assert.match(html, /<span>@alice<\/span>/);
    assert.match(html, /<span>@&lt;bob&gt;<\/span>/);
    assert.doesNotMatch(html, /待认领|<bob>/);
  }
  assert.match(app.route('board'), /<span>未指派<\/span>/);
});

test('known GitHub assignees use configured member names', async () => {
  const app = await mount(null, { members: [{ name: 'xzs', github: 'Alice' }, { name: 'zxd', github: 'bob' }] });
  const latest = JSON.parse(JSON.stringify(app.files['./data/issue-snapshot.json']));
  latest.issues[0].assignees = [{ login: 'alice' }, { login: 'Bob' }];
  app.files['./data/issue-snapshot.json'] = latest;
  await app.click('refresh');
  const board = app.route('board');
  assert.match(board, /<span>xzs<\/span>/);
  assert.match(board, /<span>zxd<\/span>/);
  const people = [...board.matchAll(/class="task-person">([\s\S]*?)<\/span><span class="task-state\s/g)].map(match => match[1]).join('');
  assert.doesNotMatch(people, /待认领|<span>@alice<\/span>|<span>@Bob<\/span>/);
});

test('application renders the four MicroDuck phases, cross-repository board and Discussions from one snapshot', async () => {
  const app = await mount();
  assert.match(app.element('#main').innerHTML, /MicroDuck 四阶段/);
  const board = app.route('board');
  assert.match(board, /alice\/runtime#1/);
  assert.match(board, /alice\/rl#1/);
  assert.match(board, /data-task-filter="repository"/);
  assert.match(board, /class="task-filter-popover"/);
  for (const label of ['Repository', 'Labels', 'Author', 'Assignee']) assert.ok(board.includes(`>${label}<`));
  assert.doesNotMatch(board, /按负责人筛选|查找负责人|>仓库<|>领域<|>发布者</);
  assert.match(board, /class="task-card-heading"><h3>/);
  assert.doesNotMatch(board, /class="task-card-top"/);
  assert.doesNotMatch(board, /<select|class="task-repository"/);
  assert.equal((board.match(/class="kanban-column"/g) || []).length, 4);
  for (const name of ['Backlog', 'Ready', 'In progress', 'Done']) assert.ok(board.includes(name));
  assert.doesNotMatch(board, /In review|Waiting|待验收/);
  const activity = app.route('activity');
  assert.match(activity, /训练方向讨论/);
  assert.doesNotMatch(activity, /不再展示的历史讨论|历史 Issue/);
  assert.match(app.route('roadmap'), /阶段成果：/);
  app.click('new-task');
  assert.match(app.element('#modal').innerHTML, /alice\/runtime/);
  assert.match(app.element('#modal').innerHTML, /name="title"[^>]*required/);
  assert.match(app.element('#modal').innerHTML, /class="modal-chrome">[\s\S]*close-modal[\s\S]*<\/button><\/div><div class="modal-content">/);
  assert.equal(app.element('#modal').className, 'publish-dialog');
  assert.doesNotMatch(app.element('#modal').innerHTML, /提交后自动加入/);
  assert.equal((app.element('#modal').innerHTML.match(/name="labels"/g) || []).length, 5);
  app.submit('task-form', { title: '  导出策略 & 验证 IMU  ', repository: 'alice/rl', phase: 'train', status: 'Ready', labels: ['simulation', 'phase:improve', 'task'] });
  const task = new URL(app.opened[0]);
  assert.equal(app.element('#modal').open, false);
  assert.equal(task.pathname, '/alice/rl/issues/new');
  assert.equal(task.searchParams.get('projects'), 'alice/1');
  assert.match(task.searchParams.get('body'), /完成标准/);
  assert.equal(task.searchParams.get('labels'), 'simulation');
  assert.equal(task.searchParams.get('title'), '导出策略 & 验证 IMU');
  assert.doesNotMatch(task.searchParams.get('body'), /<!-- phase:/);
  assert.deepEqual(parseTaskIntake(task.searchParams.get('body')), { phase: 'train', status: 'Ready' });
  const visibleBody = task.searchParams.get('body').replace(/<!--.*?-->/gs, '');
  assert.doesNotMatch(visibleBody, /Initial Project settings|Project:|Phase:|Status:/);
  assert.match(app.element('#modal').innerHTML, /name="phase"/);
  assert.match(app.element('#modal').innerHTML, /name="status"/);
  assert.doesNotMatch(app.element('#modal').innerHTML, /area:|value="task"/);
  app.click('help');
  assert.equal(app.element('#modal').className, 'publish-dialog');
  assert.equal(app.element('#modal').open, true);
  const discussionModal = app.element('#modal').innerHTML;
  const categoryOptions = discussionModal.match(/<select name="category">([\s\S]*?)<\/select>/)[1];
  assert.equal((categoryOptions.match(/<option /g) || []).length, 3);
  assert.match(categoryOptions, /value="general" selected/);
  assert.match(categoryOptions, /Q&amp;A/);
  assert.match(categoryOptions, /Ideas/);
  assert.doesNotMatch(categoryOptions, /announcements|polls|show-and-tell|在 GitHub 选择/);
  app.submit('record-form', { kind: 'help', title: '测试讨论', body: '讨论背景', category: 'q-a' });
  const discussion = new URL(app.opened[1]);
  assert.equal(app.element('#modal').open, false);
  assert.equal(discussion.pathname, '/alice/hub/discussions/new');
  assert.equal(discussion.searchParams.get('category'), 'q-a');
});

test('filter menus add query qualifiers and removing a chip restores matching tasks', async () => {
  const app = await mount();
  app.route('board');
  app.selectFilter('repository', 'alice/rl');
  assert.match(app.element('#main').innerHTML, /repo:alice\/rl/);
  assert.match(app.element('#main').innerHTML, /1 \/ 2 tasks/);
  assert.match(app.element('#main').innerHTML, /class="task-filter-chip"/);
  app.selectFilter('repository', 'all');
  assert.match(app.element('#main').innerHTML, /2 \/ 2 tasks/);
  app.click('new-task');
  app.submit('task-form', { title: '测试任务', repository: 'alice/rl', phase: 'unknown', status: 'Ready' });
  assert.equal(app.opened.length, 0);
  assert.match(app.element('#task-form-error').textContent, /请选择有效/);
  assert.equal(app.element('#modal').open, true);
  app.submit('task-form', { title: '  ', repository: 'alice/rl', phase: 'train', status: 'Ready' });
  assert.equal(app.opened.length, 0);
  assert.match(app.element('#task-form-error').textContent, /请填写任务标题/);
});

test('legacy local preferences retain the newly configured repository sources and discussion mode', async () => {
  const app = await mount({ owner: 'alice', repo: 'hub', siteName: '我的学习站' });
  assert.match(app.element('#app').innerHTML, /我的学习站/);
  assert.match(app.route('board'), /alice\/rl#1/);
  app.click('help');
  assert.match(app.element('#modal').innerHTML, /GitHub Discussions/);
});
