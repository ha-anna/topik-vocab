'use strict';
/* =========================================================
   TOPIK 단어 — spaced-repetition vocab trainer (offline PWA)
   ========================================================= */
const KEY = 'topik-vocab-v11';
const MIN = 60e3, HOUR = 36e5, DAY = 864e5;
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const isHan = ch => /[㐀-鿿豈-﫿]/.test(ch);

// iPad (incl. iPadOS that reports itself as a Mac) or other large touch screen → handwriting quiz on by default
const IS_TABLET = navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) >= 700;
const DEFAULTS = {
  examDate: '2027-01-10', newPerDay: 60, batch: 10, followPlan: true, rate: 0.9, voice: '',
  autoplay: true, speakMeaning: false, examMode: true, mapHide: false,
  modes: { flash: true, mc: true, listen: true, type: true, cloze: true, hand: IS_TABLET },
};
const MODE_LABEL = {
  flash: ['낱말 카드', 'Flashcard: Korean → recall meaning, grade yourself'],
  mc: ['뜻 고르기', 'Meaning: Korean → pick the meaning'],
  listen: ['듣기', 'Listening: hear the word → pick the meaning'],
  type: ['쓰기', 'Recall: meaning → type the Korean word'],
  cloze: ['빈칸 채우기', 'Sentence: fill the blank in an example sentence'],
  hand: ['손글씨', 'Handwriting: meaning → write the Korean with Apple Pencil (or a finger), then check yourself'],
};
const ST = {
  new: ['처음', 'New · not studied yet'],
  learning: ['익히는 중', 'Learning · short steps (minutes)'],
  weak: ['모름', "Don't know · missed last time or keeps slipping"],
  young: ['복습 중', 'Reviewing · interval under 7 days'],
  known: ['앎', 'Known · interval 7+ days'],
};
const ST_ORDER = ['new', 'learning', 'weak', 'young', 'known'];

/* ---------- state ---------- */
let S = load();
function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
  s = s || {};
  s.cards = s.cards || {}; s.log = s.log || {}; s.custom = s.custom || [];
  s.settings = Object.assign({}, DEFAULTS, s.settings || {});
  s.settings.modes = Object.assign({}, DEFAULTS.modes, s.settings.modes || {});
  return s;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save progress (storage blocked?)'); } }

/* ---------- words + hanja index ---------- */
let WORDS = [], BY = {}, HIDX = {};
const HANJA = {};
HANJA_DATA.trim().split('\n').forEach(l => { const [c, g, m] = l.split('|'); HANJA[c] = { g, m }; });
let DECK = []; // rows from words.csv
function parseCSV(t) {
  t = t.replace(/^﻿/, '');
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift().map(h => h.trim());
  return rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}
// mark the target word inside the example sentence so it can be blanked in "fill the sentence"
function bracketTarget(k, e) {
  if (!e || e.includes('[')) return e;
  const c = [k];
  for (const suf of ['하다', '되다', '시키다', '스럽다', '롭다', '다']) if (k.endsWith(suf) && k.length > suf.length) c.push(k.slice(0, -suf.length));
  const stem = [...k.replace(/다$/, '')]; if (stem.length >= 3) c.push(stem.slice(0, -1).join(''));
  for (const s of c) { const i = e.indexOf(s); if (i >= 0) return e.slice(0, i) + '[' + s + ']' + e.slice(i + s.length); }
  return e;
}
function rowToWord(r) {
  const k = r.word || r.korean || r.k;
  return {
    k, m: r.meaning || r.m || '', h: (r.hanja || '').replace(/[^㐀-鿿豈-﫿]/g, ''),
    p: r.pos || '', e: bracketTarget(k, r.example_ko || ''), t: r.example_translation || '',
    col: r.collocation || '', grade: r.nikl_grade || '', cat: r.category || '', pri: r.priority || '',
    date: r.study_date || '', order: +r.order || 0,
  };
}
function buildWords() {
  WORDS = []; BY = {}; HIDX = {};
  const add = (w, custom) => {
    if (!w.k || BY[w.k]) return;
    w.custom = custom; w.h = w.h || ''; w.e = w.e || ''; w.t = w.t || ''; w.p = w.p || '';
    WORDS.push(w); BY[w.k] = w;
    [...new Set([...w.h])].forEach(ch => { if (isHan(ch)) (HIDX[ch] = HIDX[ch] || []).push(w.k); });
  };
  DECK.map(rowToWord).sort((a, b) => (a.order || 1e9) - (b.order || 1e9)).forEach(w => add(w, false));
  S.custom.forEach(w => add({ ...w, e: bracketTarget(w.k, w.e) }, true));
  // recorded clips (tools/gen_audio.py): audio/w|c|e/<order>.mp3 for each deck word, collocation, example
  CLIP = {};
  WORDS.forEach(w => {
    if (w.custom || !w.order) return;
    const put = (t, kind) => { t = cleanTTS(t); if (t && !CLIP[t]) CLIP[t] = `audio/${kind}/${w.order}.mp3`; };
    put(w.k, 'w'); put(w.col, 'c'); put(w.e, 'e');
  });
}
let CLIP = {};
const cleanTTS = t => String(t || '').replace(/[\[\]]/g, '').trim();
const AUDIO_CACHE = 'topik-audio-1';
// Korean syllable helpers, so 理 reads as 리 in 관리 but 이 in 이유 (두음법칙)
const SB = 0xAC00;
const syl = s => { const c = s.charCodeAt(0) - SB; return c < 0 || c > 11171 ? null : { i: Math.floor(c / 588), rest: c % 588 }; };
function sameSound(a, b) {
  if (a === b) return true; const x = syl(a), y = syl(b); if (!x || !y || x.rest !== y.rest) return false;
  const soft = [2, 5, 11]; // ㄴ ㄹ ㅇ
  return soft.includes(x.i) && soft.includes(y.i);
}
// syllable that a hanja char is read as inside a given word
function readingIn(ch, k) {
  const w = BY[k], hs = [...w.h], ks = [...w.k], i = hs.indexOf(ch);
  const dict = HANJA[ch] ? HANJA[ch].g.split(' ').pop() : '';
  if (i >= 0 && ks[i] && (!dict || sameSound(ks[i], dict))) return ks[i];
  if (dict) { const f = ks.find(s => sameSound(s, dict)); return f || dict; }
  return i >= 0 ? ks[i] || '' : '';
}
function readingOf(ch) {
  if (HANJA[ch]) return HANJA[ch].g.split(' ').pop();
  const k = (HIDX[ch] || [])[0]; return k ? readingIn(ch, k) : '';
}

