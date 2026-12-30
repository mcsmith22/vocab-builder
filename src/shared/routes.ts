export type AppRoute = '/' | '/place' | '/study' | '/profile' | '/bank';

export interface RouteDefinition {
  readonly route: AppRoute;
  readonly href: string;
  readonly label: string;
  readonly pageTitle: string;
  readonly shortcut: string;
}

export const ROUTE_DEFINITIONS: readonly RouteDefinition[] = [
  { route: '/', href: '#/', label: 'Home', pageTitle: 'Vocab Builder', shortcut: 'h' },
  {
    route: '/place',
    href: '#/place',
    label: 'Placement',
    pageTitle: 'Placement — Vocab Builder',
    shortcut: 'p',
  },
  {
    route: '/study',
    href: '#/study',
    label: 'Study',
    pageTitle: 'Study — Vocab Builder',
    shortcut: 's',
  },
  {
    route: '/profile',
    href: '#/profile',
    label: 'Profile',
    pageTitle: 'Profile — Vocab Builder',
    shortcut: 'd',
  },
  {
    route: '/bank',
    href: '#/bank',
    label: 'Word Bank',
    pageTitle: 'Word Bank — Vocab Builder',
    shortcut: 'b',
  },
];

const ROUTE_SET: ReadonlySet<string> = new Set(ROUTE_DEFINITIONS.map((def) => def.route));

export type RouteMatch =
  | { readonly kind: 'matched'; readonly route: AppRoute }
  | { readonly kind: 'not-found'; readonly rawHash: string };

export function parseHashRoute(hash: string): RouteMatch {
  if (hash === '' || hash === '#' || hash === '#/') {
    return { kind: 'matched', route: '/' };
  }

  if (!hash.startsWith('#/')) {
    return { kind: 'not-found', rawHash: hash };
  }

  const withoutHash = hash.slice(1);
  if (withoutHash.startsWith('//')) {
    return { kind: 'not-found', rawHash: hash };
  }

  const normalized =
    withoutHash.length > 1 && withoutHash.endsWith('/') ? withoutHash.slice(0, -1) : withoutHash;

  if (ROUTE_SET.has(normalized)) {
    return { kind: 'matched', route: normalized as AppRoute };
  }

  return { kind: 'not-found', rawHash: hash };
}

export function getRouteHref(route: AppRoute): string {
  return `#${route}`;
}

export function getRouteDefinition(route: AppRoute): RouteDefinition {
  const match = ROUTE_DEFINITIONS.find((def) => def.route === route);
  if (!match) {
    return ROUTE_DEFINITIONS[0] as RouteDefinition;
  }
  return match;
}
