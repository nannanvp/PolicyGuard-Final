'use strict';

const DEFAULT_VOICE = 'en-IN-NeerjaNeural';

const VOICES = Object.freeze([
  {
    id: 'en-IN-NeerjaNeural',
    name: 'Neerja',
    locale: 'en-IN',
    language: 'Indian English',
    gender: 'Female',
    label: 'Neerja (Indian English, Female)',
    default: true
  },
  {
    id: 'en-IN-PrabhatNeural',
    name: 'Prabhat',
    locale: 'en-IN',
    language: 'Indian English',
    gender: 'Male',
    label: 'Prabhat (Indian English, Male)',
    default: false
  },
  {
    id: 'en-US-AriaNeural',
    name: 'Aria',
    locale: 'en-US',
    language: 'US English',
    gender: 'Female',
    label: 'Aria (US English, Female)',
    default: false
  },
  {
    id: 'en-GB-SoniaNeural',
    name: 'Sonia',
    locale: 'en-GB',
    language: 'UK English',
    gender: 'Female',
    label: 'Sonia (UK English, Female)',
    default: false
  }
]);

const VOICE_IDS = new Set(VOICES.map(v => v.id));
const MAX_TTS_CHARS = 2500;
const CACHE_MAX_ENTRIES = 64;
const SYNTHESIS_TIMEOUT_MS = 10000;

const audioCache = new Map();

function getMsEdgeTtsModule()
{
  try
  {
    return require('msedge-tts');
  }
  catch (err)
  {
    const error = new Error(`msedge-tts package is not available: ${err.message}`);
    error.status = 503;
    throw error;
  }
}

