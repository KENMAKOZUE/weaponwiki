const FIREBASE_VERSION = '10.8.0';
const firebaseConfig = {
    apiKey: 'AIzaSyDs0QheamdwoRsbOTCeMBTrm8T9FZgwI2I',
    authDomain: 'fixwiki-bad24.firebaseapp.com',
    projectId: 'fixwiki-bad24',
    storageBucket: 'fixwiki-bad24.firebasestorage.app',
    messagingSenderId: '1049288252913',
    appId: '1:1049288252913:web:43b84280e288ff3006b850'
};

const SITE_TITLE = 'Weapon Wiki — база знаний о фиксах';
const CATEGORY_ORDER = ['Компоненты', 'Инструменты', 'Ремонт'];
const CACHE_KEY = 'ww_articles_v1';
const IMG_TAG = /\[img:\s*(https?:\/\/[^\]\s|]+)\s*(?:\|([^\]]*))?\]/g;

const content = document.getElementById('content');
const tree = document.getElementById('tree');
const sidebar = document.getElementById('sidebar');
const search = document.getElementById('search');
const themeBtn = document.getElementById('theme-toggle');
const menuBtn = document.getElementById('menu-toggle');

let articles = new Map();
let loaded = false;

/* ---------- Безопасный вывод текста ---------- */

const esc = (value) => String(value).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

const inline = (text) => esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

const isHttp = (url) => typeof url === 'string' && /^https?:\/\//.test(url);

function figure(image) {
    const caption = image.caption ? `<figcaption>${esc(image.caption)}</figcaption>` : '';
    return `<figure><a href="${esc(image.url)}" target="_blank" rel="noopener">`
        + `<img src="${esc(image.url)}" alt="${esc(image.caption || 'Иллюстрация')}" loading="lazy" decoding="async">`
        + `</a>${caption}</figure>`;
}

/* Разметка статей: ## заголовок, ### подзаголовок, **жирный**, "- " и "-- " списки,
   | таблица |, [img:ссылка|подпись] (картинки подряд собираются в галерею). */
function renderMarkup(source) {
    const html = [];
    const headings = [];
    let text = [], list = [], images = [], table = [];

    const flushText = () => {
        if (text.length) html.push(`<p>${text.map(inline).join('<br>')}</p>`);
        text = [];
    };
    const flushList = () => {
        if (list.length) {
            html.push(`<ul>${list.map((i) => `<li${i.sub ? ' class="sub"' : ''}>${inline(i.text)}</li>`).join('')}</ul>`);
        }
        list = [];
    };
    const flushImages = () => {
        if (images.length) html.push(`<div class="gallery">${images.map(figure).join('')}</div>`);
        images = [];
    };
    const flushTable = () => {
        if (table.length) {
            const [head, ...rows] = table;
            const cells = (row, tag) => `<tr>${row.map((c) => `<${tag}>${inline(c)}</${tag}>`).join('')}</tr>`;
            html.push(`<div class="table-wrap"><table><thead>${cells(head, 'th')}</thead>`
                + `<tbody>${rows.map((r) => cells(r, 'td')).join('')}</tbody></table></div>`);
        }
        table = [];
    };
    const flushBlocks = () => { flushText(); flushList(); flushTable(); };

    for (const raw of String(source || '').split(/\r?\n/)) {
        let line = raw.trim();
        const found = [...line.matchAll(IMG_TAG)];
        if (found.length) {
            line = line.replace(IMG_TAG, '').trim();
            if (line) { flushImages(); text.push(line); }
            flushBlocks();
            images.push(...found.map((m) => ({ url: m[1], caption: (m[2] || '').trim() })));
            continue;
        }
        if (!line) { flushBlocks(); continue; }
        flushImages();

        let m;
        if ((m = line.match(/^(#{2,3})\s+(.*)$/))) {
            flushBlocks();
            const title = m[2].replace(/\*\*/g, '');
            if (m[1] === '##') {
                headings.push({ id: `h-${headings.length}`, title });
                html.push(`<h3 id="h-${headings.length - 1}">${esc(title)}</h3>`);
            } else {
                html.push(`<h4>${esc(title)}</h4>`);
            }
        } else if (line.startsWith('|')) {
            flushText(); flushList();
            if (!/^\|[\s:|-]+\|?$/.test(line)) {
                table.push(line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
            }
        } else if ((m = line.match(/^(--|-|—)\s+(.*)$/))) {
            flushText(); flushTable();
            list.push({ sub: m[1] === '--', text: m[2] });
        } else {
            flushList(); flushTable();
            text.push(line);
        }
    }
    flushBlocks();
    flushImages();
    return { html: html.join(''), headings };
}

/* ---------- Данные ---------- */

function toArticle(id, data) {
    const fullName = String(data.name || 'Без названия');
    const colon = fullName.indexOf(':');
    return {
        id,
        menuTitle: colon > 0 ? fullName.slice(0, colon).trim() : fullName,
        title: colon > 0 ? fullName.slice(colon + 1).trim() : fullName,
        category: String(data.category || 'Разное'),
        content: String(data.content || ''),
        imageUrl: isHttp(data.imageUrl) ? data.imageUrl : null,
        order: Number.isFinite(Number(data.order)) ? Number(data.order) : 99,
        weekly: data.isWeeklyRecommendation === true
    };
}

function categories() {
    const groups = new Map();
    for (const article of articles.values()) {
        if (!groups.has(article.category)) groups.set(article.category, []);
        groups.get(article.category).push(article);
    }
    const rank = (name) => {
        const i = CATEGORY_ORDER.indexOf(name);
        return i === -1 ? CATEGORY_ORDER.length : i;
    };
    return [...groups.entries()]
        .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'ru'))
        .map(([name, items]) => [name, items.sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, 'ru'))]);
}

