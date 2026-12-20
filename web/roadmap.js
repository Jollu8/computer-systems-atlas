(() => {
  'use strict';
  if (!window.cytoscape || !window.dagre) return;

  // Numbers refer to the reading table. Topic keys remain independent of labels.
  const topics = [
    [
      ['cpp', 'C и C++', [1, 2, 3, 7]],
      ['systems', 'Память и Linux', [4, 5, 6, 8]],
      ['tcp', 'Сети и TCP/IP', [9, 10]],
      ['capture', 'Анализ трафика', [11, 12, 13]]
    ], [
      ['threads', 'Многопоточность', [14, 21, 22]],
      ['performance', 'Производительность', [15, 16, 17]],
      ['debug', 'Ядро и отладка', [18, 19, 20]],
      ['packets', 'Обработка пакетов', [23, 24, 25, 26]]
    ], [
      ['kernel', 'Наблюдаемость Linux', [27, 28]],
      ['storage', 'Хранение данных', [30, 31]],
      ['replication', 'Репликация и сбои', [29, 32, 33]]
    ], [
      ['radio', 'LTE и 5G NR', [34, 35, 36]],
      ['protocols', 'Анализ протоколов', [37]],
      ['cpu', 'Архитектура CPU', [38, 39]]
    ], [
      ['design', 'Проектирование систем', [40, 41, 42]],
      ['quality', 'Качество кода', [43, 44]]
    ]
  ];
  const main = document.querySelector('.learning-page');
  const headings = [...main.querySelectorAll('h2')].filter(h => /^Этап \d/.test(h.textContent));
  const projects = main.querySelector('#сквозной-проект + p + table tbody');
  if (headings.length !== topics.length || projects?.rows.length !== topics.length) return;

  const nodes = new Map();
  const edges = [];
  const connect = (source, target, required = true) => edges.push({source, target, required});
  const stages = headings.map((heading, i) => {
    const number = i + 1;
    const intro = heading.nextElementSibling;
    const table = intro.nextElementSibling;
    const paragraphs = [];
    for (let p = table.nextElementSibling; p && p.tagName !== 'H2'; p = p.nextElementSibling) {
      paragraphs.push(p);
    }
    const stage = {number, heading, intro, title: heading.textContent, paragraphs, items: []};
    function add(id, type, title, books, row) {
      const item = {id, type, title, stage, books, row};
      nodes.set(id, item);
      stage.items.push(item);
      return item;
    }
    const rows = new Map([...table.tBodies[0].rows].map(row => [+row.cells[0].textContent, row]));
    const allBooks = [];
    const project = 'project-' + number;
    for (const [key, title, ids] of topics[i]) {
      const skill = 'skill-' + key;
      const books = [];
      for (const id of ids) {
        const row = rows.get(id);
        if (!row) continue;
        const book = add('book-' + id, 'book', row.cells[1].textContent, [], row);
        book.number = id;
        book.depth = row.cells[2].textContent.trim();
        books.push(book);
        connect(book.id, skill, book.depth === 'Глубоко');
      }
      allBooks.push(...books);
      const topic = add(skill, 'skill', title, books);
      for (const book of books) book.topic = topic;
      connect(skill, project);
    }
    add(project, 'project', projects.rows[i].cells[1].textContent, allBooks, projects.rows[i]);
    if (i) connect('project-' + i, project);
    return stage;
  });

  const types = {book: 'Книга', skill: 'Навык', project: 'Проект'};
  const statuses = {pending: 'Не начато', learning: 'В процессе', completed: 'Завершено'};
  const storageKey = 'atlas.roadmap.v1';
  const options = obj => Object.entries(obj).map(([v, label]) =>
    '<option value="' + v + '">' + label + '</option>').join('');
  const ui = document.createElement('section');
  ui.id = 'tree';
  ui.innerHTML = `
    <header id="mapBar">
      <div class="compactBar">
        <h1><button id="titleToggle" aria-controls="mapTools" aria-expanded="false">Маршрут</button></h1>
        <button id="progressToggle" aria-controls="guide" aria-expanded="false" title="Статистика и рекомендации"></button>
        <input id="query" type="search" placeholder="Поиск" aria-label="Поиск по маршруту" aria-controls="results">
        <button id="menuToggle" aria-label="Меню" aria-controls="mapTools" aria-expanded="false">☰</button>
        <button id="enterFocus" aria-label="Режим фокуса" title="Режим фокуса (F)">⛶</button>
        <button id="pin" aria-label="Закрепить панель" aria-pressed="false">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M7 3h10M9 3l-1 8-3 3v1h14v-1l-3-3-1-8M12 15v7"/>
          </svg>
        </button>
      </div>
      <div id="mapTools" inert>
        <div class="tools">
          <div class="switch"><button id="graphMode">Граф</button><button id="listMode">Список</button></div>
          <button aria-controls="guide" aria-expanded="false">Прогресс и рекомендации</button>
          <button aria-controls="legend" aria-expanded="false">Легенда</button>
          <button aria-controls="settings" aria-expanded="false">Настройки</button>
          <div class="zoom"><button id="minus" aria-label="Отдалить">−</button><button id="plus" aria-label="Приблизить">+</button><button id="fit">Вписать всё</button></div>
        </div>
        <div class="stages" aria-label="Этапы"></div>
        <div id="searchPanel" class="popup" hidden></div>
        <section id="guide" class="guide popup" hidden aria-labelledby="nextTitle">
          <div class="totals"><strong id="overall"></strong><span id="counts"></span>
            <small>В расчёт входят навыки, проекты и книги с пометкой «Глубоко».</small>
          </div>
          <div id="current"></div>
          <div id="checkpoint"></div>
          <h2 id="nextTitle">Что изучать дальше?</h2>
          <div id="suggestions" aria-live="polite"></div>
        </section>
        <div id="legend" class="legend popup" hidden>
          <span class="book">Книга</span><span class="skill">Навык</span><span class="project">Проект</span>
          <span class="ready">Доступно</span><span class="missing">Не хватает для выбранной темы</span>
          <span class="solid">Обязательная связь</span><span class="dashed">Рекомендуемая</span>
          <div class="panHint">Перетаскивайте карту для обзора веток и проектов</div>
        </div>
        <div id="settings" class="popup" hidden>
          <div class="tools">
            <select id="kind" aria-label="Тип узла"><option value="">Все типы</option>${options(types)}</select>
            <select id="state" aria-label="Статус"><option value="">Все статусы</option>${options(statuses)}</select>
            <button id="save">Экспорт</button><button id="load">Импорт</button>
            <input type="file" id="file" accept=".json,application/json" hidden>
          </div>
        </div>
      </div>
      <div id="notice" role="status"></div>
    </header>
    <div id="graphView">
      <div id="map" aria-label="Граф маршрута"></div>
      <button id="exitFocus" aria-label="Выйти из режима фокуса" title="Выйти из режима фокуса (Esc)" inert>⛶</button>
    </div>
    <div id="results" aria-live="polite"></div>
    <dialog aria-labelledby="nodeTitle">
      <button id="close" aria-label="Закрыть">×</button>
      <small id="meta"></small><h2 id="nodeTitle"></h2>
      <label>Статус <select id="status">${options(statuses)}</select></label>
      <div id="details"></div>
    </dialog>`;
  const $ = selector => ui.querySelector(selector);
  const article = document.createElement('article');
  const intro = main.querySelector('h1 + p');
  const nav = intro.nextElementSibling;
  while (nav.nextElementSibling) article.append(nav.nextElementSibling);
  article.prepend(intro);
  const heading = main.querySelector('h1');
  $('#titleToggle').title = heading.textContent;
  $('h1').id = heading.id;
  heading.remove();
  const home = main.querySelector('a');
  $('#settings').append(home.cloneNode(true), nav);
  home.title = 'Вернуться в Computer Systems Atlas';
  home.setAttribute('aria-label', home.title);
  home.innerHTML = '←<span> Атлас</span>';
  $('.compactBar').prepend(home);
  main.append(ui, article);
  document.documentElement.dataset.theme = 'dark';
  main.classList.add('roadmap');
  const bar = $('#mapBar');
  const drawer = $('#mapTools');
  const pinKey = 'atlas.roadmap.pinned';
  const dialog = $('dialog');
  let pinned = false;
  let transient = false;
  let popup = null;
  try { pinned = localStorage.getItem(pinKey) === '1'; } catch {}
  function showPanel(open, panel = null, hover = false) {
    if (bar.inert) return;
    transient = hover;
    popup = open ? panel : null;
    drawer.inert = !open;
    bar.classList.toggle('expanded', open);
    for (const el of bar.querySelectorAll('.popup')) el.hidden = el !== popup;
    for (const button of bar.querySelectorAll('button[aria-controls]')) {
      const id = button.getAttribute('aria-controls');
      button.setAttribute('aria-expanded', id === drawer.id ? open : popup?.id === id);
    }
    main.classList.toggle('pinned', pinned);
    $('#pin').setAttribute('aria-pressed', pinned);
    $('#pin').title = pinned ? 'Открепить панель' : 'Закрепить панель';
    drawer.scrollTop = popup ? Math.min(popup.offsetTop, drawer.scrollHeight - drawer.clientHeight) : 0;
  }
  // Reserve space only for pinned controls in the scrolling article.
  function measureTools() {
    const stages = $('.stages');
    main.style.setProperty('--tools-height', stages.offsetTop + stages.offsetHeight + 10 + 'px');
  }
  new ResizeObserver(measureTools).observe(drawer);
  function dismiss() {
    if (bar.contains(document.activeElement)) document.activeElement.blur();
    showPanel(pinned);
  }
  showPanel(pinned);
  $('#pin').onclick = () => {
    pinned = !pinned;
    showPanel(pinned);
    try { localStorage.setItem(pinKey, pinned ? '1' : '0'); }
    catch { notice('Не удалось сохранить закрепление панели.'); }
  };
  for (const button of bar.querySelectorAll('button[aria-controls]')) {
    button.onclick = event => {
      const target = $('#' + button.getAttribute('aria-controls'));
      if (target === drawer) {
        showPanel(pinned || drawer.inert || transient);
      } else {
        showPanel(true, popup === target ? null : target);
        if (!event.detail && popup) popup.querySelector('button,select,a')?.focus();
      }
    };
  }
  bar.onpointerenter = event => {
    if (event.pointerType === 'mouse' && drawer.inert && !event.buttons) showPanel(true, null, true);
  };
  bar.onpointerleave = () => {
    if (transient && !bar.contains(document.activeElement)) showPanel(false);
  };
  bar.onfocusin = event => {
    if (event.target === $('#query') && matches && !list) showPanel(true, $('#searchPanel'));
    else if (drawer.contains(event.target)) transient = false;
  };
  $('#query').onkeydown = event => {
    if (event.key === 'ArrowDown' && popup === $('#searchPanel')) {
      event.preventDefault();
      $('#results .item')?.focus();
    }
  };
  bar.onfocusout = event => {
    if (event.relatedTarget && !bar.contains(event.relatedTarget) && !dialog.open) showPanel(pinned);
  };
  const exitFocus = $('#exitFocus');
  function setFocusMode(enabled) {
    bar.inert = enabled;
    exitFocus.inert = !enabled;
    if (!dialog.open) (enabled ? exitFocus : $('#enterFocus')).focus({preventScroll:true});
  }
  $('#enterFocus').onclick = () => setFocusMode(true);
  exitFocus.onclick = () => setFocusMode(false);
  document.addEventListener('keydown', event => {
    const toggle = event.code === 'KeyF' || event.key.toLowerCase() === 'f';
    if (!list && (toggle || (bar.inert && event.key === 'Escape'))) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
          event.target.isContentEditable || event.target.matches?.('input, textarea, select')) return;
      event.preventDefault();
      if (!event.repeat) setFocusMode(!bar.inert);
      return;
    }
    if (event.key !== 'Escape' || dialog.open || drawer.inert) return;
    event.preventDefault();
    $('#menuToggle').focus({preventScroll:true});
    showPanel(pinned);
  });
  for (const type of ['pointerdown', 'wheel']) {
    main.addEventListener(type, event => {
      if (bar.inert || bar.contains(event.target) || dialog.contains(event.target)) return;
      if (popup || (!pinned && !drawer.inert) || bar.contains(document.activeElement)) dismiss();
    }, {capture:true, passive:true});
  }
  let noticeTimer;
  function notice(message) {
    $('#notice').textContent = message;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('#notice').textContent = ''; }, 6000);
  }
  let progress = {};
  function validate(data) {
    if (data?.version !== 1 || !data.statuses || typeof data.statuses !== 'object' ||
        Array.isArray(data.statuses) || !Object.keys(data.statuses).length ||
        !Object.entries(data.statuses).every(([id, s]) => nodes.has(id) &&
          typeof s === 'string' && Object.hasOwn(statuses, s))) throw Error('Invalid progress');
    return data.statuses;
  }
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) progress = validate(JSON.parse(saved));
  } catch { notice('Не удалось прочитать локальный прогресс.'); }
  const status = n => progress[n.id] || 'pending';
  const serialize = () => JSON.stringify({version: 1, statuses:
    Object.fromEntries([...nodes.values()].map(n => [n.id, status(n)]))}, null, 2);
  function persist() {
    try { localStorage.setItem(storageKey, serialize()); }
    catch { notice('Хранилище недоступно. Сохраните прогресс через экспорт.'); }
  }
  $('#save').onclick = () => {
    const a = document.createElement('a');
    a.download = 'atlas-roadmap.json';
    a.href = URL.createObjectURL(new Blob([serialize()], {type: 'application/json'}));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#load').onclick = () => $('#file').click();
  $('#file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    let imported;
    try { imported = validate(JSON.parse(await file.text())); }
    catch { notice('Не удалось импортировать файл. Проверьте формат JSON и статусы.'); return; }
    if (!confirm('Обновить статусы из файла?')) return;
    Object.assign(progress, imported);
    notice('Прогресс импортирован.');
    persist();
    refresh();
    filter();
  };

  // Lay out each stage separately so cross-stage links do not reorder the branches.
  const elements = [];
  let top = 0;
  for (const stage of stages) {
    const graph = new dagre.graphlib.Graph().setGraph({rankdir: 'LR', nodesep: 10, ranksep: 102});
    graph.setDefaultEdgeLabel(() => ({}));
    stage.id = 'stage-' + stage.number;
    elements.push({data: {id: stage.id, label: stage.title}});
    for (const n of stage.items) {
      graph.setNode(n.id, {width: n.type === 'book' ? 350 : 226, height: {book: 50, skill: 66, project: 116}[n.type]});
    }
    for (const e of edges) {
      if (graph.hasNode(e.source) && graph.hasNode(e.target)) graph.setEdge(e.source, e.target);
    }
    dagre.layout(graph);
    for (const n of stage.items) {
      const {x, y, width, height} = graph.node(n.id);
      elements.push({data: {id: n.id, parent: stage.id, width, height}, classes: n.type,
        position: {x, y: y + top}});
    }
    top += graph.graph().height + 130;
  }
  edges.forEach(e => elements.push({data: e, classes: e.required ? 'required' : 'recommended'}));
  const cy = cytoscape({
    container: $('#map'), elements, layout: {name: 'preset', fit: false},
    minZoom: 0.025, maxZoom: 2.5, autoungrabify: true, autounselectify: true,
    style: [
      {selector: 'node', style: {
        shape: 'round-rectangle', label: 'data(label)', 'font-family': 'system-ui',
        'font-size': 16, color: '#e6edf3', 'text-valign': 'center', 'text-wrap': 'wrap',
        'border-width': 1.5, 'text-max-width': 206
      }},
      {selector: ':child', style: {width: 'data(width)', height: 'data(height)'}},
      {selector: ':parent', style: {
        'background-color': '#101720', 'border-color': '#30363d', padding: 22,
        'text-valign': 'top', 'text-margin-y': -10, 'text-wrap': 'none',
        'font-size': 20, 'font-weight': 600
      }},
      {selector: '.book', style: {'background-color': '#11243b', 'border-color': '#4493f8', 'text-max-width': 332}},
      {selector: '.skill', style: {'background-color': '#261d3c', 'border-color': '#bc8cff'}},
      {selector: '.project', style: {'background-color': '#102c24', 'border-color': '#3fb950', 'font-weight': 600}},
      {selector: '.learning', style: {'border-color': '#e3b341', 'border-width': 3}},
      {selector: '.completed', style: {color: '#7ee787', 'border-width': 3}},
      {selector: 'edge', style: {
        'curve-style': 'bezier', width: 2, 'target-arrow-shape': 'triangle',
        'line-color': '#8594a7', 'target-arrow-color': '#8594a7', 'arrow-scale': 1.3
      }},
      {selector: '.recommended', style: {'line-style': 'dashed', 'line-dash-pattern': [6, 5]}},
      {selector: 'node.ready', style: {'underlay-color': '#45d5ca', 'underlay-opacity': 0.6, 'underlay-padding': 3}},
      {selector: '.dim', style: {opacity: 0.14}},
      {selector: 'edge.hot', style: {width: 3, 'line-color': '#58a6ff', 'target-arrow-color': '#58a6ff'}},
      {selector: 'node.missing', style: {'border-color': '#ff907e', 'border-width': 4,
        'underlay-color': '#ff907e', 'underlay-opacity': 0.6, 'underlay-padding': 3}},
      {selector: 'node.hot', style: {'border-color': '#fff', 'border-width': 4}}
    ]
  });
  const results = $('#results');
  let list = false;
  let active = stages[0];
  let selected;
  let matches = null;
  const byId = id => cy.getElementById(id);
  const button = (text, action) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.onclick = action;
    return b;
  };
  function nodeButton(n) {
    const b = button('', () => openNode(n));
    b.className = 'item ' + n.type;
    b.dataset.id = n.id;
    b.textContent = n.title + ' · ' + statuses[status(n)];
    return b;
  }
  for (const stage of stages) {
    const tab = button('', () => {
      dismiss();
      active = stage;
      $('#query').value = $('#kind').value = $('#state').value = '';
      filter();
      if (list) stage.heading.scrollIntoView();
      else if (window.innerWidth <= 900) $('#graphView').scrollIntoView({block: 'nearest'});
    });
    tab.innerHTML = '<small></small><strong></strong><progress></progress>';
    tab.querySelector('strong').textContent = stage.title.replace(/^Этап \d+\. /, '');
    $('.stages').append(tab);
    stage.tab = tab;
    const links = document.createElement('div');
    links.className = 'items';
    stage.heading.after(links);
    for (const n of stage.items) {
      n.link = nodeButton(n);
      if (n.type === 'book') {
        n.link.classList.add('compact');
        n.row.cells[1].append(n.link);
      } else links.append(n.link);
    }
  }
  const pen = document.createElement('canvas').getContext('2d');
  pen.font = '16px system-ui';
  function label(n) {
    const prefix = {pending: '', learning: '◐  ', completed: '✓  '}[status(n)];
    if (n.type !== 'book') return prefix + n.title;
    const lines = [prefix + n.row.cells[0].textContent + '  '];
    for (const word of n.title.split(/\s+/)) {
      let line = lines.at(-1);
      if (pen.measureText(line + ' ' + word).width > 322) {
        if (lines.length === 2) {
          while (pen.measureText(line + '…').width > 322) line = line.slice(0, -1);
          lines[1] = line + '…';
          break;
        }
        lines.push(word);
      } else lines[lines.length - 1] = line + ' ' + word;
    }
    return lines.join('\n');
  }
  const all = [...nodes.values()];
  const completed = n => status(n) === 'completed';
  const required = n => !n.depth || n.depth === 'Глубоко';
  const percent = (done, total) => Math.round(100 * done / total) + '%';
  for (const n of all) {
    n.dependencies = edges.filter(e => e.required && e.target === n.id).map(e => nodes.get(e.source));
    n.next = edges.filter(e => e.required && e.source === n.id).map(e => nodes.get(e.target));
  }

  function focusTopic(n) {
    active = n.stage;
    $('#query').value = $('#kind').value = $('#state').value = '';
    mode(false);
    const node = byId(n.id);
    cy.zoom(Math.min(1.1, (cy.width() - 32) / node.width()));
    cy.center(node);
    highlight(node);
    $('#map').scrollIntoView({block: 'center'});
  }

  function updateGuide() {
    const core = all.filter(required);
    const skills = all.filter(n => n.type === 'skill');
    const milestones = all.filter(n => n.type === 'project');
    const done = core.filter(completed).length;
    const count = items => items.filter(completed).length + '/' + items.length;
    $('#progressToggle').textContent = percent(done, core.length);
    $('#overall').textContent = 'Пройдено ' + percent(done, core.length);
    $('#counts').textContent = 'Навыки ' + count(skills) + ' · Проекты ' + count(milestones);

    const candidates = all.filter(n => n.ready);
    for (const n of candidates) {
      n.unlocks = n.next.filter(target => !completed(target) && target.missing.length === 1);
    }
    const learning = n => status(n) === 'learning';
    const depth = n => ({'Выборочно': 1, 'По задаче': 2}[n.depth] || 0);
    candidates.sort((a, b) => learning(b) - learning(a) ||
      required(b) - required(a) || (b.stage.number === 1) - (a.stage.number === 1) ||
      b.unlocks.length - a.unlocks.length || a.stage.number - b.stage.number || depth(a) - depth(b) ||
      (a.number || 0) - (b.number || 0));

    const current = candidates.find(learning) || all.find(learning);
    $('#current').replaceChildren('Сейчас в работе · ', current ?
      button(current.title, () => focusTopic(current)) : 'Нет начатых тем');
    const project = milestones.find(n => !completed(n));
    $('#checkpoint').replaceChildren('Ближайшая проверка · ');
    if (project) {
      $('#checkpoint').append(button(project.title, () => focusTopic(project)), ' — ', project.row.cells[2].textContent);
    } else $('#checkpoint').append('Все проекты завершены');

    const suggestions = $('#suggestions');
    suggestions.replaceChildren();
    for (const n of candidates.slice(0, 3)) {
      const card = button('', () => focusTopic(n));
      card.dataset.id = n.id;
      const meta = document.createElement('small');
      meta.textContent = 'Этап ' + n.stage.number + ' · ' + (n.depth || types[n.type]);
      const title = document.createElement('strong');
      title.textContent = n.title;
      const reason = document.createElement('span');
      if (learning(n)) reason.textContent = 'Продолжите начатую тему';
      else if (n.unlocks.length) reason.textContent = 'Откроет тему «' + n.unlocks[0].title + '»';
      else if (n.type === 'book') reason.textContent = (required(n) ? 'Нужна для навыка «' : 'Дополнит навык «') +
        n.topic.title + '»';
      else reason.textContent = n.dependencies.length ? 'Все обязательные шаги пройдены' : 'Можно начать без подготовки';
      card.append(meta, title, reason);
      suggestions.append(card);
    }
    if (!candidates.length) suggestions.append('Все темы пройдены.');
  }

  function refresh() {
    for (const n of all) {
      n.missing = n.dependencies.filter(dep => !completed(dep));
      n.ready = !completed(n) && !n.missing.length;
    }
    updateGuide();
    cy.batch(() => {
      for (const stage of stages) {
        const core = stage.items.filter(required);
        const done = core.filter(completed).length;
        stage.tab.querySelector('small').textContent = 'Этап ' + stage.number + ' · ' +
          done + '/' + core.length + ' · ' + percent(done, core.length);
        const bar = stage.tab.querySelector('progress');
        bar.max = core.length;
        bar.value = done;
        for (const n of stage.items) {
          byId(n.id).data('label', label(n)).classes(n.type + ' ' + status(n)).toggleClass('ready', n.ready);
          n.link.textContent = (n.type === 'book' ? '' : n.title + ' · ') + statuses[status(n)];
          n.link.setAttribute('aria-label', n.title + ' · ' + statuses[status(n)]);
        }
      }
    });
  }
  function fit() {
    if (list || matches?.length === 0) return;
    cy.resize();
    const focus = matches ? cy.collection(matches.map(n => byId(n.id)[0])) :
      active ? byId(active.id).union(byId(active.id).children()) : cy.elements();
    cy.fit(focus, 44);
    // On phones open at the first branch, with readable labels and room to pan.
    if (!matches && active && cy.width() < 740 && cy.zoom() < 0.65) {
      const first = byId(active.id).children().sort((a, b) => a.position('y') - b.position('y'))[0];
      const scale = Math.min(0.78, (cy.width() - 24) / first.width());
      cy.zoom(scale);
      cy.pan({x: 12, y: 70 - (first.position('y') - first.height()/2) * scale});
    }
    if (cy.zoom() > 1.2) { cy.zoom(1.2); cy.center(focus); }
  }
  function highlight(node) {
    cy.batch(() => {
      cy.elements().removeClass('dim hot missing');
      const items = cy.elements(':child, edge');
      if (node) {
        const path = node.predecessors().union(node.neighborhood()).union(node);
        items.difference(path).addClass('dim');
        path.edges().union(node).addClass('hot');
        for (const dep of nodes.get(node.id()).missing) byId(dep.id).addClass('missing');
      } else if (matches) {
        const visible = cy.collection(matches.map(n => byId(n.id)[0]));
        items.difference(visible.union(visible.edgesWith(visible))).addClass('dim');
      }
    });
  }
  function filter() {
    const q = $('#query').value.trim().toLowerCase();
    const type = $('#kind').value;
    const state = $('#state').value;
    matches = q || type || state ? [...nodes.values()].filter(n =>
      (!type || type === n.type) && (!state || state === status(n)) &&
      [n.title, n.stage.title, n.row?.cells[0].textContent, n.row?.cells[3]?.textContent]
        .join(' ').toLowerCase().includes(q)) : null;
    article.hidden = !list || !!matches;
    $('#graphView').hidden = list;
    if (list) ui.insertBefore(results, dialog);
    else $('#searchPanel').append(results);
    for (const stage of stages) stage.tab.setAttribute('aria-pressed', !matches && active === stage);
    results.replaceChildren();
    if (matches) {
      results.append('Найдено узлов — ' + matches.length,
        button('Сбросить', () => {
          $('#query').value = $('#kind').value = $('#state').value = '';
          filter();
        }));
      matches.forEach(n => results.append(nodeButton(n)));
    }
    if (matches && !list && !dialog.open) showPanel(true, $('#searchPanel'));
    else if (popup === $('#searchPanel')) showPanel(true);
    highlight();
    if (!bar.inert) fit();
  }
  function mode(value) {
    if (value && bar.inert) setFocusMode(false);
    list = value;
    main.classList.toggle('listView', list);
    $('.zoom').hidden = list;
    $('#enterFocus').hidden = list;
    measureTools();
    dismiss();
    $('#listMode').setAttribute('aria-pressed', list);
    $('#graphMode').setAttribute('aria-pressed', !list);
    filter();
  }
  function followHash() {
    let target;
    try { target = document.getElementById(decodeURIComponent(location.hash.slice(1))); }
    catch { return; }
    if (!target || !article.contains(target)) return;
    dialog.close();
    $('#query').value = $('#kind').value = $('#state').value = '';
    active = stages.find(s => s.heading === target) || active;
    mode(true);
    target.scrollIntoView();
  }
  window.addEventListener('hashchange', followHash);
  main.addEventListener('click', event => {
    const a = event.target.closest('a[href^="#"]');
    if (a && a.hash === location.hash) followHash();
  });
  $('#graphMode').onclick = () => mode(false);
  $('#listMode').onclick = () => mode(true);
  for (const input of ['#query', '#kind', '#state']) $(input).oninput = filter;
  $('#fit').onclick = () => {
    if (!matches) active = null;
    filter();
  };
  function zoom(factor) {
    cy.zoom({level: cy.zoom() * factor, renderedPosition: {x: cy.width()/2, y: cy.height()/2}});
  }
  $('#minus').onclick = () => zoom(0.8);
  $('#plus').onclick = () => zoom(1.25);
  window.addEventListener('resize', () => bar.inert ? cy.resize() : fit());

  function openNode(n) {
    selected = n;
    highlight(byId(n.id));
    $('#meta').textContent = types[n.type] + ' · ' + n.stage.title;
    $('#nodeTitle').textContent = n.title;
    $('#status').value = status(n);
    const details = $('#details');
    details.replaceChildren();
    function section(title) {
      const h = document.createElement('h3');
      h.textContent = title;
      details.append(h);
    }
    const copy = element => {
      const clone = element.cloneNode(true);
      clone.querySelectorAll('.item').forEach(b => b.remove());
      return clone;
    };
    if (n.type === 'book') {
      const [, title, depth, focus] = n.row.cells;
      details.append(...copy(title).childNodes, ' · ' + depth.textContent);
      section(focus.dataset.label);
      details.append(...copy(focus).childNodes);
    } else {
      details.append(copy(n.stage.intro));
      if (n.type === 'project') details.append(n.row.cells[2].textContent);
    }
    for (const [incoming, title] of [[true, 'Зависимости'], [false, 'Следующий шаг']]) {
      const links = edges.filter(e => (incoming ? e.target : e.source) === n.id);
      if (!links.length) continue;
      section(title);
      for (const e of links) {
        const b = nodeButton(nodes.get(incoming ? e.source : e.target));
        const missing = incoming && n.missing.includes(nodes.get(e.source));
        b.classList.toggle('missing', missing);
        b.prepend(missing ? 'Не хватает · ' : e.required ? 'Обязательно · ' : 'Рекомендуется · ');
        details.append(b);
      }
    }
    if (n.books.length) {
      const reading = document.createElement('details');
      reading.innerHTML = '<summary>Литература (' + n.books.length + ')</summary>';
      for (const book of n.books) {
        const p = document.createElement('p');
        p.append(...copy(book.row.cells[1]).childNodes, ' · ' + book.row.cells[2].textContent);
        reading.append(p);
      }
      details.append(reading);
    }
    details.append(...n.stage.paragraphs.map(copy));
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  $('#status').onchange = event => {
    progress[selected.id] = event.target.value;
    persist();
    refresh();
    if (matches) filter();
    highlight(byId(selected.id));
  };
  $('#close').onclick = () => dialog.close();
  dialog.onclick = event => {
    if (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left) dialog.close();
  };
  dialog.onclose = () => highlight();
  cy.on('tap', 'node:child', event => openNode(nodes.get(event.target.id())));
  cy.on('mouseover', 'node:child', event => {
    $('#map').style.cursor = 'pointer';
    highlight(event.target);
  });
  cy.on('mouseout', 'node:child', () => {
    $('#map').style.cursor = '';
    if (!dialog.open) highlight();
  });
  refresh();
  mode(false);
  followHash();
})();
