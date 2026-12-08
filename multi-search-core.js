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
const MULTI_SEARCH_COLLECTION_KEY = 'multiSearchCollection';
const MULTI_SEARCH_COLLECTION_MAX_RECORDS = 5000;
const MULTI_SEARCH_ROTATE_MS = 4000;     // сколько вкладка остаётся видимой, пока другие ждут очереди
const MULTI_SEARCH_DATA_PREFIX = 'multiSearchData:';
// Пока статус не из этого списка, вкладка ещё работает и ей нужна очередь на показ.
const MULTI_SEARCH_ACTIVE_STATUSES = ['loading', 'collecting'];

function normalizeMultiSearchParallelLimit(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return MULTI_SEARCH_MAX_PARALLEL_DEFAULT;
    return Math.max(1, Math.floor(number));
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

// ─── Защита от дубликатов карточек ────────────────────────────────────────────
// Одна и та же карточка может прийти из автосбора (siteId сайта поиска) и из ручного сбора
// (siteId 'manual:<хост>'), с разными формами ключа. Поэтому сравниваем не ключ, а «личность» карточки.
// Порядок надёжности: id (ключ вида 'id:…') → ссылка (путь без параметров) → картинка или «название + цена».
// Решает первый уровень, на котором есть значение у обеих карточек; на слабом уровне достаточно совпадения
// картинки ИЛИ названия с ценой. Сравниваются только карточки одного магазина (хоста).
const MULTI_SEARCH_PLACEHOLDER_IMAGE = /placeholder|blank|spacer|noimage|no-image|no_image|lazy|blur|tiny|1x1|pixel|stub/i;

function multiSearchHost(value) {
    const text = String(value ?? '').trim();
    if (!text) return '';
    try {
        const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text);
        return url.hostname.toLowerCase().replace(/^www\./, '');
    } catch { return ''; }
}

function multiSearchRecordIdentity(record) {
    const r = record || {};
    const key = String(r.key ?? '');
    let host = multiSearchHost(r.host);
    if (!host) host = multiSearchHost(r.url);
    if (!host && String(r.siteId || '').startsWith('manual:')) host = multiSearchHost(String(r.siteId).slice(7));
    const id = String(r.id ?? '') || (key.startsWith('id:') ? key.slice(3) : '');
    let url = '';
    if (r.url) {
        try {
            const parsed = new URL(r.url, 'https://' + (host || 'unknown.invalid'));
            const path = parsed.pathname.replace(/\/+$/, '');
            url = path.length > 1 ? path : parsed.pathname + parsed.search;
        } catch { url = String(r.url).split(/[?#]/)[0]; }
        if (url === '/' || url === '') url = '';
    }
    let image = '';
    const rawImage = String(r.image || '');
    if (/^https?:/i.test(rawImage) && !MULTI_SEARCH_PLACEHOLDER_IMAGE.test(rawImage)) image = rawImage.split(/[?#]/)[0];
    const title = String(r.title ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    const price = r.price === null || r.price === undefined || r.price === '' || !Number.isFinite(Number(r.price)) ? null : Number(r.price);
    const titlePrice = title.length >= 3 && price !== null ? title + '|' + price : '';
    return {host, id, url, image, titlePrice};
}

function sameMultiSearchRecord(a, b) {
    if (!a || !b) return false;
    if (a.key && a.key === b.key && (a.siteId || '') === (b.siteId || '')) return true;
    const ia = multiSearchRecordIdentity(a);
    const ib = multiSearchRecordIdentity(b);
    if (ia.host !== ib.host) return false;
    if (ia.id && ib.id) return ia.id === ib.id;
    if (ia.url && ib.url) return ia.url === ib.url;
    return (!!ia.image && ia.image === ib.image) || (!!ia.titlePrice && ia.titlePrice === ib.titlePrice);
}

// Индекс для быстрого поиска совпадения среди тысяч карточек: кандидаты по любому признаку, затем точная проверка.
function createMultiSearchIdentityIndex() {
    const maps = {key: new Map(), id: new Map(), url: new Map(), image: new Map(), titlePrice: new Map()};
    const put = (map, token, record) => {
        if (!token) return;
        const list = map.get(token);
        if (list) { if (!list.includes(record)) list.push(record); } else map.set(token, [record]);
    };
    const tokens = record => {
        const i = multiSearchRecordIdentity(record);
        return {
            key: record.key ? (record.siteId || '') + '|' + record.key : '',
            id: i.id ? i.host + '|' + i.id : '',
            url: i.url ? i.host + '|' + i.url : '',
            image: i.image ? i.host + '|' + i.image : '',
            titlePrice: i.titlePrice ? i.host + '|' + i.titlePrice : ''
        };
    };
    return {
        add(record) { const t = tokens(record); for (const name of Object.keys(maps)) put(maps[name], t[name], record); },
        find(record) {
            const t = tokens(record);
            for (const name of Object.keys(maps)) {
                for (const candidate of maps[name].get(t[name]) || []) {
                    if (candidate !== record && sameMultiSearchRecord(candidate, record)) return candidate;
                }
            }
            return null;
        }
    };
}

// Новые непустые поля заменяют старые; «личность» записи (ключ, сайт, запрос, время добавления) остаётся первой.
function combineMultiSearchRecords(old, fresh) {
    const keep = {key: old.key, siteId: old.siteId, siteName: old.siteName, sourceQuery: old.sourceQuery, addedAt: old.addedAt};
    for (const [field, value] of Object.entries(fresh || {})) {
        if (value === null || value === undefined || value === '') continue;
        old[field] = value;
    }
    for (const [field, value] of Object.entries(keep)) if (value !== undefined) old[field] = value;
    return old;
}

// Сливает карточки коллекции: дубликаты (в том числе уже накопленные раньше) схлопываются в одну запись,
// порядок — по первому появлению. Лимит оставляет самые свежие записи.
function mergeMultiSearchCollectionRecords(existing, incoming, limit = MULTI_SEARCH_COLLECTION_MAX_RECORDS) {
    const records = [];
    const index = createMultiSearchIdentityIndex();
    let duplicates = 0;
    for (const raw of [...(existing || []), ...(incoming || [])]) {
        if (!raw || typeof raw !== 'object') continue;
        const record = {...raw};
        const match = index.find(record);
        if (match) { combineMultiSearchRecords(match, record); index.add(match); duplicates++; continue; }
        records.push(record);
        index.add(record);
    }
    return {records: records.slice(-limit), duplicates};
}

// Добавляет/обновляет карточки по ключу. Порядок — порядок первого появления; сверх лимита новые отбрасываются.
function mergeMultiSearchRecords(existing, incoming, limit = MULTI_SEARCH_MAX_TILES_PER_SITE) {
    const byKey = new Map();
    const index = createMultiSearchIdentityIndex();
    for (const record of existing || []) if (record?.key) { byKey.set(record.key, record); index.add(record); }
    let overflow = false;
    for (const raw of incoming || []) {
        const record = normalizeMultiSearchRecord(raw);
        if (!record) continue;
        // Ключ карточки мог измениться (сайт дорисовал ссылку или id): обновляем уже имеющуюся запись, а не добавляем новую.
        const twin = byKey.has(record.key) ? null : index.find(record);
        if (twin) record.key = twin.key;
        if (!byKey.has(record.key) && byKey.size >= limit) { overflow = true; continue; }
        byKey.set(record.key, record);
        index.add(record);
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
