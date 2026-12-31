// AO3 同人 · SillyTavern 扩展
// 仿 AO3（Archive of Our Own）整站：用角色卡和你的人设写同人文；番外生成器直接贴指令生成番外。
(function () {
'use strict';

const VERSION = '2.0.0';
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
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDay = ts => { const d = new Date(ts); return `${d.getFullYear()}-${z2(d.getMonth() + 1)}-${z2(d.getDate())}`; };
const fmtLong = ts => { const d = new Date(ts); return `${z2(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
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
    if (typeof s.pen !== 'string') s.pen = '';
    if (typeof s.autoComments !== 'boolean') s.autoComments = true;
    if (!Number.isFinite(s.nHistory)) s.nHistory = 20;
    if (s.skin !== 'reversi') s.skin = 'default';
    return s;
}
const saveSettings = () => { try { ctx().saveSettingsDebounced(); } catch (e) { /* ignore */ } };

/* ================= 存储（IndexedDB） ================= */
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
let templates = [];
let loaded = false;
async function loadAll() {
    if (loaded) return;
    const v = await dbGet('works2');
    works = Array.isArray(v) ? v : [];
    if (!Array.isArray(v)) { // 从 1.0 的按角色存储迁移
        const lf = LF();
        try {
            const keys = lf ? await lf.keys() : [];
            for (const k of keys) if (k.startsWith('ao3::works::')) { const a = await lf.getItem(k); if (Array.isArray(a)) a.forEach(w => { w.ck = w.ck || k.slice(12); works.push(w); }); }
        } catch (e) { /* ignore */ }
        await dbSet('works2', works);
    }
    const t = await dbGet('templates');
    templates = Array.isArray(t) ? t : [];
    loaded = true;
}
const saveWorks = () => dbSet('works2', works);
const saveTemplates = () => dbSet('templates', templates);

/* ================= 角色 / 人设 ================= */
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
const curCk = () => { const ch = rawChar(); return ch ? ch.avatar : ''; };
function allChars() { const c = ctx(); return (Array.isArray(c.characters) ? c.characters : []).filter(x => x && x.name).map(x => ({ key: x.avatar, name: x.name, ch: x })); }
function charByKey(k) { return allChars().find(x => x.key === k) || null; }
function curUserName() { return ctx().name1 || 'User'; }
function allPersonas() {
    const p = ctx().powerUserSettings || {};
    const names = p.personas || {}; const descs = p.persona_descriptions || {};
    const out = Object.keys(names).map(k => ({ key: k, name: names[k], desc: (descs[k] && descs[k].description) || '' }));
    if (!out.some(x => x.name === curUserName())) out.unshift({ key: '', name: curUserName(), desc: p.persona_description || '' });
    return out;
}
function personaByKey(k) { const all = allPersonas(); return all.find(x => x.key === k) || all.find(x => x.name === curUserName()) || all[0]; }
function avatarUrl(k) { return k && k !== 'none' ? `/thumbnail?type=avatar&file=${encodeURIComponent(k)}` : ''; }
function stPlain(raw) {
    return String(raw || '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/```[\w-]*/g, '\n')
        .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
// 这次写作的两位主角
function whoOf(ck, uk) {
    const c = charByKey(ck) || (rawChar() ? { key: rawChar().avatar, name: rawChar().name, ch: rawChar() } : null);
    const p = personaByKey(uk);
    const cn = c ? c.name : 'TA', un = p ? p.name : curUserName();
    const subst = t => String(t || '').replace(/\{\{char\}\}/gi, cn).replace(/\{\{user\}\}/gi, un);
    const ch = c ? c.ch : null; const d = (ch && ch.data) || {};
    const book = (d.character_book && Array.isArray(d.character_book.entries)) ? d.character_book.entries.filter(e => e && e.enabled !== false && e.content && e.constant).map(e => subst(e.content)) : [];
    return {
        ck: c ? c.key : '', uk: p ? p.key : '', cn, un, subst,
        sameChar: !!(c && c.key === curCk()), samePersona: !!(p && p.name === curUserName()),
        card: [
            `【${cn}的人设】\n${clip(subst(ch ? (ch.description || d.description) : ''), 5000) || '（无）'}`,
            (ch && (ch.personality || d.personality)) ? `性格：${clip(subst(ch.personality || d.personality), 800)}` : '',
            (ch && (ch.scenario || d.scenario)) ? `情境：${clip(subst(ch.scenario || d.scenario), 800)}` : '',
            book.length ? `【${cn}的世界设定】\n${clip(book.join('\n'), 3000)}` : '',
        ].filter(Boolean).join('\n'),
        persona: `【${un}（用户）的人设】\n${clip(subst(p ? p.desc : ''), 1500) || '（无详细设定）'}`,
    };
}
function chatBlock(who) {
    if (!who.sameChar) return '';
    const msgs = (Array.isArray(ctx().chat) ? ctx().chat : []).filter(m => m && !m.is_system && m.mes).slice(-S().nHistory)
        .map(m => `${m.is_user ? who.un : who.cn}：${clip(stPlain(m.mes).replace(/\n/g, ' '), 600)}`);
    return msgs.length ? `【目前的主线剧情（最后一条是最新）】\n${msgs.join('\n')}` : '';
}
// 酒馆 API 模式下：酒馆自己会带上当前聊天的角色卡、人设、世界书和聊天记录；选的不是当前聊天的角色/人设时，在这里补上资料
function preamble(who) {
    if (S().api.mode === 'custom') return '';
    const parts = [];
    if (!who.sameChar) parts.push(`【注意：这次写作的角色是「${who.cn}」，不是上面聊天里的角色。上面的聊天记录和角色设定全部不要参考，以下面的资料为准。】\n${who.card}`);
    if (!who.samePersona) parts.push(`【注意：这次写作的用户人设是「${who.un}」，以下面的资料为准。】\n${who.persona}`);
    return parts.join('\n\n');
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
let busy = null;
async function quietly(fn) {
    const t = window.toastr; let saved = null;
    if (t) { saved = { error: t.error, warning: t.warning }; t.error = () => null; t.warning = () => null; }
    try { return await fn(); } finally { if (t && saved) { t.error = saved.error; t.warning = saved.warning; } }
}
async function llm(task, maxTokens, who) {
    const pre = who ? preamble(who) : '';
    if (pre) task = pre + '\n\n' + task;
    if (typeof window.__ao3Mock === 'function') return cleanAI(await window.__ao3Mock(task));
    const s = S();
    if (s.api.mode === 'custom') {
        if (!s.api.url || !s.api.model) throw new Error('自定义 API 还没填好（Preferences 里填地址和模型）');
        const ac = new AbortController(); busy = { abort: () => ac.abort() };
        const sys = who ? `你是一位同人写手，为下面这对角色写作品。\n\n${who.card}\n\n${who.persona}\n\n${chatBlock(who)}` : '你是一位同人写手。';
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
const POVS = ['第三人称', '第一人称（角色）', '第二人称（你）'];
const WORDS = [2000, 3000, 4000, 5000, 6000, 8000, 10000, 15000];
const ratingOf = k => RATINGS.find(r => r.k === k) || RATINGS[4];
const tokFor = w => Math.min(32000, Math.max(3000, Math.round(w * 1.9)));
const PENS = ['rainyday_writer', '今天也在嗑', 'moth_to_flame', '无糖可乐', 'lilac_and_ink', '半夜不睡觉', 'velvet_noir', '月亮邮差', 'saltwater_heart', '咸鱼翻身失败'];
const BUILTIN_TPL = [{
    id: 'b1', builtin: true, name: '如果我们第一次见面',
    text: `暂停当前主线剧情，为我生成一个独立番外，不计入正文，不生成状态栏。
【番外主题：如果我们第一次见面】
【剧情设定】
某天，{{user}} 和 {{char}} 在闲聊时，突然谈起一个有趣的假设：如果两个人当初并没有按照现实中的经历认识，而是在另一个普通的场合第一次遇见彼此，会发生什么？
这只是一次关于假设的聊天，不会改变现有主线，也不会覆盖双方已经发生过的经历。
两个人开始根据各自的性格讨论不同的初遇情境，争论谁会先注意到谁，谁会先开口，以及第一次见面时可能会对对方产生什么印象。
【剧情扩写要求】
1. 以现实中的一次日常聊天作为开场，让这个假设自然出现。
2. 明确这只是独立番外中的假设，不得修改正文中真实的相识经历。
3. 根据双方现有人设，设计几个合理的初遇场景，可以是普通的公共场所、共同活动或其他符合背景的环境。
4. 每个场景都应有具体的行为和对话，不能只是简单描述两个人会如何认识。
5. {{user}} 和 {{char}} 都应当主动参与假设讨论，可以提出不同观点、反驳对方或临时改变想法。
6. 不得为了浪漫效果而强行安排一见钟情，也不得将人物写成与现有人设完全不同的类型。
7. 允许两个人围绕谁会先注意到谁、谁更容易留下印象等问题展开轻松的争论，但不能重复同一种对话。
8. 讨论结束后，应自然回到现实中的相处，通过具体互动收束番外，不得改变既有主线。
【文风要求】
轻松、甜蜜、诙谐，注重人物之间的想象力和自然对话。
充分展现双方对彼此性格的了解，以及他们对不同情境的判断。
禁止强行煽情、套路化的一见钟情和机械式情话。
【篇幅要求】
全文不得少于{{words}}字。
充分扩展假设的提出、多个场景的讨论及后续互动，不得中途截断。
【输出要求】
直接输出完整番外正文，不生成状态栏、剧情大纲、分析过程或额外说明。严格遵循现有人设，番外独立于正文主线，结束后恢复原有主线状态。`,
}];
const allTemplates = () => BUILTIN_TPL.concat(templates);

/* ================= 提示词 ================= */
const FMT_WORK = `严格按下面的格式输出，每个【】标记单独占一行，不要输出任何其他内容（不要思考过程、状态栏、小剧场、总结）：
【标题】作品标题
【警告】从这几项里选一个原样写：No Archive Warnings Apply / Creator Chose Not To Use Archive Warnings / Graphic Depictions Of Violence / Major Character Death
【标签】6 到 10 个 AO3 风格的附加标签（Additional Tags），用「、」分隔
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
function ficTask(o, who) {
    const rel = o.cat === 'Gen' ? `${who.cn} & ${who.un}（非恋爱向）` : `${who.cn}/${who.un}`;
    return [
        `[暂停角色扮演。以下是一个写作任务，不是剧情的下一条回复。]\n你是 AO3（Archive of Our Own）上一位很受欢迎的同人写手。以「${who.cn}」和「${who.un}」为主角写一篇同人文。${who.un}也是主角，可以正常描写${who.un}的言行和心理。`,
        `这是一篇独立的同人文，只借用两人的人设和性格，不延续主线剧情，也不受主线剧情的时间、地点限制。设定：${o.au}。`,
        `分级：${ratingOf(o.rating).n}（${ratingOf(o.rating).cn}）。关系：${rel}。分类：${o.cat}。视角：${o.pov}。`,
        `篇幅：正文不少于 ${o.words} 字，写完整，有开头有结尾，不要写成大纲，不要中途截断。`,
        o.prompt ? `梗 / 要求：${who.subst(o.prompt)}` : '',
        `文风像真正的同人文：细节具体、人物不 OOC、对话自然，不要说教，不要总结升华。全部用中文。`,
        FMT_WORK,
    ].filter(Boolean).join('\n\n');
}
function promptTask(text, words, who) {
    let t = who.subst(text).replace(/\{\{words\}\}/g, String(words));
    t += `\n\n【字数】以此为准：全文不少于 ${words} 字，写完整，不要中途截断。\n【输出】直接输出番外正文，不要标题行以外的任何说明，不要状态栏、大纲、分析过程。全部用中文。`;
    return t;
}
function chapterTask(w, dir, who) {
    const prevCh = w.chapters.slice(0, -1).map((c, i) => `第${i + 1}章${c.title ? '《' + c.title + '》' : ''}：${clip(c.text, 300)}`).join('\n');
    const last = w.chapters[w.chapters.length - 1];
    return [
        `[暂停角色扮演。以下是一个写作任务，不是剧情的下一条回复。]\n你是同人写手，正在连载《${w.title}》（主角${who.cn}和${who.un}，${w.kind === 'prompt' ? '独立番外' : w.au}，分级 ${ratingOf(w.rating).n}）。`,
        w.kind === 'prompt' ? `这篇番外最初的要求：\n${clip(who.subst(w.prompt || ''), 1500)}` : `简介：${w.summary}\n标签：${(w.tags || []).join('、')}`,
        prevCh ? `前面章节梗概：\n${prevCh}` : '',
        `上一章（第${w.chapters.length}章）的结尾：\n${last.text.slice(-2500)}`,
        `现在写第${w.chapters.length + 1}章，紧接上一章，不少于 ${w.words || 4000} 字。${dir ? '这一章的走向：' + who.subst(dir) : ''}`,
        FMT_CHAPTER,
    ].filter(Boolean).join('\n\n');
}
function commentsTask(w, ci) {
    const ch = w.chapters[ci];
    return `[暂停角色扮演。以下是一个写作任务。]\n下面是 AO3 上同人文《${w.title}》（作者 ${w.author}，${(w.tags || []).slice(0, 5).join('、')}）的第${ci + 1}章节选：\n${clip(ch.text, 1800)}\n\n写 6 条这一章下面的读者评论，像真实的 AO3 评论区：有尖叫的、有认真分析的、有催更的、有中英混杂的，读者昵称像真实 AO3 用户名。其中 2 到 3 条带作者「${w.author}」的回复。\n只输出 JSON 数组，不要其他文字：[{"n":"读者昵称","t":"评论内容","r":"作者回复，没有就写空字符串"}]`;
}
function replyTask(w, text) {
    return `[暂停角色扮演。以下是一个写作任务。]\n你是 AO3 同人写手「${w.author}」，作品《${w.title}》（${(w.tags || []).slice(0, 5).join('、')}）。读者在评论区留言：\n「${text}」\n用作者的口吻回复这条评论，一到三句，自然、有点话痨，只输出回复内容本身。`;
}
function parseMarked(t) {
    t = String(t || '').replace(/\r/g, '');
    const keys = ['标题', '笔名', '警告', '标签', '简介', '作者的话', '章节标题', '正文', '文末'];
    const re = new RegExp('[【\\[]\\s*(' + keys.join('|') + ')\\s*[】\\]]\\s*[:：]?', 'g');
    const marks = []; let m;
    while ((m = re.exec(t))) marks.push({ k: m[1], i: m.index, e: re.lastIndex });
    const out = {};
    marks.forEach((mk, j) => { const end = j + 1 < marks.length ? marks[j + 1].i : t.length; const v = t.slice(mk.e, end).trim(); if (!(mk.k in out) || (mk.k === '正文' && v.length > out[mk.k].length)) out[mk.k] = v; });
    if (!out['正文']) out['正文'] = marks.length ? t.slice(marks[marks.length - 1].e).trim() : t.trim();
    out['正文'] = out['正文'].replace(/\n{3,}/g, '\n\n').trim();
    return out;
}
const wordCount = t => { t = String(t || ''); const cjk = (t.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length; const en = (t.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, ' ').match(/[A-Za-z0-9']+/g) || []).length; return cjk + en; };
const workWords = w => w.chapters.reduce((a, c) => a + wordCount(c.text), 0);
const tagsOf = s => String(s || '').split(/[、,，;；\n#]+/).map(x => x.trim().replace(/^[-*·\s]+/, '')).filter(Boolean).slice(0, 14);
const cleanTitle = s => clip(String(s || '').replace(/^[《「"]|[》」"]$/g, ''), 60);
// 番外：从指令里取主题当标题、取设定当简介
function themeOf(text) { const m = String(text).match(/【\s*番外主题\s*[:：]\s*([^】]+)】/) || String(text).match(/番外主题\s*[:：]\s*(.+)/); return m ? m[1].trim() : ''; }
function settingOf(text) { const m = String(text).match(/【\s*剧情设定\s*】\s*([\s\S]*?)(?=【|$)/); return m ? clip(m[1].replace(/\s+/g, ' '), 160) : clip(String(text).replace(/\s+/g, ' '), 120); }
// 番外正文开头如果有标题行就拿出来
function splitTitle(t) {
    const lines = String(t).split('\n'); const f = (lines[0] || '').trim();
    const m = f.match(/^(?:【\s*(?:标题|番外)\s*[:：]?\s*([^】]*)】|#+\s*(.+)|《(.+)》)$/);
    if (m && f.length < 40) return { title: (m[1] || m[2] || m[3] || '').trim(), text: lines.slice(1).join('\n').trim() };
    return { title: '', text: String(t).trim() };
}

/* ================= 生成 ================= */
function newWork(base, who) {
    return Object.assign({
        id: uid(), comments: [], kudos: false, bookmarked: false, hits: 0, kudosN: 0, bm: 0,
        ck: who.ck, uk: who.uk, char: who.cn, user: who.un, author: S().pen || PENS[rnd(0, PENS.length - 1)],
        created: Date.now(), updated: Date.now(), done: false,
    }, base);
}
async function createFic(o) {
    const who = whoOf(o.ck, o.uk);
    const raw = await llm(ficTask(o, who), tokFor(o.words), who);
    const p = parseMarked(raw);
    if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了。换个预设/模型或改一下要求再试');
    const w = newWork({
        kind: 'fic', au: o.au, rating: o.rating, cat: o.cat, pov: o.pov, words: o.words, prompt: o.prompt,
        title: cleanTitle(p['标题'] || '无题'),
        warn: WARNS.find(x => (p['警告'] || '').toLowerCase().includes(x.toLowerCase().slice(0, 14))) || WARNS[0],
        tags: tagsOf(p['标签']), summary: p['简介'] || '', notes: p['作者的话'] || '',
        chapters: [{ title: '', text: p['正文'], end: p['文末'] || '', at: Date.now() }],
    }, who);
    bumpStats(w, true); works.unshift(w); await saveWorks();
    return w;
}
async function createPrompt(o) {
    const who = whoOf(o.ck, o.uk);
    const raw = await llm(promptTask(o.text, o.words, who), tokFor(o.words), who);
    const sp = splitTitle(raw);
    if (wordCount(sp.text) < 80) throw new Error('生成的内容太短，可能被拒了。换个预设/模型或改一下指令再试');
    const theme = themeOf(o.text);
    const w = newWork({
        kind: 'prompt', rating: o.rating, cat: o.cat, words: o.words, prompt: o.text, tplName: o.tplName || '',
        title: cleanTitle(o.title || sp.title || (theme ? '番外·' + theme : '番外')),
        warn: WARNS[0], tags: ['番外', '独立番外', theme].filter(Boolean),
        summary: settingOf(who.subst(o.text)), notes: '',
        chapters: [{ title: '', text: sp.text, end: '', at: Date.now() }],
    }, who);
    bumpStats(w, true); works.unshift(w); await saveWorks();
    return w;
}
function bumpStats(w, first) {
    const base = Math.max(1, Math.round(workWords(w) / 400));
    w.hits += rnd(300, 900) * base * (first ? 2 : 1);
    w.kudosN += Math.round(w.hits * (0.06 + Math.random() * 0.06) / (first ? 1 : 2));
    w.bm += Math.round(w.kudosN * (0.08 + Math.random() * 0.1) / (first ? 1 : 2));
}
async function addChapter(w, dir) {
    const who = whoOf(w.ck, w.uk);
    const p = parseMarked(await llm(chapterTask(w, dir, who), tokFor(w.words || 4000), who));
    if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了，再试一次');
    w.chapters.push({ title: clip(p['章节标题'] || '', 60), notes: p['作者的话'] || '', text: p['正文'], end: p['文末'] || '', at: Date.now() });
    w.updated = Date.now(); bumpStats(w, false); await saveWorks();
}
async function rewriteChapter(w, idx) {
    const who = whoOf(w.ck, w.uk);
    if (idx === 0) {
        if (w.kind === 'prompt') {
            const sp = splitTitle(await llm(promptTask(w.prompt, w.words, who), tokFor(w.words), who));
            if (wordCount(sp.text) < 80) throw new Error('生成的内容太短，可能被拒了，再试一次');
            w.chapters[0] = { title: '', text: sp.text, end: '', at: Date.now() };
        } else {
            const p = parseMarked(await llm(ficTask(w, who), tokFor(w.words || 4000), who));
            if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了，再试一次');
            w.chapters[0] = { title: '', text: p['正文'], end: p['文末'] || '', at: Date.now() };
            if (p['标题']) w.title = cleanTitle(p['标题']);
            if (p['简介']) w.summary = p['简介'];
            if (p['标签']) w.tags = tagsOf(p['标签']);
            if (p['作者的话']) w.notes = p['作者的话'];
        }
    } else {
        const tmp = { ...w, chapters: w.chapters.slice(0, idx) };
        const p = parseMarked(await llm(chapterTask(tmp, '', who), tokFor(w.words || 4000), who));
        if (wordCount(p['正文']) < 80) throw new Error('生成的内容太短，可能被拒了，再试一次');
        w.chapters[idx] = { title: clip(p['章节标题'] || '', 60), notes: p['作者的话'] || '', text: p['正文'], end: p['文末'] || '', at: Date.now() };
    }
    w.comments = w.comments.filter(c => c.ch !== idx);
    w.updated = Date.now(); await saveWorks();
}
async function genComments(w, ci) {
    let j = parseJSON(await llm(commentsTask(w, ci), 2000));
    if (!Array.isArray(j)) j = parseJSON(await llm(commentsTask(w, ci) + '\n\n只输出 JSON。', 2000));
    if (!Array.isArray(j)) throw new Error('评论生成格式不对，再试一次');
    const base = Date.now();
    j.slice(0, 8).forEach((c, i) => { if (c && (c.t || c.text)) w.comments.push({ id: uid(), ch: ci, n: clip(c.n || c.name || 'guest', 30), t: String(c.t || c.text), r: String(c.r || c.reply || ''), at: base + i }); });
    await saveWorks();
}
function autoComments(w, ci) {
    if (!S().autoComments) return;
    genComments(w, ci).then(() => { if (isOpen() && cur() && cur().name === 'work' && cur().arg.id === w.id) render(true); }).catch(() => { });
}

/* ================= 外壳 / 路由 ================= */
let root = null, stackV = [], histArmed = false;
const cur = () => stackV[stackV.length - 1];
const PAGES = {};
function mount() {
    if (root) return;
    root = el(`<div id="ao3-root" class="ao3-hidden" role="dialog" aria-label="${NAME}">
  <div class="ao3-scroll">
    <header class="ao3-header">
      <div class="ao3-top">
        <a class="ao3-brand" data-go="home"><span class="ao3-logo">AO3</span><span class="ao3-sitename">Archive of Our Own <sup>beta</sup></span></a>
        <button type="button" class="ao3-x" aria-label="关闭">×</button>
      </div>
      <ul class="ao3-usernav">
        <li><a data-go="dashboard" class="ao3-hi"></a></li>
        <li class="ao3-dd"><a class="ao3-ddt">Post ▾</a><ul class="ao3-menu"><li><a data-go="new">New Work · 同人文</a></li><li><a data-go="prompt">番外生成</a></li><li><a data-go="dashboard" data-arg='{"tab":"templates"}'>Prompt Templates · 番外模板</a></li></ul></li>
        <li><a data-go="logout">Log Out</a></li>
      </ul>
      <nav class="ao3-pnav">
        <ul>
          <li class="ao3-dd"><a class="ao3-ddt">Fandoms ▾</a><ul class="ao3-menu"><li><a data-go="fandoms">All Fandoms</a></li><li><a data-go="works" data-arg='{"ck":"@cur"}'>当前角色</a></li></ul></li>
          <li class="ao3-dd"><a class="ao3-ddt">Browse ▾</a><ul class="ao3-menu"><li><a data-go="works">Works</a></li><li><a data-go="works" data-arg='{"bm":1}'>Bookmarks</a></li><li><a data-go="tags">Tags</a></li></ul></li>
          <li class="ao3-dd"><a class="ao3-ddt">Search ▾</a><ul class="ao3-menu"><li><a data-go="search">Works</a></li></ul></li>
          <li class="ao3-dd"><a class="ao3-ddt">About ▾</a><ul class="ao3-menu"><li><a data-go="about" data-arg='{"k":"about"}'>About Us</a></li><li><a data-go="about" data-arg='{"k":"news"}'>News</a></li><li><a data-go="about" data-arg='{"k":"faq"}'>FAQ · 使用说明</a></li></ul></li>
        </ul>
        <form class="ao3-qsearch"><input type="search" placeholder="Search" aria-label="Work Search"><button type="submit" class="ao3-gobtn">Search</button></form>
      </nav>
    </header>
    <main class="ao3-main"></main>
    <footer class="ao3-footer">
      <ul class="ao3-fcols">
        <li><h4>Customize</h4><ul><li><a data-skin="default">Default</a></li><li><a data-skin="reversi">Reversi</a></li></ul></li>
        <li><h4>About the Archive</h4><ul><li><a data-go="about" data-arg='{"k":"sitemap"}'>Site Map</a></li><li><a data-go="about" data-arg='{"k":"diversity"}'>Diversity Statement</a></li><li><a data-go="about" data-arg='{"k":"tos"}'>Terms of Service</a></li><li><a data-go="about" data-arg='{"k":"content"}'>Content Policy</a></li><li><a data-go="about" data-arg='{"k":"privacy"}'>Privacy Policy</a></li><li><a data-go="about" data-arg='{"k":"dmca"}'>DMCA Policy</a></li></ul></li>
        <li><h4>Contact Us</h4><ul><li><a data-go="about" data-arg='{"k":"abuse"}'>Policy Questions &amp; Abuse Reports</a></li><li><a data-go="about" data-arg='{"k":"support"}'>Technical Support &amp; Feedback</a></li></ul></li>
        <li><h4>Development</h4><ul><li><a data-go="about" data-arg='{"k":"release"}'>otwarchive v0.9.${VERSION.replace(/\./g, '')}</a></li><li><a data-go="about" data-arg='{"k":"known"}'>Known Issues</a></li><li><a data-go="about" data-arg='{"k":"gpl"}'>GPL</a> by the <a data-go="about" data-arg='{"k":"otw"}'>OTW</a></li></ul></li>
      </ul>
    </footer>
  </div>
  <div class="ao3-busy ao3-hidden"><div class="ao3-busy-box"><div class="ao3-spin"></div><div class="ao3-busy-t">正在写……</div><div class="ao3-busy-s">0 秒</div><button type="button" class="ao3-btn ao3-stop">停止</button></div></div>
</div>`);
    document.body.appendChild(root);
    ['click', 'mousedown', 'touchstart', 'pointerdown', 'keydown', 'wheel', 'input', 'change', 'submit'].forEach(t => root.addEventListener(t, e => e.stopPropagation()));
    root.querySelector('.ao3-x').addEventListener('click', close);
    root.querySelector('.ao3-stop').addEventListener('click', () => { if (busy) busy.abort(); });
    root.addEventListener('keydown', e => { if (e.key === 'Escape') back(); });
    // 所有 data-go 链接：打开新页面
    root.addEventListener('click', e => {
        const dd = e.target.closest('.ao3-ddt');
        root.querySelectorAll('.ao3-dd.open').forEach(x => { if (!dd || x !== dd.parentElement) x.classList.remove('open'); });
        if (dd) { dd.parentElement.classList.toggle('open'); return; }
        const sk = e.target.closest('[data-skin]');
        if (sk) { S().skin = sk.dataset.skin; saveSettings(); applySkin(); return; }
        const a = e.target.closest('[data-go]'); if (!a) return;
        e.preventDefault();
        let arg = {}; try { arg = a.dataset.arg ? JSON.parse(a.dataset.arg) : {}; } catch (er) { arg = {}; }
        if (arg.ck === '@cur') arg.ck = curCk();
        if (a.dataset.go === 'logout') { close(); return; }
        go(a.dataset.go, arg);
    });
    root.querySelector('.ao3-qsearch').addEventListener('submit', e => { e.preventDefault(); const q = root.querySelector('.ao3-qsearch input').value.trim(); go('works', { q }); });
}
function applySkin() { if (root) root.classList.toggle('ao3-reversi', S().skin === 'reversi'); }
const scroller = () => root.querySelector('.ao3-scroll');
const isOpen = () => root && !root.classList.contains('ao3-hidden');
async function open(page, arg) {
    mount(); applySkin();
    await loadAll();
    root.classList.remove('ao3-hidden');
    document.documentElement.classList.add('ao3-lock');
    if (page) { stackV = []; go(page, arg || {}); }
    else if (!stackV.length) go('home', {}); else render(true);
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
    if (stackV.length > 1) { stackV.pop(); render(true); try { history.pushState({ ao3: 1 }, ''); histArmed = true; } catch (e) { /* ignore */ } }
    else { root.classList.add('ao3-hidden'); document.documentElement.classList.remove('ao3-lock'); }
});
function go(name, arg) {
    const c = cur(); if (c && root) c.y = scroller().scrollTop;
    stackV.push({ name, arg: arg || {}, y: 0 });
    if (stackV.length > 40) stackV.splice(1, stackV.length - 40);
    render(false);
}
function replace(name, arg) { stackV.pop(); stackV.push({ name, arg: arg || {}, y: 0 }); render(false); }
function back() { if (stackV.length > 1) { stackV.pop(); render(true); } else close(); }
function render(restore) {
    const v = cur(); if (!v) return;
    root.querySelectorAll('.ao3-dd.open').forEach(x => x.classList.remove('open'));
    root.querySelector('.ao3-hi').textContent = `Hi, ${curUserName()}!`;
    const m = root.querySelector('.ao3-main'); m.innerHTML = '';
    const box = el('<div class="ao3-page"></div>'); m.appendChild(box);
    try { (PAGES[v.name] || PAGES.home)(box, v.arg); } catch (e) { console.error('[AO3]', e); box.innerHTML = `<p class="ao3-error">页面出错：${esc(e.message)}</p>`; }
    scroller().scrollTop = restore ? (v.y || 0) : 0;
}
async function run(label, fn) {
    const b = root.querySelector('.ao3-busy'); const s = b.querySelector('.ao3-busy-s');
    b.querySelector('.ao3-busy-t').textContent = label; b.classList.remove('ao3-hidden');
    const t0 = Date.now(); const tm = setInterval(() => { s.textContent = Math.round((Date.now() - t0) / 1000) + ' 秒'; }, 500); s.textContent = '0 秒';
    try { return await fn(); }
    catch (e) { const msg = e && e.name === 'AbortError' ? '已停止' : (e && e.message) || String(e); toast(msg, 'error'); return null; }
    finally { clearInterval(tm); b.classList.add('ao3-hidden'); busy = null; }
}
const crumbs = list => `<p class="ao3-crumbs">${list.map(([t, g, a]) => g ? `<a data-go="${g}"${a ? ` data-arg='${esc(JSON.stringify(a))}'` : ''}>${esc(t)}</a>` : esc(t)).join(' <span>›</span> ')}</p>`;
const flash = t => `<div class="ao3-flash">${t}</div>`;

/* ================= 组件 ================= */
function squares(w) {
    const r = ratingOf(w.rating);
    const wn = w.warn === WARNS[0] ? 'none' : w.warn === WARNS[1] ? 'choose' : 'yes';
    const cat = String(w.cat || 'Gen').replace('/', '');
    const done = w.done ? 'done' : 'wip';
    return `<ul class="ao3-req"><li class="ao3-sq r-${r.k}" title="${esc(r.n)}">${r.k === 'N' ? '' : r.k}</li><li class="ao3-sq w-${wn}" title="${esc(w.warn)}">${wn === 'yes' ? '!' : wn === 'choose' ? '?' : ''}</li><li class="ao3-sq c-${esc(cat)}" title="${esc(w.cat)}"></li><li class="ao3-sq s-${done}" title="${done === 'done' ? 'Complete Work' : 'Work in Progress'}"></li></ul>`;
}
const relTag = w => w.cat === 'Gen' ? `${w.char} & ${w.user}` : `${w.char}/${w.user}`;
const freeTags = w => [w.kind === 'prompt' ? '' : w.au, ...(w.tags || [])].filter((x, i, a) => x && a.indexOf(x) === i);
const fandomOf = w => `${w.char} (Original Character)`;
const ck2arg = ck => esc(JSON.stringify({ ck }));
function blurb(w) {
    const r = ratingOf(w.rating);
    const ta = t => esc(JSON.stringify({ tag: t }));
    return `<li class="ao3-blurb">
  <div class="ao3-bhead">${squares(w)}<h4 class="ao3-btitle"><a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id }))}'>${esc(w.title)}</a> by <a data-go="dashboard" class="ao3-au">${esc(w.author)}</a></h4><h5 class="ao3-fandoms"><span class="ao3-lbl">Fandoms:</span> <a data-go="works" data-arg='${ck2arg(w.ck)}'>${esc(fandomOf(w))}</a></h5><p class="ao3-date">${fmtLong(w.updated)}</p></div>
  <h6 class="ao3-lbl ao3-sr">Tags</h6>
  <ul class="ao3-tags">
    <li class="ao3-tag t-warn"><a data-go="works" data-arg='${ta(w.warn)}'>${esc(w.warn)}</a></li>
    <li class="ao3-tag t-rel"><a data-go="works" data-arg='${ta(relTag(w))}'>${esc(relTag(w))}</a></li>
    <li class="ao3-tag"><a data-go="works" data-arg='${ta(w.char)}'>${esc(w.char)}</a></li>
    <li class="ao3-tag"><a data-go="works" data-arg='${ta(w.user)}'>${esc(w.user)}</a></li>
    ${freeTags(w).map(t => `<li class="ao3-tag"><a data-go="works" data-arg='${ta(t)}'>${esc(t)}</a></li>`).join('')}
  </ul>
  <h6 class="ao3-lbl ao3-sr">Summary</h6>
  <blockquote class="ao3-summary">${paras(w.summary)}</blockquote>
  <dl class="ao3-stats"><dt>Language:</dt><dd>中文-普通话 國語</dd><dt>Words:</dt><dd>${num(workWords(w))}</dd><dt>Chapters:</dt><dd>${w.chapters.length}/${w.done ? w.chapters.length : '?'}</dd><dt>Comments:</dt><dd>${w.comments.length}</dd><dt>Kudos:</dt><dd>${num(w.kudosN)}</dd><dt>Bookmarks:</dt><dd>${num(w.bm)}</dd><dt>Hits:</dt><dd>${num(w.hits)}</dd></dl>
  <span class="ao3-sr">${esc(r.n)}</span>
</li>`;
}
function paras(t) { return String(t || '').split(/\n+/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p)}</p>`).join(''); }
function charOpts(sel) {
    const list = allChars();
    if (!list.length) return '<option value="">（酒馆里还没有角色）</option>';
    return list.map(c => `<option value="${esc(c.key)}"${c.key === sel ? ' selected' : ''}>${esc(c.name)}${c.key === curCk() ? '（当前聊天）' : ''}</option>`).join('');
}
function personaOpts(sel) {
    const all = allPersonas(); const def = personaByKey(sel);
    return all.map(p => `<option value="${esc(p.key)}"${def && p.key === def.key && p.name === def.name ? ' selected' : ''}>${esc(p.name)}${p.name === curUserName() ? '（当前人设）' : ''}</option>`).join('');
}
const opt = (list, sel) => list.map(x => { const v = typeof x === 'object' ? x.k : x; const n = typeof x === 'object' ? x.n : x; return `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(n)}</option>`; }).join('');
const wordsOpts = sel => WORDS.map(w => `<option value="${w}"${w === +sel ? ' selected' : ''}>${num(w)} 字</option>`).join('') + `<option value="custom"${WORDS.includes(+sel) ? '' : ' selected'}>自定义</option>`;
function bindWords(box, sel) {
    const s = box.querySelector('[name="words"]'); const c = box.querySelector('[name="wordsc"]');
    const sync = () => c.parentElement.classList.toggle('ao3-hidden', s.value !== 'custom'); s.addEventListener('change', sync); sync();
    if (!WORDS.includes(+sel)) c.value = sel || 4000;
    return () => s.value === 'custom' ? Math.max(500, Math.min(30000, Math.round(+c.value || 4000))) : +s.value;
}
const wordsField = (sel) => `<dt><label>Word Count · 字数</label></dt><dd><select name="words">${wordsOpts(sel)}</select><label class="ao3-hidden ao3-sub">自定义字数<input type="number" name="wordsc" min="500" max="30000" step="500" value="${esc(sel || 4000)}"></label><p class="ao3-footnote">字数太多时，模型可能一次写不完，要看你用的模型和预设的最大回复长度。</p></dd>`;

