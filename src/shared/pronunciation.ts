/**
 * Lightweight, zero-backend pronunciation helper powered by the Web Speech API.
 * Strictly on-demand (never autoplays) with zero external requests or localStorage usage.
 */

export interface SpeechVoiceLike {
  readonly lang: string;
  readonly name: string;
  readonly localService?: boolean;
  readonly default?: boolean;
}

export interface SpeechUtteranceLike {
  text: string;
  lang: string;
  rate: number;
  voice: SpeechVoiceLike | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

export interface SpeechSynthesisLike {
  cancel: () => void;
  speak: (utterance: SpeechUtteranceLike) => void;
  getVoices?: () => readonly SpeechVoiceLike[];
}

export function getSpeechSynthesis(): SpeechSynthesisLike | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  const synth = window.speechSynthesis;
  if (!synth || typeof synth.speak !== 'function' || typeof synth.cancel !== 'function') {
    return null;
  }
  return synth as unknown as SpeechSynthesisLike;
}

export function isSpeechSupported(): boolean {
  return (
    getSpeechSynthesis() !== null &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

/**
 * Picks a natural English voice, preferring local `en-US`, then any `en-US`, then any `en-*`.
 */
export function selectEnglishVoice(voices: readonly SpeechVoiceLike[]): SpeechVoiceLike | null {
  const isEnUs = (v: SpeechVoiceLike) => v.lang.toLowerCase().replace('_', '-') === 'en-us';
  const isEn = (v: SpeechVoiceLike) => v.lang.toLowerCase().startsWith('en');

  return (
    voices.find((v) => isEnUs(v) && v.localService) ??
    voices.find(isEnUs) ??
    voices.find((v) => isEn(v) && v.localService) ??
    voices.find(isEn) ??
    null
  );
}

export function cancelSpeech(): void {
  const synth = getSpeechSynthesis();
  if (!synth) return;
  try {
    synth.cancel();
  } catch {
    // Ignore browser teardown quirks.
  }
}

export interface SpeakWordOptions {
  readonly rate?: number;
  readonly lang?: string;
  readonly onStart?: () => void;
  readonly onEnd?: () => void;
  readonly onError?: () => void;
}

/**
 * Speaks a single word on demand. Cancels any in-flight utterance first so repeated taps stay crisp.
 * Returns `true` when queued, `false` when Web Speech is unavailable or text is empty.
 */
export function speakWord(word: string, options: SpeakWordOptions = {}): boolean {
  const cleaned = word.trim();
  if (!cleaned) return false;

  const synth = getSpeechSynthesis();
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
    options.onError?.();
    return false;
  }

  try {
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(cleaned);
    utterance.lang = options.lang ?? 'en-US';
    utterance.rate = options.rate ?? 0.95;

    if (typeof synth.getVoices === 'function') {
      const voice = selectEnglishVoice(synth.getVoices());
      if (voice) {
        utterance.voice = voice as SpeechSynthesisVoice;
      }
    }

    if (options.onStart) utterance.onstart = options.onStart;
    if (options.onEnd) utterance.onend = options.onEnd;
    if (options.onError) utterance.onerror = options.onError;

    synth.speak(utterance as unknown as SpeechUtteranceLike);
    return true;
  } catch {
    options.onError?.();
    return false;
  }
}
