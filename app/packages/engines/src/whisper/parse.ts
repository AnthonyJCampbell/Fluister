// Output parser for whisper.cpp (SPEC §4.4.3). Pure functions over the engine's output; nothing here is ever logged,
// because the output holds transcript text and stderr holds the user's paths (rule §2.1).
//   - whisper-server verbose_json → Transcript (S1a: the only format with no_speech_prob and avg_logprob);
//   - whisper-cli text on stdout ("[00:00:00.000 --> 00:00:02.000]   text"), timestamps stripped;
//   - progress lines, the CPU variant, the auto-detected language and the version from stderr/stdout.
import type { Segment, Transcript } from '@fluister/core/contracts/engine';

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: 'garbage' };

const garbage = { ok: false, error: 'garbage' } as const;

/** whisper.cpp's languages (whisper.cpp g_lang), name → code. verbose_json names the language ("english"). */
const LANGUAGE_CODES: Readonly<Record<string, string>> = {
  english: 'en',
  chinese: 'zh',
  german: 'de',
  spanish: 'es',
  russian: 'ru',
  korean: 'ko',
  french: 'fr',
  japanese: 'ja',
  portuguese: 'pt',
  turkish: 'tr',
  polish: 'pl',
  catalan: 'ca',
  dutch: 'nl',
  arabic: 'ar',
  swedish: 'sv',
  italian: 'it',
  indonesian: 'id',
  hindi: 'hi',
  finnish: 'fi',
  vietnamese: 'vi',
  hebrew: 'he',
  ukrainian: 'uk',
  greek: 'el',
  malay: 'ms',
  czech: 'cs',
  romanian: 'ro',
  danish: 'da',
  hungarian: 'hu',
  tamil: 'ta',
  norwegian: 'no',
  thai: 'th',
  urdu: 'ur',
  croatian: 'hr',
  bulgarian: 'bg',
  lithuanian: 'lt',
  latin: 'la',
  maori: 'mi',
  malayalam: 'ml',
  welsh: 'cy',
  slovak: 'sk',
  telugu: 'te',
  persian: 'fa',
  latvian: 'lv',
  bengali: 'bn',
  serbian: 'sr',
  azerbaijani: 'az',
  slovenian: 'sl',
  kannada: 'kn',
  estonian: 'et',
  macedonian: 'mk',
  breton: 'br',
  basque: 'eu',
  icelandic: 'is',
  armenian: 'hy',
  nepali: 'ne',
  mongolian: 'mn',
  bosnian: 'bs',
  kazakh: 'kk',
  albanian: 'sq',
  swahili: 'sw',
  galician: 'gl',
  marathi: 'mr',
  punjabi: 'pa',
  sinhala: 'si',
  khmer: 'km',
  shona: 'sn',
  yoruba: 'yo',
  somali: 'so',
  afrikaans: 'af',
  occitan: 'oc',
  georgian: 'ka',
  belarusian: 'be',
  tajik: 'tg',
  sindhi: 'sd',
  gujarati: 'gu',
  amharic: 'am',
  yiddish: 'yi',
  lao: 'lo',
  uzbek: 'uz',
  faroese: 'fo',
  'haitian creole': 'ht',
  pashto: 'ps',
  turkmen: 'tk',
  nynorsk: 'nn',
  maltese: 'mt',
  sanskrit: 'sa',
  luxembourgish: 'lb',
  myanmar: 'my',
  tibetan: 'bo',
  tagalog: 'tl',
  malagasy: 'mg',
  assamese: 'as',
  tatar: 'tt',
  hawaiian: 'haw',
  lingala: 'ln',
  hausa: 'ha',
  bashkir: 'ba',
  javanese: 'jw',
  sundanese: 'su',
  cantonese: 'yue',
};
const KNOWN_CODES = new Set(Object.values(LANGUAGE_CODES));

