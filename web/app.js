"use strict";
const root = document.querySelector('#app');
function syncCommentsTheme(frame) {
  frame.contentWindow?.postMessage({
    giscus: {setConfig: {theme: document.documentElement.dataset.theme}}
  }, 'https://giscus.app');
}

function updateTheme() {
  const theme = resolveTheme();
  document.querySelectorAll('.theme-picker').forEach(picker => {
    const select = picker.querySelector('select');
    select.value = themePreference;
    picker.title = 'Тема оформления · ' + select.selectedOptions[0].text;
  });
  document.head.querySelectorAll('[data-code-theme]').forEach(link => {
    link.media = link.dataset.codeTheme === theme ? 'all' : 'not all';
  });
  document.querySelectorAll('.question-comments iframe').forEach(syncCommentsTheme);
}

document.addEventListener('change', event => {
  if (!event.target.matches('.theme-picker select')) return;
  themePreference = event.target.value;
  try { localStorage.setItem('atlas-theme', themePreference); } catch {}
  updateTheme();
});
systemDark.addEventListener('change', updateTheme);
updateTheme();

const KEY = 'interview-practice-v1';
const catalog = window.QUESTION_CATALOG;
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const all = new Map();
const topics = new Map();
const questionCounts = [5, 10, 20, 50, 100, 0];
const changesKey = KEY + '-changes-v1';
let lastChanges = null;
let revision = null;
let changes = {};
let state = {questionCount: 0, sessionVersion: 1, selected: [], mode: 'ordered', onlyAnswers: false, onlyReview: false, marks: {}, session: {}, queue: [], position: 0, revealed: [], view: 'setup'};
let lastSave = null;
let settingsExpanded = false;
const libraryState = {query: '', open: null, scroll: 0};
let focusOnQuestion = false;
let commentsController;
let actionBarObserver = null;
let wideLayout;
let panelPreferences = {};
const panelMin = 240;
const panelMax = {left: 420, right: 380};
let cancelPanelDrag;

let panelWidths = {};
const widthKey = KEY + '-panel-widths';
let overlayOpen = false;
let studyLibraryOpen = false;
const panelKey = KEY + '-panels';
let mobileLayout = {matches: false};

function fitMobileViewport() {
  const viewport = window.visualViewport;
  const html = document.documentElement;
  if (mobileLayout.matches && viewport && viewport.scale === 1) {
    html.style.setProperty('--visible-height', viewport.height + 'px');
    html.style.setProperty('--visible-top', viewport.offsetTop + 'px');
  } else {
    html.style.removeProperty('--visible-height');
    html.style.removeProperty('--visible-top');
  }
}
function restore(saved) {
  if (!saved || !['queue', 'selected', 'revealed'].every(key =>
    Array.isArray(saved[key]) && saved[key].every(id => typeof id === 'string')) ||
    !Number.isInteger(saved.position) || saved.position < 0 ||
    !['ordered', 'random'].includes(saved.mode) ||
    !['setup', 'study', 'done'].includes(saved.view)) throw new Error('Invalid progress');
  const queue = [...new Set(saved.queue)].filter(id => all.has(id));
  // If the current question disappeared, resume at the next surviving one.
  const resumeId = saved.queue.slice(saved.position).find(id => all.has(id));
  const position = resumeId === undefined ? Math.max(0, queue.length - 1) : queue.indexOf(resumeId);
  const marks = {};
  if (saved.marks !== undefined && (!saved.marks || typeof saved.marks !== 'object' || Array.isArray(saved.marks))) throw new Error('Invalid marks');
  for (const [id, mark] of Object.entries(saved.marks || {})) {
    if (!['known', 'review'].includes(mark)) throw new Error('Invalid mark');
    if (all.has(id)) marks[id] = mark;
  }
  const session = {};
  for (const id of queue) {
    const status = saved.session?.[id];
    if (status === 'seen' || (marks[id] && status === marks[id])) session[id] = status;
  }
  // Keep earlier sessions available through Resume while letting users build
  // a full selection instead of automatically reopening a capped session.
  const legacyLimitedSession = Number.isSafeInteger(saved.limit) && saved.limit > 0;
  return {
    questionCount: questionCounts.includes(saved.questionCount) ? saved.questionCount : 0,
    sessionVersion: 1,
    selected: [...new Set(saved.selected)].filter(id => topics.has(id)),
    mode: saved.mode, onlyAnswers: saved.onlyAnswers === true,
    onlyReview: saved.onlyReview === true, marks, session, queue,
    position,
    revealed: [...new Set(saved.revealed)].filter(id => all.has(id)),
    view: queue.length ? (legacyLimitedSession && saved.view === 'study' ? 'setup' : saved.view) : 'setup',
  };
}
if (!catalog) {
  root.innerHTML = '<h1>Не удалось загрузить вопросы</h1><p>Файл данных недоступен. Попробуйте обновить страницу.</p>';
} else {
  for (const section of catalog.sections) for (const topic of section.topics) {
    for (const question of topic.questions) {
      if (!question.id.startsWith(`${topic.id}:`)) question.id = `${topic.id}:${question.id}`;
    }
    topics.set(topic.id, topic);
    for (const question of topic.questions) all.set(question.id, {...question, topic: topic.title, section: section.title});
  }
  try {
    lastSave = localStorage.getItem(KEY);
    lastChanges = localStorage.getItem(changesKey);
    const saved = JSON.parse(lastSave);
    if (saved) {
      try {
        if (saved.sessionVersion !== undefined && saved.sessionVersion !== 1) throw new Error('Unknown session');
        state = restore(saved);
      } catch (_) {
        // A broken session must not erase valid historical ratings.
        const marks = Object.fromEntries(Object.entries(saved.marks || {}).filter(([id, mark]) =>
          all.has(id) && ['known', 'review'].includes(mark)));
        state = restore({...state, marks});
      }
      revision = state.queue.length && typeof saved.revision === 'string' ? saved.revision : null;
      if (revision && lastChanges) {
        try {
          const delta = JSON.parse(lastChanges);
          if (delta?.revision === revision) {
            state = applyChanges(saved, delta);
            changes = delta.changes;
          }
        } catch (_) { /* Keep the last complete snapshot. */ }
      }
      // Positions in subsequent edits must refer to the filtered queue.
      if (revision && state.queue.length !== saved.queue.length) revision = null;
      if (state.view === 'study') state.view = 'setup';
    }
  } catch (_) { /* A missing or invalid save starts a new session. */ }
  const url = new URL(location.href);
  const topic = topics.get(url.searchParams.get('topic'));
  if (topic) {
    if (state.view === 'done') clearSession();
    Object.assign(state, {
      selected: [topic.id], view: 'setup', onlyAnswers: false, onlyReview: false,
    });
    libraryState.open = catalog.sections.filter(s => s.topics.some(t => t.id === topic.id)).map(s => s.id);
    save();
  }
  if (topic) {
    url.searchParams.delete('topic');
    history.replaceState(null, '', url.href);
  }
  mobileLayout = window.matchMedia('(max-width: 768px)');
  try {
    const savedPanels = JSON.parse(localStorage.getItem(panelKey));
    if (savedPanels && typeof savedPanels === 'object') panelPreferences = savedPanels;
  } catch (_) { /* Keep the default layout when storage is unavailable. */ }
  try {
    const widths = JSON.parse(localStorage.getItem(widthKey));
    if (widths && typeof widths === 'object' && !Array.isArray(widths)) panelWidths = widths;
  } catch (_) {}
  window.addEventListener('resize', () => sizePanels(root.querySelector('.workspace')));
  wideLayout = window.matchMedia('(min-width: 1200px)');
  wideLayout.addEventListener('change', () => { overlayOpen = false; syncPanels(); });
  const shortcuts = document.querySelector('#enable-shortcuts');
  const shortcutKey = KEY + '-shortcuts';
  try { shortcuts.checked = localStorage.getItem(shortcutKey) !== 'off'; }
  catch (_) { shortcuts.checked = true; }
  shortcuts.onchange = () => {
    try { localStorage.setItem(shortcutKey, shortcuts.checked ? 'on' : 'off'); } catch (_) {}
  };
  document.addEventListener('keydown', handleShortcut);
  mobileLayout.addEventListener('change', () => {
    root.replaceChildren();
    fitMobileViewport();
    render();
  });
  window.visualViewport?.addEventListener('resize', fitMobileViewport);
  window.visualViewport?.addEventListener('scroll', fitMobileViewport);
  fitMobileViewport();
  render();
  if (topic && !mobileLayout.matches) {
    const input = [...document.querySelectorAll('[data-topic]')].find(el => el.dataset.topic === topic.id);
    input.closest('.topic').scrollIntoView({block: 'center'});
    input.focus({preventScroll: true});
  }
}
function applyChanges(saved, delta) {
  const {selected, mode, onlyAnswers, onlyReview, questionCount, position, view, changes} = delta;
  const merged = {...saved, selected, mode, onlyAnswers, onlyReview, questionCount, position, view,
    marks: {...saved.marks}, session: {...saved.session}};
  const revealed = new Set(saved.revealed);
  const queue = new Set(saved.queue);
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('Invalid changes');
  for (const [id, entry] of Object.entries(changes)) {
    if (!entry || typeof entry.open !== 'boolean' || !['known', 'review', 'seen'].includes(entry.status)) throw new Error('Invalid change');
    if (!queue.has(id) || !all.has(id)) continue;
    if (entry.mark) merged.marks[id] = entry.mark;
    else delete merged.marks[id];
    merged.session[id] = entry.status;
    if (entry.open === true) revealed.add(id);
    else revealed.delete(id);
  }
  return restore({...merged, revealed: [...revealed]});
}

