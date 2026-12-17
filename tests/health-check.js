const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const port = 3200 + Math.floor(Math.random() * 500);
const server = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, NODE_ENV: 'test', PORT: String(port), DATABASE_PATH: ':memory:' },
  stdio: ['ignore', 'pipe', 'pipe']
});

let output = '';
server.stdout.on('data', (chunk) => {
  output += chunk.toString();
});
server.stderr.on('data', (chunk) => {
  output += chunk.toString();
});

const stopServer = () => {
  if (!server.killed) server.kill();
};

const fail = (error) => {
  stopServer();
  console.error(error.message);
  if (output) console.error(output);
  process.exitCode = 1;
};

const waitForHealth = async () => {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/api/health`);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
      continue;
    }
    const body = await response.json();
    if (response.ok && body.status === 'ok' && body.app === 'study-planner') return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Study Planner health endpoint did not become ready.');
};

const run = async () => {
  await waitForHealth();
  const pageResponse = await fetch(`http://127.0.0.1:${port}/`);
  const page = await pageResponse.text();
  if (!pageResponse.ok || !page.includes('<title>Study Planner</title>')) {
    throw new Error('Study Planner frontend did not load correctly.');
  }

  const baseUrl = `http://127.0.0.1:${port}/api/tasks`;
  const initialTasks = await fetch(baseUrl).then((result) => result.json());
  assert.deepEqual(initialTasks, []);

  const createResponse = await fetch(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Review SQL', subject: 'database', duration: 90 })
  });
  assert.equal(createResponse.status, 201);
  const createdTask = await createResponse.json();
  assert.equal(createdTask.title, 'Review SQL');
  assert.equal(createdTask.duration, 90);
  assert.equal(createdTask.completed, false);

  const invalidDateResponse = await fetch(`${baseUrl}/${createdTask.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...createdTask, dueDate: '2026-99-99' })
  });
  assert.equal(invalidDateResponse.status, 400);

  const updateResponse = await fetch(`${baseUrl}/${createdTask.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...createdTask, completed: true })
  });
  assert.equal((await updateResponse.json()).completed, true);

  const failedImport = await fetch(`${baseUrl}/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ ...createdTask, id: 'duplicate' }, { ...createdTask, id: 'duplicate' }])
  });
  assert.equal(failedImport.status, 400);
  assert.equal((await fetch(baseUrl).then((result) => result.json())).length, 1);

  const importResponse = await fetch(`${baseUrl}/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([{ id: 'backup-task', title: 'Imported task', duration: 30 }])
  });
  assert.equal(importResponse.status, 200);
  assert.equal((await importResponse.json())[0].id, 'backup-task');

  const deleteResponse = await fetch(`${baseUrl}/backup-task`, { method: 'DELETE' });
  assert.equal(deleteResponse.status, 204);
  assert.deepEqual(await fetch(baseUrl).then((result) => result.json()), []);
  console.log('Study Planner health, frontend, and task API checks passed.');
  stopServer();
};

server.once('error', fail);
run().catch(fail);
