// Поиск товара на нескольких сайтах: чистая логика без DOM и chrome API.
// Подключается в multi-search.html обычным скриптом и проверяется в tests/multi-search.test.cjs.
// Хранилище chrome.storage.local: searchSites (сайты) и savedShopSearches (сохранённые запросы).
// Не путать с savedSearchQueries — это фильтры внутри панели товаров (ui/saved-queries.js).

const MULTI_SEARCH_QUERY_PLACEHOLDER = '{query}';
const MULTI_SEARCH_MAX_SITES = 50;
const MULTI_SEARCH_MAX_SAVED = 200;

// Примеры шаблонов для быстрого добавления. Магазины меняют адреса поиска,
// поэтому пользователь может исправить шаблон после добавления.
const MULTI_SEARCH_PRESETS = [
    {name: 'Ozon', template: 'https://www.ozon.ru/search/?text={query}'},
    {name: 'Wildberries', template: 'https://www.wildberries.ru/catalog/0/search.aspx?search={query}'},
    {name: 'Яндекс Маркет', template: 'https://market.yandex.ru/search?text={query}'},
    {name: 'Мегамаркет', template: 'https://megamarket.ru/catalog/?q={query}'},
    {name: 'Lamoda', template: 'https://www.lamoda.ru/catalogsearch/result/?q={query}'},
    {name: 'AliExpress', template: 'https://aliexpress.ru/wholesale?SearchText={query}'}
];

function makeMultiSearchId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Возвращает {ok:true, template} или {ok:false, error}. Допустимы только http/https
// и обязательно {query}: адрес без подстановки открывал бы одну и ту же страницу.
function validateSearchTemplate(rawTemplate) {
    const template = String(rawTemplate ?? '').trim();
    if (!template) return {ok: false, error: 'Укажите адрес поиска'};
    if (!template.includes(MULTI_SEARCH_QUERY_PLACEHOLDER)) {
        return {ok: false, error: 'В адресе должно быть {query} на месте искомого слова'};
    }
    let url;
    try {
        url = new URL(template.split(MULTI_SEARCH_QUERY_PLACEHOLDER).join('test'));
    } catch {
        return {ok: false, error: 'Адрес не похож на ссылку (нужно https://…)'};
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return {ok: false, error: 'Допустимы только адреса http:// и https://'};
    }
    return {ok: true, template};
}

// Подставляет закодированный запрос во все вхождения {query}.
// Возвращает строку-адрес или null, если шаблон или запрос непригодны.
function buildSearchUrl(template, query) {
    const text = String(query ?? '').trim().replace(/\s+/g, ' ');
    if (!text || !validateSearchTemplate(template).ok) return null;
    return String(template).trim().split(MULTI_SEARCH_QUERY_PLACEHOLDER).join(encodeURIComponent(text));
}

function normalizeSearchSites(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const sites = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const checked = validateSearchTemplate(item.template);
        const name = String(item.name ?? '').trim();
        if (!checked.ok || !name) continue;
        let id = typeof item.id === 'string' && item.id ? item.id : makeMultiSearchId();
        while (seen.has(id)) id = makeMultiSearchId();
        seen.add(id);
        sites.push({id, name, template: checked.template, enabled: item.enabled !== false});
        if (sites.length >= MULTI_SEARCH_MAX_SITES) break;
    }
    return sites;
}

// siteIds: массив id сайтов, выбранных при сохранении, либо null — «как отмечено сейчас».
function normalizeSavedShopSearches(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const items = [];
    for (const item of raw) {
        if (!item || typeof item.query !== 'string') continue;
        const query = item.query.trim().replace(/\s+/g, ' ');
        if (!query) continue;
        const key = query.toLocaleLowerCase('ru-RU');
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
            id: typeof item.id === 'string' && item.id ? item.id : makeMultiSearchId(),
            query,
            siteIds: Array.isArray(item.siteIds) ? item.siteIds.filter(id => typeof id === 'string') : null
        });
        if (items.length >= MULTI_SEARCH_MAX_SAVED) break;
    }
    return items;
}

// Добавляет запрос или обновляет выбор сайтов у уже сохранённого (без учёта регистра). Новые — сверху.
function upsertSavedShopSearch(list, query, siteIds) {
    const text = String(query ?? '').trim().replace(/\s+/g, ' ');
    if (!text) return normalizeSavedShopSearches(list);
    const key = text.toLocaleLowerCase('ru-RU');
    const current = normalizeSavedShopSearches(list);
    const index = current.findIndex(x => x.query.toLocaleLowerCase('ru-RU') === key);
    const item = {id: index >= 0 ? current[index].id : makeMultiSearchId(), query: text, siteIds: Array.isArray(siteIds) ? siteIds : null};
    if (index >= 0) current.splice(index, 1);
    current.unshift(item);
    return current.slice(0, MULTI_SEARCH_MAX_SAVED);
}

