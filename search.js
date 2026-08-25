console.log('✅ Ozon Sorter search.js загружен');

// ─── Парсер поисковых запросов ────────────────────────────────────────────────

function wordToRegex(word) {
    // Экранируем спецсимволы regex, но оставляем [] нетронутыми — они обработаются ниже
    // Порядок: сначала проверяем наличие [] и заменяем на regex-класс символов
    // [ио] → [ио], [аб] → [аб] и т.д.
    // Экранируем всё кроме *, ?, [] и их содержимого
    let pattern = '';
    let i = 0;
    while (i < word.length) {
        const ch = word[i];
        if (ch === '[') {
            // Найти закрывающую скобку
            const end = word.indexOf(']', i + 1);
            if (end !== -1) {
                // Содержимое [...] — варианты символов, передаём как regex character class
                const inner = word.slice(i + 1, end);
                // Экранируем спецсимволы внутри класса (кроме дефиса в конце/начале)
                pattern += '[' + inner.replace(/[.+^${}()|\\]/g, '\\$&') + ']';
                i = end + 1;
                continue;
            }
        }
        if (ch === '*') { pattern += '.*'; i++; continue; }
        if (ch === '?') { pattern += '.';  i++; continue; }
        // Экранируем спецсимволы regex
        pattern += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
        i++;
    }
    return { regex: new RegExp(pattern, 'i'), exclude: false };
}

// Нормализует текст: заменяет все варианты десятичных разделителей на '.'
// и убирает символы-разделители тысяч, чтобы '0，5', '0·5', '0 5' → '0.5'
function normalizeNumberText(text) {
    return text
        // Типографские и unicode варианты запятой/точки как десятичного разделителя
        .replace(/[\uFF0C\u066B\u00B7\u2019\u2018]/g, ',') // fullwidth comma, arabic decimal, middle dot, quotes
        // Неразрывные пробелы между цифрами — убираем (разделители тысяч)
        .replace(/(\d)[\u00A0\u202F\u2009\u2007](\d)/g, '$1$2')
        // Обычные пробелы как разделители тысяч: строго 3 цифры после пробела (1 000, 10 000)
        .replace(/(\d{1,3}) (\d{3})(?!\d)/g, '$1$2')
        // Дробные числа записанные через пробел вместо точки/запятой:
        // "0 5 кг" → "0.5 кг", "1 95л" → "1.95л"
        // Правило: 1-2 цифры после пробела, за которыми не-цифра или конец строки
        // (тысячи уже обработаны выше и имеют ровно 3 цифры)
        .replace(/(?<![.,])(\d) (\d{1,2})(?=\D|$)/g, '$1.$2');
}

// Проверяет, содержит ли текст число в диапазоне [min, max]
function textContainsNumberInRange(text, min, max) {
    const normalized = normalizeNumberText(text);
    // Матчим автономные числа:
    // Lookbehind: не должно быть буквы, цифры или разделителя (.,) перед числом
    //   → блокирует артикулы (K0004), версии (v2.0), слитные слова (iPhone15)
    //   → X/x не блокирует — чтобы размеры "50x30" парсились как [50, 30]
    // Lookahead: не должно быть разделителя или цифры после
    //   → число может заканчиваться буквой-единицей (1.95л, 0.5кг) — это ОК
    const numRe = /(?<![A-WYZa-wyzА-Яа-яЁё\d.,])(\d+(?:[.,]\d+)*)(?![.,\d])/g;
    let match;
    while ((match = numRe.exec(normalized)) !== null) {
        const v = parseFloat(match[1].replace(',', '.'));
        if (v >= min && v <= max) return true;
    }
    return false;
}


