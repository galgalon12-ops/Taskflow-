import { firebaseConfig } from './firebase-config.js';
import { connectFirebase } from './firebase-sync.js';
import { setupCloud } from './cloud-sync.js';

const columns = [
  { id: 'todo', label: 'To do' },
  { id: 'doing', label: 'In progress' },
  { id: 'done', label: 'Done' },
];
const examples = [
  { title: 'Plan the week', description: 'Pick three things to focus on.', status: 'todo', priority: 'high' },
  { title: 'Organize notes', description: 'Bring loose ideas into one place.', status: 'todo', priority: 'low' },
  { title: 'Make a reading list', description: 'Save a few books to come back to.', status: 'todo', priority: 'medium' },
  { title: 'Draft project outline', description: 'Sketch the main sections and open questions.', status: 'doing', priority: 'high' },
  { title: 'Review weekly goals', description: 'Check what’s on track and what needs time.', status: 'doing', priority: 'medium' },
  { title: 'Set up the board', description: 'Create a home for upcoming tasks.', status: 'done', priority: 'low' },
  { title: 'Brainstorm project ideas', description: 'Write down a few possibilities.', status: 'done', priority: 'medium' },
];

const storageKey = 'taskflow.tasks.v1';
const deletedListsKey = 'taskflow.deleted-lists.v1';
const customListsKey = 'taskflow.custom-lists.v1';
const listOrderKey = 'taskflow.list-order.v1';
const listNamesKey = 'taskflow.list-names.v1';
const backupKeys = [storageKey, deletedListsKey, customListsKey, listOrderKey, listNamesKey];
const backupDialog = document.querySelector('#backup-dialog');
const backupStatus = document.querySelector('#backup-status');
const restoreFile = document.querySelector('#restore-file');
const board = document.querySelector('#board');
const boardScroll = document.querySelector('#board-scroll');
const boardPosition = document.querySelector('#board-position');
const viewPicker = document.querySelector('#view-picker');
const collapseAll = document.querySelector('#collapse-all');
const search = document.querySelector('#search');
const priorityFilter = document.querySelector('#priority-filter');
const dialog = document.querySelector('#editor');
const form = document.querySelector('#task-form');
const notice = document.querySelector('#notice');
const importButton = document.querySelector('#import-google');
const googleFile = document.querySelector('#google-file');
const deleteButton = document.querySelector('#delete-task');
const listDeleteDialog = document.querySelector('#list-delete-dialog');
const purgeTasksDialog = document.querySelector('#purge-tasks-dialog');
const taskContext = document.querySelector('#task-context');
const moveAction = document.querySelector('#move-task-action');
const moveDialog = document.querySelector('#move-task-dialog');
const moveList = document.querySelector('#move-list');
const moveParent = document.querySelector('#move-parent');
const newListDialog = document.querySelector('#new-list-dialog');
const newListName = document.querySelector('#new-list-name');
const newListTitle = document.querySelector('#new-list-title');
const saveListButton = document.querySelector('#save-list');
const editorDue = document.querySelector('#editor-due');
const collapsedLists = new Set();
const openTrashLists = new Set();
let deletedLists = new Set();
let customLists = new Map();
let renamedLists = new Map();
let editingList;
let listOrder = [];
let listToDelete = null;
let taskToMove = null;
let movingIds = null;
let tasks = [];
let view = 'board';
let editingId = null;
let newTaskList = null;
let selection = null;
let importing = false;
let boardDrag = null;
let dropMarker = null;
let cloud;
let mode = 'cloud';
let cloudReady = false;
let workspaceVersion = 0;
const modePicker = document.querySelector('#storage-mode');
const workspaceGate = document.querySelector('#workspace-gate');
const taskSection = document.querySelector('.tasks');
const workspaceActions = document.querySelector('#workspace-actions');

function emptyWorkspace() {
  return Object.fromEntries(backupKeys.map(key => [key, []]));
}

function readLocalWorkspace() {
  return {
    [storageKey]: loadTasks(),
    [deletedListsKey]: [...loadDeletedLists()],
    [customListsKey]: [...loadListMap(customListsKey, 'Custom lists could not be loaded in this browser.')],
    [listOrderKey]: loadListOrder(),
    [listNamesKey]: [...loadListMap(listNamesKey, 'Renamed lists could not be loaded in this browser.')],
  };
}

modePicker.addEventListener('click', event => {
  const next = event.target.closest('[data-storage-mode]')?.dataset.storageMode;
  if (!next || importing) return;
  if (next === mode) {
    if (mode === 'cloud' && !cloudReady && cloud) document.querySelector('#cloud-dialog').showModal();
    return;
  }
  if (mode === 'cloud' && cloud?.hasUnsavedChanges()) {
    showNotice('Cloud changes are still unsaved. Finish syncing or download a backup and load the cloud version before switching.', false);
    return;
  }
  showNotice('');
  mode = next;
  workspaceVersion += 1;
  cloudReady = false;
  cloud?.setEnabled(next === 'cloud');
  applyWorkspace(next === 'local' ? readLocalWorkspace() : emptyWorkspace());
});

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showNotice(message, success = false) {
  notice.textContent = message;
  notice.hidden = !message;
  notice.classList.toggle('is-success', success);
}

function loadTasks() {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) return JSON.parse(stored);
  } catch {
    showNotice('Saved tasks could not be loaded in this browser.');
  }
  return examples.map((task, index) => ({ ...task, id: 'example-' + index }));
}

function loadDeletedLists() {
  try {
    const saved = JSON.parse(localStorage.getItem(deletedListsKey));
    if (Array.isArray(saved)) return new Set(saved);
  } catch {
    showNotice('Deleted lists could not be loaded in this browser.');
  }
  return new Set();
}

function loadListMap(key, message) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved)) return new Map(saved);
  } catch {
    showNotice(message);
  }
  return new Map();
}

function loadListOrder() {
  try {
    const saved = JSON.parse(localStorage.getItem(listOrderKey));
    if (Array.isArray(saved)) return saved;
  } catch {
    showNotice('The saved list order could not be loaded in this browser.');
  }
  return [];
}

function setListDeleted(key, deleted) {
  const next = new Set(deletedLists);
  if (deleted) next.add(key);
  else next.delete(key);
  try {
    saveLocal(deletedListsKey, [...next]);
  } catch {
    showNotice('The list change could not be saved in this browser.');
    return false;
  }
  deletedLists = next;
  saveCloud();
  showNotice(deleted ? 'List deleted.' : 'List restored.', true);
  render();
  return true;
}

function updateTasks(nextTasks, successMessage = '') {
  tasks = nextTasks;
  try {
    saveLocal(storageKey, tasks);
    showNotice(successMessage, true);
  } catch {
    showNotice('Changes could not be saved in this browser. Keep this tab open to retain them.');
  }
  saveCloud();
  render();
}

function saveLocal(key, value) {
  if (mode === 'local') localStorage.setItem(key, JSON.stringify(value));
}

function saveCloud() {
  if (mode === 'cloud' && cloudReady) cloud?.queue(workspaceData());
}

