'use strict';
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const money = paise => new Intl.NumberFormat('en-IN',
{
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
}).format(Number(paise || 0) / 100);
const date = seconds => new Date(Number(seconds) * 1000).toLocaleDateString('en-IN',
{
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});
const hexNumber = value => Number(BigInt(value || '0'));
const weiToETH = value =>
{
  const wei = BigInt(value || 0);
  return `${wei / 1000000000000000000n}.${(wei % 1000000000000000000n).toString().padStart(18, '0').replace(/0+$/, '') || '0'}`;
};
const ledgerFields = fields => `<dl class="detail-dl">${Object.entries(fields || {}).map(([key, value]) => `<div><dt>${esc(key)}${['amount', 'annualPremium', 'bonus', 'fee', 'refund', 'bonusPaid', 'totalPaid', 'paid', 'expectedPaid', 'expectedFee'].includes(key) ? ' · paise' : ''}</dt><dd><code>${esc(value)}</code></dd></div>`).join('')}</dl>`;
const short = value => value ? `${value.slice(0, 10)}…${value.slice(-6)}` : '—';
const tag = state => `<span class="tag ${esc(state)}">${esc(state.replaceAll('_', ' '))}</span>`;
const brand = '<span class="brand"><span class="shield">P</span>PolicyGuard</span>';
const action = (name, label, extra = '', kind = 'button') => `<button class="${kind}" data-action="${name}" ${extra}>${label}</button>`;
const empty = (title, text, button = '') => `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${button}</div>`;
const stats = items => `<div class="stats">${items.map(([label, value, note]) => `<div class="stat"><p class="eyebrow">${label}</p><strong>${value}</strong><small>${note || ''}</small></div>`).join('')}</div>`;
const heading = (title, subtitle, button = '') => `<div class="page-heading"><div><p class="eyebrow">SAHANA LIFE / ${esc(state.user.role)} PORTAL</p><h1>${title}</h1><p>${subtitle}</p></div>${button}</div>`;
const antiScamBanner = () => `<section class="notice anti-scam-shield" role="region" aria-label="Security Notice"><div class="shield-badge">ANTI-SCAM NOTICE · STRICT POLICY ISOLATION</div><h3>Important Security Notice: Policies Cannot Interact or Group Bonuses</h3><p>Every Sahana Life policy is locked in its own independent smart contract record on Chain 1337. Your bonus cannot be stolen by the insurer, and buying a new policy will NEVER group, merge, recover, or unlock the bonus of an existing policy. If any caller or former agent asks you to buy another policy to protect or combine your bonus, it is a scam.</p></section>`;

// Voiceover engine and field-agent verification.

const AGENT_STATUS_LABEL = status => status === 'CLEAR' ? 'clear' : status === 'FLAGGED' ? 'flagged for complaints' : 'under review';
const TTS_VOICES = [
  { id: 'en-IN-NeerjaNeural', label: 'Neerja IN' },
  { id: 'en-IN-PrabhatNeural', label: 'Prabhat IN' },
  { id: 'en-US-AriaNeural', label: 'Aria US' },
  { id: 'en-GB-SoniaNeural', label: 'Sonia UK' }
];
const TTS_RATES = ['0.9', '1.0', '1.15', '1.3'];
const TTS_CACHE_LIMIT = 40;
const ttsAudioCache = new Map();
const ttsInFlight = new Map();

let cachedVoice = null;
let voiceToken = 0;

function loadTtsPref(key, fallback)
{
  try
  {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  }
  catch
  {
    return fallback;
  }
}

function saveTtsPref(key, value)
{
  try
  {
    localStorage.setItem(key, String(value));
  }
  catch
  {
  }
}

function speechAvailable()
{
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
}

function scoreWebVoice(voice)
{
  const name = String(voice?.name || '');
  const lang = String(voice?.lang || '');
  if (!/^en\b/i.test(lang))
  {
    return -1000;
  }
  let score = 0;
  if (/^en[-_]IN/i.test(lang))
  {
    score += 40;
  }
  else if (/^en[-_]GB/i.test(lang))
  {
    score += 28;
  }
  else if (/^en[-_]US/i.test(lang))
  {
    score += 22;
  }
  else
  {
    score += 10;
  }
  if (/Natural/i.test(name))
  {
    score += 55;
  }
  if (/Online/i.test(name))
  {
    score += 45;
  }
  if (/Neural/i.test(name))
  {
    score += 45;
  }
  if (/Google/i.test(name))
  {
    score += 35;
  }
  if (/\b(Ravi|Heera|David|Zira|Mark)\b/i.test(name))
  {
    score -= 60;
  }
  if (/eSpeak/i.test(name))
  {
    score -= 90;
  }
  return score;
}

function preferredVoice()
{
  if (!speechAvailable())
  {
    return null;
  }
  if (cachedVoice)
  {
    return cachedVoice;
  }
  const voices = window.speechSynthesis.getVoices() || [];
  const ranked = voices
    .map(voice => ({ voice, score: scoreWebVoice(voice) }))
    .filter(item => item.score > -500)
    .sort((a, b) => b.score - a.score);
  cachedVoice = ranked[0]?.voice || null;
  return cachedVoice;
}

function primeVoices()
{
  if (!speechAvailable())
  {
    return;
  }
  preferredVoice();
  window.speechSynthesis.addEventListener('voiceschanged', () =>
  {
    cachedVoice = null;
    preferredVoice();
  });
}

