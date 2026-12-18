document.addEventListener('DOMContentLoaded', function () {
    const status = document.getElementById('status');

    // Обновления: показываем сохранённый результат, раз в сутки тихо перепроверяем, кнопка проверяет сразу.
    const updateText = document.getElementById('updateText');
    const updateAction = document.getElementById('updateAction');
    let updateResult = null;
    const projectLink = document.getElementById('projectLink');
    if (getProjectUrl()) { projectLink.href = getProjectUrl(); projectLink.hidden = false; }
    function showUpdate(result) {
        updateResult = result;
        updateText.textContent = describeUpdateResult(result);
        updateText.style.color = result.status === 'newer' ? '#e65100' : '#888';
        updateAction.textContent = result.status === 'newer' ? '⬇️ Установить' : '🔄 Обновление';
        applyUpdateBadge(result);
        updateAction.hidden = result.status === 'norepo';
    }
    getCachedUpdateResult().then(showUpdate).catch(() => {});
    checkForUpdate().then(showUpdate).catch(() => {});
    updateAction.addEventListener('click', async () => {
        // Установка выполняется на странице настроек: там выбор папки и подтверждение. Архив в загрузки не скачивается.
        if (updateResult?.status === 'newer') { chrome.tabs.create({ url: chrome.runtime.getURL('settings.html#update') }); window.close(); return; }
        updateAction.disabled = true;
        updateText.textContent = '⏳ Проверяем…';
        try { showUpdate(await checkForUpdate({ force: true })); }
        finally { updateAction.disabled = false; }
    });
    document.getElementById('settings').addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
    });
    document.getElementById('multiSearch').addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('multi-search.html') });
        window.close();
    });
    document.getElementById('selectors').addEventListener('click', () => {
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            const tab = tabs[0];
            if (!tab?.id) return;
            chrome.tabs.sendMessage(tab.id, { action: 'openSelectorPicker' }, () => {
                if (chrome.runtime.lastError) {
                    status.textContent = '❌ Обновите страницу и попробуйте снова';
                } else {
                    window.close();
                }
            });
        });
    });

    // Авто-сбор: страница прокручивается сама (в content script), popup можно закрыть.
    const autoScrollButton = document.getElementById('autoScroll');
    const AUTO_SCROLL_RESULT = {
        done: '✅ Сбор завершён', user: '⏹ Сбор остановлен', timeout: '⏱ Остановлено по времени',
        limit: '⚠️ Достигнут лимит карточек', disabled: '⏸️ Расширение выключено', error: '❌ Ошибка при сборе',
    };
    let autoScrollPoll = null;
    function sendToActiveTab(message, callback) {
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
            const tab = tabs[0];
            if (!tab?.id) { callback(null); return; }
            chrome.tabs.sendMessage(tab.id, message, response => callback(chrome.runtime.lastError ? null : response));
        });
    }
    function renderAutoScroll(state) {
        const running = !!state?.running;
        autoScrollButton.classList.toggle('running', running);
        autoScrollButton.textContent = running ? '⏹ Остановить сбор' : '⏬ Авто-сбор прокруткой';
        if (running) status.textContent = `⏬ Собрано: ${state.collected} (+${state.added})`;
        else if (state?.reason) status.textContent = `${AUTO_SCROLL_RESULT[state.reason] || '✅ Готово'}: ${state.collected} (+${state.added})`;
        if (running && !autoScrollPoll) autoScrollPoll = setInterval(refreshAutoScroll, 600);
        if (!running && autoScrollPoll) { clearInterval(autoScrollPoll); autoScrollPoll = null; }
    }
    function refreshAutoScroll() { sendToActiveTab({ action: 'getAutoScrollState' }, renderAutoScroll); }
    autoScrollButton.addEventListener('click', () => {
        if (autoScrollButton.classList.contains('running')) {
            sendToActiveTab({ action: 'stopAutoScroll' }, renderAutoScroll);
            return;
        }
        sendToActiveTab({ action: 'startAutoScroll' }, response => {
            if (!response) { status.textContent = '❌ Обновите страницу и попробуйте снова'; return; }
            if (response.started) { refreshAutoScroll(); return; }
            status.textContent = {
                disabled: '⏸️ Расширение выключено',
                unsupported: '⚠️ Сайт не распознан — сначала настройте селекторы 🎯',
                'already-running': '⏬ Сбор уже идёт',
            }[response.reason] || '⚠️ Не удалось запустить сбор';
        });
    });
    refreshAutoScroll();

    // Минималистичный глобальный переключатель ручного пополнения коллекции.
    const manualCollectionIcon = document.getElementById('manualCollectionIcon');
    function renderManualCollectionToggle(enabled) {
        manualCollectionIcon.classList.toggle('active', enabled);
        manualCollectionIcon.setAttribute('aria-pressed', String(enabled));
        manualCollectionIcon.title = enabled
            ? 'Ручной поиск добавляется в коллекцию. Нажмите, чтобы выключить.'
            : 'Добавлять ручной поиск в коллекцию. Настройка общая для всех вкладок браузера.';
    }
    chrome.storage.local.get(['manualCollectionEnabled'], d => renderManualCollectionToggle(d.manualCollectionEnabled === true));
    manualCollectionIcon.addEventListener('click', () => {
        const enabled = !manualCollectionIcon.classList.contains('active');
        chrome.storage.local.set({ manualCollectionEnabled: enabled }, () => renderManualCollectionToggle(enabled));
    });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.manualCollectionEnabled) {
            renderManualCollectionToggle(changes.manualCollectionEnabled.newValue === true);
        }
    });

    document.getElementById('openCollection').addEventListener('click', () => {
        chrome.tabs.create({ url: chrome.runtime.getURL('multi-results.html?collection=1') });
        window.close();
    });

    // Переключатель самого расширения: в выключенном состоянии content script
    // прекращает наблюдать страницу и выполнять периодические пересборы.
    const extensionEnabledToggle = document.getElementById('extensionEnabledToggle');
    const extensionStatusLabel = document.getElementById('extensionStatusLabel');
    function updateExtensionLabel(enabled) {
        extensionStatusLabel.textContent = enabled ? 'Расширение включено' : 'Расширение выключено';
    }
    chrome.storage.local.get(['extensionEnabled'], d => {
        const enabled = d.extensionEnabled !== false;
        extensionEnabledToggle.checked = enabled;
        updateExtensionLabel(enabled);
    });
    extensionEnabledToggle.addEventListener('change', () => {
        const enabled = extensionEnabledToggle.checked;
        chrome.storage.local.set({ extensionEnabled: enabled });
        updateExtensionLabel(enabled);
    });

    // Чекбокс «Показывать счётчик найденных карточек на странице»
    const liveCounterToggle = document.getElementById('liveCounterToggle');
    chrome.storage.local.get(['liveCounterEnabled'], d => {
        liveCounterToggle.checked = !!d.liveCounterEnabled;
    });
    liveCounterToggle.addEventListener('change', () => {
        chrome.storage.local.set({ liveCounterEnabled: liveCounterToggle.checked });
    });

    // Страницы, куда браузер не внедряет content script (новая вкладка,
    // chrome://, магазин расширений и т.п.), и вкладки, открытые до перезагрузки
    // расширения: сохранённые товары показываем на отдельной странице расширения.
    function openSavedProductsPage() {
        chrome.tabs.create({ url: chrome.runtime.getURL('saved-products.html') });
        window.close();
    }

    function openPopup() {
        status.textContent = 'Открываем...';
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
            const tab = tabs[0];
            if (!tab?.id) { openSavedProductsPage(); return; }
            chrome.tabs.sendMessage(tab.id, { action: 'sortProducts', mode: 'asc' }, function (response) {
                if (chrome.runtime.lastError) {
                    openSavedProductsPage();
                    return;
                }
                if (response?.reason === 'disabled') {
                    status.textContent = '⏸️ Расширение выключено';
                } else if (response?.reason === 'unsupported') {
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