function originalListKey(task) {
  if (!task.google) return null;
  if (task.id.startsWith('google:')) {
    try {
      return JSON.parse(task.id.slice('google:'.length))[0] ?? task.google.list;
    } catch {
      return task.google.list;
    }
  }
  return task.google.list;
}

function listKey(task) {
  return task.placement ? task.placement.list : originalListKey(task);
}

function parentKey(task) {
  return task.placement ? task.placement.parentId : task.google?.parentId;
}

function listNames() {
  const lists = new Map();
  for (const task of tasks) {
    if (!task.google && task.placement?.list != null) continue;
    const key = task.google ? originalListKey(task) : listKey(task);
    if (!lists.has(key)) lists.set(key, task.google?.list || (task.google ? 'Google Tasks' : 'Other tasks'));
  }
  for (const [key, name] of customLists) lists.set(key, name);
  for (const task of tasks) {
    const key = listKey(task);
    if (!lists.has(key)) lists.set(key, task.placement?.listTitle ?? 'Other tasks');
  }
  for (const [key, name] of renamedLists) {
    if (lists.has(key)) lists.set(key, name);
  }
  const order = new Map(listOrder.map((key, index) => [key, index]));
  const position = key => order.get(key) ?? listOrder.length;
  return new Map([...lists].sort(([a], [b]) => position(a) - position(b)));
}

function restoreGoogleParents(savedTasks) {
  const idsByTitle = new Map();
  for (const task of savedTasks) {
    if (!task.google) continue;
    const key = JSON.stringify([originalListKey(task), task.title]);
    idsByTitle.set(key, idsByTitle.has(key) ? null : task.id);
  }
  return savedTasks.map(task => {
    if (!task.google?.parent || task.google.parentId) return task;
    const parentId = idsByTitle.get(JSON.stringify([originalListKey(task), task.google.parent]));
    if (!parentId || parentId === task.id) return task;
    return { ...task, google: { ...task.google, parentId } };
  });
}

function render() {
  const ready = mode === 'local' || cloudReady;
  taskSection.hidden = workspaceActions.hidden = !ready;
  workspaceGate.hidden = ready;
  document.querySelector('#open-cloud').hidden = mode !== 'cloud' || !cloud;
  for (const button of modePicker.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.storageMode === mode));
    button.disabled = importing;
  }
  cloud?.refreshIfChanged();
  if (taskContext.matches(':popover-open')) taskContext.hidePopover();
  if (!ready) {
    board.replaceChildren();
    return;
  }
  const names = listNames();
  const boardTasks = tasks.filter(task => !deletedLists.has(listKey(task)));
  const activeTasks = boardTasks.filter(task => !task.deleted);
  const progressTasks = boardTasks.filter(task => !task.deleted || task.statusBeforeCompletion);
  const completed = progressTasks.filter(task => task.status === 'done').length;
  const percent = progressTasks.length ? Math.round(completed / progressTasks.length * 100) : 0;
  const fill = document.querySelector('#progress-fill');
  fill.style.width = percent + '%';
  fill.parentElement.setAttribute('aria-valuenow', percent);
  document.querySelector('#progress-label').textContent = completed + ' of ' + progressTasks.length + ' complete';
  search.disabled = Boolean(selection);
  priorityFilter.disabled = Boolean(selection);
  document.querySelector('#new-list').disabled = Boolean(selection);
  importButton.disabled = importing || Boolean(selection);

  const query = search.value.trim().toLowerCase();
  const priority = priorityFilter.value;
  const matches = task =>
    (!priority || task.priority === priority) &&
    [task.title, task.description, names.get(listKey(task)), task.placement ? '' : task.google?.parent].join(' ').toLowerCase().includes(query);
  const visible = activeTasks.filter(matches);
  const deletedTasks = boardTasks.filter(task => task.deleted);
  const visibleDeleted = deletedTasks.filter(matches);

  const hasLists = names.size > (names.has(null) ? 1 : 0);
  viewPicker.hidden = !hasLists;
  const showLists = hasLists && view === 'lists';
  collapseAll.hidden = !showLists;
  for (const button of viewPicker.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
  board.className = hasLists ? (showLists ? 'task-lists' : 'list-board') : 'board';
  if (hasLists) {
    const listsWithDeletedTasks = new Set(deletedTasks.map(listKey));
    renderLists(activeTasks, visible, visibleDeleted, listsWithDeletedTasks, Boolean(query || priority), names, !showLists);
    syncBoardScroll();
    return;
  }
  board.replaceChildren(...columns.map(column => {
    const matches = visible.filter(task => task.status === column.id);
    return renderColumn(column, matches, Boolean(query || priority));
  }));
  if (visibleDeleted.length) board.append(renderDeletedTasks(null, visibleDeleted));
  syncBoardScroll();
}

function syncBoardScroll() {
  const range = board.scrollWidth - board.clientWidth;
  boardScroll.hidden = !board.classList.contains('list-board') || range <= 0;
  boardPosition.max = Math.max(0, range);
  boardPosition.value = board.scrollLeft;
}

board.addEventListener('scroll', () => { boardPosition.value = board.scrollLeft; }, { passive: true });
boardPosition.addEventListener('input', () => { board.scrollLeft = boardPosition.valueAsNumber; });
new ResizeObserver(syncBoardScroll).observe(board);

function orderedSiblings(siblings) {
  const manual = siblings.filter(task => Number.isInteger(task.manualOrder))
    .sort((first, second) => first.manualOrder - second.manualOrder);
  const remaining = siblings.filter(task => !Number.isInteger(task.manualOrder));
  return [...manual, ...inGoogleOrder(remaining)];
}

function inGoogleOrder(siblings) {
  if (!siblings.every(task => task.google?.position)) return siblings;
  return siblings.toSorted((a, b) => {
    const first = a.google.position;
    const second = b.google.position;
    if (first === second) return 0;
    return first < second ? -1 : 1;
  });
}

