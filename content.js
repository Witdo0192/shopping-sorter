console.log('✅ Ozon Sorter content.js загружен');

// ─── Хранилище всех виденных плиток ───────────────────────────────────────────
const seenTiles = new Map();

function getTileKey(tile) {
    const link = tile.querySelector('a[href]');
    if (link) return link.getAttribute('href');
    const name = tile.querySelector('span, a')?.textContent?.trim();
    return name || null;
}

function collectTiles() {
    document.querySelectorAll('div.tile-root').forEach(tile => {
        const key = getTileKey(tile);
        if (key && !seenTiles.has(key)) {
            seenTiles.set(key, tile.cloneNode(true));
        }
    });
}

collectTiles();

const observer = new MutationObserver(() => collectTiles());
observer.observe(document.body, { childList: true, subtree: true });

// ─── Утилиты (глобальные, доступны везде) ─────────────────────────────────────

// ✅ getPrice вынесена наружу — теперь видна в getPricePerGram и getSortValue
function getPrice(tile) {
    const priceSpan = tile.querySelector('span.c35_3_12-a1');
    return parseInt(priceSpan?.textContent.replace(/[^\d]/g, '') || '999999');
}

function parseWeight(title) {
    if (!title) return null;
    const t = title.toLowerCase();

    // 3 x 100г, 4х85г, 12шт х 85г, 2шт по 400г, 3 штуки по 100г
    const multiMatch = t.match(/(\d+)\s*(?:шт(?:ук)?\.?\s*)?(?:[xх]|по)\s*(\d+[\.,]?\d*)\s*(кг|г|гр)/);
    if (multiMatch) {
        const count = parseFloat(multiMatch[1]);
        const weight = parseFloat(multiMatch[2].replace(',', '.'));
        const grams = multiMatch[3] === 'кг' ? weight * 1000 : weight;
        return count * grams;
    }

    // 2 кг, 500г, 1.5кг
    const singleMatch = t.match(/(\d+[\.,]?\d*)\s*(кг|г|гр)/);
    if (singleMatch) {
        const weight = parseFloat(singleMatch[1].replace(',', '.'));
        return singleMatch[2] === 'кг' ? weight * 1000 : weight;
    }

    // (5 + 5 кг), (1 + 2 + 3 кг) — любое количество слагаемых
    const plusMatch = t.match(/\(([\d\s\+\.,]+)\s*(кг|г|гр)\)/);
    if (plusMatch) {
        const unit = plusMatch[2];
        const multiplier = unit === 'кг' ? 1000 : 1;
        const total = plusMatch[1]
            .split('+')
            .reduce((sum, part) => sum + parseFloat(part.replace(',', '.').trim()), 0);
        return total * multiplier;
    }

    return null;
}

function getPricePerGram(tile) {
    const price = getPrice(tile);
    const title = tile.querySelector('span.tsBody500Medium')?.textContent;
    const grams = parseWeight(title);
    if (!grams || price === 999999) return null;
    return price / grams;
}

// ✅ mode передаётся параметром, не берётся из воздуха
function getSortValue(tile, mode) {
    if (mode === 'asc' || mode === 'desc') return getPrice(tile);
    if (mode === 'per-gram-asc' || mode === 'per-gram-desc') return getPricePerGram(tile) ?? Infinity;
    return getPrice(tile);
}

// ─── Обработчик сообщений от popup.js ─────────────────────────────────────────
chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (message.action === 'sortProducts') {
        // ✅ передаём mode из сообщения
        const count = createSortedProductsPopup(message.mode || 'asc');
        sendResponse({ success: count > 0, count });
    }
    return true;
});

