# Карта текущего кода

Описывает существующую структуру по чтению исходников 2026-10-02.
Обновляется вместе с переносами кода. Имена функций — ориентиры для поиска;
номера строк намеренно не фиксируем, поскольку они изменяются.
Точка входа — около 300 строк, композиция панели —
около 970 строк; основные части UI создаются отдельно с явными зависимостями.
Принципы и владение состоянием описаны в [архитектуре](architecture.md).

## Как использовать карту в новом чате

Автор описывает желаемую функцию и передаёт эту карту. Чат выбирает нужные
части и читает их исходники; если доступа к файлам нет, запрашивает их у автора.
Карта помогает сузить чтение, но не заменяет проверку фактического кода.

Правила для чата, выполняющего изменение:

- Соблюдай разделение обязанностей ниже и связи из архитектуры.
  Новую логику размещай в соответствующей части; отдельную ответственность
  выделяй в отдельный файл, оставляя content.js запуском, а панель — связующим кодом.
- Переиспользуй существующие функции. Зависимости UI передавай явно,
  ресурсы очищай при закрытии; учитывай порядок подключения в manifest.json.
- Вместе с кодом обнови затронутые разделы карты: пути, обязанности,
  зависимости, места вызова и подключение. Если структура не менялась,
  сообщи об этом; переписывать карту ради записи о каждой правке не нужно.
- Карта должна описывать получившийся код. Не записывай в неё планы
  и не отмечай непроверенное поведение как работающее.

## Точки входа и контексты

| Файл | Ответственность и запуск |
| --- | --- |
| `manifest.json` | Manifest V3, разрешения, подключение скриптов, popup и настроек |
| `package.json`, `package-lock.json` | Команды и зафиксированные devDependencies для линтера и тестов |
| `eslint.config.mjs` | Правила ошибок, браузерные/Node контексты и общие объявления content scripts |
| `tests/` | Проверки фильтров, панели, диагностики и правил линтера |
| `background.js` | Service worker: сообщения, получение изображений, IndexedDB, очистка неиспользуемых изображений при установке и старте |
| `popup.html`, `popup.js` | Маленькое окно по значку расширения; обработчики регистрируются на DOMContentLoaded. Кнопка «Поиск на сайтах» открывает `multi-search.html` во вкладке |
| `multi-search.html`, `multi-search.js` | Отдельная страница расширения: запрос, выбор сайтов, открытие вкладок, сохранённые запросы, список сайтов. Не content script |
| `multi-search-core.js` | Чистая логика без DOM и chrome API: проверка шаблонов `{query}`, сборка адресов, нормализация сайтов и сохранённых запросов. Объявляет функции в общей области страницы; проверяется `tests/multi-search.test.cjs` |
| `settings.html`, `settings.js` | Страница настроек; обработчики и вызов `init()` находятся в самом скрипте |
| `src/content/config/sites.js` | Нормализация стандартных и пользовательских профилей карточек |
| `src/content/config/units.js` | Нормализация единиц, точность, приоритеты и отображение категорий |
| `src/content/config/domains.js` | Нормализация и сравнение доменов |
| `src/content/images/similarity.js` | Признаки изображений, их кэш и группировка по сходству |
| `src/content/selectors/picker.js` | Подбор селекторов, подсветка, выбор элементов и сохранение конфигурации |
| `src/content/selectors/heuristics.js` | Эвристики карточек, диагностика селекторов и предложения исправлений |
| `src/content/storage/saved-products.js` | Метаданные сохранённых товаров, обновления и миграция старых изображений |
| `src/content/products/fields.js` | Поля карточек, дополнительные атрибуты, ключи и проверка пригодности |
| `src/content/products/quantities.js` | Количества, цена за единицу, приоритеты и данные бейджей |
| `src/content/products/collection.js` | Сбор карточек, наблюдение изображений, кэш сохранённых ключей, номер карточки в исходной выдаче (`tileOriginIndex`, порядок первого появления) |
| `src/content/products/metrics.js` | Цены, рейтинг, отзывы, даты, разбор единиц и кэш метрик |
| `src/content/images/storage.js` | Получение изображений и сообщения к background |
| `src/content/ui/product-card.js` | Представление одной карточки и нормализованный HTML |
| `src/content/products/sorting.js` | Разбор @сортировка, получение значений полей и сравнение товаров |
| `src/content/products/filtering.js` | Запрос, категории, диапазоны и сортировка; получает состояние полей явно |
| `src/content/ui/folder-dialog.js` | Получение папок и диалог выбора при сохранении |
| `src/content/ui/panel-styles.js` | Создание стилей панели и возврат узла для удаления при закрытии |
| `src/content/ui/live-counter.js` | Счётчик и причины отбраковки карточек |
| `src/content/ui/unit-badges.js` | Предпочтения и оформление цены за единицу |
| `src/content/ui/index-badges.js` | Плашка «№ в выдаче»: предпочтения, создание, обновление и раздел в меню 🏷️ |
| `src/content/products/auto-scroll.js` | Автопрокрутка для сбора карточек: `startAutoScroll`, `stopAutoScroll`, `autoScrollStep`, `getAutoScrollStatus`, `findAutoScrollTarget`, `findAutoScrollLoadMoreButton`; лимиты — `AUTO_SCROLL_LIMITS` |
| `src/content/ui/auto-scroll-indicator.js` | Плашка автосбора (слева внизу): ход, «Стоп», итог и «Открыть товары» — `renderAutoScrollIndicator` |
| `src/content/products/multi-search-collector.js` | Вкладка, открытая «Поиском на сайтах»: узнаёт свою роль, запускает автопрокрутку и шлёт новые карточки в фон — `startMultiSearchCollector`, `tileToMultiSearchRecord`, `collectMultiSearchDeltas` |
| `src/content/ui/products-panel.js` | Создание частей панели, общее состояние, связи и закрытие |
| `src/content/ui/` — остальные части | Отдельные функции UI; подробная таблица ниже |
| `search.js` | Разбор и проверка поисковых выражений |
| `content.js` | Запуск, загрузка конфигурации, сообщения, наблюдение и выключение обработки страницы |
| `sites.json` | Стандартные домены, селекторы полей и профили карточек |
| `units.json` | Стандартные категории, единицы, множители, точность и приоритеты |
| `icons/` | Значки расширения |

