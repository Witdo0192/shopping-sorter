const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {createEnvironment} = require('./helpers/content-environment.cjs');

// Страница высотой pageHeight с окном 900px. Каждая «порция» карточек появляется,
// когда прокрутка доходит до конца текущего содержимого, пока не исчерпан лимит порций.
function prepare({batches = 3, batchSize = 10} = {}) {
    const env = createEnvironment();
    const page = {scrollY: 0, loaded: 1, scrollCalls: []};
    env.context.page = page;
    env.window.scrollTo = arg => {page.scrollCalls.push(arg.top); env.window.scrollY = arg.top;};
    env.document.scrollingElement = {get scrollHeight() {return page.loaded * 2000;}};
    vm.runInContext(`
        extensionEnabled = true;
        const originalCollect = collectTiles;
        collectTiles = () => {
            const total = page.loaded * ${batchSize};
            for (let i = seenTiles.size; i < total; i++) seenTiles.set('k' + i, {});
            // сайт подгружает следующую порцию, когда пользователь у конца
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
    const run = (limit = 200) => {let n = 0; while (n++ < limit && tick()); return n;};
    const status = () => vm.runInContext('getAutoScrollStatus()', env.context);
    return {env, page, tick, run, status};
}

test('сбор доходит до конца выдачи, подгружая карточки, и сообщает о завершении', () => {
    const t = prepare({batches: 3, batchSize: 10});
    assert.equal(vm.runInContext('startAutoScroll().started', t.env.context), true);
    t.run();
    const status = t.status();
    assert.equal(status.running, false);
    assert.equal(status.reason, 'done');
    assert.equal(status.collected, 30);
    assert.equal(status.added, 20, 'первые 10 карточек были собраны до старта');
});

test('после завершения прежнее положение прокрутки возвращается', () => {
    const t = prepare();
    t.env.window.scrollY = 120;
    vm.runInContext('startAutoScroll()', t.env.context);
    t.run();
    assert.equal(t.page.scrollCalls.at(-1), 120);
});

test('повторный запуск во время сбора и запуск на нераспознанном сайте отклоняются', () => {
    const t = prepare();
    vm.runInContext('startAutoScroll()', t.env.context);
    assert.equal(vm.runInContext('startAutoScroll().reason', t.env.context), 'already-running');
    vm.runInContext('stopAutoScroll()', t.env.context);
    vm.runInContext('SELECTORS = {_broken: true}', t.env.context);
    assert.equal(vm.runInContext('startAutoScroll().reason', t.env.context), 'unsupported');
    vm.runInContext('extensionEnabled = false', t.env.context);
    assert.equal(vm.runInContext('startAutoScroll().reason', t.env.context), 'disabled');
});

test('«Стоп» и действие пользователя прерывают сбор без возврата прокрутки', () => {
    const t = prepare({batches: 50});
    vm.runInContext('startAutoScroll()', t.env.context);
    t.tick(); t.tick();
    const callsBefore = t.page.scrollCalls.length;
    t.env.window.dispatchEvent({type: 'wheel', isTrusted: true});
    assert.equal(t.status().running, false);
    assert.equal(t.status().reason, 'user');
    assert.equal(t.page.scrollCalls.length, callsBefore);
    assert.equal(vm.runInContext('autoScrollTimer', t.env.context), null, 'таймер шага снят');
});

test('программные события и обычные клавиши не прерывают сбор', () => {
    const t = prepare({batches: 50});
    vm.runInContext('startAutoScroll()', t.env.context);
    t.env.window.dispatchEvent({type: 'wheel', isTrusted: false});
    t.env.window.dispatchEvent({type: 'keydown', key: 'a', isTrusted: true});
    assert.equal(t.status().running, true);
    t.env.window.dispatchEvent({type: 'keydown', key: 'PageDown', isTrusted: true});
    assert.equal(t.status().running, false);
});

test('лимит карточек и лимит времени останавливают бесконечную ленту', () => {
    const limited = prepare({batches: 1000, batchSize: 10});
    vm.runInContext('AUTO_SCROLL_LIMITS.maxTiles = 25', limited.env.context);
    vm.runInContext('startAutoScroll()', limited.env.context);
    limited.run(500);
    assert.equal(limited.status().reason, 'limit');

    const slow = prepare({batches: 1000});
    vm.runInContext('AUTO_SCROLL_LIMITS.maxDurationMs = -1', slow.env.context);
    vm.runInContext('startAutoScroll()', slow.env.context);
    slow.run(10);
    assert.equal(slow.status().reason, 'timeout');
});

test('кнопка «Показать ещё» нажимается, обычные ссылки и чужие кнопки — нет', () => {
    const t = prepare({batches: 1});
    const {FakeElement} = t.env;
    const make = (tag, text) => Object.assign(new FakeElement(tag), {textContent: text, offsetParent: {}});
    const more = make('button', 'Показать ещё');
    const other = make('button', 'В корзину');
    let clicks = 0;
    more.addEventListener('click', () => {clicks++;});
    t.env.document.querySelectorAll = () => [other, more];
    assert.equal(vm.runInContext('findAutoScrollLoadMoreButton()', t.env.context), more);
    t.env.document.querySelectorAll = () => [other];
    assert.equal(vm.runInContext('findAutoScrollLoadMoreButton()', t.env.context), null);
    t.env.document.querySelectorAll = () => [more];
    vm.runInContext('startAutoScroll()', t.env.context);
    t.run(50);
    assert.ok(clicks >= 1);
});

test('плашка показывает ход сбора и итог, «Стоп» работает', () => {
    const t = prepare({batches: 50});
    vm.runInContext('startAutoScroll()', t.env.context);
    const indicator = () => t.env.document.getElementById('ss-auto-scroll-indicator');
    assert.ok(indicator());
    const stop = indicator().querySelectorAll('button').find(b => b.textContent === 'Стоп');
    stop.click();
    assert.equal(t.status().running, false);
    assert.ok(indicator().children.some(c => /остановлен/.test(c.textContent)));
    vm.runInContext('removeAutoScrollIndicator()', t.env.context);
    assert.equal(indicator(), null);
});
