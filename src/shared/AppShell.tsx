import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import {
  getColdReadyMark,
  recordColdReadyMark,
  subscribeColdReadyMark,
} from './diagnostics.ts';
import {
  getRouteDefinition,
  ROUTE_DEFINITIONS,
  type AppRoute,
  type RouteMatch,
} from './routes.ts';
import { useKeyBindings } from './useKeyBindings.ts';

interface AppShellProps {
  readonly match: RouteMatch;
  readonly onNavigate: (route: AppRoute) => void;
  readonly children: ReactNode;
}

export function AppShell({ match, onNavigate, children }: AppShellProps) {
  const mainRef = useRef<HTMLElement>(null);
  const prevRouteKeyRef = useRef<string | null>(null);
  const coldReadyMs = useSyncExternalStore(
    subscribeColdReadyMark,
    getColdReadyMark,
    () => null,
  );

  useEffect(() => {
    recordColdReadyMark();
  }, []);

  const activeRoute = match.kind === 'matched' ? match.route : null;
  const routeKey = match.kind === 'matched' ? match.route : `not-found:${match.rawHash}`;
  const pageTitle =
    match.kind === 'matched'
      ? getRouteDefinition(match.route).pageTitle
      : 'Page Not Found — Vocab Builder';

  useEffect(() => {
    document.title = pageTitle;
    if (prevRouteKeyRef.current !== null && prevRouteKeyRef.current !== routeKey) {
      mainRef.current?.focus();
    }
    prevRouteKeyRef.current = routeKey;
  }, [pageTitle, routeKey]);

  const navBindings = useMemo(
    () =>
      ROUTE_DEFINITIONS.map((def) => ({
        key: def.shortcut,
        handler: () => onNavigate(def.route),
      })),
    [onNavigate],
  );

  useKeyBindings(navBindings);

  return (
    <div className="app-shell">
      <button
        type="button"
        className="skip-link"
        onClick={() => mainRef.current?.focus()}
      >
        Skip to main content
      </button>

      <header className="site-header">
        <a href="#/" className="brand-link">
          Vocab Builder
        </a>
        <nav aria-label="Primary" className="primary-nav">
          <ul className="nav-list">
            {ROUTE_DEFINITIONS.map((def) => {
              const isCurrent = activeRoute === def.route;
              return (
                <li key={def.route}>
                  <a
                    href={def.href}
                    aria-current={isCurrent ? 'page' : undefined}
                    className={isCurrent ? 'nav-link is-active' : 'nav-link'}
                  >
                    <span>{def.label}</span>
                    <kbd className="nav-shortcut" aria-hidden="true">
                      {def.shortcut}
                    </kbd>
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>

      <main ref={mainRef} id="main-content" tabIndex={-1} className="main-content">
        {children}
      </main>

      <footer className="site-footer">
        <p>
          Lexicon data attribution placeholder: planned open lexical sources (wordfreq and
          Kaikki/Wiktionary) licensed under{' '}
          <span className="attribution-license">CC BY-SA 4.0</span>. Full attribution ships with
          the lexicon pipeline (E02).
        </p>
        <p className="footer-meta">
          <span>Local-first static build · zero external analytics</span>
          {coldReadyMs !== null && (
            <span data-testid="cold-ready-ms">
              Cold ready: {coldReadyMs.toFixed(1)} ms
            </span>
          )}
        </p>
      </footer>
    </div>
  );
}
