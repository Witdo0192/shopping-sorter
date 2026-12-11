// Страница общих результатов «Поиска на сайтах». Карточки, собранные вкладками поиска
// (multi-search-runs.js кладёт их в chrome.storage.local), превращаются в нормализованные
// карточки в seenTiles, поэтому работает обычная панель: фильтры, сортировка, сохранение.
// Скрипты панели подключены в multi-results.html перед этим файлом.
(function () {
    const STATUS_TEXT = {
        loading: '⏳ загрузка', queued: '⌛ в очереди', collecting: '⏬ сбор', done: '✅ готово', stopped: '⏹ остановлено',
        unsupported: '⚠️ сайт не распознан', empty: '⚠️ карточек нет (проверьте вкладку)',
        error: '❌ ошибка', closed: '✖ вкладка закрыта'
    };
    const ACTIVE = ['loading', 'collecting'];
    const REFRESH_MS = 2500;       // не чаще: перерисовка панели сбрасывает прокрутку списка
    const OPEN_WAIT_MS = 8000;     // сколько ждать первых карточек, прежде чем открыть пустую панель

    let run = null;
    const collectionOnly = new URLSearchParams(location.search).get('collection') === '1';
    const tileSignatures = new Map(); // составной ключ → подпись данных, по ней видим изменения
    let refreshTimer = null;
    let statusBar = null;
    let detailsOpen = false;

    function recordSignature(r) {
        return [r.title, r.price, r.rating, r.reviews, r.delivery, r.url, r.image].join('|');
    }

    function buildTile(record, site, compositeKey) {
        return buildCustomTileElement({
            key: compositeKey,
            sourceKey: record.key,
            title: record.title,
            price: record.price ?? 99999999,
            rating: record.rating, reviews: record.reviews, delivery: record.delivery,
            currency: record.currency || '₽',
            url: record.url, site: site.name, imgSrc: record.image
        }, 180);
    }

    // Возвращает число добавленных или изменённых карточек.
    async function syncFromStorage() {
        const all = await chrome.storage.local.get(null);
        run = collectionOnly ? null : (all.multiSearchRun || null);
        let changed = 0;
        // Карточки запуска; такие же карточки в общей коллекции (ручной сбор, другой siteId) не показываем повторно.
        const runIndex = createMultiSearchIdentityIndex();
        const runKeys = new Set();
        if (run) for (const site of run.sites) {
            for (const record of all['multiSearchData:' + run.runId + ':' + site.siteId]?.records || []) {
                runIndex.add({...record, siteId: site.siteId, host: multiSearchHost(site.url)});
                runKeys.add(site.siteId + '|' + record.key);
            }
        }
        if (run) for (const site of run.sites) {
            const records = all['multiSearchData:' + run.runId + ':' + site.siteId]?.records || [];
            for (const record of records) {
                const compositeKey = site.siteId + '|' + record.key;
                const signature = recordSignature(record);
                if (tileSignatures.get(compositeKey) === signature) continue;
                tileSignatures.set(compositeKey, signature);
                const tile = buildTile(record, site, compositeKey);
                if (typeof invalidateTileMetrics === 'function') invalidateTileMetrics(tile);
                seenTiles.set(compositeKey, tile);
                changed++;
            }
        }
        const collection = all.multiSearchCollection;
        const collectionKeys = new Set();
        for (const record of (collection?.records || [])) {
            const site = {siteId: record.siteId || 'collection', name: record.siteName || 'Магазин'};
            const compositeKey = site.siteId + '|' + record.key;
            collectionKeys.add(compositeKey);
            if (run && !runKeys.has(compositeKey) && runIndex.find({...record, siteId: record.siteId || 'collection'})) {
                tileSignatures.delete(compositeKey);
                seenTiles.delete(compositeKey);
                continue;
            }
            const signature = recordSignature(record);
            if (tileSignatures.get(compositeKey) === signature) continue;
            tileSignatures.set(compositeKey, signature);
            const tile = buildTile(record, site, compositeKey);
            if (typeof invalidateTileMetrics === 'function') invalidateTileMetrics(tile);
            seenTiles.set(compositeKey, tile);
            changed++;
        }
        // В режиме отдельной страницы коллекции синхронизируем не только
        // добавления/обновления, но и удаления записей из хранилища.
        if (collectionOnly) {
            for (const key of [...tileSignatures.keys()]) {
                if (collectionKeys.has(key)) continue;
                tileSignatures.delete(key);
                seenTiles.delete(key);
                changed++;
            }
        }
        if (changed && typeof queueSavedUpdatesFromNormalizedTiles === 'function') queueSavedUpdatesFromNormalizedTiles();
        return changed;
    }

    function send(action) {
        return new Promise(resolve => {
            try { chrome.runtime.sendMessage({ action }, answer => resolve(chrome.runtime.lastError ? null : answer)); }
            catch { resolve(null); }
        });
    }

    function button(text, onClick) {
        const el = document.createElement('button');
        el.type = 'button';
        el.textContent = text;
        el.style.cssText = 'margin-left:8px;padding:2px 10px;border:none;border-radius:12px;cursor:pointer;font:inherit;font-weight:600;background:#fff;color:#222;';
        el.addEventListener('click', onClick);
        return el;
    }

    function panelIsOpen() { return !!document.getElementById('products-sorted-popup'); }

    function openPanel() {
        let attempts = 0;
        const tryOpen = () => {
            attempts++;
            try {
                createSortedProductsPopup('asc');
                if (panelIsOpen()) return;
            } catch (error) {
                if (attempts >= 70) console.error('Не удалось открыть панель результатов:', error);
            }
            if (attempts < 70) setTimeout(tryOpen, 150);
        };
        tryOpen();
    }

    function renderStatusBar() {
        if (!run) return;
        if (!statusBar) {
            statusBar = document.createElement('div');
            statusBar.id = 'ss-multi-results-bar';
            statusBar.style.cssText = `position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:calc(100vw - 32px);
                background:rgba(33,33,33,.92);color:#fff;padding:7px 14px;border-radius:18px;font:12px/1.6 -apple-system,sans-serif;
                box-shadow:0 2px 10px rgba(0,0,0,.35);`;
            document.body.appendChild(statusBar);
        }
        const active = run.sites.filter(s => ACTIVE.includes(s.status)).length;
        const total = run.sites.reduce((sum, s) => sum + (s.count || 0), 0);
        const summary = document.createElement('span');
        summary.style.cursor = 'pointer';
        summary.title = 'Показать или скрыть сайты';
        summary.textContent = `🔍 «${run.query}»: ${total} товаров · ` +
            (active ? `идёт сбор (${active} из ${run.sites.length})` : 'сбор завершён');
        summary.addEventListener('click', () => { detailsOpen = !detailsOpen; renderStatusBar(); });
        statusBar.replaceChildren(summary);
        if (active) statusBar.appendChild(button('Стоп', () => send('multiSearchStop')));
        if (run.sites.some(s => s.status !== 'closed')) {
            statusBar.appendChild(button('Закрыть вкладки сбора', async () => { await send('multiSearchCloseWindow'); }));
        }
        if (!panelIsOpen()) statusBar.appendChild(button('📦 Открыть товары', openPanel));
        if (detailsOpen) {
            for (const site of run.sites) {
                const row = document.createElement('div');
                row.textContent = `${site.name}: ${site.count || 0} — ${STATUS_TEXT[site.status] || site.status}`;
                statusBar.appendChild(row);
            }
        }
    }

    async function refresh() {
        refreshTimer = null;
        const changed = await syncFromStorage();
        if (changed && panelIsOpen()) window._ssApplyFilters?.();
        renderStatusBar();
    }

    function scheduleRefresh() {
        if (!refreshTimer) refreshTimer = setTimeout(refresh, REFRESH_MS);
    }

    async function start() {
        await syncFromStorage();
        if (!run && !((await chrome.storage.local.get('multiSearchCollection')).multiSearchCollection?.records?.length)) {
            document.body.textContent = 'Нет данных сбора. Запустите поиск или создайте коллекцию на странице «Поиск на сайтах».';
            document.body.style.cssText = 'color:#fff;font:15px sans-serif;padding:24px;';
            return;
        }
        document.title = run ? `Результаты: ${run.query}` : 'Коллекция товаров';
        const waitStarted = Date.now();
        while (seenTiles.size === 0 && Date.now() - waitStarted < OPEN_WAIT_MS) {
            await new Promise(resolve => setTimeout(resolve, 500));
            await syncFromStorage();
        }
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && Object.keys(changes).some(k => k === 'multiSearchRun' || k === 'multiSearchCollection' || k.startsWith('multiSearchData:'))) scheduleRefresh();
        });
        setInterval(renderStatusBar, 1000); // кнопка «Открыть товары» появляется, когда панель закрыли
        openPanel();
        renderStatusBar();
    }

    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start);
})();
