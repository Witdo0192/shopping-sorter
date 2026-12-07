const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createEnvironment} = require('./helpers/content-environment.cjs');
const root = path.resolve(__dirname, '..');

// Вкладка поиска: карточки появляются порциями по мере «прокрутки», как в тесте автопрокрутки.
function prepare({batches = 2} = {}) {
    const env = createEnvironment();
    const page = {scrollY: 0, loaded: 1};
    env.context.page = page;
    env.context.URL = URL;
    env.window.scrollTo = arg => { env.window.scrollY = arg.top; };
    env.document.scrollingElement = {get scrollHeight() { return page.loaded * 2000; }};
    env.data.multiSearchRun = {sites: [{url: 'http://example.test/?q=x'}, {url: 'http://other.test/?q=x'}]};
    const sent = [];
    env.context.chrome.runtime.sendMessage = (message, cb) => {
        if (message.action === 'multiSearchHello') {
            cb?.({role: {runId: 'r', siteId: 's', siteName: 'S', autoStart: env.context.roleAutoStart !== false, maxTiles: 1000}});
            return undefined;
        }
        sent.push(JSON.parse(JSON.stringify(message)));
        return Promise.resolve({ok: true});
    };
    vm.runInContext(`
        extensionEnabled = true;
        SELECTOR_PROFILES = [{tile: '.card'}];
        getBestProductImage = tile => tile.image ? {src: tile.image, dataset: {}} : null;
        getPrice = tile => tile.price; getTileTitle = tile => tile.title; getRating = () => 4.5;
        getReviewsCount = () => 10; getDeliveryDate = () => null; getTileUrl = tile => tile.url;
        detectCurrency = () => '₽';
        collectTiles = () => {
            for (let i = seenTiles.size; i < page.loaded * 5; i++) {
                seenTiles.set('k' + i, {title: 'Товар ' + i, price: 100 + i, url: 'http://example.test/p/' + i, image: i % 2 ? 'data:image/gif;base64,AAA' : '/img/' + i + '.jpg'});
            }
            if (window.scrollY >= page.loaded * 2000 - 900 - 4 && page.loaded < ${batches}) page.loaded++;
        };
    `, env.context);
    const tick = () => {
        const [id, fn] = [...env.timers.entries()][0] || [];
        if (!fn) return false;
        env.timers.delete(id);
        fn();
        return true;
    };
    return {env, page, sent, tick};
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('карточка превращается в запись: относительная картинка становится абсолютной, data-картинка отбрасывается', () => {
    const t = prepare();
    const record = vm.runInContext(`JSON.stringify([
        tileToMultiSearchRecord({title: 'T', price: 10, url: 'u', image: '/a.jpg'}, 'k'),
        tileToMultiSearchRecord({title: 'T', price: 99999999, url: 'u', image: 'data:image/gif;base64,AA'}, 'k')])`, t.env.context);
    const [withImage, noImage] = JSON.parse(record);
    assert.equal(withImage.image, 'https://example.test/a.jpg');
    assert.equal(withImage.price, 10);
    assert.equal(withImage.rating, 4.5);
    assert.equal(noImage.image, '');
    assert.equal(noImage.price, null);
});

test('в фон уходят только новые и изменившиеся карточки', () => {
    const t = prepare();
    vm.runInContext("seenTiles.set('a', {title: 'A', price: 1}); seenTiles.set('b', {title: 'B', price: 2});", t.env.context);
    const keys = () => JSON.parse(vm.runInContext('JSON.stringify(collectMultiSearchDeltas().map(r => r.key))', t.env.context));
    assert.deepEqual(keys(), ['a', 'b']);
    assert.deepEqual(keys(), []);
    vm.runInContext("seenTiles.set('b', {title: 'B', price: 3});", t.env.context);
    assert.deepEqual(keys(), ['b']);
});

test('вкладка из запуска сама собирает выдачу и сообщает итог; обычная страница фон не будит', async () => {
    const t = prepare({batches: 3});
    const started = vm.runInContext('startMultiSearchCollector()', t.env.context);
    t.env.flushStorage();
    await started;
    for (let i = 0; i < 300 && t.tick(); i++) await settle();
    const phases = t.sent.map(m => m.phase);
    assert.ok(phases.includes('collecting'));
    assert.equal(phases.at(-1), 'finished');
    assert.equal(t.sent.at(-1).reason, 'done');
    const keys = t.sent.flatMap(m => m.records.map(r => r.key));
    assert.equal(new Set(keys).size, 15, 'каждая карточка отправлена один раз');
    assert.equal(vm.runInContext('getAutoScrollStatus().running', t.env.context), false);

    const other = prepare();
    other.env.data.multiSearchRun = {sites: [{url: 'http://unrelated.test/?q=x'}]};
    const helloSeen = [];
    const original = other.env.context.chrome.runtime.sendMessage;
    other.env.context.chrome.runtime.sendMessage = (m, cb) => { helloSeen.push(m.action); return original(m, cb); };
    const run = vm.runInContext('startMultiSearchCollector()', other.env.context);
    other.env.flushStorage();
    await run;
    assert.deepEqual(helloSeen, []);
});

test('известный сайт без профилей — «не распознан»; остановленная вкладка автоматически не стартует', async () => {
    const t = prepare();
    vm.runInContext('SELECTOR_PROFILES = [];', t.env.context);
    const started = vm.runInContext('startMultiSearchCollector()', t.env.context);
    t.env.flushStorage();
    await started;
    assert.equal(t.sent.at(-1).phase, 'unsupported');

    const stopped = prepare();
    stopped.env.context.roleAutoStart = false;
    const run = vm.runInContext('startMultiSearchCollector()', stopped.env.context);
    stopped.env.flushStorage();
    await run;
    assert.equal(stopped.sent.length, 0);
});

test('скрытая вкладка ждёт показа и не прокручивается, видимая продолжает', () => {
    const t = prepare({batches: 5});
    t.env.document.hidden = true;
    vm.runInContext('startAutoScroll({waitWhenHidden: true})', t.env.context);
    for (let i = 0; i < 4; i++) t.tick();
    assert.equal(t.env.window.scrollY, 0);
    assert.equal(vm.runInContext('getAutoScrollStatus().running', t.env.context), true);
    t.env.document.hidden = false;
    t.tick();
    assert.ok(t.env.window.scrollY > 0);
});

test('multi-results.html подключает те же скрипты, что и content script, и затем multi-results.js', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    const html = fs.readFileSync(path.join(root, 'multi-results.html'), 'utf8');
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(scripts, [...manifest.content_scripts[0].js, 'multi-results.js']);
});

test('карточка общего поиска сохраняет ссылку, сайт и валюту при пересборке в «упрощённый» вид', () => {
    const t = prepare();
    const result = vm.runInContext(`(() => {
        const tile = buildCustomTileElement({key: 's|k', title: 'T', price: 10, rating: 4, reviews: 2, delivery: null, currency: '$', url: 'https://shop/p/1', site: 'Магазин', imgSrc: ''}, 180);
        getTileUrl = tile => tile.dataset.ssUrl;
        const again = createCustomSearchTile(tile, 180);
        return JSON.stringify({site: again.dataset.ssSite, currency: again.dataset.ssCurrency, url: again.dataset.ssUrl, key: again.dataset.ssKey});
    })()`, t.env.context);
    assert.deepEqual(JSON.parse(result), {site: 'Магазин', currency: '$', url: 'https://shop/p/1', key: 's|k'});
});