// Гибкое выражение внутри кавычек:
// !"({1-2} кг|{1000-2000} (гр|грамм|г))"
// Пробелы в таком выражении трактуются как \s*, а '~' — явный необязательный пробел.
// Диапазоны проверяются по фактическим числам после совпадения regex.
function splitTopLevelExpression(str, separator='|') {
    const out=[]; let start=0, depth=0, quote=false, brace=0;
    for(let i=0;i<str.length;i++){
        const ch=str[i];
        if(ch==='"'){ quote=!quote; continue; }
        if(quote) continue;
        if(ch==='(') depth++;
        else if(ch===')') depth=Math.max(0,depth-1);
        else if(ch==='{') brace++;
        else if(ch==='}') brace=Math.max(0,brace-1);
        else if(ch===separator && depth===0 && brace===0){ out.push(str.slice(start,i)); start=i+1; }
    }
    out.push(str.slice(start));
    return out;
}
function findMatchingParen(str, start) {
    let depth=0, quote=false;
    for(let i=start;i<str.length;i++){
        if(str[i]==='"'){quote=!quote;continue;}
        if(quote) continue;
        if(str[i]==='(') depth++;
        else if(str[i]===')' && --depth===0) return i;
    }
    return -1;
}
function compileFlexibleExpression(expr) {
    const ranges=[];
    let groupCount=0;
    function compileSeq(src) {
        let out='';
        for(let i=0;i<src.length;){
            const ch=src[i];
            if(ch==='('){
                const end=findMatchingParen(src,i);
                if(end!==-1){
                    const inner=src.slice(i+1,end);
                    const parts=splitTopLevelExpression(inner);
                    out += '(?:' + parts.map(compileSeq).join('|') + ')';
                    i=end+1; continue;
                }
            }
            if(ch==='{'){
                const end=src.indexOf('}',i+1);
                if(end!==-1){
                    const inner=src.slice(i+1,end).trim();
                    const m=inner.match(/^(-?\d+(?:[.,]\d+)?)\s*(?:\.{2,3}|[–-]|до)\s*(-?\d+(?:[.,]\d+)?)$/i);
                    if(m){
                        const min=parseFloat(m[1].replace(',','.')), max=parseFloat(m[2].replace(',','.'));
                        ranges.push({min,max});
                        groupCount++;
                        out += '(-?\\d+(?:[.,]\\d+)?)';
                        i=end+1; continue;
                    }
                }
            }
            if(ch==='~'){ out+='\\s*'; i++; continue; }
            if(/\s/.test(ch)){
                while(i<src.length && /\s/.test(src[i])) i++;
                out+='\\s*'; continue;
            }
            // обычный текст до следующего спецсимвола
            let j=i;
            while(j<src.length && !/[(){}~\s]/.test(src[j])) j++;
            out += src.slice(i,j).replace(/[.+^$\\[\]]/g,'\\$&');
            i=j;
        }
        return out;
    }
    const parts=splitTopLevelExpression(expr);
    const pattern=parts.map(compileSeq).join('|');
    if(!pattern) return null;
    try { return {regex:new RegExp(pattern,'i'), ranges}; } catch { return null; }
}
function matchesFlexibleExpression(text, expr) {
    const t=normalizeNumberText(text);
    const compiled=compileFlexibleExpression(expr);
    if(!compiled) return false;
    const m=compiled.regex.exec(t);
    if(!m) return false;
    let group=1;
    for(const r of compiled.ranges){
        const raw=m[group++];
        if(raw==null) continue; // диапазон находится в другой ветке OR
        const value=parseFloat(raw.replace(',','.'));
        if(!Number.isFinite(value) || value<r.min || value>r.max) return false;
    }
    return true;
}

function splitByPipe(str) {
    const parts = [];
    let current = '';
    let inQuote = false;
    for (const ch of str) {
        if (ch === '"') { inQuote = !inQuote; current += ch; }
        else if (ch === '|' && !inQuote) { parts.push(current.trim()); current = ''; }
        else { current += ch; }
    }
    if (current.trim()) parts.push(current.trim());
    return parts.map(part => {
        if (part.startsWith('"') && part.endsWith('"')) {
            return { type: 'phrase', value: part.slice(1, -1).toLowerCase() };
        }
        return { type: 'word', regex: wordToRegex(part).regex };
    });
}

