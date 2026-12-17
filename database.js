const fs = require('node:fs');
const path = require('node:path');
const initSqlJs = require('sql.js');

async function createDatabase(databasePath = process.env.DATABASE_PATH || path.join(__dirname, 'data', 'study-planner.sqlite')) {
  const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
  const SQL = await initSqlJs({ locateFile: () => wasmPath });
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }
  const db = databasePath !== ':memory:' && fs.existsSync(databasePath)
    ? new SQL.Database(fs.readFileSync(databasePath))
    : new SQL.Database();

  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
      subject TEXT NOT NULL DEFAULT 'general',
      duration INTEGER NOT NULL CHECK (duration IN (30, 60, 90, 120, 180)),
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      created_at TEXT NOT NULL
    )
  `);

  const mapTask = (row) => row && ({
    id: row.id,
    title: row.title,
    description: row.description,
    dueDate: row.due_date,
    priority: row.priority,
    subject: row.subject,
    duration: row.duration,
    completed: row.completed === 1,
    createdAt: row.created_at
  });
  const readRows = (statement, values = []) => {
    const query = db.prepare(statement);
    try {
      query.bind(values);
      const rows = [];
      while (query.step()) rows.push(mapTask(query.getAsObject()));
      return rows;
    } finally {
      query.free();
    }
  };
  const findAll = () => readRows('SELECT * FROM tasks ORDER BY created_at DESC, rowid DESC');
  const findById = (id) => readRows('SELECT * FROM tasks WHERE id = ?', [id])[0] || null;
  const insert = (task) => db.run(`
    INSERT INTO tasks (id, title, description, due_date, priority, subject, duration, completed, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [task.id, task.title, task.description, task.dueDate, task.priority, task.subject, task.duration, task.completed ? 1 : 0, task.createdAt]);
  const persist = () => {
    if (databasePath === ':memory:') return;
    const temporaryPath = `${databasePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, Buffer.from(db.export()));
      fs.renameSync(temporaryPath, databasePath);
    } catch (error) {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
      throw error;
    }
  };

  persist();

  return {
    all: findAll,
    get: findById,
    create(task) {
      insert(task);
      persist();
      return findById(task.id);
    },
    update(task) {
      db.run(`
        UPDATE tasks
        SET title = ?, description = ?, due_date = ?, priority = ?, subject = ?, duration = ?, completed = ?
        WHERE id = ?
      `, [task.title, task.description, task.dueDate, task.priority, task.subject, task.duration, task.completed ? 1 : 0, task.id]);
      const updated = findById(task.id);
      if (updated) persist();
      return updated;
    },
    delete(id) {
      db.run('DELETE FROM tasks WHERE id = ?', [id]);
      const deleted = db.getRowsModified() > 0;
      if (deleted) persist();
      return deleted;
    },
    replaceAll(tasks) {
      db.run('BEGIN TRANSACTION');
      try {
        db.run('DELETE FROM tasks');
        tasks.forEach(insert);
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
      return findAll();
    },
    close: () => db.close()
  };
}

module.exports = { createDatabase };
