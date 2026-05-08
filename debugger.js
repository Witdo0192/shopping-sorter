// ─── Встроенные функции ───────────────────────────────────────────────────────
const UNITS = {"weight":{"label":"По весу","base":"г","units":{"кг":1000,"г":1,"гр":1,"грамм":1,"g":1}},"volume":{"label":"По объёму","base":"мл","units":{"л":1000,"мл":1,"литр":1000,"литра":1000,"литров":1000}},"pieces":{"label":"Штучные","base":"шт","units":{"шт":1,"штук":1,"штуки":1,"таблеток":1,"таблетки":1,"табл":1,"капсул":1,"капсулы":1,"саше":1,"пакетик":1,"пакетиков":1,"порций":1,"порции":1,"упаковок":1,"упаковки":1,"уп":1}},"length":{"label":"По длине","base":"мм","units":{"м":1000,"см":10,"мм":1}}};

function normalizeNumberText(t) {
  return t.replace(/[\uFF0C\u066B\u00B7\u2019\u2018]/g,',').replace(/(\d)[\u00A0\u202F\u2009\u2007](\d)/g,'$1$2').replace(/(\d{1,3}) (\d{3})(?!\d)/g,'$1$2').replace(/(?<![.,])(\d) (\d{1,2})(?=\D|$)/g,'$1.$2');
}
const normalizeUnitText = normalizeNumberText;

function textContainsNumberInRange(text, min, max) {
  const n = normalizeNumberText(text);
  const re = /(?<![A-WYZa-wyzА-Яа-яЁё\d.,])(\d+(?:[.,]\d+)*)(?![.,\d])/g;
  let m;
  while ((m = re.exec(n)) !== null) { const v = parseFloat(m[1].replace(',','.')); if (v >= min && v <= max) return true; }
  return false;
}

function wordToRegex(word) {
  let p='',i=0;
  while(i<word.length){const c=word[i];if(c==='['){const e=word.indexOf(']',i+1);if(e!==-1){p+='['+word.slice(i+1,e).replace(/[.+^${}()|\\]/g,'\\$&')+']';i=e+1;continue;}}if(c==='*'){p+='.*';i++;continue;}if(c==='?'){p+='.';i++;continue;}p+=c.replace(/[.+^${}()|[\]\\]/g,'\\$&');i++;}
  return {regex:new RegExp(p,'i')};
}

function parseSearchQuery(q) {
  const tokens=[],s=q.trim();let i=0;
  while(i<s.length){if(s[i]===' '){i++;continue;}const ex=s[i]==='!';if(ex)i++;if(s[i]==='{'){const e=s.indexOf('}',i);if(e!==-1){const inn=s.slice(i+1,e).trim();const mm=inn.match(/^(\d+(?:[.,]\d+)?)\s*(?:\.{2,3}|[–-]|до)\s*(\d+(?:[.,]\d+)?)$/);if(mm){tokens.push({type:'range',min:parseFloat(mm[1].replace(',','.')),max:parseFloat(mm[2].replace(',','.')),exclude:ex});i=e+1;continue;}}}if(s[i]==='"'){const e=s.indexOf('"',i+1);if(e!==-1){tokens.push({type:'phrase',value:s.slice(i+1,e).toLowerCase(),exclude:ex});i=e+1;continue;}}const sp=s.indexOf(' ',i),w=sp===-1?s.slice(i):s.slice(i,sp);const pr=wordToRegex(w);tokens.push({type:'word',regex:pr.regex,exclude:ex});i=sp===-1?s.length:sp;}
  return tokens;
}

function matchesToken(text, token) {
  const t = normalizeNumberText(text);
  if(token.type==='phrase') return t.includes(token.value);
  if(token.type==='word') return token.regex.test(t);
  if(token.type==='range') return textContainsNumberInRange(t, token.min, token.max);
  if(token.type==='or-group') return token.variants.some(v=>matchesToken(t,v));
  return true;
}

