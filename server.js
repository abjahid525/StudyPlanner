const express = require('express');
const path = require('node:path');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');
const { promisify } = require('node:util');
const { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto');
const { createDatabase } = require('./database');

const PORT = process.env.PORT || 3001;
const publicDir = path.join(__dirname, 'public');
const priorities = new Set(['low', 'medium', 'high']);
const durations = new Set([30, 60, 90, 120, 180]);
const SESSION_COOKIE = 'study_planner_session';
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const scryptAsync = promisify(scrypt);

function createApp(database) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.static(publicDir));

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', app: 'study-planner' });
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false
  });

  function hashSessionToken(token) {
    return createHash('sha256').update(token).digest('hex');
  }

  function setSessionCookie(res, token) {
    const secure = process.env.COOKIE_SECURE === 'true'
      || (process.env.COOKIE_SECURE !== 'false' && process.env.NODE_ENV === 'production');
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path: '/',
      maxAge: SESSION_DURATION_MS
    });
  }

  async function createPasswordHash(password) {
    const salt = randomBytes(16);
    const hash = await scryptAsync(password, salt, 64);
    return `scrypt$${salt.toString('hex')}$${Buffer.from(hash).toString('hex')}`;
  }

  async function verifyPassword(password, storedHash) {
    const [algorithm, saltHex, hashHex] = storedHash.split('$');
    if (algorithm !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    const actual = Buffer.from(await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length));
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  function issueSession(res, user) {
    const token = randomBytes(32).toString('base64url');
    database.createSession({
      tokenHash: hashSessionToken(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + SESSION_DURATION_MS).toISOString()
    });
    setSessionCookie(res, token);
    res.json({ user });
  }

  function requireAuth(req, res, next) {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return res.status(401).json({ error: 'Sign in to continue.' });
    const user = database.findSession(hashSessionToken(token));
    if (!user) {
      res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', path: '/' });
      return res.status(401).json({ error: 'Session expired. Sign in again.' });
    }
    req.user = user;
    req.sessionTokenHash = hashSessionToken(token);
    next();
  }

  app.post('/api/auth/register', authLimiter, async (req, res, next) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (password.length < 12 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be 12 to 128 characters long.' });
    }

    try {
      const user = database.createUser({
        id: randomUUID(),
        email,
        passwordHash: await createPasswordHash(password),
        createdAt: new Date().toISOString()
      });
      if (!user) return res.status(409).json({ error: 'An account with this email already exists.' });
      issueSession(res, user);
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/auth/login', authLimiter, async (req, res, next) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || password.length > 128) return res.status(400).json({ error: 'Email and password are required.' });

    try {
      const user = database.findUserByEmail(email);
      if (!user || !await verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }
      const { passwordHash, ...safeUser } = user;
      issueSession(res, safeUser);
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const token = req.cookies[SESSION_COOKIE];
    const user = token ? database.findSession(hashSessionToken(token)) : null;
    if (!user && token) {
      res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', path: '/' });
    }
    res.json({ user: user || null });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    database.deleteSession(req.sessionTokenHash);
    const secure = process.env.COOKIE_SECURE === 'true'
      || (process.env.COOKIE_SECURE !== 'false' && process.env.NODE_ENV === 'production');
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure, sameSite: 'strict', path: '/' });
    res.status(204).end();
  });

  app.get('/api/tasks', requireAuth, (req, res) => {
    res.json(database.all(req.user.id));
  });

  function normalizeTask(body, existingTask) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { error: 'A task object is required.' };
    }

    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const dueDate = typeof body.dueDate === 'string' ? body.dueDate : '';
    const priority = body.priority || 'medium';
    const subject = typeof body.subject === 'string' ? body.subject.trim() : 'general';
    const duration = body.duration === undefined ? 60 : Number(body.duration);
    const completed = body.completed === undefined ? false : body.completed;
    const parsedDueDate = dueDate ? new Date(`${dueDate}T00:00:00.000Z`) : null;

    if (!title || title.length > 100) return { error: 'Title must contain 1 to 100 characters.' };
    if (description.length > 180) return { error: 'Note must be 180 characters or fewer.' };
    if (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)
        || Number.isNaN(parsedDueDate.getTime())
        || parsedDueDate.toISOString().slice(0, 10) !== dueDate)) {
      return { error: 'Due date must be a valid YYYY-MM-DD date.' };
    }
    if (!priorities.has(priority)) return { error: 'Priority must be low, medium, or high.' };
    if (!subject || subject.length > 40) return { error: 'Subject must contain 1 to 40 characters.' };
    if (!durations.has(duration)) return { error: 'Duration must be 30, 60, 90, 120, or 180 minutes.' };
    if (typeof completed !== 'boolean') return { error: 'Completed must be true or false.' };

    return {
      task: {
        id: existingTask?.id || randomUUID(),
        title,
        description,
        dueDate,
        priority,
        subject,
        duration,
        completed,
        createdAt: existingTask?.createdAt || new Date().toISOString()
      }
    };
  }

  app.post('/api/tasks', requireAuth, (req, res) => {
    const result = normalizeTask(req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(201).json(database.create(result.task, req.user.id));
  });

  app.post('/api/tasks/import', requireAuth, (req, res) => {
    if (!Array.isArray(req.body) || req.body.length > 5000) {
      return res.status(400).json({ error: 'Backup must be a task list containing at most 5,000 tasks.' });
    }

    const ids = new Set();
    const tasks = [];
    for (const input of req.body) {
      const result = normalizeTask(input);
      if (result.error) return res.status(400).json({ error: result.error });
      const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : result.task.id;
      if (id.length > 100 || ids.has(id)) return res.status(400).json({ error: 'Task IDs must be unique and 100 characters or fewer.' });
      ids.add(id);
      const createdAt = typeof input.createdAt === 'string' && !Number.isNaN(Date.parse(input.createdAt))
        ? new Date(input.createdAt).toISOString()
        : result.task.createdAt;
      tasks.push({ ...result.task, id, createdAt });
    }

    res.json(database.replaceAll(req.user.id, tasks));
  });

  app.post('/api/tasks/migrate', requireAuth, (req, res) => {
    if (!Array.isArray(req.body) || req.body.length > 5000) {
      return res.status(400).json({ error: 'Legacy data must be a task list containing at most 5,000 tasks.' });
    }

    const ids = new Set();
    const tasks = [];
    for (const input of req.body) {
      const result = normalizeTask(input);
      if (result.error) return res.status(400).json({ error: result.error });
      const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : result.task.id;
      if (id.length > 100 || ids.has(id)) return res.status(400).json({ error: 'Task IDs must be unique and 100 characters or fewer.' });
      ids.add(id);
      const createdAt = typeof input.createdAt === 'string' && !Number.isNaN(Date.parse(input.createdAt))
        ? new Date(input.createdAt).toISOString()
        : result.task.createdAt;
      tasks.push({ ...result.task, id, createdAt });
    }

    res.json(database.mergeTasks(req.user.id, tasks));
  });

  app.put('/api/tasks/:id', requireAuth, (req, res) => {
    const existingTask = database.get(req.params.id, req.user.id);
    if (!existingTask) return res.status(404).json({ error: 'Task not found.' });
    const result = normalizeTask(req.body, existingTask);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(database.update(result.task, req.user.id));
  });

  app.delete('/api/tasks/:id', requireAuth, (req, res) => {
    if (!database.delete(req.params.id, req.user.id)) return res.status(404).json({ error: 'Task not found.' });
    res.status(204).end();
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError && Object.prototype.hasOwnProperty.call(error, 'body')) {
      return res.status(400).json({ error: 'Request body must contain valid JSON.' });
    }
    console.error('Study Planner request failed:', error);
    res.status(500).json({ error: 'Internal server error.' });
  });

  app.get('*', (req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}

async function startServer() {
  const database = await createDatabase();
  const app = createApp(database);
  app.listen(PORT, () => {
    console.log(`Study Planner is running at http://localhost:${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('Could not start Study Planner:', error);
    process.exitCode = 1;
  });
}

module.exports = { createApp, startServer };