/* ---------- time ---------- */
const OFFSET = 4 * HOUR; // the "day" rolls over at 4am
function dayStart(t = Date.now()) { const d = new Date(t - OFFSET); d.setHours(0, 0, 0, 0); return d.getTime() + OFFSET; }
function dayKey(t = Date.now()) { const d = new Date(t - OFFSET); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function examDate() { const [y, m, d] = S.settings.examDate.split('-').map(Number); return new Date(y, m - 1, d); }
function daysLeft() { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((examDate() - t) / DAY); }
function fmtExam(d) { return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`; }
function fmtIvl(ms) {
  if (ms < HOUR) return Math.max(1, Math.round(ms / MIN)) + 'm';
  if (ms < DAY) return Math.round(ms / HOUR) + 'h';
  const d = Math.round(ms / DAY); return d < 60 ? d + 'd' : Math.round(d / 30) + 'mo';
}
function fmtShort(iso) { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(y, m - 1, d); return `${m}/${d} (${'일월화수목금토'[dt.getDay()]})`; }
function todayISO() { return dayKey(); }
// study plan from the CSV's study_date column
function planInfo() {
  const dated = WORDS.filter(w => w.date);
  if (!dated.length) return null;
  const today = todayISO();
  const dates = [...new Set(dated.map(w => w.date))].sort();
  const dueNew = dated.filter(w => w.date <= today && getCard(w.k).state === 'new');
  const todays = dated.filter(w => w.date === today);
  const dayIdx = dates.indexOf(today);
  return {
    first: dates[0], last: dates[dates.length - 1], days: dates.length, dayIdx,
    upTo: dated.filter(w => w.date <= today).length, dueNew,
    todayTotal: todays.length, todayLeft: todays.filter(w => getCard(w.k).state === 'new').length,
    behind: dueNew.filter(w => w.date < today).length,
  };
}
function todayLog() { return S.log[dayKey()] = S.log[dayKey()] || { r: 0, ok: 0, n: 0 }; }

/* ---------- SRS (Anki-style SM-2 with learning steps) ---------- */
const STEPS = [1, 10];      // learning steps, minutes
const RE_STEPS = [10];      // relearning steps after a lapse
const FINAL_PASS_START = 4;  // days left when the final review pass begins (Jan 6 for a Jan 10 exam)
const REST_DAYS = 1;         // days before the exam kept free of reviews (Jan 9)
const AIM_WINDOW = 4;        // days before the final pass when intervals start aiming at it
const blank = () => ({ state: 'new', due: 0, ivl: 0, ease: 2.5, step: 0, reps: 0, lapses: 0, right: 0, wrong: 0, last: 0, lastOk: null });
const getCard = k => S.cards[k] || blank();
const card = k => S.cards[k] || (S.cards[k] = blank());

function capIvl(d) {
  if (!S.settings.examMode) return d;
  const dl = daysLeft(); if (dl <= 0) return d;
  // reviewed during the final pass: next due on exam day, so it won't repeat
  if (dl <= FINAL_PASS_START) return dl;
  // close to the final pass: land the next review on a random day inside it
  if (dl <= FINAL_PASS_START + AIM_WINDOW) {
    const target = REST_DAYS + 1 + Math.floor(Math.random() * (FINAL_PASS_START - REST_DAYS));
    return Math.max(1, Math.min(d, dl - target));
  }
  // earlier: keep every word cycling, max interval ≈ a third of the time left
  return Math.min(d, Math.max(1, Math.round(dl / 3)));
}
function schedule(c0, r, now = Date.now()) {
  const c = { ...c0 };
  c.reps++; c.last = now;
  const learning = c.state === 'new' || c.state === 'learning' || c.state === 'relearning';
  if (learning) {
    const relearn = c.state === 'relearning';
    const steps = relearn ? RE_STEPS : STEPS;
    if (c.state === 'new') c.state = 'learning';
    const graduate = days => { c.state = 'review'; c.ivl = capIvl(days); c.due = dayStart(now) + c.ivl * DAY; c.step = 0; };
    if (r === 1) { c.step = 0; c.due = now + steps[0] * MIN; }
    else if (r === 2) { c.due = now + steps[Math.min(c.step, steps.length - 1)] * MIN * 1.5; }
    else if (r === 3) {
      c.step++;
      if (c.step >= steps.length) graduate(relearn ? Math.max(1, c.ivl) : 1);
      else c.due = now + steps[c.step] * MIN;
    } else graduate(relearn ? Math.max(2, c.ivl + 1) : 3);
  } else {
    let ivl = c.ivl;
    if (r === 1) {
      c.lapses++; c.ease = Math.max(1.3, c.ease - .2);
      c.ivl = Math.max(1, Math.round(ivl * .4)); c.state = 'relearning'; c.step = 0;
      c.due = now + RE_STEPS[0] * MIN; return c;
    }
    if (r === 2) { ivl = Math.max(ivl + 1, ivl * 1.2); c.ease = Math.max(1.3, c.ease - .15); }
    if (r === 3) ivl = Math.max(ivl + 1, ivl * c.ease);
    if (r === 4) { ivl = Math.max(ivl + 2, ivl * c.ease * 1.3); c.ease += .15; }
    if (ivl >= 3) ivl *= .95 + Math.random() * .1; // fuzz so words don't clump
    c.ivl = capIvl(Math.round(ivl));
    c.due = dayStart(now) + c.ivl * DAY;
  }
  return c;
}
function preview(k, r) { const now = Date.now(); const c = schedule(getCard(k), r, now); return fmtIvl(Math.max(MIN, c.due - now)); }
function grade(k, r) {
  const c = schedule(getCard(k), r);
  const ok = r > 1;
  c.right = (c.right || 0) + (ok ? 1 : 0); c.wrong = (c.wrong || 0) + (ok ? 0 : 1); c.lastOk = ok;
  S.cards[k] = c;
  const t = todayLog(); t.r++; if (ok) t.ok++;
  save(); return c;
}
function introduce(k) {
  const c = card(k);
  if (c.state !== 'new') return;
  c.state = 'learning'; c.step = 0; c.due = Date.now(); c.introduced = Date.now();
  todayLog().n++; save();
}
function status(k) {
  const c = getCard(k);
  if (c.state === 'new') return 'new';
  if (c.lastOk === false || c.lapses >= 3) return 'weak';
  if (c.state !== 'review') return 'learning';
  return c.ivl >= 7 ? 'known' : 'young';
}
const isDue = (k, ahead = 0) => { const c = S.cards[k]; return c && c.state !== 'new' && c.due <= Date.now() + ahead; };
function dueKeys() { return WORDS.map(w => w.k).filter(k => isDue(k)).sort((a, b) => S.cards[a].due - S.cards[b].due); }
function countStatus(keys = WORDS.map(w => w.k)) { const o = { new: 0, learning: 0, weak: 0, young: 0, known: 0 }; keys.forEach(k => o[status(k)]++); return o; }
function nextDue() { const now = Date.now(); let m = Infinity; for (const k in S.cards) { const c = S.cards[k]; if (BY[k] && c.state !== 'new' && c.due > now) m = Math.min(m, c.due); } return m === Infinity ? null : m; }
function forecast(n) {
  const out = Array(n).fill(0), today = dayStart();
  for (const k in S.cards) {
    const c = S.cards[k]; if (!BY[k] || c.state === 'new') continue;
    const d = c.due <= Date.now() ? 0 : Math.floor((dayStart(c.due) - today) / DAY);
    if (d < n) out[Math.max(0, d)]++;
  }
  return out;
}
function streak() {
  let n = 0, t = Date.now();
  if (!(S.log[dayKey(t)] || {}).r) t -= DAY;
  while ((S.log[dayKey(t)] || {}).r) { n++; t -= DAY; }
  return n;
}

/* ---------- text-to-speech (free, built into the phone) ---------- */
const TTS = { ok: 'speechSynthesis' in window, voices: [] };
function loadVoices() { if (TTS.ok) TTS.voices = speechSynthesis.getVoices(); }
if (TTS.ok) { loadVoices(); speechSynthesis.onvoiceschanged = () => { loadVoices(); if (view === 'settings') render(); }; }
const koVoices = () => TTS.voices.filter(v => /^ko/i.test(v.lang));
const hasKo = () => TTS.ok && (koVoices().length > 0 || TTS.voices.length === 0);
// rank voices: neural/online (Edge "Natural", Chrome "Google") and iOS/macOS Premium/Enhanced sound far better
function voiceScore(v) {
  const n = v.name;
  if (/natural|neural|online/i.test(n)) return 5;
  if (/premium/i.test(n)) return 4;
  if (/enhanced|향상/i.test(n)) return 3;
  if (/google/i.test(n)) return 2;
  return v.localService === false ? 1 : 0;
}
function bestKo() { return koVoices().slice().sort((a, b) => voiceScore(b) - voiceScore(a))[0]; }
function pickVoice(lang) {
  if (lang.startsWith('ko')) { const vs = koVoices(); return vs.find(v => v.voiceURI === S.settings.voice) || bestKo(); }
  return TTS.voices.find(v => /^en[-_]US/i.test(v.lang)) || TTS.voices.find(v => /^en/i.test(v.lang));
}
// Phones are picky: iOS drops an utterance spoken right after cancel(), Chrome on Android can get stuck "paused",
// and both may garbage-collect an utterance mid-sentence unless something keeps a reference to it.
TTS.live = [];
function speakDevice(text, lang = 'ko-KR', queue = false) {
  if (!TTS.ok || !text) return;
  if (!TTS.voices.length) loadVoices();
  const u = new SpeechSynthesisUtterance(String(text).replace(/[\[\]]/g, ''));
  u.lang = lang; const v = pickVoice(lang); if (v) u.voice = v;
  u.rate = lang.startsWith('ko') ? S.settings.rate : 1;
  u.onend = u.onerror = () => { TTS.live = TTS.live.filter(x => x !== u); };
  TTS.live.push(u); if (TTS.live.length > 6) TTS.live.splice(0, TTS.live.length - 6);
  const busy = speechSynthesis.speaking || speechSynthesis.pending;
  if (!queue && busy) { speechSynthesis.cancel(); setTimeout(() => { speechSynthesis.resume(); speechSynthesis.speak(u); }, 80); return; }
  speechSynthesis.resume(); speechSynthesis.speak(u);
}
// iOS only allows speech that starts inside a tap; speak one silent utterance on the first touch to unlock it
// Recorded neural-voice clips first (same on every phone); the device voice is only a fallback (e.g. your own added words)
const PLAYER = new Audio(); PLAYER.preload = 'auto';
let afterClip = null, unlocking = false;
PLAYER.addEventListener('ended', () => { const f = afterClip; afterClip = null; if (f) f(); });
function stopAudio() {
  unlocking = false; afterClip = null; PLAYER.pause();
  if (TTS.ok && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
}
function speak(text, lang = 'ko-KR', queue = false) {
  const t = cleanTTS(text); if (!t) return;
  const url = lang.startsWith('ko') ? CLIP[t] : null;
  const clipBusy = !PLAYER.paused && !PLAYER.ended && !unlocking;
  if (queue && clipBusy) { afterClip = () => speak(t, lang); return; }
  if (!url) { if (!queue) { afterClip = null; PLAYER.pause(); } speakDevice(t, lang, queue); return; }
  stopAudio();
  PLAYER.muted = false; PLAYER.src = url;
  PLAYER.playbackRate = Math.min(1.6, Math.max(0.5, S.settings.rate / 0.9));
  PLAYER.play().catch(() => speakDevice(t, lang));
}
// iOS only allows sound that starts inside a tap: on the first touch, silently start both audio paths to unlock them
function unlockTTS() {
  if (TTS.unlocked) return; TTS.unlocked = true;
  if (TTS.ok) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; TTS.live.push(u); speechSynthesis.speak(u); }
  if (PLAYER.paused && !PLAYER.src) {
    unlocking = true; PLAYER.muted = true; PLAYER.src = 'audio/w/1.mp3';
    PLAYER.play().then(() => { if (unlocking) { PLAYER.pause(); unlocking = false; } PLAYER.muted = false; })
      .catch(() => { unlocking = false; PLAYER.muted = false; });
  }
}
['touchend', 'click'].forEach(ev => document.addEventListener(ev, unlockTTS, { capture: true, passive: true }));
function sayWord(k, meaning = false) { const w = BY[k]; speak(w.k); if (meaning && S.settings.speakMeaning) speak(w.m, 'en-US', true); }

/* ---------- small UI helpers ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2200); }
const SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const sayBtn = text => `<button class="say" data-act="say" data-v="${esc(text)}" aria-label="Play audio">${SPK}</button>`;
const exHTML = e => esc(e).replace(/\[(.+?)\]/, '<mark>$1</mark>');
const posName = p => ({ n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb', '명': 'noun', '동': 'verb', '형': 'adjective', '부': 'adverb', '관': 'determiner', '감': 'interjection', '대': 'pronoun', '수': 'numeral' }[p] || p || '');
const pill = k => { const s = status(k); return `<span class="pill bg-${s}">${ST[s][0]}</span>`; };

function hanjaBreakdown(k) {
  const w = BY[k];
  return [...w.h].filter(isHan).map(ch => {
    const H = HANJA[ch] || {}; const n = (HIDX[ch] || []).length;
    return `<button data-act="map" data-v="${esc(ch)}"><b>${esc(ch)}</b>
      <span class="hm1">${esc(readingIn(ch, k))} · ${esc(H.g || '')}</span>
      <span class="hm2">${esc(H.m || '')}</span><em>${n} word${n === 1 ? '' : 's'} ›</em></button>`;
  }).join('');
}
function relatedKeys(k) {
  const w = BY[k], seen = new Set([k]), out = [];
  [...w.h].filter(isHan).forEach(ch => (HIDX[ch] || []).forEach(o => { if (!seen.has(o)) { seen.add(o); out.push(o); } }));
  return out;
}
function wordHTML(k, compact = false) {
  const w = BY[k], c = getCard(k);
  const rel = relatedKeys(k);
  const relShown = compact ? rel.slice(0, 8) : rel;
  let h = `<div class="wd-head"><div>
      <div class="wd-ko">${esc(w.k)} ${sayBtn(w.k)}</div>
      ${w.h ? `<div class="wd-hj">${esc(w.h)}</div>` : ''}
    </div>${compact ? '' : pill(k)}</div>
    <div class="wd-mean">${esc(w.m)}${w.p ? `<small>${esc(posName(w.p))}</small>` : ''}</div>
    ${w.col ? `<div class="col"><span>자주 쓰는 말</span> <b>${esc(w.col)}</b> ${sayBtn(w.col)}</div>` : ''}
    ${!compact && (w.cat || w.date || w.grade) ? `<div class="meta">${[w.cat, w.grade && w.grade !== 'Not in source' ? 'NIKL ' + w.grade : '', w.date ? 'plan: ' + fmtShort(w.date) : ''].filter(Boolean).map(esc).join(' · ')}</div>` : ''}`;
  if (w.e) h += `<div class="ex"><div class="exk">${exHTML(w.e)}</div>${w.t ? `<div class="exe">${esc(w.t)}</div>` : ''}<button class="say" data-act="sayEx" data-v="${esc(k)}" aria-label="Play sentence">${SPK}</button></div>`;
  if (w.h && [...w.h].some(isHan)) h += `<div class="sec">한자 풀이<small>Hanja · tap to open</small></div><div class="hb">${hanjaBreakdown(k)}</div>`;
  if (relShown.length) h += `<div class="sec">같은 한자 낱말<small>Related words</small></div><div class="rel">${relShown.map(o => `<button data-act="word" data-v="${esc(o)}"><span class="dot bg-${status(o)}"></span> ${esc(o)} <small>${esc(BY[o].m)}</small></button>`).join('')}</div>`;
  if (!compact) {
    const nd = c.state === 'new' ? '—' : c.due <= Date.now() ? 'now' : fmtIvl(c.due - Date.now());
    h += `<div class="sec">학습 기록<small>Progress</small></div><div class="kv">
      <div><b>${c.right + c.wrong}</b><span>reviews</span></div>
      <div><b class="c-known">${c.right}</b><span>correct</span></div>
      <div><b class="c-weak">${c.wrong}</b><span>wrong</span></div>
      <div><b>${nd}</b><span>next</span></div></div>
      <div class="row-btns" style="margin-top:14px">
        ${c.state !== 'review' || c.lastOk === false ? `<button class="btn sm" data-act="markKnown" data-v="${esc(k)}">✓ I already know this</button>` : ''}
        ${c.state !== 'new' ? `<button class="btn sm" data-act="resetWord" data-v="${esc(k)}">Reset</button>` : ''}
        ${w.custom ? `<button class="btn sm" data-act="delWord" data-v="${esc(k)}">Delete word</button>` : ''}
      </div>`;
  }
  return h;
}

/* ---------- views ---------- */
const VIEW = $('#view');
let view = 'home', mapStack = [], wFilter = 'all', wQuery = '', hQuery = '', wCat = '', wDay = '';
function go(v) {
  view = v;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === (v === 'map' ? 'hanja' : v)));
  render(); window.scrollTo(0, 0);
}
function render() { ({ home: renderHome, words: renderWords, hanja: renderHanja, map: renderMap, settings: renderSettings })[view](); }

function renderHome() {
  const dl = daysLeft(), total = WORDS.length, cnt = countStatus();
  const due = dueKeys().length, t = todayLog();
  const plan = S.settings.followPlan ? planInfo() : null;
  const newLeft = plan ? plan.dueNew.length : Math.min(cnt.new, Math.max(0, S.settings.newPerDay - t.n));
  const today = todayISO();
  const learnSub = !plan ? `${cnt.new} unseen · ${t.n} learned today`
    : plan.dueNew.length ? (plan.behind ? `${plan.behind} from earlier days + today's plan` : `today's plan · ${t.n} learned today`)
    : today < plan.first ? `plan starts ${fmtShort(plan.first)} — tap to learn ahead`
    : cnt.new ? `today's plan done ✓ — tap to learn ahead` : 'all words started ✓';
  const acc = t.r ? Math.round(t.ok / t.r * 100) + '%' : '—';
  const nd = nextDue(), fc = forecast(7), fmax = Math.max(1, ...fc);
  const runway = Math.max(1, dl - 3);
  const pace = cnt.new ? Math.ceil(cnt.new / runway) : 0;
  const dd = dl > 0 ? `D-${dl}` : dl === 0 ? 'D-DAY' : `D+${-dl}`;
  const sub = dl > 1 ? `시험까지 ${dl}일 · ${dl} days to go` : dl === 1 ? '내일이 시험이에요 · light review, early sleep' : dl === 0 ? '오늘이에요. 화이팅!' : 'Exam done — keep the words alive.';
  const pct = n => (n / total * 100).toFixed(1);
  const days = ['오늘', '내일'];
  for (let i = 2; i < 7; i++) days.push('일월화수목금토'[new Date(Date.now() + i * DAY - OFFSET).getDay()]);
  VIEW.innerHTML = `
  <section class="hero">
    <div class="hero-main">
      <div class="hero-top"><span class="eyebrow">한국어능력시험 II</span><span>${fmtExam(examDate())}</span></div>
      <div class="dday">${dd}</div>
      <div class="hero-sub">${sub}</div>
      <div class="kbar"><i style="width:${pct(cnt.known)}%"></i><i class="y" style="width:${pct(cnt.young)}%"></i></div>
      <div class="hero-foot">앎 ${cnt.known} · 복습 중 ${cnt.young} · 전체 ${total}</div>
    </div>
    <div class="hero-side"><div class="vert">訓民正音</div><div class="vert-ko">훈민정음</div><div class="seal">語</div></div>
  </section>
  <div class="actions">
    <button class="big primary" data-act="review"><span class="n">${due}</span><span class="lbl">복습<span class="en">Review</span></span>
      <small>${due ? 'due now — do these first' : nd ? 'next one in ' + fmtIvl(nd - Date.now()) : 'nothing scheduled yet'}</small></button>
    <button class="big" data-act="learn"><span class="n">${newLeft}</span><span class="lbl">새 낱말<span class="en">Learn</span></span>
      <small>${learnSub}</small></button>
  </div>
  <section class="card"><h3>오늘<span class="en">Today</span></h3><div class="stats4">
    <div><b>${t.r}</b><span>복습</span></div><div><b>${acc}</b><span>정답률</span></div>
    <div><b>${t.n}</b><span>새 낱말</span></div><div><b>${streak()}</b><span>연속 일수</span></div></div></section>
  <section class="card"><h3>나의 낱말<span class="en">Your words</span></h3>
    <div class="sbar">${ST_ORDER.map(s => `<i class="bg-${s}" style="width:${pct(cnt[s])}%"></i>`).join('')}</div>
    ${ST_ORDER.map(s => `<button class="srow" data-act="filterWords" data-v="${s}"><span class="dot bg-${s}"></span><span><span class="t">${ST[s][0]}</span><small>${ST[s][1]}</small></span><b>${cnt[s]}</b></button>`).join('')}
  </section>
  <section class="card"><h3>다가오는 복습<span class="en">Upcoming</span></h3>
    <div class="fc">${fc.map((n, i) => `<div><b>${n || ''}</b><i style="height:${n / fmax * 80}%"></i>${days[i]}</div>`).join('')}</div>
  </section>
  ${plan ? planCard(plan, cnt) : ''}
  ${!plan && cnt.new && dl > 0 ? `<section class="card"><h3>학습 속도<span class="en">Pace</span></h3>
    <p style="margin:0 0 12px">To meet all <b>${cnt.new}</b> remaining words with 3 days of buffer before the exam, learn about <b>${pace}/day</b>.
    You're set to <b>${S.settings.newPerDay}/day</b>.</p>
    ${pace !== S.settings.newPerDay ? `<button class="btn sm" data-act="setPace" data-v="${pace}">Set to ${pace}/day</button>` : '<span class="muted small">✓ You\'re on pace.</span>'}
  </section>` : ''}
  <p class="muted small" style="text-align:center;margin-top:18px">Tip: reviews first, then new words. Little and every day beats cramming.</p>`;
}

function planCard(p, cnt) {
  const today = todayISO();
  const started = WORDS.filter(w => w.date && getCard(w.k).state !== 'new').length;
  const total = WORDS.filter(w => w.date).length;
  const dates = [...new Set(WORDS.filter(w => w.date).map(w => w.date))].sort();
  const cells = dates.map(d => {
    const ws = WORDS.filter(w => w.date === d), done = ws.filter(w => getCard(w.k).state !== 'new').length;
    const cls = done === ws.length ? 'full' : d < today ? 'late' : d === today ? 'now' : '';
    return `<div class="pd ${cls}" title="${d}: ${done}/${ws.length}"><i style="height:${done / ws.length * 100}%"></i><span>${+d.slice(8)}</span></div>`;
  }).join('');
  let line;
  if (today < p.first) line = `Your plan starts <b>${fmtShort(p.first)}</b> (${Math.round((new Date(p.first) - new Date(today)) / DAY)} days away). Learning ahead now makes the plan lighter later.`;
  else if (today > p.last) line = p.dueNew.length ? `Plan finished on ${fmtShort(p.last)} — <b>${p.dueNew.length}</b> planned words still unstarted.` : `Plan complete! Every planned word is in review. 🎉`;
  else line = `Day <b>${p.dayIdx + 1}</b> of ${p.days} · today: <b>${p.todayTotal - p.todayLeft}/${p.todayTotal}</b> new words started${p.behind ? ` · <b style="color:var(--bad)">${p.behind} behind</b>` : ''}.`;
  return `<section class="card"><h3>학습 계획<span class="en">Plan · ${started}/${total}</span></h3>
    <p style="margin:0 0 12px">${line}</p><div class="plan">${cells}</div>
    <p class="muted small" style="margin:8px 0 0">${fmtShort(p.first)} → ${fmtShort(p.last)} · bars fill as you learn each day's words</p></section>`;
}
function renderWords() {
  VIEW.innerHTML = `<div class="ph"><h1>낱말</h1><span class="en">Words</span></div>
  <input class="search" id="wq" type="search" placeholder="Search 한국어, 漢字, or English" value="${esc(wQuery)}" autocomplete="off">
  <div class="chips">${['all', 'due', ...ST_ORDER].map(f => `<button class="chip ${wFilter === f ? 'on' : ''}" data-act="wf" data-v="${f}">${f === 'all' ? 'All' : f === 'due' ? 'Due' : `<span class="dot bg-${f}"></span>${ST[f][0]}`}</button>`).join('')}</div>
  <div class="selrow"><select id="wcat"><option value="">All categories</option>${[...new Set(WORDS.map(w => w.cat).filter(Boolean))].map(c => `<option ${c === wCat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
  <select id="wday"><option value="">All plan days</option>${[...new Set(WORDS.map(w => w.date).filter(Boolean))].sort().map(d => `<option value="${d}" ${d === wDay ? 'selected' : ''}>${fmtShort(d)}${d === todayISO() ? ' · today' : ''}</option>`).join('')}</select></div>
  <div id="wlist"></div>`;
  $('#wq').addEventListener('input', e => { wQuery = e.target.value; renderWordList(); });
  $('#wcat').addEventListener('change', e => { wCat = e.target.value; renderWordList(); });
  $('#wday').addEventListener('change', e => { wDay = e.target.value; renderWordList(); });
  renderWordList();
}
function renderWordList() {
  const q = wQuery.trim().toLowerCase();
  let ks = WORDS.map(w => w.k).filter(k => {
    if (wFilter === 'due' && !isDue(k)) return false;
    if (ST[wFilter] && status(k) !== wFilter) return false;
    const w = BY[k];
    if (wCat && w.cat !== wCat) return false;
    if (wDay && w.date !== wDay) return false;
    if (!q) return true;
    return w.k.includes(q) || w.h.includes(q) || w.m.toLowerCase().includes(q);
  });
  const now = Date.now();
  $('#wlist').innerHTML = ks.length ? `<div class="muted small" style="margin-top:6px">${ks.length} word${ks.length === 1 ? '' : 's'}</div><div class="list">${ks.map(k => {
    const w = BY[k], c = getCard(k);
    const d = c.state === 'new' ? '' : c.due <= now ? '<b style="color:var(--accent)">due</b>' : fmtIvl(c.due - now);
    return `<button class="item" data-act="word" data-v="${esc(k)}"><span class="dot bg-${status(k)}"></span>
      <span class="w">${esc(w.k)}${w.h ? `<span class="hj">${esc(w.h)}</span>` : ''}</span><span class="d">${d}</span>
      <span class="m">${esc(w.m)}</span></button>`;
  }).join('')}</div>` : `<div class="empty">No words here.</div>`;
}

function renderHanja() {
  VIEW.innerHTML = `<div class="ph"><h1>한자</h1><span class="en">Hanja map</span></div>
  <p class="muted small" style="margin:4px 0 0">Sino-Korean words are built from Chinese characters. Learn one character and you can often guess a whole family of words. Tap a character to see its word web.</p>
  <input class="search" id="hq" type="search" placeholder="Search 經, 경, economy…" value="${esc(hQuery)}" autocomplete="off">
  <div class="hgrid" id="hgrid"></div>`;
  $('#hq').addEventListener('input', e => { hQuery = e.target.value; renderHanjaGrid(); });
  renderHanjaGrid();
}
function renderHanjaGrid() {
  const q = hQuery.trim().toLowerCase();
  const chars = Object.keys(HIDX).filter(ch => {
    if (!q) return true; const H = HANJA[ch] || {};
    return ch === q || (H.g || '').includes(q) || (H.m || '').toLowerCase().includes(q) || HIDX[ch].some(k => k.includes(q));
  }).sort((a, b) => HIDX[b].length - HIDX[a].length);
  $('#hgrid').innerHTML = chars.map(ch => `<button class="hz ${HIDX[ch].length < 2 ? 'solo' : ''}" data-act="map" data-v="${esc(ch)}">
    <i>${HIDX[ch].length}</i><b>${esc(ch)}</b><small>${esc(readingOf(ch))} · ${esc(((HANJA[ch] || {}).m || '').split(/[;,]/)[0])}</small></button>`).join('') || '<div class="empty">No match.</div>';
}

function openMap(ch) {
  if (sess) { // during a study session, show the web in a sheet on top
    const sh = $('#sheet');
    openSheet(`${mapHTML(ch, true)}<button class="btn block" data-act="closeSheet" style="margin-top:16px">Back to quiz</button>`);
    return;
  }
  if (view === 'map') { if (mapStack[mapStack.length - 1] !== ch) mapStack.push(ch); }
  else mapStack = [ch];
  closeSheet(); go('map');
}
function renderMap() {
  const ch = mapStack[mapStack.length - 1];
  VIEW.innerHTML = `<div class="ph"><button class="back" data-act="mapBack" aria-label="Back">‹</button><h1>한자 그물</h1><span class="en">Word web</span></div>${mapHTML(ch)}`;
}
function mapHTML(ch, inSession = false) {
  const H = HANJA[ch] || {};
  const ks = HIDX[ch] || [], hide = S.settings.mapHide && !inSession;
  return `
  <div class="map-head"><div class="big-hj">${esc(ch)}</div><div class="hm">
    <b>${esc(H.g || readingOf(ch))}</b><div class="muted">${esc(H.m || '')}</div>
    <div class="small muted">${ks.length} word${ks.length === 1 ? '' : 's'} in your deck</div></div></div>
  <div class="map-wrap">${mapSVG(ch)}${ks.length > 12 ? `<div class="legend">Web shows 12 of ${ks.length} words (ones you struggle with first) — all are listed below.</div>` : ''}
    <div class="legend">${ST_ORDER.map(s => `<span><i class="dot bg-${s}"></i>${ST[s][0]}</span>`).join('')}<span>◯ = linked hanja (tap to jump)</span></div></div>
  ${inSession ? '' : `<div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;gap:10px">
    <label class="toggle"><input type="checkbox" data-set="mapHide" ${hide ? 'checked' : ''}> Guess mode (hide meanings)</label>
    <button class="btn sm primary" data-act="studyFamily" data-v="${esc(ch)}">Study these</button></div>`}
  <div class="list">${ks.map(k => {
    const w = BY[k]; const others = [...w.h].filter(c => isHan(c) && c !== ch);
    return `<div class="item" style="cursor:default"><span class="dot bg-${status(k)}"></span>
      <button class="w" data-act="word" data-v="${esc(k)}" style="text-align:left">${esc(w.k)}<span class="hj">${esc(w.h)}</span></button>
      <span class="d">${sayBtn(w.k)}</span>
      <span class="m">${others.map(o => `${esc(o)} ${esc((HANJA[o] || {}).m?.split(/[;,]/)[0] || '')}`).join(' + ')}${others.length ? ' → ' : ''}<span class="${hide ? 'blur' : ''}" data-act="unblur">${esc(w.m)}</span></span></div>`;
  }).join('')}</div>`;
}
function mapSVG(ch) {
  // big families (e.g. 的) get the 12 most useful words drawn; the full list is below the web
  const MAXN = 12, all = HIDX[ch] || [];
  const rank = k => ({ weak: 0, learning: 1, young: 2, known: 3, new: 4 }[status(k)] * 1e4 + (BY[k].order || 0));
  const ks = all.length > MAXN ? all.slice().sort((a, b) => rank(a) - rank(b)).slice(0, MAXN) : all;
  const n = ks.length;
  const cx = 0, cy = 0;
  const R1 = n <= 4 ? 88 : n <= 8 ? 108 : n <= 11 ? 132 : 158;
  const words = ks.map((k, i) => { const a = -Math.PI / 2 + i * 2 * Math.PI / Math.max(n, 1); return { k, a, x: cx + R1 * Math.cos(a), y: cy + R1 * Math.sin(a) }; });
  const sib = {};
  words.forEach(w => [...new Set([...BY[w.k].h])].forEach(c => { if (c !== ch && isHan(c)) (sib[c] = sib[c] || []).push(w); }));
  let sibs = Object.entries(sib).map(([c, ws]) => {
    const sx = ws.reduce((s, w) => s + Math.cos(w.a), 0), sy = ws.reduce((s, w) => s + Math.sin(w.a), 0);
    return { c, ws, a: Math.atan2(sy, sx) };
  }).sort((a, b) => a.a - b.a);
  // spread siblings so they don't overlap
  const gap = Math.min(2 * Math.PI / Math.max(sibs.length, 1), .5);
  for (let it = 0; it < 80 && sibs.length > 1; it++) for (let i = 0; i < sibs.length; i++) {
    const j = (i + 1) % sibs.length; let d = sibs[j].a - sibs[i].a; if (j === 0) d += 2 * Math.PI;
    if (d < gap) { const p = (gap - d) / 2; sibs[i].a -= p; sibs[j].a += p; }
  }
  const R2 = R1 + 70;
  sibs.forEach(s => { s.x = cx + R2 * Math.cos(s.a); s.y = cy + R2 * Math.sin(s.a); });
  const col = s => `var(--s-${s})`;
  let edges = '', nodes = '';
  sibs.forEach(s => s.ws.forEach(w => { edges += `<line x1="${w.x}" y1="${w.y}" x2="${s.x}" y2="${s.y}" stroke="var(--line)" stroke-width="1.5" stroke-dasharray="4 4"/>`; }));
  words.forEach(w => { edges += `<line x1="${cx}" y1="${cy}" x2="${w.x}" y2="${w.y}" stroke="var(--accent)" stroke-opacity=".45" stroke-width="2"/>`; });
  sibs.forEach(s => {
    const n2 = (HIDX[s.c] || []).length;
    nodes += `<g data-act="map" data-v="${esc(s.c)}"><circle cx="${s.x}" cy="${s.y}" r="19" fill="var(--bg)" stroke="var(--muted)" stroke-width="1.2"/>
      <text class="hjt" x="${s.x}" y="${s.y + 7}" text-anchor="middle" font-size="20">${esc(s.c)}</text>
      <text x="${s.x}" y="${s.y + 33}" text-anchor="middle" font-size="10.5" fill="var(--muted)" style="fill:var(--muted)">${esc(readingOf(s.c))}${n2 > 1 ? ' · ' + n2 : ''}</text></g>`;
  });
  words.forEach(w => {
    const len = [...w.k].length, wd = Math.max(46, len * 15 + 18), st = status(w.k);
    nodes += `<g data-act="word" data-v="${esc(w.k)}"><rect x="${w.x - wd / 2}" y="${w.y - 15}" width="${wd}" height="30" rx="6" fill="var(--card)" stroke="${col(st)}" stroke-width="2.2"/>
      <text x="${w.x}" y="${w.y + 5.5}" text-anchor="middle" font-size="15" font-weight="600">${esc(w.k)}</text></g>`;
  });
  nodes += `<circle cx="${cx}" cy="${cy}" r="34" fill="var(--accent)"/><text class="hjt" x="${cx}" y="${cy + 11}" text-anchor="middle" font-size="34" style="fill:#fff">${esc(ch)}</text>`;
  const pts = [...words, ...sibs, { x: 0, y: 0 }];
  const pad = 46;
  const x0 = Math.min(...pts.map(p => p.x)) - pad, x1 = Math.max(...pts.map(p => p.x)) + pad;
  const y0 = Math.min(...pts.map(p => p.y)) - pad + 8, y1 = Math.max(...pts.map(p => p.y)) + pad;
  return `<svg viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" role="img" aria-label="Words containing ${esc(ch)}">${edges}${nodes}</svg>`;
}

function renderSettings() {
  const s = S.settings, kv = koVoices();
  VIEW.innerHTML = `<div class="ph"><h1>설정</h1><span class="en">Settings</span></div>
  <section class="card"><h3>시험과 속도<span class="en">Exam & pace</span></h3>
    <div class="set"><label>Exam date</label><input type="date" data-set="examDate" value="${esc(s.examDate)}"></div>
    <div class="set"><label>Follow the CSV study plan<small>New words come from each word's study_date (learning ahead is always allowed)</small></label><input type="checkbox" data-set="followPlan" ${s.followPlan ? 'checked' : ''}></div>
    <div class="set"><label>New words per day<small>Used when the study plan is off</small></label><input type="number" min="0" max="200" data-set="newPerDay" value="${s.newPerDay}"></div>
    <div class="set"><label>New words per lesson<small>Shown first, then quizzed</small></label><input type="number" min="1" max="20" data-set="batch" value="${s.batch}"></div>
    <div class="set"><label>Exam mode<small>Caps review gaps to ⅓ of the days left so every word comes back before the exam</small></label><input type="checkbox" data-set="examMode" ${s.examMode ? 'checked' : ''}></div>
  </section>
  <section class="card"><h3>문제 유형<span class="en">Quiz types</span></h3>
    ${Object.entries(MODE_LABEL).map(([m, [a, b]]) => `<div class="set"><label>${a}<small>${b}</small></label><input type="checkbox" data-mode="${m}" ${s.modes[m] ? 'checked' : ''}></div>`).join('')}
  </section>
  <section class="card"><h3>소리<span class="en">Audio</span></h3>
    <p class="muted small" style="margin:0 0 6px">Every deck word, collocation and example sentence has a recorded natural Korean voice (Microsoft SunHi). The device voice below is only used for words you add yourself.</p>
    <div class="set"><label>Speed <small>${s.rate.toFixed(2)}×</small></label><input type="range" min="0.5" max="1.3" step="0.05" data-set="rate" value="${s.rate}"></div>
    <div class="set"><label>Auto-play word audio</label><input type="checkbox" data-set="autoplay" ${s.autoplay ? 'checked' : ''}></div>
    <div class="set"><label>Also read the English meaning<small>After an answer is revealed (device voice)</small></label><input type="checkbox" data-set="speakMeaning" ${s.speakMeaning ? 'checked' : ''}></div>
    <div class="set"><label>Offline audio<small id="audioSaved">Clips are saved as you play them. Save all ~40 MB now for studying without internet.</small></label><button class="btn sm" data-act="saveAudio">Save all</button></div>
    <div class="row-btns" style="margin-top:8px"><button class="btn sm" data-act="say" data-v="${esc(WORDS[0] ? WORDS[0].e : '')}">▶ Test recorded voice</button></div>
    ${!TTS.ok ? '' : `
    <div class="sec" style="margin-top:18px">기기 음성<small>Device voice · your own words</small></div>
    <div class="set"><label>Korean voice<small>${kv.length ? kv.length + ' Korean voice(s) on this device' : 'No Korean voice found — see tip below'}</small></label>
      <select data-set="voice"><option value="">Auto (best: ${esc(bestKo()?.name || '—')})</option>${kv.slice().sort((a, b) => voiceScore(b) - voiceScore(a)).map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === s.voice ? 'selected' : ''}>${voiceScore(v) >= 3 ? '★ ' : ''}${esc(v.name)}</option>`).join('')}</select></div>
    <div class="row-btns" style="margin-top:8px"><button class="btn sm" data-act="sayDevice" data-v="안녕하세요. 토픽 시험 화이팅!">▶ Test device voice</button></div>
    <div class="muted small voice-help"><b>Free better voices:</b>
      <p>📱 <b>iPhone/iPad:</b> Settings → Accessibility → Spoken Content → Voices → Korean → download <b>Yuna (Premium)</b> or <b>Yuna (Enhanced)</b>, then reopen the app.</p>
      <p>🤖 <b>Android:</b> Settings → Text-to-speech → Google Speech Services → Install voice data → 한국어, pick a high-quality voice.</p>
      <p>💻 <b>Mac:</b> System Settings → Accessibility → Spoken Content → System voice → Manage Voices → Korean → Yuna (Premium). Or open the app in <b>Microsoft Edge</b>, which has free natural-sounding Korean voices (SunHi/InJoon Online).</p></div>`}
  </section>
  <section class="card"><h3>낱말 추가<span class="en">Add words</span></h3>
    <p class="muted small" style="margin-top:0">One word per line, separated by <b>|</b> or tabs (you can paste from a spreadsheet / Quizlet export):<br>
    <code>한국어 | 漢字 | meaning | example sentence | translation</code><br>Only the first and third columns are required. Leave hanja empty for native words.</p>
    <textarea id="imp" placeholder="경쟁 | 競爭 | competition | 두 회사의 경쟁이 치열하다. | The competition between the two companies is fierce."></textarea>
    <div class="row-btns" style="margin-top:8px"><button class="btn sm primary" data-act="importWords">Add words</button></div>
  </section>
  <section class="card"><h3>백업<span class="en">Backup</span></h3>
    <p class="muted small" style="margin-top:0">Progress lives only on this device. Export a backup now and then.</p>
    <div class="row-btns"><button class="btn sm" data-act="export">⬇ Export backup</button>
    <label class="btn sm">⬆ Import backup<input type="file" id="impfile" accept="application/json,.json" hidden></label>
    <button class="btn sm" data-act="resetAll" style="color:var(--bad)">Reset all progress</button></div>
  </section>
  <p class="muted small" style="text-align:center">${WORDS.length} words · ${Object.keys(HIDX).length} hanja</p>`;
  $('#impfile').addEventListener('change', importBackup);
}

/* ---------- word sheet ---------- */
// Close it with: the × at the top, tapping outside, swiping down, or the phone's back button / back swipe.
function openSheet(inner) {
  const sh = $('#sheet');
  sh.innerHTML = `<div class="panel" role="dialog" aria-modal="true"><div class="sheet-bar"><div class="grab"></div>
    <button class="sheet-x" data-act="closeSheet" aria-label="Close">×</button></div>${inner}</div>`;
  if (sh.hidden) { sh.hidden = false; history.pushState({ sheet: 1 }, ''); }
  sh.querySelector('.panel').scrollTop = 0;
  document.body.classList.add('locked');
}
function openWord(k) {
  openSheet(`${wordHTML(k)}<button class="btn block" data-act="closeSheet" style="margin-top:16px">닫기 · Close</button>`);
  $('#sheet').dataset.k = k;
  if (S.settings.autoplay) sayWord(k);
}
function hideSheet() { const sh = $('#sheet'); sh.hidden = true; sh.innerHTML = ''; document.body.classList.remove('locked'); }
function closeSheet() {
  if ($('#sheet').hidden) return;
  hideSheet();
  if (history.state && history.state.sheet) history.back();
}
window.addEventListener('popstate', () => { if (!$('#sheet').hidden) hideSheet(); });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
// swipe the sheet down (from its top, or anywhere while it is scrolled to the top) to close
(() => {
  let y0 = null, dy = 0, panel = null;
  const sh = $('#sheet');
  sh.addEventListener('touchstart', e => {
    panel = sh.querySelector('.panel'); if (!panel) return;
    const fromBar = e.target.closest('.sheet-bar');
    y0 = (fromBar || panel.scrollTop <= 0) ? e.touches[0].clientY : null; dy = 0;
  }, { passive: true });
  sh.addEventListener('touchmove', e => {
    if (y0 == null || !panel) return;
    dy = e.touches[0].clientY - y0;
    if (dy > 0) { panel.style.transition = 'none'; panel.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  sh.addEventListener('touchend', () => {
    if (y0 == null || !panel) return;
    panel.style.transition = 'transform .2s'; 
    if (dy > 90) closeSheet(); else panel.style.transform = '';
    y0 = null;
  });
})();

/* ---------- study sessions ---------- */
let sess = null;
function startReview() {
  const q = dueKeys();
  const soon = WORDS.map(w => w.k).filter(k => !q.includes(k) && isDue(k, 20 * MIN) && S.cards[k].state !== 'review');
  const all = [...q, ...soon];
  if (!all.length) { toast('Nothing due right now 🎉 Learn some new words!'); return; }
  begin({ intro: [], queue: all });
}
function startLearn(extra) {
  const t = todayLog();
  const fresh = WORDS.map(w => w.k).filter(k => getCard(k).state === 'new');
  if (!fresh.length) { toast('You\'ve started every word in the deck!'); return; }
  const plan = S.settings.followPlan ? planInfo() : null;
  let ks;
  if (plan && plan.dueNew.length) ks = plan.dueNew.slice(0, S.settings.batch).map(w => w.k);
  else {
    let n = plan ? 0 : Math.min(S.settings.batch, Math.max(0, S.settings.newPerDay - t.n));
    if (!n) {
      const why = plan ? (todayISO() < plan.first ? 'Your plan hasn\'t started yet.' : 'Today\'s planned words are done.') : `You've hit today's ${S.settings.newPerDay} new words.`;
      if (!extra && !confirm(`${why} Learn the next ${S.settings.batch} words ahead of schedule?`)) return;
      n = S.settings.batch;
    }
    ks = fresh.slice(0, n);
  }
  begin({ intro: ks, queue: shuffle(ks) });
}
function studyFamily(ch) {
  const ks = HIDX[ch] || [];
  const intro = ks.filter(k => getCard(k).state === 'new');
  begin({ intro, queue: shuffle(ks) });
}
function begin({ intro, queue }) {
  sess = { intro, ii: 0, queue, done: 0, ok: 0, cur: null, last: null, startT: Date.now() };
  $('#session').hidden = false; document.body.style.overflow = 'hidden';
  renderSession();
}
function quit() {
  sess = null; $('#session').hidden = true; document.body.style.overflow = '';
  stopAudio(); render();
}
function sessTop(label) {
  const tot = sess.done + sess.queue.length + (sess.cur ? 1 : 0) + (sess.intro.length - sess.ii);
  const p = tot ? sess.done / tot * 100 : 100;
  return `<div class="s-top"><button class="x" data-act="quit" aria-label="End session">✕</button>
    <div class="prog"><i style="width:${p}%"></i></div><span class="cnt">${label}</span></div>`;
}
function renderSession() {
  const el = $('#session');
  if (sess.ii < sess.intro.length) {
    const k = sess.intro[sess.ii];
    el.innerHTML = `${sessTop(`new ${sess.ii + 1}/${sess.intro.length}`)}<div class="s-body">
      <div class="qlabel">새 낱말 · 읽고 소리 내어 말해 보세요</div>
      <div class="card" style="margin-top:10px">${wordHTML(k, true)}</div>
      <div class="rate r1"><button class="r-3" data-act="introNext">${sess.ii + 1 < sess.intro.length ? '다음 →' : '문제 풀기 →'}</button></div></div>`;
    if (S.settings.autoplay) sayWord(k);
    return;
  }
  if (!sess.cur) {
    if (!sess.queue.length) return renderDone();
    const k = sess.queue.shift();
    sess.cur = { k, mode: pickMode(k), answered: false, correct: null, tries: 0, hint: 0 };
    if (sess.cur.mode === 'mc' || sess.cur.mode === 'listen') sess.cur.opts = options(k);
  }
  renderQuestion();
}
function pickMode(k) {
  const c = getCard(k), m = S.settings.modes, w = BY[k];
  let pool;
  if (c.state === 'learning' && c.reps === 0) pool = ['mc', 'mc', 'flash'];
  else if (c.state !== 'review') pool = ['mc', 'type', 'type', 'listen', 'cloze', 'hand', 'hand'];
  else pool = ['flash', 'mc', 'listen', 'type', 'type', 'cloze', 'cloze', 'hand', 'hand'];
  pool = pool.filter(x => m[x] && (x !== 'listen' || CLIP[w.k] || hasKo()) && (x !== 'cloze' || /\[.+?\]/.test(w.e)));
  if (!pool.length) pool = ['flash'];
  const alt = pool.filter(x => x !== sess.last);
  const mode = (alt.length ? alt : pool)[Math.random() * (alt.length || pool.length) | 0];
  sess.last = mode; return mode;
}
function options(k) {
  const w = BY[k];
  let pool = shuffle(WORDS.filter(o => o.k !== k && o.m !== w.m));
  const same = pool.filter(o => o.p === w.p);
  const picks = [...same.slice(0, 3)];
  for (const o of pool) { if (picks.length >= 3) break; if (!picks.includes(o)) picks.push(o); }
  return shuffle([w, ...picks]).map(o => o.k);
}
function norm(s) { return String(s).normalize('NFC').replace(/[\s.,!?~'"()·\-]/g, '').toLowerCase(); }
function accepts(k) {
  const w = BY[k], set = new Set([w.k]);
  if (w.k.endsWith('하다')) set.add(w.k.slice(0, -2));
  if (w.k.endsWith('다')) set.add(w.k.slice(0, -1));
  const b = (w.e.match(/\[(.+?)\]/) || [])[1]; if (b) set.add(b);
  return [...set].map(norm);
}
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
// compare by jamo so a one-letter typo inside a syllable counts as "close"
function jamo(s) { return [...s.normalize('NFD')].join(''); }

function renderQuestion() {
  const { k, mode, answered } = sess.cur, w = BY[k], c = getCard(k);
  const [title] = MODE_LABEL[mode];
  const st = status(k);
  let body = '';
  if (mode === 'flash') {
    body = `<div class="prompt"><div class="pk">${esc(w.k)}</div>${answered ? '' : `<div class="pt">What does it mean? Say it in your head, then reveal.</div>`}</div>`;
  } else if (mode === 'mc' || mode === 'listen') {
    body = mode === 'mc'
      ? `<div class="prompt"><div class="pk">${esc(w.k)}</div><div>${sayBtn(w.k)}</div></div>`
      : `<div class="prompt"><button class="listen-btn" data-act="say" data-v="${esc(w.k)}" aria-label="Play word">${SPK}</button>
         <div class="pt">${answered ? esc(w.k) : 'Listen and choose the meaning'}</div></div>`;
    body += `<div class="opts">${sess.cur.opts.map((o, i) => {
      let cls = ''; if (answered) { if (o === k) cls = 'right'; else if (o === sess.cur.picked) cls = 'wrong'; }
      return `<button class="opt ${cls}" data-act="pick" data-v="${i}" ${answered ? 'disabled' : ''}>${esc(BY[o].m)}</button>`;
    }).join('')}</div>`;
  } else if (mode === 'type') {
    const hint = sess.cur.hint ? `${w.h ? esc(w.h) + ' · ' : ''}${[...w.k].map((ch, i) => i < sess.cur.hint - 1 ? ch : '○').join('')}` : '';
    body = `<div class="prompt"><div class="pm">${esc(w.m)}</div><div class="pt">${esc(posName(w.p))}</div><div class="hint">${hint}</div></div>`;
    body += answerBox();
  } else if (mode === 'hand') {
    body = `<div class="prompt"><div class="pm">${esc(w.m)}</div><div class="pt">${esc(posName(w.p))}${answered ? '' : ' · 한국어로 써 보세요'}</div></div>
      <div class="pad-wrap"><canvas id="pad" aria-label="Writing pad"></canvas>
        <div class="pad-tools"><span class="muted small">${answered ? '정답과 비교해 보세요 · compare with the answer' : ''}</span>
          <button class="link" data-act="padUndo">되돌리기</button><button class="link" data-act="padClear">지우기</button></div></div>`;
    if (!answered) body += `<div class="subrow"><button class="link" type="button" data-act="dunno">모르겠어요</button><button class="btn primary" data-act="show">정답 확인</button></div>`;
  } else if (mode === 'cloze') {
    const b = (w.e.match(/\[(.+?)\]/) || [])[1] || '';
    const filled = answered ? `<mark>${esc(b)}</mark>` : `<span class="blank">${sess.cur.hint ? esc([...b][0]) + '…' : '?'}</span>`;
    body = `<div class="prompt"><div class="ps">${esc(w.e).replace(/\[(.+?)\]/, filled)}</div><div class="pt">${esc(w.t)}</div></div>`;
    body += answerBox();
  }
  let after = '';
  if (answered) {
    sess.cur.cheer = sess.cur.cheer || (sess.cur.correct ? pick(CHEERS) : pick(COMFORTS));
    after = sess.cur.correct === true ? `<div class="verdict ok">${sess.cur.cheer}</div>`
      : sess.cur.correct === false ? `<div class="verdict no">${sess.cur.cheer}<span>· <b>${esc(w.k)}</b> = ${esc(w.m)}</span></div>` : '';
    after += `<div class="reveal card">${wordHTML(k, true)}</div>`;
    after += rateButtons();
  } else if (mode === 'flash') {
    after = `<div class="rate r1"><button class="r-4" data-act="show">정답 보기</button></div>`;
  }
  $('#session').innerHTML = `${sessTop(`${sess.done + 1} / ${sess.done + 1 + sess.queue.length}`)}<div class="s-body">
    <div class="qlabel">${title}<span class="tag bg-${st}">${ST[st][0]}</span></div>${body}${after}</div>`;
  const inp = $('#ans');
  if (inp && !answered && !IS_TABLET) { inp.focus({ preventScroll: true }); }
  if (mode === 'hand') padInit();
  if (!answered) {
    if (mode === 'listen') speak(w.k);
    else if ((mode === 'mc' || mode === 'flash') && S.settings.autoplay) speak(w.k);
  }
}
function answerBox() {
  const a = sess.cur;
  const cls = a.answered ? (a.correct ? 'right' : 'wrong') : '';
  return `<form class="ans" id="ansform" autocomplete="off"><input id="ans" lang="ko" autocapitalize="off" autocorrect="off" spellcheck="false"
      placeholder="${IS_TABLET ? '한국어로 입력 · or write here with Apple Pencil' : '한국어로 입력'}" value="${esc(a.typed || '')}" class="${cls}" ${a.answered ? 'readonly' : ''}>
      ${a.answered ? '' : '<button class="btn dark" type="submit" style="height:54px">Check</button>'}</form>
    ${a.answered ? '' : `<div class="subrow"><button class="link" type="button" data-act="hint">Hint</button><button class="link" type="button" data-act="dunno">I don't know</button></div>`}`;
}
function rateButtons() {
  const { k, correct, mode } = sess.cur;
  if ((mode === 'flash' || mode === 'hand') && correct === null) {
    return `<div class="rate r4">${[[1, '다시'], [2, '어려움'], [3, '좋음'], [4, '쉬움']].map(([r, l]) => `<button class="r-${r}" data-act="rate" data-v="${r}">${l}<small>${preview(k, r)}</small></button>`).join('')}</div>`;
  }
  if (correct) {
    return `<div class="rate r3">${[[2, '어려움'], [3, '좋음'], [4, '쉬움']].map(([r, l]) => `<button class="r-${r}" data-act="rate" data-v="${r}">${l}<small>${preview(k, r)}</small></button>`).join('')}</div>`;
  }
  return `<div style="text-align:center"><button class="link" data-act="rate" data-v="3">사실 맞았어요 · count it as right</button></div>
    <div class="rate r1"><button class="r-1" data-act="rate" data-v="1">계속<small>${preview(k, 1)} 뒤에 다시</small></button></div>`;
}
function submitTyped() {
  const a = sess.cur; if (!a || a.answered) return;
  const val = $('#ans').value; a.typed = val;
  if (!norm(val)) { $('#ans').classList.add('shake'); setTimeout(() => $('#ans')?.classList.remove('shake'), 400); return; }
  const ok = accepts(a.k).includes(norm(val));
  if (!ok && !a.tries) {
    const close = accepts(a.k).some(x => x.length >= 2 && lev(jamo(x), jamo(norm(val))) <= 1);
    if (close) { a.tries = 1; toast('So close! Check your spelling and try again'); const i = $('#ans'); i.classList.add('shake'); setTimeout(() => i.classList.remove('shake'), 400); return; }
  }
  answer(ok);
}
const pick = a => a[Math.random() * a.length | 0];
const CHEERS = ['정답', '맞았어요', '잘했어요', '훌륭해요'];
const COMFORTS = ['오답', '아쉬워요', '다시 봐요'];
/* ---------- handwriting pad (Apple Pencil / finger) ----------
   Grid of 원고지 squares, one per syllable. Once a pen has been used, finger/palm touches are ignored.
   After "정답 확인" the correct syllables appear faintly inside the squares behind your strokes. */
const PAD = { pen: false };
function padInit() {
  const cv = $('#pad'); if (!cv) return;
  const a = sess.cur; a.strokes = a.strokes || [];
  // the canvas is exactly the row of squares, so ink can't land outside them
  const wrap = cv.parentElement, ws = getComputedStyle(wrap);
  const avail = wrap.clientWidth - parseFloat(ws.paddingLeft) - parseFloat(ws.paddingRight);
  const n = Math.max(2, [...BY[a.k].k].length);
  const cell = Math.floor(Math.min(avail / n, IS_TABLET ? 230 : 130)), W = n * cell, H = cell, dpr = devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement), col = v => css.getPropertyValue(v).trim();
  const x0 = 0;
  const draw = () => {
    g.clearRect(0, 0, W, H);
    for (let i = 0; i < n; i++) {
      const x = x0 + i * cell;
      g.strokeStyle = col('--rule'); g.lineWidth = 1; g.setLineDash([]); g.strokeRect(x + .5, .5, cell - 1, H - 1);
      g.strokeStyle = col('--line'); g.setLineDash([4, 5]);
      g.beginPath(); g.moveTo(x + cell / 2, 4); g.lineTo(x + cell / 2, H - 4); g.moveTo(x + 4, H / 2); g.lineTo(x + cell - 4, H / 2); g.stroke();
    }
    g.setLineDash([]);
    if (a.answered) {
      g.fillStyle = col('--mark'); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 ${Math.round(cell * .74)}px ${col('--ko')}`;
      [...BY[a.k].k].forEach((ch, i) => g.fillText(ch, x0 + (i + .5) * cell, H / 2 + cell * .04));
    }
    g.strokeStyle = col('--ink'); g.lineCap = g.lineJoin = 'round';
    g.fillStyle = col('--ink');
    for (const st of a.strokes) if (st.length === 1) { g.beginPath(); g.arc(st[0][0], st[0][1], Math.max(2, cell / 50), 0, 7); g.fill(); }
    for (const st of a.strokes) for (let i = 1; i < st.length; i++) {
      const [px, py] = st[i - 1], [x, y, p] = st[i];
      g.lineWidth = st.pen ? 1.5 + p * Math.max(3, cell / 28) : Math.max(3, cell / 30);
      g.beginPath(); g.moveTo(px, py); g.lineTo(x, y); g.stroke();
    }
  };
  let cur = null;
  const pt = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, e.pressure || .5]; };
  cv.onpointerdown = e => {
    if (e.pointerType === 'pen') PAD.pen = true;
    else if (PAD.pen && e.pointerType === 'touch') return; // palm rejection once a pencil is in use
    e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (err) { }
    cur = [pt(e)]; cur.pen = e.pointerType === 'pen'; cur.id = e.pointerId; a.strokes.push(cur); draw();
  };
  cv.onpointermove = e => {
    if (!cur || e.pointerId !== cur.id) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of (evs.length ? evs : [e])) cur.push(pt(ev));
    draw();
  };
  cv.onpointerup = cv.onpointercancel = e => { if (cur && e.pointerId === cur.id) cur = null; };
  PAD.draw = draw; draw();
}
function answer(ok) {
  const a = sess.cur; a.answered = true; a.correct = ok;
  if (a.hint && ok) a.hinted = true;
  renderQuestion();
  sayWord(a.k, true);
  if (navigator.vibrate && !ok) navigator.vibrate(60);
}
function rate(r) {
  const a = sess.cur; if (!a) return;
  if (a.hinted && r > 2) r = 2; // used a hint → at most "Hard"
  const c = grade(a.k, r);
  sess.done++; if (r > 1) sess.ok++;
  if (c.due <= Date.now() + 20 * MIN) {
    const pos = Math.min(sess.queue.length, 3 + (Math.random() * 3 | 0));
    sess.queue.splice(pos, 0, a.k);
  }
  sess.cur = null; renderSession();
}
function renderDone() {
  const mins = Math.max(1, Math.round((Date.now() - sess.startT) / MIN));
  const acc = sess.done ? Math.round(sess.ok / sess.done * 100) : 0;
  const due = dueKeys().length, nd = nextDue();
  $('#session').innerHTML = `${sessTop('끝')}<div class="s-body"><div class="done-wrap">
    <div class="stamp">참<br>잘했어요</div><div class="big-n">${sess.done}</div><div style="font-weight:600">문제 ${sess.done}개 · 정답률 ${acc}% · ${mins}분</div>
    <div class="muted">${acc >= 90 ? '아주 잘했어요.' : acc >= 70 ? '잘하고 있어요.' : '조금씩, 꾸준히.'}</div>
    <p class="muted">${due ? `복습할 낱말 ${due}개가 더 있어요.` : nd ? `다음 복습: ${fmtIvl(nd - Date.now())} 뒤` : ''}</p>
    <div class="row-btns" style="justify-content:center">
      ${due ? '<button class="btn primary" data-act="review">계속 복습</button>' : ''}
      <button class="btn ${due ? '' : 'primary'}" data-act="learnMore">새 낱말</button>
      <button class="btn" data-act="quit">끝내기</button></div></div></div>`;
}

