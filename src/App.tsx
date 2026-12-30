import { Suspense, lazy, useCallback, useState } from 'react';
import type { LexiconLoader } from './lexicon/index.ts';
import { AppShell } from './shared/AppShell.tsx';
import { type AppRoute } from './shared/routes.ts';
import { useHashRoute } from './shared/useHashRoute.ts';
import type { StorageAdapter } from './storage/index.ts';

const LazyPlacementView = lazy(async () => {
  const mod = await import('./features/placement/index.ts');
  return { default: mod.PlacementView };
});

const LazyStudyView = lazy(async () => {
  const mod = await import('./features/study/index.ts');
  return { default: mod.StudyView };
});

const LazyProfileDashboard = lazy(async () => {
  const mod = await import('./features/profile/ProfileDashboard.tsx');
  return { default: mod.ProfileDashboard };
});

const LazyBackupPanel = lazy(async () => {
  const mod = await import('./features/profile/BackupPanel.tsx');
  return { default: mod.BackupPanel };
});

const LazyWordBankView = lazy(async () => {
  const mod = await import('./features/profile/WordBankView.tsx');
  return { default: mod.WordBankView };
});

function RouteFallback() {
  return (
    <p role="status" className="placeholder-note">
      Loading view…
    </p>
  );
}

function HomeView() {
  return (
    <section aria-labelledby="page-heading">
      <h1 id="page-heading">Vocab Builder</h1>
      <p>
        Adaptive English vocabulary builder. Use the navigation bar or keyboard shortcuts outside
        text inputs to move between views.
      </p>
      <ul className="route-summary">
        <li>
          <a href="#/place">Placement</a> (<kbd>p</kbd>) — adaptive baseline quiz
        </li>
        <li>
          <a href="#/study">Study</a> (<kbd>s</kbd>) — graduated study &amp; spaced repetition
        </li>
        <li>
          <a href="#/profile">Profile</a> (<kbd>d</kbd>) — learner profile, progress &amp; backup
        </li>
        <li>
          <a href="#/bank">Word Bank</a> (<kbd>b</kbd>) — tracked words, history &amp; resets
        </li>
      </ul>
    </section>
  );
}

function NotFoundView({
  rawHash,
  onReturnHome,
}: {
  readonly rawHash: string;
  readonly onReturnHome: () => void;
}) {
  return (
    <section aria-labelledby="page-heading">
      <h1 id="page-heading">Page not found</h1>
      <p>
        The route <code>{rawHash}</code> is not recognized.
      </p>
      <div className="not-found-actions">
        <a href="#/">Return to Home</a>
        <button type="button" onClick={onReturnHome}>
          Go Home
        </button>
      </div>
    </section>
  );
}

function renderRouteContent(
  route: AppRoute,
  onNavigate: (route: AppRoute) => void,
  profileRefreshTrigger: number,
  bumpProfileRefresh: () => void,
  storage?: StorageAdapter,
  lexicon?: LexiconLoader,
) {
  switch (route) {
    case '/':
      return <HomeView />;
    case '/place':
      return (
        <Suspense fallback={<RouteFallback />}>
          <LazyPlacementView
            storage={storage}
            lexicon={lexicon}
            onExit={() => onNavigate('/')}
          />
        </Suspense>
      );
    case '/study':
      return (
        <Suspense fallback={<RouteFallback />}>
          <LazyStudyView
            storage={storage}
            lexicon={lexicon}
            onNavigate={onNavigate}
          />
        </Suspense>
      );
    case '/profile':
      return (
        <Suspense fallback={<RouteFallback />}>
          <LazyProfileDashboard
            storage={storage}
            lexicon={lexicon}
            onNavigate={onNavigate}
            refreshTrigger={profileRefreshTrigger}
          />
          <LazyBackupPanel storage={storage} onImportSuccess={bumpProfileRefresh} />
        </Suspense>
      );
    case '/bank':
      return (
        <Suspense fallback={<RouteFallback />}>
          <LazyWordBankView
            storage={storage}
            lexicon={lexicon}
            onNavigate={onNavigate}
            onMutated={bumpProfileRefresh}
          />
        </Suspense>
      );
  }
}

export function App({
  storage,
  lexicon,
}: {
  readonly storage?: StorageAdapter;
  readonly lexicon?: LexiconLoader;
}) {
  const { match, navigate } = useHashRoute();
  const [profileRefreshTrigger, setProfileRefreshTrigger] = useState(0);
  const bumpProfileRefresh = useCallback(() => {
    setProfileRefreshTrigger((n) => n + 1);
  }, []);

  return (
    <AppShell match={match} onNavigate={navigate}>
      {match.kind === 'matched' ? (
        renderRouteContent(
          match.route,
          navigate,
          profileRefreshTrigger,
          bumpProfileRefresh,
          storage,
          lexicon,
        )
      ) : (
        <NotFoundView rawHash={match.rawHash} onReturnHome={() => navigate('/')} />
      )}
    </AppShell>
  );
}
