document.addEventListener('DOMContentLoaded', function () {
    const status = document.getElementById('status');
    document.getElementById('settings').addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
    });

    // Чекбокс «Показывать счётчик найденных карточек на странице»
    const liveCounterToggle = document.getElementById('liveCounterToggle');
    chrome.storage.local.get(['liveCounterEnabled'], d => {
        liveCounterToggle.checked = !!d.liveCounterEnabled;
    });
    liveCounterToggle.addEventListener('change', () => {
        chrome.storage.local.set({ liveCounterEnabled: liveCounterToggle.checked });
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
                if (response?.reason === 'unsupported') {
                    status.textContent = '⚠️ Сайт не поддерживается — доступны только сохранённые';
                } else if (response?.success) {
                    status.textContent = response.count > 0
                        ? `✅ Найдено: ${response.count} товаров`
                        : '✅ Готово';
                } else {
                    status.textContent = '⚠️ Товары не найдены — прокрутите страницу';
                }
            });
        });
    }

    document.getElementById('open').addEventListener('click', openPopup);
});