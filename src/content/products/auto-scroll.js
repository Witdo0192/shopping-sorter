// Автоматическая прокрутка страницы для сбора карточек.
// Прокручивает страницу шагами, после каждого шага вызывает collectTiles(),
// при необходимости нажимает «Показать ещё» и останавливается, когда новые
// карточки перестали появляться. Состояние принадлежит этому файлу;
// отображение — ui/auto-scroll-indicator.js, команды приходят из content.js.

const AUTO_SCROLL_LIMITS = {
    delayMs: 800,            // пауза после шага: сайту нужно время подгрузить карточки
    bottomDelayMs: 1200,     // пауза у конца страницы
    stepViewportRatio: 0.85, // шаг в долях высоты окна: карточки не «перепрыгиваются»
    idleRoundsToStop: 4,     // сколько раз подряд у конца без новых карточек — считаем выдачу законченной
    maxDurationMs: 5 * 60 * 1000,
    maxTiles: 5000,
};
const AUTO_SCROLL_MORE_PATTERN = /^(показать\s+ещ[её]|загрузить\s+ещ[её]|ещ[её]\s+товары?|показать\s+больше|load\s+more|show\s+more)/i;
const AUTO_SCROLL_USER_KEYS = new Set(['PageDown', 'PageUp', 'Home', 'End', ' ', 'ArrowDown', 'ArrowUp']);

const AUTO_SCROLL_HIDDEN_WAIT_MS = 45000; // сколько ждать показа скрытой вкладки, прежде чем прокручивать «вслепую»

let autoScrollState = null; // null, пока сбор ни разу не запускали
let autoScrollTimer = null;
const autoScrollListeners = new Set();

// Подписка на изменения хода сбора (шаг, остановка). Возвращает функцию отписки.
function onAutoScrollChange(listener) {
    autoScrollListeners.add(listener);
    return () => autoScrollListeners.delete(listener);
}

function autoScrollWindowTarget() {
    const root = () => document.scrollingElement || document.documentElement || document.body;
    return {
        top: () => window.scrollY || 0,
        max: () => Math.max(0, (root()?.scrollHeight || 0) - (window.innerHeight || 0)),
        viewport: () => window.innerHeight || 800,
        to: y => window.scrollTo({ top: y, behavior: 'instant' }),
    };
}

function autoScrollElementTarget(el) {
    return {
        top: () => el.scrollTop || 0,
        max: () => Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0)),
        viewport: () => el.clientHeight || 800,
        to: y => {
            if (typeof el.scrollTo === 'function') el.scrollTo({ top: y, behavior: 'instant' });
            else el.scrollTop = y;
        },
    };
}

function autoScrollFirstTile() {
    const profiles = SELECTOR_PROFILES.length ? SELECTOR_PROFILES : normalizeSelectorProfiles(SELECTORS);
    for (const profile of profiles || []) {
        for (const sel of selectorValueArray(profile?.tile)) {
            try {
                const el = document.querySelector(sel);
                if (el) return el;
            } catch { }
        }
    }
    return null;
}

// Обычно скроллится окно. Если окно не прокручивается (каталог в собственном контейнере),
// берём ближайшего прокручиваемого предка карточки.
function findAutoScrollTarget() {
    const windowTarget = autoScrollWindowTarget();
    if (windowTarget.max() > 50) return windowTarget;
    for (let el = autoScrollFirstTile()?.parentElement; el && el !== document.body; el = el.parentElement) {
        let overflowY = '';
        try { overflowY = getComputedStyle(el).overflowY; } catch { }
        if (/(auto|scroll|overlay)/.test(overflowY) && el.scrollHeight > el.clientHeight + 50) {
            return autoScrollElementTarget(el);
        }
    }
    return windowTarget;
}

function isAutoScrollElementVisible(el) {
    if (el.closest?.('#products-sorted-popup, #ss-auto-scroll-indicator, #ss-live-counter-badge')) return false;
    if (el.disabled || el.getAttribute?.('aria-disabled') === 'true') return false;
    return el.offsetParent !== null || (el.getClientRects?.().length || 0) > 0;
}

// Кнопки без перехода по ссылке: клик по обычной ссылке увёл бы со страницы выдачи.
function findAutoScrollLoadMoreButton() {
    let candidates = [];
    try { candidates = [...document.querySelectorAll('button, [role="button"], a[href="#"], a:not([href])')]; } catch { }
    return candidates.find(el => {
        const text = (el.textContent || '').trim();
        return text.length > 0 && text.length <= 40 && AUTO_SCROLL_MORE_PATTERN.test(text) && isAutoScrollElementVisible(el);
    }) || null;
}

function getAutoScrollStatus() {
    const s = autoScrollState;
    if (!s) return { running: false, collected: seenTiles.size, reason: null };
    return { running: s.running, collected: seenTiles.size, added: Math.max(0, seenTiles.size - s.initialSize), reason: s.reason };
}

function notifyAutoScrollChange() {
    const status = getAutoScrollStatus();
    try { renderAutoScrollIndicator(status); } catch { }
    for (const listener of autoScrollListeners) {
        try { listener(status); } catch { }
    }
}

function onAutoScrollUserInput(event) {
    if (event.isTrusted === false) return;
    if (event.type === 'keydown' && !AUTO_SCROLL_USER_KEYS.has(event.key)) return;
    stopAutoScroll('user');
}