Это разные контексты выполнения. Popup не вызывает функции content script
напрямую: отправляет сообщения активной вкладке. Settings и background также
не разделяют с content script обычные переменные.

## Основные потоки

1. `manifest.json` загружает выделенные файлы конфигураций, товаров, хранения и UI,
   затем `search.js` и `content.js` на подходящей странице.
2. `content.js` читает флаги из `chrome.storage.local`; при включённом расширении
   вызывает `init()` → `loadSelectors()` → `collectTiles()` и подключает наблюдение страницы.
3. `loadSelectors()` читает стандартные JSON и пользовательские `sites`/`units`.
   Сохранённая конфигурация имеет приоритет над стандартной.
4. Popup отправляет `sortProducts` → обработчик `chrome.runtime.onMessage` в
   `content.js` → `createSortedProductsPopup()` из `ui/products-panel.js`.
   Большая панель создаётся в DOM страницы.
5. Поиск и фильтры панели используют `parseSearchQuery()` и `matchesTileSearchTokens()`.
6. Метаданные товаров проходят через `getSavedTiles()` / `saveTiles()`;
   изображения — через сообщения к `background.js` и IndexedDB.
7. Подбор селекторов сохраняет `_selectorDiffPending` и отправляет `openSettings`.
   Настройки показывают `renderDiffModal()` и применяют выбранную конфигурацию.

## Где искать логику после переносов