// Keep a bounded set of edits between full snapshots. A revision prevents
// stale edits from being replayed after replacement or an interrupted write.
function save(changedId) {
  const warning = document.querySelector('#storage-warning');
  try {
    const current = localStorage.getItem(KEY);
    if (current !== lastSave || localStorage.getItem(changesKey) !== lastChanges) {
      if (!state.queue.length && current === JSON.stringify(state) && !localStorage.getItem(changesKey)) {
        lastSave = current;
        return true;
      }
      warning.textContent = 'Прогресс изменён в другой вкладке. Здесь автосохранение приостановлено. Экспортируйте свои изменения перед обновлением страницы.';
      warning.hidden = false;
      return false;
    }
    if (changedId) changes[changedId] = {
      mark: state.marks[changedId], status: state.session[changedId], open: state.revealed.includes(changedId),
    };
    if (revision && Object.keys(changes).length < 100) {
      const {selected, mode, onlyAnswers, onlyReview, questionCount, position, view} = state;
      const next = JSON.stringify({revision, selected, mode, onlyAnswers, onlyReview, questionCount, position, view, changes});
      if (next !== lastChanges) localStorage.setItem(changesKey, next);
      lastChanges = next;
    } else {
      const token = state.queue.length ? Date.now() + '-' + Math.random() : undefined;
      const next = JSON.stringify({...state, revision: token});
      if (current !== next) localStorage.setItem(KEY, next);
      lastSave = next;
      revision = token;
      changes = {};
      if (lastChanges) localStorage.removeItem(changesKey);
      lastChanges = null;
    }
    warning.hidden = true;
    return true;
  } catch (_) {
    warning.textContent = 'Не удалось сохранить прогресс. Экспортируйте его перед закрытием вкладки.';
    warning.hidden = false;
    return false;
  }
}
function pool() {
  return [...topics.values()].filter(t => state.selected.includes(t.id)).flatMap(t => t.questions)
    .filter(q => (!state.onlyAnswers || q.answer) && (!state.onlyReview || state.marks[q.id] === 'review')).map(q => q.id);
}
function countText(list) { return `${list.length.toLocaleString('ru')} вопросов · ${list.filter(q => q.answer).length.toLocaleString('ru')} с ответами`; }
function questionWord(count) {
  if (count % 100 >= 11 && count % 100 <= 14) return 'вопросов';
  if (count % 10 === 1) return 'вопрос';
  return count % 10 >= 2 && count % 10 <= 4 ? 'вопроса' : 'вопросов';
}
function renderMath(container) {
  if (typeof window.renderMathInElement !== 'function') return;
  window.renderMathInElement(container, {
    delimiters: [
      {left: '$$', right: '$$', display: true},
      {left: '\\[', right: '\\]', display: true},
      {left: '$', right: '$', display: false},
      {left: '\\(', right: '\\)', display: false},
    ],
    ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
    throwOnError: false,
  });
}
function highlightCode(container) {
  if (!window.hljs) return;
  container.querySelectorAll('pre code').forEach(block => window.hljs.highlightElement(block));
}
function addCodeCopyButtons(container) {
  container.querySelectorAll('.answer pre, .question-title pre').forEach(pre => {
    if (pre.parentElement.classList.contains('code-example')) return;
    const code = pre.querySelector('code') || pre;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-example';
    const toolbar = document.createElement('div');
    toolbar.className = 'code-toolbar';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-code';
    button.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5V3H3v12h2"/></svg>Копировать';
    button.setAttribute('aria-label', 'Копировать код примера');
    button.onclick = async () => {
      button.disabled = true;
      status.textContent = '';
      try {
        await navigator.clipboard.writeText(code.textContent);
        status.textContent = 'Скопировано';
      } catch (_) {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
        status.textContent = 'Скопируйте выделенный код вручную';
      } finally {
        button.disabled = false;
      }
    };
    pre.before(wrapper);
    toolbar.append(status, button);
    wrapper.append(toolbar, pre);
  });
}
function bindHelp(container) {
  const settings = container.querySelector('#choose-settings');
  (settings || container).insertAdjacentHTML(settings ? 'afterend' : 'beforeend', '<button class="shortcut-button" aria-label="Горячие клавиши" aria-haspopup="dialog" title="Горячие клавиши (?)"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 4 3c-1 .4-1 1-1 2m0 3h.01"/></svg></button>');
  container.querySelector('.shortcut-button').onclick = () => document.querySelector('#shortcut-help').showModal();
}
function placeProgress() {
  const session = root.querySelector('.session');
  if (!session) return;
  const anchor = document.body.dataset.focusMode === 'true'
    ? root.querySelector('.study-top') : session.querySelector('.position');
  anchor.after(root.querySelector('progress'));
}
function toggleFocus() {
  cancelPanelDrag?.();
  const active = document.body.dataset.focusMode !== 'true';
  document.body.dataset.focusMode = String(active);
  placeProgress();
  root.querySelector('#focus-mode')?.setAttribute('aria-pressed', String(active));
  root.querySelector('.question-title')?.focus({preventScroll: true});
}
function handleShortcut(event) {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey ||
      event.altKey || event.metaKey || (event.shiftKey && event.key !== '?')) return;
  // Native dialogs and popovers own Escape and all navigation while open.
  if (document.querySelector('dialog[open], [aria-modal="true"]') ||
      (window.HTMLElement.prototype.showPopover && root.querySelector('#study-menu')?.matches(':popover-open'))) return;
  const focused = document.body.dataset.focusMode === 'true';
  if (event.key === 'Escape') {
    if (event.target.matches('select, input[type=search]') && event.target.value) return;
    if (overlayOpen) closeOverlay();
    else if (focused) toggleFocus();
    else {
      const panel = event.target.closest('.side-panel') ||
        (event.target.matches('.panel-button[aria-expanded=true]') && document.getElementById(event.target.getAttribute('aria-controls'))) ||
        (studyLibraryOpen && root.querySelector('#left-panel'));
      if (!panel) return;
      const toggle = document.querySelector('[aria-controls="' + panel.id + '"].panel-button');
      toggle.click();
      (root.querySelector('.question-title') || toggle).focus({preventScroll: true});
    }
    event.preventDefault();
    return;
  }
  if (overlayOpen || !document.querySelector('#enable-shortcuts').checked ||
      event.target.isContentEditable || event.target.closest(
        'input, textarea, select, button, a, summary, label, iframe, audio, video, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="textbox"], [role="slider"], [role="checkbox"], [role="combobox"], [role="tab"], [role="menuitem"]'
      )) return;
  const key = event.key.toLowerCase();
  const study = state.view === 'study';
  const topicsKey = key === 'b' || key === 'и';
  const settingsKey = key === 's' || key === 'ы';
  let selector;
  if (key === '?') selector = '.shortcut-button';
  else if (topicsKey || settingsKey) {
    if (study && topicsKey && !mobileLayout.matches) {
      if (focused) {
        toggleFocus();
        if (studyLibraryOpen && wideLayout.matches) {
          event.preventDefault();
          root.querySelector('#topic-search').focus();
          return;
        }
      }
      selector = '#toggle-left';
    } else {
      if (study) root.querySelector('#back-setup')?.click();
      selector = topicsKey ? '#choose-topics' : '#choose-settings';
    }
  } else if (study) {
    selector = {' ': '#reveal', arrowleft: '#prev', arrowright: '#next',
      '1': '[data-mark="known"]', '2': '[data-mark="review"]', f: '#focus-mode', а: '#focus-mode'}[key];
  }
  const button = selector && document.querySelector(selector);
  if (!button || button.matches(':disabled, [aria-disabled=true]') || button.closest('[hidden], [inert]')) return;
  event.preventDefault();
  button.click();
}
function render() {
  cancelPanelDrag?.();
  root.querySelector('dialog[open]')?.close();
  if (state.view !== 'study') {
    delete document.body.dataset.focusMode;
    commentsController?.abort();
  }
  if (document.body.dataset.view !== state.view || mobileLayout.matches) {
    overlayOpen = false;
    if (document.body.dataset.view !== state.view) studyLibraryOpen = false;
    document.querySelectorAll('.panel-button').forEach(button => button.remove());
  }
  document.body.dataset.view = state.view;
  document.querySelector('#footer-source').hidden = state.view !== 'setup';
  if (state.view === 'setup') setup();
  else if (state.view === 'done') complete();
  else { study(); return; }
  observeActionBar();
}
function observeActionBar() {
  actionBarObserver?.disconnect();
  const bar = root.querySelector('.setup-actions, .question-nav');
  if (!bar) { document.documentElement.style.removeProperty('--action-bar-height'); return; }
  const update = () => document.documentElement.style.setProperty('--action-bar-height', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  update();
  if (window.ResizeObserver) {
    actionBarObserver = new ResizeObserver(update);
    actionBarObserver.observe(bar);
  }
}
function libraryMarkup() {
  return `<section class="library" aria-label="Темы">${catalog.sections.map((s, index) => {
      const qs = s.topics.flatMap(t => t.questions);
      return `<details data-library-section="${s.id}" ${(libraryState.open === null ? index === 0 : libraryState.open.includes(s.id)) ? 'open' : ''}><summary><span class="section-number">${String(index + 1).padStart(2, '0')}</span><span class="section-name">${escapeHtml(s.title)}<small>${qs.length ? countText(qs) : 'Материалы раздела'}</small><small class="section-selected" data-selected-section="${s.id}" hidden></small></span><span class="expand" aria-hidden="true"><svg class="icon" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></span></summary>
        ${s.plan ? `<a class="plan-link" href="${escapeHtml(s.plan)}">Темы и материалы раздела →</a>` : ''}${s.topics.length ? `<div class="topic-list"><label class="select-all"><input type="checkbox" data-section="${s.id}"> Весь раздел</label>${s.topics.map(t => `<label class="topic"><input type="checkbox" data-topic="${t.id}" ${state.selected.includes(t.id) ? 'checked' : ''}><span>${escapeHtml(t.title)}<small>${countText(t.questions)}</small></span></label>`).join('')}</div>` : '<p class="empty-section">Вопросы ещё не добавлены. Откройте материалы раздела.</p>'}</details>`;
    }).join('')}</section>`;
}
function bindLibrary() {
  document.querySelectorAll('[data-topic]').forEach(input => input.onchange = () => {
    state.selected = [...document.querySelectorAll('[data-topic]:checked')].map(el => el.dataset.topic); updateSelection(); save();
  });
  document.querySelectorAll('[data-section]').forEach(input => input.onchange = () => {
    const section = catalog.sections.find(s => s.id === input.dataset.section);
    const ids = section.topics.map(t => t.id);
    state.selected = state.selected.filter(id => !ids.includes(id));
    if (input.checked) state.selected.push(...ids);
    document.querySelectorAll('[data-topic]').forEach(el => el.checked = state.selected.includes(el.dataset.topic));
    updateSelection(); save();
  });
  document.querySelector('.library').insertAdjacentHTML('afterbegin', '<div class="topic-search"><div class="search-heading"><label for="topic-search">Поиск по темам</label><button class="text-button" id="clear-selection" type="button" hidden>Сбросить выбор</button></div><div class="search-field"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><input id="topic-search" type="search" placeholder="Например, STL или Linux" autocomplete="off" enterkeyhint="search"><button id="clear-search" type="button" aria-label="Очистить поиск" hidden>×</button></div><p id="search-empty" class="muted" role="status" hidden>Ничего не найдено. Попробуйте другое название.</p></div>');
  const sections = [...document.querySelectorAll('.library details')];
  if (libraryState.open === null) libraryState.open = sections.filter(section => section.open).map(section => section.dataset.librarySection);
  sections.forEach(section => section.ontoggle = () => {
    if (!libraryState.query.trim()) libraryState.open = sections.filter(element => element.open).map(element => element.dataset.librarySection);
  });
  const search = document.querySelector('#topic-search');
  const applySearch = () => {
    if (!libraryState.query.trim() && search.value.trim()) libraryState.open = sections.filter(section => section.open).map(section => section.dataset.librarySection);
    libraryState.query = search.value;
    const query = search.value.trim().toLocaleLowerCase('ru');
    document.querySelector('#clear-search').hidden = !search.value;
    sections.forEach((element, index) => {
      const section = catalog.sections[index];
      const sectionMatch = section.title.toLocaleLowerCase('ru').includes(query);
      let visible = 0;
      element.querySelectorAll('.topic').forEach(label => {
        const topic = topics.get(label.querySelector('input').dataset.topic);
        label.hidden = Boolean(query) && !sectionMatch && !topic.title.toLocaleLowerCase('ru').includes(query);
        if (!label.hidden) visible++;
      });
      element.hidden = Boolean(query) && !sectionMatch && !visible;
      element.open = query ? !element.hidden : libraryState.open.includes(section.id);
      const selectAll = element.querySelector('.select-all');
      if (selectAll) selectAll.hidden = Boolean(query) && !sectionMatch;
    });
    document.querySelector('#search-empty').hidden = sections.some(section => !section.hidden);
  };
  search.value = libraryState.query;
  search.oninput = applySearch;
  search.onkeydown = event => { if (event.key === 'Enter') search.blur(); };
  document.querySelector('#clear-search').onclick = () => { search.value = ''; applySearch(); search.focus({preventScroll: true}); };
  document.querySelector('#clear-selection').onclick = () => {
    state.selected = [];
    document.querySelectorAll('[data-topic]').forEach(input => input.checked = false);
    updateSelection(); save();
    (root.querySelector('dialog[open] #topic-search, .workspace #topic-search') || root.querySelector('.library-heading')).focus({preventScroll: true});
  };
  applySearch();
}
function resumeCard() {
  if (!state.queue.length) return '';
  const titles = [...new Set(state.queue.map(id => all.get(id).topic))];
  const title = titles[0] + (titles.length > 1 ? ' и ещё ' + (titles.length - 1) : '');
  return `<div class="resume"><span><strong>${escapeHtml(title)}</strong><br>Вопрос ${state.position + 1} из ${state.queue.length} · Просмотрено ${Object.keys(state.session).length}</span>
    <button id="resume">Продолжить тренировку</button><button class="text-button" id="finish">Завершить</button></div>`;
}

function clearSession() {
  revision = null;
  Object.assign(state, {queue: [], session: {}, revealed: [], position: 0, view: 'setup'});
}

function setup() {
  root.innerHTML = `<div class="page-heading"><h1 class="library-heading" tabindex="-1"><span class="desktop-heading">Библиотека тем</span><span class="mobile-heading">Выберите темы</span></h1><span class="total"><strong>${all.size.toLocaleString('ru')}</strong><span>вопросов</span></span>
    ${resumeCard()}</div>
    <p class="library-intro">Отметьте интересующие темы и начните короткую тренировку.</p>
    <div class="setup-layout">${libraryMarkup()}
    <aside class="settings"><p class="eyebrow">ВАША ПОДБОРКА</p><h2>Настроить тренировку</h2><fieldset><legend>Порядок вопросов</legend><div class="segmented"><label><input type="radio" name="mode" value="ordered" ${state.mode === 'ordered' ? 'checked' : ''}><span>По порядку</span></label><label><input type="radio" name="mode" value="random" ${state.mode === 'random' ? 'checked' : ''}><span>Случайно</span></label></div></fieldset><label class="answer-filter"><input id="only-answers" type="checkbox" ${state.onlyAnswers ? 'checked' : ''}> Только с ответами</label><div class="setup-actions"><div class="selection-count" role="status" aria-live="polite" aria-atomic="true"><div class="selection-total"><strong id="selected-count"></strong><span id="selected-count-label">вопросов</span></div><p id="empty-hint" class="muted"></p></div><button class="primary" id="start"><span class="desktop-label">Начать тренировку →</span><span class="mobile-label">Начать →</span></button></div></aside></div>`;
  document.querySelectorAll('[name=mode]').forEach(input => input.onchange = () => { state.mode = input.value; updateSelection(); save(); });
  document.querySelector('#only-answers').onchange = event => { state.onlyAnswers = event.target.checked; updateSelection(); save(); };
  const startButton = root.querySelector('#start');
  startButton.onclick = start;
  if (state.queue.length) {
    startButton.textContent = 'Начать новую →';
    root.querySelector('#finish').onclick = () => {
      if (!window.confirm('Завершить тренировку? Оценки сохранятся, продолжить подборку будет нельзя.')) return;
      clearSession();
      save();
      render();
    };
  }
  root.querySelector('.settings fieldset').insertAdjacentHTML('afterend', `<fieldset class="question-count"><legend>Количество вопросов</legend>
    ${questionCounts.map(n => `<label><input type="radio" name="count" value="${n}" ${state.questionCount === n ? 'checked' : ''}><span>${n || 'Все'}</span></label>`).join('')}
  </fieldset>`);
  root.querySelectorAll('[name=count]').forEach(input => input.onchange = () => {
    state.questionCount = Number(input.value);
    updateSelection();
    save();
  });
  bindLibrary();
  addPracticeTools();
  addSettingsToggle();
  if (mobileLayout.matches) mobileSetup();
  else desktopSetup();
  bindHelp(root.querySelector('.selection-summary'));
  root.querySelector('#choose-topics').title = 'Библиотека тем (B / И)';
  root.querySelector('#choose-settings').title = 'Настройки (S / Ы)';
  const resume = document.querySelector('#resume');
  if (resume) resume.onclick = () => { libraryState.scroll = window.scrollY; state.view = 'study'; showQuestion(); };
  updateSelection();
}
function addSettingsToggle() {
  const settings = document.querySelector('.settings');
  const options = document.createElement('div');
  options.id = 'training-options';
  options.className = 'training-options';
  options.append(...settings.querySelectorAll('fieldset, .answer-filter, .progress-tools'));
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'settings-toggle';
  toggle.setAttribute('aria-controls', options.id);
  const update = () => {
    toggle.setAttribute('aria-expanded', String(settingsExpanded));
    toggle.innerHTML = '<span><strong>Настройки тренировки</strong><span id="settings-summary" class="settings-summary"></span></span><span class="settings-chevron" aria-hidden="true">⌄</span>';
    settings.classList.toggle('settings-expanded', settingsExpanded);
    updateSettingsSummary();
  };
  toggle.onclick = () => { settingsExpanded = !settingsExpanded; update(); };
  update();
  settings.querySelector('h2').after(toggle, options);
  if (!mobileLayout.matches) settings.append(settings.querySelector('.progress-tools'));
}
function updateSettingsSummary() {
  const summary = document.querySelector('#settings-summary');
  if (!summary) return;
  summary.textContent = [state.questionCount ? 'До ' + state.questionCount : 'Все вопросы', state.mode === 'random' ? 'Случайный порядок' : 'По порядку', state.onlyAnswers ? 'с ответами' : '', state.onlyReview ? 'на повторение' : ''].filter(Boolean).join(' · ');
}
function updateSelection() {
  if (state.view === 'setup') updateSetupCount();

  document.querySelector('#clear-selection').hidden = !state.selected.length;
  document.querySelectorAll('[data-topic]').forEach(input => input.closest('.topic').classList.toggle('is-selected', input.checked));
  document.querySelectorAll('[data-section]').forEach(input => {
    const ids = catalog.sections.find(s => s.id === input.dataset.section).topics.map(t => t.id);
    const selected = ids.filter(id => state.selected.includes(id)).length;
    input.checked = selected === ids.length; input.indeterminate = selected > 0 && selected < ids.length;
  });
  document.querySelectorAll('[data-selected-section]').forEach(label => {
    const section = catalog.sections.find(s => s.id === label.dataset.selectedSection);
    const selected = section.topics.filter(t => state.selected.includes(t.id)).length;
    label.hidden = !selected;
    label.textContent = `Выбрано тем: ${selected}`;
  });
}
function updateSetupCount() {
  const available = pool().length;
  const count = Math.min(available, state.questionCount || available);
  root.querySelectorAll('[name=count]').forEach(input => {
    input.disabled = Number(input.value) > available && !input.checked;
  });
  document.querySelector('#selected-count').textContent = count.toLocaleString('ru');
  document.querySelector('#selected-count-label').textContent = questionWord(count);
  document.querySelector('#start').disabled = !count;
  document.querySelector('#empty-hint').textContent = !state.selected.length ? 'Выберите темы' : !count ? 'Нет вопросов по фильтрам' : `Тем: ${state.selected.length} · Доступно: ${available}`;
  updateSettingsSummary();
  updateSummary(count);
}

function selectionSummary() {
  return `<div class="selection-summary">
      <button id="choose-topics" ${mobileLayout.matches ? 'aria-haspopup="dialog"' : ''}></button>
      <button id="choose-settings" ${mobileLayout.matches ? 'aria-haspopup="dialog"' : ''}>Настройки</button>
      <p class="mode-summary"></p>
      <ul class="chosen-topics"></ul>
    </div>`;
}
function mobileSetup() {
  const layout = root.querySelector('.setup-layout');
  const library = layout.querySelector('.library');
  const settings = layout.querySelector('.settings');
  root.querySelector('.mobile-heading').textContent = 'Моя тренировка';
  root.querySelector('.library-intro').remove();
  root.querySelector('.total').remove();
  layout.before(layout.querySelector('.setup-actions'));
  layout.insertAdjacentHTML('beforebegin', `
    ${selectionSummary()}
    <dialog class="setup-drawer" aria-label="Подборка вопросов">
      <div class="drawer-header">
        <div role="tablist" aria-label="Подборка">
          <button role="tab" id="topics-tab" aria-controls="topics-panel">Темы</button>
          <button role="tab" id="options-tab" aria-controls="options-panel">Настройки</button>
        </div>
        <button class="drawer-close" aria-label="Закрыть">×</button>
      </div>
      <button class="drawer-done primary"></button>
    </dialog>`);
  const drawer = root.querySelector('.setup-drawer');
  const done = drawer.querySelector('.drawer-done');
  done.before(layout);
  const tabs = [...drawer.querySelectorAll('[role=tab]')];
  const panels = [library, settings];
  function select(index) {
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    tabs[index].focus({preventScroll: true});
  }
  tabs.forEach((tab, i) => {
    panels[i].id = tab.getAttribute('aria-controls');
    panels[i].setAttribute('role', 'tabpanel');
    panels[i].setAttribute('aria-labelledby', tab.id);
    tab.onclick = () => select(i);
    tab.onkeydown = event => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        select(event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - i);
      }
    };
  });
  bindDrawerClose(drawer);
  done.onclick = () => drawer.close();
  function open(index) {
    drawer.showModal();
    select(index);
  }
  root.querySelector('#choose-topics').onclick = () => open(0);
  root.querySelector('#choose-settings').onclick = () => open(1);
}

