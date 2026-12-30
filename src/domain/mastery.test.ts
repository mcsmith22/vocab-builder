// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyMasteryEvent,
  buildRecognitionOptions,
  composeStudyBurst,
  countTrailingMisses,
  createInitialWordProgress,
  gradeActiveRecall,
  levenshteinDistance,
  MASTERY_MIN_ELAPSED_MS,
  revealFirstLetterHint,
} from './mastery';
import { MS_PER_DAY } from './srs';
import type { Lexeme, PartOfSpeech, ReviewEvent, WordProgress } from './types';

function makeLexeme(
  lemma: string,
  pos: PartOfSpeech,
  tierId: string,
  frequencyRank: number,
): Lexeme {
  return {
    id: `${lemma}__${pos}`,
    lemma,
    pos,
    frequencyRank,
    zipf: Math.max(1.5, 5 - frequencyRank / 20_000),
    tierId,
    definitions: [`Definition of ${lemma}.`],
    registers: [],
    domains: [],
    roots: [],
    lexiconVersion: '1.0.0',
  };
}

function addMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString();
}

describe('pure mastery module isolation (E04-REQ-01)', () => {
  it('contains zero imports or references to react, dexie, window, document, or localStorage', () => {
    const source = readFileSync(join(process.cwd(), 'src/domain/mastery.ts'), 'utf8');
    expect(source).not.toMatch(/from\s+['"](?:react|react-dom|dexie|dexie-react-hooks)/);
    expect(source).not.toMatch(/\b(?:window|document|localStorage|sessionStorage|indexedDB)\b/);
  });
});

describe('graduated mastery state machine (INV-4, E04-REQ-04..07)', () => {
  const T0 = '2026-12-30T12:00:00.000Z';

  it('advances strictly unseen -> introducing -> recognition -> recall without skipping to mastered (E04-REQ-04)', () => {
    const initial = createInitialWordProgress('perspicacious__adj', 'tier-07', T0);

    const taught = applyMasteryEvent(initial, { kind: 'teach_view', now: T0 });
    expect(taught.ok).toBe(true);
    if (!taught.ok) return;
    expect(taught.value.stageBefore).toBe('unseen');
    expect(taught.value.stageAfter).toBe('introducing');
    expect(taught.value.progress.stage).toBe('introducing');
    expect(taught.value.progress.lastReviewedAt).toBeUndefined();

    const recognized = applyMasteryEvent(taught.value.progress, {
      kind: 'recognition',
      now: addMs(T0, 10_000),
      correct: true,
    });
    expect(recognized.ok).toBe(true);
    if (!recognized.ok) return;
    expect(recognized.value.stageAfter).toBe('recognition');
    expect(recognized.value.progress.recognitionPassCount).toBe(1);
    expect(recognized.value.progress.correctCount).toBe(1);
    expect(recognized.value.promotedToMastered).toBe(false);

    const recalled = applyMasteryEvent(recognized.value.progress, {
      kind: 'recall',
      now: addMs(T0, 20_000),
      correct: true,
      rating: 3,
    });
    expect(recalled.ok).toBe(true);
    if (!recalled.ok) return;
    expect(recalled.value.stageAfter).toBe('recall');
    expect(recalled.value.progress.recallPassCount).toBe(1);
    expect(recalled.value.progress.srs).toBeDefined();
    expect(recalled.value.promotedToMastered).toBe(false);

    const dueMs = Date.parse(recalled.value.progress.srs!.due);
    expect(dueMs - Date.parse(addMs(T0, 20_000))).toBeGreaterThanOrEqual(MASTERY_MIN_ELAPSED_MS);

    // Original initial object was never mutated
    expect(initial.stage).toBe('unseen');
  });

  it('promotes recall -> mastered only after recallPassCount >= 1 and >= 24h elapsed SRS review (E04-REQ-05)', () => {
    const tRecall = T0;
    const p0 = createInitialWordProgress('perspicacious__adj', 'tier-07', tRecall);
    const r1 = applyMasteryEvent(p0, { kind: 'teach_view', now: tRecall });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const r2 = applyMasteryEvent(r1.value.progress, { kind: 'recognition', now: tRecall, correct: true });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    const r3 = applyMasteryEvent(r2.value.progress, { kind: 'recall', now: tRecall, correct: true, rating: 3 });
    expect(r3.ok).toBe(true);
    if (!r3.ok) return;

    const after24h = addMs(tRecall, MS_PER_DAY);
    const promoted = applyMasteryEvent(r3.value.progress, {
      kind: 'srs_review',
      now: after24h,
      rating: 3,
    });
    expect(promoted.ok).toBe(true);
    if (!promoted.ok) return;

    expect(promoted.value.stageBefore).toBe('recall');
    expect(promoted.value.stageAfter).toBe('mastered');
    expect(promoted.value.progress.stage).toBe('mastered');
    expect(promoted.value.promotedToMastered).toBe(true);
    expect(promoted.value.progress.srsReviewPassCount).toBe(1);
    expect(promoted.value.intervalDays).toBeGreaterThanOrEqual(1);
  });

  it('blocks premature mastery for 23h59m elapsed, missing recall pass, recognition, or skip_known (E04-REQ-06)', () => {
    // 1. recall word reviewed at 23h 59m
    const baseRecall = createInitialWordProgress('salient__adj', 'tier-05', T0);
    const recalled = applyMasteryEvent(baseRecall, { kind: 'recall', now: T0, correct: true, rating: 4 });
    expect(recalled.ok).toBe(true);
    if (!recalled.ok) return;

    const tooEarly = applyMasteryEvent(recalled.value.progress, {
      kind: 'srs_review',
      now: addMs(T0, MS_PER_DAY - 60_000),
      rating: 4,
    });
    expect(tooEarly.ok).toBe(true);
    if (!tooEarly.ok) return;
    expect(tooEarly.value.stageAfter).toBe('recall');
    expect(tooEarly.value.promotedToMastered).toBe(false);

    // 2. recall stage without recallPassCount >= 1
    const fakeRecall: WordProgress = {
      ...recalled.value.progress,
      recallPassCount: 0,
    };
    const noRecallPass = applyMasteryEvent(fakeRecall, {
      kind: 'srs_review',
      now: addMs(T0, MS_PER_DAY * 2),
      rating: 4,
    });
    expect(noRecallPass.ok).toBe(true);
    if (!noRecallPass.ok) return;
    expect(noRecallPass.value.stageAfter).toBe('recall');
    expect(noRecallPass.value.promotedToMastered).toBe(false);

    // 3. skip_known transitions to known_baseline, never mastered
    const skipped = applyMasteryEvent(baseRecall, { kind: 'skip_known', now: T0 });
    expect(skipped.ok).toBe(true);
    if (!skipped.ok) return;
    expect(skipped.value.stageAfter).toBe('known_baseline');
    expect(skipped.value.progress.skipKnownCount).toBe(1);
    expect(skipped.value.promotedToMastered).toBe(false);

    // 4. recognition rated/passed repeatedly never enters mastered
    const rec = applyMasteryEvent(baseRecall, { kind: 'recognition', now: T0, correct: true });
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;
    expect(rec.value.stageAfter).toBe('recognition');
    const recSrs = applyMasteryEvent(rec.value.progress, {
      kind: 'srs_review',
      now: addMs(T0, MS_PER_DAY * 5),
      rating: 4,
    });
    expect(recSrs.ok).toBe(true);
    if (!recSrs.ok) return;
    expect(recSrs.value.stageAfter).toBe('recognition');
    expect(recSrs.value.promotedToMastered).toBe(false);
  });

  it('routes to struggled after 2 consecutive misses and lapses mastered words back to recall (E04-REQ-07)', () => {
    const start = createInitialWordProgress('esoteric__adj', 'tier-08', T0);
    const taught = applyMasteryEvent(start, { kind: 'teach_view', now: T0 });
    expect(taught.ok).toBe(true);
    if (!taught.ok) return;

    const miss1 = applyMasteryEvent(taught.value.progress, {
      kind: 'recognition',
      now: addMs(T0, 1000),
      correct: false,
      consecutiveMisses: 0,
    });
    expect(miss1.ok).toBe(true);
    if (!miss1.ok) return;
    expect(miss1.value.stageAfter).toBe('introducing');
    expect(miss1.value.routedToStruggled).toBe(false);
    expect(miss1.value.progress.incorrectCount).toBe(1);

    const miss2 = applyMasteryEvent(miss1.value.progress, {
      kind: 'recognition',
      now: addMs(T0, 2000),
      correct: false,
      consecutiveMisses: 1,
    });
    expect(miss2.ok).toBe(true);
    if (!miss2.ok) return;
    expect(miss2.value.stageAfter).toBe('struggled');
    expect(miss2.value.routedToStruggled).toBe(true);
    expect(miss2.value.progress.incorrectCount).toBe(2);

    // Re-teaching a struggled word returns it to introducing
    const reTeach = applyMasteryEvent(miss2.value.progress, {
      kind: 'teach_view',
      now: addMs(T0, 3000),
    });
    expect(reTeach.ok).toBe(true);
    if (!reTeach.ok) return;
    expect(reTeach.value.stageAfter).toBe('introducing');

    // Consecutive misses computed from ReviewEvent history tail
    const history: Array<Pick<ReviewEvent, 'kind' | 'correct' | 'occurredAt'>> = [
      { kind: 'recognition', correct: true, occurredAt: addMs(T0, 1000) },
      { kind: 'recall', correct: false, occurredAt: addMs(T0, 2000) },
    ];
    expect(countTrailingMisses(history)).toBe(1);

    const fromHistory = applyMasteryEvent(
      reTeach.value.progress,
      { kind: 'recall', now: addMs(T0, 3000), correct: false },
      { eventHistory: history },
    );
    expect(fromHistory.ok).toBe(true);
    if (!fromHistory.ok) return;
    expect(fromHistory.value.stageAfter).toBe('struggled');
    expect(fromHistory.value.routedToStruggled).toBe(true);

    // Reset boundary (teach_view) clears trailing misses
    expect(
      countTrailingMisses([
        ...history,
        { kind: 'teach_view', occurredAt: addMs(T0, 2500) },
      ]),
    ).toBe(0);

    // Mastered word failing srs_review (rating 1) lapses to recall
    const recalled = applyMasteryEvent(start, { kind: 'recall', now: T0, correct: true, rating: 3 });
    expect(recalled.ok).toBe(true);
    if (!recalled.ok) return;
    const mastered = applyMasteryEvent(recalled.value.progress, {
      kind: 'srs_review',
      now: addMs(T0, MS_PER_DAY * 3),
      rating: 3,
    });
    expect(mastered.ok).toBe(true);
    if (!mastered.ok) return;
    expect(mastered.value.stageAfter).toBe('mastered');

    const lapsed = applyMasteryEvent(
      mastered.value.progress,
      { kind: 'srs_review', now: addMs(T0, MS_PER_DAY * 10), rating: 1, consecutiveMisses: 5 },
    );
    expect(lapsed.ok).toBe(true);
    if (!lapsed.ok) return;
    expect(lapsed.value.stageAfter).toBe('recall');
    expect(lapsed.value.lapsedFromMastered).toBe(true);
    expect(lapsed.value.routedToStruggled).toBe(false);
    expect(lapsed.value.progress.incorrectCount).toBe(1);
    expect(lapsed.value.progress.srs?.lapses).toBe(1);
  });

  it('caps effective rating at Hard (2) when hintUsed or acceptedWithTypo is set', () => {
    const start = createInitialWordProgress('laconic__adj', 'tier-06', T0);
    const hinted = applyMasteryEvent(start, {
      kind: 'recall',
      now: T0,
      correct: true,
      rating: 4,
      hintUsed: true,
    });
    expect(hinted.ok).toBe(true);
    if (!hinted.ok) return;
    expect(hinted.value.effectiveRating).toBe(2);
    expect(hinted.value.note).toBe('hint_used');

    const badTs = applyMasteryEvent(start, { kind: 'teach_view', now: '2026-02-30T00:00:00.000Z' });
    expect(badTs.ok).toBe(false);
    if (!badTs.ok) expect(badTs.error.code).toBe('INVALID_TIMESTAMP');
  });
});

describe('active-recall grader & hint helper (E04-REQ-08, E04-REQ-09)', () => {
  it('computes Levenshtein distance accurately', () => {
    expect(levenshteinDistance('perspicacious', 'perspicacious')).toBe(0);
    expect(levenshteinDistance('perspicacous', 'perspicacious')).toBe(1);
    expect(levenshteinDistance('catt', 'cat')).toBe(1);
    expect(levenshteinDistance('', 'abc')).toBe(3);
  });

  it('grades exact, len >= 5 typo tolerance, len < 5 strictness, and wrong answers (E04-REQ-08)', () => {
    const exact = gradeActiveRecall('  Perspicacious ', 'perspicacious');
    expect(exact.correct).toBe(true);
    expect(exact.exactMatch).toBe(true);
    expect(exact.acceptedWithTypo).toBe(false);
    expect(exact.suggestedRating).toBe(3);
    expect(exact.maxRating).toBe(4);
    expect(exact.note).toBeUndefined();

    const typoLong = gradeActiveRecall('perspicacous', 'perspicacious');
    expect(typoLong.correct).toBe(true);
    expect(typoLong.exactMatch).toBe(false);
    expect(typoLong.acceptedWithTypo).toBe(true);
    expect(typoLong.distance).toBe(1);
    expect(typoLong.maxRating).toBe(2);
    expect(typoLong.suggestedRating).toBe(2);
    expect(typoLong.note).toBe('accepted_with_typo');

    const typoShort = gradeActiveRecall('catt', 'cat');
    expect(typoShort.correct).toBe(false);
    expect(typoShort.acceptedWithTypo).toBe(false);
    expect(typoShort.distance).toBe(1);
    expect(typoShort.maxRating).toBe(1);
    expect(typoShort.suggestedRating).toBe(1);

    const wrong = gradeActiveRecall('wrong', 'perspicacious');
    expect(wrong.correct).toBe(false);
    expect(wrong.maxRating).toBe(1);
    expect(wrong.suggestedRating).toBe(1);
  });

  it('reveals only the first character and downgrades max rating to Hard (2) on hintUsed (E04-REQ-09)', () => {
    expect(revealFirstLetterHint('perspicacious')).toBe('p____________');
    expect(revealFirstLetterHint('de facto')).toBe('d_ _____');
    expect(revealFirstLetterHint('')).toBe('');

    const hinted = gradeActiveRecall('perspicacious', 'perspicacious', { hintUsed: true });
    expect(hinted.correct).toBe(true);
    expect(hinted.hintUsed).toBe(true);
    expect(hinted.maxRating).toBe(2);
    expect(hinted.suggestedRating).toBe(2);
    expect(hinted.note).toBe('hint_used');

    const typoAndHint = gradeActiveRecall('perspicacous', 'perspicacious', { hintUsed: true });
    expect(typoAndHint.correct).toBe(true);
    expect(typoAndHint.maxRating).toBe(2);
    expect(typoAndHint.note).toBe('accepted_with_typo, hint_used');
  });
});

describe('recognition distractor selection (E04-REQ-10)', () => {
  it('picks 3 distinct deterministic distractors preferring matching POS', () => {
    const pool: Lexeme[] = [
      makeLexeme('lucid', 'adj', 'tier-04', 100),
      makeLexeme('vapid', 'adj', 'tier-04', 101),
      makeLexeme('terse', 'adj', 'tier-04', 102),
      makeLexeme('adept', 'adj', 'tier-04', 103),
      makeLexeme('stoic', 'adj', 'tier-04', 104),
      makeLexeme('quash', 'verb', 'tier-04', 105),
      makeLexeme('goad', 'verb', 'tier-04', 106),
      makeLexeme('cull', 'verb', 'tier-04', 107),
      makeLexeme('bane', 'noun', 'tier-04', 108),
      makeLexeme('pith', 'noun', 'tier-04', 109),
      makeLexeme('rift', 'noun', 'tier-04', 110),
      makeLexeme('silo', 'noun', 'tier-04', 111),
      makeLexeme('wily', 'adj', 'tier-04', 112),
      makeLexeme('dour', 'adj', 'tier-04', 113),
      makeLexeme('deft', 'adj', 'tier-04', 114),
      makeLexeme('avid', 'adj', 'tier-04', 115),
      makeLexeme('glib', 'adj', 'tier-04', 116),
      makeLexeme('lush', 'adj', 'tier-04', 117),
      makeLexeme('taut', 'adj', 'tier-04', 118),
      makeLexeme('aptly', 'adv', 'tier-04', 119),
    ];

    const target = pool[0]!;
    const first = buildRecognitionOptions(target, pool);
    const second = buildRecognitionOptions(target, pool);

    expect(first).toHaveLength(4);
    expect(first.map((l) => l.id)).toEqual(second.map((l) => l.id));
    expect(new Set(first.map((l) => l.id)).size).toBe(4);
    expect(first.some((l) => l.id === target.id)).toBe(true);
    // All 3 distractors should match target POS ('adj') since >= 3 adj candidates exist
    expect(first.filter((l) => l.id !== target.id).every((l) => l.pos === 'adj')).toBe(true);
  });

  it('falls back to other POS when fewer than 3 matching-POS distractors exist', () => {
    const target = makeLexeme('aptly', 'adv', 'tier-04', 10);
    const pool = [
      target,
      makeLexeme('lucid', 'adj', 'tier-04', 11),
      makeLexeme('quash', 'verb', 'tier-04', 12),
      makeLexeme('bane', 'noun', 'tier-04', 13),
    ];

    const options = buildRecognitionOptions(target, pool);
    expect(options).toHaveLength(4);
    expect(new Set(options.map((l) => l.id)).size).toBe(4);
    expect(options.some((l) => l.id === target.id)).toBe(true);
  });
});

describe('backlog-capped burst composer (OKR-2, OKR-5, E04-REQ-11, E04-REQ-12)', () => {
  const NOW = '2026-12-30T12:00:00.000Z';

  function makeDueWord(index: number, hoursOverdue: number, tierId = 'tier-02'): WordProgress {
    return {
      lexemeId: `due_${String(index).padStart(3, '0')}__noun`,
      stage: 'recall',
      tierId,
      srs: {
        due: addMs(NOW, -hoursOverdue * 3_600_000),
        stability: 3,
        difficulty: 5,
        elapsedDays: 3,
        scheduledDays: 3,
        reps: 1,
        lapses: 0,
        state: 2,
        lastReview: addMs(NOW, -72 * 3_600_000),
      },
      correctCount: 2,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 1,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      updatedAt: addMs(NOW, -72 * 3_600_000),
    };
  }

  it('caps 150 overdue reviews at 6 oldest-first and reserves 4 unseen frontier slots (E04-REQ-11)', () => {
    const overdue: WordProgress[] = [];
    for (let i = 1; i <= 150; i += 1) {
      // Higher index = older due timestamp (more overdue)
      overdue.push(makeDueWord(i, i));
    }
    const frontier = Array.from({ length: 20 }, (_, i) =>
      makeLexeme(`new_${String(i + 1).padStart(2, '0')}`, 'adj', 'tier-05', 20_000 + i),
    );

    const burst = composeStudyBurst({
      now: NOW,
      progress: overdue,
      frontierLexemes: frontier,
      activeTierId: 'tier-05',
    });

    expect(burst.items).toHaveLength(10);
    expect(burst.dueItems).toHaveLength(6);
    expect(burst.newItems).toHaveLength(4);
    expect(burst.totalDueCount).toBe(150);
    expect(burst.availableNewCount).toBe(20);
    expect(burst.backlogCapped).toBe(true);
    expect(burst.reservedNewSlots).toBe(2);
    expect(burst.activeTierId).toBe('tier-05');

    // Oldest 6 overdue reviews must come first (150 down to 145 hours overdue)
    expect(burst.dueItems.map((item) => item.lexemeId)).toEqual([
      'due_150__noun',
      'due_149__noun',
      'due_148__noun',
      'due_147__noun',
      'due_146__noun',
      'due_145__noun',
    ]);
    // Frontier words sorted by frequencyRank
    expect(burst.newItems.map((item) => item.lexemeId)).toEqual([
      'new_01__adj',
      'new_02__adj',
      'new_03__adj',
      'new_04__adj',
    ]);
  });

  it('fills leftover slots with extra due reviews when unseen frontier words run low', () => {
    const overdue = Array.from({ length: 12 }, (_, i) => makeDueWord(i + 1, i + 1));
    const frontier = [makeLexeme('only_one', 'noun', 'tier-01', 10)];

    const burst = composeStudyBurst({
      now: NOW,
      progress: overdue,
      frontierLexemes: frontier,
    });

    expect(burst.items).toHaveLength(10);
    expect(burst.newItems).toHaveLength(1);
    expect(burst.dueItems).toHaveLength(9);
    expect(burst.reservedNewSlots).toBe(1);
    expect(burst.backlogCapped).toBe(true);
  });

  it('fills leftover slots with extra new words when fewer than 6 reviews are due', () => {
    const overdue = [makeDueWord(1, 5), makeDueWord(2, 2)];
    const frontier = Array.from({ length: 12 }, (_, i) =>
      makeLexeme(`word_${i}`, 'noun', 'tier-01', 100 + i),
    );

    const burst = composeStudyBurst({
      now: NOW,
      progress: overdue,
      frontierLexemes: frontier,
    });

    expect(burst.items).toHaveLength(10);
    expect(burst.dueItems).toHaveLength(2);
    expect(burst.newItems).toHaveLength(8);
    expect(burst.backlogCapped).toBe(false);
  });

  it('falls back to tier-01 when unplaced and excludes known_baseline and mastered words (E04-REQ-12)', () => {
    const tier1New = makeLexeme('alpha', 'noun', 'tier-01', 1);
    const tier1Baseline = makeLexeme('beta', 'noun', 'tier-01', 2);
    const tier1Mastered = makeLexeme('gamma', 'noun', 'tier-01', 3);
    const tier2Other = makeLexeme('delta', 'noun', 'tier-02', 4);

    const progress: WordProgress[] = [
      {
        ...createInitialWordProgress(tier1Baseline.id, 'tier-01', NOW),
        stage: 'known_baseline',
        srs: {
          due: addMs(NOW, -MS_PER_DAY),
          stability: 5,
          difficulty: 3,
          elapsedDays: 5,
          scheduledDays: 5,
          reps: 1,
          lapses: 0,
          state: 2,
          lastReview: addMs(NOW, -MS_PER_DAY * 6),
        },
      },
      {
        ...createInitialWordProgress(tier1Mastered.id, 'tier-01', NOW),
        stage: 'mastered',
        recallPassCount: 1,
        srsReviewPassCount: 1,
        srs: {
          due: addMs(NOW, MS_PER_DAY * 10), // Not due yet
          stability: 12,
          difficulty: 4,
          elapsedDays: 2,
          scheduledDays: 10,
          reps: 2,
          lapses: 0,
          state: 2,
          lastReview: NOW,
        },
      },
    ];

    const burst = composeStudyBurst({
      now: NOW,
      progress,
      frontierLexemes: [tier1New, tier1Baseline, tier1Mastered, tier2Other],
      activeTierId: undefined,
    });

    expect(burst.activeTierId).toBe('tier-01');
    expect(burst.totalDueCount).toBe(0);
    expect(burst.newItems.map((item) => item.lexemeId)).toEqual([tier1New.id]);
    expect(burst.items.map((item) => item.lexemeId)).not.toContain(tier1Baseline.id);
    expect(burst.items.map((item) => item.lexemeId)).not.toContain(tier1Mastered.id);
    expect(burst.items.map((item) => item.lexemeId)).not.toContain(tier2Other.id);
  });
});
