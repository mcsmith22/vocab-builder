import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import { AppShell } from '../shared/AppShell.tsx';
import { COLD_READY_MARK, getColdReadyMark } from '../shared/diagnostics.ts';

function setHash(hash: string) {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

describe('App shell', () => {
  beforeEach(() => {
    window.location.hash = '#/';
    performance.clearMarks(COLD_READY_MARK);
    vi.restoreAllMocks();
  });

  it('renders matching views for all five canonical hash routes', async () => {
    render(<App />);

    const cases = [
      { hash: '#/', heading: 'Vocab Builder', navLabel: 'Home' },
      { hash: '#/place', heading: 'Placement Quiz', navLabel: 'Placement' },
      { hash: '#/study', heading: 'Study Burst', navLabel: 'Study' },
      { hash: '#/profile', heading: 'Learner Profile', navLabel: 'Profile' },
      { hash: '#/bank', heading: 'Word Bank', navLabel: 'Word Bank' },
    ] as const;

    const nav = screen.getByRole('navigation', { name: 'Primary' });

    for (const testCase of cases) {
      act(() => {
        setHash(testCase.hash);
      });

      expect(
        await screen.findByRole('heading', { level: 1, name: testCase.heading }),
      ).toBeInTheDocument();
      const activeLink = within(nav).getByRole('link', { name: testCase.navLabel });
      expect(activeLink).toHaveAttribute('aria-current', 'page');
    }
  });

  it('renders a fallback view for unrecognized hash routes with a working link to #/', () => {
    window.location.hash = '#/does-not-exist';
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByText('#/does-not-exist')).toBeInTheDocument();

    const returnLink = screen.getByRole('link', { name: 'Return to Home' });
    expect(returnLink).toHaveAttribute('href', '#/');

    fireEvent.click(screen.getByRole('button', { name: 'Go Home' }));
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(window.location.hash).toBe('#/');
    expect(screen.getByRole('heading', { level: 1, name: 'Vocab Builder' })).toBeInTheDocument();
  });

  it('navigates between routes using shell keyboard shortcuts outside text inputs', async () => {
    render(<App />);

    fireEvent.keyDown(document.body, { key: 'p' });
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Placement Quiz' })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 's' });
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Study Burst' })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'd' });
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Learner Profile' })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'b' });
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Word Bank' })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'h' });
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Vocab Builder' })).toBeInTheDocument();
  });

  it('records a local cold-ready performance mark without calling fetch or localStorage', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const localStorageGetSpy = vi.spyOn(Storage.prototype, 'getItem');
    const localStorageSetSpy = vi.spyOn(Storage.prototype, 'setItem');

    render(<App />);

    const recorded = getColdReadyMark();
    expect(recorded).not.toBeNull();
    expect(typeof recorded).toBe('number');
    expect(Number.isFinite(recorded)).toBe(true);
    expect(recorded as number).toBeGreaterThanOrEqual(0);
    expect(screen.getByTestId('cold-ready-ms')).toHaveTextContent(/Cold ready: \d+\.\d ms/);
    expect(screen.getByText('CC BY-SA 4.0')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(localStorageGetSpy).not.toHaveBeenCalled();
    expect(localStorageSetSpy).not.toHaveBeenCalled();
  });

  it('ignores shell navigation shortcuts when focus is inside a text input', () => {
    const onNavigate = vi.fn();
    render(
      <AppShell match={{ kind: 'matched', route: '/' }} onNavigate={onNavigate}>
        <input aria-label="Search words" type="text" />
      </AppShell>,
    );

    const input = screen.getByLabelText('Search words');
    fireEvent.keyDown(input, { key: 'p' });
    fireEvent.keyDown(input, { key: 's' });
    fireEvent.keyDown(input, { key: 'd' });
    fireEvent.keyDown(input, { key: 'b' });

    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('does not steal focus to main on initial mount under StrictMode or same-route re-render', () => {
    const onNavigate = vi.fn();
    const { rerender } = render(
      <StrictMode>
        <AppShell match={{ kind: 'matched', route: '/' }} onNavigate={onNavigate}>
          <h1>Home</h1>
        </AppShell>
      </StrictMode>,
    );

    const main = screen.getByRole('main');
    expect(document.activeElement).not.toBe(main);

    rerender(
      <StrictMode>
        <AppShell match={{ kind: 'matched', route: '/' }} onNavigate={onNavigate}>
          <h1>Home</h1>
        </AppShell>
      </StrictMode>,
    );
    expect(document.activeElement).not.toBe(main);

    rerender(
      <StrictMode>
        <AppShell match={{ kind: 'matched', route: '/study' }} onNavigate={onNavigate}>
          <h1>Study</h1>
        </AppShell>
      </StrictMode>,
    );
    expect(document.activeElement).toBe(main);
  });
});