function parseUnit(title) {
  if (!title) return null;
  const t = normalizeUnitText(title.toLowerCase());
  const allUnits = [];
  for (const [cat, cfg] of Object.entries(UNITS))
    for (const [unit, mul] of Object.entries(cfg.units))
      allUnits.push({unit, multiplier:mul, category:cat, base:cfg.base});
  allUnits.sort((a,b)=>b.unit.length-a.unit.length);
  const up = allUnits.map(u=>u.unit).join('|');
  const clean = t
    .replace(new RegExp(`\\([^)]*\\d+[\\.,]?\\d*\\s*(${up})[^)]*\\)`,'g'),'')
    .replace(new RegExp(`\\d+\\s*[-–]\\s*\\d+[\\.,]?\\d*\\s*(${up})`,'g'),'')
    .replace(new RegExp(`до\\s*\\d+[\\.,]?\\d*\\s*(${up})`,'g'),'')
    .replace(new RegExp(`\\d+[\\.,]?\\d*\\s*\\+\\s*(${up})`,'g'),'');
  function findUnit(s){for(const u of allUnits){const m=s.match(new RegExp(`(\\d+[\\.,]?\\d*)\\s*${u.unit}(?![а-яёa-z])`,'i'));if(m)return{value:parseFloat(m[1].replace(',','.')), ...u};}return null;}
  const single = findUnit(clean);
  if (single) return {value:single.value*single.multiplier, category:single.category, base:single.base};
  return null;
}

function extractTitle(html) {
  const d=document.createElement('div'); d.innerHTML=html;
  d.querySelector('.product-card__name-separator')?.remove();
  const wb=d.querySelector('.product-card__name'); if(wb) return wb.textContent.trim();
  const lk=d.querySelector('a[aria-label]'); if(lk){const t=lk.getAttribute('aria-label').trim();if(t.length>3)return t;}
  const img=d.querySelector('img[alt]'); if(img){const t=img.getAttribute('alt').trim();if(t.length>3)return t;}
  for(const tag of ['h2','h3','h1']){const el=d.querySelector(tag);if(el)return el.textContent.trim();}
  return d.textContent.replace(/\s+/g,' ').trim().slice(0,120);
}

// ─── Карточки из расширения ───────────────────────────────────────────────────
let extCards = [];
let activeCardIdx = -1;
const cardErrorDescs = new Map(); // idx → errorDesc, per-card

function isExtension() {
  return typeof chrome !== 'undefined' && chrome.storage;
}

function refreshFromExt() {
  if (!isExtension()) {
    document.getElementById('ext-hint').textContent = 'Откройте через расширение (кнопка 🔬 в попапе)';
    return;
  }
  chrome.storage.local.get(['_debuggerCards'], r => {
    const cards = r._debuggerCards || [];
    if (cards.length > 0) applyExtCards(cards);
  });
}

function applyExtCards(cards) {
  extCards = cards;
  cardErrorDescs.clear();
  renderCardList(cards);
  document.getElementById('ext-badge').style.display = 'inline';
  document.getElementById('ext-hint').textContent = 'Получено ' + cards.length + ' карточек из расширения';
  // Показываем кнопку отчёта по всем если карточек больше одной
  const btn = document.getElementById('btn-multi-report');
  if (btn) btn.style.display = cards.length > 1 ? 'inline-block' : 'none';
  // Автоматически выбираем первую карточку и заполняем поля
  selectCard(0);
}