function renderLists(activeTasks, visible, visibleDeleted, listsWithDeletedTasks, filtering, names, inBoard) {
  const tasksById = new Map(activeTasks.map(task => [task.id, task]));
  const included = new Set();
  for (const match of visible) {
    let task = match;
    while (task && !included.has(task.id)) {
      included.add(task.id);
      task = tasksById.get(parentKey(task));
    }
  }

  const groups = new Map();
  const matchingLists = new Set([...visible, ...visibleDeleted].map(listKey));
  for (const [key, title] of names) {
    if (!deletedLists.has(key) && (!filtering || matchingLists.has(key))) {
      groups.set(key, { title, tasks: [], deleted: [], canUndelete: listsWithDeletedTasks.has(key) });
    }
  }
  const children = new Map();
  for (const task of visibleDeleted) groups.get(listKey(task)).deleted.push(task);
  for (const task of activeTasks) {
    const key = listKey(task);
    if (!included.has(task.id)) continue;
    const group = groups.get(key);
    group.tasks.push(task);
    const parentId = parentKey(task);
    if (parentId && included.has(parentId) && listKey(tasksById.get(parentId)) === key) {
      if (!children.has(parentId)) children.set(parentId, []);
      children.get(parentId).push(task);
    }
  }

  const scrollLeft = board.scrollLeft;
  board.replaceChildren();
  if (!groups.size && (inBoard || activeTasks.length || !deletedLists.size)) {
    board.append(element('p', 'empty', activeTasks.length ? 'No matching tasks' : 'No tasks yet'));
  }
  const rendered = new Set();
  const renderEntry = (task, selectionControls) => {
    rendered.add(task.id);
    const entry = element('li', 'task-list-entry');
    entry.append(renderCard(task, true, selectionControls, inBoard));
    if (!selectionControls) entry.append(renderDoneButton(task));
    const branches = element('ul', 'task-children');
    for (const child of orderedSiblings(children.get(task.id) ?? [])) {
      if (!rendered.has(child.id)) branches.append(renderEntry(child, selectionControls));
    }
    if (branches.childElementCount) {
      entry.classList.add('has-subtasks');
      entry.append(branches);
    }
    return entry;
  };
  for (const [key, group] of groups) {
    const section = element('section', 'list-section');
    section.dataset.list = JSON.stringify(key);
    const heading = element('h3', 'list-heading');
    const name = element('button', 'list-name', group.title);
    name.type = 'button';
    name.title = 'Double-click to rename';
    heading.append(name);
    heading.addEventListener('dblclick', () => openListEditor(key, group.title));
    name.addEventListener('click', event => {
      if (event.detail === 0) openListEditor(key, group.title);
    });
    heading.dir = 'auto';
    heading.id = 'list-heading-' + board.childElementCount;
    section.setAttribute('aria-labelledby', heading.id);
    const list = element('ul', 'list-items');
    const content = element('div', 'list-content');
    content.id = 'list-content-' + board.childElementCount;
    const header = element('div', 'list-header');
    header.append(heading);
    let selectionControls;
    if (inBoard) {
      makeListDraggable(header, key);
    } else {
      addListControls(header, content, key, group.title);
      const controls = renderListActions(key, group);
      selectionControls = controls.selectionControls;
      content.append(controls.actions);
    }
    const roots = group.tasks.filter(task => {
      const parentId = parentKey(task);
      const parent = tasksById.get(parentId);
      return !parent || !included.has(parentId) || listKey(parent) !== key;
    });
    for (const task of orderedSiblings(roots)) {
      if (!rendered.has(task.id)) list.append(renderEntry(task, selectionControls));
    }
    for (const task of group.tasks) {
      if (!rendered.has(task.id)) list.append(renderEntry(task, selectionControls));
    }
    if (list.childElementCount) content.append(list);
    else content.append(element('p', 'empty', 'No active tasks'));
    if (group.deleted.length) content.append(renderDeletedTasks(key, group.deleted));
    const add = element('button', 'secondary list-new-task', '+ New task');
    add.type = 'button';
    add.disabled = Boolean(selection);
    add.setAttribute('aria-label', 'New task in ' + group.title);
    add.addEventListener('click', () => openEditor(null, 'todo', key));
    section.append(header, add, content);
    board.append(section);
  }
  if (inBoard) board.scrollLeft = scrollLeft;
  else renderDeletedLists(names);
}

function addListControls(header, content, key, title) {
  const toggle = element('button', 'icon-button list-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', content.id);
  const deleteList = element('button', 'secondary danger list-delete', 'Delete list');
  deleteList.type = 'button';
  deleteList.addEventListener('click', () => {
    listToDelete = key;
    listDeleteDialog.returnValue = '';
    document.querySelector('#list-delete-description').textContent =
      'Move “' + title + '” and its tasks to Deleted lists?';
    listDeleteDialog.showModal();
  });
  const updateToggle = () => {
    const collapsed = collapsedLists.has(key);
    toggle.textContent = collapsed ? '+' : '−';
    toggle.setAttribute('aria-label', (collapsed ? 'Expand ' : 'Collapse ') + title);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    content.hidden = collapsed;
    deleteList.hidden = !collapsed;
  };
  toggle.addEventListener('click', () => {
    if (collapsedLists.has(key)) collapsedLists.delete(key);
    else collapsedLists.add(key);
    updateToggle();
  });
  updateToggle();
  header.append(toggle);
  if (key !== null) header.append(deleteList);
}

function renderDeletedLists(names) {
  if (!deletedLists.size) return;
  const titles = [...names].filter(([key]) => deletedLists.has(key));
  if (!titles.length) return;
  const details = element('details', 'list-section deleted-lists');
  details.append(element('summary', 'list-heading', 'Deleted lists (' + titles.length + ')'));
  const entries = element('ul', 'list-items');
  for (const [key, title] of titles) {
    const entry = element('li', 'deleted-list-entry');
    const name = element('span', '', title);
    name.dir = 'auto';
    const restore = element('button', 'secondary', 'Restore list');
    restore.type = 'button';
    restore.setAttribute('aria-label', 'Restore list ' + title);
    restore.addEventListener('click', () => {
      if (!setListDeleted(key, false)) return;
      const list = board.querySelector('[data-list="' + CSS.escape(JSON.stringify(key)) + '"]');
      (list?.querySelector('.list-toggle') ?? search).focus();
    });
    entry.append(name, restore);
    entries.append(entry);
  }
  details.append(entries);
  board.append(details);
}

listDeleteDialog.addEventListener('close', () => {
  const key = listToDelete;
  listToDelete = null;
  if (listDeleteDialog.returnValue !== 'delete' || key === null) return;
  if (selection?.key === key) selection = null;
  if (setListDeleted(key, true)) board.querySelector('.deleted-lists summary')?.focus();
});

function renderColumn(column, matches, filtering) {
  const section = element('section', 'column');
  section.dataset.status = column.id;
  const header = element('div', 'column-header');
  const heading = element('h3', '', column.label);
  heading.id = 'heading-' + column.id;
  section.setAttribute('aria-labelledby', heading.id);

  const count = element('span', 'count', matches.length);
  count.setAttribute('aria-label', matches.length + (matches.length === 1 ? ' task' : ' tasks'));
  const add = element('button', 'icon-button column-add', '+');
  add.type = 'button';
  add.setAttribute('aria-label', 'Add task to ' + column.label);
  add.addEventListener('click', () => openEditor(null, column.id));
  header.append(heading, count, add);

  const list = element('div', 'card-list');
  if (matches.length) {
    for (const task of matches) {
      const row = element('div', 'task-row');
      row.append(renderCard(task), renderDoneButton(task));
      list.append(row);
    }
  }
  else list.append(element('p', 'empty', filtering ? 'No matching tasks' : 'No tasks yet'));
  section.append(header, list);

  section.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('application/x-taskflow')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    section.classList.add('is-target');
  });
  section.addEventListener('dragleave', event => {
    if (!section.contains(event.relatedTarget)) section.classList.remove('is-target');
  });
  section.addEventListener('drop', event => {
    section.classList.remove('is-target');
    if (!event.dataTransfer.types.includes('application/x-taskflow')) return;
    event.preventDefault();
    const id = event.dataTransfer.getData('application/x-taskflow');
    const task = tasks.find(item => item.id === id && !item.deleted);
    if (task && task.status !== column.id) {
      updateTasks(tasks.map(item => item.id === id ? { ...item, status: column.id } : item));
    }
  });
  return section;
}