// ─── Главная функция ───────────────────────────────────────────────────────────
function createSortedProductsPopup(mode = 'asc') {
    document.getElementById('products-sorted-popup')?.remove();
    document.getElementById('ozon-sorter-style')?.remove();

    if (seenTiles.size === 0) return 0;

    // Стили
    const style = document.createElement('style');
    style.id = 'ozon-sorter-style';
    style.textContent = `
        @keyframes slideIn {
            from { opacity: 0; transform: scale(0.8) translateY(-50px); }
            to   { opacity: 1; transform: scale(1) translateY(0); }
        }
        #products-sorted-popup .products-grid {
            flex: 1;
            overflow-y: auto !important;
            overflow-x: hidden !important;
            padding: 20px !important;
            display: grid !important;
            grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
            gap: 15px !important;
            scrollbar-width: thin;
            scrollbar-color: #ccc transparent;
        }
        #products-sorted-popup .products-grid::-webkit-scrollbar { width: 8px; }
        #products-sorted-popup .products-grid::-webkit-scrollbar-track { background: #f1f1f1; border-radius: 4px; }
        #products-sorted-popup .products-grid::-webkit-scrollbar-thumb { background: #c1c1c1; border-radius: 4px; }
        #products-sorted-popup .tile-root {
            width: 100% !important; max-width: none !important;
            margin: 0 !important; transform: none !important;
        }
        #products-sorted-popup .tile-root img {
            width: 100% !important; height: auto !important; object-fit: cover;
        }
        #products-sorted-popup .ppg-badge {
            position: absolute; top: 8px; left: 8px; z-index: 10;
            background: rgba(0,0,0,0.75); color: white;
            padding: 3px 7px; border-radius: 4px;
            font-size: 11px; font-weight: bold; font-family: sans-serif;
            pointer-events: none;
        }
    `;
    document.head.appendChild(style);

    // Overlay
    const overlay = document.createElement('div');
    overlay.id = 'products-sorted-popup';
    overlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
        background: rgba(0,0,0,0.7); z-index: 99999;
        display: flex; justify-content: center; align-items: center;
        backdrop-filter: blur(5px);
    `;

    // Popup
    const popup = document.createElement('div');
    popup.style.cssText = `
        background: white; width: 95vw; max-width: 1400px; height: 90vh;
        border-radius: 12px; box-shadow: 0 20px 60px rgba(0,0,0,0.3);
        animation: slideIn 0.3s ease-out;
        display: flex; flex-direction: column; overflow: hidden;
    `;

    // Header
    const header = document.createElement('div');
    header.style.cssText = `
        padding: 15px 20px; border-bottom: 1px solid #eee; flex-shrink: 0;
        background: #f8f9fa; display: flex; flex-direction: column; gap: 10px;
    `;

    // Верхняя строка: заголовок + счётчик + кнопка закрытия
    const topRow = document.createElement('div');
    topRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:10px;';

    const title = document.createElement('h2');
    title.style.cssText = 'margin:0; font-size:18px; white-space:nowrap;';
    title.textContent = '📦 Товары';

    const counter = document.createElement('span');
    counter.style.cssText = 'font-size:14px; color:#666;';

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '✕ Закрыть';
    closeBtn.style.cssText = `
        padding: 8px 14px; background: #dc3545; color: white;
        border: none; border-radius: 6px; cursor: pointer; font-weight: 500; white-space:nowrap;
    `;

    topRow.appendChild(title);
    topRow.appendChild(counter);
    topRow.appendChild(closeBtn);

    // Строка поиска
    const searchRow = document.createElement('div');
    searchRow.style.cssText = 'display:flex; gap:8px; align-items:center;';

    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.placeholder = '🔍 Фильтр по названию...';
    searchInput.style.cssText = `
        flex: 1; padding: 8px 12px; border: 1px solid #ddd;
        border-radius: 6px; font-size: 14px; outline: none;
    `;

    const clearBtn = document.createElement('button');
    clearBtn.textContent = '✕';
    clearBtn.title = 'Очистить фильтр';
    clearBtn.style.cssText = `
        padding: 8px 12px; background: #6c757d; color: white;
        border: none; border-radius: 6px; cursor: pointer;
    `;

    // Кнопка подсказки
    const hint = document.createElement('span');
    hint.textContent = '?';
    hint.style.cssText = `
    display: inline-flex; align-items: center; justify-content: center;
    width: 28px; height: 28px; border-radius: 50%;
    background: #6c757d; color: white;
    font-size: 12px; font-weight: bold;
    cursor: help; flex-shrink: 0; user-select: none;
    position: relative;
`;

    // Кастомный tooltip — появляется мгновенно
    const tooltip = document.createElement('div');
    tooltip.style.cssText = `
    display: none; position: absolute; top: calc(100% + 8px); right: 0;
    background: #333; color: white; padding: 10px 14px;
    border-radius: 8px; font-size: 12px; line-height: 1.6;
    white-space: pre; z-index: 100000;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    pointer-events: none;
`;
    tooltip.textContent = `Спецсимволы:
  *  — любое кол-во символов   farm* → farmina, farmland
  ?  — ровно один символ       кошк? → кошка, кошки
  (a | b | c)  — одно из нескольких слов (OR)

Как работает поиск:
  • слова разделяются пробелами
  • все слова должны присутствовать (AND)
  • порядок слов не важен
  • регистр не важен

Примеры:
  farm* кошк*              → Farmina ... для кошек
  farm* *кг                → Farmina ... 2 кг
  renal (кот|кошка|котёнок) → renal для кота или кошки или котёнка
  (hill*|royal*) кошк*     → Hills или Royal Canin для кошек`;

    hint.appendChild(tooltip);
    hint.addEventListener('mouseenter', () => tooltip.style.display = 'block');
    hint.addEventListener('mouseleave', () => tooltip.style.display = 'none');

    searchRow.appendChild(searchInput);
    searchRow.appendChild(clearBtn);
    searchRow.appendChild(hint);

    header.appendChild(topRow);
    header.appendChild(searchRow);

    // Грид
    const productsContainer = document.createElement('div');
    productsContainer.className = 'products-grid';

    popup.appendChild(header);
    popup.appendChild(productsContainer);
    overlay.appendChild(popup);
    document.body.appendChild(overlay);

    // ✅ getFilteredAndSorted и renderTiles объявлены ВНУТРИ —
    //    имеют доступ к mode, productsContainer, counter
function wordToRegex(word) {
    // Группа вариантов: (кот|кошка|котёнок)
    const groupMatch = word.match(/^\((.+)\)$/);
    if (groupMatch) {
        const variants = groupMatch[1]
            .split('|')
            .map(v => v.trim().replace(/[.+^${}()[\]\\]/g, '\\$&')
                       .replace(/\*/g, '.*').replace(/\?/g, '.'));
        return new RegExp(variants.join('|'), 'i');
    }

    // Обычное слово
    const escaped = word.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const pattern = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp(pattern, 'i');
}

    function getFilteredAndSorted(searchQuery) {
        let tiles = [...seenTiles.values()];

        if (searchQuery.trim()) {
            const words = searchQuery.trim().split(/\s+/);
            const regexes = words.map(wordToRegex);

            tiles = tiles.filter(tile => {
                const text = tile.querySelector('span.tsBody500Medium')
                    ?.textContent?.toLowerCase() || '';
                return regexes.every(re => re.test(text));
            });
        }

        tiles.sort((a, b) => {
            const valA = getSortValue(a, mode);
            const valB = getSortValue(b, mode);
            return mode.includes('desc') ? valB - valA : valA - valB;
        });

        return tiles;
    }

    function renderTiles(tiles) {
        productsContainer.innerHTML = '';

        tiles.forEach(tile => {
            const wrap = document.createElement('div');
            wrap.style.cssText = 'position:relative;';

            // Бейдж цены за грамм
            const ppg = getPricePerGram(tile);
            if (ppg !== null) {
                const badge = document.createElement('div');
                badge.className = 'ppg-badge';
                badge.textContent = `${ppg.toFixed(2)} ₽/г`;
                wrap.appendChild(badge);
            }

            wrap.appendChild(tile.cloneNode(true));
            productsContainer.appendChild(wrap);
        });

        const arrow = mode.includes('desc') ? '↓' : '↑';
        const label = mode.includes('gram') ? '⚖️ цена/г' : '💰 цена';
        counter.textContent = `${tiles.length} шт. · ${label} ${arrow}`;
    }

    // Первичная отрисовка
    renderTiles(getFilteredAndSorted(''));

    // Поиск
    searchInput.addEventListener('input', () => {
        renderTiles(getFilteredAndSorted(searchInput.value));
    });
    clearBtn.onclick = () => {
        searchInput.value = '';
        renderTiles(getFilteredAndSorted(''));
        searchInput.focus();
    };

    // Блокируем скролл страницы
    const scrollY = window.scrollY;
    document.body.style.cssText += `position:fixed;top:-${scrollY}px;width:100%;`;

    function closePopup() {
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.width = '';
        window.scrollTo(0, scrollY);
        overlay.remove();
        style.remove();
        document.removeEventListener('keydown', escHandler);
    }

    closeBtn.onclick = closePopup;
    overlay.onclick = (e) => { if (e.target === overlay) closePopup(); };

    function escHandler(e) {
        if (e.key === 'Escape') closePopup();
    }
    document.addEventListener('keydown', escHandler);

    return seenTiles.size;
}