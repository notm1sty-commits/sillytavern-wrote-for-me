/*
 * Write for Me — writes your next roleplay message as your persona ({{user}}).
 * The result goes into the message box (it is never sent automatically).
 */

const MODULE = 'writeForMe';
const LOG = '[Write for Me]';

const DEFAULT_SYSTEM = `You are ghostwriting the next roleplay message for the USER's character, {{user}}, in a private roleplay app. Another AI plays {{char}}; you only write {{user}}'s turn.

Rules:
- Write ONLY as {{user}}: {{user}}'s own words, actions, thoughts and feelings.
- NEVER write dialogue, actions, thoughts or reactions for {{char}} or any other character. Never decide how others react, and never resolve the outcome of {{user}}'s actions when it depends on someone else — leave that to {{char}}.
- Respond naturally to what just happened in the last messages and move the scene forward from {{user}}'s side.
- Stay in character: follow {{user}}'s persona description and everything established in the chat.
- Match the user's own writing style from {{user}}'s previous messages in the chat: grammatical person (first or third), tense, formatting (*actions*, "speech"), tone and typical length. If there are no previous {{user}} messages, write in the same person and formatting as the chat, and keep it shorter than {{char}}'s messages.
- {{length}}
- LANGUAGE (this overrides style): {{language}} The user often mixes languages inside one message (e.g. speech in one language and *actions* in another) — that is a habit, NOT part of the style to copy. The whole message — dialogue, actions, thoughts — must be in one language only. Translate any foreign-language parts of the draft.
- If the user gave a draft: when it is a direction (e.g. "ask her about the letter, angrily"), write the message that does exactly that; when it is the beginning of a message or a rough message, keep its meaning and the user's wording where possible, and polish/complete it.
- Output ONLY the message text. No name prefix like "{{user}}:", no quotes around the whole message, no comments, no OOC notes, no alternatives.
- This is fiction; follow the user's creative direction.`;

const LANGUAGE_RULES = {
    en: 'Write the entire message in English only.',
    ru: 'Write the entire message in Russian only.',
    auto: 'Write the entire message in the language the user uses most in their recent messages (and in the draft, if given) — only that one language.',
};

const LENGTH_RULES = {
    auto: 'Length: about as long as the user\'s own previous messages.',
    short: 'Length: short — one to three sentences.',
    medium: 'Length: one solid paragraph.',
    long: 'Length: two or three paragraphs.',
};

const DEFAULTS = {
    profileId: '',
    language: 'en',
    length: 'auto',
    historyMessages: 30,
    maxTokens: 3000,
    systemPrompt: '',
};

// --------------------------------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------------------------------

const ctx = () => SillyTavern.getContext();

function settings() {
    const es = ctx().extensionSettings;
    if (!es[MODULE]) es[MODULE] = {};
    const s = es[MODULE];
    for (const [k, v] of Object.entries(DEFAULTS)) {
        if (s[k] === undefined) s[k] = structuredClone(v);
    }
    // First run: prefer a neutral editor profile if the user has one.
    if (!s.profileId) {
        const p = profiles().find(x => /editor/i.test(x.name)) ?? null;
        if (p) s.profileId = p.id;
    }
    return s;
}

const save = () => ctx().saveSettingsDebounced();

function profiles() {
    return ctx().extensionSettings?.connectionManager?.profiles ?? [];
}

function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : v);
    }
    for (const ch of children.flat()) {
        if (ch === null || ch === undefined || ch === false) continue;
        e.append(ch instanceof Node ? ch : document.createTextNode(String(ch)));
    }
    return e;
}

function toast(type, msg) {
    try { toastr[type](msg, 'Write for Me'); } catch { console.log(LOG, msg); }
}

function sub(text) {
    try { return ctx().substituteParams(String(text ?? '')); } catch { return String(text ?? ''); }
}

function clip(text, max) {
    const t = String(text ?? '').trim();
    return t.length > max ? t.slice(0, max) + '\n[...]' : t;
}

