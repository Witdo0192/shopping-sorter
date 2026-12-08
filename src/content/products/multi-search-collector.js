// Автосбор для вкладок, открытых страницей «Поиск на сайтах»: сама запускает автопрокрутку
// и отправляет собранные карточки в фон (multi-search-runs.js). На обычных страницах ничего не делает.
// Запускается из content.js после инициализации; состояние принадлежит этому файлу.

const MULTI_COLLECT_LIMITS = {
    sendIntervalMs: 1500,   // не чаще: каждая отправка пишет в хранилище
    tilesWaitMs: 30000,     // сколько ждать появления первых карточек (SPA рисуют не сразу)
    pollMs: 500,
    maxDurationMs: 15 * 60 * 1000,
};

let multiCollectStarted = false;
let multiCollectSendTimer = null;
const multiCollectSent = new Map(); // ключ карточки → копия, уже отправленная в фон

function toAbsoluteImageUrl(src) {
    if (!src || src.startsWith('data:')) return '';
    try { return new URL(src, location.href).href; } catch { return ''; }
}

// Карточку сайта нельзя передать между вкладками как DOM, поэтому отправляем её поля.
function tileToMultiSearchRecord(tile, key) {
    const img = getBestProductImage(tile);
    const price = getPrice(tile);
    return {
        key,
        title: getTileTitle(tile) || '',
        price: price < 99999999 ? price : null,
        rating: getRating(tile),
        reviews: getReviewsCount(tile),
        delivery: getDeliveryDate(tile),
        url: getTileUrl(tile),
        image: toAbsoluteImageUrl(img?.currentSrc || img?.src || img?.dataset?.src || img?.dataset?.url || ''),
        currency: detectCurrency(),
    };
}

// Только новые и изменившиеся карточки: при смене данных collectTiles подменяет копию в seenTiles.
function collectMultiSearchDeltas() {
    const records = [];
    for (const [key, tile] of seenTiles) {
        if (multiCollectSent.get(key) === tile) continue;
        multiCollectSent.set(key, tile);
        const record = tileToMultiSearchRecord(tile, key);
        if (record.title) records.push(record);
    }
    return records;
}

// phase: 'collecting' | 'unsupported' | 'empty' | 'error' | 'finished' (с reason — причиной остановки прокрутки).
function sendMultiSearchProgress(phase, reason) {
    clearTimeout(multiCollectSendTimer);
    multiCollectSendTimer = null;
    const records = collectMultiSearchDeltas();
    if (!records.length && !phase) return;
    try {
        const sent = chrome.runtime.sendMessage({ action: 'multiSearchProgress', records, phase, reason });
        sent?.catch?.(() => {});
    } catch { }
}

function scheduleMultiSearchSend() {
    if (multiCollectSendTimer) return;
    multiCollectSendTimer = setTimeout(() => sendMultiSearchProgress('collecting'), MULTI_COLLECT_LIMITS.sendIntervalMs);
}

// Только если в хранилище есть запуск, затрагивающий этот сайт, будим фон вопросом о роли вкладки.
async function getMultiSearchRole() {
    const stored = await new Promise(resolve => chrome.storage.local.get(['multiSearchRun'], resolve));
    const run = stored?.multiSearchRun;
    const host = location.hostname;
    const related = run?.sites?.some(site => {
        try { return new URL(site.url).hostname === host; } catch { return false; }
    });
    if (!related) return null;
    const response = await new Promise(resolve => {
        try { chrome.runtime.sendMessage({ action: 'multiSearchHello' }, answer => resolve(chrome.runtime.lastError ? null : answer)); }
        catch { resolve(null); }
    });
    return response?.role || null;
}

async function startMultiSearchCollector() {
    if (multiCollectStarted) return;
    let role = null;
    try { role = await getMultiSearchRole(); } catch { }
    if (!role || !extensionEnabled) return;
    if (!role.autoStart) {
        if (!window.__ssMultiSearchResumeListener) {
            window.__ssMultiSearchResumeListener = true;
            chrome.runtime.onMessage.addListener(message => {
                if (message?.action === 'multiSearchResume' && !multiCollectStarted) {
                    multiCollectStarted = false;
                    startMultiSearchCollector();
                }
            });
        }
        return;
    }
    multiCollectStarted = true;

    if (!SELECTOR_PROFILES.length) { sendMultiSearchProgress('unsupported'); return; }

    const waitStarted = Date.now();
    const waitForTiles = () => {
        if (!extensionEnabled) return;
        collectTiles();
        if (seenTiles.size > 0) return beginMultiSearchAutoScroll(role);
        if (Date.now() - waitStarted > MULTI_COLLECT_LIMITS.tilesWaitMs) return sendMultiSearchProgress('empty');
        setTimeout(waitForTiles, MULTI_COLLECT_LIMITS.pollMs);
    };
    waitForTiles();
}

function beginMultiSearchAutoScroll(role) {
    const unsubscribe = onAutoScrollChange(status => {
        if (status.running) { scheduleMultiSearchSend(); return; }
        unsubscribe();
        sendMultiSearchProgress('finished', status.reason);
    });
    const result = startAutoScroll({
        maxTiles: role.maxTiles,
        maxDurationMs: MULTI_COLLECT_LIMITS.maxDurationMs,
        // Несколько вкладок могут собирать параллельно; Chrome всё ещё может
        // ограничивать фоновые таймеры и отрисовку отдельных сайтов.
        waitWhenHidden: false,
    });
    if (!result.started) {
        unsubscribe();
        sendMultiSearchProgress(result.reason === 'unsupported' ? 'unsupported' : 'error');
        return;
    }
    sendMultiSearchProgress('collecting');
}
