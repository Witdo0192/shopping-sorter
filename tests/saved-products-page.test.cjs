const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');

test('saved-products.html loads the same scripts as the content script, then the page script', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));
    const html = fs.readFileSync(path.join(root,'saved-products.html'),'utf8');
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(scripts,[...manifest.content_scripts[0].js,'saved-products-page.js']);
    for (const file of scripts) assert.ok(fs.existsSync(path.join(root,file)),file);
});

test('popup falls back to the extension page when the tab has no content script', () => {
    const popup = fs.readFileSync(path.join(root,'popup.js'),'utf8');
    assert.match(popup,/saved-products\.html/);
    assert.match(popup,/lastError\)\s*\{\s*openSavedProductsPage\(\)/);
});


test('manual collection toggle is in extension popup, not in product panel', () => {
    const popupHtml = fs.readFileSync(path.join(root,'popup.html'),'utf8');
    const popupJs = fs.readFileSync(path.join(root,'popup.js'),'utf8');
    const panel = fs.readFileSync(path.join(root,'src/content/ui/products-panel.js'),'utf8');
    assert.match(popupHtml,/id="manualCollectionIcon"/);
    assert.match(popupJs,/manualCollectionEnabled/);
    assert.doesNotMatch(panel,/в коллекцию/);
    assert.ok(popupHtml.indexOf('id="manualCollectionIcon"') > popupHtml.indexOf('id="liveCounterToggle"'));
    assert.match(popupHtml,/id="openCollection"/);
});


test('saved view filters supplied saved tiles without mutating the shared seenTiles map', () => {
    const view = fs.readFileSync(path.join(root,'src/content/ui/saved-products-view.js'),'utf8');
    assert.match(view,/getFilteredAndSorted\(\s*dependencies\.searchInput\.value,\s*\[\.\.\.savedTileMap\.values\(\)\]\s*\)/);
    assert.doesNotMatch(view,/seenTiles\.clear\(\)/);
});

test('collection page exposes deletion of selected collection records', () => {
    const selection = fs.readFileSync(path.join(root,'src/content/ui/search-selection.js'),'utf8');
    const runs = fs.readFileSync(path.join(root,'multi-search-runs.js'),'utf8');
    const results = fs.readFileSync(path.join(root,'multi-results.js'),'utf8');
    assert.match(selection,/removeCollectionRecords/);
    assert.match(selection,/Удалить из коллекции/);
    assert.match(runs,/action === 'removeCollectionRecords'/);
    assert.match(results,/if \(collectionOnly\)/);
});
