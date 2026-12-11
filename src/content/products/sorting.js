// Правила @сортировка, значения полей и сравнение товаров.
// Не зависит от DOM панели; использует функции извлечения данных products.

function parseSortRulesFromQuery(query) {
    const rules = [];
    const re = /@сортировка\s*\(([^()]*)\)/giu;
    let m;
    while ((m = re.exec(String(query || ''))) !== null) {
        const parts = m[1].split(',').map(x => x.trim()).filter(Boolean);
        const field = parts[0] || '';
        const rawDir = (parts[1] || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, '');
        let direction = null;
        if (['возр','возрастание','повозрастанию','asc','а-я','ая','↑'].includes(rawDir)) direction = 'asc';
        if (['убыв','убывание','поубыванию','desc','я-а','яа','↓'].includes(rawDir)) direction = 'desc';
        // Необязательный третий параметр — величина для «цена/ед.»: авто, вес, объём и т. д.
        // Если направление пропущено, величину можно указать вторым параметром.
        let unit = parts.length > 2 ? parts[2] : null;
        if (unit === null && parts.length === 2 && !direction) unit = parts[1];
        if (field) rules.push({ field, direction, unit });
    }
    return rules;
}
function stripSortRulesFromQuery(query) {
    return String(query || '').replace(/@сортировка\s*\([^()]*\)/giu, ' ').replace(/\s+/g, ' ').trim();
}
function normalizeSortFieldName(name) {
    return String(name || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
}

const DSL_UNIT_PRICE_FIELDS = ['цена/ед.','цена/ед','цена за ед.','цена за единицу','price/unit'];
function isUnitPriceSortField(field) {
    return DSL_UNIT_PRICE_FIELDS.includes(normalizeSortFieldName(field));
}

// Величина из запроса → ключ категории, 'auto' или null (не распознана: тогда действует выбор в шапке).
function resolveSortUnitPriority(raw) {
    const n = normalizeSortFieldName(raw);
    if (!n) return null;
    if (['авто','auto'].includes(n)) return 'auto';
    for (const key of Object.keys(UNITS || {})) {
        if (normalizeSortFieldName(key) === n || normalizeSortFieldName(getCategoryDisplayName(key)) === n) return key;
    }
    return null;
}

// Как величину категории писать в запросе: нижним регистром, как в названии категории.
function sortUnitQueryLabel(priority) {
    return priority === 'auto' || !priority ? 'авто' : normalizeSortFieldName(getCategoryDisplayName(priority));
}

// Величина первого правила «цена/ед.» с явно заданным параметром; null — параметра нет.
function getQuerySortUnitPriority(query) {
    const rule = parseSortRulesFromQuery(query).find(r => isUnitPriceSortField(r.field) && r.unit != null && resolveSortUnitPriority(r.unit));
    return rule ? resolveSortUnitPriority(rule.unit) : null;
}

// Записывает величину в параметр первого правила «цена/ед.» (создаёт его при отсутствии).
function setQuerySortUnitPriority(query, priority) {
    let done = false;
    return String(query || '').replace(/@сортировка\s*\(([^()]*)\)/giu, (whole, inner) => {
        if (done) return whole;
        const parts = inner.split(',').map(x => x.trim());
        if (!isUnitPriceSortField(parts[0])) return whole;
        done = true;
        const rawDir = (parts[1] || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, '');
        const isDir = ['возр','возрастание','повозрастанию','asc','а-я','ая','↑','убыв','убывание','поубыванию','desc','я-а','яа','↓'].includes(rawDir);
        const dir = isDir ? parts[1] : 'возр';
        return `@сортировка(${parts[0]}, ${dir}, ${sortUnitQueryLabel(priority)})`;
    });
}

function getDslSortFieldValue(tile, field, unitPriority) {
    const n = normalizeSortFieldName(field);
    if (['цена','price'].includes(n)) return { type:'number', value:getPrice(tile), missing:getPrice(tile) >= 99999999, defaultDir:'asc' };
    if (['цена/ед.','цена/ед','цена за ед.','цена за единицу','price/unit'].includes(n)) {
        const v=getPricePerUnit(tile, unitPriority || undefined); return { type:'number', value:v?.value ?? null, missing:!v, defaultDir:'asc' };
    }
    if (['рейтинг','rating'].includes(n)) { const v=getRating(tile); return { type:'number', value:v, missing:v==null, defaultDir:'desc' }; }
    if (['отзывы','отзыв','reviews'].includes(n)) { const v=getReviewsCount(tile); return { type:'number', value:v, missing:v==null, defaultDir:'desc' }; }
    if (['доставка','дата','delivery'].includes(n)) { const v=getDeliveryDate(tile); return { type:'date', value:v, missing:v==null, defaultDir:'asc' }; }
    if (['название','товар','name','title'].includes(n)) { const v=String(tile?.querySelector?.('a')?.textContent || tile?.textContent || '').trim(); return { type:'text', value:v, missing:!v, defaultDir:'asc' }; }
    const defs=getExtraDefinitions([tile]);
    const def=defs.find(x=>normalizeSortFieldName(x.name)===n);
    if (!def) return { type:'text', value:null, missing:true, defaultDir:'asc' };
    if (def.kind === 'quantity') { const v=getExtraNumericValue(tile, def.name); return { type:'number', value:v, missing:v==null, defaultDir:'asc' }; }
    const attrs=getExtraTileAttributes(tile);
    const key=Object.keys(attrs).find(k=>normalizeSortFieldName(k)===n);
    const v=key ? String(attrs[key]).trim() : '';
    return { type:'text', value:v, missing:!v, defaultDir:'asc' };
}
const dslTextCollator = new Intl.Collator('ru', { numeric:true, sensitivity:'base' });
function compareByDslSortRules(a, b, rules) {
    for (const rule of rules) {
        if (rule._priority === undefined) rule._priority = rule.unit != null && isUnitPriceSortField(rule.field) ? resolveSortUnitPriority(rule.unit) : null;
        const av=getDslSortFieldValue(a, rule.field, rule._priority), bv=getDslSortFieldValue(b, rule.field, rule._priority);
        const dir=rule.direction || av.defaultDir || bv.defaultDir || 'asc';
        if (av.missing && !bv.missing) return 1;
        if (!av.missing && bv.missing) return -1;
        if (av.missing && bv.missing) continue;
        let diff = av.type === 'text' || bv.type === 'text' ? dslTextCollator.compare(String(av.value), String(bv.value)) : av.value - bv.value;
        if (diff !== 0) return dir === 'desc' ? -diff : diff;
    }
    return 0;
}