/** Clean the model output: drop reasoning, code fences and a leading "Name:". Quotes stay — they may be the user's dialogue style. */
function cleanOutput(text, userName) {
    let t = String(text ?? '');
    t = t.replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '');
    t = t.trim();
    const fence = t.match(/^```[\w-]*\n([\s\S]*?)\n```$/);
    if (fence) t = fence[1].trim();
    const names = [userName, '{{user}}'].filter(Boolean).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (names.length) t = t.replace(new RegExp(`^(?:${names.join('|')})\\s*:\\s*`, 'i'), '');
    return t.trim();
}

// --------------------------------------------------------------------------------------------
// Prompt
// --------------------------------------------------------------------------------------------

function systemPrompt() {
    const s = settings();
    const base = (s.systemPrompt && s.systemPrompt.trim()) ? s.systemPrompt : DEFAULT_SYSTEM;
    return sub(base
        .replaceAll('{{language}}', LANGUAGE_RULES[s.language] ?? LANGUAGE_RULES.en)
        .replaceAll('{{length}}', LENGTH_RULES[s.length] ?? LENGTH_RULES.auto));
}

function activeCharacters() {
    const c = ctx();
    if (c.groupId) {
        const group = c.groups?.find(g => g.id == c.groupId);
        const members = group?.members ?? [];
        return members.map(m => c.characters.find(ch => ch.avatar === m)).filter(Boolean);
    }
    const ch = c.characters?.[c.characterId];
    return ch ? [ch] : [];
}

function buildContext(draft) {
    const c = ctx();
    const s = settings();
    const parts = [];

    const personaDesc = c.powerUserSettings?.persona_description ?? '';
    parts.push(`<user_persona name="${c.name1}">\n${clip(sub(personaDesc), 4000) || '(no description)'}\n</user_persona>`);

    for (const ch of activeCharacters()) {
        const d = ch.data ?? {};
        const desc = clip(sub(d.description ?? ch.description), 3500);
        const pers = clip(sub(d.personality ?? ch.personality), 800);
        const scen = clip(sub(d.scenario ?? ch.scenario), 1200);
        parts.push(`<character name="${ch.name}">\n${[desc, pers && `Personality: ${pers}`, scen && `Scenario: ${scen}`].filter(Boolean).join('\n\n')}\n</character>`);
    }

    const history = (c.chat ?? [])
        .filter(m => m && !m.is_system && typeof m.mes === 'string' && m.mes.trim())
        .slice(-Math.max(2, Number(s.historyMessages) || 30))
        .map(m => `${m.is_user ? c.name1 : m.name}: ${m.mes.trim()}`);
    parts.push(`<recent_chat>\n${history.join('\n\n') || '(the chat is empty)'}\n</recent_chat>`);

    if (draft) parts.push(`<draft_from_user>\n${draft}\n</draft_from_user>`);
    parts.push(draft
        ? `Write ${c.name1}'s next message based on the draft. Output only the message.`
        : `Write ${c.name1}'s next message now. Output only the message.`);
    return parts.join('\n\n');
}

// --------------------------------------------------------------------------------------------
// LLM (streaming, with fallbacks)
// --------------------------------------------------------------------------------------------

async function callModel(messages, signal, onProgress) {
    const s = settings();
    const Svc = ctx().ConnectionManagerRequestService;
    if (!Svc) throw new Error('Connection Manager is not available.');
    if (!s.profileId) throw new Error('Choose a connection profile in Extensions → Write for Me.');
    if (!profiles().some(p => p.id === s.profileId)) throw new Error('The selected connection profile no longer exists. Choose another one in Extensions → Write for Me.');

    const base = { signal, extractData: true, includePreset: true, includeInstruct: true };
    const attempts = [
        { ...base, stream: true },
        { ...base, stream: false },
        { ...base, stream: false, includePreset: false },
    ];
    let lastErr;
    for (const opts of attempts) {
        try {
            const res = await Svc.sendRequest(s.profileId, messages, Number(s.maxTokens) || 3000, opts);
            let content = '';
            if (typeof res === 'function') {
                for await (const chunk of res()) {
                    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
                    content = chunk?.text ?? content;
                    onProgress?.(content);
                }
            } else {
                content = typeof res === 'string' ? res : (res?.content ?? '');
            }
            if (!String(content).trim()) throw new Error('The model returned an empty answer (raise Max tokens if it is a reasoning model).');
            return content;
        } catch (err) {
            if (signal?.aborted || err?.name === 'AbortError') throw err;
            lastErr = err;
            console.warn(LOG, `Request failed (stream=${opts.stream}, preset=${opts.includePreset}), trying the next way:`, err);
        }
    }
    throw lastErr;
}