function updateSummary(count) {
  const choose = root.querySelector('#choose-topics');
  if (!choose) return;
  choose.textContent = state.selected.length ? 'Изменить темы' : 'Выбрать темы';
  choose.classList.toggle('primary', !state.selected.length);
  root.querySelector('.mode-summary').textContent = root.querySelector('#settings-summary').textContent;
  const done = root.querySelector('.drawer-done');
  if (done) done.textContent = `Готово · ${count.toLocaleString('ru')} ${questionWord(count)}`;
  const list = root.querySelector('.chosen-topics');
  list.replaceChildren(...state.selected.map((id, index) => {
    const row = document.createElement('li');
    const title = topics.get(id).title;
    row.textContent = title;
    const remove = document.createElement('button');
    remove.textContent = '×';
    remove.setAttribute('aria-label', 'Удалить тему «' + title + '»');
    remove.onclick = () => {
      const input = root.querySelector('[data-topic="' + CSS.escape(id) + '"]');
      input.checked = false;
      input.dispatchEvent(new Event('change'));
      (list.children[index]?.querySelector('button') || list.lastElementChild?.querySelector('button') || choose).focus();
    };
    row.append(remove);
    return row;
  }));
}

function start() {
  let queue = pool();
  if (!queue.length) return;
  if (state.mode === 'random') for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  libraryState.scroll = window.scrollY;
  if (state.queue.length && !window.confirm('Начать новую тренировку вместо текущей? Оценки сохранятся, но вернуться к текущей подборке будет нельзя.')) return;
  beginSession(state.questionCount ? queue.slice(0, state.questionCount) : queue);
}
function beginSession(queue) {
  revision = null;
  Object.assign(state, {queue, position: 0, revealed: [], session: {}, view: 'study'});
  showQuestion();
}
function showQuestion() {
  // study() saves the position together with the first view of a loaded question.
  const id = state.queue[state.position];
  if (state.view !== 'study' || state.session[id] || all.get(id)?.question === undefined) save();
  focusOnQuestion = true;
  render();
  window.scrollTo(0, 0);
}
function backToTopics() {
  state.view = 'setup'; save(); render();
  window.scrollTo(0, libraryState.scroll);
  document.querySelector('.library-heading').focus({preventScroll: true});
}
function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const finish = error => {
      clearTimeout(timer);
      script.onload = script.onerror = null;
      if (error) { script.remove(); reject(error); }
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('Loading timed out')), 15000);
    script.src = url;
    script.onload = () => finish();
    script.onerror = () => finish(new Error('Loading failed'));
    document.head.append(script);
  });
}
async function loadTopic(topic) {
  if (!topic.loading) topic.loading = loadScript(topic.file).then(() => {
    const questions = window.QUESTION_TOPICS?.[topic.id];
    const byId = new Map(Array.isArray(questions) ? questions.map(q => [q.id, q]) : []);
    if (!topic.questions.every(q => typeof byId.get(q.id)?.question === 'string')) {
      throw new Error('Incomplete topic data');
    }
    for (const {id} of topic.questions) {
      const question = byId.get(id);
      Object.assign(all.get(question.id), question);
    }
    delete window.QUESTION_TOPICS[topic.id];
  }).catch(error => { topic.loading = null; throw error; });
  return topic.loading;
}
function loadRenderResources() {
  if (loadRenderResources.started) return;
  loadRenderResources.started = true;
  const resources = document.querySelector('#render-resources').content;
  resources.querySelectorAll('link').forEach(link => {
    const sheet = link.cloneNode(true);
    if (sheet.dataset.codeTheme && sheet.dataset.codeTheme !== document.documentElement.dataset.theme) {
      sheet.media = 'not all';
    }
    document.head.append(sheet);
  });
  // KaTeX auto-render depends on KaTeX; highlighting loads independently.
  const scripts = [...resources.querySelectorAll('script')];
  loadScript(scripts[0].src).then(() => loadScript(scripts[1].src))
    .then(() => renderMath(root)).catch(() => {});
  loadScript(scripts[2].src).then(() => highlightCode(root)).catch(() => {});
}
function addQuestionComments(article, question) {
  const config = window.GISCUS_CONFIG;
  if (!config || !['repo', 'repoId', 'category', 'categoryId'].every(key =>
    typeof config[key] === 'string' && config[key].trim() &&
    !config[key].includes('[ENTER'))) return;

  const section = document.createElement('section');
  section.className = 'question-comments';
  section.innerHTML = `<button aria-expanded="false" aria-controls="comments-panel">Обсуждение</button>
    <div id="comments-panel" hidden><div role="status"></div><button hidden>Повторить загрузку</button></div>`;
  article.append(section);
  const [toggle, panel] = section.children;
  const [status, retry] = panel.children;
  commentsController = new AbortController();
  const {signal} = commentsController;
  let frame, timer;

  function resetFrame() {
    clearTimeout(timer);
    frame?.remove();
    frame = null;
  }
  function fail() {
    resetFrame();
    status.textContent = 'Не удалось загрузить обсуждение.';
    retry.hidden = false;
  }
  function load(anonymous = false) {
    if (frame || signal.aborted) return;
    if (location.protocol === 'file:') {
      status.textContent = 'Для обсуждения откройте тренажёр через HTTP или HTTPS.';
      return;
    }
    retry.hidden = true;
    status.textContent = 'Загружаем обсуждение…';
    // Match client.js specific mapping and login callback without reinstalling its listeners.
    const url = new URL(location.href);
    let session = url.searchParams.get('giscus') || '';
    url.searchParams.delete('giscus');
    url.hash = '';
    try {
      if (session) {
        localStorage.setItem('giscus-session', JSON.stringify(session));
        history.replaceState(history.state, '', url.href);
      } else session = JSON.parse(localStorage.getItem('giscus-session')) || '';
    } catch { /* Storage may be disabled. */ }
    const params = new URLSearchParams({
      repo: config.repo, repoId: config.repoId, category: config.category,
      categoryId: config.categoryId, term: question.id, strict: '0',
      origin: url.href, backLink: url.href, session: anonymous ? '' : session,
      theme: document.documentElement.dataset.theme, reactionsEnabled: '1', emitMetadata: '0',
      inputPosition: 'bottom', description: document.querySelector('meta[name="description"]')?.content || '',
    });
    frame = document.createElement('iframe');
    frame.title = 'Обсуждение вопроса';
    frame.allow = 'clipboard-write';
    frame.addEventListener('load', event => syncCommentsTheme(event.currentTarget), {once: true});
    frame.src = 'https://giscus.app/ru/widget?' + params;
    timer = setTimeout(fail, 20000);
    panel.append(frame);
  }

  signal.onabort = resetFrame;
  window.addEventListener('message', event => {
    if (!frame || event.origin !== 'https://giscus.app' || event.source !== frame.contentWindow) return;
    const message = event.data?.giscus;
    if (!message) return;
    const error = String(message.error || '');
    if (message.signOut || /Bad credentials|Invalid state value|State has expired/.test(error)) {
      try { localStorage.removeItem('giscus-session'); } catch {}
      if (new URL(frame.src).searchParams.get('session')) {
        resetFrame();
        load(true);
        return;
      }
    }
    if (error && !error.includes('Discussion not found')) return fail();
    if (Number(message.resizeHeight) > 0) {
      clearTimeout(timer);
      status.textContent = '';
      frame.style.height = Number(message.resizeHeight) + 'px';
    }
  }, {signal});
  retry.onclick = () => load();
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden && retry.hidden) load();
  };
}
function bindDrawerClose(drawer) {
  drawer.querySelector('.drawer-close').onclick = () => drawer.close();
  drawer.onclick = event => {
    if (event.target === drawer && event.clientX < drawer.getBoundingClientRect().left) drawer.close();
  };
}