/* ================= 页面 ================= */
PAGES.home = box => {
    const recent = works.slice().sort((a, b) => b.updated - a.updated).slice(0, 5);
    const fav = [...new Set(works.map(w => w.ck))].map(k => works.find(w => w.ck === k)).filter(Boolean).slice(0, 8);
    box.innerHTML = `
<div class="ao3-splash">
  <div class="ao3-module ao3-intro"><h2 class="ao3-heading">A fan-created, fan-run, nonprofit, noncommercial archive for transformative fanworks, like fanfiction, fanart, fan videos, and podfic.</h2>
    <p class="ao3-tagline">${num(works.length)} Fanworks · ${num(new Set(works.map(w => w.ck)).size)} Fandoms · ${num(allChars().length)} Characters</p>
    <ul class="ao3-actions"><li><a class="ao3-btn ao3-primary" data-go="new">Post New Work · 写同人文</a></li><li><a class="ao3-btn ao3-primary" data-go="prompt">番外生成</a></li></ul></div>
  <div class="ao3-module"><h3 class="ao3-heading">Find your favorites</h3>
    <p>用角色卡和你的人设写同人文，或者贴一段番外指令直接生成番外。</p>
    <ul class="ao3-browse">${fav.length ? fav.map(w => `<li><a data-go="works" data-arg='${ck2arg(w.ck)}'>${esc(w.char)}</a></li>`).join('') : ''}<li><a data-go="fandoms">All Fandoms</a></li></ul></div>
  <div class="ao3-module"><h3 class="ao3-heading">News</h3>
    <ol class="ao3-news">
      <li><h4><a data-go="about" data-arg='{"k":"release"}'>Release Notes for otwarchive v0.9.${VERSION.replace(/\./g, '')}</a></h4><p class="ao3-meta2">Published: 31 Dec 2026</p><p>新增番外生成器：直接贴番外指令，选角色、选人设、选字数就能生成。</p></li>
      <li><h4><a data-go="about" data-arg='{"k":"faq"}'>使用说明</a></h4><p class="ao3-meta2">Published: 31 Dec 2026</p><p>所有作品都只存在这台设备的浏览器里，换设备不会同步。</p></li>
    </ol></div>
  <div class="ao3-module"><h3 class="ao3-heading">Recently Updated</h3>${recent.length ? `<ol class="ao3-works">${recent.map(blurb).join('')}</ol><p class="ao3-more"><a data-go="works">All Works →</a></p>` : '<p class="ao3-empty">还没有作品。</p>'}</div>
</div>`;
};
PAGES.fandoms = box => {
    const list = allChars().sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    const cnt = k => works.filter(w => w.ck === k).length;
    box.innerHTML = `${crumbs([['Fandoms', 'fandoms'], ['Original Work']])}
<h2 class="ao3-h2">Original Work Fandoms</h2>
<p class="ao3-footnote">每张角色卡就是一个 Fandom。点进去看这个角色的所有作品。</p>
<ol class="ao3-fandomlist">${list.map(c => `<li><a data-go="works" data-arg='${ck2arg(c.key)}'>${esc(c.name)} (Original Character)</a> <span class="ao3-count">(${cnt(c.key)})</span></li>`).join('') || '<li class="ao3-empty">酒馆里还没有角色。</li>'}</ol>`;
};
PAGES.tags = box => {
    const m = new Map();
    works.forEach(w => freeTags(w).concat([relTag(w), w.char, w.user]).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
    const list = [...m.entries()].sort((a, b) => b[1] - a[1]);
    box.innerHTML = `<h2 class="ao3-h2">Tags</h2><ul class="ao3-tagcloud">${list.map(([t, n]) => `<li><a data-go="works" data-arg='${esc(JSON.stringify({ tag: t }))}' style="font-size:${Math.min(1.6, 0.85 + n * 0.12)}em">${esc(t)}</a></li>`).join('') || '<li class="ao3-empty">还没有标签。</li>'}</ul>`;
};
PAGES.works = (box, a) => {
    let list = works.slice(); let head = 'Works';
    if (a.ck) { list = list.filter(w => w.ck === a.ck); const c = charByKey(a.ck); head = `Works in ${esc(c ? c.name : (list[0] && list[0].char) || '?')} (Original Character)`; }
    if (a.tag) { list = list.filter(w => freeTags(w).includes(a.tag) || w.warn === a.tag || relTag(w) === a.tag || w.char === a.tag || w.user === a.tag); head = `Works tagged <span class="ao3-tagword">${esc(a.tag)}</span>`; }
    if (a.bm) { list = list.filter(w => w.bookmarked); head = `Bookmarks by ${esc(curUserName())}`; }
    if (a.hist) { list = list.filter(w => w.viewed).sort((x, y) => y.viewed - x.viewed); head = `History`; }
    if (a.q) { const q = a.q.toLowerCase(); list = list.filter(w => [w.title, w.summary, w.author, w.char, w.user, ...(w.tags || []), w.au].join(' ').toLowerCase().includes(q)); head = `Search results for "${esc(a.q)}"`; }
    if (a.s) {
        const s = a.s;
        list = list.filter(w => (!s.title || w.title.includes(s.title)) && (!s.author || w.author.includes(s.author)) && (!s.rating || w.rating === s.rating) && (!s.tags || s.tags.split(/[,，、]/).every(t => !t.trim() || freeTags(w).concat([w.char, w.user]).some(x => x.includes(t.trim())))) && (!s.min || workWords(w) >= +s.min) && (!s.max || workWords(w) <= +s.max) && (!s.done || (s.done === 'y' ? w.done : !w.done)));
        head = 'Search Results';
    }
    if (a.rating) list = list.filter(w => w.rating === a.rating);
    if (a.kind) list = list.filter(w => w.kind === a.kind);
    const sort = a.sort || (a.hist ? '' : 'updated');
    const sorters = { updated: (x, y) => y.updated - x.updated, created: (x, y) => y.created - x.created, kudos: (x, y) => y.kudosN - x.kudosN, hits: (x, y) => y.hits - x.hits, words: (x, y) => workWords(y) - workWords(x), title: (x, y) => x.title.localeCompare(y.title, 'zh'), comments: (x, y) => y.comments.length - x.comments.length };
    if (sorters[sort]) list.sort(sorters[sort]);
    box.innerHTML = `${a.ck ? crumbs([['Fandoms', 'fandoms'], ['Original Work', 'fandoms'], [charByKey(a.ck) ? charByKey(a.ck).name : '']]) : ''}
<h2 class="ao3-h2">${list.length ? `1 - ${list.length} of ${list.length}` : '0'} ${head}</h2>
${a.ck ? `<ul class="ao3-actions"><li><a class="ao3-btn" data-go="new" data-arg='${ck2arg(a.ck)}'>Post to this Fandom</a></li><li><a class="ao3-btn" data-go="prompt" data-arg='${ck2arg(a.ck)}'>番外生成</a></li></ul>` : ''}
<details class="ao3-filters"><summary class="ao3-btn">Sort and Filter</summary>
  <dl class="ao3-form">
    <dt><label>Sort by</label></dt><dd><select name="sort"><option value="updated">Date Updated</option><option value="created">Date Posted</option><option value="title">Title</option><option value="words">Word Count</option><option value="hits">Hits</option><option value="kudos">Kudos</option><option value="comments">Comments</option></select></dd>
    <dt><label>Ratings</label></dt><dd><select name="rating"><option value="">All</option>${opt(RATINGS.map(r => ({ k: r.k, n: r.n })), a.rating || '')}</select></dd>
    <dt><label>Type</label></dt><dd><select name="kind"><option value="">All</option><option value="fic"${a.kind === 'fic' ? ' selected' : ''}>同人文</option><option value="prompt"${a.kind === 'prompt' ? ' selected' : ''}>番外</option></select></dd>
  </dl>
  <p class="ao3-submit"><button type="button" class="ao3-btn ao3-apply">Sort and Filter</button> <a data-go="works" data-arg='${esc(JSON.stringify({ ck: a.ck, tag: a.tag, bm: a.bm, hist: a.hist, q: a.q }))}' class="ao3-clear">Clear Filters</a></p>
</details>
<ol class="ao3-works">${list.length ? list.map(blurb).join('') : '<li class="ao3-empty">No works found.</li>'}</ol>`;
    const ss = box.querySelector('[name="sort"]'); ss.value = sort || 'updated';
    box.querySelector('.ao3-apply').addEventListener('click', () => replace('works', { ...a, sort: ss.value, rating: box.querySelector('[name="rating"]').value, kind: box.querySelector('[name="kind"]').value }));
};
PAGES.search = (box, a) => {
    const s = a.s || {};
    box.innerHTML = `<h2 class="ao3-h2">Search Works</h2>
<fieldset class="ao3-fs"><legend>Work Info</legend><dl class="ao3-form">
  <dt><label>Any Field</label></dt><dd><input type="text" name="q" value="${esc(a.q || '')}"></dd>
  <dt><label>Title</label></dt><dd><input type="text" name="title" value="${esc(s.title || '')}"></dd>
  <dt><label>Creator</label></dt><dd><input type="text" name="author" value="${esc(s.author || '')}"></dd>
  <dt><label>Completion status</label></dt><dd><select name="done"><option value="">All works</option><option value="y">Complete works only</option><option value="n">Works in progress only</option></select></dd>
</dl></fieldset>
<fieldset class="ao3-fs"><legend>Work Tags</legend><dl class="ao3-form">
  <dt><label>Rating</label></dt><dd><select name="rating"><option value=""></option>${opt(RATINGS.map(r => ({ k: r.k, n: r.n })), s.rating || '')}</select></dd>
  <dt><label>Additional Tags</label></dt><dd><input type="text" name="tags" value="${esc(s.tags || '')}" placeholder="用逗号分隔"></dd>
</dl></fieldset>
<fieldset class="ao3-fs"><legend>Work Stats</legend><dl class="ao3-form">
  <dt><label>Word Count</label></dt><dd class="ao3-row"><input type="number" name="min" placeholder="From" value="${esc(s.min || '')}"><input type="number" name="max" placeholder="To" value="${esc(s.max || '')}"></dd>
</dl></fieldset>
<p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Search</button></p>`;
    const f = n => box.querySelector(`[name="${n}"]`);
    box.querySelector('.ao3-go').addEventListener('click', () => {
        const q = f('q').value.trim();
        go('works', { q: q || undefined, s: { title: f('title').value.trim(), author: f('author').value.trim(), done: f('done').value, rating: f('rating').value, tags: f('tags').value.trim(), min: f('min').value, max: f('max').value } });
    });
};
PAGES.new = (box, a) => {
    const L = S().last;
    const ck = a.ck || L.ck || curCk();
    box.innerHTML = `<h2 class="ao3-h2">Post New Work</h2>
<p class="ao3-notice">只借用角色和你的人设，换个世界观写一篇独立的同人文。想接着剧情写、或者贴自己的番外指令，用 <a data-go="prompt">番外生成</a>。</p>
<fieldset class="ao3-fs"><legend>Tags</legend><dl class="ao3-form">
  <dt><label>Rating*</label></dt><dd><select name="rating">${opt(RATINGS.map(r => ({ k: r.k, n: `${r.n}（${r.cn}）` })), L.rating || 'T')}</select></dd>
  <dt><label>Archive Warnings*</label></dt><dd class="ao3-footnote">作者生成时自己选。</dd>
  <dt><label>Fandoms* · 角色</label></dt><dd><select name="ck">${charOpts(ck)}</select></dd>
  <dt><label>Characters · 用户人设</label></dt><dd><select name="uk">${personaOpts(L.uk)}</select></dd>
  <dt><label>Category</label></dt><dd><select name="cat">${opt(CATS, L.cat || 'F/M')}</select></dd>
  <dt><label>Additional Tags · 设定 / AU</label></dt><dd><select name="au">${opt(AUS, AUS.includes(L.au) ? L.au : '现代AU')}</select><label class="ao3-hidden ao3-sub">自定义设定<input type="text" name="custom" value="${esc(L.custom || '')}" placeholder="比如：赛博朋克，他是黑客你是警探"></label></dd>
</dl></fieldset>
<fieldset class="ao3-fs"><legend>Preface</legend><dl class="ao3-form">
  <dt><label>Point of View · 视角</label></dt><dd><select name="pov">${opt(POVS, L.pov || POVS[0])}</select></dd>
  ${wordsField(L.words || 4000)}
  <dt><label>Prompt · 梗 / 要求</label></dt><dd><textarea name="prompt" rows="5" placeholder="想看的情节、指定的场景、台词、雷点……可以用 {{char}} {{user}}"></textarea></dd>
</dl></fieldset>
<p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Post</button> <a data-go="home">Cancel</a></p>
<p class="ao3-footnote">用的是${S().api.mode === 'custom' ? 'Preferences 里的自定义 API' : '酒馆当前连接的 API 和你自己的预设'}。分级 E 能不能写取决于预设和模型。</p>`;
    const f = n => box.querySelector(`[name="${n}"]`);
    const sync = () => box.querySelector('[name="custom"]').parentElement.classList.toggle('ao3-hidden', f('au').value !== '自定义'); f('au').addEventListener('change', sync); sync();
    const getW = bindWords(box, L.words || 4000);
    box.querySelector('.ao3-go').addEventListener('click', async () => {
        if (!f('ck').value) { toast('先在酒馆里导入一个角色', 'warning'); return; }
        const custom = f('custom').value.trim();
        const o = { ck: f('ck').value, uk: f('uk').value, rating: f('rating').value, cat: f('cat').value, pov: f('pov').value, words: getW(), prompt: f('prompt').value.trim(), au: f('au').value === '自定义' ? (custom || '自由设定') : f('au').value };
        Object.assign(S().last, { ck: o.ck, uk: o.uk, rating: o.rating, cat: o.cat, pov: o.pov, words: o.words, au: f('au').value, custom }); saveSettings();
        const w = await run(`正在写（约 ${num(o.words)} 字）……长篇要几分钟`, () => createFic(o));
        if (!w) return;
        stackV.pop(); go('work', { id: w.id, posted: 1 }); autoComments(w, 0);
    });
};
PAGES.prompt = (box, a) => {
    const L = S().last;
    const ck = a.ck || L.pck || curCk();
    const tpls = allTemplates();
    const tplSel = a.tpl || L.tpl || '';
    const tpl = tpls.find(t => t.id === tplSel);
    box.innerHTML = `<h2 class="ao3-h2">番外生成 · Post New Work</h2>
<p class="ao3-notice">贴一段番外指令，选好角色、用户人设和字数，直接生成。指令里的 {{char}} {{user}} 会换成选中的名字，{{words}} 会换成字数。生成的番外不会进酒馆聊天记录。</p>
<fieldset class="ao3-fs"><legend>Characters</legend><dl class="ao3-form">
  <dt><label>角色</label></dt><dd><select name="ck">${charOpts(ck)}</select><p class="ao3-footnote ao3-ckhint"></p></dd>
  <dt><label>用户人设</label></dt><dd><select name="uk">${personaOpts(L.puk)}</select></dd>
</dl></fieldset>
<fieldset class="ao3-fs"><legend>Prompt · 番外指令</legend><dl class="ao3-form">
  <dt><label>模板</label></dt><dd><select name="tpl"><option value="">（不用模板，自己写）</option>${tpls.map(t => `<option value="${esc(t.id)}"${t.id === tplSel ? ' selected' : ''}>${esc(t.name)}${t.builtin ? '（内置）' : ''}</option>`).join('')}</select></dd>
  <dt><label>指令</label></dt><dd><textarea name="text" rows="14" placeholder="例如：暂停当前主线剧情，为我生成一个独立番外……">${esc(a.text != null ? a.text : tpl ? tpl.text : (L.ptext || ''))}</textarea><p class="ao3-actions ao3-tight"><button type="button" class="ao3-btn ao3-save">存为模板</button></p></dd>
  ${wordsField(L.pwords || 8000)}
  <dt><label>标题（可不填）</label></dt><dd><input type="text" name="title" placeholder="不填就用指令里的番外主题"></dd>
  <dt><label>Rating</label></dt><dd><select name="rating">${opt(RATINGS.map(r => ({ k: r.k, n: `${r.n}（${r.cn}）` })), L.prating || 'T')}</select></dd>
  <dt><label>Category</label></dt><dd><select name="cat">${opt(CATS, L.pcat || L.cat || 'F/M')}</select></dd>
</dl></fieldset>
<p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Post</button> <a data-go="home">Cancel</a></p>`;
    const f = n => box.querySelector(`[name="${n}"]`);
    const hint = () => { box.querySelector('.ao3-ckhint').textContent = f('ck').value === curCk() ? '是当前聊天的角色：会参考你们目前的主线剧情。' : '不是当前聊天的角色：只用角色卡资料，不参考聊天记录。'; };
    f('ck').addEventListener('change', hint); hint();
    f('tpl').addEventListener('change', () => { const t = allTemplates().find(x => x.id === f('tpl').value); if (t) f('text').value = t.text; S().last.tpl = f('tpl').value; saveSettings(); });
    f('text').addEventListener('change', () => { S().last.ptext = f('text').value; saveSettings(); });
    const getW = bindWords(box, L.pwords || 8000);
    box.querySelector('.ao3-save').addEventListener('click', () => { const t = f('text').value.trim(); if (!t) { toast('先写指令', 'warning'); return; } go('tpledit', { text: t }); });
    box.querySelector('.ao3-go').addEventListener('click', async () => {
        if (!f('ck').value) { toast('先在酒馆里导入一个角色', 'warning'); return; }
        const text = f('text').value.trim(); if (!text) { toast('先写番外指令', 'warning'); return; }
        const t = allTemplates().find(x => x.id === f('tpl').value);
        const o = { ck: f('ck').value, uk: f('uk').value, text, words: getW(), title: f('title').value.trim(), rating: f('rating').value, cat: f('cat').value, tplName: t && t.text === text ? t.name : '' };
        Object.assign(S().last, { pck: o.ck, puk: o.uk, pwords: o.words, prating: o.rating, pcat: o.cat, ptext: text }); saveSettings();
        const w = await run(`正在写番外（不少于 ${num(o.words)} 字）……长篇要几分钟`, () => createPrompt(o));
        if (!w) return;
        stackV.pop(); go('work', { id: w.id, posted: 1 }); autoComments(w, 0);
    });
};
PAGES.tpledit = (box, a) => {
    const t = a.id ? templates.find(x => x.id === a.id) : null;
    box.innerHTML = `<h2 class="ao3-h2">${t ? 'Edit Template' : 'New Template'} · 番外模板</h2>
<dl class="ao3-form">
  <dt><label>模板名</label></dt><dd><input type="text" name="name" value="${esc(t ? t.name : themeOf(a.text || '') || '')}"></dd>
  <dt><label>指令</label></dt><dd><textarea name="text" rows="16">${esc(t ? t.text : a.text || '')}</textarea><p class="ao3-footnote">可用 {{char}} {{user}} {{words}}。</p></dd>
</dl>
<p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Save</button>${t ? ' <button type="button" class="ao3-btn ao3-del">Delete</button>' : ''}</p>`;
    const f = n => box.querySelector(`[name="${n}"]`);
    box.querySelector('.ao3-go').addEventListener('click', async () => {
        const name = f('name').value.trim() || '未命名模板'; const text = f('text').value.trim(); if (!text) return;
        if (t) Object.assign(t, { name, text }); else templates.push({ id: uid(), name, text });
        await saveTemplates(); toast('模板已保存', 'success'); back();
    });
    const d = box.querySelector('.ao3-del'); if (d) d.addEventListener('click', () => go('confirm', { what: 'tpl', id: t.id }));
};
PAGES.work = (box, a) => {
    const w = works.find(x => x.id === a.id); if (!w) { box.innerHTML = '<h2 class="ao3-h2">Error 404</h2><p>The page you were looking for doesn\'t exist.</p>'; return; }
    const multi = w.chapters.length > 1;
    const entire = !!a.entire || !multi;
    const ci = Math.max(0, Math.min(a.ch || 0, w.chapters.length - 1));
    if (!a.seen) { a.seen = 1; w.hits += 1; w.viewed = Date.now(); saveWorks(); }
    const r = ratingOf(w.rating);
    const ta = t => esc(JSON.stringify({ tag: t }));
    const wa = (x) => esc(JSON.stringify(Object.assign({ id: w.id }, x)));
    const kudoNames = w.comments.map(c => c.n).concat(['Anonymous', 'lilac_rain', '溏心蛋', 'moonbeam', '今天也在嗑']).filter((v, i, arr) => v !== curUserName() && arr.indexOf(v) === i).slice(0, 5);
    const chHtml = (c, i) => `<div class="ao3-chapter">
  ${multi ? `<div class="ao3-chhead"><h3 class="ao3-chtitle"><a data-go="work" data-arg='${wa({ ch: i })}'>Chapter ${i + 1}</a>${c.title ? ': ' + esc(c.title) : ''}</h3>${c.notes ? `<div class="ao3-notes"><h3 class="ao3-heading">Notes:</h3><blockquote class="ao3-uc">${paras(c.notes)}</blockquote></div>` : ''}</div>` : ''}
  <div class="ao3-userstuff">${multi ? '<h3 class="ao3-sr">Chapter Text</h3>' : '<h3 class="ao3-sr">Work Text:</h3>'}${paras(c.text)}</div>
  ${c.end ? `<div class="ao3-notes ao3-end"><h3 class="ao3-heading">Notes:</h3><blockquote class="ao3-uc">${paras(c.end)}</blockquote></div>` : ''}
</div>`;
    const shown = entire ? w.chapters.map(chHtml).join('') : chHtml(w.chapters[ci], ci);
    box.innerHTML = `${a.posted ? flash('Work was successfully posted. It should appear in work listings within the next few minutes.') : ''}
<ul class="ao3-worknav">
  ${multi ? (entire ? `<li><a class="ao3-btn" data-go="work" data-arg='${wa({ ch: 0 })}'>Chapter by Chapter</a></li>` : `<li><a class="ao3-btn" data-go="work" data-arg='${wa({ entire: 1 })}'>Entire Work</a></li>${ci > 0 ? `<li><a class="ao3-btn" data-go="work" data-arg='${wa({ ch: ci - 1 })}'>← Previous Chapter</a></li>` : ''}${ci < w.chapters.length - 1 ? `<li><a class="ao3-btn" data-go="work" data-arg='${wa({ ch: ci + 1 })}'>Next Chapter →</a></li>` : ''}`) + `<li><a class="ao3-btn" data-go="chindex" data-arg='${wa({})}'>Chapter Index</a></li>` : ''}
  <li><a class="ao3-btn" data-go="comments" data-arg='${wa({ ch: entire ? -1 : ci })}'>Comments (${w.comments.length})</a></li>
  <li><a class="ao3-btn" data-go="share" data-arg='${wa({})}'>Share</a></li>
  <li><a class="ao3-btn ao3-dl">Download</a></li>
</ul>
<ul class="ao3-worknav ao3-own"><li><a class="ao3-btn" data-go="edit" data-arg='${wa({})}'>Edit</a></li><li><a class="ao3-btn" data-go="addch" data-arg='${wa({})}'>Add Chapter · 续写</a></li><li><a class="ao3-btn" data-go="confirm" data-arg='${esc(JSON.stringify({ what: 'rewrite', id: w.id, ch: entire && multi ? w.chapters.length - 1 : ci }))}'>Rewrite · 重写</a></li><li><a class="ao3-btn" data-go="confirm" data-arg='${esc(JSON.stringify({ what: 'delete', id: w.id }))}'>Delete</a></li></ul>
<div class="ao3-wrapper"><dl class="ao3-meta">
  <dt>Rating:</dt><dd><a data-go="works" data-arg='${esc(JSON.stringify({ rating: w.rating }))}'>${esc(r.n)}</a></dd>
  <dt>Archive Warning:</dt><dd><a data-go="works" data-arg='${ta(w.warn)}'>${esc(w.warn)}</a></dd>
  <dt>Category:</dt><dd><a>${esc(w.cat)}</a></dd>
  <dt>Fandom:</dt><dd><a data-go="works" data-arg='${ck2arg(w.ck)}'>${esc(fandomOf(w))}</a></dd>
  <dt>Relationship:</dt><dd><a data-go="works" data-arg='${ta(relTag(w))}'>${esc(relTag(w))}</a></dd>
  <dt>Characters:</dt><dd><a data-go="works" data-arg='${ta(w.char)}'>${esc(w.char)}</a>, <a data-go="works" data-arg='${ta(w.user)}'>${esc(w.user)}</a></dd>
  <dt>Additional Tags:</dt><dd>${freeTags(w).map(t => `<a data-go="works" data-arg='${ta(t)}'>${esc(t)}</a>`).join(', ')}</dd>
  <dt>Language:</dt><dd>中文-普通话 國語</dd>
  <dt>Stats:</dt><dd><dl class="ao3-stats ao3-stats2"><dt>Published:</dt><dd>${fmtDay(w.created)}</dd>${multi ? `<dt>${w.done ? 'Completed' : 'Updated'}:</dt><dd>${fmtDay(w.updated)}</dd>` : ''}<dt>Words:</dt><dd>${num(workWords(w))}</dd><dt>Chapters:</dt><dd>${w.chapters.length}/${w.done ? w.chapters.length : '?'}</dd><dt>Comments:</dt><dd>${w.comments.length}</dd><dt>Kudos:</dt><dd>${num(w.kudosN)}</dd><dt>Bookmarks:</dt><dd>${num(w.bm)}</dd><dt>Hits:</dt><dd>${num(w.hits)}</dd></dl></dd>
</dl></div>
<div class="ao3-workskin">
  <div class="ao3-preface">
    <h2 class="ao3-title">${esc(w.title)}</h2>
    <h3 class="ao3-byline"><a data-go="dashboard">${esc(w.author)}</a></h3>
    ${(entire || ci === 0) ? `<div class="ao3-summary2"><h3 class="ao3-heading">Summary:</h3><blockquote class="ao3-uc">${paras(w.summary)}</blockquote></div>${w.notes ? `<div class="ao3-notes"><h3 class="ao3-heading">Notes:</h3><blockquote class="ao3-uc">${paras(w.notes)}</blockquote></div>` : ''}` : ''}
  </div>
  <div class="ao3-chapters">${shown}</div>
</div>
${(!entire && multi) ? `<ul class="ao3-worknav ao3-center">${ci > 0 ? `<li><a class="ao3-btn" data-go="work" data-arg='${wa({ ch: ci - 1 })}'>← Previous Chapter</a></li>` : ''}${ci < w.chapters.length - 1 ? `<li><a class="ao3-btn" data-go="work" data-arg='${wa({ ch: ci + 1 })}'>Next Chapter →</a></li>` : ''}<li><a class="ao3-btn ao3-top">↑ Top</a></li></ul>` : ''}
<div class="ao3-feedback">
  <ul class="ao3-actions ao3-center"><li><button type="button" class="ao3-btn ao3-kudo${w.kudos ? ' on' : ''}">Kudos ♥</button></li><li><button type="button" class="ao3-btn ao3-bmk${w.bookmarked ? ' on' : ''}">${w.bookmarked ? 'Edit Bookmark' : 'Bookmark'}</button></li><li><a class="ao3-btn" data-go="comments" data-arg='${wa({ ch: entire ? -1 : ci })}'>Comments (${w.comments.length})</a></li><li><button type="button" class="ao3-btn ao3-top">↑ Top</button></li></ul>
  <p class="ao3-kudos">${w.kudos ? `<a>${esc(curUserName())}</a>, ` : ''}${kudoNames.map(n => `<a>${esc(n)}</a>`).join(', ')} and ${num(Math.max(0, w.kudosN - kudoNames.length - (w.kudos ? 1 : 0)))} more users as well as ${num(Math.round(w.kudosN * 0.4))} guests left kudos on this work!</p>
</div>`;
    box.querySelectorAll('.ao3-top').forEach(b => b.addEventListener('click', () => { scroller().scrollTop = 0; }));
    box.querySelector('.ao3-dl').addEventListener('click', () => exportTxt(w));
    box.querySelector('.ao3-kudo').addEventListener('click', async () => { if (w.kudos) { toast('You have already left kudos here. :)'); return; } w.kudos = true; w.kudosN += 1; await saveWorks(); render(true); });
    box.querySelector('.ao3-bmk').addEventListener('click', async () => { w.bookmarked = !w.bookmarked; w.bm += w.bookmarked ? 1 : -1; await saveWorks(); toast(w.bookmarked ? 'Bookmark was successfully created.' : 'Bookmark was successfully deleted.'); render(true); });
};
PAGES.chindex = (box, a) => {
    const w = works.find(x => x.id === a.id); if (!w) return;
    box.innerHTML = `<h2 class="ao3-h2">Chapter Index for <a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id }))}'>${esc(w.title)}</a> by ${esc(w.author)}</h2>
<ol class="ao3-chlist">${w.chapters.map((c, i) => `<li><a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id, ch: i }))}'>${i + 1}. ${esc(c.title || 'Chapter ' + (i + 1))}</a> <span class="ao3-dt">(${fmtDay(c.at || w.created)})</span></li>`).join('')}</ol>
<p class="ao3-submit"><a class="ao3-btn" data-go="addch" data-arg='${esc(JSON.stringify({ id: w.id }))}'>Add Chapter · 续写</a></p>`;
};
PAGES.comments = (box, a) => {
    const w = works.find(x => x.id === a.id); if (!w) return;
    const ci = a.ch == null || a.ch < 0 ? w.chapters.length - 1 : a.ch;
    const list = (a.ch == null || a.ch < 0) ? w.comments.slice() : w.comments.filter(c => c.ch === ci);
    box.innerHTML = `<h2 class="ao3-h2">Comments on <a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id, ch: ci }))}'>${esc(w.title)}</a></h2>