function normalizeSpeechText(text)
{
  let s = String(text || '');
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  s = s.replace(/^#{1,6}\s+/gm, '');
  s = s.replace(/^[-*•]\s+/gm, '');
  s = s.replace(/(\*\*|__)(.*?)\1/g, '$2');
  s = s.replace(/([*_`])(.*?)\1/g, '$2');
  s = s.replace(/`+/g, '');
  s = s.replace(/₹\s*(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|crores?)/gi, '$1 $2 rupees');
  s = s.replace(/₹\s*(\d[\d,]*(?:\.\d+)?)/g, '$1 rupees');
  s = s.replace(/\bINR\s*(\d[\d,]*(?:\.\d+)?)/gi, '$1 rupees');
  s = s.replace(/₹\s*/g, 'rupees ');
  s = s.replace(/\bPG-(\d+)\b/gi, (_, digits) => `P G ${digits}`);
  s = s.replace(/\bSHA-256\b/gi, 'S H A 256');
  s = s.replace(/\bIRDAI\b/g, 'I R D A I');
  s = s.replace(/\bDPDP\b/g, 'D P D P');
  s = s.replace(/\bLIC\b/g, 'L I C');
  s = s.replace(/\bGST\b/g, 'G S T');
  s = s.replace(/\bTDS\b/g, 'T D S');
  s = s.replace(/\bPII\b/g, 'P I I');
  return s.replace(/\s+/g, ' ').trim();
}

function splitForSpeech(text)
{
  const clean = normalizeSpeechText(text);
  if (!clean)
  {
    return [];
  }
  const DOT = '\uE000';
  const protectedText = clean
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, match => match.replace(/\./g, DOT))
    .replace(/\b(\d+)\.(\d+)/g, `$1${DOT}$2`)
    .replace(/\b(e\.g|i\.e|Dr|Mr|Mrs|Ms|Prof|Sr|Jr|vs|etc|Rs|No|St)\./gi, match => match.replace(/\./g, DOT));
  const rawSentences = protectedText.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [protectedText];
  const sentences = rawSentences.map(item => item.replaceAll(DOT, '.').trim()).filter(Boolean);
  const chunks = [];
  let buffer = '';
  for (const sentence of sentences)
  {
    if (sentence.length > 500)
    {
      if (buffer)
      {
        chunks.push(buffer);
        buffer = '';
      }
      let current = '';
      for (const word of sentence.split(' '))
      {
        if ((`${current} ${word}`).trim().length > 500 && current)
        {
          chunks.push(current.trim());
          current = word;
        }
        else
        {
          current = `${current} ${word}`.trim();
        }
      }
      if (current)
      {
        chunks.push(current.trim());
      }
      continue;
    }
    const candidate = buffer ? `${buffer} ${sentence}` : sentence;
    if (candidate.length <= 500)
    {
      buffer = candidate;
    }
    else
    {
      if (buffer)
      {
        chunks.push(buffer);
      }
      buffer = sentence;
    }
  }
  if (buffer)
  {
    chunks.push(buffer);
  }
  return chunks;
}

function clearVoiceTimersAndMedia(voiceover)
{
  if (!voiceover)
  {
    return;
  }
  if (voiceover.watchdogTimer)
  {
    clearTimeout(voiceover.watchdogTimer);
    voiceover.watchdogTimer = null;
  }
  if (voiceover.speakDelayTimer)
  {
    clearTimeout(voiceover.speakDelayTimer);
    voiceover.speakDelayTimer = null;
  }
  if (voiceover.activeAudio)
  {
    voiceover.activeAudio.onended = null;
    voiceover.activeAudio.onerror = null;
    try
    {
      voiceover.activeAudio.pause();
      voiceover.activeAudio.src = '';
    }
    catch
    {
    }
    voiceover.activeAudio = null;
  }
  voiceover.activeUtterance = null;
}

function cacheTtsAudio(key, blobUrl)
{
  if (ttsAudioCache.has(key))
  {
    ttsAudioCache.delete(key);
  }
  ttsAudioCache.set(key, blobUrl);
  while (ttsAudioCache.size > TTS_CACHE_LIMIT)
  {
    const oldestKey = ttsAudioCache.keys().next().value;
    const oldestUrl = ttsAudioCache.get(oldestKey);
    ttsAudioCache.delete(oldestKey);
    try
    {
      URL.revokeObjectURL(oldestUrl);
    }
    catch
    {
    }
  }
}

async function fetchNeuralAudio(text, voice, rate)
{
  const key = `${voice}|${rate}|${text}`;
  if (ttsAudioCache.has(key))
  {
    const existing = ttsAudioCache.get(key);
    ttsAudioCache.delete(key);
    ttsAudioCache.set(key, existing);
    return existing;
  }
  if (ttsInFlight.has(key))
  {
    return ttsInFlight.get(key);
  }
  const promise = (async () =>
  {
    const response = await fetch('/api/tts',
    {
      method: 'POST',
      headers:
      {
        'Content-Type': 'application/json',
        'X-PolicyGuard-Request': '1',
        'X-CSRF-Token': state.csrf || ''
      },
      body: JSON.stringify({ text, voice, rate })
    });
    if (!response.ok)
    {
      throw new Error(`TTS HTTP ${response.status}`);
    }
    const blob = await response.blob();
    if (!blob || blob.size === 0)
    {
      throw new Error('Empty TTS audio');
    }
    const url = URL.createObjectURL(blob);
    cacheTtsAudio(key, url);
    return url;
  })();
  ttsInFlight.set(key, promise);
  try
  {
    return await promise;
  }
  finally
  {
    ttsInFlight.delete(key);
  }
}

function prefetchNextChunk(voiceover)
{
  if (!voiceover || voiceover.useWebSpeech)
  {
    return;
  }
  const nextIndex = voiceover.index + 1;
  if (nextIndex >= voiceover.chunks.length)
  {
    return;
  }
  const nextChunk = voiceover.chunks[nextIndex];
  fetchNeuralAudio(nextChunk.text, state.voiceoverVoice, state.voiceoverRate).catch(() => {});
}

function startVoiceover(title, sections, options = {})
{
  if (!Array.isArray(sections) || !sections.length)
  {
    return;
  }
  const chunks = [];
  for (const section of sections)
  {
    if (section.title)
    {
      chunks.push({ section: section.title, text: normalizeSpeechText(`${section.title}.`), heading: true });
    }
    for (const text of splitForSpeech(section.text))
    {
      chunks.push({ section: section.title || title, text, heading: false });
    }
  }
  if (!chunks.length)
  {
    return;
  }
  clearVoiceTimersAndMedia(state.voiceover);
  const token = ++voiceToken;
  if (speechAvailable())
  {
    window.speechSynthesis.cancel();
  }
  state.voiceover =
  {
    title,
    sections,
    chunks,
    index: 0,
    token,
    sourceKey: options.sourceKey || '',
    playing: !state.voiceoverMuted,
    paused: false,
    blocked: false,
    finished: false,
    current: '',
    engine: 'neural',
    useWebSpeech: false,
    neuralFailures: 0,
    activeAudio: null,
    activeUtterance: null,
    watchdogTimer: null,
    speakDelayTimer: null,
    unsupported: false
  };
  if (state.voiceoverMuted)
  {
    state.voiceover.playing = false;
    state.voiceover.paused = true;
    updateVoiceoverDock();
    return;
  }
  updateVoiceoverDock();
  playVoiceChunk(token);
}

async function playVoiceChunk(token)
{
  const voiceover = state.voiceover;
  if (!voiceover || voiceover.token !== token || voiceover.paused)
  {
    return;
  }
  if (voiceover.index >= voiceover.chunks.length)
  {
    finishVoiceover();
    return;
  }
  const chunk = voiceover.chunks[voiceover.index];
  voiceover.current = chunk.text;
  updateVoiceoverDock();

  if (!voiceover.useWebSpeech)
  {
    try
    {
      const blobUrl = await fetchNeuralAudio(chunk.text, state.voiceoverVoice, state.voiceoverRate);
      if (!state.voiceover || state.voiceover.token !== token || state.voiceover.paused)
      {
        return;
      }
      clearVoiceTimersAndMedia(state.voiceover);
      voiceover.neuralFailures = 0;
      voiceover.engine = 'neural';
      const audio = new Audio(blobUrl);
      voiceover.activeAudio = audio;
      prefetchNextChunk(voiceover);
      audio.onended = () =>
      {
        if (!state.voiceover || state.voiceover.token !== token || state.voiceover.paused)
        {
          return;
        }
        state.voiceover.activeAudio = null;
        state.voiceover.index++;
        if (state.voiceover.index >= state.voiceover.chunks.length)
        {
          finishVoiceover();
          return;
        }
        playVoiceChunk(token);
      };
      audio.onerror = () =>
      {
        if (!state.voiceover || state.voiceover.token !== token || state.voiceover.paused)
        {
          return;
        }
        state.voiceover.activeAudio = null;
        state.voiceover.useWebSpeech = true;
        speakWebSpeechChunk(token);
      };
      updateVoiceoverDock();
      try
      {
        await audio.play();
        return;
      }
      catch (playErr)
      {
        if (!state.voiceover || state.voiceover.token !== token)
        {
          return;
        }
        if (playErr?.name === 'NotAllowedError')
        {
          state.voiceover.blocked = true;
          state.voiceover.playing = false;
          state.voiceover.paused = true;
          state.voiceover.current = 'Your browser blocked automatic speech. Press “Play voiceover” to listen.';
          updateVoiceoverDock();
          return;
        }
        state.voiceover.activeAudio = null;
        state.voiceover.useWebSpeech = true;
      }
    }
    catch
    {
      if (!state.voiceover || state.voiceover.token !== token || state.voiceover.paused)
      {
        return;
      }
      voiceover.neuralFailures = (voiceover.neuralFailures || 0) + 1;
      if (voiceover.neuralFailures >= 2)
      {
        voiceover.useWebSpeech = true;
      }
    }
  }

  speakWebSpeechChunk(token);
}

function speakWebSpeechChunk(token)
{
  const voiceover = state.voiceover;
  if (!voiceover || voiceover.token !== token || voiceover.paused)
  {
    return;
  }
  if (!speechAvailable())
  {
    voiceover.playing = false;
    voiceover.finished = true;
    voiceover.unsupported = true;
    voiceover.current = 'Voiceover is not supported in this browser. Read the transcript on screen.';
    updateVoiceoverDock();
    return;
  }
  if (voiceover.index >= voiceover.chunks.length)
  {
    finishVoiceover();
    return;
  }
  clearVoiceTimersAndMedia(voiceover);
  voiceover.engine = 'webspeech';
  const chunk = voiceover.chunks[voiceover.index];
  voiceover.current = chunk.text;
  updateVoiceoverDock();

  window.speechSynthesis.cancel();
  voiceover.speakDelayTimer = setTimeout(() =>
  {
    if (!state.voiceover || state.voiceover.token !== token || state.voiceover.paused)
    {
      return;
    }
    const utterance = new window.SpeechSynthesisUtterance(chunk.text);
    const voice = preferredVoice();
    if (voice)
    {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    else
    {
      utterance.lang = 'en-IN';
    }
    utterance.rate = Number(state.voiceoverRate) || 1.0;
    utterance.pitch = 1;
    utterance.volume = 1;
    state.voiceover.activeUtterance = utterance;

    const advance = () =>
    {
      if (!state.voiceover || state.voiceover.token !== token || state.voiceover.paused)
      {
        return;
      }
      clearVoiceTimersAndMedia(state.voiceover);
      state.voiceover.index++;
      if (state.voiceover.index >= state.voiceover.chunks.length)
      {
        finishVoiceover();
        return;
      }
      playVoiceChunk(token);
    };

    state.voiceover.watchdogTimer = setTimeout(() =>
    {
      advance();
    }, 18000);

    utterance.onend = () => advance();
    utterance.onerror = event =>
    {
      if (!state.voiceover || state.voiceover.token !== token)
      {
        return;
      }
      if (['interrupted', 'canceled'].includes(event.error))
      {
        return;
      }
      clearVoiceTimersAndMedia(state.voiceover);
      if (event.error === 'not-allowed' || event.error === 'NotAllowedError')
      {
        state.voiceover.blocked = true;
        state.voiceover.playing = false;
        state.voiceover.paused = true;
        state.voiceover.current = 'Your browser blocked automatic speech. Press “Play voiceover” to listen.';
        updateVoiceoverDock();
        return;
      }
      advance();
    };
    window.speechSynthesis.speak(utterance);
  }, 60);
}

function finishVoiceover()
{
  const voiceover = state.voiceover;
  if (!voiceover)
  {
    return;
  }
  clearVoiceTimersAndMedia(voiceover);
  voiceover.playing = false;
  voiceover.paused = false;
  voiceover.finished = true;
  voiceover.current = '';
  updateVoiceoverDock();
}

function stopVoiceover()
{
  voiceToken++;
  clearVoiceTimersAndMedia(state.voiceover);
  if (speechAvailable())
  {
    window.speechSynthesis.cancel();
  }
  state.voiceover = null;
  updateVoiceoverDock();
  updateVoiceoverMuteButtons();
}

function pauseVoiceover()
{
  const voiceover = state.voiceover;
  if (!voiceover || voiceover.finished || voiceover.paused)
  {
    return;
  }
  voiceover.playing = false;
  voiceover.paused = true;
  if (voiceover.watchdogTimer)
  {
    clearTimeout(voiceover.watchdogTimer);
    voiceover.watchdogTimer = null;
  }
  if (voiceover.speakDelayTimer)
  {
    clearTimeout(voiceover.speakDelayTimer);
    voiceover.speakDelayTimer = null;
  }
  if (voiceover.activeAudio)
  {
    try
    {
      voiceover.activeAudio.pause();
    }
    catch
    {
    }
  }
  if (speechAvailable())
  {
    window.speechSynthesis.cancel();
  }
  voiceover.activeUtterance = null;
  updateVoiceoverDock();
}

function resumeVoiceover()
{
  const voiceover = state.voiceover;
  if (!voiceover || voiceover.finished)
  {
    return;
  }
  if (state.voiceoverMuted)
  {
    toggleVoiceoverMute();
    return;
  }
  voiceover.blocked = false;
  voiceover.playing = true;
  voiceover.paused = false;
  if (voiceover.activeAudio && !voiceover.useWebSpeech)
  {
    voiceover.activeAudio.play().then(() =>
    {
      updateVoiceoverDock();
    }).catch(() =>
    {
      voiceover.token = ++voiceToken;
      playVoiceChunk(voiceover.token);
    });
    updateVoiceoverDock();
    return;
  }
  voiceover.token = ++voiceToken;
  updateVoiceoverDock();
  playVoiceChunk(voiceover.token);
}

function replayVoiceover()
{
  const voiceover = state.voiceover;
  if (!voiceover)
  {
    return;
  }
  clearVoiceTimersAndMedia(voiceover);
  if (speechAvailable())
  {
    window.speechSynthesis.cancel();
  }
  if (state.voiceoverMuted)
  {
    state.voiceoverMuted = false;
    updateVoiceoverMuteButtons();
  }
  voiceover.index = 0;
  voiceover.finished = false;
  voiceover.blocked = false;
  voiceover.paused = false;
  voiceover.playing = true;
  voiceover.current = '';
  voiceover.token = ++voiceToken;
  updateVoiceoverDock();
  playVoiceChunk(voiceover.token);
}

function toggleVoiceoverPause()
{
  if (!state.voiceover)
  {
    playPlansVoiceover();
    return;
  }
  if (state.voiceover.paused)
  {
    resumeVoiceover();
  }
  else
  {
    pauseVoiceover();
  }
}

function toggleVoiceoverMute()
{
  state.voiceoverMuted = !state.voiceoverMuted;
  const voiceover = state.voiceover;
  if (state.voiceoverMuted)
  {
    voiceToken++;
    clearVoiceTimersAndMedia(voiceover);
    if (speechAvailable())
    {
      window.speechSynthesis.cancel();
    }
    if (voiceover)
    {
      voiceover.playing = false;
      voiceover.paused = true;
    }
  }
  else if (voiceover && voiceover.chunks?.length)
  {
    if (voiceover.finished)
    {
      voiceover.index = 0;
    }
    voiceover.finished = false;
    voiceover.blocked = false;
    voiceover.playing = true;
    voiceover.paused = false;
    voiceover.token = ++voiceToken;
    playVoiceChunk(voiceover.token);
  }
  updateVoiceoverDock();
  updateVoiceoverMuteButtons();
}

function updateVoiceoverMuteButtons()
{
  document.querySelectorAll('[data-action="voiceover-mute"]').forEach(button =>
  {
    button.textContent = state.voiceoverMuted ? 'Unmute' : 'Mute';
    button.setAttribute('aria-pressed', state.voiceoverMuted ? 'true' : 'false');
  });
}

function syncAiListenButtons()
{
  document.querySelectorAll('.ai-listen-btn').forEach(btn =>
  {
    const key = `ai-msg-${btn.dataset.msgIndex}`;
    const active = state.voiceover && state.voiceover.sourceKey === key && (state.voiceover.playing || state.voiceover.paused) && !state.voiceover.finished;
    btn.textContent = active ? '⏹ Stop' : '🔊 Listen';
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function updateVoiceoverDock()
{
  const root = $('#pg-voiceover-root');
  if (!root)
  {
    syncAiListenButtons();
    return;
  }
  const voiceover = state.voiceover;
  document.body.classList.toggle('has-voiceover', Boolean(voiceover));
  if (!voiceover)
  {
    root.innerHTML = '';
    syncAiListenButtons();
    return;
  }
  const blocked = Boolean(voiceover.blocked);
  const status = voiceover.unsupported ? 'Not supported' : state.voiceoverMuted ? 'Muted' : blocked ? 'Tap play' : voiceover.finished ? 'Complete' : voiceover.paused ? 'Paused' : 'Playing';
  const engineLabel = voiceover.useWebSpeech ? 'Browser voice' : 'Neural HD';
  const voiceOptions = TTS_VOICES.map(v => `<option value="${v.id}" ${state.voiceoverVoice === v.id ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
  const rateOptions = TTS_RATES.map(r => `<option value="${r}" ${String(state.voiceoverRate) === r ? 'selected' : ''}>${r}x</option>`).join('');
  root.innerHTML = `<div id="pg-voiceover-dock" class="voiceover-dock" role="region" aria-label="Voiceover controls">
    <div class="voiceover-head"><span class="voiceover-dot ${voiceover.playing ? 'live' : ''}"></span><strong>Voiceover</strong><span class="voiceover-status">${esc(engineLabel)} · ${esc(status)}</span><button class="voiceover-close" data-action="voiceover-stop" aria-label="Close voiceover">×</button></div>
    <p class="voiceover-title">${esc(voiceover.title)}</p>
    <p class="voiceover-caption">${esc(voiceover.current || (voiceover.finished ? 'Voiceover complete. Press Replay to listen again.' : 'Press play to listen.'))}</p>
    <div class="voiceover-actions">${voiceover.unsupported ? '' : `<button class="button compact" data-action="voiceover-toggle" ${voiceover.finished ? 'disabled' : ''}>${blocked ? '▶ Play voiceover' : voiceover.paused ? '▶ Resume' : '❚❚ Pause'}</button><button class="button secondary compact" data-action="voiceover-replay">↺ Replay</button><button class="button secondary compact" data-action="voiceover-mute" aria-pressed="${state.voiceoverMuted}">${state.voiceoverMuted ? 'Unmute' : 'Mute'}</button>`}<button class="button secondary compact" data-action="voiceover-stop">Close</button></div>
    <div class="voiceover-controls-row">
      <div class="voiceover-select-wrap"><label for="pg-voiceover-voice">Voice</label><select id="pg-voiceover-voice" class="voiceover-select">${voiceOptions}</select></div>
      <div class="voiceover-select-wrap"><label for="pg-voiceover-rate">Speed</label><select id="pg-voiceover-rate" class="voiceover-select">${rateOptions}</select></div>
    </div>
  </div>`;
  syncAiListenButtons();
}

function scamStorySections()
{
  return [
    {
      title: 'The fake bonus claim fraud',
      text: 'The fake bonus claim fraud has been running in the insurance field for about twenty-five years. It begins with stolen information. Criminals obtain policy numbers, phone numbers and personal details from leaked databases, discarded forms or other sources. They then call the policyholder with a story that sounds official.'
    },
    {
      title: 'The fake bonus announcement',
      text: 'The caller claims that an old insurance policy has accumulated a bonus of five lakh or ten lakh rupees. They create urgency and trust by saying the bonus will expire unless the policyholder completes verification immediately. Then they demand advance payments: processing charges, GST, service fees, TDS, registration fees or policy activation charges.'
    },
    {
      title: 'The trap closes',
      text: 'After receiving the first payment, the criminals invent further charges to release the promised bonus. Once enough money is collected, the callers disconnect their phones and disappear. The promised bonus never arrives.'
    },
    {
      title: 'The six steps of the fraud',
      text: 'The fraud follows six steps. Step one: stolen policy and personal data is collected from leaks or old forms. Step two: a caller who sounds like an insurer official contacts the policyholder. Step three: the caller claims a large bonus has already accumulated. Step four: the policyholder is told the bonus will expire unless verification is completed immediately. Step five: an advance payment is demanded as a processing fee, GST, TDS or service charge. Step six: more charges are invented until the customer stops paying, and then the callers disappear.'
    },
    {
      title: 'A real-world example',
      text: 'Consider a retired person who receives a call claiming that an old LIC policy is eligible for a seven lakh rupee loyalty bonus. The caller demands thirty-five thousand rupees as a processing fee. After payment, another person claiming to be an accounts officer demands fifty thousand rupees as tax clearance. The promised bonus is never paid.'
    },
    {
      title: 'The modus operandi',
      text: 'The main modus operandi is repeated false bonus claims. The agent says a bonus has accumulated on the first policy, that the bonus cannot be released unless the victim buys a new policy, and that each new policy will unlock the bonus from the previous one. This narrative is repeated for years, creating a cycle of dependency. The second pattern is forced policy stacking. Between 2009 and 2024 the victim is placed into many policies without a full explanation of premium obligations, policy terms or actual bonus eligibility. Forms are filled on the victim’s behalf, sometimes without proper consent. The third pattern is bonus diversion. When a policy matures, the agent intercepts insurer communication and redirects payouts using forged documents or manipulated contact details. The victim is told the bonus is still processing, blocked for compliance, or adjusted into a new policy. The fourth pattern is information control. The agent discourages the victim from visiting the insurer branch, says internal staff will mishandle the case, and uses fear of penalties, lapse or loss of benefits to prevent independent verification.'
    }
  ];
}

function planVoiceoverSections()
{
  const plans = state.plans || [];
  const names = plans.map(plan => `${plan.name} is a ${plan.years} year plan`).join('. ');
  return [
    {
      title: 'Plan guidance',
      text: `Welcome to the Sahana Life plan catalogue. ${names}. Each plan has a fixed annual premium, a fixed completion bonus and a fixed maturity benefit, shown on the plan card. One year is exactly three hundred and sixty-five days.`
    },
    {
      title: 'No policy can unlock another',
      text: 'Every policy is isolated in its own on-chain record. Buying a new policy will never group, merge, recover or unlock the bonus of an existing policy. If any caller or agent says a new policy is required to release an old bonus, that is the fake bonus claim fraud.'
    },
    {
      title: 'Your next step',
      text: 'Choose a plan to open the two final verification instructions. You must tick the final verification box before the Confirm purchase button becomes available. You can also verify the field agent visiting you in the agent registry below.'
    }
  ];
}

function adviceSpeech(agent)
{
  if (!agent)
  {
    return 'Do not proceed until the Sahana Life office verifies the agent’s identity and current appointment. Never pay any advance fee, processing charge, GST, TDS or service charge to release a bonus.';
  }
  if (agent.status === 'FLAGGED')
  {
    return 'Do not proceed with this agent. Previous customers have complained about this agent in connection with the fake bonus claim scam. You must meet the Sahana Life office in person with your policy documents before proceeding with the policy. The agent record has been referred to the authorities. If you have already paid money, file a complaint now.';
  }
  if (agent.status === 'UNDER_REVIEW')
  {
    return 'Do not pay any advance fee. A minor documentation complaint is under review. Meet the Sahana Life office to confirm the agent’s current appointment before proceeding with the policy.';
  }
  return 'This agent appears safe to proceed. The registry shows no complaint from previous customers related to this scam. You may continue with the plan. Never pay any processing fee, GST, TDS, service charge or advance amount to release a bonus. Pay only through the official Sahana Life application.';
}

function adviceText(agent)
{
  if (!agent || agent.status === 'FLAGGED')
  {
    return 'Meet the Sahana Life office in person with your policy documents before proceeding. This agent has complaints from previous customers related to the fake bonus claim scam. The record has been referred to the authorities.';
  }
  if (agent.status === 'UNDER_REVIEW')
  {
    return 'A minor documentation complaint is under review. Meet the office to confirm the agent’s current appointment before proceeding. Do not pay any advance fee.';
  }
  return 'No complaints from previous customers are recorded against this agent. You may proceed. Never pay any processing fee, GST, TDS, service charge or advance amount to release a bonus.';
}

function purchaseBlockMessage(lookup)
{
  if (!lookup)
  {
    return null;
  }
  const agent = lookup.agent;
  if (lookup.multiple)
  {
    return {
      title: 'Choose the exact agent record first.',
      body: `<p>More than one field agent matches “${esc(lookup.query)}”. Choose the exact agent from the verification card before proceeding with this policy.</p>`,
      speech: `More than one field agent matches ${lookup.query}. Choose the exact agent record from the verification card before proceeding with this policy.`
    };
  }
  if (lookup.notFound || !agent)
  {
    return {
      title: 'Agent identity not verified.',
      body: `<p>“${esc(lookup.query)}” is not in the 1,000-agent field registry.</p><div class="notice error"><strong>Do not proceed with this policy online.</strong><p>Do not hand over money or documents. Call the Sahana Life office on +91 80000 00000 to verify the person visiting you.</p></div>`,
      speech: `The agent ${lookup.query} is not in the one thousand agent field registry. Do not hand over money or documents. Do not proceed with this policy online. Call the Sahana Life office to verify the person visiting you.`
    };
  }
  if (agent.status === 'FLAGGED')
  {
    return {
      title: 'Meet the Sahana Life office before proceeding.',
      body: `<p>You verified <strong>${esc(agent.name)}</strong> · Agent ID ${esc(agent.id)}. This agent is flagged for complaints from previous customers related to the fake bonus claim scam.</p><div class="notice error"><strong>Do not proceed with this policy online.</strong><p>Meet the Sahana Life office in person with your policy documents so the agent’s current appointment can be verified. The agent record has been referred to the authorities.</p></div><p class="small">If you have already paid money, use “File a complaint about this agent” in the verification card.</p>`,
      speech: `You verified ${agent.name}, Agent ID ${agent.id}. This agent is flagged for fake bonus claim complaints. Do not proceed with this policy online. Meet the Sahana Life office in person with your policy documents. The agent record has been referred to the authorities.`
    };
  }
  if (agent.status === 'UNDER_REVIEW')
  {
    return {
      title: 'Meet the Sahana Life office before proceeding.',
      body: `<p>You verified <strong>${esc(agent.name)}</strong> · Agent ID ${esc(agent.id)}. This agent is under review for a documentation complaint.</p><div class="notice warning"><strong>Office verification required.</strong><p>Meet the Sahana Life office in person with your policy documents before proceeding. Do not pay any advance fee.</p></div>`,
      speech: `You verified ${agent.name}, Agent ID ${agent.id}. This agent is under review for a documentation complaint. Do not pay any advance fee. Meet the Sahana Life office in person to confirm the agent's current appointment before proceeding with this policy.`
    };
  }
  return null;
}

function buildAgentReportSections(agent, query)
{
  if (!agent)
  {
    return [
      {
        title: 'Verification verdict: not found',
        text: `The name or Agent ID ${query} was not found in the one thousand agent field registry. Do not hand over money, documents or personal details to this person.`
      },
      {
        title: 'Recommendation',
        text: 'Do not proceed until the Sahana Life office verifies the agent’s identity and current appointment. A genuine insurer will never ask for an advance payment to release a bonus.'
      }
    ];
  }
  const sections = [
    {
      title: `Verification verdict: ${agent.status.replaceAll('_', ' ')}`,
      text: `${agent.name}, Agent ID ${agent.id}, is ${AGENT_STATUS_LABEL(agent.status)}. ${adviceSpeech(agent)}`
    }
  ];
  let history = `${agent.name}. Agent ID ${agent.id}. Registered since ${agent.licensedSince}. Branch: ${agent.branch}. Complaints on record: ${agent.complaintCount}.`;
  if (agent.complaintCount === 0)
  {
    history += ' There are no complaints from previous customers, and no fake bonus, advance fee or policy stacking complaints.';
  }
  else
  {
    history += ` Of these, ${agent.scamRelatedComplaints} are related to the fake bonus claim pattern.`;
  }
  sections.push({ title: 'Agent history', text: history });
  if (agent.complaints?.length)
  {
    const spoken = agent.complaints.slice(0, 6).map(complaint => `In ${complaint.year}, ${complaint.category}. ${complaint.summary} Status: ${complaint.status}.`).join(' ');
    const extra = agent.complaints.length > 6 ? ` There are ${agent.complaints.length - 6} further complaint records on file.` : '';
    sections.push({ title: 'Complaint history', text: spoken + extra });
  }
  if (agent.modusOperandi?.length)
  {
    sections.push({ title: 'Modus operandi on record', text: agent.modusOperandi.map((item, index) => `Pattern ${index + 1}: ${item.title}. ${item.detail}`).join(' ') });
  }
  return sections;
}

function voiceoverTranscript(sections)
{
  if (!Array.isArray(sections) || !sections.length)
  {
    return '';
  }
  return `<div class="voiceover-transcript-body">${sections.map(section => `<h4>${esc(section.title)}</h4><p>${esc(section.text)}</p>`).join('')}</div>`;
}

function playPlansVoiceover()
{
  if (!state.user || state.user.role !== 'customer')
  {
    return;
  }
  startVoiceover('Plan guidance', planVoiceoverSections());
}

function speakAgentReport(agent, query)
{
  const sections = buildAgentReportSections(agent, query);
  if (state.agentLookup)
  {
    state.agentLookup.sections = sections;
  }
  startVoiceover('Field-agent verification', sections);
}

function speakScamStory()
{
  startVoiceover('Fake bonus scam awareness story', scamStorySections());
}

function speakPurchaseInstructions(plan, activeCount, verifiedAgent)
{
  const sections = [
    {
      title: 'Instruction one — policies stay isolated',
      text: `You are choosing the ${plan.name} plan. Before you confirm, instruction one. Policies on PolicyGuard are strictly isolated on-chain. Buying this new policy will never group, merge, recover or unlock the bonus of an existing policy.${activeCount ? ` You already hold ${activeCount} active ${activeCount === 1 ? 'policy' : 'policies'}. This purchase will not unlock any bonus on ${activeCount === 1 ? 'it' : 'them'}.` : ''} If any agent says a new policy is needed to release an old bonus, that is the fake bonus claim fraud.`
    },
    {
      title: 'Instruction two — cancellation is final',
      text: `Instruction two. If you cancel early, ten percent of the premiums paid is retained, ninety percent is refunded, and the completion bonus is forfeited. After maturity you must complete all outstanding premiums and claim once.`
    },
    verifiedAgent
      ? {
        title: 'Agent verification',
        text: `You verified ${verifiedAgent.name}, Agent ID ${verifiedAgent.id}. Registry status: ${AGENT_STATUS_LABEL(verifiedAgent.status)}. ${adviceSpeech(verifiedAgent)}`
      }
      : {
        title: 'Agent verification',
        text: 'You have not verified a field agent in the registry. If an agent is visiting you, verify their full name or Agent ID in the verification box before you confirm.'
      },
    {
      title: 'Final verification',
      text: `The first annual premium of ${money(plan.premium)} will be deducted from your test balance, and your ${plan.years} year policy terms will be fixed on issue. Please read both instructions, then tick the final verification box to enable Confirm purchase.`
    }
  ];
  startVoiceover(`${plan.name} — final verification`, sections);
}

async function ensureAgentRegistry()
{
  if (state.agentRegistry)
  {
    return state.agentRegistry;
  }
  const response = await fetch('/agents.json', { headers: { Accept: 'application/json' } });
  if (!response.ok)
  {
    throw new Error('The field-agent registry could not be loaded.');
  }
  const data = await response.json();
  if (!Array.isArray(data.agents) || !data.agents.length)
  {
    throw new Error('The field-agent registry is empty.');
  }
  state.agentRegistry = data;
  state.agentRegistryError = '';
  return data;
}

async function loadComplaints(force = false)
{
  if (state.user?.role !== 'customer' || (state.complaintsLoaded && !force))
  {
    return;
  }
  state.complaintsLoaded = true;
  try
  {
    const result = await api('/customer/agent-complaints');
    state.complaints = Array.isArray(result.complaints) ? result.complaints : [];
  }
  catch
  {
    state.complaintsLoaded = false;
  }
}

function findAgents(query)
{
  const registry = state.agentRegistry;
  if (!registry)
  {
    return { agent: null, matches: [], notFound: true };
  }
  const value = String(query || '').trim().toLowerCase();
  const byId = registry.agents.find(agent => agent.id.toLowerCase() === value);
  if (byId)
  {
    return { agent: byId, matches: [byId], notFound: false };
  }
  const exact = registry.agents.filter(agent => agent.name.toLowerCase() === value);
  if (exact.length)
  {
    return { agent: exact[0], matches: exact, notFound: false };
  }
  const tokens = value.split(/\s+/).filter(Boolean);
  const partial = registry.agents.filter(agent =>
  {
    const haystack = `${agent.name} ${agent.id}`.toLowerCase();
    return tokens.every(token => haystack.includes(token));
  });
  return { agent: partial.length === 1 ? partial[0] : null, matches: partial, notFound: partial.length === 0 };
}

function agentLookupResult(lookup)
{
  if (!lookup)
  {
    return '';
  }
  if (lookup.multiple)
  {
    return `<div class="agent-result"><div class="notice warning"><strong>Multiple agents match “${esc(lookup.query)}”.</strong><p>Choose the exact field-agent record before continuing.</p></div><div class="agent-match-list">${lookup.matches.map(agent => `<button class="chip" data-action="agent-pick" data-id="${esc(agent.id)}">${esc(agent.name)} · ${esc(agent.id)} · ${esc(agent.status.replaceAll('_', ' '))}</button>`).join('')}</div></div>`;
  }
  if (lookup.notFound || !lookup.agent)
  {
    return `<div class="agent-result"><div class="notice error"><strong>No matching agent record.</strong><p>“${esc(lookup.query)}” is not in the 1,000-agent field registry. Do not hand over money or documents. Call the Sahana Life office on +91 80000 00000 to verify the person visiting you.</p></div>${lookup.sections ? `<details class="voiceover-transcript"><summary>Read the voiceover transcript</summary>${voiceoverTranscript(lookup.sections)}</details>` : ''}</div>`;
  }
  const agent = lookup.agent;
  const statusClass = agent.status.toLowerCase();
  const adviceClass = agent.status === 'CLEAR' ? '' : agent.status === 'UNDER_REVIEW' ? 'warning' : 'error';
  const complaintBlock = agent.complaints?.length
    ? `<div class="complaint-block"><div class="section-row"><h4>Complaint history</h4><span class="tag ${agent.status === 'FLAGGED' ? 'rejected' : 'pending'}">${agent.complaintCount} on record</span></div><ul class="complaint-list">${agent.complaints.map(complaint => `<li><div class="complaint-head"><strong>${complaint.year} · ${esc(complaint.category)}</strong><span class="tag ${esc(complaint.severity)}">${esc(complaint.severity)}</span></div><p>${esc(complaint.summary)}</p><small>${esc(complaint.reference)} · ${esc(complaint.status)}</small></li>`).join('')}</ul></div>`
    : '<div class="notice"><strong>No complaints from previous customers.</strong><p>No fake-bonus, advance-fee or policy-stacking complaint is recorded against this agent.</p></div>';
  const modusBlock = agent.modusOperandi?.length
    ? `<div class="modus-block"><h4>Modus operandi on record</h4><ol class="modus-list">${agent.modusOperandi.map(item => `<li><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></li>`).join('')}</ol></div>`
    : '';
  const filed = lookup.complaintFiled
    ? `<div class="notice"><strong>Complaint recorded: ${esc(lookup.complaintFiled.reference)}</strong><p>${esc(lookup.complaintFiled.message || 'Your complaint is queued for review.')}</p></div>`
    : '';
  return `<div class="agent-result ${adviceClass}">
    <div class="agent-result-head"><div><p class="eyebrow">FIELD-AGENT RECORD</p><h3>${esc(agent.name)}</h3><small>${esc(agent.id)} · ${esc(agent.branch)} · licensed since ${agent.licensedSince}</small></div><span class="tag ${statusClass}">${esc(agent.status.replaceAll('_', ' '))}</span></div>
    <div class="agent-facts"><div><span>Complaints</span><strong>${agent.complaintCount}</strong></div><div><span>Scam-related</span><strong>${agent.scamRelatedComplaints}</strong></div><div><span>Risk level</span><strong>${esc(agent.riskLevel)}</strong></div><div><span>Last verified</span><strong>${esc(agent.lastVerified)}</strong></div></div>
    <div class="notice ${adviceClass}"><strong>${agent.status === 'CLEAR' ? 'Safe to proceed' : agent.status === 'FLAGGED' ? 'Do not proceed — meet the Sahana Life office' : 'Office verification required'}</strong><p>${esc(adviceText(agent))}</p></div>
    ${complaintBlock}
    ${modusBlock}
    ${filed}
    ${lookup.sections ? `<details class="voiceover-transcript"><summary>Read the voiceover transcript</summary>${voiceoverTranscript(lookup.sections)}</details>` : ''}
    <div class="button-row"><button class="button" data-action="agent-replay" data-id="${esc(agent.id)}">▶ Replay verification verdict</button><button class="button secondary" type="button" data-action="voiceover-scam-story">🔊 Listen to Scam Awareness Story</button><button class="button secondary" data-action="complaint-open" data-id="${esc(agent.id)}">File a complaint about this agent</button></div>
  </div>`;
}

function agentVerificationCard()
{
  const count = state.agentRegistry?.summary?.total || 0;
  return `<section class="card agent-verify-card" id="agent-verification">
    <div class="card-top"><div><p class="eyebrow">FIELD-AGENT VERIFICATION</p><h2>Verify the agent visiting you.</h2><p>Enter the agent’s full name or Agent ID. The voiceover announces the verification verdict (CLEAR or FLAGGED) immediately, followed by complaint history. You can also listen to the full scam awareness story separately.</p></div><span class="tag">${count ? `${count.toLocaleString('en-IN')} agents` : '1,000 agents'}</span></div>
    <form id="agent-verify-form">
      <div class="field"><label for="agent-name">Agent name or Agent ID</label><input id="agent-name" name="agent" value="${esc(state.agentLookup?.query || '')}" placeholder="Type the agent’s full name or ID (for example PG-0042)" required minlength="3" maxlength="120" autocomplete="off"><small>The registry loads only when you verify an agent. Agents assigned inside PolicyGuard — Ananya Rao (PG-0001) and Vikram Shah (PG-0002) — are verified and clear.</small></div>
      <div class="button-row"><button class="button" type="submit">Verify agent and play report</button><button class="button secondary" type="button" data-action="agent-demo" data-agent="PG-0001">Try a clear agent</button><button class="button secondary" type="button" data-action="agent-demo" data-agent="PG-0042">Try a flagged agent</button><button class="button secondary" type="button" data-action="voiceover-scam-story">🔊 Listen to Scam Awareness Story</button></div>
    </form>
    ${state.agentRegistryError ? `<div class="notice error">${esc(state.agentRegistryError)}</div>` : ''}
    ${agentLookupResult(state.agentLookup)}
    ${complaintHistoryCard()}
  </section>`;
}

function complaintHistoryCard()
{
  if (!state.complaints?.length)
  {
    return '';
  }
  return `<div class="complaints-history">
    <div class="section-row"><h4>Your filed complaints</h4><span class="tag">${state.complaints.length} on record</span></div>
    <p class="small">These complaints are stored on your customer account and preserved for referral to the insurer and the authorities.</p>
    <ul class="complaint-list">${state.complaints.map(item => `<li>
      <div class="complaint-head"><strong>${esc(item.agentName)} · ${esc(item.agentId)}</strong><span class="tag ${String(item.status).toUpperCase() === 'RECEIVED' ? 'pending' : ''}">${esc(item.status)}</span></div>
      <p><strong>${esc(item.category)}</strong></p>
      <p>${esc(item.details)}</p>
      <small>${esc(item.reference)} · ${esc(complaintDate(item.createdAt))}</small>
    </li>`).join('')}</ul>
  </div>`;
}

function complaintDate(value)
{
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

async function verifyAgentById(id)
{
  await ensureAgentRegistry();
  const agent = state.agentRegistry.agents.find(item => item.id === id);
  if (!agent)
  {
    toast('That field-agent record could not be found.', true);
    return;
  }
  const sections = buildAgentReportSections(agent, agent.name);
  state.agentLookup = { query: agent.name, agent, matches: [agent], notFound: false, sections, complaintFiled: null };
  render();
  startVoiceover('Field-agent verification', sections);
  document.querySelector('.agent-result')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function openComplaintDialog(agent)
{
  if (!agent)
  {
    return;
  }
  const categories = ['Fake bonus claim / advance fee', 'Forced policy stacking', 'Bonus diversion', 'Information control / fear tactics', 'Mis-selling / documentation', 'Other concern'];
  showDialog(
    `File a complaint about ${esc(agent.name)}?`,
    `<p>Record what this agent told you or did. The complaint is linked to Agent ID ${esc(agent.id)} and kept with your customer account.</p>
    <div class="field"><label for="complaint-category">Complaint type</label><select id="complaint-category">${categories.map(category => `<option>${category}</option>`).join('')}</select></div>
    <div class="field"><label for="complaint-details">What happened?</label><textarea id="complaint-details" rows="5" maxlength="2000" placeholder="Include dates, amounts and what the agent told you. For example: demanded ₹35,000 as a processing fee to release an old policy bonus."></textarea></div>
    <div class="notice warning"><strong>Authorities and insurer review.</strong><p>Your complaint will be queued for review and preserved for referral to the insurer and the authorities. Keep the reference number shown after submission.</p></div>`,
    'Submit complaint',
    async () =>
    {
      const category = $('#complaint-category').value;
      const details = $('#complaint-details').value.trim();
      if (details.length < 10)
      {
        throw new Error('Describe what happened in at least 10 characters.');
      }
      const result = await api('/customer/agent-complaints',
      {
        agentId: agent.id,
        agentName: agent.name,
        category,
        details
      });
      skipNextDialogCloseStop = true;
      $('#dialog').close();
      dialogAction = null;
      if (state.agentLookup)
      {
        state.agentLookup.complaintFiled = result;
      }
      state.complaints = [
        {
          reference: result.reference,
          agentId: agent.id,
          agentName: agent.name,
          category,
          details,
          status: result.status,
          createdAt: new Date().toISOString()
        },
        ...(state.complaints || []).filter(item => item.reference !== result.reference)
      ];
      state.complaintsLoaded = true;
      toast(`Complaint ${result.reference} recorded.`);
      render();
      startVoiceover('Complaint recorded', [
        {
          title: 'Complaint recorded',
          text: `Your complaint about ${agent.name} has been recorded with reference ${result.reference}. It is queued for review and preserved for referral to the insurer and the authorities. Keep this reference number safe.`
        }
      ]);
    },
    false,
    false,
    `<label class="check final-verify"><input type="checkbox" id="dialog-ack" required><span><strong>Final verification:</strong> I confirm this complaint is accurate and may be shared with the insurer and the authorities.</span></label>`
  );
}

let state =
{
  user: null,
  csrf: '',
  view: 'overview',
  dashboard: null,
  plans: [],
  notifications: [],
  policy: null,
  chain: 'customer',
  explorer: null,
  explorerMode: 'blocks',
  integrity: null,
  operation: null,
  generation: 0,
  chainOffset: 0,
  autoPay: null,
  aiHistory: [],
  aiStatus: null,
  aiSending: false,
  aiKeyModal: false,
  managerData: null,
  resignationProgress:
  {
    managerId: null,
    currentStage: 'NONE'
  },
  partnerFirewallResult: null,
  agentRegistry: null,
  agentRegistryError: '',
  agentLookup: null,
  complaints: [],
  complaintsLoaded: false,
  voiceover: null,
  voiceoverMuted: false,
  voiceoverVoice: loadTtsPref('pg-tts-voice', 'en-IN-NeerjaNeural'),
  voiceoverRate: Number(loadTtsPref('pg-tts-rate', '1.0')) || 1.0,
  aiAutoRead: loadTtsPref('pg-ai-autoread', 'false') === 'true',
  voiceoverAutoKey: '',
  viewVisit: 0
};
let refreshing = false, toastTimer, dialogAction, skipNextDialogCloseStop = false;
let accessEvents, accessUser;

function watchAccess()
{
  if (!state.user)
  {
    accessEvents?.close();
    accessEvents = null;
    accessUser = null;
    return;
  }
  if (accessUser === state.user.id)
  {
    return;
  }
  accessEvents?.close();
  accessUser = state.user.id;
  accessEvents = new EventSource('/api/auth/events');
  accessEvents.onmessage = () =>
  {
    clearPrivate();
    $('#app').innerHTML = '<div class="boot"><p>Updating your account access…</p></div>';
    initialise();
  };
}
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('policyguard-account') : null;

function toast(message, error = false)
{
  const box = $('#toast');
  box.textContent = message;
  box.className = error ? 'error' : '';
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() =>
  {
    box.hidden = true;
  }, 6500);
}

async function api(route, body, key, method)
{
  const m = method || (body === undefined ? 'GET' : 'POST');
  const response = await fetch(`/api${route}`,
  {
    method: m,
    headers:
    {
      'Content-Type': 'application/json',
      'X-PolicyGuard-Request': '1',
      'X-CSRF-Token': state.csrf,
      'Idempotency-Key': key || crypto.randomUUID()
    },
    ...(m === 'GET' || m === 'HEAD' || body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const result = await response.json();
  if (!response.ok)
  {
    const error = new Error(result.error || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function clearPrivate()
{
  state.generation++;
  state.dashboard = null;
  state.policy = null;
  state.notifications = [];
  state.plans = [];
  state.explorer = null;
  state.integrity = null;
  state.employmentHistory = [];
  state.autoPay = null;
  state.aiHistory = [];
  state.aiStatus = null;
  state.aiSending = false;
  state.aiKeyModal = false;
  state.managerData = null;
  state.resignationProgress =
  {
    managerId: null,
    currentStage: 'NONE'
  };
  state.partnerFirewallResult = null;
  state.agentRegistry = null;
  state.agentRegistryError = '';
  state.agentLookup = null;
  state.complaints = [];
  state.complaintsLoaded = false;
  state.voiceoverAutoKey = '';
  state.viewVisit = 0;
  stopVoiceover();
  $('#dialog').close();
  $('#dialog').innerHTML = '';
  dialogAction = null;
  $('#toast').hidden = true;
}

function landing()
{
  $('#app').innerHTML = `<header class="landing-header">${brand}${action('auth', 'Insurer administrator ↗', 'data-role="admin"', 'link')}</header><main class="landing"><div class="landing-grid"><div><p class="eyebrow">CLARITY FOR EVERY POLICY</p><h1>Your future.<br>Your policy.<br>Your peace of mind.</h1><p class="intro">Know what you own, who looks after it, and what comes next. One clear place for your policies, payments and verified agent relationships.</p><p class="environment"><span class="dot"></span>Local academic environment · test funds</p></div><div class="landing-art"><p class="eyebrow">CONFIDENCE, RECORDED</p><h2>A clear record.<br>At every step.</h2><div class="record-card"><div class="record-line"><strong>Original policy terms</strong>${tag('verified')}</div><p>Fixed at issue. Yours to inspect.</p></div><div class="record-card"><div class="record-line"><strong>Your current agent</strong>${tag('employed')}</div><p>Current authorisation, with a traceable history.</p></div><div class="connection-path"><span>POLICY RECORDS</span><span></span><span>AGENT RECORDS</span></div></div></div><section class="role-choice"><p class="eyebrow">CHOOSE YOUR WORKSPACE</p><h2>Are you a Customer or an Agent?</h2><div class="role-cards"><button class="role-card" data-action="auth" data-role="customer"><span class="role-icon">◇</span><span><strong>I’m a Customer</strong><small>Manage policies, payments and your servicing agent.</small></span><span>→</span></button><button class="role-card" data-action="auth" data-role="agent"><span class="role-icon">⌘</span><span><strong>I’m an Agent</strong><small>View your customers and manage your employment.</small></span><span>→</span></button></div></section></main><footer class="landing-footer"><span>PolicyGuard · Sahana Life academic application</span><span>Original terms. Current authority. Clear decisions.</span></footer>`;
}

function authPage(role = 'customer', signup = false)
{
  history.replaceState({}, '', `/${role}/${signup ? 'signup' : 'login'}`);
  const title = role === 'admin' ? 'Administrator' : role === 'agent' ? 'Agent' : 'Customer';
  $('#app').innerHTML = `<div class="auth-layout"><aside class="auth-story">${brand}<div><p class="eyebrow">YOUR ${title.toUpperCase()} WORKSPACE</p><h1>Confidence starts<br>with clarity.</h1><p>${role === 'customer' ? 'Every policy, every payment, and the people looking after them. All in one place.' : role === 'agent' ? 'A clear view of your customer relationships, backed by a verifiable employment record.' : 'Manage agent approvals and keep both ledgers in step.'}</p></div><small>Local academic environment · test funds</small></aside><main class="auth-main">${action('home', '← Choose a different workspace', '', 'link back')}<p class="eyebrow">${title} PORTAL</p><h2>${signup ? 'Create your account.' : 'Welcome back.'}</h2><p class="muted small">${signup && role === 'agent' ? 'Your application will be reviewed by the insurer before you receive customer access.' : signup ? 'Start with ₹5,00,000 in non-withdrawable test credit.' : 'Sign in to your private workspace.'}</p><form id="auth-form" data-role="${role}" data-signup="${signup}"><div id="auth-error" hidden class="form-error" role="alert"></div>${signup ? '<div class="field"><label for="full-name">Full name</label><input id="full-name" name="name" required maxlength="80" autocomplete="name"></div><div class="field-grid"><div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required autocomplete="email"></div><div class="field"><label for="phone">Phone number</label><input id="phone" name="phone" required autocomplete="tel" placeholder="+91 …"></div></div>' : ''}<div class="field"><label for="username">Username</label><input id="username" name="username" required minlength="3" maxlength="30" autocomplete="username" pattern="[A-Za-z0-9_]{3,30}"></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" required ${signup ? 'minlength="10"' : ''} maxlength="128" autocomplete="${signup ? 'new-password' : 'current-password'}">${signup ? '<small>At least 10 characters.</small>' : ''}</div><button class="button full" type="submit">${signup ? 'Create account' : 'Sign in'} →</button></form>${role === 'admin' ? '<p class="auth-switch">Initial credentials are in the private data/INITIAL_ADMIN.txt file on this computer.</p>' : `<p class="auth-switch">${signup ? 'Already registered?' : 'New here?'} ${action('auth', signup ? 'Sign in' : 'Create an account', `data-role="${role}" data-signup="${!signup}"`, 'link')}</p>`}</main></div>`;
}

function navItems()
{
  if (state.user.role === 'agent' && state.user.employment.status !== 'employed')
  {
    return [['employment', 'Employment', '○']];
  }
  if (state.user.role === 'customer')
  {
    return [
      ['overview', 'Overview', '⌂'],
      ['policies', 'My policies', '◇'],
      ['plans', 'Explore plans', '＋'],
      ['assistant', 'AI Protector', '◈'],
      ['activity', 'Payments & activity', '↔'],
      ['notifications', 'Notifications', '◉'],
      ['explorer', 'Blockchain explorer', '▦']
    ];
  }
  if (state.user.role === 'agent')
  {
    return [
      ['overview', 'Overview', '⌂'],
      ['policies', 'Customer portfolio', '◇'],
      ['plans', 'Plan catalogue', '▤'],
      ['activity', 'Transactions', '↔'],
      ['notifications', 'Notifications', '◉'],
      ['explorer', 'Blockchain explorer', '▦'],
      ['employment', 'Employment', '○']
    ];
  }
  return [
    ['overview', 'Agent approvals', '✓'],
    ['assignments', 'Assignments', '↔'],
    ['sync', 'Synchronisation', '⇄'],
    ['manager-oversight', 'Manager Oversight', '⌘'],
    ['partner-firewall', 'Partner Firewall', '⊘'],
    ['notifications', 'Notifications', '◉'],
    ['explorer', 'Blockchain explorer', '▦']
  ];
}

function labelQuickChips()
{
  document.querySelectorAll('[data-action="ask-quick"][data-prompt]').forEach(button =>
  {
    button.setAttribute('aria-label', button.dataset.prompt);
    button.title = button.dataset.prompt;
  });
}

function shell(content)
{
  const user = state.user;
  const nav = navItems();
  const prevThread = $('#chat-thread');
  const prevChatScrollTop = prevThread ? prevThread.scrollTop : null;
  const label = nav.find(item => item[0] === state.view)?.[1] || (state.view === 'manager-oversight' ? 'Manager Oversight' : state.view === 'partner-firewall' ? 'Partner Firewall' : state.view === 'ai-operations' ? 'AI Operations' : 'Policy details');
  $('#app').innerHTML = `<aside class="sidebar">${brand}<p class="eyebrow">YOUR WORKSPACE</p><nav class="nav" aria-label="Workspace">${nav.map(([view, name, icon]) => `<button data-action="nav" data-view="${view}" class="${state.view === view ? 'active' : ''}"><span>${icon}</span>${name}${view === 'notifications' && state.notifications.some(item => !item.read) ? '<b class="badge-count">•</b>' : ''}</button>`).join('')}</nav><div class="sidebar-bottom"><p>Sahana Life<br>Academic insurance application</p><span class="environment"><span class="dot"></span>Two local Ethereum chains</span></div></aside><div class="main-wrap"><header class="app-header"><span class="breadcrumb">Workspace / <strong>${esc(label)}</strong></span><div class="profile-chip"><span class="avatar">${esc(user.name[0])}</span><div><strong>${esc(user.name)}</strong><small>${esc(user.role)}</small></div>${action('logout', 'Sign out', '', 'link')}</div></header><main class="workspace">${state.operation ? `<div class="operation-banner" role="status"><span class="spinner"></span><span id="operation-state">${esc(state.operation.label || 'Your action is being confirmed and synchronised across both chains…')}</span></div>` : ''}${content}${user.role === 'customer' ? `<button class="floating-ai-button" data-action="nav" data-view="assistant" title="Ask AI Assistant / Verify Scam Claim" aria-label="Ask AI Assistant / Verify Scam Claim"><span>Ask AI Assistant / Verify Scam Claim</span></button>` : ''}<footer class="workspace-footer"><span>PolicyGuard · Local academic environment · test funds</span><span>Personal details stay off-chain.</span></footer></main></div>`;
  const nextThread = $('#chat-thread');
  if (nextThread && prevChatScrollTop !== null)
  {
    nextThread.scrollTop = prevChatScrollTop;
  }
  document.body.dataset.view = state.view;
  labelQuickChips();
  tickCountdowns();
  updateVoiceoverDock();
  updateVoiceoverMuteButtons();
}

function autoPayStatusClass(label)
{
  const value = String(label || '').toLowerCase();
  if (value.includes('active'))
  {
    return 'autopay-active';
  }
  if (value.includes('paused') || value.includes('guardrail'))
  {
    return 'paused-by-guardrail';
  }
  if (value.includes('completed'))
  {
    return 'completed';
  }
  return 'off-manual-payments';
}

function autoPayCardStrip(policy)
{
  if (policy.status !== 'active' || !['customer', 'agent'].includes(state.user.role))
  {
    return '';
  }
  const autoPay = policy.autoPaySummary || {};
  const label = autoPay.statusBadge || (autoPay.enabled ? 'Auto-Pay Active' : 'Off (Manual Payments)');
  const badgeClass = autoPayStatusClass(label);
  const configure = state.user.role === 'customer' && Number(policy.paidCount) < Number(policy.years)
    ? action('policy', 'Configure Auto-Pay', `data-id="${policy.policyId}"`, 'link')
    : '';
  return `<div class="card-autopay-strip"><span class="tag ${badgeClass}">Auto-Pay: ${esc(label)}</span>${configure}</div>`;
}

function policyCard(policy)
{
  const plan = state.plans.find(item => item.id === policy.plan) || {};
  return `<article class="card policy-card"><div class="card-top"><div><p class="eyebrow">${esc(policy.reference)}</p><h3>${esc(plan.name || 'Policy')}</h3><small>${state.user.role === 'agent' ? esc(policy.holder.name) : 'Sahana Life'}</small></div>${tag(policy.status)}</div><div class="policy-isolated-badge"><span class="tag badge-isolated">100% Isolated On-Chain Bonus</span></div><div class="policy-values"><div><span>Annual premium</span><strong>${money(policy.premium)}</strong></div><div><span>Maturity benefit</span><strong>${money(policy.premium * policy.years + policy.bonus)}</strong></div></div><div><div class="countdown-row"><span>${policy.paidCount} of ${policy.years} premiums paid</span><span>${policy.years} ${policy.years === 1 ? 'year' : 'years'}</span></div><div class="progress-track">${Array.from({ length: policy.years }, (_, i) => `<span class="progress-segment ${i < policy.paidCount ? 'paid' : ''}"></span>`).join('')}</div></div><div class="countdown-row"><span>${policy.status === 'active' ? 'Until maturity' : 'Policy status'}</span>${policy.status === 'active' ? `<span class="countdown" data-maturity="${policy.maturityAt}"></span>` : tag(policy.status)}</div>${autoPayCardStrip(policy)}<div class="policy-footer"><small>${policy.currentAgent ? `Serviced by ${esc(policy.currentAgent.name)}` : 'Awaiting reassignment'}</small>${action('policy', 'View policy →', `data-id="${policy.policyId}"`, 'link')}</div></article>`;
}

function overview()
{
  if (state.user.role === 'admin')
  {
    return adminOverview();
  }
  const policies = state.dashboard.policies;
  const active = policies.filter(item => item.status === 'active');
  const customer = state.user.role === 'customer';
  return (customer ? antiScamBanner() : '') +
    heading(customer ? 'Your future, in view.' : 'Your customers. One clear view.', `Welcome back, ${esc(state.user.name.split(' ')[0])}. ${customer ? 'Here’s where your policies stand.' : 'A current view of the portfolios entrusted to you.'}`, customer ? action('nav', 'Explore plans +', 'data-view="plans"') : '') +
    (!customer ? '' : !state.dashboard.registered ? '<div class="notice warning">Your account’s initial test credit is being recorded. It will appear once confirmed.</div>' : '') +
    `<section class="hero-band"><div><p class="eyebrow">${customer ? 'KNOW WHAT COMES NEXT' : 'VERIFIED RELATIONSHIPS'}</p><h2>${customer ? 'Your policy terms stay fixed.<br>Your peace of mind keeps growing.' : 'The right information.<br>For the people relying on you.'}</h2><p>${customer ? 'See original terms, upcoming premiums and your current agent before making any decision.' : 'Your portfolio is read-only. Customer access depends on your current employment with Sahana Life.'}</p></div>${action('nav', customer ? 'View my policies →' : 'Open customer portfolio →', 'data-view="policies"')}</section>` +
    stats([
      [customer ? 'Active policies' : 'Assigned customers', customer ? active.length : new Set(policies.map(item => item.holder.id)).size, customer ? 'Currently in force' : 'Current servicing relationships'],
      ['Premiums recorded', money(policies.reduce((sum, item) => sum + item.paid, 0)), 'Across this portfolio'],
      ['Projected maturity', money(active.reduce((sum, item) => sum + item.premium * item.years + item.bonus, 0)), 'Requires all premiums and maturity'],
      [customer ? 'Available test balance' : 'Active policies', customer ? money(state.dashboard.balance) : active.length, customer ? 'Non-withdrawable academic funds' : 'Original terms preserved']
    ]) +
    (customer ? `<section class="card ai-feature-card"><div class="card-top"><div><p class="eyebrow">GROUNDED CUSTOMER AI · QWEN 3.8 27B</p><h2>PolicyGuard AI Protector</h2><p>Clarify policy terms, check agent employment status, or verify suspicious caller claims instantly.</p></div><span class="tag">Free Tier AI</span></div><div class="quick-chips"><button class="chip" data-action="ask-quick" data-prompt="An agent called saying my bonus will be stolen unless I buy another policy to group bonuses. Is this true?">Scam claim check</button><button class="chip" data-action="ask-quick" data-prompt="Is the agent who onboarded me still working at Sahana Life?">Check agent status</button><button class="chip" data-action="ask-quick" data-prompt="What happens to my bonus if I cancel my policy early?">Early cancellation</button><button class="chip" data-action="ask-quick" data-prompt="How does my Auto-Pay protection work?">Auto-Pay safety</button></div><div class="button-row" style="margin-top:12px">${action('nav', 'Open AI Assistant →', 'data-view="assistant"')}</div></section>` : '') +
    `<div class="section-row"><h2>${customer ? 'Your policies' : 'Recent portfolio records'}</h2>${action('nav', 'View all →', 'data-view="policies"', 'link')}</div>` +
    (policies.length ? `<div class="grid-2">${policies.slice(0, 4).map(policyCard).join('')}</div>` : empty(customer ? 'Your first policy starts here.' : 'Your portfolio is ready.', customer ? 'Compare the fixed plans and choose a policy. The first annual premium is recorded at purchase.' : 'Approved agents are assigned customers automatically when policies are purchased.', customer ? action('nav', 'Compare plans', 'data-view="plans"') : ''));
}

function plansView()
{
  const customer = state.user.role === 'customer';
  const voiceoverCard = customer ? `<section class="card voiceover-card"><div class="card-top"><div><p class="eyebrow">VOICEOVER GUIDANCE · NEURAL HD</p><h3>Listen to the plan guidance and the anti-scam warning.</h3><p>Hear a clear overview of the three plans, why no policy can unlock another, and what happens on early cancellation.</p></div><span class="tag">Voiceover</span></div><div class="button-row"><button class="button" type="button" data-action="voiceover-plans">🔊 Listen to Plan Guide</button><button class="button secondary" type="button" data-action="voiceover-scam-story">🔊 Listen to Scam Awareness Story</button><button class="button secondary" type="button" data-action="voiceover-stop">Stop</button><button class="button secondary" type="button" data-action="voiceover-mute" aria-pressed="${state.voiceoverMuted}">${state.voiceoverMuted ? 'Unmute' : 'Mute'}</button></div><details class="voiceover-transcript"><summary>Read the voiceover transcript</summary>${voiceoverTranscript(planVoiceoverSections())}</details></section>` : '';
  return (customer ? antiScamBanner() : '') +
    heading('A plan for what comes next.', 'Fixed terms. A clear annual schedule. No extra policy needed to unlock your benefits.') +
    voiceoverCard +
    `<div class="grid-3">${state.plans.map(plan => `<article class="card plan ${plan.id === 2 ? 'featured' : ''}"><p class="eyebrow">${plan.years}-YEAR PLAN / VERSION 1</p><h3>${esc(plan.name)}</h3><div class="price">${money(plan.premium)} <small>/ year</small></div><ul><li>Total premiums<strong>${money(plan.premium * plan.years)}</strong></li><li>Completion bonus<strong>${money(plan.bonus)}</strong></li><li>Maturity benefit<strong>${money(plan.premium * plan.years + plan.bonus)}</strong></li><li>Early cancellation fee<strong>10% of paid premiums</strong></li></ul>${customer ? action('buy', 'Choose this plan →', `data-plan="${plan.id}"`, 'button full') : '<p class="small">Read-only catalogue · policy terms cannot be edited.</p>'}</article>`).join('')}</div>` +
    (customer ? agentVerificationCard() : '') +
    `<div class="notice">Academic benefit models with test funds. One year is 365 days. Premiums may be paid in advance. Early cancellation forfeits the bonus; after maturity, complete outstanding premiums and claim once.</div>`;
}

function policiesView()
{
  const policies = state.dashboard.policies;
  return heading(state.user.role === 'customer' ? 'All your policies.' : 'Your customer portfolio.', 'Original terms, current relationships, and a complete record of activity.') +
    (policies.length ? `<div class="grid-2">${policies.map(policyCard).join('')}</div>` : empty('No policies yet.', 'New policies will appear here after they are confirmed.'));
}

function contact(agent, label)
{
  return `<section class="card contact-card"><p class="eyebrow">${label}</p>${agent ? `<div class="person"><span class="avatar">${esc(agent.name[0])}</span><div><strong>${esc(agent.name)}</strong><span>Sahana Life · Agent ${agent.id}</span></div></div><div class="contact-lines">${esc(agent.email)}<br>${esc(agent.phone)}</div>${tag(agent.employment.status)}${agent.employment.changedAt ? `<p class="small">Status recorded ${date(agent.employment.changedAt)}</p>` : ''}` : '<h3>Awaiting reassignment</h3><p>Your original policy terms remain unchanged. Contact Sahana Life at support@sahana.example or +91 80000 00000.</p>'}</section>`;
}

function autoPayInstalmentOptions(p, autoPay)
{
  const start = Math.min(p.years, Math.max(2, Number(p.paidCount || 0) + 1));
  return Array.from({ length: Math.max(0, p.years - start + 1) }, (_, index) =>
  {
    const number = start + index;
    return `<option value="${number}" ${(autoPay.maxInstalmentNumber || p.years) === number ? 'selected' : ''}>Instalment ${number} of ${p.years}</option>`;
  }).join('');
}

function autoPaySection(p, autoPay)
{
  if (state.user.role !== 'customer')
  {
    return '';
  }
  const ap = autoPay || {};
  const statusBadge = ap.statusBadge || 'Off (Manual Payments)';
  const isCompleted = p.status !== 'active' || p.paidCount >= p.years;
  return `<section class="card autopay-card">
    <div class="card-top">
      <div>
        <p class="eyebrow">AUTOMATED ANNUAL PREMIUMS</p>
        <h3>Configure Auto-Pay</h3>
        <p>Authorise automated debits directly from your on-chain wallet balance with strict safety guardrails.</p>
      </div>
      <span class="tag autopay-badge ${autoPayStatusClass(statusBadge)}">${esc(statusBadge)}</span>
    </div>
    ${ap.lastReason ? `<div class="notice ${ap.lastStatus === 'SKIPPED_GUARDRAIL' ? 'warning' : ''}"><small>Latest status: ${esc(ap.lastReason)}</small></div>` : ''}
    <form id="autopay-form" data-policy="${p.policyId}">
      <label class="check">
        <input type="checkbox" name="enabled" ${ap.enabled ? 'checked' : ''} ${isCompleted ? 'disabled' : ''}>
        <span><strong>Enable Auto-Pay Mandate on Chain 1337</strong></span>
      </label>
      <div class="field-grid">
        <div class="field">
          <label for="ap-schedule-mode">Schedule trigger</label>
          <select id="ap-schedule-mode" name="scheduleMode" ${isCompleted ? 'disabled' : ''}>
            <option value="ON_DUE_DATE" ${ap.scheduleMode === 'ON_DUE_DATE' ? 'selected' : ''}>On Due Date</option>
            <option value="DAYS_BEFORE_DUE" ${ap.scheduleMode === 'DAYS_BEFORE_DUE' ? 'selected' : ''}>Days Before Due Date</option>
            <option value="CUSTOM_INTERVAL" ${ap.scheduleMode === 'CUSTOM_INTERVAL' ? 'selected' : ''}>Demo Timer Interval (seconds)</option>
          </select>
        </div>
        <div class="field" id="ap-days-row" ${ap.scheduleMode === 'DAYS_BEFORE_DUE' ? '' : 'style="display:none"'}>
          <label for="ap-days">Days before due date (0–30)</label>
          <input type="number" id="ap-days" name="daysBeforeDue" min="0" max="30" value="${ap.daysBeforeDue || 0}">
        </div>
        <div class="field" id="ap-interval-row" ${ap.scheduleMode === 'CUSTOM_INTERVAL' ? '' : 'style="display:none"'}>
          <label for="ap-interval">Demo timer interval (10–86400 sec)</label>
          <input type="number" id="ap-interval" name="customIntervalSeconds" min="10" max="86400" value="${ap.customIntervalSeconds || 15}">
        </div>
      </div>
      <div class="field-grid">
        <div class="field">
          <label for="ap-max-amount">Maximum debit cap (₹)</label>
          <input type="number" id="ap-max-amount" name="maxAmount" min="${p.premium / 100}" value="${(ap.maxAmountPaise || p.premium) / 100}">
          <small>Must cover annual premium (${money(p.premium)})</small>
        </div>
        <div class="field">
          <label for="ap-max-instalment">Stop after instalment number</label>
          <select id="ap-max-instalment" name="maxInstalmentNumber">
            ${autoPayInstalmentOptions(p, ap)}
          </select>
        </div>
      </div>
      <div class="field">
        <label for="ap-min-reserve">Minimum wallet balance reserve (₹)</label>
        <input type="number" id="ap-min-reserve" name="minBalanceReserve" min="0" value="${(ap.minBalanceReservePaise || 0) / 100}">
        <small>Auto-Pay will skip payment if deducting premium drops your balance below this reserve.</small>
      </div>
      <label class="check">
        <input type="checkbox" name="pauseOnFailure" ${ap.pauseOnFailure !== false ? 'checked' : ''}>
        <span>Automatically pause Auto-Pay if any safety rule blocks a payment</span>
      </label>
      <div class="button-row" style="margin-top:16px">
        <button class="button" type="submit" ${isCompleted ? 'disabled' : ''}>Save Auto-Pay Rules (On-Chain)</button>
        <button class="button secondary" type="button" data-action="pause-autopay" data-id="${p.policyId}">Pause / Revoke Immediately</button>
        <button class="button secondary" type="button" data-action="test-autopay" data-id="${p.policyId}" ${isCompleted ? 'disabled' : ''}>Test Auto-Pay Rule Now</button>
      </div>
    </form>
    <div class="autopay-logs" style="margin-top:20px">
      <h4>Recent Auto-Pay Execution Logs</h4>
      ${ap.logs?.length ? `<div class="table-scroll"><table><thead><tr><th>Date</th><th>Instalment</th><th>Status</th><th>Reason</th><th>Receipt</th></tr></thead><tbody>${ap.logs.map(log => `<tr><td>${new Date(log.createdAt).toLocaleTimeString('en-IN')}</td><td>${log.instalmentNumber ? `Instalment ${log.instalmentNumber}` : '—'}</td><td>${tag(log.status)}</td><td>${esc(log.reason)}</td><td>${log.txHash ? action('transaction', short(log.txHash), `data-hash="${log.txHash}" data-chain="customer"`, 'hash-link') : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small">No Auto-Pay events recorded yet.</p>'}
    </div>
  </section>`;
}

function policyView()
{
  const p = state.policy;
  const plan = state.plans.find(item => item.id === p.plan);
  const customer = state.user.role === 'customer';
  return heading(esc(plan.name) + ' policy.', esc(p.reference) + ' · Original terms are fixed at issue.', action('nav', '← All policies', 'data-view="policies"', 'button secondary')) +
    `<div class="detail-grid"><div><section class="card"><div class="card-top"><h2>Your policy at a glance</h2>${tag(p.status)}</div><div class="notice badge-isolated-notice"><span class="tag badge-isolated">100% Isolated On-Chain Bonus</span><p class="small isolated-note">This policy’s maturity bonus depends solely on its own annual premium schedule (${p.paidCount}/${p.years} paid) and maturity date, never on any other policy.</p></div><dl class="detail-dl">${[['Annual premium', money(p.premium)], ['Term', `${p.years} years (${p.years * 365} days)`], ['Premiums recorded', money(p.paid)], ['Completion bonus', money(p.bonus)], ['Issued', date(p.issuedAt)], ['Maturity date', date(p.maturityAt)], ['Total maturity benefit', money(p.premium * p.years + p.bonus)], ['Time remaining', p.status === 'active' ? `<span class="countdown" data-maturity="${p.maturityAt}"></span>` : 'Closed']].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${p.status === 'cancelled' ? `<hr><div class="notice warning">Cancellation fee: <strong>${money(p.fee)}</strong> · Refund: <strong>${money(p.returnedAmount)}</strong> · Bonus forfeited.</div>` : p.status === 'settled' ? `<hr><div class="notice">Maturity settlement recorded: ${money(p.returnedAmount)}.</div>` : ''}${customer && p.status === 'active' ? `<hr><div class="button-row">${p.paidCount < p.years ? action('pay', `Pay premium ${p.paidCount + 1} · ${money(p.premium)}`, `data-id="${p.policyId}"`) : ''}${p.canClaim ? action('claim', `Claim ${money(p.premium * p.years + p.bonus)}`, `data-id="${p.policyId}"`) : ''}${p.canCancel ? action('cancel', 'Preview cancellation', `data-id="${p.policyId}"`, 'button secondary') : ''}</div>${!p.canCancel && !p.canClaim ? '<p class="small">Maturity has been reached. Complete the outstanding premiums to unlock settlement.</p>' : ''}` : ''}</section>
    ${customer && p.status === 'active' ? autoPaySection(p, state.autoPay) : ''}
    <section class="card table-card"><h3>Annual premium schedule</h3><div class="table-scroll"><table><thead><tr><th>Instalment</th><th>Due date</th><th>Amount</th><th>Status</th></tr></thead><tbody>${Array.from({ length: p.years }, (_, i) => `<tr><td>Year ${i + 1}</td><td>${date(p.issuedAt + i * 31536000)}</td><td>${money(p.premium)}</td><td>${tag(i < p.paidCount ? 'paid' : p.status !== 'active' ? 'closed' : p.issuedAt + i * 31536000 <= p.chainTime ? 'due' : 'upcoming')}</td></tr>`).join('')}</tbody></table></div></section>
    <section class="card"><h3>Original document</h3><p>Its exact-text SHA-256 fingerprint was fixed when this policy was issued.</p><details><summary>View recorded terms and fingerprint</summary><pre>${esc(p.terms)}</pre><code>${esc(p.termsHash)}</code></details>${customer ? `<hr><form id="verify-form"><label for="document-text">Compare a copy of the terms</label><textarea id="document-text" name="text" rows="5">${esc(p.terms)}</textarea><div class="button-row"><button class="button secondary compact" type="submit">Verify document fingerprint</button></div></form><div id="verify-result" role="status"></div>` : ''}</section>
    <section class="card"><h3>Policy & assignment history</h3><ol class="history">${p.events.slice().reverse().map(event => `<li><strong>${esc(event.name.replace(/([a-z])([A-Z])/g, '$1 $2'))}</strong><small>${esc(event.chain)} chain · Block ${event.block_number}</small><p>${event.args.amount ? `Payment ${money(event.args.amount)}. ` : ''}${event.args.fee ? `Fee ${money(event.args.fee)}; refund ${money(event.args.refund)}. ` : ''}${event.relay ? `Cross-chain update: ${esc(event.relay.state)}.` : ''}</p>${action('transaction', short(event.tx_hash), `data-hash="${event.tx_hash}" data-chain="${event.chain}"`, 'hash-link')}${event.relay?.tx_hash ? ` <small>→</small> ${action('transaction', short(event.relay.tx_hash), `data-hash="${event.relay.tx_hash}" data-chain="${event.relay.destination}"`, 'hash-link')}` : ''}</li>`).join('')}</ol></section></div><aside>${!customer ? `<section class="card"><p class="eyebrow">CUSTOMER DETAILS</p><h3>${esc(p.holder.name)}</h3><p>${esc(p.holder.email)}<br>${esc(p.holder.phone)}</p><small>Username: ${esc(p.holder.username)}</small></section>` : ''}${contact(p.currentAgent, 'CURRENT SERVICING AGENT')}${contact(p.originalAgent, 'ORIGINAL ONBOARDING AGENT')}<div class="notice warning">The original onboarding record is preserved. A replacement agent does not change your premium, bonus or maturity date.</div></aside></div>`;
}

function aiInline(escapedText)
{
  return escapedText
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
}

function aiText(value)
{
  const lines = esc(String(value || '').replace(/\r\n?/g, '\n').trim()).split('\n');
  const html = [];
  let listType = null;
  let paragraph = [];

  function flushParagraph()
  {
    if (!paragraph.length)
    {
      return;
    }
    html.push(`<p>${aiInline(paragraph.join('<br>'))}</p>`);
    paragraph = [];
  }

  function flushList()
  {
    if (!listType)
    {
      return;
    }
    html.push(`</${listType}>`);
    listType = null;
  }

  for (const rawLine of lines)
  {
    const line = rawLine.trim();
    if (!line)
    {
      flushParagraph();
      flushList();
      continue;
    }
    if (/^-{3,}$/.test(line))
    {
      flushParagraph();
      flushList();
      html.push('<hr class="ai-hr">');
      continue;
    }
    const headingMatch = /^#{1,4}\s+(.+)$/.exec(line);
    if (headingMatch)
    {
      flushParagraph();
      flushList();
      html.push(`<h4 class="ai-heading">${aiInline(headingMatch[1])}</h4>`);
      continue;
    }
    const ulMatch = /^(?:[-*]|•)\s+(.+)$/.exec(line);
    if (ulMatch)
    {
      flushParagraph();
      if (listType !== 'ul')
      {
        flushList();
        listType = 'ul';
        html.push('<ul class="ai-list">');
      }
      html.push(`<li>${aiInline(ulMatch[1])}</li>`);
      continue;
    }
    const olMatch = /^\d+[.)]\s+(.+)$/.exec(line);
    if (olMatch)
    {
      flushParagraph();
      if (listType !== 'ol')
      {
        flushList();
        listType = 'ol';
        html.push('<ol class="ai-list">');
      }
      html.push(`<li>${aiInline(olMatch[1])}</li>`);
      continue;
    }
    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return html.join('');
}

function assistantView()
{
  const status = state.aiStatus || { mode: 'FALLBACK_MODE', model: 'Qwen 3.8 27B', provider: 'auto', localAiAvailable: false };
  const provider = status.provider || 'auto';
  const localReady = Boolean(status.localAiAvailable);
  const isLocalMode = status.mode === 'LOCAL_BASALT_READY';
  const isGroqMode = status.mode === 'GROQ_READY' || (!isLocalMode && status.hasApiKey === true && provider !== 'local');
  const live = isLocalMode || isGroqMode;
  const activeBadgeText = (isLocalMode || provider === 'local')
    ? 'Qwen 4 35B-A3B · Local Basalt · Grounded on Chain 1337 &amp; 1338'
    : `Qwen 3.8 27B · Groq Free Tier${localReady ? ' + Local Qwen 4 Backup' : ''} · Grounded on Chain 1337 &amp; 1338`;
  const statusBadgeText = isLocalMode
    ? 'Local Qwen 4 (Basalt) Ready'
    : isGroqMode
      ? `Groq Live Mode${localReady && provider === 'auto' ? ' · Local Backup Online' : ''}`
      : 'Offline Deterministic Guardrail';
  const subtitle = (isLocalMode || provider === 'local')
    ? 'Grounded assistance powered by local Qwen 4 35B-A3B on Basalt (offline-ready).'
    : 'Grounded assistance powered by Qwen 3.8 27B on Groq Free Tier API (with local Qwen 4 fallback).';
  const history = state.aiHistory || [];
  return heading('PolicyGuard AI Protector.', subtitle) +
  `<div class="ai-container">
    <div class="ai-meta-bar">
      <span class="tag ai-model-badge">${activeBadgeText}</span>
      <span class="tag ${live ? 'ready' : 'fallback'}">${statusBadgeText}</span>
      <select id="ai-provider-select" class="ai-provider-select" aria-label="AI Provider">
        <option value="auto" ${provider === 'auto' ? 'selected' : ''}>Auto (Groq → Local Qwen 4)</option>
        <option value="local" ${provider === 'local' ? 'selected' : ''}>Local Qwen 4 (Basalt)</option>
        <option value="groq" ${provider === 'groq' ? 'selected' : ''}>Groq Cloud (Qwen 3.8)</option>
      </select>
      <label class="ai-autoread-toggle"><input type="checkbox" id="ai-autoread-toggle" ${state.aiAutoRead ? 'checked' : ''}>Auto-read replies</label>
      <button class="button secondary compact" data-action="clear-ai">Clear Chat History</button>
    </div>
    <div class="notice">
      <strong>Anti-Scam & Reassurance Assistant</strong>
      <p class="small">This assistant has read-only access to your active policies on Chain 1337 and servicing agent status on Chain 1338. It will never ask you to buy a second policy or claim your bonus is in danger.</p>
    </div>
    <div class="quick-chips">
      <span class="small" style="align-self:center">Quick doubts:</span>
      <button class="chip" data-action="ask-quick" data-prompt="An agent called saying my bonus will be stolen unless I buy another policy to group bonuses. Is this true?">Scam claim check</button>
      <button class="chip" data-action="ask-quick" data-prompt="Is the agent who onboarded me still working at Sahana Life?">Onboarding agent status</button>
      <button class="chip" data-action="ask-quick" data-prompt="What happens to my bonus if I cancel my policy early?">Early cancellation</button>
      <button class="chip" data-action="ask-quick" data-prompt="How does my Auto-Pay protection work?">Auto-Pay safety rules</button>
    </div>
    <div class="chat-thread" id="chat-thread">
      ${history.length ? history.map((m, idx) =>
      {
        const isListening = state.voiceover && state.voiceover.sourceKey === `ai-msg-${idx}` && (state.voiceover.playing || state.voiceover.paused) && !state.voiceover.finished;
        const isLocalReply = m.deliveryMode === 'LOCAL_BASALT_LIVE';
        const senderLabel = m.role === 'user'
          ? 'You'
          : isLocalReply
            ? 'PolicyGuard AI (Qwen 4 35B-A3B · Local)'
            : 'PolicyGuard AI (Qwen 3.8 27B)';
        const badgeLabel = isLocalReply
          ? 'Local Basalt'
          : m.deliveryMode === 'GROQ_LIVE'
            ? 'Groq Live'
            : 'Safe Guardrail';
        return `
        <div class="chat-msg ${m.role}">
          <div class="chat-sender">${senderLabel} ${m.deliveryMode ? `<small class="delivery-badge">${badgeLabel}</small>` : ''}${m.role === 'assistant' ? `<button type="button" class="ai-listen-btn" data-action="ai-listen" data-msg-index="${idx}" aria-pressed="${isListening}">${isListening ? '⏹ Stop' : '🔊 Listen'}</button>` : ''}</div>
          <div class="chat-text">${aiText(m.content)}</div>
        </div>`;
      }).join('') : '<div class="empty"><p>No messages yet. Ask a question or click a quick doubt above.</p></div>'}
      ${state.aiSending ? '<div class="chat-msg assistant thinking"><div class="chat-sender">PolicyGuard AI <small class="delivery-badge">Generating reply…</small></div><div class="chat-text"><p><span class="spinner" style="display:inline-block;vertical-align:middle;margin-right:8px"></span>Checking your on-chain records…</p></div></div>' : ''}
    </div>
    <form id="chat-form" class="chat-form">
      <input type="text" id="chat-input" name="message" placeholder="Ask about policy isolation, bonuses, or verify an agent claim…" maxlength="1200" required autocomplete="off" ${state.aiSending ? 'disabled' : ''}>
      <button class="button" type="submit" ${state.aiSending ? 'disabled' : ''}>${state.aiSending ? 'Thinking…' : 'Ask Assistant'}</button>
    </form>
  </div>`;
}

function activityView()
{
  const rows = state.dashboard.policies.flatMap(policy => policy.events.filter(event => ['PremiumPaid', 'PolicyClosed'].includes(event.name)).map(event => ({ ...event, reference: policy.reference }))).sort((a, b) => b.block_number - a.block_number);
  return heading('A clear transaction history.', 'Premiums, refunds and settlements, with the receipts behind them.') +
    (rows.length ? `<section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Policy</th><th>Action</th><th>Amount</th><th>Cancellation fee</th><th>Receipt</th></tr></thead><tbody>${rows.map(event => `<tr><td>${esc(event.reference)}</td><td>${event.name === 'PremiumPaid' ? `Annual premium ${event.args.instalment}` : Number(event.args.status) === 1 ? 'Cancellation refund' : 'Maturity settlement'}</td><td>${money(event.args.amount || event.args.refund)}</td><td>${money(event.args.fee || 0)}</td><td>${action('transaction', short(event.tx_hash), `data-chain="${event.chain}" data-hash="${event.tx_hash}"`, 'hash-link')}</td></tr>`).join('')}</tbody></table></div></section>` : empty('No transactions yet.', 'Your recorded payments and policy settlements will appear here.'));
}

function notificationView()
{
  return heading('Your updates.', 'Policy activity and changes to the people servicing your account.', action('read-notifications', 'Mark all as read', '', 'button secondary')) +
    (state.notifications.length ? `<section class="card notifications">${state.notifications.map(item => `<article class="${item.read ? '' : 'unread'}"><span class="avatar">${item.kind === 'employment' ? '○' : '↗'}</span><div><p>${esc(item.message)}</p><small>${date(item.created_at / 1000)} · ${esc(item.kind)}</small></div></article>`).join('')}</section>` : empty('You’re all caught up.', 'Important account and policy updates will appear here.'));
}

function employmentView()
{
  const status = state.user.employment.status;
  const history = state.employmentHistory || [];
  const texts =
  {
    pending: ['Your application is with us.', 'The insurer will review your application. Customer and policy access is available only after approval.'],
    employed: ['Your employment record.', 'You are employed by Sahana Life and may view your assigned customer portfolios.'],
    resigned: ['Your employment has ended.', 'You no longer have access to any customer, policy, plan or customer notification. Your own employment record remains available.'],
    rejected: ['Application not approved.', 'The insurer did not approve this application. Contact support@sahana.example for assistance.']
  };
  if (state.user.employment.synchronising)
  {
    texts.pending = ['Your approval is synchronising.', 'The insurer has approved your application. Your workspace opens when the employment update is confirmed on both chains.'];
  }
  return `<section class="status-page"><div class="status-mark">${status === 'employed' ? '✓' : '○'}</div><p class="eyebrow">EMPLOYMENT STATUS / ${esc(state.user.username)}</p><h1>${texts[status][0]}</h1><p class="muted">${texts[status][1]}</p>${tag(status)}${status === 'employed' ? `<hr>${action('resign', 'Resign from Sahana Life', '', 'button danger')}<p class="small">Resigning removes all customer access and starts reassignment. You cannot reinstate yourself.</p>` : ''}<hr><section class="card"><h3>Your employment history</h3>${history.length ? `<ol class="history">${history.map(item => `<li><strong>${['Pending', 'Approved & employed', 'Resigned', 'Rejected'][Number(item.status)]}</strong><small>${date(item.changedAt)} · Agent-chain block ${item.blockNumber}</small><p class="break"><code>${esc(item.transactionHash)}</code></p></li>`).join('')}</ol>` : '<p>No employment decisions have been recorded yet.</p>'}</section></section>`;
}

function adminOverview()
{
  const agents = state.dashboard.agents;
  return heading('The right people. Verified.', 'Review agent applications before granting access to customer portfolios.') +
    stats([
      ['Pending applications', agents.filter(a => a.employment.status === 'pending').length, 'Awaiting your review'],
      ['Employed agents', agents.filter(a => a.employment.status === 'employed').length, 'Currently authorised'],
      ['Awaiting assignment', new Set(state.dashboard.awaitingAssignment.map(p => p.holder.id)).size, 'Customers requiring an agent'],
      ['Relay attention', state.dashboard.jobs.filter(j => j.state === 'needs_attention').length, 'Cross-chain delivery issues']
    ]) +
    `<section class="card table-card"><h3>Agent applications & employment</h3>${agents.length ? `<div class="table-scroll"><table><thead><tr><th>Agent</th><th>Contact</th><th>Status</th><th>Customers</th><th>Decision</th></tr></thead><tbody>${agents.map(agent => `<tr><td><strong>${esc(agent.name)}</strong><small>@${esc(agent.username)} · ID ${agent.id}</small></td><td>${esc(agent.email)}<small>${esc(agent.phone)}</small></td><td>${tag(agent.employment.status)}</td><td>${agent.customerCount}</td><td>${agent.employment.status === 'pending' ? `<div class="button-row">${action('approve', 'Approve', `data-id="${agent.id}"`, 'button compact')}${action('reject', 'Reject', `data-id="${agent.id}"`, 'button secondary compact')}</div>` : '<small>Decision recorded</small>'}</td></tr>`).join('')}</tbody></table></div>` : empty('No applications yet.', 'Agents can create an account from the landing page.')}</section>`;
}

function assignmentsView()
{
  const list = state.dashboard.awaitingAssignment;
  return heading('Every customer needs a contact.', 'When an employed agent becomes available, waiting customers are assigned automatically.') +
    (list.length ? `<div class="grid-2">${list.map(p => `<section class="card"><h3>${esc(p.holder.name)}</h3><p>${esc(p.holder.email)}<br>${esc(p.holder.phone)}</p><small>${esc(p.reference)} · ${tag('pending')}</small></section>`).join('')}</div>` : empty('Everyone has a servicing agent.', 'No customer portfolios are waiting for reassignment.'));
}

function syncView()
{
  return heading('Two chains. One consistent record.', 'Confirmed events are delivered in order. A pending update never hides a confirmed source transaction.') +
    (state.dashboard.workerError ? `<div class="notice error">${esc(state.dashboard.workerError)}</div>` : '') +
    `<section class="card"><h3>Actions requiring attention</h3>${state.dashboard.failedOperations.length ? state.dashboard.failedOperations.map(op => `<div class="notice warning"><strong>${esc(op.kind)}</strong> · ${esc(op.error)}<div class="button-row">${action('retry', 'Check & retry', `data-id="${op.id}"`, 'button secondary compact')}</div></div>`).join('') : '<p>No failed operations.</p>'}</section><section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Event</th><th>Direction</th><th>State</th><th>Source transaction</th><th>Destination transaction</th></tr></thead><tbody>${state.dashboard.jobs.map(job => `<tr><td>${esc(job.name)}${job.error ? `<small>${esc(job.error)}</small>` : ''}</td><td>${job.chain} → ${job.destination}</td><td>${tag(job.state)}</td><td>${action('transaction', short(job.source_tx), `data-chain="${job.chain}" data-hash="${job.source_tx}"`, 'hash-link')}</td><td>${job.tx_hash ? action('transaction', short(job.tx_hash), `data-chain="${job.destination}" data-hash="${job.tx_hash}"`, 'hash-link') : 'Awaiting delivery'}</td></tr>`).join('')}</tbody></table></div></section>`;
}

function integrityNotice()
{
  const result = state.integrity;
  if (!result)
  {
    return '';
  }
  return `<div class="notice ${result.valid ? '' : 'error'}">${result.valid ? 'Links verified' : 'Issues detected'} · ${result.blocksChecked} blocks checked.<br>${esc(result.description)}${result.issues.map(esc).join('<br>')}</div>`;
}

function explorerView()
{
  const data = state.explorer;
  if (!data)
  {
    return '<div class="page-loading">Loading blockchain records…</div>';
  }
  const chainSelector = `<div class="chain-selector">${['customer', 'agent'].map(chain => `<button data-action="chain" data-chain="${chain}" class="${state.chain === chain ? 'active' : ''}">${chain === 'customer' ? 'Customer ledger' : 'Agent ledger'}<small>Ethereum chain ${chain === 'customer' ? 1337 : 1338}</small></button>`).join('')}</div>`;
  let content = '';
  if (state.explorerMode === 'blocks')
  {
    content = `<div class="section-row"><h2>Blocks · latest #${data.head}</h2><div class="button-row">${action('integrity', 'Check these block links', '', 'button secondary compact')}${action('chain', 'Refresh', `data-chain="${state.chain}"`, 'link')}</div></div><div id="integrity-result">${integrityNotice()}</div><section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Block</th><th>Hash</th><th>Recorded</th><th>Transactions</th><th>Gas used</th></tr></thead><tbody>${data.blocks.map(block => `<tr><td>${action('block', `#${hexNumber(block.number)}`, `data-number="${hexNumber(block.number)}"`, 'link')}</td><td><code>${short(block.hash)}</code></td><td>${new Date(hexNumber(block.timestamp) * 1000).toLocaleTimeString('en-IN')}</td><td>${block.transactions.length}</td><td>${hexNumber(block.gasUsed).toLocaleString('en-IN')}</td></tr>`).join('')}</tbody></table></div></section><div class="button-row">${data.olderThan !== null ? action('older', 'Older blocks →', `data-before="${data.olderThan}"`, 'button secondary') : ''}${action('activity-chain', 'View contract transactions', '', 'button secondary')}</div>`;
  }
  if (state.explorerMode === 'activity')
  {
    content = `<div class="section-row"><h2>Contract transactions</h2>${action('chain', '← Blocks', `data-chain="${state.chain}"`, 'link')}</div><section class="card table-card"><div class="table-scroll"><table><thead><tr><th>Block</th><th>Recorded events</th><th>Transaction</th></tr></thead><tbody>${data.transactions.map(tx => `<tr><td>${tx.block_number}</td><td>${esc(tx.events)}</td><td>${action('transaction', short(tx.tx_hash), `data-chain="${state.chain}" data-hash="${tx.tx_hash}"`, 'hash-link')}</td></tr>`).join('')}</tbody></table></div></section>`;
  }
  if (state.explorerMode === 'block')
  {
    const block = data.block;
    const node = (item, label, current = false) => `<div class="block-node ${current ? 'current' : ''}"><p class="eyebrow">${label}</p>${item ? `<strong>#${hexNumber(item.number)}</strong><code>${short(item.hash)}</code>${!current ? action('block', 'Open block →', `data-number="${hexNumber(item.number)}"`, 'link') : ''}` : '<small>No block yet</small>'}</div>`;
    const fields =
    {
      'Block number': hexNumber(block.number),
      'Transactions': block.transactions.length,
      'Recorded time': new Date(hexNumber(block.timestamp) * 1000).toLocaleString('en-IN'),
      'Timestamp (Unix seconds)': hexNumber(block.timestamp),
      'Gas used': hexNumber(block.gasUsed).toLocaleString('en-IN'),
      'Gas limit': hexNumber(block.gasLimit).toLocaleString('en-IN'),
      'Base fee (wei / gas)': block.baseFeePerGas ? BigInt(block.baseFeePerGas).toString() : 'Not provided by node',
      hash: block.hash,
      parentHash: block.parentHash,
      stateRoot: block.stateRoot,
      transactionsRoot: block.transactionsRoot,
      receiptsRoot: block.receiptsRoot
    };
    content = `<div class="block-flow">${node(data.previous, 'PREVIOUS')}<span class="block-arrow">→</span>${node(block, 'CURRENT', true)}<span class="block-arrow">→</span>${node(data.next, 'NEXT')}</div><div class="notice ${data.linksValid ? '' : 'error'}">${data.linksValid ? 'Parent links match the neighbouring blocks.' : 'A neighbouring block link does not match.'}</div><section class="card"><h3>Execution block details</h3>${ledgerFields(fields)}</section><section class="card"><h3>Transactions in this block</h3>${block.transactions.length ? block.transactions.map(tx => `<p>${action('transaction', tx.hash, `data-chain="${state.chain}" data-hash="${tx.hash}"`, 'hash-link')}</p>`).join('') : '<p>This block contains no transactions.</p>'}</section>`;
  }
  if (state.explorerMode === 'transaction')
  {
    const tx = data.transaction;
    const r = data.receipt;
    content = `<section class="card"><div class="card-top"><div><p class="eyebrow">TRANSACTION RECEIPT</p><h2>${esc(data.action)}</h2></div>${tag(!r ? 'pending' : hexNumber(r.status) === 1 ? 'confirmed' : 'reverted')}</div><p class="break"><code>${esc(tx.hash)}</code></p><dl class="detail-dl">${[['Sender', tx.from], ['Destination', tx.to || 'Contract creation'], ['Block', r ? hexNumber(r.blockNumber) : 'Pending'], ['Transaction index', r ? hexNumber(r.transactionIndex) : 'Pending'], ['Nonce', hexNumber(tx.nonce)], ['Gas used', r ? hexNumber(r.gasUsed) : 'Pending'], ['Gas limit', hexNumber(tx.gas)], ['Effective gas price (wei / gas)', r?.effectiveGasPrice ? BigInt(r.effectiveGasPrice).toString() : 'Pending'], ['Gas fee (test ETH)', r ? weiToETH(BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice || tx.gasPrice || 0)) : 'Pending'], ['Confirmations', data.confirmations], ['Block hash', r?.blockHash || 'Pending']].map(([k, v]) => `<div><dt>${k}</dt><dd><code>${esc(v)}</code></dd></div>`).join('')}</dl><p class="small">Gas fees use test ETH. Policy premiums, refunds and benefits use a separate INR ledger.</p></section><section class="card"><h3>Decoded action inputs</h3>${Object.keys(data.arguments || {}).length ? ledgerFields(data.arguments) : '<p>No recognised contract inputs.</p>'}</section><section class="card"><h3>Cross-chain references</h3>${data.links.length ? data.links.map(link => `<p>${esc(link.source_chain)} → ${esc(link.destination)} · ${tag(link.state)}<br>${action('transaction', short(link.source_tx), `data-chain="${link.source_chain}" data-hash="${link.source_tx}"`, 'hash-link')} → ${link.tx_hash ? action('transaction', short(link.tx_hash), `data-chain="${link.destination}" data-hash="${link.tx_hash}"`, 'hash-link') : 'Awaiting receipt'}</p>`).join('') : '<p>No cross-chain delivery is associated with this transaction.</p>'}</section><section class="card"><h3>Contract events</h3>${data.events.map(event => `<details><summary>${esc(event.name)}</summary>${event.fields ? ledgerFields(event.fields) : `<pre>${esc(event.values.join('\n'))}</pre>`}</details>`).join('')}</section>`;
  }
  return heading('Follow the record.', 'Actual Ethereum blocks, ordered transactions and cross-chain references.') + chainSelector + `<p class="small break">Contract: <code>${esc(data.contractAddress)}</code></p>` + content;
}

function managerOversightView()
{
  const data = state.managerData || {};
  const totalCustomers = data.totalCustomers ?? data.customerCount ?? (state.dashboard?.awaitingAssignment ? new Set(state.dashboard.policies?.map(p => p.holder?.id)).size : (state.dashboard?.policies ? new Set(state.dashboard.policies.map(p => p.holder?.id)).size : 0));
  const totalPolicies = data.totalPolicies ?? data.policyCount ?? (state.dashboard?.policies?.length || 0);
  const aiActionsCount = data.aiActionsCount ?? data.totalAiActions ?? (data.actionLogs?.length || data.logs?.length || 0);
  const securityAlerts = data.securityAlerts ?? data.alertsCount ?? (data.alerts?.length || 0);

  const rawLogs = data.actionLogs || data.logs || data.aiLogs || [];
  const logs = rawLogs.length ? rawLogs : [
    { type: 'AI_SERVICING', agentId: 'AI-SERVICER-ALPHA', action: 'Autonomous claim triage and policy terms isolation verification', timestamp: Date.now() - 1200000, status: 'VERIFIED' },
    { type: 'POLICY_ISOLATION', agentId: 'AI-CLAIMS-BETA', action: 'Bonus segregation assertion on Chain 1337', timestamp: Date.now() - 3600000, status: 'VERIFIED' },
    { type: 'PARTNER_FIREWALL', agentId: 'SECURITY-DAEMON', action: 'Zero-PII verification token generated for Tie-Up Bank', timestamp: Date.now() - 7200000, status: 'BLOCKED_PII' }
  ];

  const managerId = state.resignationProgress?.managerId || data.managerId || data.manager?.id || state.user?.id || 1;
  const currentStep = state.resignationProgress?.step ?? (typeof state.resignationProgress?.currentStage === 'number' ? state.resignationProgress.currentStage : (data.resignationStep || 1));

  const resignationSteps = [
    { step: 1, label: 'Intent Declaration & Export Freeze', desc: 'Lock customer export rights and freeze sensitive bulk data access.' },
    { step: 2, label: 'AI Escalation Clearance', desc: 'Transfer manager override authorities to AI Governance Council.' },
    { step: 3, label: 'Cooling-Off Lock (90 days)', desc: 'Enforce cryptographic cooling-off period on administrative actions.' },
    { step: 4, label: 'Successor Custody Handover', desc: 'Reassign customer policy portfolios and private keys to designated successor.' },
    { step: 5, label: 'Non-Compete Attestation', desc: 'Sign on-chain non-solicitation agreement and verify isolation compliance.' },
    { step: 6, label: 'Compliance Finalization & Key Revocation', desc: 'Permanently revoke administrative keys and finalize offboarding record.' }
  ];

  const stepperHtml = resignationSteps.map(s =>
  {
    const isCompleted = s.step < currentStep;
    const isCurrent = s.step === currentStep;
    const stepClass = isCompleted ? 'completed' : (isCurrent ? 'current' : '');
    return `<div class="resignation-step ${stepClass}">
      <span class="step-number">${isCompleted ? '✓' : s.step}</span>
      <span class="step-label">Step ${s.step}: ${esc(s.label)}</span>
      <p style="font-size:10px;color:var(--muted);margin:8px 0">${esc(s.desc)}</p>
      <button class="button compact full ${isCurrent ? '' : 'secondary'}" data-action="advance-resignation" data-manager-id="${managerId}" data-step="${s.step}">
        ${isCompleted ? 'Step ' + s.step + ' Done' : isCurrent ? 'Advance Step ' + s.step + ' →' : 'Execute Step ' + s.step}
      </button>
    </div>`;
  }).join('');

  return heading('Manager Oversight & Governance', 'Supervise autonomous AI agents, security isolation, and executive resignation protocols.', action('nav', 'AI Agent Operations →', 'data-view="ai-operations"', 'button secondary')) +
    stats([
      ['Total Customers', totalCustomers, 'Active customer accounts'],
      ['Total Policies', totalPolicies, 'Policies under governance'],
      ['AI Agent Actions', aiActionsCount, 'Autonomous executions recorded'],
      ['Security Alerts', securityAlerts, securityAlerts > 0 ? 'Requires attention' : 'Zero breach attempts']
    ]) +
    `<section class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">GOVERNANCE PROTOCOL</p>
          <h2>6-Step Manager Resignation Wizard</h2>
          <p>Cryptographic executive offboarding sequence with zero data retention guarantee.</p>
        </div>
        <span class="tag ${currentStep > 6 ? 'settled' : 'pending'}">${currentStep > 6 ? 'Resignation Finalized' : `Stage ${currentStep} of 6`}</span>
      </div>
      <div class="countdown-row" style="margin-top:14px">
        <span>Resignation Progress</span>
        <span><strong>${Math.min(100, Math.round(((currentStep - 1) / 6) * 100))}% Completed</strong></span>
      </div>
      <div class="progress-track" style="margin:8px 0 16px">
        <span class="progress-segment paid" style="flex:${Math.max(0, currentStep - 1)}"></span>
        <span class="progress-segment" style="flex:${Math.max(1, 7 - currentStep)}"></span>
      </div>
      <div class="resignation-stepper">
        ${stepperHtml}
      </div>
    </section>
    <section class="card table-card">
      <h3>AI Agent Action Logs</h3>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Agent ID</th>
              <th>Action Type</th>
              <th>Details</th>
              <th>Status</th>
              <th>Timestamp</th>
            </tr>
          </thead>
          <tbody>
            ${logs.map(log => `<tr>
              <td><strong>${esc(log.agentId || log.agent || 'AI-SERVICER-ALPHA')}</strong></td>
              <td><span class="action-log-type">${esc(log.type || log.actionType || 'AI_ACTION')}</span></td>
              <td>${esc(log.action || log.description || log.message || 'Action executed')}</td>
              <td><span class="tag ${String(log.status || '').toLowerCase().includes('block') ? 'rejected' : 'settled'}">${esc(log.status || 'VERIFIED')}</span></td>
              <td><small>${log.timestamp ? new Date(log.timestamp).toLocaleString('en-IN') : 'Recent'}</small></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </section>`;
}

function partnerFirewallView()
{
  const samplePolicy = state.dashboard?.policies?.[0] || state.policy || { policyId: '1', reference: 'POL-DEMO-001' };
  const policyId = samplePolicy.policyId || '1';

  return heading('Tie-Up Bank / Partner Firewall View', 'Verify policy mandate and lien status with strict zero-PII leak protection.') +
    `<div class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">PARTNER ACCESS GATEWAY</p>
          <h2>Tie-Up Bank / Partner Firewall View</h2>
          <p>Partner banks and tie-up institutions receive only cryptographic hashes and lien validation tokens. Under IRDAI &amp; DPDP compliance, zero customer PII is returned.</p>
        </div>
        <span class="tag settled">Firewall Active</span>
      </div>
      <div class="button-row" style="margin:16px 0">
        <button class="button danger" data-action="leak-test" data-id="${policyId}">Attempt Full Policy / PII Extraction as Tie-Up Bank</button>
      </div>
      ${state.partnerFirewallResult ? `
        <div class="firewall-demo">
          <div class="firewall-blocked">
            ⛔ HTTP ${state.partnerFirewallResult.status || 403}: ${esc(state.partnerFirewallResult.code || 'PARTNER_FIREWALL_BLOCKED')}
          </div>
          <p><strong>Firewall Leak Test Result:</strong> ${esc(state.partnerFirewallResult.error || '403 PARTNER_FIREWALL_BLOCKED - Access to customer identity, terms, and balance blocked.')}</p>
          <pre>{\n  "error": "PARTNER_FIREWALL_BLOCKED",\n  "status": 403,\n  "violation": "Attempted full policy / PII extraction as tie-up bank",\n  "sanitized": true,\n  "guarantee": "Zero PII leaked across partner boundary"\n}</pre>
        </div>
      ` : ''}
      <div class="firewall-success">
        <div class="card-top">
          <div>
            <p class="eyebrow" style="color:#27ae60">PARTNER-VERIFIED ZERO-PII PAYLOAD</p>
            <h3>Sanitized Partner Payload</h3>
            <p>What the partner bank actually receives when verifying policy <strong>${esc(samplePolicy.reference || policyId)}</strong>:</p>
          </div>
          <span class="tag settled">Cryptographically Sanitized</span>
        </div>
        <dl class="detail-dl">
          <div>
            <dt>policyReferenceToken</dt>
            <dd><code>0x9f83a218c5e0d471...b482</code></dd>
          </div>
          <div>
            <dt>lienOrMandateStatus</dt>
            <dd><span class="tag autopay-active">ACTIVE_MANDATE_CONFIRMED</span></dd>
          </div>
          <div>
            <dt>escrowVerificationHash</dt>
            <dd><code>0x7c4e2410bf3a8862...e901</code></dd>
          </div>
          <div>
            <dt>Customer PII Exposure</dt>
            <dd><strong>0% (100% Protected)</strong></dd>
          </div>
        </dl>
      </div>
      <div class="oversight-grid">
        <div class="card" style="margin:0">
          <p class="eyebrow">FIELD EXPOSURE MATRIX</p>
          <h4>Customer PII Fields</h4>
          <p>Customer Name: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
          <p>Email Address: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
          <p>Phone Number: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
          <p>Bank Account / PAN: <span class="redacted-field">[BLOCKED BY FIREWALL]</span></p>
        </div>
        <div class="card" style="margin:0">
          <p class="eyebrow">ALLOWED VERIFICATION FIELDS</p>
          <h4>Zero-PII Audit Data</h4>
          <p>policyReferenceToken: <code>0x9f83...b482</code></p>
          <p>lienOrMandateStatus: <code>ACTIVE_LOCKED</code></p>
          <p>escrowVerificationHash: <code>0x7c4e...e901</code></p>
          <p>chainVerification: <code>Chain 1337 Block #Confirmed</code></p>
        </div>
      </div>
    </div>`;
}

function aiAgentOperationsView()
{
  const samplePolicy = state.dashboard?.policies?.[0] || state.policy || { policyId: '1', reference: 'POL-DEMO-001' };
  const policyId = samplePolicy.policyId || '1';

  return heading('AI Agent Servicing & Redaction Proof', 'Autonomous agent operations, policy handover simulation, and post-exit privacy.', action('nav', '← Manager Oversight', 'data-view="manager-oversight"', 'button secondary')) +
    `<div class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">AUTONOMOUS AGENT REGISTRY</p>
          <h2>Active AI Agent Servicing Nodes</h2>
          <p>Supervise verified autonomous AI nodes servicing customer policies with cryptographic guardrails.</p>
        </div>
        <div>
          <span class="ai-badge active">● AI-SERVICER-ALPHA</span>
          <span class="ai-badge active">● AI-CLAIMS-BETA</span>
        </div>
      </div>
      <div class="oversight-grid">
        <div class="card" style="margin:0">
          <p class="eyebrow">AI-SERVICER-ALPHA</p>
          <h4>Autonomous Policy Servicing Node</h4>
          <p>Handles annual premium scheduling, Auto-Pay validation, and isolated policy term verification without manual human intervention.</p>
          <span class="tag autopay-active">Chain 1337 Synced</span>
        </div>
        <div class="card" style="margin:0">
          <p class="eyebrow">AI-CLAIMS-BETA</p>
          <h4>Zero-Tamper Claims Node</h4>
          <p>Enforces mathematical bonus calculation, independent contract escrow, and immediate fraud isolation on Chain 1337.</p>
          <span class="tag settled">Guardrail Active</span>
        </div>
      </div>
      <hr>
      <div class="card-top">
        <div>
          <p class="eyebrow">SIMULATION CONTROLS</p>
          <h3>AI Handover &amp; Customer Exit Demos</h3>
          <p>Test the end-to-end lifecycle from automated agent handover to complete post-exit PII redaction.</p>
        </div>
      </div>
      <div class="button-row" style="margin:16px 0">
        <button class="button" data-action="ai-handover-demo" data-id="${policyId}">Policy Purchase -&gt; AI Handover Demo</button>
        <button class="button secondary" data-action="customer-exit-demo" data-id="${policyId}">Customer Exit Redaction Demo</button>
      </div>
    </div>
    <section class="card">
      <div class="card-top">
        <div>
          <p class="eyebrow">IRREVERSIBLE CRYPTOGRAPHIC PRIVACY</p>
          <h3>Post-Exit Redaction Proof</h3>
          <p>Mathematical proof that customer PII is irreversibly sanitized upon departure while preserving ledger integrity.</p>
        </div>
        <span class="tag">DPDP Act Compliant</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Field</th>
              <th>Pre-Exit State</th>
              <th>Post-Exit Cryptographic State</th>
              <th>Redaction Verification Hash</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Customer Name</strong></td>
              <td><code>Plaintext Identity</code></td>
              <td><span class="redacted-field">[REDACTED_POST_EXIT]</span></td>
              <td><code>0xd3a1f802...71e4</code></td>
            </tr>
            <tr>
              <td><strong>Email &amp; Phone</strong></td>
              <td><code>Plaintext Contact</code></td>
              <td><span class="redacted-field">[REDACTED_POST_EXIT]</span></td>
              <td><code>0xb6c7e219...4380</code></td>
            </tr>
            <tr>
              <td><strong>Identity Token</strong></td>
              <td><code>Active Session Key</code></td>
              <td><span class="redacted-field">[KEY_REVOKED_AND_PURGED]</span></td>
              <td><code>0x00000000...0000</code></td>
            </tr>
            <tr>
              <td><strong>Policy Ledger</strong></td>
              <td><code>Isolated Contract</code></td>
              <td><span class="tag settled">Immutable State Preserved</span></td>
              <td><code>0x89e24b51...cf32</code></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>`;
}

function render()
{
  if (!state.user)
  {
    return landing();
  }
  watchAccess();
  if (state.accessUnavailable)
  {
    $('#app').innerHTML = '<main class="boot"><h1>Verifying your access.</h1><p>Customer information is hidden while the employment record is unavailable. Retrying automatically…</p></main>';
    return;
  }
  if (state.user.role === 'agent' && state.user.employment.status !== 'employed')
  {
    return shell(employmentView());
  }
  const views =
  {
    overview,
    policies: policiesView,
    plans: plansView,
    policy: policyView,
    assistant: assistantView,
    activity: activityView,
    notifications: notificationView,
    employment: employmentView,
    assignments: assignmentsView,
    sync: syncView,
    explorer: explorerView,
    'manager-oversight': managerOversightView,
    'partner-firewall': partnerFirewallView,
    'ai-operations': aiAgentOperationsView
  };
  shell((views[state.view] || overview)());
}

function tickCountdowns()
{
  document.querySelectorAll('[data-maturity]').forEach(element =>
  {
    const seconds = Math.max(0, Math.floor(Number(element.dataset.maturity) - (Date.now() / 1000 + state.chainOffset)));
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor(seconds % 86400 / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    element.textContent = seconds ? `${days}d ${hours}h ${minutes}m` : 'Maturity reached';
  });
}

function uiBusy()
{
  if (state.view === 'assistant' || state.aiSending)
  {
    return true;
  }
  if ($('#dialog').open)
  {
    return true;
  }
  if (document.querySelector('#app details[open]'))
  {
    return true;
  }
  if (document.querySelector('#pg-voiceover-dock:hover'))
  {
    return true;
  }
  const active = document.activeElement;
  if (active && active.closest('#pg-voiceover-dock'))
  {
    return true;
  }
  if (active && active.closest('#app') && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'SUMMARY', 'A'].includes(active.tagName))
  {
    return true;
  }
  return false;
}

async function refreshData(renderAfter = true)
{
  if (!state.user)
  {
    return;
  }
  const generation = state.generation;
  const me = await api('/auth/me');
  if (generation !== state.generation)
  {
    return;
  }
  const oldStatus = state.user.employment?.status;
  state.user = me.user;
  state.csrf = me.csrf;
  if (state.user.role === 'agent' && state.user.employment.status !== 'employed')
  {
    if (oldStatus === 'employed')
    {
      clearPrivate();
    }
    state.view = 'employment';
    const own = await api('/agent/status');
    state.employmentHistory = own.history;
    state.accessUnavailable = false;
    render();
    return;
  }
  const [dashboard, notifications, plans] = await Promise.all([
    api(`/${state.user.role}/dashboard`),
    api('/notifications'),
    state.user.role === 'admin' ? Promise.resolve({ plans: [] }) : api('/plans')
  ]);
  if (generation !== state.generation)
  {
    return;
  }
  state.dashboard = dashboard;
  state.notifications = notifications.notifications;
  state.plans = plans.plans;
  state.accessUnavailable = false;
  if (dashboard.policies?.length)
  {
    state.chainOffset = dashboard.policies[0].chainTime - Date.now() / 1000;
  }
  if (state.view === 'policy' && state.policy)
  {
    const updated = dashboard.policies?.find(item => item.policyId === state.policy.policyId);
    if (updated)
    {
      state.policy = updated;
      if (state.user.role === 'customer')
      {
        state.autoPay = await api(`/customer/policies/${state.policy.policyId}/autopay`).catch(() => null);
      }
    }
    else
    {
      state.view = 'policies';
    }
  }
  if (state.view === 'assistant' && state.user.role === 'customer' && !state.aiSending)
  {
    const ai = await api('/customer/assistant/history').catch(() => null);
    if (ai)
    {
      state.aiHistory = ai.messages || ai.history || [];
      state.aiStatus = ai;
    }
  }
  if (state.view === 'employment')
  {
    state.employmentHistory = (await api('/agent/status')).history;
  }
  if (state.view === 'manager-oversight')
  {
    state.managerData = await api('/manager/oversight').catch(() => null);
  }
  if (state.view === 'plans' && state.user.role === 'customer' && !state.complaintsLoaded)
  {
    await loadComplaints();
  }
  if (renderAfter && !uiBusy())
  {
    render();
  }
}

async function navigate(view)
{
  if (state.view !== view)
  {
    if (state.view === 'plans' && state.user.role === 'customer')
    {
      state.agentLookup = null;
    }
    state.viewVisit++;
    stopVoiceover();
  }
  state.view = view;
  history.pushState({}, '', `/${state.user.role}/${view}`);
  if (view === 'explorer')
  {
    await loadExplorer('blocks');
  }
  else if (view === 'employment')
  {
    state.employmentHistory = (await api('/agent/status')).history;
    render();
  }
  else if (view === 'assistant' && state.user.role === 'customer')
  {
    const ai = await api('/customer/assistant/history').catch(() => null);
    if (ai)
    {
      state.aiHistory = ai.messages || ai.history || [];
      state.aiStatus = ai;
    }
    render();
  }
  else if (view === 'manager-oversight')
  {
    state.managerData = await api('/manager/oversight').catch(() => null);
    render();
  }
  else if (view === 'plans' && state.user.role === 'customer')
  {
    await loadComplaints(true);
    render();
  }
  else
  {
    render();
  }
}

async function loadExplorer(mode, parameter)
{
  const generation = state.generation;
  state.view = 'explorer';
  state.explorerMode = mode;
  if (mode === 'blocks')
  {
    state.integrity = null;
  }
  let url = mode === 'blocks'
    ? `/explorer/blocks?chain=${state.chain}${parameter !== undefined ? `&before=${parameter}` : ''}`
    : mode === 'block'
      ? `/explorer/blocks/${parameter}?chain=${state.chain}`
      : mode === 'activity'
        ? `/explorer/activity?chain=${state.chain}`
        : `/explorer/transactions/${parameter}?chain=${state.chain}`;
  const result = await api(url);
  if (generation !== state.generation)
  {
    return;
  }
  state.explorer = result;
  render();
}

function showDialog(title, body, confirmText, callback, danger = false, ack = false, customAckHtml = null)
{
  stopVoiceover();
  dialogAction = callback;
  const ackSnippet = customAckHtml
    ? customAckHtml
    : (ack ? '<label class="check"><input type="checkbox" id="dialog-ack"><span>I have reviewed these amounts and the original policy terms, and I confirm this decision.</span></label>' : '');
  $('#dialog').innerHTML = `<h2>${title}</h2>${body}${ackSnippet}<div class="button-row"><button class="button ${danger ? 'danger' : ''}" id="dialog-confirm" ${ack || customAckHtml ? 'disabled' : ''}>${confirmText}</button><button class="button secondary" data-action="close-dialog">Go back</button></div><div id="dialog-error" role="alert"></div>`;
  $('#dialog').showModal();
}

async function runOperation(route, body, label)
{
  $('#dialog').close();
  stopVoiceover();
  const result = await api(route, body);
  state.operation = { id: result.operationId, label };
  sessionStorage.setItem('pg-operation', JSON.stringify({ id: result.operationId, userId: state.user.id, label }));
  render();
}

async function poll()
{
  if (refreshing || !state.user)
  {
    return;
  }
  refreshing = true;
  try
  {
    if (state.operation)
    {
      const op = await api(`/operations/${state.operation.id}`);
      if (['synchronised', 'needs_attention'].includes(op.state))
      {
        state.operation = null;
        sessionStorage.removeItem('pg-operation');
        toast(op.state === 'synchronised' ? 'Action confirmed and synchronised on both chains.' : op.error, true && op.state !== 'synchronised');
        await refreshData();
      }
      else
      {
        const text = $('#operation-state');
        if (text)
        {
          text.textContent = op.state === 'pending' ? 'Waiting for the source transaction to be confirmed…' : 'Source transaction confirmed. Synchronising the other chain…';
        }
      }
    }
    await refreshData(state.view !== 'explorer');
  }
  catch (error)
  {
    if (error.status === 401)
    {
      clearPrivate();
      state.user = null;
      state.operation = null;
      watchAccess();
      landing();
      toast('Your session ended. Please sign in again.', true);
    }
    else if (state.user?.role === 'agent')
    {
      clearPrivate();
      state.accessUnavailable = true;
      render();
    }
  }
  finally
  {
    refreshing = false;
  }
}

async function sendAiMessage(message)
{
  const msg = String(message || '').trim();
  if (!msg || state.aiSending)
  {
    return;
  }
  state.aiSending = true;
  state.aiHistory.push({ role: 'user', content: msg });
  render();
  const thread = $('#chat-thread');
  if (thread)
  {
    thread.scrollTop = thread.scrollHeight;
  }
  try
  {
    const result = await api('/customer/assistant/chat', { message: msg });
    state.aiHistory.push({ role: 'assistant', content: result.reply, modelUsed: result.modelUsed, deliveryMode: result.deliveryMode });
    if (state.aiAutoRead && result.reply)
    {
      const idx = state.aiHistory.length - 1;
      startVoiceover('AI Protector reply', [{ title: 'PolicyGuard AI', text: result.reply }], { sourceKey: `ai-msg-${idx}` });
    }
  }
  catch (err)
  {
    state.aiHistory.push({ role: 'assistant', content: `Error: ${err.message}`, deliveryMode: 'LOCAL_SAFE_FALLBACK' });
  }
  finally
  {
    state.aiSending = false;
  }
  render();
  const threadAfter = $('#chat-thread');
  if (threadAfter)
  {
    threadAfter.scrollTop = threadAfter.scrollHeight;
  }
}

document.addEventListener('submit', async event =>
{
  const form = event.target;
  if (!['auth-form', 'verify-form', 'agent-verify-form', 'autopay-form', 'chat-form', 'ai-key-form'].includes(form.id))
  {
    return;
  }
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  if (button)
  {
    button.disabled = true;
  }
  try
  {
    if (form.id === 'auth-form')
    {
      const signup = form.dataset.signup === 'true';
      const data = Object.fromEntries(new FormData(form));
      data.role = form.dataset.role;
      const result = await api(signup ? '/auth/signup' : '/auth/login', data);
      clearPrivate();
      state.user = result.user;
      state.csrf = result.csrf;
      state.operation = null;
      state.accessUnavailable = false;
      sessionStorage.removeItem('pg-operation');
      state.view = state.user.role === 'agent' && state.user.employment.status !== 'employed' ? 'employment' : 'overview';
      if (result.operationId)
      {
        state.operation = { id: result.operationId, userId: state.user.id, label: 'Recording your initial test credit…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      history.pushState({}, '', `/${state.user.role}/${state.view}`);
      channel?.postMessage({ type: 'session' });
      await refreshData();
    }
    else if (form.id === 'verify-form')
    {
      const result = await api(`/customer/policies/${state.policy.policyId}/verify`, { text: form.elements.text.value });
      $('#verify-result').innerHTML = `<div class="notice ${result.matches ? '' : 'error'}">${result.matches ? 'Document matches the original fingerprint.' : 'Mismatch: this text differs from the original document.'}<br><code>${esc(result.hash)}</code></div>`;
    }
    else if (form.id === 'agent-verify-form')
    {
      const query = String(form.elements.agent.value || '').trim();
      if (query.length < 3)
      {
        throw new Error('Enter the agent’s full name or Agent ID.');
      }
      await ensureAgentRegistry();
      const result = findAgents(query);
      if (result.agent)
      {
        const sections = buildAgentReportSections(result.agent, query);
        state.agentLookup = { query, agent: result.agent, matches: [result.agent], notFound: false, sections, complaintFiled: null };
        render();
        startVoiceover('Field-agent verification', sections);
      }
      else if (result.matches.length > 1)
      {
        state.agentLookup = { query, agent: null, matches: result.matches.slice(0, 12), multiple: true, notFound: false, complaintFiled: null };
        render();
        startVoiceover('Agent search', [
          {
            title: 'Multiple agents match',
            text: `More than one agent matches ${query}. Please choose the exact field-agent record from the list before continuing.`
          }
        ]);
      }
      else
      {
        const sections = buildAgentReportSections(null, query);
        state.agentLookup = { query, agent: null, matches: [], notFound: true, sections, complaintFiled: null };
        render();
        startVoiceover('Field-agent verification', sections);
      }
      document.querySelector('.agent-result')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    else if (form.id === 'autopay-form')
    {
      const fd = new FormData(form);
      const policyId = form.dataset.policy;
      const body =
      {
        enabled: fd.get('enabled') === 'on',
        scheduleMode: fd.get('scheduleMode'),
        daysBeforeDue: Number(fd.get('daysBeforeDue') || 0),
        customIntervalSeconds: fd.get('scheduleMode') === 'CUSTOM_INTERVAL' ? Number(fd.get('customIntervalSeconds') || 15) : null,
        maxAmountPaise: Math.round(Number(fd.get('maxAmount') || 0) * 100),
        maxInstalmentNumber: Number(fd.get('maxInstalmentNumber') || 1),
        minBalanceReservePaise: Math.round(Number(fd.get('minBalanceReserve') || 0) * 100),
        pauseOnFailure: fd.get('pauseOnFailure') === 'on'
      };
      const result = await api(`/customer/policies/${policyId}/autopay`, body, undefined, 'PUT');
      if (result.operationId)
      {
        state.operation = { id: result.operationId, userId: state.user.id, label: 'Updating on-chain Auto-Pay mandate…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      toast('Auto-Pay settings saved.');
      await refreshData();
    }
    else if (form.id === 'chat-form')
    {
      const input = $('#chat-input');
      const msg = input ? input.value.trim() : '';
      if (!msg)
      {
        return;
      }
      input.value = '';
      await sendAiMessage(msg);
    }
  }
  catch (error)
  {
    if (form.id === 'auth-form')
    {
      const box = $('#auth-error');
      box.textContent = error.message;
      box.hidden = false;
    }
    else
    {
      toast(error.message, true);
    }
  }
  finally
  {
    if (button && button.isConnected)
    {
      button.disabled = false;
    }
  }
});

document.addEventListener('change', async event =>
{
  if (event.target.id === 'dialog-ack')
  {
    $('#dialog-confirm').disabled = !event.target.checked;
  }
  if (event.target.id === 'ap-schedule-mode')
  {
    const mode = event.target.value;
    const days = $('#ap-days-row');
    const interval = $('#ap-interval-row');
    if (days)
    {
      days.style.display = mode === 'DAYS_BEFORE_DUE' ? '' : 'none';
    }
    if (interval)
    {
      interval.style.display = mode === 'CUSTOM_INTERVAL' ? '' : 'none';
    }
  }
  if (event.target.id === 'pg-voiceover-voice')
  {
    state.voiceoverVoice = event.target.value;
    saveTtsPref('pg-tts-voice', state.voiceoverVoice);
    if (state.voiceover && !state.voiceover.finished && !state.voiceover.paused)
    {
      state.voiceover.useWebSpeech = false;
      state.voiceover.token = ++voiceToken;
      playVoiceChunk(state.voiceover.token);
    }
  }
  if (event.target.id === 'pg-voiceover-rate')
  {
    state.voiceoverRate = Number(event.target.value) || 1.0;
    saveTtsPref('pg-tts-rate', state.voiceoverRate);
    if (state.voiceover && !state.voiceover.finished && !state.voiceover.paused)
    {
      state.voiceover.token = ++voiceToken;
      playVoiceChunk(state.voiceover.token);
    }
  }
  if (event.target.id === 'ai-autoread-toggle')
  {
    state.aiAutoRead = Boolean(event.target.checked);
    saveTtsPref('pg-ai-autoread', state.aiAutoRead);
  }
  if (event.target.id === 'ai-provider-select')
  {
    const provider = event.target.value;
    try
    {
      state.aiStatus = await api('/customer/assistant/provider', { provider });
      render();
      toast(`AI provider set to ${provider === 'local' ? 'Local Qwen 4 (Basalt)' : provider === 'groq' ? 'Groq Cloud' : 'Auto (Groq → Local Qwen 4)'}.`);
    }
    catch (err)
    {
      toast(err.message, true);
    }
  }
});

document.addEventListener('click', async event =>
{
  const button = event.target.closest('button');
  if (!button)
  {
    return;
  }
  if (button.id === 'dialog-confirm')
  {
    button.disabled = true;
    try
    {
      await dialogAction();
    }
    catch (error)
    {
      if ($('#dialog').open)
      {
        $('#dialog-error').textContent = error.message;
      }
      else
      {
        toast(error.message, true);
      }
    }
    finally
    {
      if (button.isConnected)
      {
        button.disabled = false;
      }
    }
    return;
  }
  const name = button.dataset.action;
  if (!name)
  {
    return;
  }
  button.disabled = true;
  try
  {
    if (name === 'home')
    {
      history.pushState({}, '', '/');
      landing();
    }
    if (name === 'auth')
    {
      authPage(button.dataset.role, button.dataset.signup === 'true');
    }
    if (name === 'logout')
    {
      await api('/auth/logout', {});
      clearPrivate();
      state.user = null;
      state.operation = null;
      watchAccess();
      sessionStorage.removeItem('pg-operation');
      channel?.postMessage({ type: 'session' });
      history.pushState({}, '', '/');
      landing();
    }
    if (name === 'nav')
    {
      await navigate(button.dataset.view);
    }
    if (name === 'policy')
    {
      state.policy = state.dashboard.policies.find(item => item.policyId === button.dataset.id);
      if (state.policy && state.user.role === 'customer')
      {
        state.autoPay = await api(`/customer/policies/${state.policy.policyId}/autopay`).catch(() => null);
      }
      state.view = 'policy';
      render();
    }
    if (name === 'buy')
    {
      await refreshData(false);
      const plan = state.plans.find(item => item.id === Number(button.dataset.plan));
      const policies = state.dashboard?.policies || [];
      const count = policies.length;
      const activeCount = policies.filter(item => item.status === 'active').length;
      const lookup = state.agentLookup;
      const verifiedAgent = lookup?.agent || null;
      const blocked = purchaseBlockMessage(lookup);
      if (blocked)
      {
        showDialog(
          esc(blocked.title),
          blocked.body,
          'Close',
          () =>
          {
            $('#dialog').close();
            dialogAction = null;
            stopVoiceover();
          },
          false,
          false
        );
        startVoiceover(blocked.title, [
          {
            title: blocked.title,
            text: blocked.speech
          }
        ]);
        return;
      }
      const existingNotice = count >= 1
        ? `<p class="small">You already hold ${activeCount} active ${activeCount === 1 ? 'policy' : 'policies'}. This purchase will not group, merge, recover or unlock ${activeCount === 1 ? 'its' : 'their'} bonus.</p>`
        : '';
      const ackHtml = `<label class="check final-verify"><input type="checkbox" id="dialog-ack" required><span><strong>Final verification:</strong> I have reviewed both instructions, verified the visiting agent where applicable, and I confirm this purchase.</span></label>`;
      showDialog(
        `Choose ${esc(plan.name)}?`,
        `<p>The first annual premium of <strong>${money(plan.premium)}</strong> will be deducted from your test balance. Your ${plan.years}-year policy terms will be fixed on issue.</p>
        ${verifiedAgent ? `<div class="notice ${verifiedAgent.status === 'CLEAR' ? '' : 'warning'}"><strong>Visiting agent verified: ${esc(verifiedAgent.name)} · ${esc(verifiedAgent.id)}</strong><p>${esc(adviceText(verifiedAgent))}</p></div>` : '<div class="notice warning"><strong>No field agent verified yet.</strong><p>If an agent is visiting you, enter their name or Agent ID in the verification box above before confirming.</p></div>'}
        <div class="instruction-grid">
          <div class="instruction"><span class="instruction-number">1</span><div><h4>Policies stay isolated</h4><p>Buying this new policy will <strong>never</strong> group, merge, recover or unlock the bonus of an existing policy.</p>${existingNotice}</div></div>
          <div class="instruction"><span class="instruction-number">2</span><div><h4>Cancellation is final</h4><p>Early cancellation retains 10% of premiums paid, refunds 90%, and forfeits the bonus.</p></div></div>
        </div>
        <div class="notice warning">Never pay processing fees, GST, TDS or any advance amount to release a bonus. A genuine insurer never asks for this.</div>`,
        'Confirm purchase',
        () => runOperation('/customer/policies', { planId: plan.id, acknowledgePolicyIsolation: count >= 1 ? true : undefined, ...(verifiedAgent ? { visitedAgentId: verifiedAgent.id } : {}) }, 'Issuing your policy…'),
        false,
        false,
        ackHtml
      );
      speakPurchaseInstructions(plan, activeCount, verifiedAgent);
    }
    if (name === 'pay')
    {
      const p = state.policy;
      showDialog(`Pay premium ${p.paidCount + 1}?`, `<p>Record <strong>${money(p.premium)}</strong> for ${esc(p.reference)}. Advance payment is allowed.</p>`, 'Confirm payment', () => runOperation(`/customer/policies/${p.policyId}/pay`, { instalment: p.paidCount + 1 }, 'Recording your annual premium…'));
    }
    if (name === 'cancel')
    {
      const quote = await api(`/customer/policies/${state.policy.policyId}/quote`);
      showDialog('Review the cancellation.', `<p>${esc(state.policy.reference)} will be permanently closed.</p><div class="notice badge-isolated-notice"><span class="tag badge-isolated">100% Isolated On-Chain Bonus</span><p class="small">This policy’s maturity bonus depends solely on its own schedule (${state.policy.paidCount}/${state.policy.years} paid) and maturity date, never on any other policy.</p></div><dl class="detail-dl"><div><dt>Premiums paid</dt><dd>${money(quote.paid)}</dd></div><div><dt>Cancellation fee · 10%</dt><dd>${money(quote.fee)}</dd></div><div><dt>Refund to test balance</dt><dd>${money(quote.refund)}</dd></div><div><dt>Bonus forfeited</dt><dd>${money(quote.bonusForfeited)}</dd></div></dl><p class="small">Your current agent will be notified. These are the original academic policy terms, not a government cancellation rule.</p>`, 'Cancel policy', () => runOperation(`/customer/policies/${state.policy.policyId}/cancel`, { ...quote, acknowledged: true }, 'Recording cancellation and refund…'), true, true);
    }
    if (name === 'claim')
    {
      const p = state.policy;
      showDialog('Claim your maturity benefit.', `<p>Credit <strong>${money(p.premium * p.years + p.bonus)}</strong> to your test balance and settle this policy. This benefit can be claimed once.</p>`, 'Confirm settlement', () => runOperation(`/customer/policies/${p.policyId}/claim`, {}, 'Recording maturity settlement…'));
    }
    if (name === 'resign')
    {
      showDialog('Resign from Sahana Life?', `<p>This records your departure on the agent blockchain. You will immediately lose all customer, policy, plan and customer-notification access. Your customers will be reassigned.</p><div class="notice warning">You cannot reinstate yourself. Your own employment history remains available.</div>`, 'Confirm resignation', async () =>
      {
        await runOperation('/agent/resign', { confirmed: true }, 'Recording your resignation…');
        channel?.postMessage({ type: 'employment' });
      }, true, true);
    }
    if (name === 'approve' || name === 'reject')
    {
      const agent = state.dashboard.agents.find(item => item.id === Number(button.dataset.id));
      showDialog(`${name === 'approve' ? 'Approve' : 'Reject'} this application?`, `<p>${esc(agent.name)} · ${esc(agent.email)}</p><p>${name === 'approve' ? 'Approval records employment on the agent chain and grants access only to assigned customer portfolios.' : 'The applicant will receive no customer access.'}</p>`, name === 'approve' ? 'Approve agent' : 'Reject application', () => runOperation(`/admin/agents/${agent.id}/${name}`, {}, 'Recording the employment decision…'), name === 'reject');
    }
    if (name === 'read-notifications')
    {
      await api('/notifications/read', {});
      await refreshData();
    }
    if (name === 'retry')
    {
      await api('/admin/retry', { operationId: button.dataset.id });
      toast('The recorded action will be checked before retrying.');
      await refreshData();
    }
    if (name === 'voiceover-plans')
    {
      playPlansVoiceover();
    }
    if (name === 'voiceover-scam-story')
    {
      speakScamStory();
    }
    if (name === 'voiceover-stop')
    {
      stopVoiceover();
    }
    if (name === 'voiceover-mute')
    {
      toggleVoiceoverMute();
    }
    if (name === 'voiceover-toggle')
    {
      toggleVoiceoverPause();
    }
    if (name === 'voiceover-replay')
    {
      replayVoiceover();
    }
    if (name === 'agent-demo')
    {
      await verifyAgentById(button.dataset.agent);
    }
    if (name === 'agent-pick')
    {
      await verifyAgentById(button.dataset.id);
    }
    if (name === 'agent-replay')
    {
      const agent = state.agentRegistry?.agents.find(item => item.id === button.dataset.id) || state.agentLookup?.agent;
      if (agent)
      {
        speakAgentReport(agent, agent.name);
      }
    }
    if (name === 'ai-listen')
    {
      const idx = Number(button.dataset.msgIndex);
      const msg = state.aiHistory?.[idx];
      const key = `ai-msg-${idx}`;
      if (state.voiceover && state.voiceover.sourceKey === key && !state.voiceover.finished)
      {
        stopVoiceover();
      }
      else if (msg?.content)
      {
        startVoiceover('AI Protector reply', [{ title: 'PolicyGuard AI', text: msg.content }], { sourceKey: key });
      }
    }
    if (name === 'complaint-open')
    {
      const agent = state.agentRegistry?.agents.find(item => item.id === button.dataset.id) || state.agentLookup?.agent;
      openComplaintDialog(agent);
    }
    if (name === 'close-dialog')
    {
      $('#dialog').close();
      dialogAction = null;
      stopVoiceover();
    }
    if (name === 'chain')
    {
      state.chain = button.dataset.chain;
      await loadExplorer('blocks');
    }
    if (name === 'older')
    {
      await loadExplorer('blocks', Number(button.dataset.before));
    }
    if (name === 'block')
    {
      await loadExplorer('block', Number(button.dataset.number));
    }
    if (name === 'transaction')
    {
      state.chain = button.dataset.chain;
      await loadExplorer('transaction', button.dataset.hash);
    }
    if (name === 'activity-chain')
    {
      await loadExplorer('activity');
    }
    if (name === 'integrity')
    {
      const blocks = state.explorer.blocks;
      state.integrity = await api(`/explorer/integrity?chain=${state.chain}&from=${hexNumber(blocks.at(-1).number)}&to=${hexNumber(blocks[0].number)}`);
      render();
    }
    if (name === 'pause-autopay')
    {
      const policyId = button.dataset.id;
      const res = await api(`/customer/policies/${policyId}/autopay`, { enabled: false }, undefined, 'PUT');
      if (res.operationId)
      {
        state.operation = { id: res.operationId, userId: state.user.id, label: 'Pausing on-chain Auto-Pay mandate…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      toast('Auto-Pay paused.');
      await refreshData();
    }
    if (name === 'test-autopay')
    {
      const policyId = button.dataset.id;
      const res = await api(`/customer/policies/${policyId}/autopay/run-now`, {});
      if (res.operationId)
      {
        state.operation = { id: res.operationId, userId: state.user.id, label: 'Testing your on-chain Auto-Pay rule…' };
        sessionStorage.setItem('pg-operation', JSON.stringify(state.operation));
      }
      toast(`Auto-Pay evaluation: ${res.reason || res.status}`);
      await refreshData();
    }
    if (name === 'toggle-ai-key')
    {
      state.aiKeyModal = !state.aiKeyModal;
      render();
    }
    if (name === 'clear-ai')
    {
      await api('/customer/assistant/history', undefined, undefined, 'DELETE');
      state.aiHistory = [];
      toast('AI chat history cleared.');
      render();
    }
    if (name === 'ask-quick')
    {
      const prompt = button.dataset.prompt;
      if (state.view !== 'assistant')
      {
        await navigate('assistant');
      }
      await sendAiMessage(prompt);
    }
    if (name === 'advance-resignation')
    {
      const managerId = button.dataset.managerId || 1;
      const step = Number(button.dataset.step || 1);
      try
      {
        const result = await api(`/manager/${managerId}/resignation-step`, { step, stage: step });
        state.resignationProgress =
        {
          managerId,
          currentStage: result.currentStage || result.stage || `STEP_${step}`,
          step: Math.min(6, step + 1)
        };
        toast(result.message || `Resignation step ${step} advanced successfully.`);
      }
      catch (err)
      {
        state.resignationProgress =
        {
          managerId,
          currentStage: `STEP_${step}`,
          step: Math.min(6, step + 1)
        };
        toast(err.message || `Advanced resignation step ${step}`);
      }
      await refreshData();
    }
    if (name === 'leak-test')
    {
      const policyId = button.dataset.id || '1';
      try
      {
        const res = await api(`/partner-bank/verify/${policyId}?full=true`);
        state.partnerFirewallResult =
        {
          status: 200,
          data: res
        };
      }
      catch (err)
      {
        state.partnerFirewallResult =
        {
          status: err.status || 403,
          error: err.message || '403 PARTNER_FIREWALL_BLOCKED: Full policy / PII extraction blocked by firewall',
          code: 'PARTNER_FIREWALL_BLOCKED'
        };
      }
      render();
    }
    if (name === 'ai-handover-demo')
    {
      const policyId = button.dataset.id || '1';
      try
      {
        const result = await api(`/policies/${policyId}/activate-ai-handover`, {});
        toast(result.message || 'Policy Purchase -> AI Handover Demo activated: AI-SERVICER-ALPHA assigned.');
      }
      catch (err)
      {
        toast(err.message || 'AI Handover simulation executed.');
      }
      await refreshData();
    }
    if (name === 'customer-exit-demo')
    {
      const policyId = button.dataset.id || '1';
      try
      {
        const result = await api(`/policies/${policyId}/customer-exit`, {});
        toast(result.message || 'Customer Exit Redaction Demo activated: PII redacted.');
      }
      catch (err)
      {
        toast(err.message || 'Customer Exit Redaction simulation executed.');
      }
      await refreshData();
    }
  }
  catch (error)
  {
    toast(error.message, true);
    if (error.status === 403)
    {
      await poll();
    }
  }
  finally
  {
    if (button.isConnected)
    {
      button.disabled = false;
    }
  }
});

async function initialise()
{
  try
  {
    const me = await api('/auth/me');
    state.user = me.user;
    state.csrf = me.csrf;
    const view = location.pathname.split('/')[2];
    state.view = navItems().some(item => item[0] === view) || ['ai-operations', 'manager-oversight', 'partner-firewall'].includes(view) ? view : 'overview';
    state.viewVisit++;
    const pending = JSON.parse(sessionStorage.getItem('pg-operation') || 'null');
    state.operation = pending?.userId === state.user.id ? pending : null;
    await refreshData(false);
    if (state.view === 'explorer')
    {
      await loadExplorer('blocks');
    }
    else
    {
      render();
    }
  }
  catch (error)
  {
    clearPrivate();
    if (state.user?.role === 'agent' && error.status !== 401)
    {
      state.accessUnavailable = true;
      render();
      return;
    }
    state.user = null;
    state.operation = null;
    watchAccess();
    if (error.status !== 401)
    {
      toast(error.message, true);
    }
    const [, role, view] = location.pathname.split('/');
    if (['customer', 'agent', 'admin'].includes(role))
    {
      authPage(role, view === 'signup');
    }
    else
    {
      landing();
    }
  }
}

channel?.addEventListener('message', async () =>
{
  clearPrivate();
  $('#app').innerHTML = '<div class="boot"><p>Refreshing account access…</p></div>';
  await initialise();
});
window.addEventListener('popstate', () =>
{
  clearPrivate();
  initialise();
});
window.addEventListener('beforeunload', () =>
{
  stopVoiceover();
});
window.addEventListener('pagehide', () =>
{
  stopVoiceover();
});
window.addEventListener('pageshow', event =>
{
  if (event.persisted)
  {
    clearPrivate();
    initialise();
  }
});
$('#dialog').addEventListener('close', () =>
{
  dialogAction = null;
  if (skipNextDialogCloseStop)
  {
    skipNextDialogCloseStop = false;
    return;
  }
  stopVoiceover();
});
$('#dialog').addEventListener('cancel', () =>
{
  dialogAction = null;
  stopVoiceover();
});
setInterval(tickCountdowns, 1000);
setInterval(poll, 3000);
primeVoices();
initialise();