function mobileStudy(article) {
  const top = root.querySelector('.study-top');
  const indicator = top.querySelector('span');
  let drawer = root.querySelector('.navigator-drawer');
  if (!drawer) {
    root.insertAdjacentHTML('beforeend', `
      <dialog class="setup-drawer navigator-drawer" aria-label="Вопросы тренировки">
        <div class="drawer-header"><strong>Вопросы тренировки</strong>
          <button class="drawer-close" aria-label="Закрыть">×</button></div>
        <nav class="question-navigator" aria-label="Вопросы"></nav>
      </dialog>`);
    drawer = root.querySelector('.navigator-drawer');
    bindDrawerClose(drawer);
    const trigger = document.createElement('button');
    trigger.className = 'position-button';
    trigger.setAttribute('aria-haspopup', 'dialog');
    indicator.replaceWith(trigger);
    trigger.append(indicator);
    trigger.onclick = () => {
      const nav = drawer.querySelector('nav');
      renderNavigator(nav);
      drawer.showModal();
      nav.scrollTop = 0;
    };
    root.querySelector('progress').onclick = () => trigger.click();
  }
  indicator.parentElement.setAttribute('aria-label', 'Открыть вопросы тренировки, ' + indicator.textContent);
  top.insertAdjacentHTML('beforeend', `
    <button class="more-actions" popovertarget="study-menu" aria-label="Ещё действия">•••</button>
    <div id="study-menu" popover></div>`);
  const menu = top.querySelector('#study-menu');
  const picker = document.querySelector('.topbar .theme-picker').cloneNode(true);
  picker.prepend('Тема');
  picker.querySelector('select').value = themePreference;
  menu.append(article.querySelector('.source-link'), picker);
  const toggle = article.querySelector('.question-comments > button');
  if (toggle) {
    const shortcut = document.createElement('button');
    shortcut.textContent = 'Обсуждение';
    shortcut.onclick = () => {
      menu.hidePopover();
      if (toggle.getAttribute('aria-expanded') === 'false') toggle.click();
      (root.querySelector('.question-title') || toggle).focus({preventScroll: true});
      toggle.scrollIntoView({block: 'start'});
    };
    menu.append(shortcut);
  }
  article.scrollTop = 0;
}

