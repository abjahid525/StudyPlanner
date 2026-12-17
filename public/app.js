const STORAGE_KEY = 'study-planner-tasks-v1';
const THEME_KEY = 'study-planner-theme-v1';
const MIGRATION_KEY = 'study-planner-user-migrated-v1';
const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };

const state = {
  tasks: [],
  user: null,
  loading: true,
  loadError: false,
  filter: 'all',
  search: '',
  subject: 'all',
  sort: 'created',
  dateFilter: 'all'
};

const elements = {
  appShell: document.getElementById('app-shell'),
  authPanel: document.getElementById('auth-panel'),
  authForm: document.getElementById('auth-form'),
  authEmail: document.getElementById('auth-email'),
  authPassword: document.getElementById('auth-password'),
  authHeading: document.getElementById('auth-heading'),
  authSubmit: document.getElementById('auth-submit'),
  authError: document.getElementById('auth-error'),
  authSwitchCopy: document.getElementById('auth-switch-copy'),
  authModeToggle: document.getElementById('auth-mode-toggle'),
  currentUser: document.getElementById('current-user'),
  logoutButton: document.getElementById('logout-button'),
  form: document.getElementById('task-form'),
  taskId: document.getElementById('task-id'),
  title: document.getElementById('task-title'),
  description: document.getElementById('task-description'),
  dueDate: document.getElementById('task-due-date'),
  priority: document.getElementById('task-priority'),
  subject: document.getElementById('task-subject'),
  duration: document.getElementById('task-duration'),
  taskList: document.getElementById('task-list'),
  emptyState: document.getElementById('empty-state'),
  emptyTitle: document.getElementById('empty-title'),
  emptyCopy: document.getElementById('empty-copy'),
  formHeading: document.getElementById('form-heading'),
  submitLabel: document.getElementById('submit-label'),
  cancelEdit: document.getElementById('cancel-edit'),
  search: document.getElementById('search-input'),
  toast: document.getElementById('toast'),
  subjectFilter: document.getElementById('subject-filter'),
  sort: document.getElementById('sort-select'),
  dateFilter: document.getElementById('date-filter'),
  themeToggle: document.getElementById('theme-toggle'),
  importTasks: document.getElementById('import-tasks')
};

function loadTasks() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((task) => task && typeof task.id === 'string' && typeof task.title === 'string')
      .map((task) => ({
        id: task.id,
        title: task.title.trim(),
        description: typeof task.description === 'string' ? task.description : '',
        dueDate: typeof task.dueDate === 'string' ? task.dueDate : '',
        priority: ['low', 'medium', 'high'].includes(task.priority) ? task.priority : 'medium',
        subject: typeof task.subject === 'string' ? task.subject : 'general',
        duration: [30, 60, 90, 120, 180].includes(Number(task.duration)) ? Number(task.duration) : 60,
        completed: task.completed === true,
        createdAt: typeof task.createdAt === 'string' ? task.createdAt : new Date().toISOString()
      }))
      .filter((task) => task.title);
  } catch {
    return [];
  }
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return result;
}

function showAuth() {
  state.user = null;
  state.tasks = [];
  elements.appShell.classList.add('hidden');
  elements.authPanel.classList.remove('hidden');
}

function showPlanner(user) {
  state.user = user;
  state.tasks = [];
  elements.currentUser.textContent = user.email;
  elements.authPanel.classList.add('hidden');
  elements.appShell.classList.remove('hidden');
}

async function loadTasksForUser() {
  state.loading = true;
  state.loadError = false;
  render();
  try {
    let tasks = await apiRequest('/api/tasks');
    const migrationKey = `${MIGRATION_KEY}:${state.user.id}`;
    if (!localStorage.getItem(migrationKey)) {
      const legacyTasks = loadTasks();
      if (legacyTasks.length > 0) {
        tasks = await apiRequest('/api/tasks/migrate', {
          method: 'POST',
          body: JSON.stringify(legacyTasks)
        });
      }
      localStorage.setItem(migrationKey, 'true');
      localStorage.removeItem(STORAGE_KEY);
    }
    state.tasks = tasks;
    state.loadError = false;
  } catch (error) {
    state.loadError = true;
    showToast(`Could not load tasks: ${error.message}`);
  } finally {
    state.loading = false;
    render();
  }
}

