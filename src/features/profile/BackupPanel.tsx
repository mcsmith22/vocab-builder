import { type ChangeEvent, useEffect, useId, useRef, useState } from 'react';
import {
  type StorageAdapter,
  createDexieStorageAdapter,
  serializeBackupBundle,
} from '../../storage/index.ts';

interface BackupCounts {
  placementRuns: number;
  wordProgress: number;
  studySessions: number;
  reviewEvents: number;
}

type BackupFeedback =
  | { kind: 'idle' }
  | { kind: 'success'; message: string }
  | { kind: 'error'; message: string };

function downloadJsonFile(fileName: string, json: string) {
  const blob = new Blob([json], { type: 'application/json' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(objectUrl);
  }
}

export function BackupPanel({
  storage,
  onImportSuccess,
}: {
  readonly storage?: StorageAdapter;
  readonly onImportSuccess?: () => void;
}) {
  const headingId = useId();
  const fileInputId = useId();
  const [counts, setCounts] = useState<BackupCounts | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<BackupFeedback>({ kind: 'idle' });
  const adapterRef = useRef<StorageAdapter | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    const ownsAdapter = storage === undefined;
    const activeAdapter = storage ?? createDexieStorageAdapter();
    adapterRef.current = activeAdapter;

    let cancelled = false;

    void activeAdapter.exportBackup().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setCounts({
          placementRuns: result.value.placementRuns.length,
          wordProgress: result.value.wordProgress.length,
          studySessions: result.value.studySessions.length,
          reviewEvents: result.value.reviewEvents.length,
        });
      } else {
        setFeedback({
          kind: 'error',
          message: `Could not read local backup counts: ${result.error.message}`,
        });
      }
    });

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      adapterRef.current = null;
      if (ownsAdapter) {
        void activeAdapter.close();
      }
    };
  }, [storage]);

  const handleExport = async () => {
    const activeAdapter = adapterRef.current;
    if (!activeAdapter) return;

    setBusy(true);
    setFeedback({ kind: 'idle' });
    try {
      const result = await activeAdapter.exportBackup();
      if (!isMountedRef.current) return;

      if (!result.ok) {
        setFeedback({
          kind: 'error',
          message: `Backup export failed: ${result.error.message}`,
        });
        return;
      }

      const bundle = result.value;
      const dateStamp = bundle.exportedAt.slice(0, 10);
      const json = serializeBackupBundle(bundle);
      downloadJsonFile(`vocab-builder-backup-${dateStamp}.json`, json);

      setCounts({
        placementRuns: bundle.placementRuns.length,
        wordProgress: bundle.wordProgress.length,
        studySessions: bundle.studySessions.length,
        reviewEvents: bundle.reviewEvents.length,
      });
      setFeedback({
        kind: 'success',
        message: `Exported backup (schema v${bundle.schemaVersion}): ${bundle.placementRuns.length} placement runs, ${bundle.wordProgress.length} words, ${bundle.studySessions.length} sessions, ${bundle.reviewEvents.length} events.`,
      });
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileInput = event.currentTarget;
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;

    const activeAdapter = adapterRef.current;
    if (!activeAdapter) return;

    setBusy(true);
    setFeedback({ kind: 'idle' });
    try {
      let rawJson: string;
      try {
        rawJson = await file.text();
      } catch (error) {
        if (!isMountedRef.current) return;
        const reason = error instanceof Error ? error.message : String(error);
        setFeedback({
          kind: 'error',
          message: `Could not read backup file: ${reason}. Existing data was not changed.`,
        });
        return;
      }

      const result = await activeAdapter.importBackup(rawJson);
      if (!isMountedRef.current) return;

      if (!result.ok) {
        setFeedback({
          kind: 'error',
          message: `${result.error.message} Existing data was not changed.`,
        });
        return;
      }

      const summary = result.value;
      setCounts({
        placementRuns: summary.placementRunCount,
        wordProgress: summary.wordProgressCount,
        studySessions: summary.studySessionCount,
        reviewEvents: summary.reviewEventCount,
      });
      setFeedback({
        kind: 'success',
        message: `Imported backup (schema v${summary.schemaVersion}): ${summary.placementRunCount} placement runs, ${summary.wordProgressCount} words, ${summary.studySessionCount} sessions, ${summary.reviewEventCount} events.`,
      });
      onImportSuccess?.();
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      style={{
        marginTop: '1.5rem',
        padding: '1rem 1.25rem',
        border: '1px solid var(--border)',
        borderRadius: '0.5rem',
        background: 'var(--surface)',
      }}
    >
      <h2 id={headingId} style={{ marginTop: 0 }}>
        Data &amp; Backup
      </h2>
      <p style={{ marginTop: 0 }}>
        Export all local IndexedDB records as a versioned JSON backup, or import a validated backup
        file to replace local data. Invalid files are rejected without modifying existing records.
      </p>

      {counts !== null && (
        <dl
          aria-label="Local record counts"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(9rem, 1fr))',
            gap: '0.75rem',
            margin: '1rem 0',
          }}
        >
          <div>
            <dt style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Placement runs</dt>
            <dd data-testid="backup-count-placement-runs" style={{ margin: 0, fontWeight: 600 }}>
              {counts.placementRuns}
            </dd>
          </div>
          <div>
            <dt style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Word progress</dt>
            <dd data-testid="backup-count-word-progress" style={{ margin: 0, fontWeight: 600 }}>
              {counts.wordProgress}
            </dd>
          </div>
          <div>
            <dt style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Study sessions</dt>
            <dd data-testid="backup-count-study-sessions" style={{ margin: 0, fontWeight: 600 }}>
              {counts.studySessions}
            </dd>
          </div>
          <div>
            <dt style={{ color: 'var(--muted)', fontSize: '0.85rem' }}>Review events</dt>
            <dd data-testid="backup-count-review-events" style={{ margin: 0, fontWeight: 600 }}>
              {counts.reviewEvents}
            </dd>
          </div>
        </dl>
      )}

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '0.75rem 1.25rem',
          marginTop: '1rem',
        }}
      >
        <button type="button" onClick={() => void handleExport()} disabled={busy}>
          Export backup JSON
        </button>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
          <label htmlFor={fileInputId} style={{ fontSize: '0.9rem', fontWeight: 600 }}>
            Import backup JSON
          </label>
          <input
            id={fileInputId}
            type="file"
            accept=".json,application/json"
            onChange={(event) => void handleImportFile(event)}
            disabled={busy}
          />
        </div>
      </div>

      {feedback.kind === 'error' && (
        <p
          role="alert"
          style={{
            marginTop: '1rem',
            marginBottom: 0,
            padding: '0.75rem',
            border: '1px solid #b91c1c',
            borderRadius: '0.35rem',
          }}
        >
          {feedback.message}
        </p>
      )}

      {feedback.kind === 'success' && (
        <p
          role="status"
          style={{
            marginTop: '1rem',
            marginBottom: 0,
            padding: '0.75rem',
            border: '1px solid var(--accent)',
            borderRadius: '0.35rem',
          }}
        >
          {feedback.message}
        </p>
      )}
    </section>
  );
}