function addQuestionRating(question) {
  const mark = state.marks[question.id];
  const container = root.querySelector('.question-nav');
  container.insertAdjacentHTML('afterbegin', `<fieldset class="question-rating"><legend>Ваша оценка</legend><button title="Знаю (1)" data-mark="known" aria-pressed="${mark === 'known'}">Знаю</button><button title="Повторить (2)" data-mark="review" aria-pressed="${mark === 'review'}">Повторить</button></fieldset>`);
  container.querySelectorAll('[data-mark]').forEach(button => button.onclick = () => {
    if (state.marks[question.id] === button.dataset.mark) delete state.marks[question.id];
    else state.marks[question.id] = button.dataset.mark;
    state.session[question.id] = state.marks[question.id] || 'seen';
    container.querySelectorAll('[data-mark]').forEach(item =>
      item.setAttribute('aria-pressed', String(state.marks[question.id] === item.dataset.mark)));
    save(question.id);
    updateStatistics();
  });
}
function study() {
  if (root.querySelector('.question')?.dataset.questionId !== state.queue[state.position]) commentsController?.abort();
  const q = all.get(state.queue[state.position]);
  if (!q) { state.view = 'setup'; save(); render(); return; }
  if (q.question === undefined) {
    document.querySelectorAll('.panel-button').forEach(button => button.remove());
    root.innerHTML = '<p role="status">Загрузка вопросов…</p><button id="back-loading">К темам</button>';
    observeActionBar();
    document.querySelector('#back-loading').onclick = backToTopics;
    const stillCurrent = () => state.view === 'study' && state.queue[state.position] === q.id;
    loadTopic(topics.get(q.id.split(':')[0])).then(() => {
      if (stillCurrent()) study();
    }).catch(() => {
      if (!stillCurrent()) return;
      root.innerHTML = '<p role="status">Не удалось загрузить вопросы. Проверьте соединение.</p><button id="retry">Повторить</button><button id="back-loading">К темам</button>';
      observeActionBar();
      document.querySelector('#retry').onclick = study;
      document.querySelector('#back-loading').onclick = backToTopics;
    });
    return;
  }
  loadRenderResources();
  if (!state.session[q.id]) {
    state.session[q.id] = 'seen';
    save(q.id);
  }
  const revealed = state.revealed.includes(q.id);
  // Keep the fixed navigation in place while question content and scroll position change.
  if (!root.querySelector('.question')) {
    root.innerHTML = '<div class="study-top"><button class="text-button" id="back-setup" aria-label="К темам">← К темам</button><span></span></div><progress aria-label="Прогресс"></progress><article class="question"></article><nav class="question-nav" aria-label="Навигация по вопросам"><button id="prev" title="Назад (←)">← Назад</button><button class="primary" id="next" title="Далее (→)"></button></nav>';
    const top = root.querySelector('.study-top');
    top.insertAdjacentHTML('beforeend', `<button id="focus-mode" aria-pressed="${document.body.dataset.focusMode === 'true'}" aria-label="Режим концентрации" title="Режим концентрации (F / А)">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg>
    </button>`);
    top.querySelector('#focus-mode').onclick = toggleFocus;
    bindHelp(top);
  }
  if (catalog && !mobileLayout.matches && !root.querySelector('.workspace')) desktopStudy();
  root.querySelectorAll('.more-actions, #study-menu, .question-nav #reveal, .question-nav .question-rating')
    .forEach(el => el.remove());
  root.querySelector('.study-top span').textContent = `${state.position + 1} / ${state.queue.length}`;
  const progress = root.querySelector('progress');
  progress.max = state.queue.length;
  progress.value = state.position + 1;
  document.querySelector('#prev').disabled = state.position === 0;
  document.querySelector('#next').textContent = state.position === state.queue.length - 1 ? 'Завершить' : mobileLayout.matches ? 'Далее →' : 'Следующий →';
  const article = root.querySelector('.question');
  const previousQuestionId = article.dataset.questionId;
  const comments = previousQuestionId === q.id
    ? article.querySelector('.question-comments') : null;
  // Keep the live iframe connected across renders of the same question.
  for (const child of [...article.children]) if (child !== comments) child.remove();
  article.insertAdjacentHTML('afterbegin', `<p class="eyebrow">${escapeHtml(q.section)} / ${escapeHtml(q.topic)}</p><p class="group">${escapeHtml(q.group)}</p><div class="question-title" role="heading" aria-level="1" tabindex="-1">${q.question}</div>${q.answer ? `<div id="question-answer" class="answer" ${revealed ? '' : 'hidden'}>${revealed ? q.answer : ''}</div>` : '<p class="no-answer">Ответ пока не добавлен</p>'}<a class="source-link" href="../${q.id.split(':')[0]}" target="_blank" rel="noopener">Исходный материал ↗</a>`);
  article.dataset.questionId = q.id;
  if (!comments) addQuestionComments(article, q);
  renderMath(article);
  highlightCode(article);
  addCodeCopyButtons(article);
  if (revealed || !q.answer) {
    addQuestionRating(q);
  }
  if (q.answer) root.querySelector('#prev').insertAdjacentHTML('beforebegin', `<button class="reveal" id="reveal" title="Показать или скрыть ответ (Пробел)" aria-controls="question-answer" aria-expanded="${revealed}">${revealed ? 'Скрыть ответ' : 'Показать ответ'}</button>`);
  if (mobileLayout.matches) mobileStudy(article);
  else if (root.querySelector('.workspace')) {
    article.scrollTop = 0;
    updateStatistics();
  }
  document.querySelector('#back-setup').onclick = backToTopics;
  document.querySelector('#prev').onclick = () => { if (state.position) state.position--; showQuestion(); };
  document.querySelector('#next').onclick = () => {
    if (state.position + 1 < state.queue.length) state.position++;
    else {
      if (Object.keys(state.session).length < state.queue.length &&
          !window.confirm('Остались непросмотренные вопросы. Завершить тренировку и сохранить оценки?')) return;
      state.view = 'done';
    }
    showQuestion();
  };
  const reveal = document.querySelector('#reveal');
  if (reveal) reveal.onclick = () => {
    const showing = !state.revealed.includes(q.id);
    state.revealed = showing ? [...state.revealed, q.id] : state.revealed.filter(id => id !== q.id);
    save(q.id);
    reveal.textContent = showing ? 'Скрыть ответ' : 'Показать ответ';
    reveal.setAttribute('aria-expanded', String(showing));
    const answer = article.querySelector('#question-answer');
    answer.hidden = !showing;
    answer.innerHTML = showing ? q.answer : '';
    if (showing) {
      addQuestionRating(q);
      renderMath(answer);
      highlightCode(answer);
      addCodeCopyButtons(answer);
    } else root.querySelector('.question-rating')?.remove();
  };
  if (focusOnQuestion) {
    document.querySelector('.question-title').focus({preventScroll: true});
    focusOnQuestion = false;
  }
  observeActionBar();
}
function complete() {
  root.innerHTML = `<section class="completion"><p class="eyebrow">ПОДБОРКА ЗАВЕРШЕНА</p><h1 tabindex="-1">Хорошая работа.</h1><p>Вы дошли до конца подборки из ${state.queue.length} вопросов.</p><div><button class="primary" id="choose">Выбрать темы</button><button id="repeat">Повторить подборку</button></div></section>`;
  document.querySelector('#choose').onclick = () => { clearSession(); backToTopics(); };
  document.querySelector('#repeat').onclick = () => beginSession(state.queue);
  const review = state.queue.filter(id => state.marks[id] === 'review');
  if (review.length) {
    document.querySelector('.completion>div').insertAdjacentHTML('beforeend', `<button id="review-session">Повторить сложные (${review.length})</button>`);
    document.querySelector('#review-session').onclick = () => beginSession(review);
  }
  if (focusOnQuestion) {
    document.querySelector('.completion h1').focus({preventScroll: true});
    focusOnQuestion = false;
  }
}

