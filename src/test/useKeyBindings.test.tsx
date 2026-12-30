import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKeyBindings, type KeyBinding } from '../shared/useKeyBindings.ts';

function Harness({ bindings }: { readonly bindings: readonly KeyBinding[] }) {
  useKeyBindings(bindings);
  return (
    <div>
      <button type="button">Outside Button</button>
      <input aria-label="Text input" type="text" />
      <textarea aria-label="Notes textarea" />
      <select aria-label="Choice select" defaultValue="a">
        <option value="a">A</option>
        <option value="b">B</option>
      </select>
      <div
        aria-label="Editable region"
        contentEditable
        suppressContentEditableWarning
        data-testid="editable"
      >
        <span data-testid="editable-child">Nested text</span>
      </div>
      <div contentEditable={false} data-testid="non-editable">
        Static text
      </div>
    </div>
  );
}

describe('useKeyBindings', () => {
  it('invokes a registered shortcut handler once outside text-input elements', () => {
    const onShortcut = vi.fn();
    render(<Harness bindings={[{ key: 's', handler: onShortcut }]} />);

    fireEvent.keyDown(screen.getByRole('button', { name: 'Outside Button' }), { key: 's' });

    expect(onShortcut).toHaveBeenCalledTimes(1);
  });

  it('matches single-letter shortcuts case-insensitively and ignores modifier combos', () => {
    const onShortcut = vi.fn();
    render(<Harness bindings={[{ key: 's', handler: onShortcut }]} />);
    const button = screen.getByRole('button', { name: 'Outside Button' });

    fireEvent.keyDown(button, { key: 'S' });
    fireEvent.keyDown(button, { key: 's', ctrlKey: true });
    fireEvent.keyDown(button, { key: 's', metaKey: true });
    fireEvent.keyDown(button, { key: 's', altKey: true });
    fireEvent.keyDown(button, { key: 's', isComposing: true });

    expect(onShortcut).toHaveBeenCalledTimes(1);
  });

  it('ignores disabled bindings', () => {
    const onShortcut = vi.fn();
    render(<Harness bindings={[{ key: 'k', handler: onShortcut, enabled: false }]} />);

    fireEvent.keyDown(screen.getByRole('button', { name: 'Outside Button' }), { key: 'k' });

    expect(onShortcut).not.toHaveBeenCalled();
  });

  it('ignores non-opted-in shortcuts inside input, textarea, select, and contenteditable targets', () => {
    const onShortcut = vi.fn();
    render(<Harness bindings={[{ key: 's', handler: onShortcut }]} />);

    fireEvent.keyDown(screen.getByLabelText('Text input'), { key: 's' });
    fireEvent.keyDown(screen.getByLabelText('Notes textarea'), { key: 's' });
    fireEvent.keyDown(screen.getByLabelText('Choice select'), { key: 's' });
    fireEvent.keyDown(screen.getByTestId('editable'), { key: 's' });
    fireEvent.keyDown(screen.getByTestId('editable-child'), { key: 's' });

    expect(onShortcut).not.toHaveBeenCalled();
  });

  it('fires opted-in Enter and Escape bindings inside editable controls and non-editable targets', () => {
    const onEnter = vi.fn();
    const onEscape = vi.fn();
    const onLetter = vi.fn();
    render(
      <Harness
        bindings={[
          { key: 'Enter', handler: onEnter, allowInInputs: true },
          { key: 'Escape', handler: onEscape, allowInInputs: true },
          { key: 'x', handler: onLetter },
        ]}
      />,
    );

    const input = screen.getByLabelText('Text input');
    const textarea = screen.getByLabelText('Notes textarea');
    const editable = screen.getByTestId('editable');
    const nonEditable = screen.getByTestId('non-editable');

    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(textarea, { key: 'Escape' });
    fireEvent.keyDown(editable, { key: 'Enter' });
    fireEvent.keyDown(nonEditable, { key: 'x' });

    expect(onEnter).toHaveBeenCalledTimes(2);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(onLetter).toHaveBeenCalledTimes(1);
  });

  it('respects preventDefault on bindings', () => {
    const onSpace = vi.fn();
    render(<Harness bindings={[{ key: ' ', handler: onSpace, preventDefault: true }]} />);

    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    screen.getByRole('button', { name: 'Outside Button' }).dispatchEvent(event);

    expect(onSpace).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });
});
