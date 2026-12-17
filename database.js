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

  db.run('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
      subject TEXT NOT NULL DEFAULT 'general',
      duration INTEGER NOT NULL CHECK (duration IN (30, 60, 90, 120, 180)),
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
      created_at TEXT NOT NULL
    );
  `);
  const taskColumns = db.exec('PRAGMA table_info(tasks)')[0].values.map((row) => row[1]);
  if (!taskColumns.includes('user_id')) {
    db.run('ALTER TABLE tasks ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE');
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS tasks_user_id_idx ON tasks(user_id);
    CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
  `);

  const queryRows = (statement, values = []) => {
    const query = db.prepare(statement);
    try {
      query.bind(values);
      const rows = [];
      while (query.step()) rows.push(query.getAsObject());
      return rows;
    } finally {
      query.free();
    }
  };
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
  const findAll = (userId) => queryRows(
    'SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC, rowid DESC',
    [userId]
  ).map(mapTask);
  const findById = (id, userId) => {
    const row = queryRows('SELECT * FROM tasks WHERE id = ? AND user_id = ?', [id, userId])[0];
    return row ? mapTask(row) : null;
  };
  const insertTask = (task, userId) => db.run(`
    INSERT INTO tasks (id, user_id, title, description, due_date, priority, subject, duration, completed, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [task.id, userId, task.title, task.description, task.dueDate, task.priority, task.subject, task.duration, task.completed ? 1 : 0, task.createdAt]);
  const insertLegacyTask = (task, userId) => db.run(`
    INSERT OR IGNORE INTO tasks (id, user_id, title, description, due_date, priority, subject, duration, completed, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [task.id, userId, task.title, task.description, task.dueDate, task.priority, task.subject, task.duration, task.completed ? 1 : 0, task.createdAt]);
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
  const userFromRow = (row) => row && ({ id: row.id, email: row.email, createdAt: row.created_at });

  persist();

  return {
    all: findAll,
    get: findById,
    create(task, userId) {
      insertTask(task, userId);
      persist();
      return findById(task.id, userId);
    },
    update(task, userId) {
      db.run(`
        UPDATE tasks
        SET title = ?, description = ?, due_date = ?, priority = ?, subject = ?, duration = ?, completed = ?
        WHERE id = ? AND user_id = ?
      `, [task.title, task.description, task.dueDate, task.priority, task.subject, task.duration, task.completed ? 1 : 0, task.id, userId]);
      const updated = findById(task.id, userId);
      if (updated) persist();
      return updated;
    },
    delete(id, userId) {
      db.run('DELETE FROM tasks WHERE id = ? AND user_id = ?', [id, userId]);
      const deleted = db.getRowsModified() > 0;
      if (deleted) persist();
      return deleted;
    },
    replaceAll(userId, tasks) {
      db.run('BEGIN TRANSACTION');
      try {
        db.run('DELETE FROM tasks WHERE user_id = ?', [userId]);
        tasks.forEach((task) => insertTask(task, userId));
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
      return findAll(userId);
    },
    mergeTasks(userId, tasks) {
      db.run('BEGIN TRANSACTION');
      try {
        tasks.forEach((task) => insertLegacyTask(task, userId));
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
      return findAll(userId);
    },
    createUser(user) {
      db.run('BEGIN TRANSACTION');
      try {
        db.run(
          'INSERT OR IGNORE INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)',
          [user.id, user.email, user.passwordHash, user.createdAt]
        );
        if (db.getRowsModified() === 0) {
          db.run('ROLLBACK');
          return null;
        }
        const userCount = db.exec('SELECT COUNT(*) FROM users')[0].values[0][0];
        if (userCount === 1) db.run('UPDATE tasks SET user_id = ? WHERE user_id IS NULL', [user.id]);
        db.run('COMMIT');
      } catch (error) {
        db.run('ROLLBACK');
        throw error;
      }
      persist();
      return userFromRow(queryRows('SELECT id, email, created_at FROM users WHERE id = ?', [user.id])[0]);
    },
    findUserByEmail(email) {
      return queryRows('SELECT id, email, password_hash, created_at FROM users WHERE email = ?', [email])
        .map((row) => ({ id: row.id, email: row.email, passwordHash: row.password_hash, createdAt: row.created_at }))[0] || null;
    },
    findSession(tokenHash) {
      const row = queryRows(`
        SELECT users.id, users.email, users.created_at
        FROM sessions JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ? AND sessions.expires_at > ?
      `, [tokenHash, new Date().toISOString()])[0];
      return userFromRow(row);
    },
    createSession(session) {
      db.run('DELETE FROM sessions WHERE expires_at <= ?', [new Date().toISOString()]);
      db.run(
        'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
        [session.tokenHash, session.userId, session.expiresAt, new Date().toISOString()]
      );
      persist();
    },
    deleteSession(tokenHash) {
      db.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      const deleted = db.getRowsModified() > 0;
      if (deleted) persist();
      return deleted;
    },
    close: () => db.close()
  };
}

module.exports = { createDatabase };
