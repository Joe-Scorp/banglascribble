// public/admin/admin.js - BanglaScribble admin dashboard (vanilla JS, no inline scripts).
// Every piece of stored text is put on the page with textContent, never innerHTML, so it can never run as code.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  // ---------- tiny DOM helper ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') { if (v) el[k] = true; }
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  const fmtDate = (s) => s ? new Date(s).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const nf = (n) => Number(n || 0).toLocaleString();

  function toast(msg, bad) {
    const t = $('toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.remove('hidden');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3200);
  }

  // ---------- API ----------
  async function api(method, url, body) {
    const opt = { method, headers: { 'X-Requested-With': 'bsadmin' }, credentials: 'same-origin' };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const res = await fetch('/api/admin' + url, opt);
    let data = null; try { data = await res.json(); } catch (e) { /* none */ }
    if (res.status === 401 && url !== '/login') { showLogin(); throw new Error('Session ended. Please log in again.'); }
    if (!res.ok) { const e = new Error((data && data.error) || 'Request failed'); e.status = res.status; e.code = data && data.code; throw e; }
    return data;
  }
  const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

  // ---------- confirm / modal ----------
  function modal(title, body, buttons, wide) {
    const root = $('modal-root');
    const back = h('div', { class: 'mback' });
    const box = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' }, h('h3', { text: title }), body, h('div', { class: 'foot' }, buttons));
    back.append(box);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    root.append(back);
    return close;
  }
  function confirmBox(title, text, label, onYes) {
    const close = modal(title, h('p', { text }), [
      h('button', { class: 'btn', text: 'Cancel', onclick: () => close() }),
      h('button', { class: 'btn danger', text: label || 'Delete', onclick: async () => { close(); await onYes(); } })
    ]);
  }

  // ---------- login / logout ----------
  function showLogin() { $('app-view').classList.add('hidden'); $('login-view').classList.remove('hidden'); $('login-pass').value = ''; $('login-pass').focus(); }
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('login-error'); err.classList.add('hidden');
    $('login-btn').disabled = true;
    try { await api('POST', '/login', { password: $('login-pass').value }); await startApp(); }
    catch (x) { err.textContent = x.message; err.classList.remove('hidden'); }
    $('login-btn').disabled = false;
  });
  $('btn-logout').addEventListener('click', async () => { try { await api('POST', '/logout'); } catch (e) { /* ignore */ } showLogin(); });

  // ---------- navigation ----------
  const PAGES = [
    ['overview', 'Overview'], ['bn', 'Bengali Words'], ['en', 'English Words'], ['hidden', 'Hidden Words'],
    ['stats', 'Word Statistics'], ['feedback', 'Feedback'], ['announcements', 'Announcements'], ['rooms', 'Rooms'], ['settings', 'Settings']
  ];
  let current = 'overview', refreshTimer = null, newFeedback = 0;

  function renderNav() {
    const nav = clear($('nav'));
    PAGES.forEach(([id, label]) => nav.append(h('button', { class: id === current ? 'active' : '', onclick: () => go(id) }, label,
      id === 'feedback' && newFeedback ? h('span', { class: 'badge', text: newFeedback }) : null)));
  }
  function go(id) {
    current = id; clearInterval(refreshTimer); refreshTimer = null;
    renderNav();
    $('page-title').textContent = PAGES.find(p => p[0] === id)[1];
    const page = clear($('page'));
    ({ overview: pageOverview, bn: () => pageWords(page, { lang: 'bn' }), en: () => pageWords(page, { lang: 'en' }), hidden: () => pageWords(page, { hidden: true }),
       stats: () => pageWords(page, { stats: true }), feedback: pageFeedback, announcements: pageAnnouncements, rooms: pageRooms, settings: pageSettings })[id](page);
  }

  async function startApp() {
    $('login-view').classList.add('hidden'); $('app-view').classList.remove('hidden');
    try { const o = await api('GET', '/overview'); newFeedback = o.feedbackNew || 0; setBanner(o); } catch (e) { /* page shows the error */ }
    go(current);
  }
  function setBanner(o) {
    const b = $('banner');
    if (o && o.db && !o.db.ready) {
      b.className = 'banner';
      b.textContent = o.db.configured
        ? 'The database is not reachable right now. The game still runs from the built-in word lists, but nothing you change here can be saved until the database is back.'
        : 'No database is configured (DATABASE_URL is missing). The game runs from the built-in word lists in read-only mode. Admin changes, votes and feedback are disabled until you connect a database.';
    } else b.className = 'banner hidden';
  }

  // =============== OVERVIEW ===============
  function stat(n, l, s) { return h('div', { class: 'card stat' }, h('div', { class: 'n', text: n }), h('div', { class: 'l', text: l }), s ? h('div', { class: 's', text: s }) : null); }
  const pageOverview = guard(async (page) => {
    const o = await api('GET', '/overview'); setBanner(o); newFeedback = o.feedbackNew || 0; renderNav();
    const g = o.games || {}; const bl = o.rooms.byLanguage;
    const sum = (lang, st) => ((o.wordSummary || []).find(x => x.language === lang && x.status === st) || {}).n || 0;
    page.append(
      h('div', { class: 'grid' },
        stat(nf(o.online), 'Players online now'),
        stat(nf(o.rooms.total), 'Active rooms', `Bengali ${bl.bn.rooms} (${bl.bn.players} players) · English ${bl.en.rooms} (${bl.en.players})`),
        stat(g.todayCompleted != null ? nf(g.todayCompleted) : '–', 'Games finished today', g.todayStarted != null ? `${nf(g.todayStarted)} started` : 'needs database'),
        stat(g.totalCompleted != null ? nf(g.totalCompleted) : '–', 'Games finished overall', g.memory ? `${nf(g.memory.completedSinceBoot)} since last restart` : ''),
        stat(nf(o.activeWords.bn), 'Active Bengali words', `${nf(sum('bn', 'hidden'))} hidden`),
        stat(nf(o.activeWords.en), 'Active English words', `${nf(sum('en', 'hidden'))} hidden`),
        stat(o.feedbackNew != null ? nf(o.feedbackNew) : '–', 'New feedback', o.feedbackTotal != null ? `${nf(o.feedbackTotal)} total` : '')),
      h('div', { class: 'panel' }, h('h3', { text: 'Games finished by language' }),
        h('div', { class: 'kv' }, ...((g.byLanguage || []).length ? g.byLanguage.flatMap(x => [h('b', { text: x.language === 'bn' ? 'Bengali' : 'English' }), h('span', { text: nf(x.n) })]) : [h('span', { class: 'muted', text: 'No finished games recorded yet.' })]))),
      h('div', { class: 'panel' }, h('h3', { text: 'Recent activity' }),
        h('ul', { class: 'recent' }, ...((g.recent || []).length ? g.recent.map(a => h('li', {}, h('span', { text: a.detail }), h('span', { class: 'muted', text: fmtDate(a.created_at) }))) : [h('li', { class: 'muted', text: 'Nothing yet.' })]))));
  });

  // =============== WORDS (Bengali / English / Hidden / Statistics share one component) ===============
  function pageWords(page, cfg) {
    const st = { lang: cfg.lang || '', status: cfg.hidden ? 'hidden' : '', q: '', sort: cfg.stats ? 'votes' : 'id', order: cfg.stats ? 'desc' : 'asc', page: 1, selected: new Set() };
    const tools = h('div', { class: 'toolbar' });
    const box = h('div');
    page.append(tools, box);

    const search = h('input', { type: 'search', placeholder: 'Search words…', 'aria-label': 'Search' });
    let timer; search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { st.q = search.value.trim(); st.page = 1; load(); }, 300); });
    const sel = (opts, val, on) => { const s = h('select', {}, opts.map(([v, l]) => h('option', { value: v, selected: v === val, text: l }))); s.addEventListener('change', () => on(s.value)); return s; };
    tools.append(search);
    if (!cfg.lang) tools.append(sel([['', 'Both languages'], ['bn', 'Bengali'], ['en', 'English']], st.lang, v => { st.lang = v; st.page = 1; load(); }));
    if (!cfg.hidden) tools.append(sel([['', 'All statuses'], ['active', 'Active'], ['hidden', 'Hidden']], st.status, v => { st.status = v; st.page = 1; load(); }));
    tools.append(sel([['id', 'Order: oldest'], ['created', 'Newest'], ['votes', 'Most difficulty votes'], ['offered', 'Most offered'], ['selected', 'Most selected'], ['guessed', 'Most guessed'], ['word', 'A–Z']],
      st.sort === 'created' ? 'created' : st.sort, v => { st.sort = v; st.order = ['id', 'word'].includes(v) ? 'asc' : 'desc'; st.page = 1; load(); }));
    if (!cfg.stats) {
      tools.append(h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', text: '+ Add word', onclick: () => wordForm(null, cfg.lang || 'bn') }),
        h('button', { class: 'btn', text: 'Add many', onclick: () => bulkForm(cfg.lang || 'bn') }));
    }

    const reload = () => load();
    async function load() {
      try {
        const p = new URLSearchParams({ lang: st.lang, status: st.status, q: st.q, sort: st.sort, order: st.order, page: st.page, pageSize: 50 });
        const d = await api('GET', '/words?' + p);
        st.selected.clear();
        render(d);
      } catch (e) { clear(box).append(h('p', { class: 'err', text: e.message })); }
    }

    function render(d) {
      clear(box);
      const bulkBar = h('div', { class: 'toolbar' });
      const rowsSel = () => [...st.selected];
      const bulk = (action) => {
        const ids = rowsSel(); if (!ids.length) return toast('Select some words first', true);
        const run = guard(async () => { const r = await api('POST', '/words-bulk', { action, wordIds: ids }); toast(`Done (${r.changed ?? r.deleted ?? 0} word(s))`); reload(); });
        if (action === 'delete') confirmBox('Delete words permanently?', `${ids.length} word(s) will be deleted forever. This cannot be undone. (Hiding is reversible.)`, 'Delete', run); else run();
      };
      bulkBar.append(h('span', { class: 'muted', text: `${nf(d.total)} word(s)` }), h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', text: 'Hide selected', onclick: () => bulk('hide') }),
        h('button', { class: 'btn small', text: 'Restore selected', onclick: () => bulk('restore') }),
        h('button', { class: 'btn small danger', text: 'Delete selected', onclick: () => bulk('delete') }));
      const all = h('input', { type: 'checkbox', 'aria-label': 'Select all' });
      all.addEventListener('change', () => { d.items.forEach(w => all.checked ? st.selected.add(w.id) : st.selected.delete(w.id)); box.querySelectorAll('input.rowsel').forEach(c => { c.checked = all.checked; }); });
      const th = (label, key) => h('th', key ? { class: 'sortable', onclick: () => { st.order = st.sort === key && st.order === 'desc' ? 'asc' : 'desc'; st.sort = key; load(); } } : {}, label + (st.sort === key ? (st.order === 'asc' ? ' ▲' : ' ▼') : ''));
      const head = h('tr', {}, h('th', {}, all), th('Word', 'word'), !cfg.lang ? th('Lang') : null, th('Category'), th('Level'), th('Status'), th('Votes', 'votes'), th('Offered', 'offered'), th('Selected', 'selected'), th('Guessed', 'guessed'),
        cfg.stats ? th('Pick %') : null, cfg.stats ? th('Guess %') : null, cfg.stats ? th('Flag') : null, th(''));
      const body = d.items.map(w => {
        const cb = h('input', { type: 'checkbox', class: 'rowsel', 'aria-label': 'Select' }); cb.addEventListener('change', () => cb.checked ? st.selected.add(w.id) : st.selected.delete(w.id));
        const pick = w.offered_count ? Math.round(100 * w.selected_count / w.offered_count) : null;
        const guess = w.selected_count ? Math.round(100 * w.guessed_count / w.selected_count) : null;
        const flags = [];
        if (w.hard_votes > 0) flags.push('votes');
        if (w.offered_count >= 10 && pick !== null && pick < 10) flags.push('rarely picked');
        if (w.selected_count >= 5 && guess !== null && guess < 25) flags.push('rarely guessed');
        const td = (label, content, cls) => h('td', { 'data-label': label, class: cls || false }, content);
        return h('tr', {},
          td('', cb, 'sel'), td('Word', w.word, 'word'), !cfg.lang ? td('Lang', w.language === 'bn' ? 'Bengali' : 'English') : null,
          td('Category', w.category), td('Level', w.difficulty),
          td('Status', h('span', { class: 'pill ' + (w.status === 'active' ? 'active' : 'hidden-w'), text: w.status === 'hidden' ? 'hidden' + (w.hidden_reason === 'votes' ? ' (votes)' : w.hidden_reason === 'admin' ? ' (admin)' : '') : 'active' })),
          td('Votes', nf(w.hard_votes)), td('Offered', nf(w.offered_count)), td('Selected', nf(w.selected_count)), td('Guessed', nf(w.guessed_count)),
          cfg.stats ? td('Pick %', pick === null ? '–' : pick + '%') : null, cfg.stats ? td('Guess %', guess === null ? '–' : guess + '%') : null,
          cfg.stats ? td('Flag', flags.length ? h('span', { class: 'pill flag', text: flags.join(', ') }) : '') : null,
          td('', [
            h('button', { class: 'btn small', text: 'Edit', onclick: () => wordForm(w) }),
            w.status === 'active'
              ? h('button', { class: 'btn small', text: 'Hide', onclick: guard(async () => { await api('POST', `/words/${w.id}/hide`); toast('Word hidden'); reload(); }) })
              : h('button', { class: 'btn small ok', text: 'Restore', onclick: guard(async () => { await api('POST', `/words/${w.id}/restore`); toast('Word restored'); reload(); }) }),
            h('button', { class: 'btn small danger', text: 'Delete', onclick: () => confirmBox('Delete this word permanently?', `"${w.word}" will be removed for good. Use Hide if you might want it back.`, 'Delete', guard(async () => { await api('DELETE', '/words/' + w.id); toast('Word deleted'); reload(); })) })
          ], 'actions'));
      });
      const pages = Math.max(1, Math.ceil(d.total / d.pageSize));
      box.append(bulkBar,
        h('div', { class: 'tablewrap' }, h('table', { class: 'cards' }, h('thead', {}, head), h('tbody', {}, body.length ? body : h('tr', {}, h('td', { colspan: 12, class: 'muted', text: 'No words found.' }))))),
        h('div', { class: 'pager' },
          h('button', { class: 'btn small', text: '‹ Prev', disabled: st.page <= 1, onclick: () => { st.page--; load(); } }), h('span', { text: `Page ${st.page} / ${pages}` }),
          h('button', { class: 'btn small', text: 'Next ›', disabled: st.page >= pages, onclick: () => { st.page++; load(); } })));
    }

    // add / edit one word
    function wordForm(w, defLang) {
      const lang = h('select', { disabled: !!w }, [['bn', 'Bengali'], ['en', 'English']].map(([v, l]) => h('option', { value: v, selected: (w ? w.language : defLang) === v, text: l })));
      const word = h('input', { value: w ? w.word : '', maxlength: 40, placeholder: 'Word or phrase' });
      const cat = h('input', { value: w ? w.category : '', maxlength: 40, placeholder: 'Category (optional)' });
      const diff = h('select', {}, ['easy', 'medium', 'hard'].map(v => h('option', { value: v, selected: (w ? w.difficulty : 'easy') === v, text: v })));
      const close = modal(w ? 'Edit word' : 'Add word', h('div', {}, h('label', { text: 'Language' }), lang, h('label', { text: 'Word' }), word, h('label', { text: 'Category' }), cat, h('label', { text: 'Difficulty' }), diff,
        h('p', { class: 'muted', text: 'English words are saved in lowercase.' })), [
        h('button', { class: 'btn', text: 'Cancel', onclick: () => close() }),
        h('button', { class: 'btn primary', text: 'Save', onclick: guard(async () => {
          const body = { language: lang.value, word: word.value, category: cat.value, difficulty: diff.value };
          if (w) await api('PUT', '/words/' + w.id, body); else await api('POST', '/words', body);
          close(); toast('Saved'); reload();
        }) })]);
      word.focus();
    }
    function bulkForm(defLang) {
      const lang = h('select', {}, [['bn', 'Bengali'], ['en', 'English']].map(([v, l]) => h('option', { value: v, selected: defLang === v, text: l })));
      const text = h('textarea', { rows: 8, placeholder: 'One word per line.\nOptional: word|category|difficulty\nOr one line of comma-separated words.' });
      const cat = h('input', { placeholder: 'Default category (optional)', maxlength: 40 });
      const diff = h('select', {}, ['easy', 'medium', 'hard'].map(v => h('option', { value: v, text: v })));
      const close = modal('Add many words', h('div', {}, h('label', { text: 'Language' }), lang, h('label', { text: 'Words' }), text, h('label', { text: 'Default category' }), cat, h('label', { text: 'Default difficulty' }), diff), [
        h('button', { class: 'btn', text: 'Cancel', onclick: () => close() }),
        h('button', { class: 'btn primary', text: 'Add', onclick: guard(async () => {
          const r = await api('POST', '/words/bulk', { language: lang.value, text: text.value, category: cat.value, difficulty: diff.value });
          close(); toast(`Added ${r.added}, duplicates ${r.duplicates}, invalid ${r.invalidCount}`);
          if (r.invalidCount) modal('Some lines were skipped', h('div', {}, r.invalid.map(x => h('p', { text: x }))), [h('button', { class: 'btn', text: 'OK', onclick: function () { this.closest('.mback').remove(); } })]);
          reload();
        }) })]);
    }
    load();
  }

  // =============== FEEDBACK ===============
  function pageFeedback(page) {
    let status = '', pg = 1;
    const list = h('div');
    const filter = h('select', {}, [['', 'All'], ['new', 'New'], ['done', 'Done']].map(([v, l]) => h('option', { value: v, text: l })));
    filter.addEventListener('change', () => { status = filter.value; pg = 1; load(); });
    page.append(h('div', { class: 'toolbar' }, h('span', { text: 'Show:' }), filter), list);
    const load = guard(async () => {
      const d = await api('GET', `/feedback?status=${status}&page=${pg}`);
      newFeedback = status === '' ? d.items.filter(i => i.status === 'new').length + 0 : newFeedback; // refreshed properly from overview
      clear(list);
      if (!d.items.length) list.append(h('p', { class: 'muted', text: 'No feedback here.' }));
      d.items.forEach(f => {
        const reload = () => load();
        list.append(h('div', { class: 'item' },
          h('div', { class: 'head' }, h('span', { class: 'who', text: f.name }), h('span', { class: 'pill ' + (f.status === 'new' ? 'new' : 'done'), text: f.status }), h('span', { class: 'meta', text: fmtDate(f.created_at) })),
          h('div', { class: 'meta', text: [f.email, f.phone].filter(Boolean).join('  ·  ') || 'No contact info given' }),
          h('div', { class: 'msg', text: f.message }),
          h('div', { class: 'btns' },
            f.has_screenshot ? h('button', { class: 'btn small', text: 'View screenshot', onclick: () => { const c = modal('Screenshot', h('img', { class: 'shot', src: `/api/admin/feedback/${f.id}/screenshot`, alt: 'Screenshot' }), [h('button', { class: 'btn', text: 'Close', onclick: () => c() })], true); } }) : null,
            h('button', { class: 'btn small', text: 'Details', onclick: () => { const c = modal('Feedback #' + f.id, h('div', { class: 'kv' }, h('b', { text: 'Name' }), h('span', { text: f.name }), h('b', { text: 'Email' }), h('span', { text: f.email || '—' }), h('b', { text: 'Phone' }), h('span', { text: f.phone || '—' }), h('b', { text: 'Sent' }), h('span', { text: fmtDate(f.created_at) }), h('b', { text: 'Message' }), h('span', { class: 'msg', text: f.message })), [h('button', { class: 'btn', text: 'Close', onclick: () => c() })]); } }),
            h('button', { class: 'btn small ' + (f.status === 'new' ? 'ok' : ''), text: f.status === 'new' ? 'Mark done' : 'Reopen', onclick: guard(async () => { await api('PATCH', '/feedback/' + f.id, { status: f.status === 'new' ? 'done' : 'new' }); reload(); }) }),
            h('button', { class: 'btn small danger', text: 'Delete', onclick: () => confirmBox('Delete this feedback?', 'It will be removed permanently, including the screenshot.', 'Delete', guard(async () => { await api('DELETE', '/feedback/' + f.id); toast('Deleted'); reload(); })) }))));
      });
      const pages = Math.max(1, Math.ceil(d.total / d.pageSize));
      if (pages > 1) list.append(h('div', { class: 'pager' }, h('button', { class: 'btn small', text: '‹ Prev', disabled: pg <= 1, onclick: () => { pg--; load(); } }), h('span', { text: `Page ${pg} / ${pages}` }), h('button', { class: 'btn small', text: 'Next ›', disabled: pg >= pages, onclick: () => { pg++; load(); } })));
    });
    load();
  }

  // =============== ANNOUNCEMENTS ===============
  function pageAnnouncements(page) {
    const list = h('div');
    page.append(h('div', { class: 'toolbar' }, h('button', { class: 'btn primary', text: '+ New announcement', onclick: () => form(null) })),
      h('p', { class: 'muted', text: 'The most recently updated published announcement is shown on the homepage, in the visitor’s language (falls back to the other language if empty).' }), list);
    const load = guard(async () => {
      const d = await api('GET', '/announcements'); clear(list);
      if (!d.items.length) list.append(h('p', { class: 'muted', text: 'No announcements yet.' }));
      d.items.forEach(a => list.append(h('div', { class: 'item' },
        h('div', { class: 'head' }, h('span', { class: 'pill ' + (a.active ? 'active' : 'hidden-w'), text: a.active ? 'published' : 'draft' }), h('span', { class: 'meta', text: 'Updated ' + fmtDate(a.updated_at) })),
        h('div', { class: 'preview-strip', lang: 'bn', text: a.text_bn || '—' }), h('div', { class: 'preview-strip', text: a.text_en || '—' }),
        h('div', { class: 'btns' },
          h('button', { class: 'btn small', text: 'Edit', onclick: () => form(a) }),
          h('button', { class: 'btn small ' + (a.active ? '' : 'ok'), text: a.active ? 'Unpublish' : 'Publish', onclick: guard(async () => { await api('POST', `/announcements/${a.id}/publish`, { active: !a.active }); toast(a.active ? 'Unpublished' : 'Published'); load(); }) }),
          h('button', { class: 'btn small danger', text: 'Delete', onclick: () => confirmBox('Delete this announcement?', 'It will be removed from the homepage immediately.', 'Delete', guard(async () => { await api('DELETE', '/announcements/' + a.id); toast('Deleted'); load(); })) })))));
    });
    function form(a) {
      const bn = h('textarea', { rows: 3, maxlength: 300, placeholder: 'বাংলা ঘোষণা…', lang: 'bn', value: a ? a.text_bn : '' });
      const en = h('textarea', { rows: 3, maxlength: 300, placeholder: 'English announcement…', value: a ? a.text_en : '' });
      const act = h('input', { type: 'checkbox', checked: a ? a.active : true, style: 'width:auto;min-height:0;margin-right:8px' });
      const close = modal(a ? 'Edit announcement' : 'New announcement', h('div', {}, h('label', { text: 'Bengali text' }), bn, h('label', { text: 'English text' }), en,
        h('label', {}, act, 'Published (visible on the homepage)')), [
        h('button', { class: 'btn', text: 'Cancel', onclick: () => close() }),
        h('button', { class: 'btn primary', text: 'Save', onclick: guard(async () => {
          const body = { text_bn: bn.value, text_en: en.value, active: act.checked };
          if (a) await api('PUT', '/announcements/' + a.id, body); else await api('POST', '/announcements', body);
          close(); toast('Saved'); load();
        }) })]);
    }
    load();
  }

  // =============== ROOMS ===============
  function pageRooms(page) {
    const box = h('div'); page.append(box);
    const load = async () => {
      try {
        const d = await api('GET', '/rooms'); clear(box);
        box.append(h('div', { class: 'grid' }, stat(nf(d.byLanguage.bn.rooms), 'Bengali rooms', nf(d.byLanguage.bn.players) + ' players'), stat(nf(d.byLanguage.en.rooms), 'English rooms', nf(d.byLanguage.en.players) + ' players')),
          h('div', { class: 'tablewrap' }, h('table', { class: 'cards' }, h('thead', {}, h('tr', {}, ['Room', 'Language', 'Type', 'Players', 'State', 'Round', 'Age'].map(x => h('th', { text: x })))),
            h('tbody', {}, d.list.length ? d.list.map(r => h('tr', {}, [['Room', r.id], ['Language', r.language === 'bn' ? 'Bengali' : 'English'], ['Type', r.isPrivate ? 'Private' : 'Public'], ['Players', r.players], ['State', r.state], ['Round', `${r.round}/${r.totalRounds}`], ['Age', r.ageMin + ' min']].map(([l, v]) => h('td', { 'data-label': l, text: v })))) : h('tr', {}, h('td', { colspan: 7, class: 'muted', text: 'No rooms right now.' }))))));
      } catch (e) { clear(box).append(h('p', { class: 'err', text: e.message })); }
    };
    load(); refreshTimer = setInterval(load, 5000);
  }

  // =============== SETTINGS ===============
  const pageSettings = guard(async (page) => {
    const s = await api('GET', '/settings');
    const thr = h('input', { type: 'number', min: 1, max: 20, value: s.hardVoteThreshold, style: 'max-width:120px' });
    const cur = h('input', { type: 'password', autocomplete: 'current-password' }), nw = h('input', { type: 'password', autocomplete: 'new-password' }), nw2 = h('input', { type: 'password', autocomplete: 'new-password' });
    page.append(
      h('div', { class: 'panel' }, h('h3', { text: 'Word moderation' }), h('label', { text: 'Votes needed from different browsers to hide a word' }), thr,
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', text: 'Save', onclick: guard(async () => { const r = await api('PUT', '/settings', { hardVoteThreshold: +thr.value }); toast('Threshold is now ' + r.hardVoteThreshold); }) }))),
      h('div', { class: 'panel' }, h('h3', { text: 'Change admin password' }), h('label', { text: 'Current password' }), cur, h('label', { text: 'New password (min 8 characters)' }), nw, h('label', { text: 'Repeat new password' }), nw2,
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', text: 'Change password', onclick: guard(async () => {
          if (nw.value !== nw2.value) throw new Error('The new passwords do not match');
          await api('POST', '/password', { current: cur.value, next: nw.value }); cur.value = nw.value = nw2.value = ''; toast('Password changed');
        }) }))),
      h('div', { class: 'panel' }, h('h3', { text: 'System' }), h('div', { class: 'kv' },
        h('b', { text: 'Database' }), h('span', { text: s.db.ready ? 'Connected' : (s.db.configured ? 'Configured but unreachable' : 'Not configured') }),
        h('b', { text: 'Password' }), h('span', { text: s.passwordSource === 'set' ? 'Set' : 'Not set' }))));
  });

  // ---------- boot ----------
  (async function boot() {
    try { const s = await (await fetch('/api/admin/session', { credentials: 'same-origin' })).json(); if (s.loggedIn) return startApp(); } catch (e) { /* show login */ }
    showLogin();
  })();
})();
