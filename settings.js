let defaultSites = null;
let defaultUnits = null;

async function loadDefaults() {
    const [s, u] = await Promise.all([
        fetch(chrome.runtime.getURL('sites.json')).then(r => r.json()),
        fetch(chrome.runtime.getURL('units.json')).then(r => r.json()),
    ]);
    defaultSites = s;
    defaultUnits = u;
}

async function init() {
    await loadDefaults();
    chrome.storage.local.get(['sites', 'units'], (data) => {
        setEditor('sites', data.sites ?? defaultSites, !!data.sites);
        setEditor('units', data.units ?? defaultUnits, !!data.units);
        setStatus('готово', false);
    });
}

function setEditor(key, value, isCustom) {
    const editor = document.getElementById(key + 'Editor');
    editor.value = JSON.stringify(value, null, 4);
    updateLines(key);
    const tab = document.getElementById('tab-' + key);
    if (isCustom) {
        tab.style.borderTop = '2px solid var(--accent)';
        tab.title = 'Есть изменения';
    } else {
        tab.style.borderTop = '';
        tab.title = 'Дефолтные настройки';
    }
}
function updateLines(key) {
    const editor = document.getElementById(key + 'Editor');
    const lines = document.getElementById(key + 'Lines');
    const count = editor.value.split('\n').length;
    lines.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
}

function validate(key) {
    const editor = document.getElementById(key + 'Editor');
    const errorEl = document.getElementById(key + 'Error');
    try {
        JSON.parse(editor.value);
        errorEl.textContent = '';
        errorEl.classList.remove('visible');
        showToast('✓ JSON корректный', 'success');
        return true;
    } catch (e) {
        errorEl.textContent = '✗ ' + e.message;
        errorEl.classList.add('visible');
        showToast('Ошибка в JSON', 'error');
        return false;
    }
}

function saveOne(key) {
    if (!validate(key)) return;
    const value = JSON.parse(document.getElementById(key + 'Editor').value);
    chrome.storage.local.set({ [key]: value }, () => {
        setEditor(key, value, true);
        setStatus('сохранено', true);
        showToast('💾 ' + key + ' сохранён', 'success');
    });
}

function resetOne(key) {
    const def = key === 'sites' ? defaultSites : defaultUnits;
    chrome.storage.local.remove(key, () => {
        setEditor(key, def, false);
        document.getElementById(key + 'Error').classList.remove('visible');
        setStatus('сброшено', false);
        showToast('↺ ' + key + ' сброшен к дефолту', 'success');
    });
}

function saveAll() {
    if (!validate('sites') || !validate('units')) return;
    const sites = JSON.parse(document.getElementById('sitesEditor').value);
    const units = JSON.parse(document.getElementById('unitsEditor').value);
    chrome.storage.local.set({ sites, units }, () => {
        setEditor('sites', sites, true);
        setEditor('units', units, true);
        setStatus('всё сохранено', true);
        showToast('💾 Все настройки сохранены', 'success');
    });
}

function resetAll() {
    chrome.storage.local.remove(['sites', 'units'], () => {
        setEditor('sites', defaultSites, false);
        setEditor('units', defaultUnits, false);
        document.getElementById('sitesError').classList.remove('visible');
        document.getElementById('unitsError').classList.remove('visible');
        setStatus('сброшено к стандартным', false);
        showToast('↺ Всё сброшено к стандартным', 'success');
    });
}

function setStatus(text, saved) {
    document.getElementById('statusText').textContent = text;
    document.getElementById('statusDot').className = 'status-dot' + (saved ? ' saved' : '');
}

let toastTimer = null;
function showToast(msg, type = '') {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = 'toast show ' + type;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.className = 'toast'; }, 2500);
}

// Переключение вкладок
document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        const key = tab.dataset.tab;
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById('panel-' + key).classList.add('active');
    });
});

// Привязка кнопок
document.getElementById('sitesEditor').addEventListener('input', () => updateLines('sites'));
document.getElementById('unitsEditor').addEventListener('input', () => updateLines('units'));

document.getElementById('sitesValidate').addEventListener('click', () => validate('sites'));
document.getElementById('sitesSave').addEventListener('click', () => saveOne('sites'));
document.getElementById('sitesReset').addEventListener('click', () => resetOne('sites'));

document.getElementById('unitsValidate').addEventListener('click', () => validate('units'));
document.getElementById('unitsSave').addEventListener('click', () => saveOne('units'));
document.getElementById('unitsReset').addEventListener('click', () => resetOne('units'));

document.getElementById('saveAll').addEventListener('click', saveAll);
document.getElementById('resetAll').addEventListener('click', resetAll);

['sites', 'units'].forEach(key => {
    const editor = document.getElementById(key + 'Editor');
    const lines = document.getElementById(key + 'Lines');
    editor.addEventListener('scroll', () => {
        lines.scrollTop = editor.scrollTop;
    });
});

document.getElementById('clearIndexedDB').addEventListener('click', () => {
    if (!confirm('Удалить все сохранённые товары? Это действие необратимо.')) return;
    const req = indexedDB.deleteDatabase('ShoppingSorterDB');
    req.onsuccess = () => showToast('✅ Хранилище очищено', 'success');
    req.onerror = () => showToast('❌ Ошибка очистки', 'error');
    req.onblocked = () => showToast('⚠️ Закройте все вкладки с расширением и повторите', 'error');
});

init();