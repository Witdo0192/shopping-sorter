console.log('✅ Ozon Sorter search.js загружен');

// ─── Парсер поисковых запросов ────────────────────────────────────────────────

function wordToRegex(word) {
    const escaped = word.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    const pattern = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
    // Без якорей — ищем вхождение в любом месте строки, это правильно
    return { regex: new RegExp(pattern, 'i'), exclude: false };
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
    if (token.type === 'phrase') return text.includes(token.value);
    if (token.type === 'word') return token.regex.test(text);
    if (token.type === 'or-group') return token.variants.some(v => matchesToken(text, v));
    return true;
}