function renderCard(task, inList = false, selectionControls, sortable = false) {
  const selectedIds = selectionControls?.ids;
  const card = element(selectedIds ? 'label' : 'button', selectedIds ? 'card selectable-card' : 'card');
  card.dataset.task = task.id;
  const title = element('span', 'card-title', task.title);
  title.dir = 'auto';
  const heading = element('span', 'selectable-heading');
  if (selectedIds) {
    const checkbox = element('input', 'task-checkbox');
    checkbox.type = 'checkbox';
    checkbox.checked = selectedIds.has(task.id);
    checkbox.setAttribute('aria-label', 'Select ' + task.title);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedIds.add(task.id);
      else selectedIds.delete(task.id);
      selectionControls.updateCount();
    });
    heading.append(checkbox);
  }
  heading.append(title);
  card.append(heading);
  if (selectedIds) return card;
  card.type = 'button';
  card.draggable = !inList || sortable;
  if (sortable) {
    card.classList.add('sortable-card');
    const handle = element('span', 'task-grip', '⠿');
    handle.setAttribute('aria-hidden', 'true');
    card.append(handle);
  }
  card.addEventListener('click', event => {
    if (!event.target.closest('.task-grip')) openEditor(task);
  });
  card.addEventListener('contextmenu', event => {
    if (![...listNames().keys()].some(key => key !== null && !deletedLists.has(key))) return;
    event.preventDefault();
    if (taskContext.matches(':popover-open')) taskContext.hidePopover();
    taskToMove = task.id;
    taskContext.showPopover();
    const bounds = card.getBoundingClientRect();
    const x = event.clientX || bounds.left;
    const y = event.clientY || bounds.bottom;
    taskContext.style.left = Math.max(4, Math.min(x, innerWidth - taskContext.offsetWidth - 4)) + 'px';
    taskContext.style.top = Math.max(4, Math.min(y, innerHeight - taskContext.offsetHeight - 4)) + 'px';
    moveAction.focus();
  });
  card.addEventListener('dragstart', event => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-taskflow', task.id);
    if (sortable) startBoardDrag(task, card);
  });
  card.addEventListener('dragend', () => {
    if (sortable) clearBoardDrag();
    board.querySelector('.is-target')?.classList.remove('is-target');
  });
  return card;
}

function taskBranch(task) {
  const children = new Map();
  const key = listKey(task);
  for (const item of tasks) {
    const parent = parentKey(item);
    if (!parent || listKey(item) !== key) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(item.id);
  }
  const ids = new Set([task.id]);
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child);
  }
  return ids;
}

function placeTaskBranch(task, root, branch, key, parentId) {
  if (!branch.has(task.id)) return task;
  if (task.id !== root.id) {
    if (listKey(task) === key) return task;
    return { ...task, placement: { list: key, parentId: parentKey(task) } };
  }
  if (listKey(task) === key && (parentKey(task) ?? null) === parentId) return task;
  const moved = { ...task, placement: { list: key, parentId } };
  delete moved.manualOrder;
  return moved;
}

function startBoardDrag(task, card, pointerId) {
  boardDrag = {
    task, card, pointerId, branch: taskBranch(task),
    active: new Map(tasks.filter(item => !item.deleted).map(item => [item.id, item])),
  };
  card.classList.add('is-dragging');
}

function startListDrag(key, header, pointerId) {
  boardDrag = { list: key, card: header, pointerId };
  header.classList.add('is-dragging');
}

function makeListDraggable(header, key) {
  header.classList.add('sortable-list-header');
  header.draggable = true;
  const grip = element('span', 'list-grip', '⠿');
  grip.setAttribute('aria-hidden', 'true');
  grip.title = 'Drag to reorder lists';
  header.prepend(grip);
  header.addEventListener('dragstart', event => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-taskflow-list', JSON.stringify(key));
    startListDrag(key, header);
  });
  header.addEventListener('dragend', clearBoardDrag);
}

function markDrop(node, className) {
  dropMarker?.node.classList.remove(dropMarker.className);
  dropMarker = node ? { node, className } : null;
  node?.classList.add(className);
}

function clearBoardDrag() {
  boardDrag?.card.classList.remove('is-dragging');
  boardDrag = null;
  markDrop();
}

function visibleParent(task, active) {
  const parent = active.get(parentKey(task));
  return parent && listKey(parent) === listKey(task) ? parent.id : null;
}

function boardDropTarget(node, x, y) {
  const section = node?.closest('.list-section[data-list]');
  if (!boardDrag || !section || !board.contains(section)) return null;
  const key = JSON.parse(section.dataset.list);
  if ('list' in boardDrag) {
    if (key === boardDrag.list) return null;
    const bounds = section.getBoundingClientRect();
    const before = x < bounds.left + bounds.width / 2;
    return { key, before, node: section, className: before ? 'drop-column-before' : 'drop-column-after' };
  }
  const card = node.closest('.task-list-entry')?.querySelector(':scope > .sortable-card');
  const neighbor = card ? boardDrag.active.get(card.dataset.task) : null;
  if (neighbor && boardDrag.branch.has(neighbor.id)) return null;
  const parentId = neighbor ? visibleParent(neighbor, boardDrag.active) : null;
  if (!card) return { key, parentId, node: section, className: 'drop-list' };
  const bounds = card.getBoundingClientRect();
  const before = y < bounds.top + bounds.height / 2;
  return { key, parentId, neighbor, before, node: card, className: before ? 'drop-before' : 'drop-after' };
}

function dropOnBoard(target) {
  if ('list' in boardDrag) {
    const source = boardDrag.list;
    clearBoardDrag();
    if (target) reorderLists(source, target);
    return;
  }
  const { task, branch, active } = boardDrag;
  clearBoardDrag();
  if (!target) return;
  const { key, parentId, neighbor, before } = target;
  const siblings = orderedSiblings(tasks.filter(item =>
    !branch.has(item.id) && listKey(item) === key && visibleParent(item, active) === parentId
  ));
  const index = neighbor ? siblings.findIndex(item => item.id === neighbor.id) : -1;
  const offset = index < 0 ? siblings.length : index + (before ? 0 : 1);
  siblings.splice(offset, 0, task);
  const order = new Map(siblings.map((item, position) => [item.id, position]));
  updateTasks(tasks.map(item => {
    const placed = placeTaskBranch(item, task, branch, key, parentId);
    return order.has(item.id) ? { ...placed, manualOrder: order.get(item.id) } : placed;
  }), 'Task order saved.');
}

function reorderLists(source, target) {
  const next = [...listNames().keys()].filter(key => key !== source);
  const targetIndex = next.indexOf(target.key);
  if (targetIndex < 0) return;
  next.splice(targetIndex + (target.before ? 0 : 1), 0, source);
  try {
    saveLocal(listOrderKey, next);
  } catch {
    showNotice('The list order could not be saved in this browser.');
    return;
  }
  listOrder = next;
  saveCloud();
  showNotice('List order saved.', true);
  render();
}

function scrollBoardDuringDrag(x) {
  const edges = board.getBoundingClientRect();
  if (boardScroll.hidden) return;
  if (x - edges.left < 28) board.scrollLeft -= 10;
  else if (edges.right - x < 28) board.scrollLeft += 10;
}