function escapeXml(value)
{
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatIndianCurrency(amountText)
{
  const numeric = Number(String(amountText).replace(/,/g, ''));
  if (!Number.isFinite(numeric))
  {
    return `${amountText} rupees`;
  }
  if (numeric >= 10000000)
  {
    const crores = Number((numeric / 10000000).toFixed(2));
    return `${crores} crore rupees`;
  }
  if (numeric >= 100000)
  {
    const lakhs = Number((numeric / 100000).toFixed(2));
    return `${lakhs} lakh rupees`;
  }
  const formatted = Number.isInteger(numeric) ? numeric.toLocaleString('en-IN') : String(numeric);
  return `${formatted} ${numeric === 1 ? 'rupee' : 'rupees'}`;
}

/**
 * Normalizes markdown, Indian currency expressions, acronyms, and policy IDs
 * into natural spoken English for neural TTS playback.
 */
function normalizeTextForSpeech(text)
{
  if (text === null || text === undefined)
  {
    return '';
  }

  let output = String(text);

  // Strip reasoning blocks if any leaked
  output = output.replace(/<think>[\s\S]*?<\/think>/gi, ' ').replace(/<think>[\s\S]*/gi, ' ');

  // Remove fenced code blocks
  output = output.replace(/```[\s\S]*?```/g, ' ');

  // Convert markdown images/links to readable label
  output = output.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  output = output.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

  // Strip headings, blockquotes, and list bullet prefixes
  output = output.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  output = output.replace(/^\s*>\s?/gm, '');
  output = output.replace(/^\s*(?:•|[-*+])\s+/gm, '');

  // Strip inline markdown formatting
  output = output.replace(/`([^`]*)`/g, '$1');
  output = output.replace(/\*\*([^*]+)\*\*/g, '$1');
  output = output.replace(/__([^_]+)__/g, '$1');
  output = output.replace(/~~([^~]+)~~/g, '$1');
  output = output.replace(/(^|[^\w])\*([^*\n]+)\*(?=[^\w]|$)/g, '$1$2');
  output = output.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, '$1$2');

  // Convert Indian currency expressions naturally (rupees AFTER number)
  output = output.replace(/(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d+)?)/gi, (_, amount) => formatIndianCurrency(amount));
  output = output.replace(/₹/g, ' rupees ');

  // Expand policy/agent IDs like PG-0042 -> P G 0 0 4 2
  output = output.replace(/\bPG-(\d{2,6})\b/gi, (_, digits) => `P G ${digits.split('').join(' ')}`);

  // Expand domain acronyms
  output = output.replace(/\bSHA-?256\b/gi, 'S H A 256');
  const acronymMap = {
    LIC: 'L I C',
    IRDAI: 'I R D A I',
    GST: 'G S T',
    TDS: 'T D S',
    PII: 'P I I',
    DPDP: 'D P D P',
    KYC: 'K Y C',
    OTP: 'O T P',
    TTS: 'T T S'
  };
  output = output.replace(/\b(LIC|IRDAI|GST|TDS|PII|DPDP|KYC|OTP|TTS)\b/g, match => acronymMap[match] || match);

  // Replace em-dashes / double-hyphens with comma pause, and word/word slashes with "or"
  output = output.replace(/\s*(?:—|--)\s*/g, ', ');
  output = output.replace(/(?<![:/\d])\b([A-Za-z]+)\s*\/\s*([A-Za-z]+)\b(?![:/\d])/g, '$1 or $2');

  // Collapse whitespace
  output = output.replace(/\s+/g, ' ').trim();
  return output;
}

function resolveVoice(voice)
{
  const candidate = typeof voice === 'string' ? voice.trim() : '';
  return VOICE_IDS.has(candidate) ? candidate : DEFAULT_VOICE;
}

function resolveRatePercentage(rate)
{
  const parsed = Number(rate);
  const clamped = Number.isFinite(parsed) ? Math.min(1.5, Math.max(0.75, parsed)) : 1.0;
  const pct = Math.round((clamped - 1.0) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

function cacheGet(key)
{
  if (!audioCache.has(key))
  {
    return null;
  }
  const value = audioCache.get(key);
  audioCache.delete(key);
  audioCache.set(key, value);
  return value;
}

function cacheSet(key, buffer)
{
  if (audioCache.has(key))
  {
    audioCache.delete(key);
  }
  else if (audioCache.size >= CACHE_MAX_ENTRIES)
  {
    const oldestKey = audioCache.keys().next().value;
    audioCache.delete(oldestKey);
  }
  audioCache.set(key, buffer);
}

async function synthesizeOnce({ normalized, resolvedVoice, ratePct })
{
  const { MsEdgeTTS, OUTPUT_FORMAT } = getMsEdgeTtsModule();
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: SYNTHESIS_TIMEOUT_MS,
    synthesisTimeoutMs: SYNTHESIS_TIMEOUT_MS
  });

  let timeoutId = null;
  let audioStream = null;
  try
  {
    const synthesisPromise = (async () =>
    {
      await tts.setMetadata(resolvedVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const streamResult = tts.toStream(escapeXml(normalized), { rate: ratePct });
      audioStream = streamResult.audioStream;

      return await new Promise((resolve, reject) =>
      {
        const chunks = [];
        let settled = false;
        const finish = (err, buf) =>
        {
          if (settled)
          {
            return;
          }
          settled = true;
          if (err)
          {
            reject(err);
          }
          else
          {
            resolve(buf);
          }
        };

        audioStream.on('data', chunk =>
        {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        audioStream.once('end', () =>
        {
          const buffer = Buffer.concat(chunks);
          if (!buffer.length)
          {
            finish(new Error('No audio data received from Edge TTS.'));
            return;
          }
          finish(null, buffer);
        });
        audioStream.once('error', err =>
        {
          finish(err);
        });
        audioStream.once('close', () =>
        {
          if (!settled)
          {
            const buffer = Buffer.concat(chunks);
            if (buffer.length > 0)
            {
              finish(null, buffer);
            }
            else
            {
              finish(new Error('Audio stream closed before data completed.'));
            }
          }
        });
      });
    })();

    const timeoutPromise = new Promise((_, reject) =>
    {
      timeoutId = setTimeout(() =>
      {
        if (audioStream && !audioStream.destroyed)
        {
          audioStream.destroy(new Error('TTS synthesis timed out after 10 seconds.'));
        }
        reject(new Error('TTS synthesis timed out after 10 seconds.'));
      }, SYNTHESIS_TIMEOUT_MS);
    });

    return await Promise.race([synthesisPromise, timeoutPromise]);
  }
  finally
  {
    if (timeoutId)
    {
      clearTimeout(timeoutId);
    }
    try
    {
      tts.close();
    }
    catch
    {
    }
  }
}

/**
 * Synthesizes speech using Edge Neural TTS (`msedge-tts`) with normalization,
 * rate clamping, LRU caching, a 10-second timeout guard, and a single retry
 * on transient stream/connection drops.
 */
async function synthesizeSpeech({ text, voice, rate } = {})
{
  if (typeof text !== 'string' || !text.trim())
  {
    const error = new Error('Text must be a non-empty string.');
    error.status = 400;
    throw error;
  }

  const normalized = normalizeTextForSpeech(text).slice(0, MAX_TTS_CHARS).trim();
  if (!normalized)
  {
    const error = new Error('No speakable text provided.');
    error.status = 400;
    throw error;
  }

  const resolvedVoice = resolveVoice(voice);
  const ratePct = resolveRatePercentage(rate);
  const cacheKey = `${resolvedVoice}|${ratePct}|${normalized}`;

  const cachedBuffer = cacheGet(cacheKey);
  if (cachedBuffer)
  {
    return {
      audioBuffer: cachedBuffer,
      contentType: 'audio/mpeg',
      voice: resolvedVoice,
      cached: true
    };
  }

  let audioBuffer;
  try
  {
    audioBuffer = await synthesizeOnce({ normalized, resolvedVoice, ratePct });
  }
  catch (firstErr)
  {
    await new Promise(resolve => setTimeout(resolve, 250));
    audioBuffer = await synthesizeOnce({ normalized, resolvedVoice, ratePct });
  }

  cacheSet(cacheKey, audioBuffer);
  return {
    audioBuffer,
    contentType: 'audio/mpeg',
    voice: resolvedVoice,
    cached: false
  };
}

module.exports = {
  VOICES,
  DEFAULT_VOICE,
  normalizeTextForSpeech,
  synthesizeSpeech
};