function addPracticeTools() {
  const reviewCount = Object.values(state.marks).filter(mark => mark === 'review').length;
  document.querySelector('#only-answers').closest('label').insertAdjacentHTML('afterend', `<label class="answer-filter"><input id="only-review" type="checkbox" ${state.onlyReview ? 'checked' : ''}> Только «Повторить» (${reviewCount})</label>`);
  document.querySelector('#only-review').onchange = event => { state.onlyReview = event.target.checked; updateSelection(); save(); };
  document.querySelector('.settings').insertAdjacentHTML('beforeend', '<div class="progress-tools"><h3>Прогресс</h3><button id="export-progress">Экспорт</button><button id="import-progress">Импорт</button><input id="progress-file" type="file" accept="application/json,.json" hidden><p id="import-status" role="status" class="muted"></p></div>');
  document.querySelector('#export-progress').onclick = () => {
    const blob = new Blob([JSON.stringify({app: KEY, version: 1, state}, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'interview-progress.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const fileInput = document.querySelector('#progress-file');
  document.querySelector('#import-progress').onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('File too large');
      const imported = JSON.parse(await file.text());
      if (imported.app !== KEY || imported.version !== 1) throw new Error('Unknown format');
      const restored = restore(imported.state);
      if (!window.confirm('Заменить текущий прогресс данными из файла?')) return;
      revision = null;
      state = restored;
      const persisted = save();
      render();
      if (mobileLayout.matches) root.querySelector('#choose-settings')?.click();
      const status = document.querySelector('#import-status');
      if (status) status.textContent = persisted ? 'Прогресс импортирован' : 'Прогресс загружен только в эту вкладку';
    } catch (_) {
      document.querySelector('#import-status').textContent = 'Не удалось импортировать файл. Выберите JSON, созданный через экспорт прогресса.';
    } finally { fileInput.value = ''; }
  };
}

function sizePanels(layout) {
  cancelPanelDrag?.();
  if (!layout || !wideLayout.matches) return;
  const left = layout.querySelector('#left-panel');
  const right = layout.querySelector('#right-panel');
  const both = !left.hidden && !right.hidden;
  const available = both ? layout.clientWidth - 520 - 2 * parseFloat(getComputedStyle(layout).columnGap) : Infinity;
  const widths = {};
  // Keep the preferred widths intact when the window temporarily limits them.
  for (const side of ['left', 'right']) {
    const saved = panelWidths[side];
    const standard = side === 'left' ? Math.min(320, Math.max(280, innerWidth * .23))
      : Math.min(300, Math.max(260, innerWidth * .21));
    widths[side] = Number.isFinite(saved) ? Math.max(panelMin, Math.min(panelMax[side], saved)) : Math.round(standard);
  }
  widths.left = Math.min(widths.left, available - panelMin);
  widths.right = Math.min(widths.right, available - widths.left);
  for (const side of ['left', 'right']) {
    const handle = layout.querySelector('#resize-' + side);
    const other = side === 'left' ? 'right' : 'left';
    handle.hidden = (side === 'left' ? left : right).hidden;
    handle.setAttribute('aria-valuemax', Math.min(panelMax[side], available - widths[other]));
    setPanelWidth(layout, handle, side, widths[side]);
  }
}

function setPanelWidth(layout, handle, side, width) {
  layout.style.setProperty('--' + side + '-width', width + 'px');
  handle.setAttribute('aria-valuenow', width);
}

function mountSeparator(layout, panel, side, label) {
  const handle = document.createElement('div');
  handle.id = 'resize-' + side;
  handle.className = 'panel-separator';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-label', label);
  handle.setAttribute('aria-controls', panel.id);
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-valuemin', panelMin);
  panel.insertAdjacentElement(side === 'left' ? 'afterend' : 'beforebegin', handle);

  const direction = side === 'left' ? 1 : -1;
  const current = () => Number(handle.getAttribute('aria-valuenow'));
  const clamp = value => Math.max(panelMin, Math.min(Number(handle.getAttribute('aria-valuemax')), Math.round(value)));
  function saveWidth(width) {
    if (width === undefined) delete panelWidths[side];
    else panelWidths[side] = width;
    try { localStorage.setItem(widthKey, JSON.stringify(panelWidths)); } catch (_) {}
    sizePanels(layout);
  }
  handle.ondblclick = () => saveWidth();
  handle.onkeydown = event => {
    const step = direction * (event.shiftKey ? 40 : 10);
    const values = {ArrowLeft: current() - step, ArrowRight: current() + step, Home: panelMin, End: panelMax[side]};
    if (!Object.hasOwn(values, event.key)) return;
    event.preventDefault();
    const width = clamp(values[event.key]);
    if (width !== current()) saveWidth(width);
  };
  handle.onpointerdown = event => {
    if (!wideLayout.matches || cancelPanelDrag || !event.isPrimary || event.button !== 0) return;
    const start = current();
    const widthAt = e => clamp(start + direction * (e.clientX - event.clientX));
    let frame, pending;
    handle.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing-panels');
    handle.onpointermove = e => {
      if (e.pointerId !== event.pointerId) return;
      pending = widthAt(e);
      if (!frame) frame = requestAnimationFrame(() => {
        frame = null;
        if (current() !== pending) setPanelWidth(layout, handle, side, pending);
      });
    };
    function finish(width) {
      cancelAnimationFrame(frame);
      cancelPanelDrag = handle.onpointermove = handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = null;
      document.body.classList.remove('resizing-panels');
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      if (width !== start) saveWidth(width);
      else setPanelWidth(layout, handle, side, start);
    }
    cancelPanelDrag = () => finish(start);
    handle.onpointerup = e => { if (e.pointerId === event.pointerId) finish(widthAt(e)); };
    handle.onpointercancel = handle.onlostpointercapture = e => {
      if (e.pointerId === event.pointerId) finish(start);
    };
  };
}

// The secondary panel floats on tablets. Opening it never changes the docked preference.
function syncPanels() {
  const layout = root.querySelector('.workspace');
  if (!layout || mobileLayout.matches) return;
  const study = state.view === 'study';
  for (const side of ['left', 'right']) {
    const panel = layout.querySelector('#' + side + '-panel');
    const floating = !wideLayout.matches && side === (study ? 'left' : 'right');
    const open = floating ? overlayOpen : study && side === 'left' ? studyLibraryOpen :
      panelPreferences[state.view + side] !== false;
    panel.hidden = !open;
    panel.inert = overlayOpen && !floating;
    panel.classList.toggle('floating', floating);
    document.querySelector('#toggle-' + side).setAttribute('aria-expanded', String(open));
  }
  layout.querySelector('.panel-shade').hidden = !overlayOpen;
  layout.querySelector('.work-center').inert = overlayOpen;
  sizePanels(layout);
}
function closeOverlay() {
  overlayOpen = false;
  syncPanels();
  document.querySelector(state.view === 'study' ? '#toggle-left' : '#toggle-right')?.focus();
}
function mountPanels(layout, center, right) {
  const left = layout.querySelector('.library');
  layout.classList.add('workspace');
  center.className = 'work-center';
  left.after(center);
  layout.insertAdjacentHTML('beforeend', '<div class="panel-shade" hidden></div>');
  layout.querySelector('.panel-shade').onclick = closeOverlay;
  document.querySelectorAll('.panel-button').forEach(button => button.remove());
  for (const [side, panel, label] of [['left', left, 'Темы'], ['right', right, state.view === 'study' ? 'Прогресс' : 'Настройки']]) {
    panel.classList.add('side-panel');
    panel.id = side + '-panel';
    mountSeparator(layout, panel, side, label);
    const button = document.createElement('button');
    button.className = 'panel-button';
    button.id = 'toggle-' + side;
    button.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M${side === 'left' ? 9 : 15} 4v16"/></svg>${label}`;
    button.setAttribute('aria-controls', panel.id);
    document.querySelector('.topbar nav').before(button);
    button.onclick = () => {
      const open = panel.hidden;
      if (panel.classList.contains('floating')) overlayOpen = open;
      else if (side === 'left' && state.view === 'study') studyLibraryOpen = open;
      else {
        panelPreferences[state.view + side] = open;
        try { localStorage.setItem(panelKey, JSON.stringify(panelPreferences)); } catch (_) {}
      }
      syncPanels();
      if (overlayOpen) panel.querySelector('input, button:not([hidden])')?.focus();
    };
  }
  syncPanels();
}
function desktopSetup() {
  const layout = root.querySelector('.setup-layout');
  const center = document.createElement('section');
  center.append(root.querySelector('.page-heading'), root.querySelector('.library-intro'));
  center.querySelector('.total').prepend(center.querySelector('.desktop-heading'));
  center.querySelector('.library-heading').textContent = 'Моя подборка';
  layout.querySelector('.library').prepend(center.querySelector('.total'));
  center.append(layout.querySelector('.selection-count'));
  center.insertAdjacentHTML('beforeend', selectionSummary());
  mountPanels(layout, center, layout.querySelector('.settings'));
  for (const [id, side] of [['topics', 'left'], ['settings', 'right']]) {
    center.querySelector('#choose-' + id).onclick = () => {
      const panel = layout.querySelector('#' + side + '-panel');
      if (panel.hidden) document.querySelector('#toggle-' + side).click();
      panel.querySelector('input:not([type=hidden])').focus();
    };
  }
}
function desktopStudy() {
  const center = document.createElement('section');
  center.append(...root.querySelectorAll('.study-top, .question, .question-nav'));
  const progress = root.querySelector('progress');
  root.innerHTML = `<div class="study-layout">${libraryMarkup()}
    <aside class="session"><h2>Тренировка</h2><p class="position"></p>
      <nav class="question-navigator" aria-label="Вопросы текущей тренировки"></nav>
      <h3>Оценки в подборке за всё время</h3><dl></dl>
    </aside></div>`;
  const right = root.querySelector('.session');
  right.querySelector('.position').after(progress);
  root.querySelector('.library').insertAdjacentHTML('afterbegin', '<h2>Темы для следующей тренировки</h2>');
  mountPanels(root.querySelector('.study-layout'), center, right);
  if (document.body.dataset.focusMode === 'true') placeProgress();
  bindLibrary();
  updateSelection();
}
function updateStatistics() {
  const session = root.querySelector('.session');
  if (!session) return;
  renderNavigator(session.querySelector('.question-navigator'));
  const counts = {known: 0, review: 0, unmarked: 0};
  for (const id of state.queue) counts[state.marks[id] || 'unmarked']++;
  session.querySelector('.position').textContent = `Вопрос ${state.position + 1} из ${state.queue.length}`;
  session.querySelector('dl').innerHTML = `
    <dt>Знаю</dt><dd>${counts.known}</dd>
    <dt>Повторить</dt><dd>${counts.review}</dd>
    <dt>Без оценки</dt><dd>${counts.unmarked}</dd>`;
}

function navigatorPage(filter, page) {
  const size = 50;
  const counts = {all: state.queue.length, known: 0, review: 0, seen: 0, unseen: 0, unmarked: 0};
  const indices = [];
  let current = -1;
  state.queue.forEach((id, index) => {
    const status = state.session[id] || 'unseen';
    counts[status]++;
    const unmarked = status === 'seen' || status === 'unseen';
    if (unmarked) counts.unmarked++;
    if (filter === 'all' || filter === status || (filter === 'unmarked' && unmarked)) {
      if (index === state.position) current = indices.length;
      indices.push(index);
    }
  });
  const pages = Math.ceil(indices.length / size);
  const automatic = Math.max(0, Math.floor(current / size));
  page = Math.max(0, Math.min(page ?? automatic, pages - 1));
  return {counts, page, pages, indices: indices.slice(page * size, (page + 1) * size)};
}

function renderNavigator(nav, filter = nav.dataset.filter || 'all', requestedPage) {
  const current = state.session[state.queue[state.position]];
  if (nav.dataset.position !== String(state.position) &&
      ((filter === 'review' && current !== 'review') || (filter === 'unmarked' && current !== 'seen'))) {
    filter = 'all';
  }
  nav.dataset.position = state.position;
  const {counts, page, pages, indices} = navigatorPage(filter, requestedPage);
  const labels = {known: 'Знаю', review: 'Повторить', seen: 'Просмотрен без оценки', unseen: 'Не просмотрен'};
  const filters = {all: 'Все', review: 'Повторить', unmarked: 'Без оценки'};
  // For an unfiltered page the indices stay fixed as ratings and position change.
  if (filter === 'all' && nav.dataset.filter === filter && nav.dataset.page === String(page) &&
      nav.dataset.total === String(state.queue.length)) {
    for (const [key, count] of Object.entries(counts)) {
      nav.querySelectorAll(`.nav-legend .${key} b, button[data-filter="${key}"] b`).forEach(node => {
        if (node.textContent !== String(count)) node.textContent = count;
      });
    }
    for (const button of nav.querySelectorAll('[data-index]')) {
      const index = Number(button.dataset.index);
      const status = state.session[state.queue[index]] || 'unseen';
      if (button.className !== status) {
        button.className = status;
        button.title = `Вопрос ${index + 1}, ${labels[status]}`;
        button.setAttribute('aria-label', button.title);
      }
      if (index === state.position) button.setAttribute('aria-current', 'step');
      else if (button.hasAttribute('aria-current')) button.removeAttribute('aria-current');
    }
    return;
  }
  nav.dataset.page = page;
  nav.dataset.total = state.queue.length;
  nav.dataset.filter = filter;
  nav.innerHTML = `
    <div class="nav-legend">${Object.entries(labels).map(([key, label]) =>
      `<div class="${key}">${label} <b>${counts[key]}</b></div>`).join('')}</div>
    <div class="nav-filters">${Object.entries(filters).map(([key, label]) =>
      `<button data-filter="${key}" aria-pressed="${filter === key}">${label} <b>${counts[key]}</b></button>`).join('')}</div>
    ${pages > 1 ? `<div class="nav-pages">
      <button data-step="-1" aria-label="Предыдущая страница" ${page === 0 ? 'disabled' : ''}>←</button>
      <span role="status">${page + 1} из ${pages}</span>
      <button data-step="1" aria-label="Следующая страница" ${page === pages - 1 ? 'disabled' : ''}>→</button>
    </div>` : ''}
    <div class="nav-grid">${indices.map(index => {
      const status = state.session[state.queue[index]] || 'unseen';
      const label = `Вопрос ${index + 1}, ${labels[status]}`;
      return `<button data-index="${index}" class="${status}" aria-label="${label}" title="${label}"
        ${index === state.position ? 'aria-current="step"' : ''}>${index + 1}</button>`;
    }).join('')}</div>
    ${pages ? '' : '<p role="status">Нет вопросов по этому фильтру</p>'}`;
  nav.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const {index, step, filter: selected} = button.dataset;
    if (index !== undefined) {
      nav.closest('dialog')?.close();
      state.position = Number(index);
      showQuestion();
    } else {
      renderNavigator(nav, selected || filter, step ? page + Number(step) : undefined);
      const target = nav.querySelector(step ? `[data-step="${step}"]:enabled` : `button[data-filter="${selected}"]`);
      (target || nav.querySelector('[data-step]:enabled'))?.focus({preventScroll: true});
    }
  };
}