/** A language as whisper reports it (a name such as "english", or a code) → its code; '' when unknown. */
export function languageCode(reported: unknown): string {
  if (typeof reported !== 'string') return '';
  const s = reported.trim().toLowerCase();
  if (KNOWN_CODES.has(s)) return s;
  return LANGUAGE_CODES[s] ?? '';
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Collapses whitespace (verbose_json's segment text starts with a space and may hold newlines). */
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * whisper-server's verbose_json body → Transcript. `garbage` for anything that is not that shape. Segments with no
 * text are dropped. speechMs is null: whisper does not measure speech.
 */
export function parseVerboseJson(body: string): ParseResult<Transcript> {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return garbage;
  }
  if (!isObject(json) || !Array.isArray(json['segments'])) return garbage;
  const segments: Segment[] = [];
  for (const s of json['segments']) {
    if (!isObject(s) || typeof s['text'] !== 'string') return garbage;
    const text = clean(s['text']);
    if (text === '') continue;
    const segment: Segment = { text };
    const nsp = finite(s['no_speech_prob']);
    const alp = finite(s['avg_logprob']);
    if (nsp !== undefined) segment.noSpeechProb = nsp;
    if (alp !== undefined) segment.avgLogprob = alp;
    segments.push(segment);
  }
  const transcript: Transcript = {
    language: languageCode(json['detected_language'] ?? json['language']),
    speechMs: null,
    segments,
  };
  const probability = finite(json['detected_language_probability']) ?? topProbability(json['language_probabilities']);
  if (probability !== undefined) transcript.languageProbability = probability;
  return { ok: true, value: transcript };
}

function topProbability(probs: unknown): number | undefined {
  if (!isObject(probs)) return undefined;
  let best: number | undefined;
  for (const v of Object.values(probs)) {
    const p = finite(v);
    if (p !== undefined && (best === undefined || p > best)) best = p;
  }
  return best;
}

const CLI_LINE = /^\[\d{2,}:\d{2}:\d{2}[.,]\d{3} --> \d{2,}:\d{2}:\d{2}[.,]\d{3}\]\s?(.*)$/;

/**
 * whisper-cli's stdout (text with timestamps, one segment per line) → segments with the timestamps stripped.
 * Blank lines are allowed; any other line that is not a segment makes the whole output `garbage`.
 */
export function parseCliText(stdout: string): ParseResult<Segment[]> {
  const segments: Segment[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    const m = CLI_LINE.exec(raw.trim());
    if (m === null) return garbage;
    const text = clean(m[1] ?? '');
    if (text !== '') segments.push({ text });
  }
  return { ok: true, value: segments };
}

const PROGRESS = /progress\s*=\s*(\d{1,3})\s*%/;

/** A progress line ("whisper_print_progress_callback: progress =  36%") → 0..1, or null for any other line. */
export function parseProgress(line: string): number | null {
  const m = PROGRESS.exec(line);
  if (m === null) return null;
  const pct = Number(m[1]);
  return pct > 100 ? null : pct / 100;
}

/**
 * The CPU variant ggml loaded ("load_backend: loaded CPU backend from …\ggml-cpu-haswell.dll" → "haswell"). Only the
 * variant leaves this function, never the path (it holds the user name). null when no such line was printed.
 */
export function parseCpuVariant(stderr: string): string | null {
  const m = /loaded CPU backend from .*?ggml-cpu-([a-z0-9_]+)\.(?:dll|so|dylib)/i.exec(stderr);
  if (m !== null) return m[1]!.toLowerCase();
  // A build without the variant DLLs (one ggml-cpu library) still says it loaded the CPU backend.
  return /loaded CPU backend/i.test(stderr) ? 'cpu' : null;
}

/** whisper-cli's auto-detection line ("auto-detected language: nl (p = 0.83)"), or null. */
export function parseCliLanguage(stderr: string): { language: string; probability: number } | null {
  const m = /auto-detected language:\s*([a-z]{2,3})\s*\(p\s*=\s*([0-9.]+)\)/i.exec(stderr);
  if (m === null) return null;
  const probability = Number(m[2]);
  return { language: languageCode(m[1]), probability: Number.isFinite(probability) ? probability : 0 };
}

/** `whisper-cli --version` ("whisper.cpp version: 1.9.6") → "1.9.6", or null. */
export function parseVersion(stdout: string): string | null {
  const m = /whisper\.cpp\b[^\n]*?\b(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/.exec(stdout);
  return m === null ? null : m[1]!;
}

/** The server's own error for a model it could not load (it then exits before it listens). */
export function saysModelFailed(stderr: string): boolean {
  return /failed to (?:load model|initialize whisper context|open)|invalid model|bad magic/i.test(stderr);
}
