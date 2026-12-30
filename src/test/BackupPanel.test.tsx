import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App.tsx';
import type { BackupBundle } from '../domain/types.ts';
import {
  BACKUP_SCHEMA_VERSION,
  createDexieStorageAdapter,
  type StorageAdapter,
} from '../storage/index.ts';

function makeJsonFile(name: string, content: string): File {
  return new File([content], name, { type: 'application/json' });
}

describe('BackupPanel inside #/profile (E01-REQ-16, E01-REQ-19, INV-1, INV-6)', () => {
  let adapter: StorageAdapter;
  let capturedBlobs: Blob[];
  let originalCreateObjectUrl: typeof URL.createObjectURL | undefined;
  let originalRevokeObjectUrl: typeof URL.revokeObjectURL | undefined;

  beforeEach(async () => {
    window.location.hash = '#/profile';
    capturedBlobs = [];
    adapter = createDexieStorageAdapter({
      dbName: `vocab-builder-ui-backup-${crypto.randomUUID()}`,
      indexedDB: new IDBFactory(),
      IDBKeyRange,
    });

    originalCreateObjectUrl = URL.createObjectURL;
    originalRevokeObjectUrl = URL.revokeObjectURL;

    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      if (blob instanceof Blob) {
        capturedBlobs.push(blob);
      }
      return 'blob:mock-backup-url';
    });
    URL.revokeObjectURL = vi.fn();

    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await adapter.savePlacementRun({
      id: 'run-ui-1',
      status: 'completed',
      startedAt: '2026-12-28T10:00:00.000Z',
      completedAt: '2026-12-28T10:03:00.000Z',
      durationMs: 180_000,
      itemCount: 20,
      bandConfidences: [{ tierId: 'tier-01', knownRatio: 1, sampleCount: 5, confidence: 0.95 }],
    });
    await adapter.saveWordProgress({
      lexemeId: 'equanimity__noun',
      stage: 'recall',
      tierId: 'tier-07',
      correctCount: 2,
      incorrectCount: 0,
      recognitionPassCount: 1,
      recallPassCount: 1,
      srsReviewPassCount: 0,
      skipKnownCount: 0,
      flaggedKnown: false,
      flaggedStruggled: false,
      updatedAt: '2026-12-29T12:00:00.000Z',
    });
    await adapter.saveStudySession({
      id: 'sess-ui-1',
      status: 'completed',
      startedAt: '2026-12-29T11:55:00.000Z',
      completedAt: '2026-12-29T12:00:00.000Z',
      dueReviewCount: 0,
      newWordCount: 1,
      completedItemCount: 1,
      correctCount: 1,
      incorrectCount: 0,
    });
    await adapter.appendReviewEvent({
      id: 'evt-ui-1',
      lexemeId: 'equanimity__noun',
      kind: 'recall',
      occurredAt: '2026-12-29T11:59:00.000Z',
      correct: true,
      sessionId: 'sess-ui-1',
    });
  });

  afterEach(async () => {
    await adapter.close();
    if (originalCreateObjectUrl !== undefined) {
      URL.createObjectURL = originalCreateObjectUrl;
    }
    if (originalRevokeObjectUrl !== undefined) {
      URL.revokeObjectURL = originalRevokeObjectUrl;
    }
    vi.restoreAllMocks();
  });

  it('displays counts, exports valid versioned JSON, preserves state on invalid imports, and restores valid imports', async () => {
    const localStorageGetSpy = vi.spyOn(Storage.prototype, 'getItem');
    const localStorageSetSpy = vi.spyOn(Storage.prototype, 'setItem');

    render(
      <StrictMode>
        <App storage={adapter} />
      </StrictMode>,
    );

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Learner Profile' }),
    ).toBeInTheDocument();
    const backupSection = await screen.findByRole('region', { name: 'Data & Backup' });
    expect(within(backupSection).getByRole('heading', { level: 2, name: 'Data & Backup' })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('backup-count-placement-runs')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-count-word-progress')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-count-study-sessions')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-count-review-events')).toHaveTextContent('1');
    });

    // Export backup JSON
    fireEvent.click(screen.getByRole('button', { name: 'Export backup JSON' }));

    await waitFor(() => {
      expect(within(backupSection).getByRole('status')).toHaveTextContent(/Exported backup \(schema v1\)/);
    });
    expect(capturedBlobs).toHaveLength(1);
    const exportedText = await capturedBlobs[0]!.text();
    const exportedBundle = JSON.parse(exportedText) as BackupBundle;
    expect(exportedBundle.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(exportedBundle.placementRuns[0]?.id).toBe('run-ui-1');
    expect(exportedBundle.wordProgress[0]?.lexemeId).toBe('equanimity__noun');
    expect(exportedBundle.studySessions[0]?.id).toBe('sess-ui-1');
    expect(exportedBundle.reviewEvents[0]?.id).toBe('evt-ui-1');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-backup-url');

    const fileInput = screen.getByLabelText('Import backup JSON') as HTMLInputElement;

    // 1. Corrupted JSON -> inline error banner & counts unchanged
    fireEvent.change(fileInput, {
      target: { files: [makeJsonFile('corrupted.json', '{not-valid-json')] },
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Malformed JSON/i);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(/Existing data was not changed/i);
    expect(screen.getByTestId('backup-count-word-progress')).toHaveTextContent('1');
    expect(screen.getByTestId('backup-count-review-events')).toHaveTextContent('1');
    expect(fileInput.value).toBe('');

    const preserved = await adapter.getWordProgress('equanimity__noun');
    expect(preserved.ok).toBe(true);
    if (preserved.ok) expect(preserved.value?.lexemeId).toBe('equanimity__noun');

    // 2. Wrong schema version -> inline error banner & counts unchanged
    fireEvent.change(fileInput, {
      target: {
        files: [
          makeJsonFile(
            'wrong-version.json',
            JSON.stringify({ ...exportedBundle, schemaVersion: 99 }),
          ),
        ],
      },
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Unsupported backup schemaVersion 99/i);
    });
    expect(screen.getByTestId('backup-count-placement-runs')).toHaveTextContent('1');

    // 3. Valid backup file -> replaces records and updates UI counts + success status
    const validReplacement: BackupBundle = {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: '2026-12-30T15:00:00.000Z',
      placementRuns: [],
      wordProgress: [
        {
          lexemeId: 'sagacious__adj',
          stage: 'introducing',
          tierId: 'tier-08',
          correctCount: 0,
          incorrectCount: 0,
          recognitionPassCount: 0,
          recallPassCount: 0,
          srsReviewPassCount: 0,
          skipKnownCount: 0,
          flaggedKnown: false,
          flaggedStruggled: false,
          updatedAt: '2026-12-30T15:00:00.000Z',
        },
        {
          lexemeId: 'tenacious__adj',
          stage: 'mastered',
          tierId: 'tier-06',
          correctCount: 4,
          incorrectCount: 0,
          recognitionPassCount: 1,
          recallPassCount: 1,
          srsReviewPassCount: 2,
          skipKnownCount: 0,
          flaggedKnown: false,
          flaggedStruggled: false,
          updatedAt: '2026-12-30T15:00:00.000Z',
        },
      ],
      studySessions: [],
      reviewEvents: [],
    };

    fireEvent.change(fileInput, {
      target: {
        files: [makeJsonFile('valid-backup.json', JSON.stringify(validReplacement))],
      },
    });

    await waitFor(() => {
      expect(within(backupSection).getByRole('status')).toHaveTextContent(/Imported backup \(schema v1\)/);
      expect(screen.getByTestId('backup-count-placement-runs')).toHaveTextContent('0');
      expect(screen.getByTestId('backup-count-word-progress')).toHaveTextContent('2');
      expect(screen.getByTestId('backup-count-study-sessions')).toHaveTextContent('0');
      expect(screen.getByTestId('backup-count-review-events')).toHaveTextContent('0');
    });

    const oldRemoved = await adapter.getWordProgress('equanimity__noun');
    expect(oldRemoved).toEqual({ ok: true, value: undefined });

    const newWord = await adapter.getWordProgress('tenacious__adj');
    expect(newWord.ok).toBe(true);
    if (newWord.ok) expect(newWord.value?.stage).toBe('mastered');

    expect(localStorageGetSpy).not.toHaveBeenCalled();
    expect(localStorageSetSpy).not.toHaveBeenCalled();
  });
});