board.addEventListener('dragover', event => {
  if (!boardDrag) return;
  scrollBoardDuringDrag(event.clientX);
  const target = boardDropTarget(event.target, event.clientX, event.clientY);
  if (target) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }
  markDrop(target?.node, target?.className);
});
board.addEventListener('dragleave', event => {
  if (!board.contains(event.relatedTarget)) markDrop();
});
board.addEventListener('drop', event => {
  if (!boardDrag) return;
  event.preventDefault();
  dropOnBoard(boardDropTarget(event.target, event.clientX, event.clientY));
});

board.addEventListener('pointerdown', event => {
  const handle = event.target.closest('.task-grip, .list-grip');
  if (!handle || event.pointerType !== 'touch' || !event.isPrimary) return;
  if (handle.classList.contains('list-grip')) {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const section = handle.closest('[data-list]');
    startListDrag(JSON.parse(section.dataset.list), handle.closest('.list-header'), event.pointerId);
    return;
  }
  const card = handle.closest('.sortable-card');
  const task = tasks.find(item => item.id === card.dataset.task);
  if (!task) return;
  event.preventDefault();
  handle.setPointerCapture(event.pointerId);
  startBoardDrag(task, card, event.pointerId);
});
board.addEventListener('pointermove', event => {
  if (!boardDrag || boardDrag.pointerId !== event.pointerId) return;
  scrollBoardDuringDrag(event.clientX);
  const target = boardDropTarget(document.elementFromPoint(event.clientX, event.clientY), event.clientX, event.clientY);
  markDrop(target?.node, target?.className);
});
board.addEventListener('pointerup', event => {
  if (!boardDrag || boardDrag.pointerId !== event.pointerId) return;
  dropOnBoard(boardDropTarget(document.elementFromPoint(event.clientX, event.clientY), event.clientX, event.clientY));
});
board.addEventListener('pointercancel', event => {
  if (boardDrag?.pointerId === event.pointerId) clearBoardDrag();
});

function updateMoveParents() {
  const destination = JSON.parse(moveList.value);
  const task = tasks.find(item => item.id === taskToMove);
  moveParent.replaceChildren(new Option('Top level', ''));
  for (const candidate of tasks) {
    if (!candidate.deleted && !movingIds.has(candidate.id) && listKey(candidate) === destination) {
      moveParent.add(new Option(candidate.title, candidate.id));
    }
  }
  if (task && listKey(task) === destination) {
    const parent = parentKey(task);
    if ([...moveParent.options].some(option => option.value === parent)) moveParent.value = parent;
  }
}

moveAction.addEventListener('click', () => {
  const task = tasks.find(item => item.id === taskToMove && !item.deleted);
  if (!task) return;
  taskContext.hidePopover();
  movingIds = taskBranch(task);
  moveList.replaceChildren();
  for (const [key, title] of listNames()) {
    if (!deletedLists.has(key)) moveList.add(new Option(title, JSON.stringify(key)));
  }
  moveList.value = JSON.stringify(listKey(task));
  document.querySelector('#move-task-name').textContent = task.title;
  updateMoveParents();
  moveDialog.showModal();
});

document.addEventListener('pointerdown', event => {
  if (taskContext.matches(':popover-open') && !taskContext.contains(event.target)) {
    taskContext.hidePopover();
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !taskContext.matches(':popover-open')) return;
  event.preventDefault();
  taskContext.hidePopover();
  board.querySelector('[data-task="' + CSS.escape(taskToMove) + '"]')?.focus();
});

moveList.addEventListener('change', updateMoveParents);
document.querySelector('#cancel-move').addEventListener('click', () => moveDialog.close());
document.querySelector('#move-task-form').addEventListener('submit', event => {
  event.preventDefault();
  const key = JSON.parse(moveList.value);
  const names = listNames();
  if (!names.has(key) || deletedLists.has(key)) return;
  const parentId = moveParent.value || null;
  if (parentId && !tasks.some(task => task.id === parentId && !task.deleted &&
      !movingIds.has(task.id) && listKey(task) === key)) return;

  const listTitle = names.get(key);
  const task = tasks.find(item => item.id === taskToMove);
  const next = tasks.map(item => placeTaskBranch(item, task, movingIds, key, parentId));
  moveDialog.close();
  collapsedLists.delete(key);
  search.value = '';
  priorityFilter.value = '';
  updateTasks(next, 'Task moved to ' + listTitle + '.');
  board.querySelector('[data-task="' + CSS.escape(taskToMove) + '"]')?.focus();
});

function openEditor(task, status = 'todo', list = null) {
  editingId = task?.id ?? null;
  newTaskList = list;
  form.elements.title.setCustomValidity('');
  form.elements.title.value = task?.title ?? '';
  form.elements.description.value = task?.description ?? '';
  form.elements.status.value = task?.status ?? status;
  form.elements.priority.value = task?.priority ?? 'medium';
  const due = task?.google?.due;
  editorDue.hidden = !due;
  editorDue.textContent = due ? 'Due ' + due : '';
  document.querySelector('#editor-title').textContent = task ? 'Edit task' : 'New task';
  deleteButton.hidden = !task;
  dialog.showModal();
}

function googleTasksFromExport(data) {
  const lists = data?.kind === 'tasks#taskLists' ? data.items : [data];
  if (!Array.isArray(lists) || lists.some(list =>
    !['tasks#tasks', 'tasks#taskList'].includes(list?.kind) ||
    (list.items != null && !Array.isArray(list.items))
  )) {
    throw new Error('Invalid Google Tasks export');
  }

  return lists.flatMap(list => {
    const entries = (list.items ?? []).filter(task => task?.kind === 'tasks#task' && !task.deleted);
    const titles = new Map(entries.map(task => [task.id, task.title]));
    const taskId = id => 'google:' + JSON.stringify([list.id || list.title || '', id]);
    return entries.map((task, index) => {
      const parent = [task.parent, task.parentId, task.parent_id].find(id => typeof id === 'string' && id);
      return {
        id: taskId(task.id || index),
        title: typeof task.title === 'string' && task.title.trim() ? task.title : 'Untitled task',
        description: typeof task.notes === 'string' ? task.notes : '',
        status: task.status === 'completed' || task.completed ? 'done' : 'todo',
        priority: task.starred || task.starred_time ? 'high' : 'medium',
        google: {
          list: typeof list.title === 'string' ? list.title : '',
          due: typeof task.due === 'string' ? task.due.match(/^\d{4}-\d{2}-\d{2}/)?.[0] : undefined,
          parent: parent ? titles.get(parent) : undefined,
          parentId: parent ? taskId(parent) : undefined,
          position: typeof task.position === 'string' && task.position ? task.position : undefined,
        },
      };
    });
  });
}

function revealImportedTasks(imported) {
  search.value = '';
  priorityFilter.value = '';
  for (const task of imported) {
    const key = listKey(task);
    if (!deletedLists.has(key)) {
      collapsedLists.delete(key);
      if (task.deleted) openTrashLists.add(key);
    }
  }
  if (imported.some(task => task.google) || customLists.size) view = 'lists';
}