<div class="ao3-cform"><h4 class="ao3-heading">Post Comment</h4><p class="ao3-footnote">Comment as <b>${esc(curUserName())}</b>${w.chapters.length > 1 ? ` on Chapter ${ci + 1}` : ''}（作者会回复你）</p><textarea rows="4"></textarea><p class="ao3-submit"><button type="button" class="ao3-btn ao3-csend">Comment</button> <button type="button" class="ao3-btn ao3-cgen">${list.length ? '再刷一些读者评论' : '生成读者评论'}</button></p></div>
<h3 class="ao3-heading">Comments (${list.length})</h3>
<ol class="ao3-clist">${list.slice().reverse().map(c => `<li class="ao3-c${c.mine ? ' mine' : ''}"><h4><a>${esc(c.n)}</a>${w.chapters.length > 1 ? ` on Chapter ${c.ch + 1}` : ''} <span class="ao3-dt">${fmtLong(c.at)}</span></h4><blockquote class="ao3-uc">${paras(c.t)}</blockquote>${c.r ? `<ol class="ao3-thread"><li class="ao3-c ao3-authorc"><h4><a>${esc(w.author)}</a> <span class="ao3-creator">(Creator)</span></h4><blockquote class="ao3-uc">${paras(c.r)}</blockquote></li></ol>` : ''}</li>`).join('') || '<li class="ao3-empty">还没有评论。</li>'}</ol>`;
    box.querySelector('.ao3-cgen').addEventListener('click', async () => { const ok = await run('读者正在评论……', async () => { await genComments(w, ci); return true; }); if (ok) render(true); });
    box.querySelector('.ao3-csend').addEventListener('click', async () => {
        const t = box.querySelector('.ao3-cform textarea').value.trim(); if (!t) return;
        const c = { id: uid(), ch: ci, n: curUserName(), t, r: '', mine: true, at: Date.now() };
        w.comments.push(c); await saveWorks();
        const rep = await run('作者正在回复……', () => llm(replyTask(w, t), 600));
        if (rep) { c.r = rep.replace(/^["“「]|["”」]$/g, ''); await saveWorks(); }
        render(false);
    });
};
PAGES.share = (box, a) => {
    const w = works.find(x => x.id === a.id); if (!w) return;
    const txt = `${w.title} (${num(workWords(w))} words) by ${w.author}\nChapters: ${w.chapters.length}/${w.done ? w.chapters.length : '?'}\nFandom: ${fandomOf(w)}\nRating: ${ratingOf(w.rating).n}\nWarnings: ${w.warn}\nRelationships: ${relTag(w)}\nCharacters: ${w.char}, ${w.user}\nAdditional Tags: ${freeTags(w).join(', ')}\nSummary: ${w.summary}`;
    box.innerHTML = `<h2 class="ao3-h2">Share Work</h2><p class="ao3-footnote">Copy and paste the following code to link back to this work.</p><textarea class="ao3-sharebox" rows="12" readonly>${esc(txt)}</textarea><p class="ao3-submit"><button type="button" class="ao3-btn ao3-copy">Copy</button></p>`;
    box.querySelector('.ao3-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText(txt); toast('已复制', 'success'); } catch (e) { const ta = box.querySelector('textarea'); ta.select(); document.execCommand('copy'); toast('已复制', 'success'); } });
};
PAGES.edit = (box, a) => {
    const w = works.find(x => x.id === a.id); if (!w) return;
    box.innerHTML = `<h2 class="ao3-h2">Edit Work</h2><dl class="ao3-form">
  <dt><label>Work Title*</label></dt><dd><input type="text" name="title" value="${esc(w.title)}"></dd>
  <dt><label>Creator · 笔名</label></dt><dd><input type="text" name="author" value="${esc(w.author)}"></dd>
  <dt><label>Rating</label></dt><dd><select name="rating">${opt(RATINGS.map(r => ({ k: r.k, n: r.n })), w.rating)}</select></dd>
  <dt><label>Archive Warnings</label></dt><dd><select name="warn">${opt(WARNS, w.warn)}</select></dd>
  <dt><label>Category</label></dt><dd><select name="cat">${opt(CATS, w.cat)}</select></dd>
  <dt><label>Additional Tags</label></dt><dd><input type="text" name="tags" value="${esc((w.tags || []).join('、'))}"></dd>
  <dt><label>Summary</label></dt><dd><textarea name="summary" rows="4">${esc(w.summary)}</textarea></dd>
  <dt><label>Notes</label></dt><dd><textarea name="notes" rows="3">${esc(w.notes)}</textarea></dd>
  <dt><label>Work Status</label></dt><dd><label class="ao3-check"><input type="checkbox" name="done"${w.done ? ' checked' : ''}> This work is complete（标为完结）</label></dd>