function renderCardList(cards) {
  const el = document.getElementById('card-list');
  document.getElementById('cards-count').textContent = cards.length ? `(${cards.length})` : '';
  if (!cards.length) {
    el.innerHTML = '<div class="empty-state"><div class="icon">📭</div>Нажмите кнопку 🔬 в расширении<br>чтобы отправить карточки сюда</div>';
    return;
  }
  el.innerHTML = cards.map((card, i) => {
    const unit = parseUnit(card.title);
    const badge = unit ? `<span class="ci-badge ok">${unit.value.toFixed(1)} ${unit.base}</span>` : '<span class="ci-badge warn">?</span>';
    return `<div class="card-item${i===activeCardIdx?' active':''}" data-card-idx="${i}">
      <div class="ci-title">${(card.title||'—').replace(/</g,'&lt;').slice(0,55)}</div>
      <div class="ci-meta">${card.site||''} · ${card.price||'—'} ${badge}</div>
    </div>`;
  }).join('');
}

function selectCard(idx) {
  // Save current errorDesc for the card we're leaving
  if (activeCardIdx >= 0) {
    cardErrorDescs.set(activeCardIdx, document.getElementById('error-desc').value);
  }
  activeCardIdx = idx;
  const card = extCards[idx];
  if (!card) return;
  document.getElementById('title-input').value = card.title || '';
  document.getElementById('html-input').value = card.html || '';
  // Restore per-card errorDesc (or clear if none saved yet)
  document.getElementById('error-desc').value = cardErrorDescs.get(idx) || '';
  renderCardList(extCards);
  analyze();
}

// ─── Анализ ───────────────────────────────────────────────────────────────────
let lastResult = null;

function analyze() {
  const html = document.getElementById('html-input').value.trim();
  const titleInput = document.getElementById('title-input').value.trim();
  const searchQuery = document.getElementById('search-query').value.trim();

  const rawTitle = titleInput || (html ? extractTitle(html) : '');
  if (!rawTitle) {
    document.getElementById('no-results').style.display = 'block';
    document.getElementById('no-results').textContent = '⚠️ Введите название или вставьте HTML';
    document.getElementById('results').style.display = 'none';
    return;
  }

  const step1 = rawTitle.toLowerCase();
  let prev = step1;
  const steps = [
    ['unicode-запятые → ,',        step1.replace(/[\uFF0C\u066B\u00B7\u2019\u2018]/g, ',')],
    ['nbsp между цифрами',         step1.replace(/[\uFF0C\u066B\u00B7\u2019\u2018]/g,',').replace(/(\d)[\u00A0\u202F\u2009\u2007](\d)/g,'$1$2')],
    ['тысячи: N NNN → NNNN',       step1.replace(/[\uFF0C\u066B\u00B7\u2019\u2018]/g,',').replace(/(\d)[\u00A0\u202F\u2009\u2007](\d)/g,'$1$2').replace(/(\d{1,3}) (\d{3})(?!\d)/g,'$1$2')],
    ['дробные через пробел → точка', normalizeUnitText(step1)],
  ];

  const unitResult = parseUnit(rawTitle);
  let searchResults = [];
  if (searchQuery) {
    const tokens = parseSearchQuery(searchQuery);
    searchResults = tokens.map(token => ({ token, match: matchesToken(step1, token) }));
  }

  lastResult = { rawTitle, unitResult, searchResults, searchQuery, steps, step1 };
  renderResults(lastResult);
}

