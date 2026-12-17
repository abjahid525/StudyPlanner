const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');
const { createDatabase } = require('../database');

const databasePath = path.join(os.tmpdir(), `study-planner-${process.pid}.sqlite`);

async function seedLegacyDatabase() {
  const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
  const SQL = await initSqlJs({ locateFile: () => wasmPath });
  const legacyDb = new SQL.Database();
  legacyDb.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT 'general',
      duration INTEGER NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )
  `);
  legacyDb.run(`
    INSERT INTO tasks (id, title, description, due_date, priority, subject, duration, completed, created_at)
    VALUES ('legacy-task', 'Keep my old task', '', '', 'medium', 'general', 60, 0, ?)
  `, [new Date().toISOString()]);
  fs.writeFileSync(databasePath, Buffer.from(legacyDb.export()));
  legacyDb.close();
}

async function run() {
  await seedLegacyDatabase();
  let database = await createDatabase(databasePath);
  const firstUser = database.createUser({
    id: 'first-user',
    email: 'first@example.com',
    passwordHash: 'test-hash',
    createdAt: new Date().toISOString()
  });
  assert.equal(firstUser.id, 'first-user');
  assert.deepEqual(database.all(firstUser.id).map((task) => task.id), ['legacy-task']);

  database.create({
    id: 'private-task',
    title: 'Private task',
    description: '',
    dueDate: '',
    priority: 'medium',
    subject: 'general',
    duration: 60,
    completed: false,
    createdAt: new Date().toISOString()
  }, firstUser.id);

  const secondUser = database.createUser({
    id: 'second-user',
    email: 'second@example.com',
    passwordHash: 'test-hash',
    createdAt: new Date().toISOString()
  });
  assert.deepEqual(database.all(secondUser.id), []);
  assert.equal(database.get('private-task', secondUser.id), null);
  assert.equal(database.delete('private-task', secondUser.id), false);

  const tokenHash = 'hashed-session-token';
  database.createSession({
    tokenHash,
    userId: firstUser.id,
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  });
  database.close();

  database = await createDatabase(databasePath);
  assert.deepEqual(database.all(firstUser.id).map((task) => task.id), ['private-task', 'legacy-task']);
  assert.equal(database.findSession(tokenHash).id, firstUser.id);
  assert.equal(database.deleteSession(tokenHash), true);
  database.close();
  console.log('Study Planner SQLite migration, account isolation, and persistence checks passed.');
}

run().finally(() => {
  for (const suffix of ['', '-shm', '-wal']) {
    const filePath = `${databasePath}${suffix}`;
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
