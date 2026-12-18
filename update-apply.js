// Установка новой версии поверх папки расширения. Расширение из папки не может менять свои файлы само,
// поэтому пользователь один раз выдаёт доступ к этой папке (File System Access API). Дальше: скачанный архив
// распаковывается в памяти, проверяется, прежние файлы копируются в _backup/<версия>/, новые записываются
// (manifest.json последним), и расширение перезагружается. Зависит от update-check.js (compareVersions).

const UPDATE_BACKUP_DIR = '_backup';
const UPDATE_SKIP_PATH = /^(node_modules|\.git|_backup)\/|(^|\/)\.DS_Store$/;

// ── ZIP без внешних библиотек (методы «без сжатия» и deflate; ZIP64 не нужен для такого размера) ─────────────
async function inflateRawBytes(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readZipEntries(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
        if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Скачанный файл не похож на ZIP-архив');
    const count = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    if (count === 0xffff || offset === 0xffffffff) throw new Error('ZIP64 не поддерживается');
    const decoder = new TextDecoder('utf-8');
    const entries = [];
    for (let i = 0; i < count; i++) {
        if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('Архив повреждён (каталог файлов)');
        const method = view.getUint16(offset + 10, true);
        const compressedSize = view.getUint32(offset + 20, true);
        const nameLength = view.getUint16(offset + 28, true);
        const extraLength = view.getUint16(offset + 30, true);
        const commentLength = view.getUint16(offset + 32, true);
        const localOffset = view.getUint32(offset + 42, true);
        const path = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
        offset += 46 + nameLength + extraLength + commentLength;
        if (path.endsWith('/')) continue;
        if (path.startsWith('/') || path.includes('\\') || path.includes(':') || path.split('/').some(part => part === '..' || part === '')) {
            throw new Error(`Недопустимый путь в архиве: ${path}`);
        }
        entries.push({path, method, compressedSize, localOffset});
    }
    const read = async entry => {
        if (view.getUint32(entry.localOffset, true) !== 0x04034b50) throw new Error(`Архив повреждён: ${entry.path}`);
        const start = entry.localOffset + 30 + view.getUint16(entry.localOffset + 26, true) + view.getUint16(entry.localOffset + 28, true);
        const raw = bytes.subarray(start, start + entry.compressedSize);
        if (entry.method === 0) return raw;
        if (entry.method === 8) return inflateRawBytes(raw);
        throw new Error(`Неподдерживаемый способ сжатия (${entry.method}) в ${entry.path}`);
    };
    return {entries, read};
}

// Определяет корень проекта в архиве (GitHub кладёт всё в папку «репозиторий-ветка/») и список файлов для записи.
function planExtensionUpdate(entries) {
    const manifestEntry = entries
        .filter(e => e.path === 'manifest.json' || /^[^/]+\/manifest\.json$/.test(e.path))
        .sort((a, b) => a.path.length - b.path.length)[0];
    if (!manifestEntry) throw new Error('В архиве нет manifest.json: это не архив расширения');
    const prefix = manifestEntry.path.slice(0, -'manifest.json'.length);
    const files = entries
        .filter(e => e.path.startsWith(prefix))
        .map(e => ({rel: e.path.slice(prefix.length), entry: e}))
        .filter(f => f.rel && !UPDATE_SKIP_PATH.test(f.rel));
    return {prefix, files};
}

// Файлы, на которые ссылается manifest: если чего-то нет в архиве, обновление сломало бы расширение.
function manifestFileReferences(manifest) {
    const refs = [manifest?.background?.service_worker, manifest?.action?.default_popup, manifest?.options_page,
        ...(manifest?.content_scripts || []).flatMap(c => [...(c.js || []), ...(c.css || [])])];
    return [...new Set(refs.filter(Boolean))];
}

// ── Файловая система ────────────────────────────────────────────────────────────────────────────────────────
async function getFileIfExists(root, relPath) {
    const parts = relPath.split('/');
    let dir = root;
    try {
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
        return await dir.getFileHandle(parts[parts.length - 1]);
    } catch (error) {
        if (error?.name === 'NotFoundError' || error?.name === 'TypeMismatchError') return null;
        throw error;
    }
}

async function writeFileAt(root, relPath, data) {
    const parts = relPath.split('/');
    let dir = root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, {create: true});
    const handle = await dir.getFileHandle(parts[parts.length - 1], {create: true});
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
}