function renderResults(r) {
  document.getElementById('no-results').style.display = 'none';
  const el = document.getElementById('results');
  el.style.display = 'block';

  let stepsHtml = `<div class="step same"><span class="step-label">0. исходный</span><code>${r.step1.replace(/</g,'&lt;')}</code></div>`;
  let prev = r.step1;
  for (const [label, val] of r.steps) {
    const changed = val !== prev;
    stepsHtml += `<div class="step ${changed?'changed':'same'}"><span class="step-label">${label}</span><code>${val.replace(/</g,'&lt;')}</code></div>`;
    prev = val;
  }

  const unitHtml = r.unitResult
    ? `<div class="row"><span class="key">категория</span><span class="val ok">${r.unitResult.category}</span></div>
       <div class="row"><span class="key">значение</span><span class="val ok">${r.unitResult.value.toFixed(2)} ${r.unitResult.base}</span></div>`
    : '<div class="row"><span class="val bad">Единица не найдена</span></div>';

  let searchHtml = r.searchResults.length
    ? r.searchResults.map(({token,match}) => {
        const desc = token.type==='range' ? `range {${token.min}..${token.max}}`
                   : token.type==='phrase' ? `phrase "${token.value}"`
                   : `word /${token.regex?.source}/`;
        return `<div class="match-row"><span class="match-token">${desc}</span><span class="${match?'ok':'bad'}">${match?'✅ матч':'❌ нет'}</span>${token.exclude?'<span class="warn"> !excl</span>':''}</div>`;
      }).join('')
    : '<div style="color:var(--muted);font-size:11px;">Введите поисковый запрос</div>';

  const reportText = generateReport(r);

  el.innerHTML = `
    <div class="result-block">
      <h3>Нормализация</h3>${stepsHtml}
    </div>
    <div class="result-block">
      <h3>parseUnit</h3>${unitHtml}
    </div>
    <div class="result-block">
      <h3>matchesToken · <code style="color:var(--accent)">${(r.searchQuery||'—').replace(/</g,'&lt;')}</code></h3>
      ${searchHtml}
    </div>
    <div class="result-block">
      <h3>Отчёт <button class="sec sm" id="btn-copy-report" style="float:right">📋 Копировать</button></h3>
      <div class="report-area" id="report-text">${reportText.replace(/</g,'&lt;')}</div>
    </div>
  `;
}

function generateReport(r) {
  const lines = [
    '=== Shopping Sorter Bug Report ===',
    `Название: ${r.rawTitle}`,
    `Ошибка: ${document.getElementById('error-desc').value.trim() || '(не указана)'}`,
    '',
    '--- Нормализация ---',
    `raw:        ${r.step1}`,
    `normalized: ${normalizeUnitText(r.step1)}`,
    '',
    '--- parseUnit ---',
    r.unitResult ? `${r.unitResult.category}: ${r.unitResult.value} ${r.unitResult.base}` : 'null',
  ];
  if (r.searchQuery) {
    lines.push('', `--- matchesToken для "${r.searchQuery}" ---`);
    for (const {token,match} of r.searchResults) {
      const d = token.type==='range' ? `{${token.min}..${token.max}}` : token.type==='phrase' ? `"${token.value}"` : `/${token.regex?.source}/`;
      lines.push(`${match?'✅':'❌'} ${token.type} ${d}`);
    }
  }
  const html = document.getElementById('html-input').value.trim();
  if (html) { lines.push('', '--- HTML (первые 600 символов) ---', html.slice(0,600)); }
  return lines.join('\n');
}

function copyReport() {
  navigator.clipboard.writeText(document.getElementById('report-text')?.textContent||'').then(()=>{
    const b=document.getElementById('btn-copy-report'); if(b){b.textContent='✅';setTimeout(()=>b.textContent='📋 Копировать',2000);}
    setTimeout(()=>b.textContent='📋 Копировать',2000);
  });
}

// ─── История ──────────────────────────────────────────────────────────────────
let history = [];
try { history = JSON.parse(localStorage.getItem('ss_debug_history')||'[]'); } catch {}
const selectedHistIds = new Set();
let lastHistClickedId = null; // for shift-range

function saveToHistory() {
  if (!lastResult) analyze();
  if (!lastResult) return;
  const titleInput = document.getElementById('title-input').value;
  const errorDesc  = document.getElementById('error-desc').value;
  // Deduplicate: update existing entry if same title
  const existing = history.find(h => h.titleInput === titleInput || h.title === lastResult.rawTitle);
  if (existing) {
    existing.errorDesc  = errorDesc;
    existing.searchQuery = document.getElementById('search-query').value;
    existing.date = new Date().toLocaleString('ru-RU');
    // Move to top
    history = [existing, ...history.filter(h => h !== existing)];
  } else {
    history.unshift({
      id: Date.now(),
      title: lastResult.rawTitle,
      titleInput,
      html: document.getElementById('html-input').value,
      searchQuery: document.getElementById('search-query').value,
      errorDesc,
      date: new Date().toLocaleString('ru-RU'),
    });
  }
  if (history.length > 50) history = history.slice(0, 50);
  localStorage.setItem('ss_debug_history', JSON.stringify(history));
  renderHistory();
  document.getElementById('hist-count').textContent = history.length;
}

