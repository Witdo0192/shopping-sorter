const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Файл объявляет функции в общей области, как обычный скрипт страницы.
const context = vm.createContext({URL, encodeURIComponent});
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '..', 'multi-search-core.js'), 'utf8'), context);
const core = name => context[name];
// Массивы из vm-контекста имеют другой prototype: для deepEqual приводим к обычным объектам.
const plain = value => JSON.parse(JSON.stringify(value));

test('шаблон без {query}, с чужой схемой или не ссылка отклоняется', () => {
    const validate = core('validateSearchTemplate');
    assert.equal(validate('https://shop.example/search?q=').ok, false);
    assert.equal(validate('javascript:alert({query})').ok, false);
    assert.equal(validate('{query}').ok, false);
    assert.equal(validate('').ok, false);
    assert.equal(validate('  https://shop.example/s?q={query} ').template, 'https://shop.example/s?q={query}');
});

test('запрос кодируется, пробелы схлопываются, спецсимволы не ломают адрес', () => {
    const build = core('buildSearchUrl');
    assert.equal(build('https://a.example/s?q={query}', '  iPhone   15 '), 'https://a.example/s?q=iPhone%2015');
    assert.equal(build('https://a.example/s?q={query}', 'a&b=c#x'), 'https://a.example/s?q=a%26b%3Dc%23x');
    assert.equal(build('https://a.example/{query}/{query}', 'кот'), 'https://a.example/%D0%BA%D0%BE%D1%82/%D0%BA%D0%BE%D1%82');
    assert.equal(build('https://a.example/s?q={query}', '   '), null);
    assert.equal(build('https://a.example/s', 'x'), null);
});

test('сайты нормализуются: мусор отбрасывается, id уникальны, enabled по умолчанию true', () => {
    const normalize = core('normalizeSearchSites');
    const sites = normalize([
        {id: 'a', name: 'A', template: 'https://a.example/?q={query}'},
        {id: 'a', name: 'B', template: 'https://b.example/?q={query}', enabled: false},
        {name: '', template: 'https://c.example/?q={query}'},
        {name: 'D', template: 'ftp://d.example/{query}'},
        null
    ]);
    assert.equal(sites.length, 2);
    assert.equal(sites[0].enabled, true);
    assert.equal(sites[1].enabled, false);
    assert.notEqual(sites[0].id, sites[1].id);
    assert.deepEqual(plain(normalize(undefined)), []);
});

test('сохранённый запрос обновляется без дубля, регистр не важен, новый — первым', () => {
    const upsert = core('upsertSavedShopSearch');
    let list = upsert([], 'Кофеварка  рожковая', ['a']);
    list = upsert(list, 'наушники', null);
    const firstId = list[1].id;
    list = upsert(list, 'КОФЕВАРКА рожковая', ['a', 'b']);
    assert.equal(list.length, 2);
    assert.equal(list[0].id, firstId);
    assert.deepEqual(plain(list[0].siteIds), ['a', 'b']);
    assert.equal(list[1].query, 'наушники');
    assert.equal(list[1].siteIds, null);
    assert.equal(upsert(list, '   ', null).length, 2);
});

test('сохранённые запросы из хранилища очищаются от повреждённых записей', () => {
    const normalize = core('normalizeSavedShopSearches');
    const items = normalize([{query: 'a'}, {query: 'A'}, {query: ''}, {query: 5}, null, {query: 'b', siteIds: ['x', 1]}]);
    assert.deepEqual(plain(items.map(x => x.query)), ['a', 'b']);
    assert.deepEqual(plain(items[1].siteIds), ['x']);
});

test('цели открытия идут в порядке списка сайтов и только по выбранным', () => {
    const sites = [
        {id: '1', name: 'A', template: 'https://a.example/?q={query}', enabled: true},
        {id: '2', name: 'B', template: 'https://b.example/?q={query}', enabled: true},
        {id: '3', name: 'C', template: 'https://c.example/?q={query}', enabled: true}
    ];
    const targets = core('buildSearchTargets')(sites, ['3', '1'], 'чайник');
    assert.deepEqual(plain(targets.map(t => t.name)), ['A', 'C']);
    assert.equal(targets[0].url, 'https://a.example/?q=%D1%87%D0%B0%D0%B9%D0%BD%D0%B8%D0%BA');
});

test('все встроенные шаблоны проходят проверку', () => {
    // const-объявления не становятся свойствами контекста, читаем выражением.
    for (const preset of vm.runInContext('MULTI_SEARCH_PRESETS', context)) assert.equal(core('validateSearchTemplate')(preset.template).ok, true, preset.name);
});


test('parallel limit has no fixed upper cap', () => {
    const context = {};
    const vm = require('node:vm');
    vm.createContext(context);
    vm.runInContext(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'multi-search-core.js'), 'utf8'), context);
    assert.equal(context.normalizeMultiSearchParallelLimit(25), 25);
    assert.equal(context.normalizeMultiSearchParallelLimit(250), 250);
});
