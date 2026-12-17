const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createDatabase } = require('./database');

const PORT = process.env.PORT || 3001;
const publicDir = path.join(__dirname, 'public');
const priorities = new Set(['low', 'medium', 'high']);
const durations = new Set([30, 60, 90, 120, 180]);

function createApp(database) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(express.static(publicDir));

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', app: 'study-planner' });
  });

  app.get('/api/tasks', (req, res) => {
    res.json(database.all());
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

  app.post('/api/tasks', (req, res) => {
    const result = normalizeTask(req.body);
    if (result.error) return res.status(400).json({ error: result.error });
    res.status(201).json(database.create(result.task));
  });

  app.post('/api/tasks/import', (req, res) => {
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

    res.json(database.replaceAll(tasks));
  });

  app.put('/api/tasks/:id', (req, res) => {
    const existingTask = database.get(req.params.id);
    if (!existingTask) return res.status(404).json({ error: 'Task not found.' });
    const result = normalizeTask(req.body, existingTask);
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(database.update(result.task));
  });

  app.delete('/api/tasks/:id', (req, res) => {
    if (!database.delete(req.params.id)) return res.status(404).json({ error: 'Task not found.' });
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
