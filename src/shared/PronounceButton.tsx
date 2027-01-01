import { useCallback, useEffect, useState } from 'react';
import { cancelSpeech, isSpeechSupported, speakWord } from './pronunciation.ts';
import { useKeyBindings } from './useKeyBindings.ts';

export interface PronounceButtonProps {
  readonly word: string;
  readonly ipa?: string;
  readonly shortcutKey?: string;
  readonly shortcutEnabled?: boolean;
  readonly className?: string;
}

/**
 * On-demand pronunciation control (`a` shortcut by default) paired with optional IPA text.
 * Never autoplays; cancels any active speech cleanly on unmount or word change.
 */
export function PronounceButton({
  word,
  ipa,
  shortcutKey = 'a',
  shortcutEnabled = true,
  className,
}: PronounceButtonProps) {
  const [supported] = useState<boolean>(() => isSpeechSupported());
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    return () => {
      cancelSpeech();
    };
  }, [word]);

  const handlePlay = useCallback(() => {
    if (!supported) return;
    setSpeaking(true);
    const queued = speakWord(word, {
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
    if (!queued) {
      setSpeaking(false);
    }
  }, [supported, word]);

  useKeyBindings([
    {
      key: shortcutKey,
      enabled: shortcutEnabled && supported,
      preventDefault: true,
      handler: handlePlay,
    },
  ]);

  const containerClass = className ? `pronounce-row ${className}` : 'pronounce-row';

  return (
    <div className={containerClass}>
      {ipa && (
        <span className="pronounce-ipa" data-testid="pronounce-ipa">
          {ipa}
        </span>
      )}
      <button
        type="button"
        className="pronounce-button"
        onClick={handlePlay}
        disabled={!supported}
        aria-label={
          supported
            ? `Pronounce ${word}`
            : `Pronunciation unavailable in this browser for ${word}`
        }
        aria-pressed={speaking}
        title={
          supported
            ? `Hear pronunciation (${shortcutKey})`
            : 'Web Speech API is unavailable in this browser'
        }
      >
        <span aria-hidden="true">{speaking ? '🔊' : '🔈'}</span>{' '}
        <span>{supported ? 'Listen' : 'Audio unavailable'}</span>
        {supported && <kbd>{shortcutKey}</kbd>}
      </button>
    </div>
  );
}
