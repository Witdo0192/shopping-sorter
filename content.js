console.log('✅ Ozon Sorter content.js загружен');

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (message.action === 'sortProducts') {
        const count = createSortedProductsPopup(message.ascending);
        sendResponse({ success: count > 0, count });
    }
    return true; // держим канал открытым для async ответа
});

// Хранилище всех виденных плиток (Map по уникальному ключу чтобы не дублировать)
const seenTiles = new Map();

function getTileKey(tile) {
    // Используем ссылку на товар как уникальный ключ
    const link = tile.querySelector('a[href]');
    if (link) return link.getAttribute('href');
    // Запасной вариант — текст названия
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

// Собираем плитки которые уже есть на странице
collectTiles();

// Следим за появлением новых при скролле
const observer = new MutationObserver(() => {
    collectTiles();
});

observer.observe(document.body, {
    childList: true,
    subtree: true
});

function createSortedProductsPopup(ascending = true) {
    // Удаляем старый попап если есть
    document.getElementById('products-sorted-popup')?.remove();
    document.getElementById('ozon-sorter-style')?.remove();

    // Стили
    const style = document.createElement('style');
    style.id = 'ozon-sorter-style';
    style.textContent = `
        @keyframes slideIn {
            from { opacity: 0; transform: scale(0.8) translateY(-50px); }
            to { opacity: 1; transform: scale(1) translateY(0); }
        }
        #products-sorted-popup .products-grid {
            flex: 1;
            overflow-y: auto !important;
            overflow-x: hidden !important;
            padding: 20px !important;
            display: grid !important;
            grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
            gap: 15px !important;
            scrollbar-width: thin !important;
            scrollbar-color: #ccc transparent !important;
        }
        #products-sorted-popup .products-grid::-webkit-scrollbar { width: 8px; }
        #products-sorted-popup .products-grid::-webkit-scrollbar-track {
            background: #f1f1f1; border-radius: 4px;
        }
        #products-sorted-popup .products-grid::-webkit-scrollbar-thumb {
            background: #c1c1c1; border-radius: 4px;
        }
        #products-sorted-popup .tile-root {
            width: 100% !important; max-width: none !important;
            margin: 0 !important; transform: none !important;
        }
        #products-sorted-popup .tile-root img {
            width: 100% !important; height: auto !important;
            object-fit: cover;
        }
    `;
    document.head.appendChild(style);

    // Собираем и сортируем товары
    const allTiles = [];
    // document.querySelectorAll('div.m6i_24, div.ip7_24, div.ip9_24').forEach(container => {
    //     allTiles.push(...container.querySelectorAll('div.tile-root'));
    // });


    //  allTiles.push(...document.querySelectorAll('div.tile-root'));
     allTiles.push(...seenTiles.values());
    if (allTiles.length === 0) return 0;

    function getPrice(tile) {
        const priceSpan = tile.querySelector('span.c35_3_12-a1');
        // const priceSpan = tile.querySelector('span.c35_3_12-a1.tsHeadline500Medium.c35_3_12-b1.c35_3_12-a6');
        return parseInt(priceSpan?.textContent.replace(/[^\d]/g, '') || '999999');
    }

    const sortedTiles = allTiles.sort((a, b) =>
        ascending ? getPrice(a) - getPrice(b) : getPrice(b) - getPrice(a)
    );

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
        border-radius: 12px; position: relative;
        box-shadow: 0 20px 60px rgba(0,0,0,0.3);
        animation: slideIn 0.3s ease-out;
        display: flex; flex-direction: column; overflow: hidden;
    `;

    // Header
    const header = document.createElement('div');
    header.style.cssText = `
        padding: 20px; border-bottom: 1px solid #eee; flex-shrink: 0;
        background: #f8f9fa; display: flex;
        justify-content: space-between; align-items: center;
    `;
    header.innerHTML = `
        <h2 style="margin: 0; font-size: 20px;">
            📦 Товары (${sortedTiles.length} шт.) ${ascending ? '↑' : '↓'}
        </h2>
        <button id="close-sorted-popup" style="
            padding: 10px 16px; background: #dc3545; color: white;
            border: none; border-radius: 6px; cursor: pointer; font-weight: 500;
        ">✕ Закрыть</button>
    `;

    // Грид
    const productsContainer = document.createElement('div');
    productsContainer.className = 'products-grid';
    sortedTiles.forEach(tile => {
        productsContainer.appendChild(tile.cloneNode(true));
    });

    popup.appendChild(header);
    popup.appendChild(productsContainer);
    overlay.appendChild(popup);
    document.body.appendChild(overlay);

    // Блокируем скролл страницы
    const scrollY = window.scrollY;
    document.body.style.cssText += 'position:fixed;top:-' + scrollY + 'px;width:100%;';

    function closePopup() {
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.width = '';
        window.scrollTo(0, scrollY);
        overlay.remove();
        style.remove();
        document.removeEventListener('keydown', escHandler);
    }

    document.getElementById('close-sorted-popup').onclick = closePopup;
    overlay.onclick = (e) => { if (e.target === overlay) closePopup(); };

    function escHandler(e) {
        if (e.key === 'Escape') closePopup();
    }
    document.addEventListener('keydown', escHandler);

    return sortedTiles.length;
}