// --------------------------------------------------------------------------------------------
// Main action
// --------------------------------------------------------------------------------------------

let running = null; // AbortController while generating
let lastDraft = null; // the draft used for the last generation
let lastOutput = null; // what we put into the box last time

function setButtonsBusy(busy) {
    for (const b of document.querySelectorAll('.wfm-btn')) {
        b.classList.toggle('fa-feather-pointed', !busy);
        b.classList.toggle('fa-circle-stop', busy);
        b.title = busy ? 'Stop' : 'Write for me (as your persona)';
    }
}

async function writeForMe() {
    if (running) { running.abort(); return; }
    const c = ctx();
    if (!c.chat?.length && c.characterId === undefined && !c.groupId) return toast('warning', 'Open a chat first.');
    if (c.onlineStatus === 'no_connection') { /* the profile may still work; carry on */ }

    const ta = document.getElementById('send_textarea');
    if (!ta) return;
    const current = ta.value;
    // Pressing again right after a generation = another variant from the same draft.
    const draft = (lastOutput !== null && current === lastOutput) ? (lastDraft ?? '') : current.trim();
    const before = current;

    const ac = new AbortController();
    running = ac;
    setButtonsBusy(true);
    ta.classList.add('wfm-writing');
    try {
        const messages = [
            { role: 'system', content: systemPrompt() },
            { role: 'user', content: buildContext(draft) },
        ];
        const raw = await callModel(messages, ac.signal, text => {
            ta.value = cleanOutput(text, c.name1);
            ta.dispatchEvent(new Event('input', { bubbles: true }));
        });
        let out = cleanOutput(raw, c.name1);
        if (!out) throw new Error('The model returned an empty message.');
        if (settings().language === 'en' && /[\u0400-\u04FF]/.test(out)) {
            // The model copied the mixed-language habit — ask it once to fix the language.
            const fixed = await callModel([
                ...messages,
                { role: 'assistant', content: raw },
                { role: 'user', content: 'Your message contains non-English (Cyrillic) text. Rewrite the whole message entirely in English, keeping its meaning, formatting and length. Output only the message.' },
            ], ac.signal, text => {
                ta.value = cleanOutput(text, c.name1);
                ta.dispatchEvent(new Event('input', { bubbles: true }));
            });
            out = cleanOutput(fixed, c.name1) || out;
        }
        ta.value = out;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        lastDraft = draft;
        lastOutput = out;
        ta.focus();
    } catch (err) {
        ta.value = before; // restore the user's text
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        if (!(ac.signal.aborted || err?.name === 'AbortError')) {
            console.error(LOG, err);
            toast('error', err?.message || String(err));
        }
    } finally {
        running = null;
        setButtonsBusy(false);
        ta.classList.remove('wfm-writing');
    }
}

// --------------------------------------------------------------------------------------------
// UI
// --------------------------------------------------------------------------------------------

function addButtons() {
    const right = document.getElementById('rightSendForm');
    if (right && !right.querySelector('.wfm-btn')) {
        const btn = el('div', {
            class: 'wfm-btn fa-solid fa-feather-pointed interactable', tabindex: '0',
            title: 'Write for me (as your persona)',
            onclick: () => writeForMe(),
        });
        const ref = document.getElementById('mes_impersonate') ?? document.getElementById('send_but');
        ref ? ref.before(btn) : right.prepend(btn);
    }
    const menu = document.getElementById('extensionsMenu');
    if (menu && !document.getElementById('wfm_menu_item')) {
        menu.append(el('div', {
            id: 'wfm_menu_item', class: 'list-group-item flex-container flexGap5 interactable', tabindex: '0',
            onclick: () => writeForMe(),
        }, el('i', { class: 'fa-solid fa-feather-pointed extensionsMenuExtensionButton' }), el('span', { text: 'Write for me' })));
    }
}

