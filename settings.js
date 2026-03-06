let defaultSites = null;
let defaultUnits = null;
let currentSites = null;

async function init() {
    const [s, u] = await Promise.all([
        fetch(chrome.runtime.getURL('sites.json')).then(r => r.json()),
        fetch(chrome.runtime.getURL('units.json')).then(r => r.json()),
    ]);
    defaultSites = s;
    defaultUnits = u;
    chrome.storage.local.get(['sites', 'units'], data => {
        currentSites = JSON.parse(JSON.stringify(data.sites ?? defaultSites));
        renderSiteList();
        syncJsonEditor();
        setStatus(data.sites ? 'есть изменения' : 'стандартные настройки', !!data.sites);
        setUnitsEditor(data.units ?? defaultUnits);
    });
}

document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => {
            t.style.borderBottomColor = 'transparent';
            t.style.color = 'var(--text2)';
        });
        document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
        tab.style.borderBottomColor = 'var(--accent)';
        tab.style.color = 'var(--accent)';
        document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
    });
});

const FIELD_META = {
    tile:  { label: 'Карточка товара', hint: 'Блок одного товара в каталоге', placeholder: 'div.product-card' },
    price: { label: 'Цена', hint: 'Элемент с ценой внутри карточки', placeholder: 'span.price' },
    title: { label: 'Название', hint: 'Элемент с названием товара', placeholder: 'span.product-name' },
    link:  { label: 'Ссылка', hint: 'Ссылка (тег <a>)', placeholder: 'a[href]' },
};

function renderSiteList() {
    const list = document.getElementById('siteList');
    list.innerHTML = '';
    Object.entries(currentSites).forEach(([key, config]) => list.appendChild(makeSiteCard(key, config)));
}

function makeSiteCard(siteKey, config) {
    const card = document.createElement('div');
    card.className = 'site-card';
    card.dataset.key = siteKey;

    const header = document.createElement('div');
    header.className = 'site-header';
    header.innerHTML = `<span class="site-name">${siteKey}</span><span class="site-domains">${(config.domains||[]).join(', ')}</span><span class="site-toggle">▼</span>`;
    header.addEventListener('click', () => card.classList.toggle('open'));

    const body = document.createElement('div');
    body.className = 'site-body';

    // domains
    const domWrap = document.createElement('div');
    domWrap.className = 'field-group';
    domWrap.innerHTML = `<div class="field-label">Домены <span class="field-hint">— через запятую</span></div><input class="field-input" data-field="domains" value="${esc((config.domains||[]).join(', '))}" placeholder="myshop.ru, myshop.by">`;
    body.appendChild(domWrap);

    // selectors
    const fieldRow = document.createElement('div');
    fieldRow.className = 'field-row';
    ['tile','price','title','link'].forEach(field => {
        const m = FIELD_META[field];
        const val = config[field];
        const arr = Array.isArray(val) ? val : (val ? [val] : ['']);
        const wrap = document.createElement('div');
        if (field === 'tile') wrap.style.gridColumn = '1/-1';
        wrap.appendChild(makeFallbackField(field, m.label, m.hint, arr, m.placeholder));
        fieldRow.appendChild(wrap);
    });
    body.appendChild(fieldRow);

    // delete button
    const actions = document.createElement('div');
    actions.className = 'site-actions';
    const delBtn = document.createElement('button');
    delBtn.className = 'btn-danger';
    delBtn.style.fontSize = '12px';
    delBtn.textContent = '🗑 Удалить сайт';
    delBtn.addEventListener('click', () => {
        if (!confirm(`Удалить «${siteKey}»?`)) return;
        delete currentSites[siteKey];
        renderSiteList(); syncJsonEditor(); markChanged();
    });
    actions.appendChild(delBtn);
    body.appendChild(actions);

    body.addEventListener('input', () => { readCardValues(card, siteKey); syncJsonEditor(); markChanged(); });

    card.appendChild(header);
    card.appendChild(body);
    return card;
}

function makeFallbackField(key, label, hint, values, placeholder) {
    const wrap = document.createElement('div');
    wrap.className = 'field-group';
    wrap.innerHTML = `<div class="field-label">${label} <span class="field-hint">— ${hint}</span></div>`;
    const list = document.createElement('div');
    list.className = 'fallback-list';
    list.dataset.field = key;
    values.forEach(v => list.appendChild(makeFallbackRow(v, placeholder)));
    const addBtn = document.createElement('button');
    addBtn.className = 'btn-icon add';
    addBtn.title = 'Добавить резервный вариант';
    addBtn.textContent = '+';
    addBtn.type = 'button';
    addBtn.addEventListener('click', e => { e.stopPropagation(); list.insertBefore(makeFallbackRow('', placeholder), addBtn); });
    list.appendChild(addBtn);
    wrap.appendChild(list);
    return wrap;
}