// Папка должна быть той самой, из которой загружено расширение: тот же manifest.json (имя и версия).
async function verifyExtensionFolder(root, currentManifest) {
    const handle = await getFileIfExists(root, 'manifest.json');
    if (!handle) throw new Error('В выбранной папке нет manifest.json. Выберите папку, из которой загружено расширение.');
    let manifest;
    try { manifest = JSON.parse(await (await handle.getFile()).text()); }
    catch { throw new Error('manifest.json в выбранной папке не читается'); }
    if (manifest.name !== currentManifest.name || manifest.version !== currentManifest.version) {
        throw new Error(`В выбранной папке «${manifest.name} ${manifest.version}», а установлено «${currentManifest.name} ${currentManifest.version}». Выберите папку, из которой загружено это расширение.`);
    }
}

// Главная операция. Возвращает {version, written, backedUp}. Ничего не пишет, пока архив не проверен целиком.
async function applyExtensionUpdate({root, zipBytes, currentManifest, onProgress = () => {}, allowSameVersion = false}) {
    await verifyExtensionFolder(root, currentManifest);
    const zip = readZipEntries(zipBytes);
    const plan = planExtensionUpdate(zip.entries);
    const newManifestEntry = plan.files.find(f => f.rel === 'manifest.json');
    const newManifest = JSON.parse(new TextDecoder().decode(await zip.read(newManifestEntry.entry)));
    if (newManifest.name !== currentManifest.name) throw new Error(`В архиве другое расширение: «${newManifest.name}»`);
    if (!allowSameVersion && compareVersions(newManifest.version, currentManifest.version) <= 0) {
        throw new Error(`В архиве версия ${newManifest.version}, она не новее установленной ${currentManifest.version}`);
    }
    const present = new Set(plan.files.map(f => f.rel));
    const missing = manifestFileReferences(newManifest).filter(file => !present.has(file));
    if (missing.length) throw new Error(`В архиве нет файлов из manifest.json: ${missing.join(', ')}`);

    // Содержимое всех файлов читаем заранее: ошибка распаковки не должна застать нас посреди записи.
    onProgress(`Распаковка (${plan.files.length} файлов)…`);
    const contents = new Map();
    for (const file of plan.files) contents.set(file.rel, await zip.read(file.entry));

    const backupRoot = `${UPDATE_BACKUP_DIR}/${currentManifest.version}`;
    try { await (await root.getDirectoryHandle(UPDATE_BACKUP_DIR)).removeEntry(currentManifest.version, {recursive: true}); }
    catch (error) { if (error?.name !== 'NotFoundError') throw error; }
    let backedUp = 0;
    onProgress('Резервная копия прежних файлов…');
    for (const file of plan.files) {
        const existing = await getFileIfExists(root, file.rel);
        if (!existing) continue;
        await writeFileAt(root, `${backupRoot}/${file.rel}`, await existing.getFile());
        backedUp++;
    }

    // manifest.json последним: если запись прервётся, расширение продолжит работать по прежнему manifest.
    const ordered = [...plan.files.filter(f => f.rel !== 'manifest.json'), newManifestEntry];
    let written = 0;
    for (const file of ordered) {
        await writeFileAt(root, file.rel, contents.get(file.rel));
        written++;
        if (written % 10 === 0 || written === ordered.length) onProgress(`Запись файлов: ${written} из ${ordered.length}`);
    }
    return {version: newManifest.version, written, backedUp, backupDir: backupRoot};
}

// ── Сохранённый доступ к папке (IndexedDB хранит handle между запусками) ───────────────────────────────────
function openUpdateHandleDb() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('ShoppingSorterUpdate', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('handles');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function saveExtensionFolderHandle(handle) {
    const db = await openUpdateHandleDb();
    await new Promise((resolve, reject) => {
        const tx = db.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(handle, 'extensionDir');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
    });
}

async function loadExtensionFolderHandle() {
    const db = await openUpdateHandleDb();
    return new Promise((resolve, reject) => {
        const request = db.transaction('handles').objectStore('handles').get('extensionDir');
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
    });
}

// Нужен жест пользователя (клик): Chrome может заново спросить разрешение после перезапуска браузера.
async function ensureFolderWritable(handle) {
    const mode = {mode: 'readwrite'};
    if ((await handle.queryPermission(mode)) === 'granted') return true;
    return (await handle.requestPermission(mode)) === 'granted';
}