function parseSearchQuery(searchQuery) {
    const tokens = [];
    let i = 0;
    const s = searchQuery.trim();

    while (i < s.length) {
        if (s[i] === ' ') { i++; continue; }

        const exclude = s[i] === '!';
        if (exclude) i++;

        // Диапазон чисел: {5...7} или {5..7} или {5.5...10.2}
        if (s[i] === '{') {
            const end = s.indexOf('}', i);
            if (end !== -1) {
                const inner = s.slice(i + 1, end).trim();
                // Поддерживаем разделители: ..., .., –, -, до
                const rangeMatch = inner.match(/^(\d+(?:[.,]\d+)?)\s*(?:\.{2,3}|[–-]|до)\s*(\d+(?:[.,]\d+)?)$/);
                if (rangeMatch) {
                    const min = parseFloat(rangeMatch[1].replace(',', '.'));
                    const max = parseFloat(rangeMatch[2].replace(',', '.'));
                    tokens.push({ type: 'range', min, max, exclude });
                    i = end + 1;
                    continue;
                }
            }
        }

        if (s[i] === '(') {
            const end = s.indexOf(')', i);
            if (end !== -1) {
                const inner = s.slice(i + 1, end);
                const variants = splitByPipe(inner);
                tokens.push({ type: 'or-group', variants, exclude });
                i = end + 1;
                continue;
            }
        }

        // Фильтр по дополнительному атрибуту: @имя:запрос
        if (s[i] === '@') {
            let j=i+1;
            while(j<s.length && /[\p{L}\p{N}_-]/u.test(s[j])) j++;
            if (j>s.index && s[j]===':') {
                const name=s.slice(i+1,j).trim();
                j++;
                while(j<s.length && /\s/.test(s[j])) j++;
                let end=j;
                if(s[j]==='"'){
                    end=s.indexOf('"',j+1);
                    if(end!==-1){
                        const value=s.slice(j+1,end);
                        const inner = /[{}()|~]/.test(value) ? {type:'flex',expr:value} : {type:'phrase',value:value.toLowerCase()};
                        tokens.push({type:'field',name,inner,exclude});
                        i=end+1; continue;
                    }
                } else if(s[j]==='('){
                    const pe=findMatchingParen(s,j);
                    if(pe!==-1){ tokens.push({type:'field',name,inner:{type:'flex',expr:s.slice(j+1,pe)},exclude}); i=pe+1; continue; }
                } else if(s[j]==='{'){
                    const be=s.indexOf('}',j+1);
                    if(be!==-1){ const inner={type:'range',...(()=>{const m=s.slice(j+1,be).match(/^(\d+(?:[.,]\d+)?)\s*(?:\.{2,3}|[–-]|до)\s*(\d+(?:[.,]\d+)?)$/); return m?{min:parseFloat(m[1].replace(',','.')),max:parseFloat(m[2].replace(',','.'))}:{min:NaN,max:NaN};})()}; tokens.push({type:'field',name,inner,exclude}); i=be+1; continue; }
                } else {
                    while(end<s.length && !/\s/.test(s[end])) end++;
                    if(end>j){ const value=s.slice(j,end); tokens.push({type:'field',name,inner:{type:'word',regex:wordToRegex(value).regex},exclude}); i=end; continue; }
                }
            }
        }

        if (s[i] === '"') {
            const end = s.indexOf('"', i + 1);
            if (end !== -1) {
                const value=s.slice(i + 1, end);
                if (/[{}()|~]/.test(value)) tokens.push({ type:'flex', expr:value, exclude });
                else tokens.push({ type: 'phrase', value: value.toLowerCase(), exclude });
                i = end + 1;
                continue;
            }
        }

        const spaceIdx = s.indexOf(' ', i);
        const word = spaceIdx === -1 ? s.slice(i) : s.slice(i, spaceIdx);
        // ✅ exclude берём из wordToRegex для обычных слов с !
        const parsed = wordToRegex(word);
        tokens.push({ type: 'word', regex: parsed.regex, exclude: exclude || parsed.exclude });
        i = spaceIdx === -1 ? s.length : spaceIdx;
    }

    return tokens;
}

function matchesToken(text, token) {
    // Нормализуем текст — приводим "0 5 кг" → "0.5 кг", "1 95л" → "1.95л"
    // чтобы поиск работал даже если сайт не использует точку в числах
    const t = normalizeNumberText(text);
    if (token.type === 'phrase') return t.includes(token.value);
    if (token.type === 'flex') return matchesFlexibleExpression(t, token.expr);
    if (token.type === 'field') return matchesToken(t, token.inner);
    if (token.type === 'word') return token.regex.test(t);
    if (token.type === 'range') return textContainsNumberInRange(t, token.min, token.max);
    if (token.type === 'or-group') return token.variants.some(v => matchesToken(t, v));
    return true;
}