async function initializeApp() {
  try {
    const { user } = await apiRequest('/api/auth/me');
    if (!user) {
      showAuth();
      return;
    }
    showPlanner(user);
    await loadTasksForUser();
  } catch (error) {
    if (error.status === 401) {
      showAuth();
      return;
    }
    showAuth();
    elements.authError.textContent = `Could not connect: ${error.message}`;
    elements.authError.classList.remove('hidden');
  }
}

function formatDueDate(value) {
  if (!value) return 'No due date';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? 'Invalid due date'
    : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(date);
}

function formatDuration(minutes) {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

function isOverdue(task) {
  if (!task.dueDate || task.completed) return false;
  const today = new Date();
  const dueDate = new Date(`${task.dueDate}T23:59:59`);
  return !Number.isNaN(dueDate.getTime()) && dueDate < today;
}

function visibleTasks() {
  const query = state.search.trim().toLowerCase();
  const today = new Date().toISOString().slice(0, 10);
  const tasks = state.tasks.filter((task) => {
    const matchesFilter = state.filter === 'all'
      || (state.filter === 'active' && !task.completed)
      || (state.filter === 'completed' && task.completed);
    const matchesSearch = !query || `${task.title} ${task.description}`.toLowerCase().includes(query);
    const matchesSubject = state.subject === 'all' || task.subject === state.subject;
    const matchesDate = state.dateFilter === 'all'
      || (state.dateFilter === 'today' && task.dueDate === today)
      || (state.dateFilter === 'upcoming' && task.dueDate > today);
    return matchesFilter && matchesSearch && matchesSubject && matchesDate;
  });
  return tasks.sort((a, b) => {
    if (state.sort === 'priority') return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
    if (state.sort === 'due') {
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate);
    }
    return new Date(b.createdAt) - new Date(a.createdAt);
  });
}

function render() {
  const completed = state.tasks.filter((task) => task.completed).length;
  const total = state.tasks.length;
  const progress = total ? Math.round((completed / total) * 100) : 0;
  const today = new Date().toISOString().slice(0, 10);
  const todayTasks = state.tasks.filter((task) => task.dueDate === today && !task.completed).length;
  const overdueTasks = state.tasks.filter(isOverdue).length;
  const studyMinutes = state.tasks.reduce((totalMinutes, task) => totalMinutes + task.duration, 0);
  document.getElementById('total-count').textContent = total;
  document.getElementById('completed-count').textContent = completed;
  document.getElementById('remaining-count').textContent = total - completed;
  document.getElementById('progress-value').textContent = `${progress}%`;
  document.getElementById('progress-bar').style.width = `${progress}%`;
  document.getElementById('today-count').textContent = todayTasks;
  document.getElementById('overdue-count').textContent = overdueTasks;
  document.getElementById('study-time').textContent = studyMinutes >= 60
    ? `${Math.floor(studyMinutes / 60)}h ${studyMinutes % 60 ? `${studyMinutes % 60}m` : ''}`.trim()
    : `${studyMinutes}m`;
  document.getElementById('all-count').textContent = total;
  document.getElementById('active-count').textContent = total - completed;
  document.getElementById('done-count').textContent = completed;

  elements.taskList.replaceChildren(...visibleTasks().map(renderTask));
  const hasVisibleTasks = visibleTasks().length > 0;
  elements.emptyState.classList.toggle('hidden', hasVisibleTasks);
  if (!hasVisibleTasks) {
    const hasTasks = state.tasks.length > 0;
    elements.emptyTitle.textContent = state.loading ? 'Loading tasks...' : state.loadError ? 'Tasks are unavailable' : hasTasks ? 'No matching tasks' : 'No tasks yet';
    elements.emptyCopy.textContent = state.loading
      ? 'Connecting to your Study Planner database.'
      : state.loadError
        ? 'Check that the server is running, then refresh this page.'
        : hasTasks
          ? 'Try another search or filter.'
          : 'Add your first study task to get started.';
  }
}