function renderHistory() {
  const el = document.getElementById('history-list');
  document.getElementById('hist-count').textContent = history.length;
  if (!history.length) {
    el.innerHTML = '<div class="empty-state"><div class="icon">📋</div>Нет сохранённых записей</div>';
    updateHistSelBar();
    return;
  }
  el.innerHTML = history.map(h => {
    const sel = selectedHistIds.has(h.id);
    return `<div class="card-item" data-hist-id="${h.id}" style="position:relative;padding:10px 36px 10px 36px;cursor:pointer;${sel?'background:var(--surface2);outline:1px solid var(--accent);':''}" >
      <input type="checkbox" class="hist-chk" data-chk-id="${h.id}" ${sel?'checked':''} style="position:absolute;left:10px;top:50%;transform:translateY(-50%);cursor:pointer;accent-color:var(--accent);">
      <div class="ci-title">${(h.title||'').slice(0,55).replace(/</g,'&lt;')}</div>
      <div class="ci-meta">${h.date} · ${h.searchQuery||'—'}</div>
      ${h.errorDesc?`<div style="font-size:10px;color:var(--accent2);margin-top:2px">${h.errorDesc.slice(0,70).replace(/</g,'&lt;')}</div>`:''}
      <button class="hist-del-btn" data-del-id="${h.id}" title="Удалить запись" style="position:absolute;top:50%;right:8px;transform:translateY(-50%);background:none;border:none;color:var(--muted);font-size:13px;cursor:pointer;padding:2px 5px;border-radius:4px;">✕</button>
    </div>`;
  }).join('');
  updateHistSelBar();
}

function updateHistSelBar() {
  const bar = document.getElementById('hist-sel-bar');
  const n = selectedHistIds.size;
  bar.style.display = n > 0 ? 'flex' : 'none';
  const countEl = document.getElementById('hist-sel-count');
  if (countEl) countEl.textContent = 'Выбрано: ' + n;
}

function loadHistory(id) {
  const h = history.find(x=>x.id===id); if (!h) return;
  document.getElementById('title-input').value = h.titleInput||h.title||'';
  document.getElementById('html-input').value = h.html||'';
  document.getElementById('search-query').value = h.searchQuery||'';
  document.getElementById('error-desc').value = h.errorDesc||'';
  switchInputTab('card');
  analyze();
}

function deleteHistory(id) {
  history = history.filter(h => h.id !== id);
  selectedHistIds.delete(id);
  localStorage.setItem('ss_debug_history', JSON.stringify(history));
  renderHistory();
}

function deleteSelectedHistory() {
  history = history.filter(h => !selectedHistIds.has(h.id));
  selectedHistIds.clear();
  lastHistClickedId = null;
  localStorage.setItem('ss_debug_history', JSON.stringify(history));
  renderHistory();
}

