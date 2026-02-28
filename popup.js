document.addEventListener('DOMContentLoaded', function () {
    const status = document.getElementById('status');

    function sendSort(mode) {
        status.textContent = 'Запрос отправлен...';

        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            const tab = tabs[0];

            if (!tab.url?.includes('ozon.ru')) {
                status.textContent = '⚠️ Откройте страницу Ozon';
                return;
            }

            chrome.tabs.sendMessage(tab.id, { action: 'sortProducts', mode }, function (response) {
                if (chrome.runtime.lastError) {
                    status.textContent = '❌ Ошибка: обновите страницу';
                    return;
                }
                if (response?.success) {
                    status.textContent = `✅ Найдено: ${response.count} товаров`;
                } else {
                    status.textContent = '⚠️ Товары не найдены';
                }
            });
        });
    }

    document.getElementById('sort-asc').addEventListener('click', () => sendSort('asc'));
    document.getElementById('sort-desc').addEventListener('click', () => sendSort('desc'));
    document.getElementById('sort-pgram-asc').addEventListener('click', () => sendSort('per-gram-asc'));
    document.getElementById('sort-pgram-desc').addEventListener('click', () => sendSort('per-gram-desc'));
});