function importSaveStatus() {
  return mode === 'cloud' ? ' Check Cloud account for save status.' : ' Saved in Local mode on this browser.';
}

importButton.addEventListener('click', () => googleFile.click());
googleFile.addEventListener('change', async () => {
  const file = googleFile.files[0];
  if (!file) return;
  const importTarget = workspaceVersion;
  googleFile.value = '';
  importing = true;
  render();
  let imported;
  try {
    const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    if (data?.format === 'taskflow-backup') {
      showNotice('This is a Taskflow backup. Use Backup → Restore backup.');
      return;
    }
    imported = googleTasksFromExport(data);
  } catch {
    showNotice('Choose the Tasks.json file from your Google Takeout ZIP.');
    return;
  } finally {
    importing = false;
    render();
  }
  if (importTarget !== workspaceVersion) {
    showNotice('The account changed while the file was loading. Choose the file again.');
    return;
  }
  importGoogleTasks(imported);
});

function importGoogleTasks(imported) {
  const knownIds = new Set(tasks.map(task => task.id));
  const importedById = new Map(imported.map(task => [task.id, task]));
  const subtasks = imported.filter(task => task.google.parentId);
  const linked = subtasks.filter(task => {
    const parentId = task.google.parentId;
    return parentId !== task.id && (importedById.has(parentId) || knownIds.has(parentId));
  }).length;
  const hierarchySummary = linked
    ? ' Found ' + linked + (linked === 1 ? ' subtask with its parent.' : ' subtasks with their parents.')
    : subtasks.length ? '' : ' The file contains no parent links.';
  const missing = subtasks.length - linked;
  const importDetails = hierarchySummary + (missing ? ' Subtasks whose parent is missing: ' + missing + '.' : '');
  let updated = 0;
  const existing = tasks.map(task => {
    const source = importedById.get(task.id)?.google;
    if (!source || !task.google) return task;
    const { parent, parentId, position } = source;
    if (task.google.parent === parent && task.google.parentId === parentId && task.google.position === position) return task;
    updated += 1;
    return { ...task, google: { ...task.google, parent, parentId, position } };
  });
  const added = imported.filter(task => {
    if (knownIds.has(task.id)) return false;
    knownIds.add(task.id);
    return true;
  });
  if (!added.length && !updated) {
    const existingImports = tasks.filter(task => importedById.has(task.id));
    revealImportedTasks(existingImports);
    const hasDeletedLists = existingImports.some(task => deletedLists.has(listKey(task)));
    const hasDeletedTasks = existingImports.some(task => task.deleted);
    const locations = (hasDeletedLists ? ' Open Deleted lists to find archived lists.' : '') +
      (hasDeletedTasks ? ' Open Deleted tasks to restore individual tasks.' : '');
    const message = imported.length ? 'These Google Tasks were already imported.' + locations
      : 'No tasks were found in this file.';
    showNotice(message + (imported.length ? importDetails : ''), true);
    render();
    return;
  }
  revealImportedTasks([...existing.filter(task => importedById.has(task.id)), ...added]);
  const archivedCount = added.filter(task => deletedLists.has(listKey(task))).length;
  const summary = added.length
    ? 'Imported ' + added.length + (added.length === 1 ? ' task' : ' tasks') + ' from Google Tasks.'
    : 'Updated the order and parent links from Google Tasks.';
  const archived = archivedCount ? ' Some tasks are in Deleted lists.' : '';
  updateTasks([...existing, ...added], summary + archived + importDetails + importSaveStatus());
}

viewPicker.addEventListener('click', event => {
  const button = event.target.closest('button[data-view]');
  if (!button) return;
  view = button.dataset.view;
  if (view === 'board') selection = null;
  render();
});

collapseAll.addEventListener('click', () => {
  for (const key of listNames().keys()) collapsedLists.add(key);
  render();
});

function openListEditor(key, title = '') {
  editingList = key;
  const renaming = key !== undefined;
  newListTitle.textContent = renaming ? 'Rename list' : 'New list';
  saveListButton.textContent = renaming ? 'Save name' : 'Create list';
  newListName.value = title;
  newListName.setCustomValidity('');
  newListDialog.showModal();
  if (renaming) newListName.select();
}

function reportBackup(message) {
  backupStatus.textContent = message;
  backupStatus.hidden = !message;
}

function makeBackup() {
  return {
    format: 'taskflow-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: workspaceData(),
  };
}

function workspaceData() {
  return {
    [storageKey]: tasks,
    [deletedListsKey]: [...deletedLists],
    [customListsKey]: [...customLists],
    [listOrderKey]: listOrder,
    [listNamesKey]: [...renamedLists],
  };
}

function applyWorkspace(data, resetView = true, revealTasks = false) {
  tasks = restoreGoogleParents(data[storageKey]);
  deletedLists = new Set(data[deletedListsKey]);
  customLists = new Map(data[customListsKey]);
  listOrder = data[listOrderKey];
  renamedLists = new Map(data[listNamesKey]);
  selection = null;
  if (resetView) {
    search.value = '';
    priorityFilter.value = '';
    collapsedLists.clear();
    openTrashLists.clear();
    for (const key of listNames().keys()) collapsedLists.add(key);
    view = customLists.size || tasks.some(task => task.google) ? 'lists' : 'board';
  }
  if (revealTasks) revealImportedTasks(tasks);
  render();
}

function validBackup(backup) {
  if (backup?.format !== 'taskflow-backup' || backup.version !== 1) return false;
  const data = backup.data;
  if (!backupKeys.every(key => Array.isArray(data?.[key]))) return false;
  const isListKey = key => key === null || typeof key === 'string';
  const ids = new Set();
  for (const task of data[storageKey]) {
    if (typeof task?.id !== 'string' || !task.id || ids.has(task.id) ||
        typeof task.title !== 'string' || typeof task.description !== 'string' ||
        !columns.some(column => column.id === task.status) ||
        !['low', 'medium', 'high'].includes(task.priority) ||
        (task.google != null && typeof task.google.list !== 'string') ||
        (task.placement != null && !isListKey(task.placement.list))) return false;
    ids.add(task.id);
  }
  const isListEntry = entry => Array.isArray(entry) && entry.length === 2 &&
    isListKey(entry[0]) && typeof entry[1] === 'string';
  return data[deletedListsKey].every(isListKey) && data[listOrderKey].every(isListKey) &&
    data[customListsKey].every(isListEntry) && data[listNamesKey].every(isListEntry);
}