function generateHistoryReport(ids) {
  const entries = ids.size
    ? history.filter(h => ids.has(h.id))
    : history;
  if (!entries.length) return '(нет записей)';
  const searchQuery = document.getElementById('search-query').value.trim();
  const lines = ['=== Shopping Sorter — Отчёт по ' + entries.length + ' карточкам из истории ===', ''];
  entries.forEach((h, i) => {
    const title = h.title || '';
    const normalized = normalizeUnitText(title.toLowerCase());
    const unit = parseUnit(title);
    lines.push('--- ' + (i+1) + '. ' + title.slice(0,60) + ' ---');
    lines.push('Нормализация: ' + normalized);
    lines.push('parseUnit:    ' + (unit ? unit.value + ' ' + unit.base + ' (' + unit.category + ')' : 'null'));
    const q = h.searchQuery || searchQuery;
    if (q) {
      const tokens = parseSearchQuery(q);
      const matchStr = tokens.map(t => {
        const m = matchesToken(title.toLowerCase(), t);
        const d = t.type==='range'?'{'+t.min+'..'+t.max+'}'
                : t.type==='phrase'?'"'+t.value+'"':'/'+t.regex?.source+'/';
        return (m?'✅':'❌')+' '+d;
      }).join('  ');
      lines.push('matchesToken: ' + matchStr + ' (запрос: ' + q + ')');
    }
    if (h.errorDesc) lines.push('Ошибка:       ' + h.errorDesc);
    lines.push('');
  });
  return lines.join('\n');
}

function showHistoryReport(ids) {
  const text = generateHistoryReport(ids);
  const modal = document.createElement('div');
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9999;display:flex;align-items:center;justify-content:center;';
  const box = document.createElement('div');
  box.style.cssText = 'background:var(--surface);border:1px solid var(--border);border-radius:12px;width:640px;max-height:80vh;display:flex;flex-direction:column;overflow:hidden;';
  const head = document.createElement('div');
  head.style.cssText = 'padding:12px 16px;background:var(--surface2);border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:600;';
  head.textContent = '📋 Отчёт по ' + (ids.size || history.length) + ' карточкам';
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--muted);font-size:16px;cursor:pointer;';
  closeBtn.addEventListener('click', () => modal.remove());
  head.appendChild(closeBtn);
  const pre = document.createElement('pre');
  pre.style.cssText = 'flex:1;overflow:auto;padding:14px 16px;font-family:var(--mono);font-size:11px;line-height:1.7;white-space:pre-wrap;word-break:break-all;margin:0;';
  pre.textContent = text;
  const foot = document.createElement('div');
  foot.style.cssText = 'padding:10px 16px;border-top:1px solid var(--border);display:flex;gap:8px;';
  const copyBtn = document.createElement('button');
  copyBtn.textContent = '📋 Копировать';
  copyBtn.style.cssText = 'padding:6px 16px;border:1px solid var(--accent);border-radius:6px;cursor:pointer;background:var(--surface2);color:var(--accent);font-size:12px;font-weight:600;';
  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(text).then(() => { copyBtn.textContent = '✅ Скопировано'; setTimeout(() => copyBtn.textContent = '📋 Копировать', 2000); });
  });
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Закрыть';
  cancelBtn.style.cssText = 'padding:6px 12px;border:1px solid var(--border);border-radius:6px;cursor:pointer;background:none;color:var(--muted);font-size:12px;';
  cancelBtn.addEventListener('click', () => modal.remove());
  foot.appendChild(copyBtn); foot.appendChild(cancelBtn);
  box.appendChild(head); box.appendChild(pre); box.appendChild(foot);
  modal.appendChild(box);
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  document.body.appendChild(modal);
}

function clearInputs() {
  document.getElementById('title-input').value='';
  document.getElementById('html-input').value='';
  document.getElementById('search-query').value='';
  document.getElementById('error-desc').value='';
  document.getElementById('no-results').style.display='block';
  document.getElementById('results').style.display='none';
  lastResult=null; activeCardIdx=-1;
  renderCardList(extCards);
}

function switchInputTab(tab) {
  document.getElementById('tab-card').style.display = tab==='card'?'block':'none';
  document.getElementById('tab-history').style.display = tab==='history'?'block':'none';
  document.querySelectorAll('.tab').forEach((t,i)=>t.classList.toggle('active',(i===0)===(tab==='card')));
}

