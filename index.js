// AO3 同人 · SillyTavern 扩展
// 仿 AO3（Archive of Our Own）的同人文库：用当前角色卡和你的人设生成同人文、剧情番外，可续写章节、看评论。
(function () {
'use strict';

const VERSION = '1.0.0';
const MODULE = 'st_ao3';
const NAME = 'AO3 同人';

/* ================= 基础 ================= */
const ctx = () => { try { return (window.SillyTavern && window.SillyTavern.getContext && window.SillyTavern.getContext()) || {}; } catch (e) { return {}; } };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const el = html => { const t = document.createElement('template'); t.innerHTML = String(html).trim(); return t.content.firstElementChild; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clip = (t, n) => { t = String(t || '').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
const z2 = n => String(n).padStart(2, '0');
const rnd = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const fmtDay = ts => { const d = new Date(ts); return `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}`; };
const num = n => Number(n || 0).toLocaleString('en-US');
const toast = (m, k) => { try { (window.toastr && window.toastr[k || 'info'])(m, NAME); } catch (e) { /* ignore */ } };

function S() {
    const c = ctx();
    const all = c.extensionSettings || (window.__ao3Settings = window.__ao3Settings || {});
    if (!all[MODULE] || typeof all[MODULE] !== 'object') all[MODULE] = {};
    const s = all[MODULE];
    if (!s.api || typeof s.api !== 'object') s.api = {};
    if (s.api.mode !== 'custom') s.api.mode = 'st';
    s.api.url = s.api.url || ''; s.api.key = s.api.key || ''; s.api.model = s.api.model || '';
    if (typeof s.api.temp !== 'number') s.api.temp = 1;
    if (!Array.isArray(s.api.models)) s.api.models = [];
    if (!s.last || typeof s.last !== 'object') s.last = {};
    if (!s.pen) s.pen = '';
    if (typeof s.autoComments !== 'boolean') s.autoComments = true;
    if (!Number.isFinite(s.nHistory)) s.nHistory = 20;
    return s;
}
const saveSettings = () => { try { ctx().saveSettingsDebounced(); } catch (e) { /* ignore */ } };

/* ================= 存储（IndexedDB，按角色分开） ================= */
const LF = () => window.localforage || null;
async function dbGet(k) {
    const lf = LF();
    if (lf) { try { return await lf.getItem('ao3::' + k); } catch (e) { /* fallthrough */ } }
    try { return JSON.parse(localStorage.getItem('ao3::' + k) || 'null'); } catch (e) { return null; }
}
async function dbSet(k, v) {
    const lf = LF();
    if (lf) { try { await lf.setItem('ao3::' + k, v); return; } catch (e) { /* fallthrough */ } }
    try { localStorage.setItem('ao3::' + k, JSON.stringify(v)); } catch (e) { toast('保存失败：存储空间不足', 'error'); }
}
let works = [];
let worksKey = '';
async function loadWorks() {
    const k = charKey();
    worksKey = k;
    const v = await dbGet('works::' + (k || '_none'));
    works = Array.isArray(v) ? v : [];
    return works;
}
async function saveWorks() { await dbSet('works::' + (worksKey || '_none'), works); }

/* ================= 角色 / 用户 / 剧情 ================= */
function rawChar() {
    const c = ctx();
    let ch = null;
    if (c.characterId !== undefined && c.characterId !== null && c.characters) ch = c.characters[c.characterId];
    if (!ch && c.groupId && c.groups && c.characters) {
        const g = c.groups.find(x => x.id === c.groupId);
        const av = g && g.members && g.members[0];
        if (av) ch = c.characters.find(x => x.avatar === av);
    }
    return ch || null;
}
function charKey() { const ch = rawChar(); return ch ? (ch.avatar || ch.name || '') : ''; }
function charName() { const ch = rawChar(); return ch ? (ch.name || 'TA') : 'TA'; }
function userName() { return ctx().name1 || '你'; }
function sub(t) { return String(t || '').replace(/\{\{char\}\}/gi, charName()).replace(/\{\{user\}\}/gi, userName()); }
function charAvatar() { const ch = rawChar(); return ch && ch.avatar && ch.avatar !== 'none' ? `/thumbnail?type=avatar&file=${encodeURIComponent(ch.avatar)}` : ''; }
function stPlain(raw) {
    return String(raw || '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/```[\w-]*/g, '\n')
        .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
function stMsgs() { const c = ctx(); return (Array.isArray(c.chat) ? c.chat : []).filter(m => m && !m.is_system && m.mes); }
// 只给「自定义 API」用：酒馆 API 模式下，酒馆自己会把角色卡、人设、世界书、聊天记录带上
function cardBlock() {
    const ch = rawChar(); const d = (ch && ch.data) || {};
    const cn = charName(), un = userName();
    let persona = ''; try { persona = (ctx().powerUserSettings || {}).persona_description || ''; } catch (e) { /* ignore */ }
    const book = (d.character_book && Array.isArray(d.character_book.entries)) ? d.character_book.entries.filter(e => e && e.enabled !== false && e.content && e.constant).map(e => sub(e.content)) : [];
    const msgs = stMsgs().slice(-S().nHistory).map(m => `${m.is_user ? (m.name || un) : (m.name || cn)}：${clip(stPlain(m.mes).replace(/\n/g, ' '), 600)}`);
    return [
        `【${cn}的人设】\n${clip(sub(ch ? (ch.description || d.description) : ''), 4000) || '（无）'}`,
        d.personality || (ch && ch.personality) ? `性格：${clip(sub(ch.personality || d.personality), 600)}` : '',
        d.scenario || (ch && ch.scenario) ? `情境：${clip(sub(ch.scenario || d.scenario), 600)}` : '',
        book.length ? `【世界设定】\n${clip(book.join('\n'), 3000)}` : '',
        `【${un}（用户）的人设】\n${clip(sub(persona), 1200) || '（无）'}`,
        msgs.length ? `【目前的剧情（酒馆聊天记录，最后一条是最新）】\n${msgs.join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
}

/* ================= AI ================= */
function cleanAI(t) {
    if (t && typeof t === 'object') t = t.text || t.content || '';
    t = String(t || '');
    t = t.replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/^[\s\S]*?<\/(think|thinking|reasoning)>/i, '');
    t = t.replace(/<!--[\s\S]*?-->/g, '').replace(/<details[\s\S]*?<\/details>/gi, '');
    t = t.replace(/<([A-Za-z_\u4e00-\u9fa5][\w\u4e00-\u9fa5-]*)[^>]*>[\s\S]*?<\/\1>/g, (m, n) => /think|reason|cot|status|state|状态|思|panel|面板|summary|总结|update|var|小剧场/i.test(n) ? '' : m);
    return t.trim();
}
function apiBase(u) { u = String(u || '').trim().replace(/\/+$/, ''); u = u.replace(/\/chat\/completions$/, ''); if (!/\/v\d+$/.test(u) && !/\/v\d+\//.test(u + '/')) u += '/v1'; return u; }
async function fetchModels(url, key) {
    const r = await fetch(apiBase(url) + '/models', { headers: key ? { Authorization: 'Bearer ' + key } : {} });
    if (!r.ok) throw new Error('接口返回 ' + r.status);
    const j = await r.json();
    const pick = o => Array.isArray(o) ? o : o && typeof o === 'object' ? (Array.isArray(o.data) ? o.data : Array.isArray(o.models) ? o.models : []) : [];
    return [...new Set(pick(j).map(m => typeof m === 'string' ? m : m && (m.id || m.name)).filter(Boolean))].sort();
}
let busy = null; // { abort }
async function quietly(fn) {
    const t = window.toastr; let saved = null;
    if (t) { saved = { error: t.error, warning: t.warning }; t.error = () => null; t.warning = () => null; }
    try { return await fn(); } finally { if (t && saved) { t.error = saved.error; t.warning = saved.warning; } }
}
// task：本次要写的内容说明。酒馆 API 模式走 generateQuietPrompt，带你自己的预设、角色卡、人设、世界书和聊天记录
async function llm(task, maxTokens) {
    if (typeof window.__ao3Mock === 'function') return cleanAI(await window.__ao3Mock(task));
    const s = S();
    if (s.api.mode === 'custom') {
        if (!s.api.url || !s.api.model) throw new Error('自定义 API 还没填好（地址和模型）');
        const ac = new AbortController(); busy = { abort: () => ac.abort() };
        const sys = `你是 AO3 上的一位同人写手，为下面这对角色写同人作品。\n\n${cardBlock()}`;
        const r = await fetch(apiBase(s.api.url) + '/chat/completions', {
            method: 'POST', signal: ac.signal,
            headers: { 'Content-Type': 'application/json', ...(s.api.key ? { Authorization: 'Bearer ' + s.api.key } : {}) },
            body: JSON.stringify({ model: s.api.model, temperature: s.api.temp, max_tokens: maxTokens, messages: [{ role: 'system', content: sys }, { role: 'user', content: task }] }),
        });
        if (!r.ok) throw new Error('API 返回 ' + r.status);
        const j = await r.json();
        const out = cleanAI(j && j.choices && j.choices[0] && ((j.choices[0].message && j.choices[0].message.content) || j.choices[0].text));
        if (!out) throw new Error('API 没有返回内容');
        return out;
    }
    const c = ctx();
    if (typeof c.generateQuietPrompt !== 'function') throw new Error('当前酒馆版本不支持后台生成');
    busy = { abort: () => { try { c.stopGeneration && c.stopGeneration(); } catch (e) { /* ignore */ } } };
    const out = cleanAI(await quietly(() => c.generateQuietPrompt({ quietPrompt: task, responseLength: maxTokens, removeReasoning: true })));
    if (!out) throw new Error('没有返回内容（确认酒馆已连接 API；被拒可换预设或模型）');
    return out;
}
function parseJSON(t) {
    t = String(t || '').replace(/```(json)?/gi, '');
    const a = t.indexOf('['), b = t.indexOf('{');
    const st = a < 0 ? b : b < 0 ? a : Math.min(a, b); if (st < 0) return null;
    const close = t[st] === '[' ? ']' : '}'; const en = t.lastIndexOf(close); if (en <= st) return null;
    const body = t.slice(st, en + 1);
    try { return JSON.parse(body); } catch (e) { try { return JSON.parse(body.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"')); } catch (e2) { return null; } }
}

/* ================= 选项 ================= */
const RATINGS = [
    { k: 'G', n: 'General Audiences', cn: '全年龄' },
    { k: 'T', n: 'Teen And Up Audiences', cn: '青少年及以上' },
    { k: 'M', n: 'Mature', cn: '成人' },
    { k: 'E', n: 'Explicit', cn: '露骨' },
    { k: 'N', n: 'Not Rated', cn: '未分级' },
];
const CATS = ['F/M', 'M/M', 'F/F', 'Gen', 'Multi', 'Other'];
const WARNS = ['No Archive Warnings Apply', 'Creator Chose Not To Use Archive Warnings', 'Graphic Depictions Of Violence', 'Major Character Death'];
const AUS = ['原作向', '现代AU', '校园AU', '职场AU', '古风AU', 'ABO', '哨兵向导', '娱乐圈AU', '星际AU', '末世AU', '吸血鬼AU', '咖啡店AU', '破镜重圆', '先婚后爱', '自定义'];
const EXTRAS = ['后日谈', 'IF线', '前传·过去', '日常甜饼', `${'{char}'}视角`, '节日番外', '吵架和好', '自定义'];
const POVS = ['第三人称', '第一人称（角色）', '第二人称（你）'];
const LENS = [{ k: 's', n: '短篇 约2000字', w: 2000, t: 4500 }, { k: 'm', n: '中篇 约4000字', w: 4000, t: 8000 }, { k: 'l', n: '长篇 约7000字', w: 7000, t: 12000 }];
const ratingOf = k => RATINGS.find(r => r.k === k) || RATINGS[4];
const extraName = x => String(x).replace('{char}', charName());

/* ================= 提示词 ================= */
const FMT_WORK = `严格按下面的格式输出，每个【】标记单独占一行，不要输出任何其他内容（不要思考过程、状态栏、小剧场、总结）：
【标题】作品标题
【笔名】你在 AO3 上的笔名（像真实同人作者那样，中文或英文都可以）
【警告】从这几项里选一个原样写：No Archive Warnings Apply / Creator Chose Not To Use Archive Warnings / Graphic Depictions Of Violence / Major Character Death
【标签】6 到 10 个 AO3 风格的附加标签（Additional Tags），用「、」分隔，可以有梗、口癖、雷点提示
【简介】一到三句话的简介（Summary），吊人胃口
【作者的话】一两句开头的作者的话（Notes），口吻随意
【正文】
正文内容，分段写，段与段之间空一行
【文末】一句文末的作者的话（End Notes）`;
const FMT_CHAPTER = `严格按下面的格式输出，每个【】标记单独占一行，不要输出任何其他内容：
【章节标题】这一章的标题
【作者的话】一句章前的作者的话
【正文】
正文内容，分段写，段与段之间空一行
【文末】一句章末的作者的话`;
function lenOf(k) { return LENS.find(x => x.k === k) || LENS[1]; }
function workTask(o) {
    const cn = charName(), un = userName();
    const r = ratingOf(o.rating);
    const L = lenOf(o.len);
    const rel = o.cat === 'Gen' ? `${cn} & ${un}（非恋爱向）` : `${cn}/${un}`;
    const head = `[暂停角色扮演。以下是一个写作任务，不是剧情的下一条回复。]\n你现在是 AO3（Archive of Our Own）上一位很受欢迎的同人写手。以「${cn}」和「${un}」为主角写一篇同人文。${un}也是主角，可以正常描写${un}的言行和心理。`;
    const mode = o.kind === 'extra'
        ? `这是基于上面已经发生的剧情写的番外，番外类型：${o.extra}。人物关系、经历、称呼都要和目前为止的剧情一致，可以引用剧情里发生过的事，但不要照抄原句。`
        : `这是一篇独立的同人文，只借用两人的人设和性格，不延续当前剧情，也不受当前剧情的时间、地点限制。设定：${o.au}。`;
    return [
        head,
        mode,
        `分级：${r.n}（${r.cn}）。关系：${rel}。分类：${o.cat}。视角：${o.pov}。`,
        `篇幅：正文约 ${L.w} 字，写完整，有开头有结尾，不要写成大纲。`,
        o.prompt ? `梗 / 要求：${o.prompt}` : '',
        `文风像真正的同人文：细节具体、人物不 OOC、对话自然，不要说教，不要总结升华。全部用中文。`,
        FMT_WORK,
    ].filter(Boolean).join('\n\n');
}
function chapterTask(w, dir) {
    const cn = charName(), un = userName();
    const last = w.chapters[w.chapters.length - 1];
    const prev = w.chapters.slice(0, -1).map((c, i) => `第${i + 1}章《${c.title || ''}》：${clip(c.text, 300)}`).join('\n');
    const L = lenOf(w.len);
    return [
        `[暂停角色扮演。以下是一个写作任务，不是剧情的下一条回复。]\n你是 AO3 写手「${w.author}」，正在连载同人文《${w.title}》（${w.kind === 'extra' ? '剧情番外·' + w.extra : w.au}，主角${cn}和${un}，分级 ${ratingOf(w.rating).n}，视角${w.pov}）。`,
        `简介：${w.summary}\n标签：${(w.tags || []).join('、')}`,
        prev ? `前面章节梗概：\n${prev}` : '',
        `上一章（第${w.chapters.length}章《${last.title || ''}》）的结尾：\n${last.text.slice(-2500)}`,
        `现在写第${w.chapters.length + 1}章，紧接上一章，约 ${L.w} 字。${dir ? '这一章的走向：' + dir : ''}`,
        FMT_CHAPTER,
    ].filter(Boolean).join('\n\n');
}
function commentsTask(w) {
    const ch = w.chapters[w.chapters.length - 1];
    return `[暂停角色扮演。以下是一个写作任务。]\n下面是 AO3 上同人文《${w.title}》（作者 ${w.author}，${(w.tags || []).slice(0, 5).join('、')}）的第${w.chapters.length}章节选：\n${clip(ch.text, 1800)}\n\n写 6 条这一章下面的读者评论，像真实的 AO3 评论区：有尖叫的、有认真分析的、有催更的、有中英混杂的，读者昵称像真实 AO3 用户名。其中 2 到 3 条带作者「${w.author}」的回复。\n只输出 JSON 数组，不要其他文字：[{"n":"读者昵称","t":"评论内容","r":"作者回复，没有就写空字符串"}]`;
}
function replyTask(w, text) {
    return `[暂停角色扮演。以下是一个写作任务。]\n你是 AO3 同人写手「${w.author}」，作品《${w.title}》（${(w.tags || []).slice(0, 5).join('、')}）。读者在评论区留言：\n「${text}」\n用作者的口吻回复这条评论，一到三句，自然、有点话痨，只输出回复内容本身。`;
}
// 解析【标记】格式
function parseMarked(t) {
    t = String(t || '').replace(/\r/g, '');
    const keys = ['标题', '笔名', '警告', '标签', '简介', '作者的话', '章节标题', '正文', '文末'];
    const re = new RegExp('[【\\[]\\s*(' + keys.join('|') + ')\\s*[】\\]]\\s*[:：]?', 'g');
    const marks = []; let m;
    while ((m = re.exec(t))) marks.push({ k: m[1], i: m.index, e: re.lastIndex });
    const out = {};
    marks.forEach((mk, j) => { const end = j + 1 < marks.length ? marks[j + 1].i : t.length; const v = t.slice(mk.e, end).trim(); if (!(mk.k in out) || (mk.k === '正文' && v.length > out[mk.k].length)) out[mk.k] = v; });
    if (!out['正文']) {
        // 模型没按格式：整段当正文，去掉前几个标记行
        out['正文'] = marks.length ? t.slice(marks[marks.length - 1].e).trim() : t.trim();
    }
    out['正文'] = out['正文'].replace(/\n{3,}/g, '\n\n').trim();
    return out;
}
const wordCount = t => { t = String(t || ''); const cjk = (t.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length; const en = (t.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9']+/g) || []).length; return cjk + en; };
const workWords = w => w.chapters.reduce((a, c) => a + wordCount(c.text), 0);
const tagsOf = s => String(s || '').split(/[、,，;；\n#]+/).map(x => x.trim().replace(/^[-*·\s]+/, '')).filter(Boolean).slice(0, 14);

/* ================= 生成 ================= */
async function createWork(o) {
    const L = lenOf(o.len);
    const raw = await llm(workTask(o), L.t);
    const p = parseMarked(raw);
    if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了。换个预设/模型或改一下要求再试');
    const warn = WARNS.find(x => (p['警告'] || '').toLowerCase().includes(x.toLowerCase().slice(0, 14))) || WARNS[0];
    const w = {
        id: uid(), kind: o.kind, au: o.au, extra: o.extra, rating: o.rating, cat: o.cat, pov: o.pov, len: o.len, prompt: o.prompt,
        title: clip((p['标题'] || '无题').replace(/^[《「"]|[》」"]$/g, ''), 60),
        author: clip(S().pen || p['笔名'] || 'Anonymous', 40),
        warn, tags: tagsOf(p['标签']), summary: p['简介'] || '', notes: p['作者的话'] || '',
        chapters: [{ title: '', text: p['正文'], end: p['文末'] || '', at: Date.now() }],
        comments: [], kudos: false, bookmarked: false,
        hits: 0, kudosN: 0, bm: 0,
        char: charName(), user: userName(), created: Date.now(), updated: Date.now(),
    };
    bumpStats(w, true);
    works.unshift(w); await saveWorks();
    return w;
}
function bumpStats(w, first) {
    const words = workWords(w);
    const base = Math.max(1, Math.round(words / 400));
    w.hits += rnd(300, 900) * base * (first ? 2 : 1);
    w.kudosN += Math.round(w.hits * (0.06 + Math.random() * 0.06) / (first ? 1 : 2));
    w.bm += Math.round(w.kudosN * (0.08 + Math.random() * 0.1) / (first ? 1 : 2));
}
async function addChapter(w, dir) {
    const raw = await llm(chapterTask(w, dir), lenOf(w.len).t);
    const p = parseMarked(raw);
    if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了，再试一次');
    w.chapters.push({ title: clip(p['章节标题'] || '', 60), notes: p['作者的话'] || '', text: p['正文'], end: p['文末'] || '', at: Date.now() });
    w.updated = Date.now(); bumpStats(w, false);
    await saveWorks();
}
async function rewriteChapter(w, idx) {
    if (idx === 0) {
        const raw = await llm(workTask(w), lenOf(w.len).t);
        const p = parseMarked(raw);
        if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了，再试一次');
        w.chapters[0] = { title: '', text: p['正文'], end: p['文末'] || '', at: Date.now() };
        if (p['标题']) w.title = clip(p['标题'].replace(/^[《「"]|[》」"]$/g, ''), 60);
        if (p['简介']) w.summary = p['简介'];
        if (p['标签']) w.tags = tagsOf(p['标签']);
        if (p['作者的话']) w.notes = p['作者的话'];
    } else {
        const keep = w.chapters.slice(idx + 1);
        const tmp = { ...w, chapters: w.chapters.slice(0, idx) };
        const raw = await llm(chapterTask(tmp, ''), lenOf(w.len).t);
        const p = parseMarked(raw);
        if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了，再试一次');
        w.chapters = [...tmp.chapters, { title: clip(p['章节标题'] || '', 60), notes: p['作者的话'] || '', text: p['正文'], end: p['文末'] || '', at: Date.now() }, ...keep];
    }
    w.comments = w.comments.filter(c => c.ch !== idx);
    w.updated = Date.now(); await saveWorks();
}
async function genComments(w) {
    const t = await llm(commentsTask(w), 2000);
    let j = parseJSON(t);
    if (!Array.isArray(j)) j = parseJSON(await llm(commentsTask(w) + '\n\n只输出 JSON。', 2000));
    if (!Array.isArray(j)) throw new Error('评论生成格式不对，再试一次');
    const ch = w.chapters.length - 1;
    const base = Date.now();
    j.slice(0, 8).forEach((c, i) => { if (c && (c.t || c.text)) w.comments.push({ id: uid(), ch, n: clip(c.n || c.name || 'guest', 30), t: String(c.t || c.text), r: String(c.r || c.reply || ''), at: base + i }); });
    await saveWorks();
}

/* ================= 界面 ================= */
let root = null, view = null, stackV = [], histArmed = false;
const IC = {
    close: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    back: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
};
function mount() {
    if (root) return;
    root = el(`<div id="ao3-root" class="ao3-hidden" role="dialog" aria-label="${NAME}">
  <header class="ao3-head">
    <button type="button" class="ao3-ib ao3-back" aria-label="返回">${IC.back}</button>
    <div class="ao3-logo"><span class="ao3-mark">AO3</span><span class="ao3-logot">Archive of Our Own</span></div>
    <button type="button" class="ao3-ib ao3-set" aria-label="设置">${IC.gear}</button>
    <button type="button" class="ao3-ib ao3-x" aria-label="关闭">${IC.close}</button>
  </header>
  <nav class="ao3-nav"><span class="ao3-nav-fandom"></span></nav>
  <main class="ao3-main"></main>
  <div class="ao3-busy ao3-hidden"><div class="ao3-busy-box"><div class="ao3-spin"></div><div class="ao3-busy-t">正在写……</div><div class="ao3-busy-s">0 秒</div><button type="button" class="ao3-btn ao3-stop">停止</button></div></div>
</div>`);
    document.body.appendChild(root);
    ['click', 'mousedown', 'touchstart', 'pointerdown', 'keydown', 'wheel', 'input', 'change'].forEach(t => root.addEventListener(t, e => e.stopPropagation()));
    root.querySelector('.ao3-x').addEventListener('click', close);
    root.querySelector('.ao3-back').addEventListener('click', back);
    root.querySelector('.ao3-set').addEventListener('click', () => go('settings'));
    root.querySelector('.ao3-stop').addEventListener('click', () => { if (busy) busy.abort(); });
    root.addEventListener('keydown', e => { if (e.key === 'Escape') back(); });
}
const main = () => root.querySelector('.ao3-main');
const isOpen = () => root && !root.classList.contains('ao3-hidden');
async function open() {
    mount();
    root.classList.remove('ao3-hidden');
    document.documentElement.classList.add('ao3-lock');
    if (charKey() !== worksKey || !stackV.length) { await loadWorks(); stackV = []; go('list'); } else render();
    if (!histArmed) { try { history.pushState({ ao3: 1 }, ''); histArmed = true; } catch (e) { /* ignore */ } }
}
function close() {
    if (!root) return;
    root.classList.add('ao3-hidden');
    document.documentElement.classList.remove('ao3-lock');
    if (histArmed) { histArmed = false; try { if (history.state && history.state.ao3) history.back(); } catch (e) { /* ignore */ } }
}
window.addEventListener('popstate', () => {
    if (!histArmed || !isOpen()) return;
    histArmed = false;
    if (stackV.length > 1) { stackV.pop(); render(); try { history.pushState({ ao3: 1 }, ''); histArmed = true; } catch (e) { /* ignore */ } }
    else { root.classList.add('ao3-hidden'); document.documentElement.classList.remove('ao3-lock'); }
});
function go(name, arg) { const cur = stackV[stackV.length - 1]; if (cur && root) cur.y = main().scrollTop; stackV.push({ name, arg, y: 0 }); render(); main().scrollTop = 0; }
function back() { if (stackV.length > 1) { stackV.pop(); render(true); } else close(); }
function render(restore) {
    view = stackV[stackV.length - 1]; if (!view) return;
    const fandom = root.querySelector('.ao3-nav-fandom');
    fandom.innerHTML = rawChar() ? `<b>${esc(charName())}</b> <span class="ao3-dim">×</span> <b>${esc(userName())}</b> <span class="ao3-dim">· Works</span>` : '<span class="ao3-dim">先在酒馆里打开一个角色</span>';
    root.querySelector('.ao3-back').style.visibility = stackV.length > 1 ? 'visible' : 'hidden';
    const m = main(); const y = view.y || 0;
    m.innerHTML = '';
    ({ list: vList, new: vNew, work: vWork, settings: vSettings })[view.name](m, view.arg);
    if (restore) m.scrollTop = y;
}

async function run(label, fn) {
    const b = root.querySelector('.ao3-busy'); const s = b.querySelector('.ao3-busy-s');
    b.querySelector('.ao3-busy-t').textContent = label; b.classList.remove('ao3-hidden');
    const t0 = Date.now(); const tm = setInterval(() => { s.textContent = Math.round((Date.now() - t0) / 1000) + ' 秒'; }, 500); s.textContent = '0 秒';
    try { return await fn(); }
    catch (e) { const msg = e && e.name === 'AbortError' ? '已停止' : (e && e.message) || String(e); toast(msg, 'error'); return null; }
    finally { clearInterval(tm); b.classList.add('ao3-hidden'); busy = null; }
}

// 页面内弹窗（不用系统 confirm/prompt）。withInput 时返回输入内容，否则返回 ''；取消返回 null
function ask(title, placeholder, withInput) {
    return new Promise(res => {
        const d = el(`<div class="ao3-dlg"><div class="ao3-dlg-box"><p class="ao3-dlg-t">${esc(title)}</p>${withInput ? `<textarea rows="4" placeholder="${esc(placeholder || '')}"></textarea>` : ''}<div class="ao3-actions"><button type="button" class="ao3-btn" data-v="0">取消</button><button type="button" class="ao3-btn ao3-primary" data-v="1">确定</button></div></div></div>`);
        const done = v => { d.remove(); res(v); };
        d.querySelector('[data-v="0"]').addEventListener('click', () => done(null));
        d.querySelector('[data-v="1"]').addEventListener('click', () => done(withInput ? d.querySelector('textarea').value.trim() : ''));
        d.addEventListener('click', e => { if (e.target === d) done(null); });
        root.appendChild(d);
        const ta = d.querySelector('textarea'); if (ta) setTimeout(() => ta.focus(), 50);
    });
}

/* ---------- AO3 小方块 ---------- */
function squares(w) {
    const r = ratingOf(w.rating);
    const wn = w.warn === WARNS[0] ? 'none' : w.warn === WARNS[1] ? 'choose' : 'yes';
    const cat = String(w.cat || 'Gen').replace('/', '');
    const done = w.done ? 'done' : 'wip';
    return `<ul class="ao3-req"><li class="ao3-sq r-${r.k}" title="${esc(r.n)}">${r.k === 'N' ? '' : r.k}</li><li class="ao3-sq w-${wn}" title="${esc(w.warn)}">${wn === 'yes' ? '!' : wn === 'choose' ? '?' : ''}</li><li class="ao3-sq c-${esc(cat)}" title="${esc(w.cat)}"></li><li class="ao3-sq s-${done}" title="${done === 'done' ? 'Complete Work' : 'Work in Progress'}"></li></ul>`;
}
function relTag(w) { return w.cat === 'Gen' ? `${w.char} & ${w.user}` : `${w.char}/${w.user}`; }
function freeTags(w) { return [w.kind === 'extra' ? '剧情番外' : w.au, w.kind === 'extra' ? extraName(w.extra) : '', ...(w.tags || [])].filter(Boolean); }

/* ---------- 作品列表 ---------- */
function vList(m) {
    const filt = view.arg && view.arg.tag;
    const list = filt ? works.filter(w => freeTags(w).includes(filt) || w.warn === filt || ratingOf(w.rating).n === filt) : works;
    const box = el(`<div class="ao3-page">
  <div class="ao3-actions"><button type="button" class="ao3-btn ao3-primary" data-a="fic">写同人文</button><button type="button" class="ao3-btn ao3-primary" data-a="extra">写剧情番外</button></div>
  <h2 class="ao3-h2">${filt ? `Works tagged <span class="ao3-tagword">${esc(filt)}</span>` : `${num(works.length)} Works in <a class="ao3-plain">${esc(charName())}</a>`}</h2>
  ${filt ? '<p><a class="ao3-link ao3-clear">清除筛选</a></p>' : ''}
  <ol class="ao3-works"></ol>
</div>`);
    if (!rawChar()) { box.querySelector('.ao3-actions').innerHTML = '<p class="ao3-dim">先在酒馆里打开一个角色聊天，再来这里写。</p>'; }
    box.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => go('new', { kind: b.dataset.a })));
    const clr = box.querySelector('.ao3-clear'); if (clr) clr.addEventListener('click', back);
    const ol = box.querySelector('.ao3-works');
    if (!list.length) ol.appendChild(el(`<li class="ao3-empty">${filt ? '没有这个标签的作品。' : '还没有作品。点上面的按钮写第一篇。'}</li>`));
    list.forEach(w => ol.appendChild(blurb(w)));
    m.appendChild(box);
}
function blurb(w) {
    const r = ratingOf(w.rating);
    const li = el(`<li class="ao3-blurb">
  <div class="ao3-bhead">${squares(w)}<div class="ao3-btitle"><a class="ao3-wt">${esc(w.title)}</a> by <span class="ao3-au">${esc(w.author)}</span><div class="ao3-fandoms">${esc(w.char)} (Original Character)</div></div><p class="ao3-date">${fmtDay(w.updated)}</p></div>
  <ul class="ao3-tags">
    <li class="ao3-tag t-warn"><a data-t="${esc(w.warn)}">${esc(w.warn)}</a></li>
    <li class="ao3-tag t-rel"><a>${esc(relTag(w))}</a></li>
    ${freeTags(w).map(t => `<li class="ao3-tag"><a data-t="${esc(t)}">${esc(t)}</a></li>`).join('')}
  </ul>
  <blockquote class="ao3-summary">${esc(w.summary)}</blockquote>
  <dl class="ao3-stats"><dt>Language:</dt><dd>中文-普通话 國語</dd><dt>Words:</dt><dd>${num(workWords(w))}</dd><dt>Chapters:</dt><dd>${w.chapters.length}/${w.done ? w.chapters.length : '?'}</dd><dt>Comments:</dt><dd>${w.comments.length}</dd><dt>Kudos:</dt><dd>${num(w.kudosN)}</dd><dt>Bookmarks:</dt><dd>${num(w.bm)}</dd><dt>Hits:</dt><dd>${num(w.hits)}</dd></dl>
  <div class="ao3-rtag">${esc(r.n)}</div>
</li>`);
    li.querySelector('.ao3-wt').addEventListener('click', () => go('work', { id: w.id, ch: 0 }));
    li.querySelectorAll('[data-t]').forEach(a => a.addEventListener('click', () => go('list', { tag: a.dataset.t })));
    return li;
}

/* ---------- 新建 ---------- */
function opt(list, cur, label) { return list.map(x => { const v = typeof x === 'object' ? x.k : x; const n = typeof x === 'object' ? (label ? label(x) : x.n) : x; return `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(n)}</option>`; }).join(''); }
function vNew(m, arg) {
    const kind = arg.kind; const L = S().last;
    const isX = kind === 'extra';
    const auCur = AUS.includes(L.au) ? L.au : '现代AU';
    const exCur = EXTRAS.includes(L.extra) ? L.extra : '后日谈';
    const box = el(`<div class="ao3-page ao3-form">
  <h2 class="ao3-h2">${isX ? 'Post New Work · 剧情番外' : 'Post New Work · 同人文'}</h2>
  <p class="ao3-hint">${isX ? `接着你和 ${esc(charName())} 目前的剧情写一篇番外，人物关系和发生过的事都按剧情来。` : `只借用 ${esc(charName())} 和 ${esc(userName())} 的人设，换个世界观写一篇独立的同人文。`}</p>
  <fieldset><legend>Tags</legend>
    <label>Rating<select name="rating">${opt(RATINGS, L.rating || 'T', x => `${x.n}（${x.cn}）`)}</select></label>
    <label>Category<select name="cat">${opt(CATS, L.cat || 'F/M')}</select></label>
    <label>Relationship<input type="text" disabled value="${esc(charName())}/${esc(userName())}"></label>
    ${isX ? `<label>番外类型<select name="extra">${EXTRAS.map(x => `<option value="${esc(x)}"${x === exCur ? ' selected' : ''}>${esc(extraName(x))}</option>`).join('')}</select></label>`
        : `<label>设定 / AU<select name="au">${opt(AUS, auCur)}</select></label>`}
    <label class="ao3-custom ao3-hidden">自定义<input type="text" name="custom" placeholder="${isX ? '比如：十年后的同学会' : '比如：赛博朋克，他是黑客你是警探'}" value="${esc(L.custom || '')}"></label>
  </fieldset>
  <fieldset><legend>Preface</legend>
    <label>视角<select name="pov">${opt(POVS, L.pov || POVS[0])}</select></label>
    <label>篇幅<select name="len">${opt(LENS, L.len || 'm')}</select></label>
    <label>梗 / 要求（可不填）<textarea name="prompt" rows="4" placeholder="想看的情节、指定的场景、台词、雷点……">${esc(arg.prompt || '')}</textarea></label>
  </fieldset>
  <div class="ao3-actions"><button type="button" class="ao3-btn ao3-primary ao3-go">Post（生成）</button></div>
  <p class="ao3-hint">用的是${S().api.mode === 'custom' ? '设置里的自定义 API' : '酒馆当前连接的 API 和你的预设'}。分级 E 能不能写取决于预设和模型。</p>
</div>`);
    const f = n => box.querySelector(`[name="${n}"]`);
    const sel = f(isX ? 'extra' : 'au'); const cust = box.querySelector('.ao3-custom');
    const syncC = () => cust.classList.toggle('ao3-hidden', sel.value !== '自定义'); sel.addEventListener('change', syncC); syncC();
    box.querySelector('.ao3-go').addEventListener('click', async () => {
        if (!rawChar()) { toast('先在酒馆里打开一个角色', 'warning'); return; }
        const custom = f('custom').value.trim();
        const o = { kind, rating: f('rating').value, cat: f('cat').value, pov: f('pov').value, len: f('len').value, prompt: f('prompt').value.trim() };
        if (isX) o.extra = sel.value === '自定义' ? (custom || '番外') : extraName(sel.value); else o.au = sel.value === '自定义' ? (custom || '自由设定') : sel.value;
        Object.assign(S().last, { rating: o.rating, cat: o.cat, pov: o.pov, len: o.len, custom, [isX ? 'extra' : 'au']: sel.value }); saveSettings();
        const w = await run('正在写《' + (isX ? o.extra : o.au) + '》……长篇要一两分钟', () => createWork(o));
        if (!w) return;
        stackV.pop(); go('work', { id: w.id, ch: 0 });
        if (S().autoComments) genComments(w).then(() => { if (isOpen() && view && view.name === 'work' && view.arg.id === w.id) render(true); }).catch(() => { });
    });
    m.appendChild(box);
}

/* ---------- 作品页 ---------- */
function paras(t) { return String(t || '').split(/\n+/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p)}</p>`).join(''); }
function vWork(m, arg) {
    const w = works.find(x => x.id === arg.id); if (!w) { m.innerHTML = '<p class="ao3-empty">作品不存在</p>'; return; }
    const ci = Math.min(arg.ch || 0, w.chapters.length - 1); arg.ch = ci;
    const ch = w.chapters[ci]; const r = ratingOf(w.rating); const multi = w.chapters.length > 1;
    if (!arg.seen) { arg.seen = 1; w.hits += 1; saveWorks(); }
    const kudoNames = (w.comments.map(c => c.n).concat(['Anonymous', 'lilac_rain', '溏心蛋', 'moonbeam', '今天也在嗑'])).filter((v, i, a) => a.indexOf(v) === i).slice(0, 5);
    const cms = w.comments.filter(c => c.ch === ci);
    const box = el(`<div class="ao3-page ao3-work">
  <ul class="ao3-wnav">
    ${multi ? `<li><select class="ao3-chsel">${w.chapters.map((c, i) => `<option value="${i}"${i === ci ? ' selected' : ''}>${i + 1}. ${esc(c.title || 'Chapter ' + (i + 1))}</option>`).join('')}</select></li>` : ''}
    <li><button type="button" class="ao3-btn" data-a="more">续写下一章</button></li>
    <li><button type="button" class="ao3-btn" data-a="redo">重写${multi ? '本章' : ''}</button></li>
    <li><button type="button" class="ao3-btn" data-a="done">${w.done ? '标为连载中' : '标为完结'}</button></li>
    <li><button type="button" class="ao3-btn" data-a="dl">导出 txt</button></li>
    <li><button type="button" class="ao3-btn" data-a="del">删除</button></li>
  </ul>
  <dl class="ao3-meta">
    <dt>Rating:</dt><dd><a class="ao3-tag1" data-t="${esc(r.n)}">${esc(r.n)}</a></dd>
    <dt>Archive Warning:</dt><dd><a class="ao3-tag1" data-t="${esc(w.warn)}">${esc(w.warn)}</a></dd>
    <dt>Category:</dt><dd><a class="ao3-tag1">${esc(w.cat)}</a></dd>
    <dt>Fandom:</dt><dd><a class="ao3-tag1">${esc(w.char)} (Original Character)</a></dd>
    <dt>Relationship:</dt><dd><a class="ao3-tag1">${esc(relTag(w))}</a></dd>
    <dt>Characters:</dt><dd><a class="ao3-tag1">${esc(w.char)}</a> <a class="ao3-tag1">${esc(w.user)}</a></dd>
    <dt>Additional Tags:</dt><dd>${freeTags(w).map(t => `<a class="ao3-tag1" data-t="${esc(t)}">${esc(t)}</a>`).join(' ')}</dd>
    <dt>Language:</dt><dd>中文-普通话 國語</dd>
    <dt>Stats:</dt><dd class="ao3-st">Published: ${fmtDay(w.created)} ${multi ? `Updated: ${fmtDay(w.updated)} ` : ''}Words: ${num(workWords(w))} Chapters: ${w.chapters.length}/${w.done ? w.chapters.length : '?'} Comments: ${w.comments.length} Kudos: ${num(w.kudosN)} Bookmarks: ${num(w.bm)} Hits: ${num(w.hits)}</dd>
  </dl>
  <div class="ao3-preface">
    <h2 class="ao3-title">${esc(w.title)}</h2>
    <h3 class="ao3-byline">${esc(w.author)}</h3>
    ${ci === 0 ? `<div class="ao3-module"><h3>Summary:</h3><blockquote>${paras(w.summary)}</blockquote></div>${w.notes ? `<div class="ao3-module"><h3>Notes:</h3><blockquote>${paras(w.notes)}</blockquote></div>` : ''}` : ''}
  </div>
  ${multi ? `<div class="ao3-chhead"><h3 class="ao3-chtitle">Chapter ${ci + 1}${ch.title ? ': ' + esc(ch.title) : ''}</h3>${ch.notes ? `<div class="ao3-module"><h3>Notes:</h3><blockquote>${paras(ch.notes)}</blockquote></div>` : ''}</div>` : ''}
  <div class="ao3-userstuff">${multi ? '' : '<h3 class="ao3-landmark">Work Text:</h3>'}${paras(ch.text)}</div>
  ${ch.end ? `<div class="ao3-module ao3-endnotes"><h3>Notes:</h3><blockquote>${paras(ch.end)}</blockquote></div>` : ''}
  ${multi ? `<div class="ao3-chnav">${ci > 0 ? '<button type="button" class="ao3-btn" data-go="-1">← Previous Chapter</button>' : ''}${ci < w.chapters.length - 1 ? '<button type="button" class="ao3-btn" data-go="1">Next Chapter →</button>' : ''}</div>` : ''}
  <div class="ao3-feedback">
    <button type="button" class="ao3-btn ao3-kudo${w.kudos ? ' on' : ''}">Kudos ♥</button>
    <button type="button" class="ao3-btn ao3-bmk${w.bookmarked ? ' on' : ''}">${w.bookmarked ? 'Bookmarked' : 'Bookmark'}</button>
    <p class="ao3-kudos">${w.kudos ? `<b>${esc(userName())}</b>, ` : ''}${kudoNames.map(n => `<a>${esc(n)}</a>`).join(', ')} and ${num(Math.max(0, w.kudosN - kudoNames.length - (w.kudos ? 1 : 0)))} more users as well as ${num(Math.round(w.kudosN * 0.4))} guests left kudos on this work!</p>
  </div>
  <div class="ao3-comments">
    <h3 class="ao3-h3">Comments (${cms.length})${multi ? ` · Chapter ${ci + 1}` : ''}</h3>
    <div class="ao3-cform"><textarea rows="3" placeholder="Comment as ${esc(userName())}……作者会回复你"></textarea><div class="ao3-actions"><button type="button" class="ao3-btn ao3-csend">Comment</button><button type="button" class="ao3-btn ao3-cgen">${cms.length ? '再刷一些评论' : '生成读者评论'}</button></div></div>
    <ol class="ao3-clist"></ol>
  </div>
</div>`);
    const ol = box.querySelector('.ao3-clist');
    cms.slice().reverse().forEach(c => {
        const li = el(`<li class="ao3-c${c.mine ? ' mine' : ''}"><h4><b>${esc(c.n)}</b> <span class="ao3-dim">${c.mine ? '(you)' : ''} on Chapter ${ci + 1}</span></h4><blockquote>${paras(c.t)}</blockquote>${c.r ? `<ol class="ao3-thread"><li class="ao3-c ao3-authorc"><h4><b>${esc(w.author)}</b> <span class="ao3-creator">(Creator)</span></h4><blockquote>${paras(c.r)}</blockquote></li></ol>` : ''}</li>`);
        ol.appendChild(li);
    });
    if (!cms.length) ol.appendChild(el('<li class="ao3-empty">还没有评论。</li>'));
    const sel = box.querySelector('.ao3-chsel'); if (sel) sel.addEventListener('change', () => { arg.ch = +sel.value; render(); main().scrollTop = 0; });
    box.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => { arg.ch = ci + +b.dataset.go; render(); main().scrollTop = 0; }));
    box.querySelectorAll('[data-t]').forEach(a => a.addEventListener('click', () => go('list', { tag: a.dataset.t })));
    box.querySelector('.ao3-kudo').addEventListener('click', async () => { if (w.kudos) { toast('You have already left kudos here. :)'); return; } w.kudos = true; w.kudosN += 1; await saveWorks(); render(true); });
    box.querySelector('.ao3-bmk').addEventListener('click', async () => { w.bookmarked = !w.bookmarked; w.bm += w.bookmarked ? 1 : -1; await saveWorks(); render(true); });
    box.querySelector('.ao3-cgen').addEventListener('click', async () => {
        const tmp = { ...w, chapters: w.chapters.slice(0, ci + 1) };
        const ok = await run('读者正在评论……', async () => { await genComments(tmp); w.comments = tmp.comments; await saveWorks(); return true; });
        if (ok) render(true);
    });
    box.querySelector('.ao3-csend').addEventListener('click', async () => {
        const ta = box.querySelector('.ao3-cform textarea'); const t = ta.value.trim(); if (!t) return;
        const c = { id: uid(), ch: ci, n: userName(), t, r: '', mine: true, at: Date.now() };
        w.comments.push(c); await saveWorks();
        const rep = await run('作者正在回复……', () => llm(replyTask(w, t), 600));
        if (rep) { c.r = rep.replace(/^["“「]|["”」]$/g, ''); await saveWorks(); }
        render(true);
    });
    box.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', () => workAction(w, b.dataset.a, ci)));
    m.appendChild(box);
}
async function workAction(w, a, ci) {
    if (a === 'more') {
        const dir = await ask('续写第 ' + (w.chapters.length + 1) + ' 章', '这一章想写什么？留空让作者自己发挥', true);
        if (dir === null) return;
        const ok = await run('正在写第 ' + (w.chapters.length + 1) + ' 章……', async () => { await addChapter(w, dir.trim()); return true; });
        if (ok) { view.arg.ch = w.chapters.length - 1; render(); main().scrollTop = 0; if (S().autoComments) genComments(w).then(() => { if (isOpen() && view.name === 'work' && view.arg.id === w.id) render(true); }).catch(() => { }); }
    } else if (a === 'redo') {
        if (await ask(ci === 0 && w.chapters.length === 1 ? '重写整篇？原文会被替换。' : `重写第 ${ci + 1} 章？这一章的原文和评论会被替换。`) === null) return;
        const ok = await run('正在重写……', async () => { await rewriteChapter(w, ci); return true; });
        if (ok) { render(); main().scrollTop = 0; }
    } else if (a === 'done') { w.done = !w.done; await saveWorks(); render(true); }
    else if (a === 'dl') exportTxt(w);
    else if (a === 'del') {
        if (await ask(`删除《${w.title}》？删除后找不回来。`) === null) return;
        works = works.filter(x => x.id !== w.id); await saveWorks(); stackV = [{ name: 'list', y: 0 }]; render();
    }
}
function exportTxt(w) {
    const r = ratingOf(w.rating);
    const lines = [w.title, 'by ' + w.author, '', `Rating: ${r.n}`, `Archive Warning: ${w.warn}`, `Category: ${w.cat}`, `Relationship: ${relTag(w)}`, `Additional Tags: ${freeTags(w).join(', ')}`, `Words: ${workWords(w)}`, '', 'Summary:', w.summary, ''];
    if (w.notes) lines.push('Notes:', w.notes, '');
    w.chapters.forEach((c, i) => { if (w.chapters.length > 1) lines.push('', `Chapter ${i + 1}${c.title ? ': ' + c.title : ''}`, ''); if (c.notes) lines.push(c.notes, ''); lines.push(c.text); if (c.end) lines.push('', 'Notes:', c.end); });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (w.title || 'ao3').replace(/[\\/:*?"<>|]/g, '_') + '.txt';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* ---------- 设置 ---------- */
function vSettings(m) {
    const s = S();
    const box = el(`<div class="ao3-page ao3-form">
  <h2 class="ao3-h2">Preferences · 设置</h2>
  <fieldset><legend>生成用的 API</legend>
    <label class="ao3-radio"><input type="radio" name="mode" value="st"${s.api.mode === 'st' ? ' checked' : ''}> 酒馆当前的 API（走你的预设、角色卡、世界书和聊天记录）</label>
    <label class="ao3-radio"><input type="radio" name="mode" value="custom"${s.api.mode === 'custom' ? ' checked' : ''}> 自定义 API（OpenAI 兼容，不占酒馆）</label>
    <div class="ao3-cust">
      <label>地址<input type="text" name="url" value="${esc(s.api.url)}" placeholder="https://.../v1"></label>
      <label>Key<input type="password" name="key" value="${esc(s.api.key)}"></label>
      <label>模型<span class="ao3-row"><select name="model">${(s.api.models.length ? s.api.models : [s.api.model].filter(Boolean)).map(x => `<option${x === s.api.model ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select><button type="button" class="ao3-btn ao3-fm">拉取模型</button></span></label>
      <label>温度<input type="number" name="temp" min="0" max="2" step="0.1" value="${s.api.temp}"></label>
      <label>带上最近几条聊天<input type="number" name="nh" min="0" max="60" value="${s.nHistory}"></label>
    </div>
  </fieldset>
  <fieldset><legend>其他</legend>
    <label>固定笔名（留空让每篇自己起）<input type="text" name="pen" value="${esc(s.pen)}"></label>
    <label class="ao3-radio"><input type="checkbox" name="ac"${s.autoComments ? ' checked' : ''}> 写完自动生成读者评论（多用一次 API）</label>
  </fieldset>
  <p class="ao3-hint">作品存在这台设备的浏览器里，每个角色分开。v${VERSION}</p>
</div>`);
    const f = n => box.querySelector(`[name="${n}"]`);
    const sync = () => { box.querySelector('.ao3-cust').classList.toggle('ao3-off', s.api.mode !== 'custom'); };
    box.querySelectorAll('[name="mode"]').forEach(r => r.addEventListener('change', () => { s.api.mode = r.value; sync(); saveSettings(); }));
    ['url', 'key', 'pen'].forEach(n => f(n).addEventListener('change', () => { if (n === 'pen') s.pen = f(n).value.trim(); else s.api[n] = f(n).value.trim(); saveSettings(); }));
    f('model').addEventListener('change', () => { s.api.model = f('model').value; saveSettings(); });
    f('temp').addEventListener('change', () => { s.api.temp = Math.max(0, Math.min(2, +f('temp').value || 1)); saveSettings(); });
    f('nh').addEventListener('change', () => { s.nHistory = Math.max(0, Math.min(60, Math.round(+f('nh').value || 0))); saveSettings(); });
    f('ac').addEventListener('change', () => { s.autoComments = f('ac').checked; saveSettings(); });
    box.querySelector('.ao3-fm').addEventListener('click', async () => {
        try { const list = await fetchModels(f('url').value, f('key').value); if (!list.length) throw new Error('没有模型'); s.api.models = list; if (!list.includes(s.api.model)) s.api.model = list[0]; saveSettings(); render(true); toast('拉到 ' + list.length + ' 个模型', 'success'); }
        catch (e) { toast('拉取失败：' + e.message, 'error'); }
    });
    sync();
    m.appendChild(box);
}

/* ================= 入口 ================= */
function addWandItem() {
    if (document.getElementById('ao3-wand')) return;
    const menu = document.getElementById('extensionsMenu'); if (!menu) return;
    const it = el(`<div id="ao3-wand" class="list-group-item flex-container flexGap5 interactable" tabindex="0" title="${NAME}"><div class="fa-solid fa-book-open extensionsMenuExtensionButton"></div><span>${NAME}</span></div>`);
    it.addEventListener('click', () => { try { menu.style.display = 'none'; } catch (e) { /* ignore */ } open(); });
    menu.appendChild(it);
}
function addSettingsPanel() {
    if (document.getElementById('ao3-settings')) return;
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings'); if (!host) return;
    const box = el(`<div id="ao3-settings" class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>${NAME}</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><p style="margin:6px 0">仿 AO3 的同人文库：用当前角色和你的人设写同人文、剧情番外，能续写章节、看评论。也可以从输入框左边的魔杖菜单打开。</p><div class="menu_button ao3-st-open" style="display:inline-flex">打开 AO3</div></div></div>`);
    box.querySelector('.ao3-st-open').addEventListener('click', () => open());
    host.appendChild(box);
}
function onChatChanged() { if (isOpen() && charKey() !== worksKey) { loadWorks().then(() => { stackV = [{ name: 'list', y: 0 }]; render(); }); } }
function init() {
    S();
    const ui = () => { addWandItem(); addSettingsPanel(); };
    ui();
    let tries = 0;
    const t = setInterval(() => { ui(); if ((document.getElementById('ao3-wand') && document.getElementById('ao3-settings')) || ++tries > 30) clearInterval(t); }, 1000);
    try {
        const { eventSource, eventTypes: E } = ctx();
        if (eventSource && E) { if (E.APP_READY) eventSource.on(E.APP_READY, ui); if (E.CHAT_CHANGED) eventSource.on(E.CHAT_CHANGED, onChatChanged); }
    } catch (e) { /* ignore */ }
    window.AO3Fic = { open, close, version: VERSION };
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
