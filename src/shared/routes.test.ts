import { describe, expect, it } from 'vitest';
import { getRouteHref, parseHashRoute } from './routes.ts';

describe('parseHashRoute', () => {
  it.each([
    ['', '/'],
    ['#', '/'],
    ['#/', '/'],
    ['#/place', '/place'],
    ['#/study', '/study'],
    ['#/profile', '/profile'],
    ['#/bank', '/bank'],
    ['#/study/', '/study'],
  ] as const)('maps %j to matched route %j', (hash, expectedRoute) => {
    expect(parseHashRoute(hash)).toEqual({ kind: 'matched', route: expectedRoute });
  });

  it.each([
    '#/does-not-exist',
    '#place',
    '#/study/extra',
    '#/study?mode=review',
    '#//',
    '#//study',
    '#/unknown/',
  ])('returns not-found for unrecognized hash %j', (hash) => {
    expect(parseHashRoute(hash)).toEqual({ kind: 'not-found', rawHash: hash });
  });
});

describe('getRouteHref', () => {
  it('formats routes as hash links', () => {
    expect(getRouteHref('/')).toBe('#/');
    expect(getRouteHref('/place')).toBe('#/place');
    expect(getRouteHref('/study')).toBe('#/study');
    expect(getRouteHref('/profile')).toBe('#/profile');
    expect(getRouteHref('/bank')).toBe('#/bank');
  });
});
