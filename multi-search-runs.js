// Фоновая часть автосбора: открывает окно с вкладками поиска, принимает карточки от вкладок,
// хранит их по сайтам и по очереди показывает вкладки (скрытая вкладка Chrome не рисуется,
// и сайт не подгружает карточки). Логика слияния и очереди — в multi-search-core.js.
// api — объект chrome (в тестах подменяется); все записи в хранилище идут через одну очередь.
function createMultiSearchRuns(api) {
    let queue = Promise.resolve();
    let lastSwitchAt = 0;
    const enqueue = task => {
        const result = queue.then(task);
        queue = result.catch(() => {});
        return result;
    };
    const readRun = async () => (await api.storage.local.get('multiSearchRun')).multiSearchRun || null;
    const writeRun = run => api.storage.local.set({multiSearchRun: run});

    async function clearOldData() {
        const all = await api.storage.local.get(null);
        const stale = Object.keys(all).filter(key => key.startsWith(MULTI_SEARCH_DATA_PREFIX));
        if (stale.length) await api.storage.local.remove(stale);
    }

    // sites: [{siteId, name, url}]. Окно создаётся без фокуса, чтобы не мешать пользователю.
    function start(message) {
        return enqueue(async () => {
            const sites = (message.sites || []).filter(s => s && s.siteId && /^https?:/i.test(s.url || ''));
            if (!sites.length) return {ok: false, error: 'no-sites'};
            await clearOldData();
            const settings = await api.storage.local.get(['multiSearchParallelLimit', MULTI_SEARCH_COLLECTION_KEY]);
            const parallelLimit = normalizeMultiSearchParallelLimit(settings.multiSearchParallelLimit);
            const urls = sites.map(s => s.url);
            let win;
            try {
                win = await api.windows.create({url: urls, focused: false, width: 1100, height: 800, left: 60, top: 60});
            } catch {
                // Размер не поместился на экран — пусть Chrome выберет его сам.
                win = await api.windows.create({url: urls, focused: false});
            }
            const tabs = win.tabs || [];
            const run = {
                runId: makeMultiSearchId(),
                query: String(message.query || ''),
                startedAt: Date.now(),
                windowId: win.id,
                parallelLimit,
                sites: sites.map((s, index) => ({
                    siteId: s.siteId, name: s.name, url: s.url,
                    tabId: tabs[index]?.id ?? null,
                    status: tabs[index] ? (index < parallelLimit ? 'loading' : 'queued') : 'error', reason: null, count: 0
                }))
            };
            await writeRun(run);
            lastSwitchAt = Date.now();
            return {ok: true, runId: run.runId, windowId: win.id};
        });
    }

    // Идёт через ту же очередь: вкладка может спросить о роли, пока запуск ещё записывается.
    function hello(tabId) {
        return enqueue(async () => {
            const run = await readRun();
            const site = run?.sites.find(s => s.tabId === tabId);
            if (!site) return {role: null};
            // Если пользователь перешёл на следующую страницу магазина после завершения
            // автосбора, продолжаем тот же запуск и дополняем активную коллекцию.
            if (site.status === 'done') {
                const stored = await api.storage.local.get(MULTI_SEARCH_COLLECTION_KEY);
                if (stored[MULTI_SEARCH_COLLECTION_KEY]?.id) {
                    const activeCount = run.sites.filter(isMultiSearchSiteActive).length;
                    site.status = activeCount < run.parallelLimit ? 'loading' : 'queued';
                    await writeRun(run);
                }
            }
            return {role: {runId: run.runId, siteId: site.siteId, siteName: site.name, autoStart: site.status === 'loading' || site.status === 'collecting', maxTiles: MULTI_SEARCH_MAX_TILES_PER_SITE}};
        });
    }

    function progress(tabId, message) {
        return enqueue(async () => {
            const run = await readRun();
            const site = run?.sites.find(s => s.tabId === tabId);
            if (!site) return {ok: false};
            if (Array.isArray(message.records) && message.records.length) {
                const dataKey = multiSearchDataKey(run.runId, site.siteId);
                const existing = (await api.storage.local.get(dataKey))[dataKey]?.records || [];
                const merged = mergeMultiSearchRecords(existing, message.records);
                try {
                    await api.storage.local.set({[dataKey]: {records: merged.records}});
                    site.count = merged.records.length;
                } catch {
                    site.status = 'error';
                    site.reason = 'quota';
                }
            }
            if (site.reason !== 'quota') {
                // phase приходит от вкладки; 'finished' переводится в итоговый статус по причине остановки прокрутки.
                const status = message.phase === 'finished' ? multiSearchStatusForReason(message.reason)
                    : ['collecting', 'unsupported', 'empty', 'error'].includes(message.phase) ? message.phase : null;
                if (status) { site.status = status; site.reason = message.reason || null; }
                else if (site.status === 'loading') site.status = 'collecting';
            }
            await writeRun(run);
            if (Array.isArray(message.records) && message.records.length) {
                try { await appendToCollection(run, site, message.records); }
                catch { run.collectionWarning = 'quota'; await writeRun(run); }
            }
            const nextQueued = run.sites.find(s => s.status === 'queued');
            const activeCount = run.sites.filter(isMultiSearchSiteActive).length;
            if (nextQueued && activeCount < run.parallelLimit) {
                nextQueued.status = 'loading';
                await writeRun(run);
                if (Number.isInteger(nextQueued.tabId)) {
                    api.tabs.sendMessage(nextQueued.tabId, {action: 'multiSearchResume'}).catch(() => {});
                }
            }
            return {ok: true, run};
        }).then(async result => {
            if (result.ok) await rotate(result.run);
            return {ok: result.ok};
        });
    }

    async function appendToCollection(run, site, records) {
        const stored = await api.storage.local.get(MULTI_SEARCH_COLLECTION_KEY);
        const collection = stored[MULTI_SEARCH_COLLECTION_KEY];
        if (!collection || !collection.id) return;
        const incoming = records.map(record => ({...record, siteId: site.siteId, siteName: site.name, sourceQuery: run.query, addedAt: Date.now()}));
        const byKey = new Map((collection.records || []).map(record => [record.siteId + '|' + record.key, record]));
        for (const record of incoming) byKey.set(record.siteId + '|' + record.key, record);
        collection.records = [...byKey.values()].slice(-MULTI_SEARCH_COLLECTION_MAX_RECORDS);
        collection.updatedAt = Date.now();
        await api.storage.local.set({[MULTI_SEARCH_COLLECTION_KEY]: collection});
    }

    function createCollection() {
        // Совместимость со старым действием: теперь это очистка единственной коллекции.
        return clearCollection();
    }

    function clearCollection() {
        return enqueue(async () => {
            const collection = {id: makeMultiSearchId(), createdAt: Date.now(), updatedAt: Date.now(), records: []};
            await api.storage.local.set({[MULTI_SEARCH_COLLECTION_KEY]: collection});
            return {ok: true, collection};
        });
    }

    async function appendManualCollection(records, sender) {
        return enqueue(async () => {
            // Проверка в фоне обязательна: сообщение могло быть отправлено другой
            // вкладкой непосредственно перед выключением общего переключателя.
            const settings = await api.storage.local.get(['manualCollectionEnabled', MULTI_SEARCH_COLLECTION_KEY]);
            if (settings.manualCollectionEnabled !== true) return {ok: false, disabled: true};
            const collection = settings[MULTI_SEARCH_COLLECTION_KEY];
            if (!collection?.id || !Array.isArray(records) || !records.length) return {ok: false};
            // Принимать ручной сбор можно только от обычных HTTP(S)-страниц магазинов.
            // Страницы расширения показывают уже собранные карточки и не должны читать сами себя.
            let pageUrl;
            try { pageUrl = new URL(sender?.tab?.url || ''); } catch { return {ok: false, ignored: 'invalid-origin'}; }
            if (!['http:', 'https:'].includes(pageUrl.protocol) || !pageUrl.hostname) {
                return {ok: false, ignored: 'internal-page'};
            }
            const host = pageUrl.hostname.toLowerCase();
            const siteId = 'manual:' + host;
            const now = Date.now();
            const incomingByKey = new Map();
            for (const record of records) {
                if (!record?.key || !record?.title) continue;
                incomingByKey.set(String(record.key), {
                    ...record, key: String(record.key), siteId, siteName: host,
                    sourceQuery: 'Ручной поиск', addedAt: now
                });
            }
            const incoming = [...incomingByKey.values()];
            const byKey = new Map((collection.records || []).map(record => [record.siteId + '|' + record.key, record]));
            for (const record of incoming) byKey.set(siteId + '|' + record.key, record);
            collection.records = [...byKey.values()].slice(-MULTI_SEARCH_COLLECTION_MAX_RECORDS);
            collection.updatedAt = now;
            await api.storage.local.set({[MULTI_SEARCH_COLLECTION_KEY]: collection});
            return {ok: true, count: incoming.length};
        });
    }

    async function removeCollectionRecords(keys) {
        return enqueue(async () => {
            const uniqueKeys = new Set((Array.isArray(keys) ? keys : [])
                .filter(key => typeof key === 'string' && key.length > 0));
            if (!uniqueKeys.size) return {ok: false, removed: 0};
            const stored = await api.storage.local.get(MULTI_SEARCH_COLLECTION_KEY);
            const collection = stored[MULTI_SEARCH_COLLECTION_KEY];
            if (!collection?.id || !Array.isArray(collection.records)) return {ok: true, removed: 0};
            const before = collection.records.length;
            collection.records = collection.records.filter(record =>
                !uniqueKeys.has(String(record.siteId || 'collection') + '|' + String(record.key || ''))
            );
            const removed = before - collection.records.length;
            if (removed) {
                collection.updatedAt = Date.now();
                await api.storage.local.set({[MULTI_SEARCH_COLLECTION_KEY]: collection});
            }
            return {ok: true, removed};
        });
    }

    async function ensureCollection() {
        const stored = await api.storage.local.get(MULTI_SEARCH_COLLECTION_KEY);
        const existing = stored[MULTI_SEARCH_COLLECTION_KEY];
        if (existing?.id) {
            // Удаляем артефакты старой ошибки 22.3: карточки, которые служебная
            // страница расширения записала как источник unknown.
            const cleanRecords = (existing.records || []).filter(record =>
                record?.siteId !== 'manual:unknown' && String(record?.siteName || '').toLowerCase() !== 'unknown'
            );
            if (cleanRecords.length !== (existing.records || []).length) {
                existing.records = cleanRecords;
                existing.updatedAt = Date.now();
                await api.storage.local.set({[MULTI_SEARCH_COLLECTION_KEY]: existing});
            }
            return existing;
        }
        const collection = {id: makeMultiSearchId(), createdAt: Date.now(), updatedAt: Date.now(), records: []};
        await api.storage.local.set({[MULTI_SEARCH_COLLECTION_KEY]: collection});
        return collection;
    }

    // Показываем вкладки по очереди. Если пользователь смотрит окно сам (оно в фокусе), не трогаем.
    async function rotate(run) {
        if ((run.parallelLimit || 1) > 1) return;
        try {
            const win = await api.windows.get(run.windowId);
            if (!win || win.focused) return;
            const [active] = await api.tabs.query({windowId: run.windowId, active: true});
            const next = pickNextRotationTab(run.sites, active?.id, Date.now(), lastSwitchAt);
            if (next === null) return;
            lastSwitchAt = Date.now();
            await api.tabs.update(next, {active: true});
        } catch { /* окно закрыто пользователем */ }
    }

    function finishActive(status) {
        return enqueue(async () => {
            const run = await readRun();
            if (!run) return {ok: false};
            for (const site of run.sites) {
                const wasActive = isMultiSearchSiteActive(site);
                if (!wasActive && site.status !== 'queued') continue;
                site.status = status;
                if (status === 'stopped' && Number.isInteger(site.tabId) && wasActive) {
                    api.tabs.sendMessage(site.tabId, {action: 'stopAutoScroll'}).catch(() => {});
                }
            }
            await writeRun(run);
            return {ok: true, run};
        });
    }

    async function stop() { await finishActive('stopped'); return {ok: true}; }

    async function closeWindow() {
        const run = await readRun();
        if (!run) return {ok: false};
        await finishActive('closed');
        try { await api.windows.remove(run.windowId); } catch { /* уже закрыто */ }
        return {ok: true};
    }

    function onTabRemoved(tabId) {
        return enqueue(async () => {
            const run = await readRun();
            const site = run?.sites.find(s => s.tabId === tabId);
            if (!site || (!isMultiSearchSiteActive(site) && site.status !== 'queued')) return;
            site.status = 'closed';
            await writeRun(run);
        });
    }

    function install() {
        api.runtime.onMessage.addListener((message, sender, sendResponse) => {
            const action = message?.action;
            let task = null;
            if (action === 'multiSearchStart') task = start(message);
            else if (action === 'multiSearchHello') task = hello(sender.tab?.id);
            else if (action === 'multiSearchProgress') task = progress(sender.tab?.id, message);
            else if (action === 'multiSearchStop') task = stop();
            else if (action === 'multiSearchCloseWindow') task = closeWindow();
            else if (action === 'multiSearchNewCollection' || action === 'clearProductCollection') task = clearCollection();
            else if (action === 'appendManualCollection') task = appendManualCollection(message.records, sender);
            else if (action === 'removeCollectionRecords') task = removeCollectionRecords(message.keys);
            if (!task) return false;
            task.then(sendResponse, error => sendResponse({ok: false, error: String(error?.message || error)}));
            return true;
        });
        api.tabs.onRemoved.addListener(onTabRemoved);
        ensureCollection().catch(() => {});
    }

    return {install, start, hello, progress, stop, closeWindow, onTabRemoved, rotate, createCollection, clearCollection, appendManualCollection, removeCollectionRecords, ensureCollection};
}