// Init
renderHistory();
if (isExtension()) {
  document.getElementById('ext-hint').textContent = '🔬 Нажмите кнопку в расширении чтобы отправить карточки';
  // Сначала пробуем загрузить уже существующие карточки
  refreshFromExt();
  // Слушаем изменения storage — карточки могут прийти после открытия вкладки
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes._debuggerCards) {
      const cards = changes._debuggerCards.newValue || [];
      if (cards.length > 0) applyExtCards(cards);
    }
  });
}

document.getElementById('search-query').addEventListener('keydown', e => { if(e.key==='Enter') analyze(); });
document.getElementById('title-input').addEventListener('keydown', e => { if(e.key==='Enter') analyze(); });


function generateMultiReport() {
  if (!extCards.length) return '(нет карточек)';
  const searchQuery = document.getElementById('search-query').value.trim();
  const lines = [
    '=== Shopping Sorter — Отчёт по ' + extCards.length + ' карточкам ===',
    'Поисковый запрос: ' + (searchQuery || '—'),
    'Сайт: ' + (extCards[0]?.site || '—'),
    '',
  ];
  extCards.forEach((card, i) => {
    const title = card.title || '';
    const normalized = normalizeUnitText(title.toLowerCase());
    const unit = parseUnit(title);
    const errDesc = cardErrorDescs.get(i) ||
        (activeCardIdx === i ? document.getElementById('error-desc').value : '');
    lines.push('--- Карточка ' + (i + 1) + ' ---');
    lines.push('Название:     ' + title);
    lines.push('Нормализация: ' + normalized);
    lines.push('parseUnit:    ' + (unit ? unit.value + ' ' + unit.base + ' (' + unit.category + ')' : 'null'));
    if (searchQuery) {
      const tokens = parseSearchQuery(searchQuery);
      const matchStr = tokens.map(t => {
        const m = matchesToken(title.toLowerCase(), t);
        const d = t.type==='range' ? '{' + t.min + '..' + t.max + '}'
                : t.type==='phrase' ? '"' + t.value + '"' : '/' + t.regex?.source + '/';
        return (m ? '✅' : '❌') + ' ' + d;
      }).join('  ');
      lines.push('matchesToken: ' + matchStr);
    }
    if (errDesc) lines.push('Ошибка:       ' + errDesc);
    lines.push('');
  });
  return lines.join('\n');
}

function showMultiReport() {
  const text = generateMultiReport();
  // Show in a modal overlay
  const existing = document.getElementById('multi-report-modal');
  if (existing) existing.remove();
  const modal = document.createElement('div');
  modal.id = 'multi-report-modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9999;display:flex;align-items:center;justify-content:center;';
  const box = document.createElement('div');
  box.style.cssText = 'background:var(--surface);border:1px solid var(--border);border-radius:12px;width:640px;max-height:80vh;display:flex;flex-direction:column;overflow:hidden;';
  const head = document.createElement('div');
  head.style.cssText = 'padding:12px 16px;background:var(--surface2);border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:600;';
  head.textContent = '📋 Отчёт по ' + extCards.length + ' карточкам';
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--muted);font-size:16px;cursor:pointer;padding:0 4px;';
  closeBtn.addEventListener('click', () => modal.remove());
  head.appendChild(closeBtn);
  const pre = document.createElement('pre');
  pre.style.cssText = 'flex:1;overflow:auto;padding:14px 16px;font-family:var(--mono);font-size:11px;line-height:1.7;white-space:pre-wrap;word-break:break-all;margin:0;';
  pre.textContent = text;
  const foot = document.createElement('div');
  foot.style.cssText = 'padding:10px 16px;border-top:1px solid var(--border);display:flex;gap:8px;';
  const copyBtn = document.createElement('button');
  copyBtn.textContent = '📋 Копировать всё';
  copyBtn.style.cssText = 'padding:6px 16px;border:1px solid var(--accent);border-radius:6px;cursor:pointer;background:var(--surface2);color:var(--accent);font-size:12px;font-weight:600;';
  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(text).then(() => { copyBtn.textContent = '✅ Скопировано'; setTimeout(() => copyBtn.textContent = '📋 Копировать всё', 2000); });
  });
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Закрыть';
  cancelBtn.style.cssText = 'padding:6px 12px;border:1px solid var(--border);border-radius:6px;cursor:pointer;background:none;color:var(--muted);font-size:12px;';
  cancelBtn.addEventListener('click', () => modal.remove());
  foot.appendChild(copyBtn); foot.appendChild(cancelBtn);
  box.appendChild(head); box.appendChild(pre); box.appendChild(foot);
  modal.appendChild(box);
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  document.body.appendChild(modal);
}

