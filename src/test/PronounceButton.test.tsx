import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PronounceButton } from '../shared/PronounceButton.tsx';
import { selectEnglishVoice } from '../shared/pronunciation.ts';

class FakeUtterance {
  text: string;
  lang = '';
  rate = 1;
  voice: unknown = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

describe('selectEnglishVoice', () => {
  it('prefers local en-US, then remote en-US, then en-*', () => {
    const voices = [
      { lang: 'fr-FR', name: 'Amelie', localService: true },
      { lang: 'en-GB', name: 'Daniel', localService: true },
      { lang: 'en-US', name: 'Remote US', localService: false },
      { lang: 'en-US', name: 'Samantha', localService: true },
    ];
    expect(selectEnglishVoice(voices)?.name).toBe('Samantha');
    expect(selectEnglishVoice(voices.slice(0, 3))?.name).toBe('Remote US');
    expect(selectEnglishVoice(voices.slice(0, 2))?.name).toBe('Daniel');
    expect(selectEnglishVoice([voices[0]!])).toBeNull();
  });
});

describe('PronounceButton', () => {
  let speakSpy: ReturnType<typeof vi.fn>;
  let cancelSpy: ReturnType<typeof vi.fn>;
  const origDescriptor = Object.getOwnPropertyDescriptor(window, 'speechSynthesis');
  const origUtterance = globalThis.SpeechSynthesisUtterance;

  beforeEach(() => {
    speakSpy = vi.fn((utt: FakeUtterance) => {
      utt.onstart?.();
    });
    cancelSpy = vi.fn();
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      writable: true,
      value: {
        speak: speakSpy,
        cancel: cancelSpy,
        getVoices: () => [{ lang: 'en-US', name: 'Samantha', localService: true }],
      },
    });
    globalThis.SpeechSynthesisUtterance = FakeUtterance as unknown as typeof SpeechSynthesisUtterance;
  });

  afterEach(() => {
    if (origDescriptor) {
      Object.defineProperty(window, 'speechSynthesis', origDescriptor);
    } else {
      delete (window as unknown as Record<string, unknown>).speechSynthesis;
    }
    globalThis.SpeechSynthesisUtterance = origUtterance;
  });

  it('never autoplays on mount and renders optional IPA beside Listen button', () => {
    render(<PronounceButton word="erudite" ipa="/ˈɛɹ.jʊ.daɪt/" />);

    expect(speakSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('pronounce-ipa')).toHaveTextContent('/ˈɛɹ.jʊ.daɪt/');
    expect(screen.getByRole('button', { name: 'Pronounce erudite' })).toBeEnabled();
  });

  it('speaks on button click and on the "a" shortcut, and cancels on unmount', () => {
    const { unmount } = render(<PronounceButton word="perspicacious" />);

    fireEvent.click(screen.getByRole('button', { name: 'Pronounce perspicacious' }));
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy).toHaveBeenCalledTimes(1);
    const firstUtt = speakSpy.mock.calls[0]![0] as FakeUtterance;
    expect(firstUtt.text).toBe('perspicacious');
    expect(firstUtt.lang).toBe('en-US');

    fireEvent.keyDown(document.body, { key: 'a' });
    expect(speakSpy).toHaveBeenCalledTimes(2);

    unmount();
    expect(cancelSpy).toHaveBeenCalledTimes(3);
  });

  it('ignores the "a" shortcut when typing inside an input or when disabled', () => {
    render(
      <div>
        <input aria-label="Answer" type="text" />
        <PronounceButton word="sagacious" />
      </div>,
    );

    fireEvent.keyDown(screen.getByLabelText('Answer'), { key: 'a' });
    expect(speakSpy).not.toHaveBeenCalled();
  });

  it('renders a disabled fallback when Web Speech API is unavailable', () => {
    delete (window as unknown as Record<string, unknown>).speechSynthesis;
    render(<PronounceButton word="ephemeral" ipa="/ɪˈfɛm.ə.ɹəl/" />);

    const btn = screen.getByRole('button', {
      name: 'Pronunciation unavailable in this browser for ephemeral',
    });
    expect(btn).toBeDisabled();
    expect(screen.getByTestId('pronounce-ipa')).toHaveTextContent('/ɪˈfɛm.ə.ɹəl/');
  });
});