</dl><p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Post</button> <a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id }))}'>Cancel</a></p>`;
    const f = n => box.querySelector(`[name="${n}"]`);
    box.querySelector('.ao3-go').addEventListener('click', async () => {
        Object.assign(w, { title: f('title').value.trim() || w.title, author: f('author').value.trim() || w.author, rating: f('rating').value, warn: f('warn').value, cat: f('cat').value, tags: tagsOf(f('tags').value), summary: f('summary').value.trim(), notes: f('notes').value.trim(), done: f('done').checked, updated: Date.now() });
        await saveWorks(); stackV.pop(); stackV.pop(); go('work', { id: w.id, ch: 0 });
        root.querySelector('.ao3-main .ao3-page').insertAdjacentHTML('afterbegin', flash('Work was successfully updated.'));
    });
};
PAGES.addch = (box, a) => {
    const w = works.find(x => x.id === a.id); if (!w) return;
    box.innerHTML = `<h2 class="ao3-h2">Post New Chapter for <a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id }))}'>${esc(w.title)}</a></h2><dl class="ao3-form">
  <dt><label>Chapter Number</label></dt><dd>${w.chapters.length + 1} / ${w.done ? w.chapters.length + 1 : '?'}</dd>
  ${wordsField(w.words || 4000)}
  <dt><label>这一章写什么</label></dt><dd><textarea name="dir" rows="5" placeholder="留空让作者自己发挥。可以用 {{char}} {{user}}"></textarea></dd>
</dl><p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Post</button> <a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id }))}'>Cancel</a></p>`;
    const getW = bindWords(box, w.words || 4000);
    box.querySelector('.ao3-go').addEventListener('click', async () => {
        w.words = getW();
        const ok = await run(`正在写第 ${w.chapters.length + 1} 章……`, async () => { await addChapter(w, box.querySelector('[name="dir"]').value.trim()); return true; });
        if (!ok) return;
        const ci = w.chapters.length - 1; stackV.pop(); go('work', { id: w.id, ch: ci }); autoComments(w, ci);
    });
};
PAGES.confirm = (box, a) => {
    if (a.what === 'tpl') {
        const t = templates.find(x => x.id === a.id); if (!t) return;
        box.innerHTML = `<h2 class="ao3-h2">Are you sure you want to delete the template "${esc(t.name)}"?</h2><p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Yes, Delete Template</button> <a class="ao3-cancel">Cancel</a></p>`;
        box.querySelector('.ao3-go').addEventListener('click', async () => { templates = templates.filter(x => x.id !== t.id); await saveTemplates(); stackV.pop(); if (cur() && cur().name === 'tpledit' && stackV.length > 1) stackV.pop(); if (!stackV.length) stackV.push({ name: 'dashboard', arg: { tab: 'templates' }, y: 0 }); render(true); });
    } else {
        const w = works.find(x => x.id === a.id); if (!w) return;
        if (a.what === 'delete') {
            box.innerHTML = `<h2 class="ao3-h2">Are you sure you want to delete "${esc(w.title)}"?</h2><p class="ao3-caution">This will permanently delete the work, all its chapters, comments, kudos and bookmarks. 删除后找不回来。</p><p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Yes, Delete Work</button> <a class="ao3-cancel">Cancel</a></p>`;
            box.querySelector('.ao3-go').addEventListener('click', async () => { works = works.filter(x => x.id !== w.id); await saveWorks(); stackV = [{ name: 'dashboard', arg: { tab: 'works' }, y: 0 }]; render(false); root.querySelector('.ao3-main .ao3-page').insertAdjacentHTML('afterbegin', flash('Your work was deleted.')); });
        } else {
            const ci = a.ch || 0;
            box.innerHTML = `<h2 class="ao3-h2">Rewrite ${w.chapters.length > 1 ? `Chapter ${ci + 1} of ` : ''}"${esc(w.title)}"?</h2><p class="ao3-caution">${w.chapters.length > 1 ? `第 ${ci + 1} 章的原文和这一章的评论会被新生成的内容替换。` : '整篇原文和评论会被新生成的内容替换。'}</p><p class="ao3-submit"><button type="button" class="ao3-btn ao3-go">Yes, Rewrite</button> <a class="ao3-cancel">Cancel</a></p>`;
            box.querySelector('.ao3-go').addEventListener('click', async () => {
                const ok = await run('正在重写……', async () => { await rewriteChapter(w, ci); return true; });
                if (ok) { stackV.pop(); stackV.pop(); go('work', { id: w.id, ch: ci }); autoComments(w, ci); }
            });
        }
    }
    box.querySelector('.ao3-cancel').addEventListener('click', back);
};
PAGES.dashboard = (box, a) => {
    const tab = a.tab || 'dashboard';
    const un = curUserName();
    const mine = works;
    const side = [['dashboard', 'Dashboard'], ['works', `Works (${mine.length})`], ['bookmarks', `Bookmarks (${works.filter(w => w.bookmarked).length})`], ['history', 'History'], ['templates', `番外模板 (${templates.length})`], ['stats', 'Statistics'], ['prefs', 'Preferences'], ['skins', 'Skins']];
    box.innerHTML = `<div class="ao3-dash"><div class="ao3-dashhead"><h2 class="ao3-h2">${esc(un)}</h2><ul class="ao3-dashnav">${side.map(([k, n]) => `<li><a data-go="dashboard" data-arg='${esc(JSON.stringify({ tab: k }))}'${k === tab ? ' class="cur"' : ''}>${esc(n)}</a></li>`).join('')}</ul></div><div class="ao3-dashbody"></div></div>`;
    const b = box.querySelector('.ao3-dashbody');
    if (tab === 'dashboard') {
        b.innerHTML = `<h3 class="ao3-heading">Recent works</h3><ol class="ao3-works">${mine.slice(0, 5).map(blurb).join('') || '<li class="ao3-empty">还没有作品。</li>'}</ol>${mine.length > 5 ? `<p class="ao3-more"><a data-go="dashboard" data-arg='{"tab":"works"}'>Works (${mine.length}) →</a></p>` : ''}
<h3 class="ao3-heading">Recent bookmarks</h3><ol class="ao3-works">${works.filter(w => w.bookmarked).slice(0, 3).map(blurb).join('') || '<li class="ao3-empty">还没有书签。</li>'}</ol>`;
    } else if (tab === 'works' || tab === 'bookmarks' || tab === 'history') {
        const list = tab === 'works' ? mine.slice().sort((x, y) => y.updated - x.updated) : tab === 'bookmarks' ? works.filter(w => w.bookmarked) : works.filter(w => w.viewed).sort((x, y) => y.viewed - x.viewed);
        b.innerHTML = `<h3 class="ao3-heading">${tab === 'works' ? 'Works' : tab === 'bookmarks' ? 'Bookmarks' : 'History'} (${list.length})</h3><ol class="ao3-works">${list.map(blurb).join('') || '<li class="ao3-empty">这里还是空的。</li>'}</ol>`;
    } else if (tab === 'templates') {
        b.innerHTML = `<h3 class="ao3-heading">番外模板</h3><p class="ao3-actions"><a class="ao3-btn" data-go="tpledit">New Template</a> <a class="ao3-btn" data-go="prompt">番外生成</a></p>
<ul class="ao3-tpllist">${allTemplates().map(t => `<li><h4>${esc(t.name)}${t.builtin ? ' <span class="ao3-dt">（内置）</span>' : ''}</h4><p>${esc(clip(t.text.replace(/\s+/g, ' '), 90))}</p><p class="ao3-actions ao3-tight"><a class="ao3-btn" data-go="prompt" data-arg='${esc(JSON.stringify({ tpl: t.id }))}'>Use</a>${t.builtin ? '' : ` <a class="ao3-btn" data-go="tpledit" data-arg='${esc(JSON.stringify({ id: t.id }))}'>Edit</a> <a class="ao3-btn" data-go="confirm" data-arg='${esc(JSON.stringify({ what: 'tpl', id: t.id }))}'>Delete</a>`}</p></li>`).join('')}</ul>`;
    } else if (tab === 'stats') {
        const sum = k => works.reduce((x, w) => x + (k === 'words' ? workWords(w) : k === 'comments' ? w.comments.length : w[k] || 0), 0);
        b.innerHTML = `<h3 class="ao3-heading">Statistics</h3><dl class="ao3-statsum"><dt>Works</dt><dd>${num(works.length)}</dd><dt>Word Count</dt><dd>${num(sum('words'))}</dd><dt>Hits</dt><dd>${num(sum('hits'))}</dd><dt>Kudos</dt><dd>${num(sum('kudosN'))}</dd><dt>Comments</dt><dd>${num(sum('comments'))}</dd><dt>Bookmarks</dt><dd>${num(sum('bm'))}</dd></dl>
<table class="ao3-table"><thead><tr><th>Title</th><th>Words</th><th>Hits</th><th>Kudos</th></tr></thead><tbody>${works.slice().sort((x, y) => y.hits - x.hits).map(w => `<tr><td><a data-go="work" data-arg='${esc(JSON.stringify({ id: w.id }))}'>${esc(w.title)}</a></td><td>${num(workWords(w))}</td><td>${num(w.hits)}</td><td>${num(w.kudosN)}</td></tr>`).join('')}</tbody></table>`;
    } else if (tab === 'skins') {
        b.innerHTML = `<h3 class="ao3-heading">Skins</h3><ul class="ao3-tpllist">${[['default', 'Default', '经典 AO3 红白'], ['reversi', 'Reversi', '夜间深色']].map(([k, n, d]) => `<li><h4>${n}${S().skin === k ? ' <span class="ao3-dt">(current)</span>' : ''}</h4><p>${d}</p><p class="ao3-actions ao3-tight"><a class="ao3-btn" data-skin="${k}">Use</a></p></li>`).join('')}</ul>`;
        b.querySelectorAll('[data-skin]').forEach(x => x.addEventListener('click', () => setTimeout(() => render(true), 0)));
    } else if (tab === 'prefs') prefs(b);
};
function prefs(b) {
    const s = S();
    b.innerHTML = `<h3 class="ao3-heading">Preferences</h3>
<fieldset class="ao3-fs"><legend>生成用的 API</legend><dl class="ao3-form">
  <dd class="ao3-full"><label class="ao3-check"><input type="radio" name="mode" value="st"${s.api.mode === 'st' ? ' checked' : ''}> 酒馆当前的 API（走你的预设、角色卡、世界书和聊天记录）</label><label class="ao3-check"><input type="radio" name="mode" value="custom"${s.api.mode === 'custom' ? ' checked' : ''}> 自定义 API（OpenAI 兼容）</label></dd>
  <div class="ao3-cust">
  <dt><label>地址</label></dt><dd><input type="text" name="url" value="${esc(s.api.url)}" placeholder="https://.../v1"></dd>
  <dt><label>Key</label></dt><dd><input type="password" name="key" value="${esc(s.api.key)}"></dd>
  <dt><label>模型</label></dt><dd class="ao3-row"><select name="model">${(s.api.models.length ? s.api.models : [s.api.model].filter(Boolean)).map(x => `<option${x === s.api.model ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select><button type="button" class="ao3-btn ao3-fm">拉取模型</button></dd>
  <dt><label>温度</label></dt><dd><input type="number" name="temp" min="0" max="2" step="0.1" value="${s.api.temp}"></dd>
  <dt><label>带上最近几条聊天</label></dt><dd><input type="number" name="nh" min="0" max="60" value="${s.nHistory}"></dd>
  </div>
</dl></fieldset>
<fieldset class="ao3-fs"><legend>Works</legend><dl class="ao3-form">
  <dt><label>固定笔名</label></dt><dd><input type="text" name="pen" value="${esc(s.pen)}" placeholder="留空每篇随机"></dd>
  <dd class="ao3-full"><label class="ao3-check"><input type="checkbox" name="ac"${s.autoComments ? ' checked' : ''}> 发布后自动生成读者评论（多用一次 API）</label></dd>
</dl></fieldset>
<p class="ao3-footnote">作品存在这台设备的浏览器里。v${VERSION}</p>`;
    const f = n => b.querySelector(`[name="${n}"]`);
    const sync = () => b.querySelector('.ao3-cust').classList.toggle('ao3-off', s.api.mode !== 'custom');
    b.querySelectorAll('[name="mode"]').forEach(r => r.addEventListener('change', () => { s.api.mode = r.value; sync(); saveSettings(); }));
    ['url', 'key'].forEach(n => f(n).addEventListener('change', () => { s.api[n] = f(n).value.trim(); saveSettings(); }));
    f('pen').addEventListener('change', () => { s.pen = f('pen').value.trim(); saveSettings(); });
    f('model').addEventListener('change', () => { s.api.model = f('model').value; saveSettings(); });
    f('temp').addEventListener('change', () => { s.api.temp = Math.max(0, Math.min(2, +f('temp').value || 1)); saveSettings(); });
    f('nh').addEventListener('change', () => { s.nHistory = Math.max(0, Math.min(60, Math.round(+f('nh').value || 0))); saveSettings(); });
    f('ac').addEventListener('change', () => { s.autoComments = f('ac').checked; saveSettings(); });
    b.querySelector('.ao3-fm').addEventListener('click', async () => {
        try { const list = await fetchModels(f('url').value, f('key').value); if (!list.length) throw new Error('没有模型'); s.api.models = list; if (!list.includes(s.api.model)) s.api.model = list[0]; saveSettings(); render(true); toast('拉到 ' + list.length + ' 个模型', 'success'); }
        catch (e) { toast('拉取失败：' + e.message, 'error'); }
    });
    sync();
}
const ABOUT = {
    about: ['About the OTW', ['这是一个仿 AO3 的酒馆扩展：用你的角色卡当 Fandom，用你的人设当主角，写同人文和番外。', '作品、评论、书签、模板都只存在这台设备的浏览器里，不会上传到任何地方。']],
    news: ['News', ['v2.0.0：整站改成 AO3 的样子，每个链接都打开新页面；新增番外生成器、番外模板、搜索、书签、历史、统计、夜间皮肤。', 'v1.0.0：第一版。']],
    faq: ['Frequently Asked Questions · 使用说明', ['写同人文：顶部 Post → New Work。选角色、用户人设、AU、分级、视角、字数，填梗（可不填），点 Post。', '番外生成：顶部 Post → 番外生成。贴一段番外指令（或选模板），选角色、用户人设、字数，点 Post 直接生成。指令里的 {{char}} {{user}} 会换成选中的名字，{{words}} 会换成字数。', '续写：作品页 Add Chapter。重写：作品页 Rewrite。改标题标签、标完结：Edit。', '评论：作品页 Comments。你留言作者会回复；也可以一键生成读者评论。', '默认用酒馆当前的 API 和你自己的预设生成，生成的内容不会进聊天记录。选的角色不是当前聊天的角色时，只用角色卡资料，不参考聊天记录。', '写不满字数：多半是预设里的最大回复长度（max tokens）太小，调大再试。']],
    sitemap: ['Site Map', null],
    diversity: ['Diversity Statement', ['Fans of every kind are welcome here. 欢迎所有同好。']],
    tos: ['Terms of Service', ['作品由你选择的模型生成，内容与本扩展作者无关。请遵守你所用 API 和所在地的规定。']],
    content: ['Content Policy', ['分级和警告请如实选择。能不能写某类内容，取决于你的预设和模型。']],
    privacy: ['Privacy Policy', ['不收集任何数据。所有内容存在本机浏览器（IndexedDB），清浏览器数据会一起清掉，重要的作品记得 Download 导出。']],
    dmca: ['DMCA Policy', ['角色卡版权归原作者。']],
    abuse: ['Policy Questions & Abuse Reports', ['这里没有别人，只有你和你的角色。']],
    support: ['Technical Support & Feedback', ['生成失败：先确认酒馆已连接 API；被拒可以换预设或模型；也可以在 Preferences 里改用自定义 API。']],
    release: ['Release Notes', ['v2.0.0：整站仿 AO3；番外生成器（贴指令、选角色、选人设、选字数）；番外模板；搜索；书签；历史；统计；Reversi 夜间皮肤；章节目录；整篇/逐章阅读；分享；删除和重写都有确认页。']],
    known: ['Known Issues', ['字数特别多时，模型可能一次写不完，取决于模型和预设的最大回复长度。', '换设备或清浏览器数据后作品不会保留。']],
    gpl: ['GPL', ['Released under the GPL.']],
    otw: ['Organization for Transformative Works', ['致敬 AO3 和 OTW。这是一个本地仿制品，和 AO3 官方无关。']],
};
PAGES.about = (box, a) => {
    const k = ABOUT[a.k] ? a.k : 'about';
    const [title, ps] = ABOUT[k];
    if (k === 'sitemap') {
        const links = [['Home', 'home'], ['All Fandoms', 'fandoms'], ['Works', 'works'], ['Tags', 'tags'], ['Search', 'search'], ['Post New Work', 'new'], ['番外生成', 'prompt'], ['Dashboard', 'dashboard'], ['Preferences', 'dashboard', { tab: 'prefs' }], ['FAQ', 'about', { k: 'faq' }]];
        box.innerHTML = `<h2 class="ao3-h2">${title}</h2><ul class="ao3-sitemap">${links.map(([n, g, x]) => `<li><a data-go="${g}"${x ? ` data-arg='${esc(JSON.stringify(x))}'` : ''}>${esc(n)}</a></li>`).join('')}</ul>`;
        return;
    }
    box.innerHTML = `<h2 class="ao3-h2">${esc(title)}</h2><div class="ao3-userstuff ao3-plaintext">${ps.map(p => `<p>${esc(p)}</p>`).join('')}</div>`;
};
function exportTxt(w) {
    const r = ratingOf(w.rating);
    const lines = [w.title, 'by ' + w.author, '', `Rating: ${r.n}`, `Archive Warning: ${w.warn}`, `Category: ${w.cat}`, `Fandom: ${fandomOf(w)}`, `Relationship: ${relTag(w)}`, `Additional Tags: ${freeTags(w).join(', ')}`, `Words: ${workWords(w)}`, '', 'Summary:', w.summary, ''];
    if (w.notes) lines.push('Notes:', w.notes, '');
    w.chapters.forEach((c, i) => { if (w.chapters.length > 1) lines.push('', `Chapter ${i + 1}${c.title ? ': ' + c.title : ''}`, ''); if (c.notes) lines.push(c.notes, ''); lines.push(c.text); if (c.end) lines.push('', 'Notes:', c.end); });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (w.title || 'ao3').replace(/[\\/:*?"<>|]/g, '_') + '.txt';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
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
    const box = el(`<div id="ao3-settings" class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>${NAME}</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><p style="margin:6px 0">仿 AO3：写同人文、贴指令生成番外。也可以从输入框左边的魔杖菜单打开。</p><div class="menu_button ao3-st-open" style="display:inline-flex">打开 AO3</div> <div class="menu_button ao3-st-prompt" style="display:inline-flex">番外生成</div></div></div>`);
    box.querySelector('.ao3-st-open').addEventListener('click', () => open());
    box.querySelector('.ao3-st-prompt').addEventListener('click', () => open('prompt', {}));
    host.appendChild(box);
}
function init() {
    S();
    const ui = () => { addWandItem(); addSettingsPanel(); };
    ui();
    let tries = 0;
    const t = setInterval(() => { ui(); if ((document.getElementById('ao3-wand') && document.getElementById('ao3-settings')) || ++tries > 30) clearInterval(t); }, 1000);
    try { const { eventSource, eventTypes: E } = ctx(); if (eventSource && E && E.APP_READY) eventSource.on(E.APP_READY, ui); } catch (e) { /* ignore */ }
    window.AO3Fic = { open, close, version: VERSION };
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