// ─── Wire up all static event listeners (replaces inline onclick) ─────────────
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btn-refresh-ext')?.addEventListener('click', refreshFromExt);
    document.getElementById('btn-analyze')?.addEventListener('click', analyze);
    document.getElementById('btn-save-history')?.addEventListener('click', saveToHistory);
    document.getElementById('btn-clear')?.addEventListener('click', clearInputs);
    document.getElementById('btn-multi-report')?.addEventListener('click', showMultiReport);

    // Tab switchers via data-tab
    document.querySelectorAll('[data-tab]').forEach(el => {
        el.addEventListener('click', () => switchInputTab(el.dataset.tab));
    });

    // Card list — delegated (rendered dynamically)
    document.getElementById('card-list').addEventListener('click', e => {
        const item = e.target.closest('[data-card-idx]');
        if (item) selectCard(parseInt(item.dataset.cardIdx));
    });

    // History list — delegated (select/load/delete with Shift+Ctrl support)
    document.getElementById('history-list').addEventListener('click', e => {
        const delBtn = e.target.closest('[data-del-id]');
        if (delBtn) {
            e.stopPropagation();
            deleteHistory(parseInt(delBtn.dataset.delId));
            return;
        }

        const item = e.target.closest('[data-hist-id]');
        if (!item) return;
        const id = parseInt(item.dataset.histId);
        const isChk = e.target.classList.contains('hist-chk');

        // Ctrl/Meta+click или клик по чекбоксу — toggle выбор
        if (e.ctrlKey || e.metaKey || isChk) {
            e.preventDefault();
            if (selectedHistIds.has(id)) selectedHistIds.delete(id);
            else selectedHistIds.add(id);
            lastHistClickedId = id;
            renderHistory();
            return;
        }

        // Shift+click — выбрать диапазон
        if (e.shiftKey && lastHistClickedId !== null) {
            const ids = history.map(h => h.id);
            const fromIdx = ids.indexOf(lastHistClickedId);
            const toIdx   = ids.indexOf(id);
            if (fromIdx !== -1 && toIdx !== -1) {
                const lo = Math.min(fromIdx, toIdx);
                const hi = Math.max(fromIdx, toIdx);
                for (let i = lo; i <= hi; i++) selectedHistIds.add(ids[i]);
            }
            renderHistory();
            return;
        }

        // Обычный клик — если ничего не выбрано, загрузить. Если есть выбор — toggle
        if (selectedHistIds.size > 0) {
            if (selectedHistIds.has(id)) selectedHistIds.delete(id);
            else selectedHistIds.add(id);
            lastHistClickedId = id;
            renderHistory();
        } else {
            loadHistory(id);
        }
    });

    // Selection bar buttons
    document.getElementById('btn-hist-del-sel')?.addEventListener('click', deleteSelectedHistory);
    document.getElementById('btn-hist-report-sel')?.addEventListener('click', () => showHistoryReport(selectedHistIds));
    document.getElementById('btn-hist-desel')?.addEventListener('click', () => {
        selectedHistIds.clear();
        lastHistClickedId = null;
        renderHistory();
    });

    // Copy report button — delegated (rendered dynamically in results)
    document.getElementById('results').addEventListener('click', e => {
        if (e.target.id === 'btn-copy-report' || e.target.closest('#btn-copy-report')) {
            copyReport();
        }
    });
});