/* ---------- actions ---------- */
const A = {
  tab: v => { closeSheet(); go(v); },
  review: () => { closeSheet(); startReview(); },
  learn: () => startLearn(),
  learnMore: () => { sess = null; startLearn(true); },
  quit,
  word: v => openWord(v),
  closeSheet,
  map: v => openMap(v),
  mapBack: () => { mapStack.pop(); if (mapStack.length) render(); else go('hanja'); },
  say: v => speak(v),
  sayDevice: v => { stopAudio(); speakDevice(v); },
  saveAudio: async (v, btn) => {
    if (!('caches' in window)) return toast('This browser cannot save audio offline');
    const urls = [...new Set(Object.values(CLIP))], c = await caches.open(AUDIO_CACHE);
    const have = new Set((await c.keys()).map(r => new URL(r.url).pathname.replace(/^.*\/audio\//, 'audio/')));
    const todo = urls.filter(u => !have.has(u)); let done = urls.length - todo.length, failed = 0;
    btn.disabled = true; const lbl = $('#audioSaved');
    for (let i = 0; i < todo.length; i += 12) {
      await Promise.all(todo.slice(i, i + 12).map(u => c.add(u).then(() => done++, () => failed++)));
      if (lbl) lbl.textContent = `Saving… ${done}/${urls.length}`;
    }
    btn.disabled = false;
    if (lbl) lbl.textContent = failed ? `${done}/${urls.length} saved, ${failed} failed. Tap again to retry.` : `All ${urls.length} clips saved for offline.`;
  },
  sayEx: v => speak(BY[v].e),
  filterWords: v => { wFilter = v; wQuery = ''; go('words'); },
  wf: v => { wFilter = v; renderWords(); },
  setPace: v => { S.settings.newPerDay = +v; save(); render(); toast(`New words per day: ${v}`); },
  unblur: (v, el) => el.classList.toggle('blur'),
  studyFamily: v => studyFamily(v),
  introNext: () => { introduce(sess.intro[sess.ii]); sess.ii++; renderSession(); },
  show: () => { sess.cur.answered = true; renderQuestion(); sayWord(sess.cur.k, true); },
  pick: v => { const a = sess.cur; if (a.answered) return; a.picked = a.opts[+v]; answer(a.picked === a.k); },
  padUndo: () => { sess?.cur?.strokes?.pop(); PAD.draw?.(); },
  padClear: () => { if (sess?.cur) sess.cur.strokes = []; PAD.draw?.(); },
  hint: () => { const a = sess.cur; a.hint = (a.hint || 0) + 1; a.typed = $('#ans')?.value || ''; renderQuestion(); },
  dunno: () => { sess.cur.typed = $('#ans')?.value || ''; answer(false); },
  rate: v => rate(+v),
  markKnown: v => { const c = card(v); if (c.state === 'new') todayLog().n++; Object.assign(c, { state: 'review', ivl: capIvl(7), due: dayStart() + capIvl(7) * DAY, step: 0, lastOk: true, lapses: 0 }); save(); openWord(v); render(); toast('Marked as known'); },
  resetWord: v => { if (!confirm(`Reset progress for ${v}?`)) return; delete S.cards[v]; save(); openWord(v); render(); },
  delWord: v => { if (!confirm(`Delete ${v} from your deck?`)) return; S.custom = S.custom.filter(w => w.k !== v); delete S.cards[v]; save(); buildWords(); closeSheet(); render(); },
  importWords: () => {
    const lines = $('#imp').value.split('\n').map(l => l.trim()).filter(Boolean);
    let added = 0, skipped = 0;
    lines.forEach(l => {
      const p = l.split(l.includes('\t') ? '\t' : '|').map(x => x.trim());
      let [k, h, m, e, t] = p;
      if (p.length === 2) { m = h; h = ''; }
      if (!k || !m || BY[k]) { skipped++; return; }
      h = (h || '').replace(/[^㐀-鿿豈-﫿]/g, '');
      e = e || '';
      if (e && !e.includes('[')) { const stem = k.replace(/(하다|다)$/, ''); if (stem && e.includes(stem)) e = e.replace(stem, `[${stem}]`); }
      S.custom.push({ k, h, p: '', m, e, t: t || '' }); added++;
    });
    save(); buildWords(); renderSettings();
    toast(`Added ${added} word${added === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} (missing meaning or duplicate)` : ''}`);
  },
  export: () => {
    const blob = new Blob([JSON.stringify(S)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `topik-vocab-backup-${dayKey()}.json`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
  resetAll: () => { if (!confirm('Erase ALL progress? (Your added words are kept.) This cannot be undone.')) return; S.cards = {}; S.log = {}; save(); render(); toast('Progress reset'); },
};
function importBackup(e) {
  const f = e.target.files[0]; if (!f) return;
  f.text().then(txt => {
    const d = JSON.parse(txt); if (!d || typeof d.cards !== 'object') throw 0;
    if (!confirm('Replace current progress with this backup?')) return;
    localStorage.setItem(KEY, JSON.stringify(d)); S = load(); buildWords(); render(); toast('Backup restored');
  }).catch(() => toast('That file is not a valid backup'));
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const f = A[el.dataset.act]; if (!f) return;
  e.preventDefault(); f(el.dataset.v, el, e);
});
document.addEventListener('submit', e => { if (e.target.id === 'ansform') { e.preventDefault(); if (sess?.cur?.answered) rate(sess.cur.correct ? 3 : 1); else submitTyped(); } });
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.mode) { S.settings.modes[t.dataset.mode] = t.checked; save(); return; }
  const k = t.dataset.set; if (!k) return;
  let v = t.type === 'checkbox' ? t.checked : t.type === 'number' || t.type === 'range' ? +t.value : t.value;
  if (k === 'examDate' && !v) return;
  S.settings[k] = v; save();
  if (k === 'mapHide') renderMap();
  if (k === 'rate') renderSettings();
});
document.addEventListener('keydown', e => {
  if (!sess || !sess.cur || $('#session').hidden) return;
  if (e.target.tagName === 'INPUT') return;
  const a = sess.cur;
  if (!a.answered && (a.mode === 'mc' || a.mode === 'listen') && /^[1-4]$/.test(e.key)) A.pick(+e.key - 1);
  else if (!a.answered && (a.mode === 'flash' || a.mode === 'hand') && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); A.show(); }
  else if (a.answered && /^[1-4]$/.test(e.key)) rate(+e.key);
  else if (a.answered && e.key === 'Enter') rate(a.correct === false ? 1 : 3);
});
// refresh the home screen when coming back to the app (due counts / countdown change)
document.addEventListener('visibilitychange', () => { if (!document.hidden && !sess && view === 'home') render(); });

fetch('words.csv').then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
  .then(t => { DECK = parseCSV(t); })
  .catch(() => { toast('Could not load words.csv'); })
  .finally(() => { buildWords(); go('home'); });
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => { });
window.addEventListener('resize', () => { if (sess && sess.cur && sess.cur.mode === 'hand' && $('#pad')) padInit(); });
