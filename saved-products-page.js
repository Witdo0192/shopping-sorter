// Страница «Сохранённые товары»: открывает обычную панель расширения поверх
// пустой страницы, поэтому работает на любом сайте и на новой вкладке.
// Скрипты панели подключены в saved-products.html перед этим файлом.
(function () {
    function openPanel() {
        globalThis.createSortedProductsPopup('asc');
        // Когда панель закрыта (кнопка или Esc), закрываем и саму вкладку.
        const timer = setInterval(() => {
            if (globalThis._ssClosePopup) return;
            clearInterval(timer);
            window.close();
        }, 300);
    }
    // content.js запускает свою инициализацию асинхронно; панель можно
    // открывать сразу — ей нужны только уже объявленные функции.
    if (document.readyState === 'complete') openPanel();
    else window.addEventListener('load', openPanel);
})();