| Задача | Где искать |
| --- | --- |
| Включение/выключение и очистка runtime | `setExtensionEnabled`, `removeExtensionRuntime`, `init`, обработчики `chrome.storage.onChanged` |
| Загрузка конфигураций | `loadSelectors` в `content.js`; нормализация и домены — в `src/content/config/` |
| Диагностика селекторов | `selectors/heuristics.js`: `scheduleBreakCheck`; автоматический эвристический подбор и баннер отключены в v22.4 |
| Счётчик и причины отклонения карточек | `ui/live-counter.js`: `updateLiveCounterBadge`, `getCurrentDomTileCount`, `renderRejectedPanel` |
| Сохранение, удаление, обновление и миграция | `storage/saved-products.js`: `getSavedTiles`, `saveTiles`, `addToSaved`, `removeFromSaved`, `flushSavedDataUpdates`, `migrateBase64FromHtml` |
| Извлечение полей и ключей | `products/fields.js`: `getTileTitle`, `getTileId`, `getTileKey`, `getTileUrl`, `getExtraTileAttributes` |
| Количества и цена за единицу | `products/quantities.js`: `getAllUnitResultsFromText`, `getUnitPriceOptions`, `getPreferredUnitPriceOption`, `getPricePerUnit` |
| Цены, рейтинг, отзывы, даты и разбор единиц | `products/metrics.js`: `getPrice`, `getRating`, `getReviewsCount`, `getDeliveryDate`, `parseUnit`, `getTileMetrics`, `getSortValue` |
| Сбор карточек страницы и ручное пополнение коллекции | `products/collection.js`: `collectTiles`, `manualCollectionSentTiles`, `watchTileImage`; фон и глобальный флаг в popup — `popup.js`, `content.js`; фон валидирует HTTP(S)-источник в `multi-search-runs.js` |
| Номер карточки в исходной выдаче | Присвоение — `products/collection.js`: `registerTileOrigin`, `getTileOriginIndex`; плашка и настройки — `ui/index-badges.js`: `createIndexBadge`, `applyIndexBadgeSettings`, `appendIndexBadgeSettings`; вставка — `renderOneTile` в `ui/search-products-view.js` |
| Получение и сохранение изображений | `images/storage.js`: `imgToBase64`, `saveImageToBackground`, `loadImagesFromBackground` |
| Создание отдельных карточек | `ui/product-card.js`: `createCustomSearchTile`, `buildNormalizedTileHtml`, `applySavedDataToTileEl` |
| Визуальное сходство | `src/content/images/similarity.js`: `computePHash`, `computeColorHistogram`, `extractFeatures`, `groupTilesByVisualSimilarity` |
| Подбор селекторов | `src/content/selectors/picker.js`: функции `picker*`, `openSelectorPickerPanel` |
| Сортировка из поисковой строки | `products/sorting.js`: `parseSortRulesFromQuery`, `stripSortRulesFromQuery`, `getDslSortFieldValue`, `compareByDslSortRules` |
| Поиск товара на нескольких сайтах | `multi-search-core.js`: `validateSearchTemplate`, `buildSearchUrl`, `buildSearchTargets`, `upsertSavedShopSearch`; страница — `multi-search.js`: `openSearch`, `addSite`, `renderChips`, `renderSaved` |
| Автосбор в «Поиске на сайтах» | Фон: `multi-search-runs.js`: `createMultiSearchRuns` (`start`, `hello`, `progress`, `appendToCollection`, `createCollection`, `rotate`, `stop`, `closeWindow`); чистая логика — `multi-search-core.js`: `mergeMultiSearchRecords`, `normalizeMultiSearchRecord`, `pickNextRotationTab`, `multiSearchStatusForReason`; вкладка — `products/multi-search-collector.js`; общие результаты — `multi-results.html/.js`: `syncFromStorage`, `buildTile`, `renderStatusBar`; карточка по данным — `ui/product-card.js`: `buildCustomTileElement` |
| Диалог папок | `ui/folder-dialog.js`: `getAllFoldersGlobal`, `showSaveFolderDialog` |
| Стили панели | `ui/panel-styles.js`: `createProductsPanelStyle` |
| Большая панель товаров | `ui/products-panel.js`: `createSortedProductsPopup` и её вложенные функции |

## Части панели

Пути ниже относительны к `src/content/ui/`. Место создания и передачи
`dependencies` ищите в products-panel; вложенные части создаются также
в filter-controls и saved-products-toolbar.

| Файл | Ответственность / точка входа |
| --- | --- |
| `delivery-calendar.js` | Календарь, выбор дат, настройки — `createDeliveryCalendar` |
| `saved-queries.js` | Меню и диалог запросов — `createSavedQueries` |
| `product-transfer.js` | Экспорт и импорт с изображениями — `createProductTransfer` |
| `product-folders.js` | Папки, их поиск и изменение — `createProductFolders` |
| `search-products-view.js` | Список текущих товаров, группы и виртуализация — `createSearchProductsView` |
| `saved-products-view.js` | Сохранённый список, группы и ленивые изображения — `createSavedProductsView` |
| `filter-controls.js` | Поля, категории, сброс, счётчик и сворачиваемый блок — `createFilterControls` |
| `linked-filters.js` | Связь поисковой строки и полей — `createLinkedFilters` |
| `search-editor.js` | Поле и автодополнение — `createSearchEditor` |
| `attribute-suggestions.js` | Кэш вариантов и статистики — `createAttributeSuggestions` |
| `search-help.js` | Подсказка синтаксиса — `createSearchHelp` |
| `image-search.js` | Образец изображения и управление группировкой — `createImageSearchControls` |
| `search-selection.js` | Панель выделения и сохранение выбранных — `createSearchSelection` |
| `saved-products-toolbar.js` | Кнопки сохранённого списка и выбранных товаров — `createSavedProductsToolbar` |
| `product-tooltip.js` | Название и статус карточки при наведении — `createProductTooltip` |
| `panel-tools.js` | Debug, обновление данных и настройки бейджей — `createPanelTools` |
| `extra-attributes.js` | Сводка заполненности атрибутов — `createExtraAttributesSummary` |
| `lifecycle.js` | Очистка внешних обработчиков и временного UI — `createUiLifecycle` |

