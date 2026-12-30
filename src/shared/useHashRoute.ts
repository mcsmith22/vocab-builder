import { useCallback, useEffect, useState } from 'react';
import { getRouteHref, parseHashRoute, type AppRoute, type RouteMatch } from './routes.ts';

export function useHashRoute(): {
  match: RouteMatch;
  navigate: (route: AppRoute) => void;
} {
  const [match, setMatch] = useState<RouteMatch>(() => parseHashRoute(window.location.hash));

  useEffect(() => {
    const syncFromHash = () => {
      setMatch(parseHashRoute(window.location.hash));
    };

    window.addEventListener('hashchange', syncFromHash);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
    };
  }, []);

  const navigate = useCallback((route: AppRoute) => {
    const nextHash = getRouteHref(route);
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    } else {
      setMatch({ kind: 'matched', route });
    }
  }, []);

  return { match, navigate };
}