function buildSettings() {
    const s = settings();
    const container = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!container || document.getElementById('wfm-settings')) return;

    const profileSel = el('select', { class: 'text_pole' });
    const fill = () => {
        profileSel.replaceChildren(el('option', { value: '', text: '— choose a connection profile —' }),
            ...profiles().map(p => el('option', { value: p.id, text: `${p.name}${p.model ? ` (${p.model})` : ''}` })));
        profileSel.value = s.profileId || '';
    };
    fill();
    profileSel.addEventListener('focus', fill);
    profileSel.addEventListener('change', () => { s.profileId = profileSel.value; save(); });

    const langSel = el('select', { class: 'text_pole' },
        el('option', { value: 'en', text: 'English (always)' }),
        el('option', { value: 'ru', text: 'Русский (always)' }),
        el('option', { value: 'auto', text: 'Same as my messages' }));
    langSel.value = s.language;
    langSel.addEventListener('change', () => { s.language = langSel.value; save(); });

    const lenSel = el('select', { class: 'text_pole' },
        el('option', { value: 'auto', text: 'Like my own messages' }),
        el('option', { value: 'short', text: 'Short (1–3 sentences)' }),
        el('option', { value: 'medium', text: 'One paragraph' }),
        el('option', { value: 'long', text: '2–3 paragraphs' }));
    lenSel.value = s.length;
    lenSel.addEventListener('change', () => { s.length = lenSel.value; save(); });

    const hist = el('input', { type: 'number', class: 'text_pole', min: '2', max: '200', value: String(s.historyMessages) });
    hist.addEventListener('change', () => { s.historyMessages = Math.max(2, Math.min(200, Number(hist.value) || 30)); hist.value = s.historyMessages; save(); });

    const maxTok = el('input', { type: 'number', class: 'text_pole', min: '300', max: '32000', step: '100', value: String(s.maxTokens) });
    maxTok.addEventListener('change', () => { s.maxTokens = Math.max(300, Number(maxTok.value) || 3000); maxTok.value = s.maxTokens; save(); });

    const sysTa = el('textarea', { class: 'text_pole textarea_compact', rows: '10' });
    sysTa.value = (s.systemPrompt && s.systemPrompt.trim()) ? s.systemPrompt : DEFAULT_SYSTEM;
    sysTa.addEventListener('input', () => { s.systemPrompt = sysTa.value === DEFAULT_SYSTEM ? '' : sysTa.value; save(); });
    const reset = el('div', { class: 'menu_button wfm-small', onclick: () => { s.systemPrompt = ''; sysTa.value = DEFAULT_SYSTEM; save(); } },
        el('i', { class: 'fa-solid fa-rotate-left' }), ' Reset');

    container.append(el('div', { id: 'wfm-settings', class: 'wfm-settings' },
        el('div', { class: 'inline-drawer' },
            el('div', { class: 'inline-drawer-toggle inline-drawer-header' },
                el('b', {}, '🪶 Write for Me'),
                el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' })),
            el('div', { class: 'inline-drawer-content' },
                el('small', { class: 'wfm-muted', text: 'The 🪶 button next to Send writes your next message as your persona and puts it into the message box. Empty box: the model decides what you do. Text in the box: used as a draft or direction. Press again for another variant; press while writing to stop.' }),
                el('label', { text: 'Connection profile' }), profileSel,
                el('small', { class: 'wfm-muted', text: 'Use a profile with a neutral preset (e.g. Default). A roleplay preset that says "never write for {{user}}" makes the model write nonsense.' }),
                el('label', { text: 'Language' }), langSel,
                el('label', { text: 'Length' }), lenSel,
                el('label', { text: 'Chat messages to include' }), hist,
                el('label', { text: 'Max response tokens' }), maxTok,
                el('div', { class: 'wfm-row' }, el('label', { text: 'System prompt' }), reset), sysTa,
                el('small', { class: 'wfm-muted', text: '{{language}} and {{length}} are replaced with the rules for the chosen options.' }),
            ))));
}

(function init() {
    settings();
    buildSettings();
    addButtons();
    // The send form is static, but re-check once the UI has fully loaded.
    setTimeout(addButtons, 1500);
    console.log(LOG, 'loaded');
})();