function makeFallbackRow(value, placeholder) {
    const row = document.createElement('div');
    row.className = 'fallback-item';
    const inp = document.createElement('input');
    inp.className = 'field-input';
    inp.value = value;
    inp.placeholder = placeholder;
    inp.dataset.fallback = '1';
    const del = document.createElement('button');
    del.className = 'btn-icon';
    del.title = 'Удалить вариант';
    del.textContent = '✕';
    del.type = 'button';
    del.addEventListener('click', e => {
        e.stopPropagation();
        const siblings = row.parentElement?.querySelectorAll('.fallback-item');
        if (siblings?.length <= 1) { inp.value = ''; return; }
        row.remove();
        row.parentElement?.closest('.site-body')?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    row.appendChild(inp);
    row.appendChild(del);
    return row;
}

function readCardValues(card, siteKey) {
    const body = card.querySelector('.site-body');
    const domainsRaw = body.querySelector('[data-field="domains"]')?.value?.trim() || '';
    const domains = domainsRaw ? domainsRaw.split(',').map(s => s.trim()).filter(Boolean) : [];
    function getFallbacks(field) {
        const list = body.querySelector(`.fallback-list[data-field="${field}"]`);
        if (!list) return '';
        const vals = [...list.querySelectorAll('[data-fallback]')].map(i => i.value.trim()).filter(Boolean);
        return vals.length === 1 ? vals[0] : vals;
    }
    currentSites[siteKey] = { ...currentSites[siteKey], domains, tile: getFallbacks('tile'), price: getFallbacks('price'), title: getFallbacks('title'), link: getFallbacks('link') };
}

document.getElementById('addSiteBtn').addEventListener('click', () => {
    const name = prompt('Имя для нового сайта (латиницей):');
    if (!name?.trim()) return;
    const key = name.trim().toLowerCase().replace(/\s+/g,'_');
    if (currentSites[key]) { showToast('Сайт уже существует', 'error'); return; }
    currentSites[key] = { domains: [], tile: '', price: '', title: '', link: 'a[href]' };
    renderSiteList(); syncJsonEditor(); markChanged();
    const newCard = document.querySelector(`.site-card[data-key="${key}"]`);
    if (newCard) { newCard.classList.add('open'); newCard.scrollIntoView({ behavior: 'smooth' }); }
});

document.getElementById('saveSites').addEventListener('click', () => {
    chrome.storage.local.set({ sites: currentSites }, () => { setStatus('сохранено ✓', true); showToast('💾 Сохранено', 'success'); });
});

document.getElementById('resetSites').addEventListener('click', () => {
    if (!confirm('Сбросить к стандартным?')) return;
    chrome.storage.local.remove('sites', () => {
        currentSites = JSON.parse(JSON.stringify(defaultSites));
        renderSiteList(); syncJsonEditor(); setStatus('стандартные настройки', false); showToast('↺ Сброшено', 'success');
    });
});

// JSON modal
function syncJsonEditor() {
    const editor = document.getElementById('sitesEditor');
    editor.value = JSON.stringify(currentSites, null, 4);
    updateLines('sitesEditor', 'sitesLines');
}
document.getElementById('showJsonBtn').addEventListener('click', () => { syncJsonEditor(); document.getElementById('jsonModal').classList.add('open'); });
document.getElementById('closeJson').addEventListener('click', () => document.getElementById('jsonModal').classList.remove('open'));
document.getElementById('jsonModal').addEventListener('click', e => { if (e.target === document.getElementById('jsonModal')) document.getElementById('jsonModal').classList.remove('open'); });
document.getElementById('validateJson').addEventListener('click', () => validateEditor('sitesEditor', 'sitesError'));
document.getElementById('applyJson').addEventListener('click', () => {
    if (!validateEditor('sitesEditor', 'sitesError')) return;
    currentSites = JSON.parse(document.getElementById('sitesEditor').value);
    renderSiteList(); markChanged();
    document.getElementById('jsonModal').classList.remove('open');
    showToast('✓ JSON применён', 'success');
});
document.getElementById('sitesEditor').addEventListener('input', () => updateLines('sitesEditor', 'sitesLines'));

// Units
function setUnitsEditor(value) {
    document.getElementById('unitsEditor').value = JSON.stringify(value, null, 4);
    updateLines('unitsEditor', 'unitsLines');
}
document.getElementById('unitsSave').addEventListener('click', () => {
    if (!validateEditor('unitsEditor', 'unitsError')) return;
    chrome.storage.local.set({ units: JSON.parse(document.getElementById('unitsEditor').value) }, () => showToast('💾 Сохранено', 'success'));
});
document.getElementById('unitsReset').addEventListener('click', () => {
    if (!confirm('Сбросить единицы?')) return;
    chrome.storage.local.remove('units', () => { setUnitsEditor(defaultUnits); showToast('↺ Сброшено', 'success'); });
});
document.getElementById('unitsValidate').addEventListener('click', () => validateEditor('unitsEditor', 'unitsError'));
document.getElementById('unitsEditor').addEventListener('input', () => updateLines('unitsEditor', 'unitsLines'));
['sites','units'].forEach(k => {
    const e = document.getElementById(k+'Editor'), l = document.getElementById(k+'Lines');
    if (e && l) e.addEventListener('scroll', () => l.scrollTop = e.scrollTop);
});

document.getElementById('clearIndexedDB').addEventListener('click', () => {
    if (!confirm('Удалить все сохранённые товары?')) return;
    chrome.storage.local.remove('savedTiles', () => chrome.runtime.sendMessage({ action: 'clearImages' }, () => showToast('✅ Очищено', 'success')));
});

function validateEditor(editorId, errorId) {
    const editor = document.getElementById(editorId);
    const errorEl = document.getElementById(errorId);
    try { JSON.parse(editor.value); errorEl.textContent = ''; errorEl.classList.remove('visible'); return true; }
    catch (e) { errorEl.textContent = '✗ ' + e.message; errorEl.classList.add('visible'); showToast('Ошибка JSON', 'error'); return false; }
}
function updateLines(editorId, linesId) {
    const e = document.getElementById(editorId), l = document.getElementById(linesId);
    if (!e || !l) return;
    l.textContent = Array.from({ length: e.value.split('\n').length }, (_, i) => i + 1).join('\n');
}
function markChanged() { setStatus('несохранённые изменения', true); }
function setStatus(text, active) {
    document.getElementById('statusText').textContent = text;
    document.getElementById('statusDot').className = 'status-dot' + (active ? ' ok' : '');
}
let toastTimer;
function showToast(msg, type = '') {
    const t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast show ' + type;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.className = 'toast', 2500);
}
function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;'); }

init();