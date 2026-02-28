document.addEventListener('DOMContentLoaded', function () {
    const status = document.getElementById('status');

    function openPopup() {
        status.textContent = 'Открываем...';
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            const tab = tabs[0];
            if (!tab.url?.includes('ozon.') && !tab.url?.includes('wildberries.')) {
                status.textContent = '⚠️ Откройте страницу Ozon или Wildberries';
                return;
            }
            chrome.tabs.sendMessage(tab.id, { action: 'sortProducts', mode: 'asc' }, function (response) {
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

    document.getElementById('open').addEventListener('click', openPopup);
});