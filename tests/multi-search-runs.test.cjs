const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const plain = value => JSON.parse(JSON.stringify(value));

function load(extra = {}) {
    const context = vm.createContext({URL, encodeURIComponent, Date, Promise, ...extra});
    for (const file of ['multi-search-core.js', 'multi-search-runs.js']) {
        vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
    }
    return context;
}

// Поддельный chrome: хранилище в памяти, окно с вкладками, журнал вызовов.
function fakeChrome({windowFocused = false, activeTab = 1} = {}) {
    const store = {};
    const calls = {updated: [], messages: [], removedWindows: []};
    const listeners = {message: null, removed: null};
    const api = {
        storage: {local: {
            async get(keys) {
                if (keys === null) return {...store};
                const list = Array.isArray(keys) ? keys : [keys];
                return Object.fromEntries(list.filter(k => k in store).map(k => [k, JSON.parse(JSON.stringify(store[k]))]));
            },
            async set(items) { Object.assign(store, JSON.parse(JSON.stringify(items))); },
            async remove(keys) { [].concat(keys).forEach(k => delete store[k]); }
        }},
        windows: {
            async create({url}) { return {id: 77, tabs: url.map((u, i) => ({id: i + 1, url: u}))}; },
            async get() { return {id: 77, focused: windowFocused}; },
            async remove(id) { calls.removedWindows.push(id); }
        },
        tabs: {
            async query() { return [{id: state.activeTab}]; },
            async update(id, props) { calls.updated.push([id, props]); state.activeTab = id; },
            sendMessage(id, message) { calls.messages.push([id, message]); return Promise.resolve(); },
            onRemoved: {addListener(fn) { listeners.removed = fn; }}
        },
        runtime: {onMessage: {addListener(fn) { listeners.message = fn; }}}
    };
    const state = {activeTab};
    return {api, store, calls, listeners, state};
}

const send = (listeners, message, tabId) => new Promise(resolve => listeners.message(message, {tab: tabId ? {id: tabId} : undefined}, resolve));
const record = (key, extra = {}) => ({key, title: 'Товар ' + key, price: 100, ...extra});
const sites = [
    {siteId: 'a', name: 'A', url: 'https://a.example/?q=x'},
    {siteId: 'b', name: 'B', url: 'https://b.example/?q=x'},
    {siteId: 'c', name: 'C', url: 'https://c.example/?q=x'}
];

test('слияние карточек: порядок первого появления, обновление по ключу, лимит и отбраковка мусора', () => {
    const ctx = load();
    const merge = ctx.mergeMultiSearchRecords;
    const first = plain(merge([], [record('1'), record('2'), null, {key: '', title: 'без ключа'}, {key: '3', title: ''}]));
    assert.deepEqual(first.records.map(r => r.key), ['1', '2']);
    const second = plain(merge(first.records, [record('2', {price: 90}), record('3')]));
    assert.deepEqual(second.records.map(r => [r.key, r.price]), [['1', 100], ['2', 90], ['3', 100]]);
    const capped = plain(merge(second.records, [record('4'), record('1', {price: 80})], 3));
    assert.equal(capped.overflow, true);
    assert.deepEqual(capped.records.map(r => [r.key, r.price]), [['1', 80], ['2', 90], ['3', 100]]);
});

test('запись карточки: числа приводятся, data-картинка и чужая схема отбрасываются', () => {
    const ctx = load();
    const normalized = plain(ctx.normalizeMultiSearchRecord({key: 'k', title: 'T', price: '12.5', rating: '', reviews: 'abc', image: 'data:image/png;base64,AAAA', url: 'https://x/y'}));
    assert.equal(normalized.price, 12.5);
    assert.equal(normalized.rating, null);
    assert.equal(normalized.reviews, null);
    assert.equal(normalized.image, '');
    assert.equal(normalized.url, 'https://x/y');
});

test('очередь вкладок: по кругу среди работающих, не раньше конца отрезка, единственную не трогаем', () => {
    const ctx = load();
    const pick = ctx.pickNextRotationTab;
    const list = status => [{tabId: 1, status: status[0]}, {tabId: 2, status: status[1]}, {tabId: 3, status: status[2]}];
    assert.equal(pick(list(['collecting', 'collecting', 'collecting']), 1, 10000, 0), 2);
    assert.equal(pick(list(['collecting', 'collecting', 'collecting']), 3, 10000, 0), 1);
    assert.equal(pick(list(['collecting', 'collecting', 'collecting']), 1, 1000, 0), null, 'отрезок ещё не истёк');
    assert.equal(pick(list(['collecting', 'done', 'done']), 1, 99999, 0), null, 'работает только одна');
    assert.equal(pick(list(['done', 'loading', 'done']), 1, 1, 0), 2, 'завершённую активную вкладку меняем сразу');
    assert.equal(pick(list(['done', 'done', 'stopped']), 1, 99999, 0), null);
});

