// Проверка обновлений расширения по GitHub. Подключается обычным скриптом в popup.html, settings.html
// и через importScripts в background.js. Расширение, загруженное из папки, не может заменить свои файлы,
// поэтому здесь только сравнение версий: пользователь скачивает новую версию и перезагружает расширение.
// Репозиторий вшит в код константой ниже («владелец/репозиторий») и пользователю недоступен: обновление
// ставится поверх файлов расширения, поэтому источник должен задавать только автор.

const UPDATE_DEFAULT_REPO = 'Witdo0192/shopping-sorter';
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPDATE_INFO_KEY = 'updateInfo';

// '22.10.1' → [22, 10, 1]; пустой массив, если чисел нет. Приставка «v» и хвосты («-beta») отбрасываются.
function parseVersionParts(value) {
    const match = String(value ?? '').match(/\d+(?:\.\d+)*/);
    return match ? match[0].split('.').map(Number) : [];
}

// 1 — a новее b, -1 — старше, 0 — равны (недостающие части считаются нулями: 22.9 = 22.9.0).
function compareVersions(a, b) {
    const left = parseVersionParts(a), right = parseVersionParts(b);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const diff = (left[i] || 0) - (right[i] || 0);
        if (diff) return diff > 0 ? 1 : -1;
    }
    return 0;
}

// Принимает «владелец/репозиторий» или ссылку на GitHub; возвращает «владелец/репозиторий» или ''.
function normalizeUpdateRepo(input) {
    let text = String(input ?? '').trim();
    text = text.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/[?#].*$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
    const match = text.match(/^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})/);
    return match ? `${match[1]}/${match[2]}` : '';
}

// Последняя версия из релиза GitHub; если релизов нет (404) — из manifest.json основной ветки.
async function fetchLatestVersionInfo(repo, fetchFn = fetch) {
    const options = {credentials: 'omit', cache: 'no-store', headers: {Accept: 'application/vnd.github+json'}};
    const release = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, options);
    if (release.ok) {
        const data = await release.json();
        const asset = (data.assets || []).find(a => /\.zip$/i.test(a?.name || ''));
        return {
            version: String(data.tag_name || data.name || ''),
            url: data.html_url || `https://github.com/${repo}/releases`,
            downloadUrl: asset?.browser_download_url || data.zipball_url || data.html_url || `https://github.com/${repo}/releases`,
            notes: String(data.body || '').slice(0, 600),
            source: 'release'
        };
    }
    if (release.status !== 404) throw new Error(`GitHub ответил ${release.status}`);
    const raw = await fetchFn(`https://raw.githubusercontent.com/${repo}/HEAD/manifest.json`, {credentials: 'omit', cache: 'no-store'});
    if (!raw.ok) throw new Error(raw.status === 404 ? 'Репозиторий не найден или в нём нет релизов и manifest.json' : `GitHub ответил ${raw.status}`);
    const manifest = await raw.json();
    return {
        version: String(manifest.version || ''),
        url: `https://github.com/${repo}`,
        downloadUrl: `https://github.com/${repo}/archive/HEAD.zip`,
        notes: '',
        source: 'manifest'
    };
}

function updateResultFrom(info, currentVersion) {
    const newer = compareVersions(info.latest, currentVersion) > 0;
    return {status: newer ? 'newer' : 'current', current: currentVersion, latest: info.latest, url: info.url,
        downloadUrl: info.downloadUrl, notes: info.notes, checkedAt: info.checkedAt, repo: info.repo};
}

// Возвращает {status: 'norepo' | 'error' | 'current' | 'newer', ...}. Без force повторный запрос
// к GitHub не чаще раза в сутки: используется сохранённый результат.
async function checkForUpdate({force = false, fetchFn = fetch, storage = chrome.storage.local, currentVersion = chrome.runtime.getManifest().version, now = Date.now()} = {}) {
    const stored = await storage.get([UPDATE_INFO_KEY]);
    const repo = normalizeUpdateRepo(UPDATE_DEFAULT_REPO);
    if (!repo) return {status: 'norepo', current: currentVersion};
    const cached = stored[UPDATE_INFO_KEY];
    if (!force && cached && cached.repo === repo && now - cached.checkedAt < UPDATE_CHECK_INTERVAL_MS) {
        return updateResultFrom(cached, currentVersion);
    }
    try {
        const latest = await fetchLatestVersionInfo(repo, fetchFn);
        if (!parseVersionParts(latest.version).length) throw new Error('Не удалось определить версию в репозитории');
        const info = {repo, checkedAt: now, latest: latest.version, url: latest.url, downloadUrl: latest.downloadUrl, notes: latest.notes};
        await storage.set({[UPDATE_INFO_KEY]: info});
        return updateResultFrom(info, currentVersion);
    } catch (error) {
        return {status: 'error', current: currentVersion, message: String(error?.message || error)};
    }
}

// Сохранённый результат без обращения к сети (для показа при открытии popup).
async function getCachedUpdateResult({storage = chrome.storage.local, currentVersion = chrome.runtime.getManifest().version} = {}) {
    const stored = await storage.get([UPDATE_INFO_KEY]);
    const repo = normalizeUpdateRepo(UPDATE_DEFAULT_REPO);
    const cached = stored[UPDATE_INFO_KEY];
    if (!repo) return {status: 'norepo', current: currentVersion};
    return cached && cached.repo === repo ? updateResultFrom(cached, currentVersion) : {status: 'unknown', current: currentVersion};
}

// Значок «↑» на иконке расширения, пока доступна новая версия.
function applyUpdateBadge(result, action = chrome.action) {
    try {
        if (result?.status === 'newer') {
            action.setBadgeText({text: '↑'});
            action.setBadgeBackgroundColor?.({color: '#ff9800'});
            action.setTitle?.({title: `Доступна версия ${result.latest}`});
        } else if (result?.status === 'current') {
            action.setBadgeText({text: ''});
            action.setTitle?.({title: 'Сортировать по цене'});
        }
    } catch { /* значок необязателен */ }
}

// Ссылка на страницу проекта на GitHub (или '', если репозиторий не задан).
function getProjectUrl() {
    const repo = normalizeUpdateRepo(UPDATE_DEFAULT_REPO);
    return repo ? `https://github.com/${repo}` : '';
}

function describeUpdateResult(result) {
    switch (result?.status) {
        case 'newer': return `⬆️ Доступна версия ${String(result.latest).replace(/^v/i, '')} (установлена ${result.current})`;
        case 'current': return `✅ Установлена последняя версия ${result.current}`;
        case 'norepo': return `Версия ${result?.current ?? ''}. Проверка обновлений для этой сборки не настроена`;
        case 'error': return `⚠️ Не удалось проверить: ${result.message}`;
        default: return `Версия ${result?.current ?? ''}`;
    }
}