document.querySelector('#open-backup').addEventListener('click', () => {
  reportBackup('');
  backupDialog.showModal();
});
document.querySelector('#download-backup').addEventListener('click', () => {
  const backup = makeBackup();
  const blob = new Blob([JSON.stringify(backup, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'taskflow-backup-' + backup.exportedAt.replace(/[:.]/g, '-') + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  reportBackup('Backup downloaded.');
});
const restoreButton = document.querySelector('#restore-backup');
const confirmRestore = document.querySelector('#confirm-restore');
const confirmGoogleImport = document.querySelector('#confirm-google-import');
const closeBackup = backupDialog.querySelector('button[value="close"]');
let stagedRestore;
let stagedGoogleImport;
let restoreRead = 0;
let restoring = false;

function clearStagedRestore() {
  restoreRead += 1;
  stagedRestore = undefined;
  stagedGoogleImport = undefined;
  confirmRestore.hidden = true;
  confirmGoogleImport.hidden = true;
}

backupDialog.addEventListener('close', clearStagedRestore);
backupDialog.addEventListener('cancel', event => {
  if (restoring) event.preventDefault();
});
restoreButton.addEventListener('click', () => restoreFile.click());
restoreFile.addEventListener('change', async () => {
  const file = restoreFile.files[0];
  restoreFile.value = '';
  if (!file) return;
  clearStagedRestore();
  reportBackup('Reading file…');
  const read = restoreRead;
  const restoreTarget = workspaceVersion;
  let data;
  try {
    data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
  } catch {
    if (read === restoreRead && backupDialog.open) reportBackup('Unable to read this JSON file.');
    return;
  }
  if (read !== restoreRead || !backupDialog.open) return;
  if (restoreTarget !== workspaceVersion) {
    reportBackup('The account changed. Select the file again.');
    return;
  }
  if (data?.format !== 'taskflow-backup') {
    let imported;
    try {
      imported = googleTasksFromExport(data);
    } catch {
      reportBackup('Choose a Taskflow backup or a Google Tasks export.');
      return;
    }
    stagedGoogleImport = { imported, restoreTarget };
    confirmGoogleImport.hidden = false;
    const destination = mode === 'cloud' ? 'cloud workspace' : 'local workspace';
    reportBackup('Add Google Tasks to your ' + destination + '? Existing tasks will be kept.');
    confirmGoogleImport.focus();
    return;
  }
  if (!validBackup(data)) {
    reportBackup('This Taskflow backup is invalid or uses an unsupported version.');
    return;
  }
  stagedRestore = { backup: data, restoreTarget };
  confirmRestore.hidden = false;
  const destination = mode === 'cloud' ? 'cloud account' : 'local workspace';
  reportBackup('Replace the tasks and lists in your ' + destination + ' with this backup?');
  confirmRestore.focus();
});

confirmGoogleImport.addEventListener('click', () => {
  if (!stagedGoogleImport || restoring) return;
  const { imported, restoreTarget } = stagedGoogleImport;
  clearStagedRestore();
  if (restoreTarget !== workspaceVersion) {
    reportBackup('The account changed. Select the file again.');
    return;
  }
  backupDialog.close();
  importGoogleTasks(imported);
});

confirmRestore.addEventListener('click', async () => {
  if (!stagedRestore || restoring) return;
  const { backup, restoreTarget } = stagedRestore;
  if (restoreTarget !== workspaceVersion) {
    clearStagedRestore();
    reportBackup('The account changed. Select the backup again.');
    return;
  }
  if (mode === 'cloud') {
    restoring = true;
    confirmRestore.disabled = restoreButton.disabled = closeBackup.disabled = true;
    reportBackup('Saving backup to your cloud account…');
    const error = await cloud.replace(backup.data);
    restoring = false;
    confirmRestore.disabled = restoreButton.disabled = closeBackup.disabled = false;
    if (restoreTarget !== workspaceVersion) return;
    if (error) {
      reportBackup(error);
      return;
    }
    applyWorkspace(backup.data, true, true);
    backupDialog.close();
    showNotice('Taskflow backup restored and saved to your cloud account.', true);
    return;
  }
  const previous = new Map();
  const written = [];
  try {
    for (const key of backupKeys) previous.set(key, localStorage.getItem(key));
    for (const key of backupKeys) {
      localStorage.setItem(key, JSON.stringify(backup.data[key]));
      written.push(key);
    }
  } catch {
    for (const key of written.reverse()) {
      try {
        const value = previous.get(key);
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {
        reportBackup('The restore was interrupted. Keep your backup and try restoring in a fresh browser profile.');
        return;
      }
    }
    reportBackup('The backup could not be saved in this browser.');
    return;
  }
  applyWorkspace(backup.data, true, true);
  backupDialog.close();
  const restoredCount = backup.data[storageKey].length;
  showNotice('Taskflow backup restored. ' + restoredCount + (restoredCount === 1 ? ' task loaded.' : ' tasks loaded.') +
    importSaveStatus(), true);
});

document.querySelector('#new-list').addEventListener('click', () => openListEditor());
document.querySelector('#cancel-new-list').addEventListener('click', () => newListDialog.close());
newListName.addEventListener('input', () => newListName.setCustomValidity(''));
document.querySelector('#new-list-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = newListName.value.trim();
  if (!name) {
    newListName.setCustomValidity('Enter a list name.');
    newListName.reportValidity();
    return;
  }
  const renaming = editingList !== undefined;
  const key = renaming ? editingList : 'custom:' + crypto.randomUUID();
  const next = new Map(renaming ? renamedLists : customLists).set(key, name);
  try {
    saveLocal(renaming ? listNamesKey : customListsKey, [...next]);
  } catch {
    newListName.setCustomValidity('The list could not be saved in this browser.');
    newListName.reportValidity();
    return;
  }
  if (renaming) renamedLists = next;
  else {
    customLists = next;
    search.value = '';
    priorityFilter.value = '';
    view = 'lists';
  }
  saveCloud();
  newListDialog.close();
  showNotice(renaming ? 'List renamed.' : 'List created.', true);
  render();
  const list = board.querySelector('[data-list="' + CSS.escape(JSON.stringify(key)) + '"]');
  (list?.querySelector(renaming ? '.list-name' : '.list-toggle') ?? search).focus();
});

document.querySelector('#close-editor').addEventListener('click', () => dialog.close());
document.querySelector('#cancel-editor').addEventListener('click', () => dialog.close());
search.addEventListener('input', render);
priorityFilter.addEventListener('change', render);
form.elements.title.addEventListener('input', () => form.elements.title.setCustomValidity(''));

form.addEventListener('submit', event => {
  event.preventDefault();
  const fields = new FormData(form);
  const title = fields.get('title').trim();
  if (!title) {
    form.elements.title.setCustomValidity('Enter a task title.');
    form.elements.title.reportValidity();
    return;
  }
  const task = {
    ...tasks.find(item => item.id === editingId),
    id: editingId ?? crypto.randomUUID(),
    title,
    description: fields.get('description').trim(),
    status: fields.get('status'),
    priority: fields.get('priority'),
  };
  if (!editingId) {
    if (newTaskList !== null) {
      task.placement = { list: newTaskList, parentId: null, listTitle: listNames().get(newTaskList) };
    }
    collapsedLists.delete(newTaskList);
    search.value = '';
    priorityFilter.value = '';
  }
  dialog.close();
  updateTasks(editingId ? tasks.map(item => item.id === editingId ? task : item) : [...tasks, task]);
  const card = board.querySelector('[data-task="' + CSS.escape(task.id) + '"]');
  (card ?? document.querySelector('#new-list')).focus();
});

deleteButton.addEventListener('click', () => {
  dialog.close();
  moveToTrash(new Set([editingId]));
  document.querySelector('#new-list').focus();
});

function moveToTrash(ids) {
  const count = ids.size;
  updateTasks(tasks.map(task => ids.has(task.id) ? { ...task, deleted: true } : task),
    count + (count === 1 ? ' task deleted.' : ' tasks deleted.'));
}

function restoreTask(task) {
  const { statusBeforeCompletion, ...restored } = task;
  return { ...restored, status: statusBeforeCompletion ?? task.status, deleted: false };
}

function renderDoneButton(task) {
  const done = element('button', 'secondary task-done', 'Done');
  done.type = 'button';
  done.setAttribute('aria-label', 'Done ' + task.title);
  done.addEventListener('click', () => {
    const key = listKey(task);
    openTrashLists.add(key);
    updateTasks(tasks.map(item => item.id === task.id ?
      { ...item, statusBeforeCompletion: item.status, status: 'done', deleted: true } : item),
    'Task moved to Deleted tasks.');
    const list = board.querySelector('[data-list="' + CSS.escape(JSON.stringify(key)) + '"]') ?? board;
    (list.querySelector('.task-done') ?? list.querySelector('.deleted-tasks summary'))?.focus({ preventScroll: true });
  });
  return done;
}

let pendingPurge;
purgeTasksDialog.addEventListener('close', () => { pendingPurge = undefined; });
purgeTasksDialog.querySelector('form').addEventListener('submit', event => {
  if (event.submitter?.value !== 'purge' || !pendingPurge) return;
  event.preventDefault();
  const { ids, key, target } = pendingPurge;
  pendingPurge = undefined;
  purgeTasksDialog.close();
  if (target !== workspaceVersion) return;
  const remaining = tasks.filter(task => !task.deleted || listKey(task) !== key || !ids.has(task.id));
  const count = tasks.length - remaining.length;
  if (!count) return;
  openTrashLists.delete(key);
  updateTasks(remaining, count + (count === 1 ? ' task permanently deleted.' : ' tasks permanently deleted.'));
  const list = board.querySelector('[data-list="' + CSS.escape(JSON.stringify(key)) + '"]');
  (list?.querySelector('.list-name') ?? document.querySelector('#new-list')).focus({ preventScroll: true });
});

function renderDeletedTasks(key, deleted) {
  const section = element('div', 'deleted-tasks');
  const details = element('details');
  details.open = openTrashLists.has(key);
  details.addEventListener('toggle', () => {
    if (!details.isConnected) return;
    if (details.open) openTrashLists.add(key);
    else openTrashLists.delete(key);
  });
  details.append(element('summary', '', 'Deleted tasks (' + deleted.length + ')'));
  const purge = element('button', 'secondary danger purge-tasks', 'Delete all permanently');
  purge.type = 'button';
  purge.addEventListener('click', () => {
    const ids = new Set(tasks.filter(task => task.deleted && listKey(task) === key).map(task => task.id));
    if (!ids.size) return;
    pendingPurge = { ids, key, target: workspaceVersion };
    const scope = key === null ? 'this workspace’s uncategorized tasks' : '“' + listNames().get(key) + '”';
    document.querySelector('#purge-tasks-description').textContent =
      'Permanently delete ' + ids.size + (ids.size === 1 ? ' deleted task' : ' deleted tasks') +
      ' from ' + scope + ', including any hidden by filters? This cannot be undone.';
    purgeTasksDialog.showModal();
  });
  const items = element('ul', 'list-items');
  for (const task of deleted) {
    const row = element('li', 'deleted-task-row');
    const title = element('span', '', task.title);
    title.dir = 'auto';
    const restore = element('button', 'secondary', 'Undelete');
    restore.type = 'button';
    restore.setAttribute('aria-label', 'Undelete ' + task.title);
    restore.addEventListener('click', () => {
      updateTasks(tasks.map(item => item.id === task.id ? restoreTask(item) : item), 'Task restored.');
      board.querySelector('[data-task="' + CSS.escape(task.id) + '"]')?.focus();
    });
    row.append(title, restore);
    items.append(row);
  }
  details.append(items);
  section.append(purge, details);
  return section;
}

function renderListActions(key, group) {
  const actions = element('div', 'task-actions');
  const focus = selector => {
    const list = board.querySelector('[data-list="' + CSS.escape(JSON.stringify(key)) + '"]');
    (list?.querySelector(selector + ':not(:disabled)') ?? list?.querySelector('.list-toggle'))?.focus();
  };
  const button = (label, className, onClick, disabled = false) => {
    const control = element('button', className, label);
    control.type = 'button';
    control.disabled = disabled;
    control.addEventListener('click', onClick);
    actions.append(control);
    return control;
  };

  if (selection?.key === key) {
    const ids = selection.ids;
    actions.classList.add('selection-actions');
    const count = element('span', 'selection-count');
    count.setAttribute('aria-live', 'polite');
    actions.append(count);
    button('Cancel', 'secondary', () => {
      selection = null;
      render();
      focus('.delete-list');
    });
    const deleteSelected = button('Delete selected', 'danger-primary', () => {
      if (!ids.size) return;
      selection = null;
      moveToTrash(ids);
      focus('.undelete-list');
    });
    const updateCount = () => {
      count.textContent = ids.size + ' selected';
      deleteSelected.disabled = !ids.size;
    };
    updateCount();
    return { actions, selectionControls: { ids, updateCount } };
  }

  button('Delete all', 'secondary danger delete-list', () => {
    const ids = new Set(tasks.filter(task => !task.deleted && listKey(task) === key).map(task => task.id));
    selection = { key, ids };
    search.value = '';
    priorityFilter.value = '';
    showNotice('');
    render();
    focus('.task-checkbox');
  }, importing || Boolean(selection) || !group.tasks.length);

  button('Undelete all', 'secondary undelete-list', () => {
    let count = 0;
    const restored = tasks.map(task => {
      if (!task.deleted || listKey(task) !== key) return task;
      count += 1;
      return restoreTask(task);
    });
    if (!count) return;
    updateTasks(restored, count + (count === 1 ? ' task restored.' : ' tasks restored.'));
    focus('.delete-list');
  }, !group.canUndelete);
  return { actions };
}

render();

if (firebaseConfig) {
  connectFirebase(firebaseConfig).then(api => {
    cloud = setupCloud(api, {
      empty: emptyWorkspace,
      valid: data => validBackup({ format: 'taskflow-backup', version: 1, data }),
      canRefresh: () => mode === 'cloud' && !selection && !boardDrag && !importing &&
        !document.querySelector('dialog[open]:not(#cloud-dialog)'),
      status(message) {
        if (mode === 'cloud') workspaceGate.textContent = message;
      },
      apply(data) {
        if (mode !== 'cloud') return;
        const entering = !cloudReady;
        cloudReady = true;
        applyWorkspace(data, entering);
      },
      leave() {
        if (mode !== 'cloud') return;
        workspaceVersion += 1;
        cloudReady = false;
        for (const modal of document.querySelectorAll('dialog[open]:not(#cloud-dialog)')) modal.close();
        applyWorkspace(emptyWorkspace());
      },
    });
    cloud.setEnabled(mode === 'cloud');
    render();
  }).catch(() => {
    workspaceGate.textContent = 'Cloud could not start. Refresh the page to retry.';
  });
} else {
  workspaceGate.textContent = 'Cloud is unavailable until Firebase is configured.';
}