// reason: 'done' — выдача закончилась, 'user' — вмешался пользователь или нажал «Стоп»,
// 'timeout' / 'limit' — сработал лимит, 'disabled' — расширение выключено, 'error'.
function stopAutoScroll(reason = 'user') {
    const s = autoScrollState;
    if (!s || !s.running) return false;
    s.running = false;
    s.reason = reason;
    clearTimeout(autoScrollTimer);
    autoScrollTimer = null;
    for (const type of ['wheel', 'touchstart', 'keydown']) window.removeEventListener(type, onAutoScrollUserInput, true);
    try { collectTiles(); } catch { }
    // Возвращаем прежнее место на странице, кроме случаев, когда пользователь уже сам управляет страницей.
    if (reason !== 'user' && reason !== 'disabled') {
        try { s.target.to(s.startTop); } catch { }
    }
    notifyAutoScrollChange();
    return true;
}

function scheduleAutoScrollStep(delay) {
    clearTimeout(autoScrollTimer);
    autoScrollTimer = setTimeout(autoScrollStep, delay);
}

// Один шаг: сбор → оценка прогресса → прокрутка или решение остановиться.
function autoScrollStep() {
    const s = autoScrollState;
    if (!s?.running) return;
    try {
        if (!extensionEnabled) return stopAutoScroll('disabled');
        const now = Date.now();
        // Скрытая вкладка не рисуется, и сайт не подгружает карточки: ждём, пока её покажут,
        // и не считаем это время. Если вкладку так и не показали, прокручиваем вслепую.
        if (s.waitWhenHidden && document.hidden) {
            s.hiddenSince ??= now;
            if (now - s.hiddenSince < AUTO_SCROLL_HIDDEN_WAIT_MS) {
                s.startedAt += now - s.lastStepAt;
                s.lastStepAt = now;
                collectTiles();
                notifyAutoScrollChange();
                return scheduleAutoScrollStep(1000);
            }
        } else {
            s.hiddenSince = null;
        }
        s.lastStepAt = now;
        if (now - s.startedAt > s.maxDurationMs) return stopAutoScroll('timeout');
        collectTiles();
        if (seenTiles.size >= s.maxTiles) return stopAutoScroll('limit');

        const size = seenTiles.size;
        const max = s.target.max();
        const progressed = size > s.lastSize || max > s.lastMax;
        s.lastSize = size;
        s.lastMax = max;
        notifyAutoScrollChange();

        const top = s.target.top();
        if (top < max - 4) {
            s.idleRounds = 0;
            s.target.to(Math.min(max, top + s.target.viewport() * AUTO_SCROLL_LIMITS.stepViewportRatio));
            return scheduleAutoScrollStep(AUTO_SCROLL_LIMITS.delayMs);
        }

        // Дошли до конца: ждём подгрузки, при необходимости нажимаем «Показать ещё».
        s.idleRounds = progressed ? 0 : s.idleRounds + 1;
        if (s.idleRounds >= AUTO_SCROLL_LIMITS.idleRoundsToStop) return stopAutoScroll('done');
        if (s.idleRounds === 0 || s.idleRounds === 1) {
            const button = findAutoScrollLoadMoreButton();
            if (button) { s.idleRounds = 0; button.click(); }
        }
        s.target.to(max); // повторный «толчок» вниз запускает подгрузку по IntersectionObserver
        scheduleAutoScrollStep(AUTO_SCROLL_LIMITS.bottomDelayMs);
    } catch (error) {
        console.error('⚠️ ошибка автопрокрутки:', error);
        stopAutoScroll('error');
    }
}

// options: maxTiles, maxDurationMs — свои лимиты; waitWhenHidden — не прокручивать скрытую вкладку.
// Возвращает { started, reason? }. Не запускается повторно и на нераспознанных сайтах.
// У известного сайта без карточек на момент запуска (SPA ещё рисует страницу) сбор допустим.
function startAutoScroll(options = {}) {
    if (autoScrollState?.running) return { started: false, reason: 'already-running' };
    if (!extensionEnabled) return { started: false, reason: 'disabled' };
    if (!SELECTORS || (SELECTORS._broken && !SELECTOR_PROFILES.length)) return { started: false, reason: 'unsupported' };
    // Панель блокирует прокрутку страницы, поэтому закрываем её перед сбором.
    if (document.getElementById('products-sorted-popup')) window._ssClosePopup?.();

    const target = findAutoScrollTarget();
    collectTiles();
    autoScrollState = {
        running: true, reason: null, target,
        startedAt: Date.now(), startTop: target.top(),
        initialSize: seenTiles.size, lastSize: seenTiles.size, lastMax: target.max(), idleRounds: 0,
        maxTiles: options.maxTiles ?? AUTO_SCROLL_LIMITS.maxTiles,
        maxDurationMs: options.maxDurationMs ?? AUTO_SCROLL_LIMITS.maxDurationMs,
        waitWhenHidden: !!options.waitWhenHidden, hiddenSince: null, lastStepAt: Date.now(),
    };
    // wheel/touch/клавиши страницы — это человек: сразу отдаём ему управление.
    for (const type of ['wheel', 'touchstart', 'keydown']) window.addEventListener(type, onAutoScrollUserInput, { capture: true, passive: true });
    notifyAutoScrollChange();
    scheduleAutoScrollStep(0);
    return { started: true };
}