`products/filtering.js` применяет условия; `filter-controls.js` создаёт UI этих
условий. `products-panel.js` держит общий режим, связывает части и закрывает их.

## Зависимости и состояние, важные перед переносом

Пути в таблице выше без `src/content/` относительны к этой папке.

- Пока используются обычные скрипты из массива `content_scripts[].js`, без
  imports/exports и сборки. Они разделяют область content scripts. Новые файлы
  содержат объявления функций и состояние; обращения к DOM и состоянию
  основного файла выполняются при вызове функций после загрузки скриптов.
  При добавлении файла явно подключайте его в manifest; один перенос в папку не загружает код.
- `sites.js` и `domains.js` не зависят от DOM или хранилища. В `units.js`
  нормализация чистая, но функции отображения и порядка читают `UNITS` из `content.js`.
- `similarity.js` владеет вычислениями и `_featureCache`, который пока читается
  панелью напрямую. `groupTilesByVisualSimilarity()` использует `getTileKey`
  из `products/fields.js`; `getImgSrc` передаётся вызывающей стороной.
- Точка входа picker — `openSelectorPickerPanel(hooks)`: hooks передают текущую
  конфигурацию, уведомления, перезагрузку конфигурации и действия панели.
  Picker также использует `CURRENT_PAGE_LINK_SELECTOR`, нормализацию конфигураций
  и доменов, `extractConfiguredElementValue`, `getConfiguredFieldText`,
  `getAllUnitResultsFromText` и `fmtUnit`. Подсветка, режим выбора, DOM и их
  очистка перенесены вместе. Это отдельный файл функции продукта, пока не
  полностью изолированный модуль; не копируйте его без перечисленных зависимостей.
- `search.js` объявляет функции без imports/exports. `content.js` вызывает их
  через общую область content scripts. При этом `matchesTileSearchTokens()`
  из `search.js` вызывает функции выделенных файлов товаров: `getTileTitle`,
  `normalizePrimarySearchFieldName`, `getDeliveryDate`, `getSelectorProfileForTile`,
  `findAllWithinTileOrSelf`, `getExtraTileAttributes` и другие.
  Зависимость двусторонняя; это ещё не изолированный модуль поиска.
- `SELECTORS`, `SELECTOR_PROFILES`, `TILE_PROFILE_MAP` и `UNITS` описывают
  конфигурацию и сопоставление карточек; `seenTiles` хранит DOM-карточки страницы.
- `savedKeysCache` и очередь `pendingSavedDataUpdates` связывают сбор страницы
  с сохранёнными товарами. `unitPricePriority` используется и расчётами, и UI.
- Большая панель держит собственное состояние в замыкании, включая `currentTiles`,
  `currentSavedTiles`, выделение, фильтры и DOM-элементы. Эти переменные нельзя
  автоматически считать доступными функциям верхнего уровня.
- `window._ssClosePopup`, `window._ssRefreshSearch`, `window._invalidateGroupCache`
  и другие свойства `window` связывают части content script. Это связи внутри
  его контекста, а не общий API для popup, settings или скриптов магазина.
- Наблюдатели, таймеры, обработчики DOM, стили и блокировка прокрутки имеют
  жизненный цикл. При переносе UI изучайте создание и очистку вместе.
- `products/fields.js`, `quantities.js` и `metrics.js` связаны вызовами друг
  друга и текущей конфигурацией. Сбор использует их результаты и обновляет
  метаданные через `storage/saved-products.js`. `savedKeysCache` пока принадлежит
  файлу collection и используется также хранением.
- Вызовы начальной миграции `migrateBase64FromHtml()` и обновления кэша
  `refreshSavedKeysCache()` оставлены в `content.js`: подключение файла хранения
  или сбора само по себе не запускает эти действия раньше инициализации.
- Автосбор не пишет в хранилище. Каждый шаг (`autoScrollStep`) вызывает `collectTiles()`, а карточки
  остаются в `seenTiles`, даже если сайт убирает их из DOM. Состояние — `autoScrollState` в auto-scroll.js;
  при выключении расширения его останавливает `removeExtensionRuntime`. Панель при старте закрывается,
  потому что блокирует прокрутку страницы.
- Номер в выдаче хранится только в runtime (`tileOriginIndex`, ключ карточки → номер) и не
  записывается в сохранённые товары; плашка показывается только на вкладке «Поиск».
  `loadIndexBadgePreferences()` вызывается из `content.js` рядом с `loadBadgePreferences()`.
