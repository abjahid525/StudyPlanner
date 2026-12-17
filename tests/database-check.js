const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDatabase } = require('../database');

const databasePath = path.join(os.tmpdir(), `study-planner-${process.pid}.sqlite`);

async function run() {
  let database = await createDatabase(databasePath);
  database.create({
    id: 'persisted-task',
    title: 'Persist across restart',
    description: '',
    dueDate: '',
    priority: 'medium',
    subject: 'general',
    duration: 60,
    completed: false,
    createdAt: new Date().toISOString()
  });
  database.close();

  database = await createDatabase(databasePath);
  assert.equal(database.get('persisted-task').title, 'Persist across restart');
  database.close();
  console.log('Study Planner SQLite persistence check passed.');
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
