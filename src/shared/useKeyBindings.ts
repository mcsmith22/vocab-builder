import { useEffect, useLayoutEffect, useRef } from 'react';

export interface KeyBinding {
  readonly key: string;
  readonly handler: (event: KeyboardEvent) => void;
  readonly enabled?: boolean;
  readonly allowInInputs?: boolean;
  readonly preventDefault?: boolean;
}

const EDITABLE_TAGS: ReadonlySet<string> = new Set(['input', 'textarea', 'select']);

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  if (EDITABLE_TAGS.has(target.tagName.toLowerCase())) {
    return true;
  }

  const closestEditable = target.closest('[contenteditable]');
  if (closestEditable !== null) {
    const attr = closestEditable.getAttribute('contenteditable');
    return attr !== null && attr.toLowerCase() !== 'false';
  }

  return target.isContentEditable;
}

function matchesKey(eventKey: string, bindingKey: string): boolean {
  if (bindingKey.length === 1 && eventKey.length === 1) {
    return eventKey.toLowerCase() === bindingKey.toLowerCase();
  }
  return eventKey === bindingKey;
}

export function useKeyBindings(bindings: readonly KeyBinding[]): void {
  const bindingsRef = useRef<readonly KeyBinding[]>(bindings);

  useLayoutEffect(() => {
    bindingsRef.current = bindings;
  }, [bindings]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }

      const inEditable = isEditableTarget(event.target);

      for (const binding of bindingsRef.current) {
        if (binding.enabled === false) {
          continue;
        }
        if (inEditable && !binding.allowInInputs) {
          continue;
        }
        if (matchesKey(event.key, binding.key)) {
          if (binding.preventDefault) {
            event.preventDefault();
          }
          binding.handler(event);
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);
}