// Адреса для открытия: по выбранным сайтам, в порядке списка.
function buildSearchTargets(sites, selectedIds, query) {
    const selected = new Set(selectedIds);
    const targets = [];
    for (const site of sites) {
        if (!selected.has(site.id)) continue;
        const url = buildSearchUrl(site.template, query);
        if (url) targets.push({id: site.id, name: site.name, url});
    }
    return targets;
}

// ─── Автосбор товаров с нескольких сайтов ─────────────────────────────────────
// Вкладки поиска открываются в отдельном окне, каждая сама прокручивается и шлёт карточки
// в фон (multi-search-runs.js); страница multi-results.html показывает всё вместе.
// Хранилище chrome.storage.local: multiSearchRun (запуск и статусы сайтов) и
// multiSearchData:<runId>:<siteId> ({records:[...]}, карточки одного сайта).

const MULTI_SEARCH_MAX_TILES_PER_SITE = 1000;
const MULTI_SEARCH_MAX_PARALLEL_DEFAULT = 2;
const MULTI_SEARCH_MAX_PARALLEL_LIMIT = 10;
const MULTI_SEARCH_COLLECTION_KEY = 'multiSearchCollection';
const MULTI_SEARCH_COLLECTION_MAX_RECORDS = 5000;
const MULTI_SEARCH_ROTATE_MS = 4000;     // сколько вкладка остаётся видимой, пока другие ждут очереди
const MULTI_SEARCH_DATA_PREFIX = 'multiSearchData:';
// Пока статус не из этого списка, вкладка ещё работает и ей нужна очередь на показ.
const MULTI_SEARCH_ACTIVE_STATUSES = ['loading', 'collecting'];

function normalizeMultiSearchParallelLimit(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return MULTI_SEARCH_MAX_PARALLEL_DEFAULT;
    return Math.max(1, Math.min(MULTI_SEARCH_MAX_PARALLEL_LIMIT, Math.floor(number)));
}

function multiSearchDataKey(runId, siteId) {
    return MULTI_SEARCH_DATA_PREFIX + runId + ':' + siteId;
}

function isMultiSearchSiteActive(site) {
    return MULTI_SEARCH_ACTIVE_STATUSES.includes(site?.status);
}

// Карточка сайта: ключ, название, цена, рейтинг, отзывы, доставка, ссылка, картинка, валюта.
// Обрезаем строки и отбрасываем записи без ключа и названия: хранилище ограничено 10 МБ.
function normalizeMultiSearchRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const key = String(raw.key ?? '').slice(0, 300);
    const title = String(raw.title ?? '').slice(0, 300);
    if (!key || !title) return null;
    const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) ? null : Number(value);
    const text = (value, max) => { const s = String(value ?? ''); return s.length > max ? '' : s; };
    return {
        key, title,
        price: num(raw.price),
        rating: num(raw.rating),
        reviews: num(raw.reviews),
        delivery: num(raw.delivery),
        url: text(raw.url, 600),
        image: /^https?:/i.test(raw.image || '') ? text(raw.image, 600) : '',
        currency: String(raw.currency ?? '').slice(0, 3)
    };
}

// Добавляет/обновляет карточки по ключу. Порядок — порядок первого появления; сверх лимита новые отбрасываются.
function mergeMultiSearchRecords(existing, incoming, limit = MULTI_SEARCH_MAX_TILES_PER_SITE) {
    const byKey = new Map();
    for (const record of existing || []) if (record?.key) byKey.set(record.key, record);
    let overflow = false;
    for (const raw of incoming || []) {
        const record = normalizeMultiSearchRecord(raw);
        if (!record) continue;
        if (!byKey.has(record.key) && byKey.size >= limit) { overflow = true; continue; }
        byKey.set(record.key, record);
    }
    return {records: [...byKey.values()], overflow};
}

// Какую вкладку показать следующей. Идёт по кругу после текущей активной среди ещё работающих.
// Возвращает tabId или null (переключать нечего или текущая вкладка единственная работающая).
function pickNextRotationTab(sites, activeTabId, now, lastSwitchAt, sliceMs = MULTI_SEARCH_ROTATE_MS) {
    const list = (sites || []).filter(s => Number.isInteger(s.tabId));
    const working = list.filter(isMultiSearchSiteActive);
    if (!working.length) return null;
    const activeSite = list.find(s => s.tabId === activeTabId);
    const activeWorking = !!activeSite && isMultiSearchSiteActive(activeSite);
    if (activeWorking && working.length === 1) return null;
    if (activeWorking && now - lastSwitchAt < sliceMs) return null;
    const from = activeSite ? list.indexOf(activeSite) : -1;
    for (let step = 1; step <= list.length; step++) {
        const candidate = list[(from + step) % list.length];
        if (candidate.tabId !== activeTabId && isMultiSearchSiteActive(candidate)) return candidate.tabId;
    }
    return null;
}

// Итоговый статус сайта по причине остановки автопрокрутки.
function multiSearchStatusForReason(reason) {
    if (reason === 'done' || reason === 'limit' || reason === 'timeout') return 'done';
    if (reason === 'user' || reason === 'disabled') return 'stopped';
    return 'error';
}