function setArticles(list) {
    articles = new Map(list.map((a) => [a.id, a]));
    loaded = true;
    renderTree();
    route();
}

async function load() {
    let cached = null;
    try { cached = localStorage.getItem(CACHE_KEY); } catch (e) { /* без кэша */ }
    if (cached) {
        try { setArticles(JSON.parse(cached)); } catch (e) { cached = null; }
    }

    try {
        const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
        const [{ initializeApp }, firestore] = await Promise.all([
            import(`${base}/firebase-app.js`),
            import(`${base}/firebase-firestore-lite.js`)
        ]);
        const db = firestore.getFirestore(initializeApp(firebaseConfig));
        const snapshot = await firestore.getDocs(firestore.collection(db, 'articles'));
        const list = snapshot.docs.map((d) => toArticle(d.id, d.data()));
        const fresh = JSON.stringify(list);
        if (fresh === cached) return;
        try { localStorage.setItem(CACHE_KEY, fresh); } catch (e) { /* хранилище недоступно */ }
        setArticles(list);
    } catch (error) {
        console.error('Ошибка загрузки:', error);
        if (!cached) {
            tree.textContent = 'Не удалось загрузить разделы.';
            content.innerHTML = '<p>Не удалось загрузить статьи. Проверьте интернет и обновите страницу.</p>';
        }
    }
}

/* ---------- Экраны ---------- */

function renderTree() {
    tree.innerHTML = categories().map(([name, items]) => (
        `<details open><summary>${esc(name)}</summary><ul>`
        + items.map((a) => `<li><a href="#${esc(a.id)}" data-id="${esc(a.id)}">${esc(a.menuTitle)}</a></li>`).join('')
        + '</ul></details>'
    )).join('') || 'Статей пока нет.';
}

function firstImage(article) {
    if (article.imageUrl) return article.imageUrl;
    const match = [...article.content.matchAll(IMG_TAG)][0];
    return match ? match[1] : null;
}

function card(article) {
    const url = firstImage(article);
    const picture = url
        ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async">`
        : `<span class="noimg" aria-hidden="true">${esc(article.title.charAt(0))}</span>`;
    return `<a class="card" href="#${esc(article.id)}">${picture}<span class="card-title">${esc(article.menuTitle)}</span></a>`;
}

function showHome() {
    document.title = SITE_TITLE;
    const weekly = [...articles.values()].filter((a) => a.weekly);
    const block = (title, items) => `<h2>${esc(title)}</h2><div class="cards">${items.map(card).join('')}</div>`;
    content.innerHTML = '<h1>Всё о фиксах</h1><p class="muted">Компоненты, инструменты и ремонт.</p>'
        + (weekly.length ? block('Рекомендации недели', weekly) : '')
        + categories().map(([name, items]) => block(name, items)).join('');
}

function showArticle(article) {
    document.title = `${article.title} — Weapon Wiki`;
    const { html, headings } = renderMarkup(article.content);
    const toc = headings.length > 2
        ? `<div class="toc">${headings.map((h) => `<button type="button" data-target="${h.id}">${esc(h.title)}</button>`).join('')}</div>`
        : '';
    const cover = article.imageUrl ? `<div class="gallery">${figure({ url: article.imageUrl, caption: '' })}</div>` : '';
    content.innerHTML = `<article class="article"><p class="muted">${esc(article.category)}</p>`
        + `<h1>${esc(article.title)}</h1>${toc}${html}${cover}</article>`;
}

