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

const requestJson = (url, body, cookie) => fetch(url, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    ...(cookie ? { Cookie: cookie } : {})
  },
  body: JSON.stringify(body)
});

const cookieFrom = (response) => response.headers.get('set-cookie').split(';')[0];

const run = async () => {
  await waitForHealth();
  const pageResponse = await fetch(`http://127.0.0.1:${port}/`);
  const page = await pageResponse.text();
  assert.equal(pageResponse.status, 200);
  assert.ok(page.includes('<title>Study Planner</title>'));
  assert.ok(page.includes('auth-form'));

  const authUrl = `http://127.0.0.1:${port}/api/auth`;
  const baseUrl = `http://127.0.0.1:${port}/api/tasks`;
  assert.equal((await fetch(baseUrl)).status, 401);
  assert.deepEqual(await fetch(`${authUrl}/me`).then((response) => response.json()), { user: null });
  assert.equal((await requestJson(`${authUrl}/register`, {
    email: 'bad@example.com',
    password: 'short'
  })).status, 400);

  const firstRegister = await requestJson(`${authUrl}/register`, {
    email: 'student@example.com',
    password: 'strong-test-password'
  });
  assert.equal(firstRegister.status, 200);
  const firstBody = await firstRegister.json();
  assert.equal(firstBody.user.email, 'student@example.com');
  assert.equal(Object.hasOwn(firstBody.user, 'passwordHash'), false);
  const firstSetCookie = firstRegister.headers.get('set-cookie');
  assert.match(firstSetCookie, /HttpOnly/i);
  assert.match(firstSetCookie, /SameSite=Strict/i);
  const firstCookie = firstSetCookie.split(';')[0];
  const firstHeaders = { Cookie: firstCookie };
  assert.deepEqual(await fetch(baseUrl, { headers: firstHeaders }).then((response) => response.json()), []);

  const createResponse = await requestJson(baseUrl, {
    title: 'Review SQL',
    subject: 'database',
    duration: 90
  }, firstCookie);
  assert.equal(createResponse.status, 201);
  const createdTask = await createResponse.json();
  assert.equal(createdTask.title, 'Review SQL');
  assert.equal(createdTask.duration, 90);
  assert.equal(createdTask.completed, false);

  const invalidDate = await fetch(`${baseUrl}/${createdTask.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...firstHeaders },
    body: JSON.stringify({ ...createdTask, dueDate: '2026-99-99' })
  });
  assert.equal(invalidDate.status, 400);

  const updateResponse = await fetch(`${baseUrl}/${createdTask.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...firstHeaders },
    body: JSON.stringify({ ...createdTask, completed: true })
  });
  assert.equal((await updateResponse.json()).completed, true);

  const migrationResponse = await requestJson(`${baseUrl}/migrate`, [{
    id: 'legacy-task',
    title: 'Migrated from browser',
    duration: 30
  }], firstCookie);
  assert.equal(migrationResponse.status, 200);
  assert.equal((await migrationResponse.json()).length, 2);

  const failedImport = await requestJson(`${baseUrl}/import`, [
    { ...createdTask, id: 'duplicate' },
    { ...createdTask, id: 'duplicate' }
  ], firstCookie);
  assert.equal(failedImport.status, 400);
  assert.equal((await fetch(baseUrl, { headers: firstHeaders }).then((response) => response.json())).length, 2);

  const importResponse = await requestJson(`${baseUrl}/import`, [{
    id: 'backup-task',
    title: 'Imported task',
    duration: 30
  }], firstCookie);
  assert.equal(importResponse.status, 200);
  assert.equal((await importResponse.json())[0].id, 'backup-task');

  const secondRegister = await requestJson(`${authUrl}/register`, {
    email: 'another-student@example.com',
    password: 'another-strong-password'
  });
  assert.equal(secondRegister.status, 200);
  const secondCookie = cookieFrom(secondRegister);
  assert.deepEqual(await fetch(baseUrl, { headers: { Cookie: secondCookie } }).then((response) => response.json()), []);
  assert.equal((await fetch(`${baseUrl}/backup-task`, {
    method: 'DELETE',
    headers: { Cookie: secondCookie }
  })).status, 404);
  assert.equal((await fetch(`${baseUrl}/backup-task`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: secondCookie },
    body: JSON.stringify({ title: 'Not yours' })
  })).status, 404);

  const duplicateRegister = await requestJson(`${authUrl}/register`, {
    email: 'student@example.com',
    password: 'another-strong-password'
  });
  assert.equal(duplicateRegister.status, 409);

  assert.equal((await fetch(`${authUrl}/logout`, { method: 'POST', headers: firstHeaders })).status, 204);
  assert.deepEqual(await fetch(`${authUrl}/me`, { headers: firstHeaders }).then((response) => response.json()), { user: null });
  assert.equal((await requestJson(`${authUrl}/login`, {
    email: 'student@example.com',
    password: 'wrong-password'
  })).status, 401);

  const loginResponse = await requestJson(`${authUrl}/login`, {
    email: 'student@example.com',
    password: 'strong-test-password'
  });
  assert.equal(loginResponse.status, 200);
  const loginCookie = cookieFrom(loginResponse);
  assert.equal((await fetch(`${baseUrl}/backup-task`, {
    method: 'DELETE',
    headers: { Cookie: loginCookie }
  })).status, 204);
  assert.deepEqual(await fetch(baseUrl, { headers: { Cookie: loginCookie } }).then((response) => response.json()), []);

  console.log('Study Planner auth, account isolation, API, and frontend checks passed.');
  stopServer();
};

server.once('error', fail);
run().catch(fail);
