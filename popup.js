document.addEventListener('DOMContentLoaded', function () {
    const status = document.getElementById('status');
    document.getElementById('settings').addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
    });

    function openPopup() {
        status.textContent = 'Открываем...';
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            const tab = tabs[0];
            chrome.tabs.sendMessage(tab.id, { action: 'sortProducts', mode: 'asc' }, function (response) {
                if (chrome.runtime.lastError) {
                    status.textContent = '❌ Ошибка: обновите страницу';
                    return;
                }
                if (response?.success) {
                    if (response.count === 0) {
                        status.textContent = '🔖 Сохранённые товары';
                    } else {
                        status.textContent = `✅ Найдено: ${response.count} товаров`;
                    }
                } else if (response?.reason === 'unsupported') {
                    status.textContent = '⚠️ Сайт не поддерживается';
                } else {
                    status.textContent = '⚠️ Товары не найдены — прокрутите страницу';
                }
            });
        });
    }

    document.getElementById('open').addEventListener('click', openPopup);
});