function showSearch(query) {
    const normalize = (s) => s.toLowerCase().replace(/ё/g, 'е');
    const needle = normalize(query);
    const hits = [];
    for (const article of articles.values()) {
        const plain = article.content.replace(IMG_TAG, ' ').replace(/[#*|]/g, '').replace(/\s+/g, ' ');
        const inTitle = normalize(article.title).includes(needle);
        const at = normalize(plain).indexOf(needle);
        if (!inTitle && at === -1) continue;
        const start = Math.max(0, at - 50);
        const snippet = plain.slice(start, start + 160).trim();
        hits.push({ article, snippet, inTitle });
    }
    hits.sort((a, b) => Number(b.inTitle) - Number(a.inTitle));
    document.title = `Поиск: ${query} — Weapon Wiki`;
    content.innerHTML = `<h1>Поиск</h1><p class="muted">Найдено: ${hits.length}</p><ul class="results">`
        + hits.map(({ article, snippet }) => (
            `<li><a href="#${esc(article.id)}"><strong>${esc(article.title)}</strong></a>`
            + ` <span class="muted">${esc(article.category)}</span><br>${esc(snippet)}…</li>`
        )).join('')
        + '</ul>';
}

const TIRES = [['700×23C', 2096], ['700×25C', 2105], ['700×28C', 2136], ['700×32C', 2155], ['700×35C', 2168]];
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

function showCalc() {
    document.title = 'Калькулятор передачи — Weapon Wiki';
    content.innerHTML = '<h1>Калькулятор передачи</h1>'
        + '<p class="muted">Передаточное число, скорость и скид-патчи по звезде и когу.</p>'
        + '<form class="calc" id="calc">'
        + '<label>Передняя звезда, зубьев<input name="ring" type="number" min="20" max="70" value="46" inputmode="numeric"></label>'
        + '<label>Ког, зубьев<input name="cog" type="number" min="9" max="30" value="16" inputmode="numeric"></label>'
        + `<label>Покрышка<select name="tire">${TIRES.map(([n, v]) => `<option value="${v}"${n === '700×25C' ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`
        + '<label>Каденс, оборотов в минуту<input name="cadence" type="number" min="30" max="200" value="90" inputmode="numeric"></label>'
        + '</form><div class="calc-out" id="calc-out"></div>';

    const form = document.getElementById('calc');
    const update = () => {
        const ring = Number(form.elements.ring.value);
        const cog = Number(form.elements.cog.value);
        const cadence = Number(form.elements.cadence.value);
        const out = document.getElementById('calc-out');
        if (![ring, cog].every((n) => Number.isInteger(n) && n > 0) || !(cadence > 0)) {
            out.innerHTML = '<div>Введите целые числа больше нуля.</div>';
            return;
        }
        const ratio = ring / cog;
        const meters = ratio * Number(form.elements.tire.value) / 1000;
        const divisor = gcd(ring, cog);
        const patches = cog / divisor;
        const both = (ring / divisor) % 2 ? patches * 2 : patches;
        const item = (label, value) => `<div>${label}<b>${value}</b></div>`;
        out.innerHTML = item('Передаточное число', ratio.toFixed(2))
            + item('Метров за оборот педалей', meters.toFixed(2))
            + item('Скорость, км/ч', (meters * cadence * 60 / 1000).toFixed(1))
            + item('Скид-патчи (одна нога впереди)', patches)
            + item('Скид-патчи (обе ноги)', both);
    };
    form.addEventListener('input', update);
    form.addEventListener('submit', (e) => e.preventDefault());
    update();
}

/* ---------- Навигация ---------- */

function route() {
    const hash = location.hash.slice(1);
    const query = search.value.trim();

    for (const link of tree.querySelectorAll('a')) {
        link.classList.toggle('current', link.dataset.id === hash && !query);
    }

    if (query && loaded) showSearch(query);
    else if (hash === 'calc') showCalc();
    else if (!loaded) return;
    else if (!hash || hash === 'home') showHome();
    else if (articles.has(hash)) showArticle(articles.get(hash));
    else {
        document.title = SITE_TITLE;
        content.innerHTML = '<p>Статья не найдена. <a href="#home">На главную</a></p>';
    }
}

function setMenu(open) {
    sidebar.classList.toggle('open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
}

window.addEventListener('hashchange', () => {
    search.value = '';
    setMenu(false);
    route();
    window.scrollTo(0, 0);
});

search.addEventListener('input', route);
menuBtn.addEventListener('click', () => setMenu(!sidebar.classList.contains('open')));

/* Клик по ссылке на текущую же страницу не меняет hash — закрываем поиск и меню сами */
document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (link && link.hash === location.hash) {
        search.value = '';
        setMenu(false);
        route();
    }
    const tocButton = event.target.closest('.toc button');
    if (tocButton) document.getElementById(tocButton.dataset.target)?.scrollIntoView({ behavior: 'smooth' });
});

/* ---------- Тема ---------- */

function showThemeLabel() {
    themeBtn.textContent = document.documentElement.dataset.theme === 'dark' ? 'Светлая' : 'Тёмная';
    themeBtn.title = 'Переключить тему';
}

themeBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('wiki_theme', next); } catch (e) { /* без сохранения */ }
    showThemeLabel();
});

showThemeLabel();
if (location.hash === '#calc') showCalc();
load();