test('старт: окно создаётся, запускает не больше двух вкладок и ставит остальные в очередь', async () => {
    const f = fakeChrome();
    f.store['multiSearchData:old:a'] = {records: [record('x')]};
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    const answer = plain(await send(f.listeners, {action: 'multiSearchStart', query: 'кофе', sites}));
    assert.equal(answer.ok, true);
    assert.deepEqual(plain(f.store.multiSearchRun.sites.map(s => [s.siteId, s.tabId, s.status])), [['a', 1, 'loading'], ['b', 2, 'loading'], ['c', 3, 'queued']]);
    assert.equal(f.store.multiSearchRun.query, 'кофе');
    assert.equal(f.store.multiSearchRun.parallelLimit, 2);
    assert.equal('multiSearchData:old:a' in f.store, false);
    assert.equal(plain(await send(f.listeners, {action: 'multiSearchStart', query: 'x', sites: []})).ok, false);
});

test('роль вкладки: известная получает сайт и лимит, чужая — null, остановленная не стартует сама', async () => {
    const f = fakeChrome();
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    await send(f.listeners, {action: 'multiSearchStart', query: 'q', sites});
    const role = plain((await send(f.listeners, {action: 'multiSearchHello'}, 2)).role);
    assert.equal(role.siteId, 'b');
    assert.equal(role.autoStart, true);
    assert.equal((await send(f.listeners, {action: 'multiSearchHello'}, 99)).role, null);
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'finished', reason: 'user', records: []}, 2);
    assert.equal((await send(f.listeners, {action: 'multiSearchHello'}, 2)).role.autoStart, false);
});

test('прогресс: карточки накапливаются по сайтам, фазы превращаются в статусы, чужая вкладка игнорируется', async () => {
    const f = fakeChrome({windowFocused: true});
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    await send(f.listeners, {action: 'multiSearchStart', query: 'q', sites});
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'collecting', records: [record('1'), record('2')]}, 1);
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'collecting', records: [record('2', {price: 50}), record('3')]}, 1);
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'finished', reason: 'done', records: []}, 1);
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'unsupported', records: []}, 2);
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'empty', records: []}, 3);
    assert.equal((await send(f.listeners, {action: 'multiSearchProgress', phase: 'collecting', records: [record('9')]}, 42)).ok, false);
    const run = plain(f.store.multiSearchRun);
    assert.deepEqual(run.sites.map(s => [s.status, s.count]), [['done', 3], ['unsupported', 0], ['empty', 0]]);
    const data = f.store['multiSearchData:' + run.runId + ':a'].records;
    assert.deepEqual(plain(data.map(r => [r.key, r.price])), [['1', 100], ['2', 50], ['3', 100]]);
    assert.equal(f.calls.updated.length, 0, 'окно в фокусе — вкладки не переключаются');
});

test('ротация: следующая работающая вкладка получает показ, когда активная завершилась', async () => {
    const f = fakeChrome({activeTab: 1});
    f.store.multiSearchParallelLimit = 1;
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    await send(f.listeners, {action: 'multiSearchStart', query: 'q', sites});
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'finished', reason: 'done', records: []}, 1);
    assert.deepEqual(plain(f.calls.updated[0]), [2, {active: true}]);
});

test('«Стоп» останавливает работающие вкладки, закрытие окна и закрытие вкладки меняют статусы', async () => {
    const f = fakeChrome();
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    await send(f.listeners, {action: 'multiSearchStart', query: 'q', sites});
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'finished', reason: 'done', records: []}, 1);
    await send(f.listeners, {action: 'multiSearchStop'});
    assert.deepEqual(plain(f.calls.messages.map(m => m[0])), [3, 2, 3]);
    assert.deepEqual(plain(f.store.multiSearchRun.sites.map(s => s.status)), ['done', 'stopped', 'stopped']);
    await send(f.listeners, {action: 'multiSearchCloseWindow'});
    assert.deepEqual(plain(f.calls.removedWindows), [77]);

    const g = fakeChrome();
    const runs2 = load().createMultiSearchRuns(g.api);
    runs2.install();
    await send(g.listeners, {action: 'multiSearchStart', query: 'q', sites});
    await g.listeners.removed(3);
    assert.equal(g.store.multiSearchRun.sites[2].status, 'closed');
});


test('завершение вкладки запускает следующую из очереди, а результаты попадают в коллекцию', async () => {
    const f = fakeChrome({windowFocused: true});
    f.store.multiSearchCollection = {id: 'collection-1', createdAt: 1, updatedAt: 1, records: []};
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    await send(f.listeners, {action: 'multiSearchStart', query: 'q', sites});
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'collecting', records: [record('one')]}, 1);
    assert.equal(f.store.multiSearchCollection.records.length, 1);
    assert.equal(f.store.multiSearchCollection.records[0].siteName, 'A');
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'finished', reason: 'done', records: []}, 1);
    assert.equal(f.store.multiSearchRun.sites[2].status, 'loading');
    assert.deepEqual(plain(f.calls.messages.at(-1)), [3, {action: 'multiSearchResume'}]);
});