- `ui/product-card.js` отвечает за одну карточку, не за всю панель. Её поля
  берутся из файлов products, а изображения — через images/storage.
- `products/sorting.js` не читает состояние панели; получает товары и правила
  аргументами, а значения извлекает через функции products. Выбранный кнопками
  `currentMode` принадлежит панели, а условия передаются в `products/filtering.js`.
  Разбор DSL используется и поиском, и сохранёнными товарами, и синхронизацией UI.
- `createProductsPanelStyle()` подключает style к document.head и возвращает
  тот же узел. Панель удаляет его при закрытии; жизненный цикл сохранён.
- `content.js` теперь около 300 строк: runtime, загрузка конфигурации и сообщения.
  Эвристики и UI счётчика выделены отдельно. `loadBadgePreferences`, миграция
  и начальный кэш запускаются из runtime в прежнем порядке.
- UI создаётся функциями с `dependencies`. Геттеры/сеттеры читают актуальное
  состояние панели; локальные состояния календаря, меню и редактора скрыты
  в их замыканиях. `destroy` очищает ресурсы, которые переживают удаление DOM.

## Настройки и сообщения

В `settings.js`: `init` загружает конфигурации; `renderSiteList` / `makeSiteCard`
отвечают за сайты; `renderUnitsList` / `makeUnitCard` — за единицы;
`parseWithUnitsConfig` — за встроенный тестер единиц; `renderVirtualizationSetting`
— за порог виртуализации; `renderDiffModal` — за предложения подбора селекторов.
Импорт/экспорт и очистка данных подключены непосредственно к элементам по ID.
`localStorage` с ключом `shopping-sorter-site-view` хранит порядок просмотра сайтов.

Сообщения к content script: `sortProducts`, `openSelectorPicker`, `startAutoScroll`
(ответ `{started, reason?}`), `stopAutoScroll`, `getAutoScrollState` (ответ `{running, collected, added, reason}`).
Кнопка «Авто-сбор прокруткой» в popup.js только отправляет их и опрашивает состояние.
`multi-search.js` сообщений не использует: вкладки открывает через `chrome.tabs.create`.
Сообщения к background от «Поиска на сайтах» и вкладок сбора: `multiSearchStart` (страница → окно со вкладками),
`multiSearchHello` (вкладка спрашивает роль), `multiSearchProgress {records, phase, reason}` (`phase`: collecting,
unsupported, empty, error, finished), `multiSearchStop`, `multiSearchCloseWindow`.
Сообщения к background: `openSettings`, `fetchImageAsBase64`, `setImage`,
`getImages`, `deleteImages`, `clearImages`, `pruneImages`, `getStorageSize`.
Перед изменением сообщения найдите отправителя и обработчик, включая формат ответа.

## Хранение и совместимость

- `chrome.storage.local`: `savedTiles`, `sites`, `units`, флаги и предпочтения UI;
  `indexBadgeVisible` (по умолчанию выключено) и `indexBadgePosition` — плашка номера в выдаче;
  `searchSites` — `[{id, name, template, enabled}]` сайты для поиска, `template` содержит `{query}`;
  `multiSearchRun` — `{runId, query, windowId, sites:[{siteId, name, url, tabId, status, reason, count}]}`, пишет только фон;
  `multiSearchData:<runId>:<siteId>` — `{records:[{key,title,price,rating,reviews,delivery,url,image,currency}]}` карточки текущего запуска (до 1000 на сайт); `multiSearchCollection` — постоянная ручная коллекция, накапливающая записи между запусками (до 5000 карточек, дедупликация по сайту и ключу); `multiSearchParallelLimit` — ограничение одновременных сборщиков (от 1, по умолчанию 2); `multiSearchAutoCollect` — галочка автосбора;
  `savedShopSearches` — `[{id, query, siteIds|null}]` сохранённые запросы товаров.
  Это не `savedSearchQueries` (фильтры-DSL в панели, `ui/saved-queries.js`);
  `ssBase64Migrated` — флаг существующей миграции; `_selectorDiffPending` — передача
  предложений настроек.
- IndexedDB: база `ShoppingSorterImages`, версия 1, store `images`, ключ записи `key`.
- Экспорт настроек: объект с `version`, `exported`, `sites`, `units`, `virtualizationThreshold`.
- Экспорт товаров: массив записей с доступным `imageDataUrl`; импорт требует `key`
  и `html`, отделяет изображение от метаданных и добавляет новые ключи.

Перенос кода должен сохранять эти контракты. Фактическое восстановление пока
не проверено; сценарии и ограничения находятся в [текущем состоянии](current-state.md).