function renderTask(task) {
  const item = document.createElement('article');
  item.className = `task-item${task.completed ? ' completed' : ''}${isOverdue(task) ? ' overdue' : ''}`;
  item.dataset.id = task.id;

  const check = document.createElement('button');
  check.className = `check-button${task.completed ? ' completed' : ''}`;
  check.type = 'button';
  check.dataset.action = 'complete';
  check.setAttribute('aria-label', task.completed ? `Mark ${task.title} active` : `Complete ${task.title}`);
  check.textContent = task.completed ? '✓' : '';

  const main = document.createElement('div');
  main.className = 'task-main';
  const title = document.createElement('div');
  title.className = 'task-title';
  title.textContent = task.title;
  main.append(title);
  if (task.description) {
    const description = document.createElement('div');
    description.className = 'task-description';
    description.textContent = task.description;
    main.append(description);
  }
  const meta = document.createElement('div');
  meta.className = 'task-meta';
  const priority = document.createElement('span');
  priority.className = `priority priority-${task.priority}`;
  priority.textContent = task.priority;
  const subject = document.createElement('span');
  subject.textContent = task.subject;
  const due = document.createElement('span');
  due.textContent = isOverdue(task) ? `${formatDueDate(task.dueDate)} · overdue` : formatDueDate(task.dueDate);
  const duration = document.createElement('span');
  duration.textContent = formatDuration(task.duration);
  meta.append(priority, subject, due, duration);
  main.append(meta);

  const actions = document.createElement('div');
  actions.className = 'task-actions';
  actions.innerHTML = '<button class="icon-button" type="button" data-action="edit">Edit</button><button class="icon-button delete" type="button" data-action="delete">Delete</button>';
  item.append(check, main, actions);
  return item;
}

function resetForm() {
  elements.form.reset();
  elements.taskId.value = '';
  elements.priority.value = 'medium';
  elements.subject.value = 'general';
  elements.duration.value = '60';
  elements.formHeading.textContent = 'Add a new task';
  elements.submitLabel.textContent = 'Add task';
  elements.cancelEdit.classList.add('hidden');
}

function editTask(task) {
  elements.taskId.value = task.id;
  elements.title.value = task.title;
  elements.description.value = task.description;
  elements.dueDate.value = task.dueDate;
  elements.priority.value = task.priority;
  elements.subject.value = task.subject;
  elements.duration.value = String(task.duration);
  elements.formHeading.textContent = 'Edit task';
  elements.submitLabel.textContent = 'Save changes';
  elements.cancelEdit.classList.remove('hidden');
  elements.title.focus();
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  window.setTimeout(() => elements.toast.classList.remove('show'), 2200);
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isRegistering = mode === 'register';
  elements.authHeading.textContent = isRegistering ? 'Create your account.' : 'Welcome back.';
  elements.authSubmit.textContent = isRegistering ? 'Create account' : 'Sign in';
  elements.authSwitchCopy.textContent = isRegistering ? 'Already have an account?' : 'New to Study Planner?';
  elements.authModeToggle.textContent = isRegistering ? 'Sign in' : 'Create an account';
  elements.authPassword.autocomplete = isRegistering ? 'new-password' : 'current-password';
  elements.authError.textContent = '';
  elements.authError.classList.add('hidden');
}

elements.authModeToggle.addEventListener('click', () => {
  setAuthMode(state.authMode === 'login' ? 'register' : 'login');
});

elements.authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  elements.authError.textContent = '';
  elements.authError.classList.add('hidden');
  try {
    const { user } = await apiRequest(`/api/auth/${state.authMode}`, {
      method: 'POST',
      body: JSON.stringify({
        email: elements.authEmail.value,
        password: elements.authPassword.value
      })
    });
    elements.authForm.reset();
    showPlanner(user);
    await loadTasksForUser();
  } catch (error) {
    elements.authError.textContent = error.message;
    elements.authError.classList.remove('hidden');
  }
});

