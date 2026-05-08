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

        if (s[i] === '"') {
            const end = s.indexOf('"', i + 1);
            if (end !== -1) {
                tokens.push({ type: 'phrase', value: s.slice(i + 1, end).toLowerCase(), exclude });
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
    if (token.type === 'word') return token.regex.test(t);
    if (token.type === 'range') return textContainsNumberInRange(t, token.min, token.max);
    if (token.type === 'or-group') return token.variants.some(v => matchesToken(t, v));
    return true;
}