test('создание новой коллекции заменяет прежнюю пустой коллекцией с новым id', async () => {
    const f = fakeChrome();
    f.store.multiSearchCollection = {id: 'old', records: [record('old')]};
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    const result = plain(await send(f.listeners, {action: 'multiSearchNewCollection'}));
    assert.equal(result.ok, true);
    assert.notEqual(result.collection.id, 'old');
    assert.deepEqual(result.collection.records, []);
});


test('после завершения сбор возобновляется на следующей странице того же магазина при активной коллекции', async () => {
    const f = fakeChrome({windowFocused: true});
    f.store.multiSearchCollection = {id: 'collection-1', createdAt: 1, updatedAt: 1, records: []};
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    await send(f.listeners, {action: 'multiSearchStart', query: 'q', sites: sites.slice(0, 1)});
    await send(f.listeners, {action: 'multiSearchProgress', phase: 'finished', reason: 'done', records: []}, 1);
    const role = plain((await send(f.listeners, {action: 'multiSearchHello'}, 1)).role);
    assert.equal(role.autoStart, true);
    assert.equal(f.store.multiSearchRun.sites[0].status, 'loading');
});

test('ручной поиск пополняет единую коллекцию только при глобально включённом флаге и дедуплицирует по сайту', async () => {
    const f = fakeChrome();
    f.store.manualCollectionEnabled = true;
    f.store.multiSearchCollection = {id: 'collection', createdAt: 1, updatedAt: 1, records: []};
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    const sendManual = (records, url = 'https://shop.example/search?q=x') => new Promise(resolve => {
        f.listeners.message({action: 'appendManualCollection', records}, {tab: {id: 44, url}}, resolve);
    });
    assert.equal((await sendManual([record('p1'), record('p2')])).ok, true);
    await sendManual([record('p1', {price: 75})]);
    assert.deepEqual(f.store.multiSearchCollection.records.map(r => [r.key, r.price]), [['p1', 75], ['p2', 100]]);
    await sendManual([record('p3'), record('p3', {price: 60})]);
    assert.equal(f.store.multiSearchCollection.records.filter(r => r.key === 'p3').length, 1, 'дубли в одном сообщении схлопываются');
    const internal = await new Promise(resolve => f.listeners.message(
        {action: 'appendManualCollection', records: [record('self-copy')]},
        {tab: {id: 55, url: 'chrome-extension://abcdefghijklmnop/multi-results.html?collection=1'}}, resolve
    ));
    assert.equal(internal.ignored, 'internal-page');
    assert.equal(f.store.multiSearchCollection.records.some(r => r.key === 'self-copy'), false, 'служебная страница расширения не может пополнить коллекцию');
    f.store.manualCollectionEnabled = false;
    const ignored = await sendManual([record('p3')]);
    assert.equal(ignored.disabled, true);
    assert.deepEqual(f.store.multiSearchCollection.records.map(r => r.key), ['p1', 'p2', 'p3']);
});

test('очистка коллекции заменяет её пустой коллекцией, не затрагивая глобальный флаг', async () => {
    const f = fakeChrome();
    f.store.manualCollectionEnabled = true;
    f.store.multiSearchCollection = {id: 'old', createdAt: 1, updatedAt: 1, records: [record('x')]};
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    const answer = plain(await send(f.listeners, {action: 'clearProductCollection'}));
    assert.equal(answer.ok, true);
    assert.equal(answer.collection.records.length, 0);
    assert.notEqual(answer.collection.id, 'old');
    assert.equal(f.store.manualCollectionEnabled, true);
});


test('при запуске удаляются старые самодобавленные записи с источником unknown', async () => {
    const f = fakeChrome();
    f.store.multiSearchCollection = {id: 'existing', createdAt: 1, updatedAt: 1, records: [
        {...record('valid'), siteId: 'manual:shop.example', siteName: 'shop.example'},
        {...record('bad-site-id'), siteId: 'manual:unknown', siteName: 'unknown'},
        {...record('bad-name'), siteId: 'manual:extension.local', siteName: 'unknown'}
    ]};
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.store.multiSearchCollection.records.map(r => r.key), ['valid']);
});


test('удаление выбранных карточек из коллекции удаляет только точные составные ключи', async () => {
    const f = fakeChrome();
    f.store.multiSearchCollection = {
        id: 'collection-1', records: [
            {siteId: 'shop-a', key: '1', title: 'A1'},
            {siteId: 'shop-a', key: '2', title: 'A2'},
            {siteId: 'shop-b', key: '1', title: 'B1'}
        ]
    };
    const runs = load().createMultiSearchRuns(f.api);
    runs.install();
    const answer = plain(await send(f.listeners, {
        action: 'removeCollectionRecords',
        keys: ['shop-a|1', 'shop-b|1', 'not-present|x']
    }));
    assert.equal(answer.ok, true);
    assert.equal(answer.removed, 2);
    assert.deepEqual(plain(f.store.multiSearchCollection.records.map(r => [r.siteId, r.key])), [['shop-a', '2']]);
});