elements.logoutButton.addEventListener('click', async () => {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
    showAuth();
    setAuthMode('login');
  } catch (error) {
    if (error.status === 401) {
      showAuth();
      setAuthMode('login');
      return;
    }
    showToast(`Could not sign out: ${error.message}`);
  }
});

elements.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = elements.title.value.trim();
  if (!title) {
    elements.title.focus();
    showToast('Add a task title first');
    return;
  }
  const existingId = elements.taskId.value;
  const payload = {
    title,
    description: elements.description.value.trim(),
    dueDate: elements.dueDate.value,
    priority: elements.priority.value,
    subject: elements.subject.value,
    duration: Number(elements.duration.value),
    completed: existingId ? state.tasks.find((task) => task.id === existingId).completed : false
  };
  try {
    const savedTask = existingId
      ? await apiRequest(`/api/tasks/${encodeURIComponent(existingId)}`, { method: 'PUT', body: JSON.stringify(payload) })
      : await apiRequest('/api/tasks', { method: 'POST', body: JSON.stringify(payload) });
    if (existingId) {
      state.tasks = state.tasks.map((task) => task.id === savedTask.id ? savedTask : task);
      showToast('Task updated');
    } else {
      state.tasks.unshift(savedTask);
      showToast('Task added');
    }
    resetForm();
    render();
  } catch (error) {
    showToast(`Could not save task: ${error.message}`);
  }
});

elements.cancelEdit.addEventListener('click', resetForm);
elements.search.addEventListener('input', (event) => { state.search = event.target.value; render(); });
elements.subjectFilter.addEventListener('change', (event) => { state.subject = event.target.value; render(); });
elements.sort.addEventListener('change', (event) => { state.sort = event.target.value; render(); });
elements.dateFilter.addEventListener('change', (event) => { state.dateFilter = event.target.value; render(); });
document.querySelectorAll('.filter-tab').forEach((button) => {
  button.addEventListener('click', () => {
    state.filter = button.dataset.filter;
    document.querySelectorAll('.filter-tab').forEach((tab) => {
      const active = tab === button;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active);
    });
    render();
  });
});

elements.taskList.addEventListener('click', async (event) => {
  const action = event.target.dataset.action;
  const item = event.target.closest('.task-item');
  if (!action || !item) return;
  const task = state.tasks.find((entry) => entry.id === item.dataset.id);
  if (!task) return;
  if (action === 'complete') {
    try {
      const updatedTask = await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ ...task, completed: !task.completed })
      });
      state.tasks = state.tasks.map((entry) => entry.id === updatedTask.id ? updatedTask : entry);
      render();
    } catch (error) {
      showToast(`Could not update task: ${error.message}`);
    }
    return;
  }
  if (action === 'edit') {
    editTask(task);
    return;
  }
  if (action === 'delete') {
    if (!window.confirm(`Delete "${task.title}"?`)) return;
    try {
      await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' });
      state.tasks = state.tasks.filter((entry) => entry.id !== task.id);
      render();
      showToast('Task deleted');
    } catch (error) {
      showToast(`Could not delete task: ${error.message}`);
    }
  }
});

document.getElementById('today-date').textContent = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date());

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  elements.themeToggle.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  elements.themeToggle.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
}

elements.themeToggle.addEventListener('click', () => {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

document.getElementById('export-tasks').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state.tasks, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `study-planner-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
  showToast('Backup exported');
});

elements.importTasks.addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    const imported = JSON.parse(await file.text());
    if (!Array.isArray(imported)) throw new Error('Backup must contain a task list.');
    state.tasks = await apiRequest('/api/tasks/import', {
      method: 'POST',
      body: JSON.stringify(imported)
    });
    render();
    showToast('Backup imported');
  } catch (error) {
    showToast(`Could not import backup: ${error.message}`);
  } finally {
    event.target.value = '';
  }
});

setTheme(localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light');
render();
setAuthMode('login');
initializeApp();
