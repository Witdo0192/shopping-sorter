// Плашка автосбора: ход прокрутки, кнопка «Стоп» и итог.
// Управляется из products/auto-scroll.js через renderAutoScrollIndicator(status).
let autoScrollIndicatorEl = null;
let autoScrollIndicatorHideTimer = null;

const AUTO_SCROLL_REASON_TEXT = {
    done: '✅ Сбор завершён',
    user: '⏹ Сбор остановлен',
    timeout: '⏱ Остановлено по времени',
    limit: '⚠️ Достигнут лимит карточек',
    disabled: '⏸ Расширение выключено',
    error: '❌ Ошибка при сборе',
};

function removeAutoScrollIndicator() {
    clearTimeout(autoScrollIndicatorHideTimer);
    autoScrollIndicatorHideTimer = null;
    autoScrollIndicatorEl?.remove();
    autoScrollIndicatorEl = null;
}

function makeAutoScrollIndicatorButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.cssText = 'margin-left:10px;padding:2px 10px;border:none;border-radius:12px;cursor:pointer;font:inherit;font-weight:600;background:#fff;color:#222;';
    button.addEventListener('click', onClick);
    return button;
}

function renderAutoScrollIndicator(status) {
    if (!document.body) return;
    if (!autoScrollIndicatorEl || !document.body.contains(autoScrollIndicatorEl)) {
        autoScrollIndicatorEl = document.createElement('div');
        autoScrollIndicatorEl.id = 'ss-auto-scroll-indicator';
        autoScrollIndicatorEl.style.cssText = `
            position: fixed; bottom: 16px; left: 16px; z-index: 2147483647;
            background: rgba(33,33,33,0.9); color: #fff; padding: 6px 12px;
            border-radius: 20px; font: 12px/1.6 -apple-system, sans-serif;
            box-shadow: 0 2px 8px rgba(0,0,0,0.25); user-select: none; white-space: nowrap;
        `;
        document.body.appendChild(autoScrollIndicatorEl);
    }
    clearTimeout(autoScrollIndicatorHideTimer);
    autoScrollIndicatorEl.replaceChildren();
    const text = document.createElement('span');
    if (status.running) {
        text.textContent = `⏬ Автосбор: ${status.collected} товаров (+${status.added})`;
        autoScrollIndicatorEl.append(text, makeAutoScrollIndicatorButton('Стоп', () => stopAutoScroll('user')));
        return;
    }
    text.textContent = `${AUTO_SCROLL_REASON_TEXT[status.reason] || '✅ Готово'}: ${status.collected} товаров (+${status.added})`;
    autoScrollIndicatorEl.append(
        text,
        makeAutoScrollIndicatorButton('Открыть товары', () => { removeAutoScrollIndicator(); createSortedProductsPopup('asc'); }),
        makeAutoScrollIndicatorButton('✕', removeAutoScrollIndicator)
    );
    autoScrollIndicatorHideTimer = setTimeout(removeAutoScrollIndicator, 15000);
}
