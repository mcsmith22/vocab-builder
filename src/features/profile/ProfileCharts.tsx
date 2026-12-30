import type { ProfileTierProgressSummary } from '../../domain/profile.ts';
import type { AccuracyBreakdown, RetentionBucket, TierStatus } from '../../domain/types.ts';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function formatPercent(ratio: number): string {
  return `${Math.round(clamp01(ratio) * 100)}%`;
}

function formatTierStatus(status: TierStatus): string {
  switch (status) {
    case 'skipped_by_placement':
      return 'Skipped by placement';
    case 'completed':
      return 'Completed';
    case 'locked':
      return 'Locked';
    case 'active':
      return 'Active';
  }
}

interface TierStackedBarsProps {
  readonly tiers: readonly ProfileTierProgressSummary[];
}

export function TierStackedBars({ tiers }: TierStackedBarsProps) {
  if (tiers.length === 0) {
    return (
      <p className="profile-empty">
        No tier progress available yet. Start placement or study to populate tier bars.
      </p>
    );
  }

  return (
    <div>
      <ul className="profile-legend" aria-label="Tier progress legend">
        <li className="profile-legend-item">
          <span className="profile-swatch profile-seg-mastered" aria-hidden="true" />
          Mastered
        </li>
        <li className="profile-legend-item">
          <span className="profile-swatch profile-seg-known" aria-hidden="true" />
          Known baseline
        </li>
        <li className="profile-legend-item">
          <span className="profile-swatch profile-seg-learning" aria-hidden="true" />
          Learning
        </li>
        <li className="profile-legend-item">
          <span className="profile-swatch profile-seg-struggled" aria-hidden="true" />
          Struggled
        </li>
        <li className="profile-legend-item">
          <span className="profile-swatch profile-seg-unseen" aria-hidden="true" />
          Unseen
        </li>
      </ul>

      <ul className="profile-tier-list" aria-label="Tier completion bars">
        {tiers.map((tier) => {
          const segmentTotal =
            tier.masteredCount +
            tier.knownBaselineCount +
            tier.learningCount +
            tier.struggledCount +
            tier.unseenCount;
          const denominator = segmentTotal > 0 ? segmentTotal : 1;

          const segments = [
            { key: 'mastered', count: tier.masteredCount, className: 'profile-seg-mastered' },
            {
              key: 'known',
              count: tier.knownBaselineCount,
              className: 'profile-seg-known',
            },
            { key: 'learning', count: tier.learningCount, className: 'profile-seg-learning' },
            { key: 'struggled', count: tier.struggledCount, className: 'profile-seg-struggled' },
            { key: 'unseen', count: tier.unseenCount, className: 'profile-seg-unseen' },
          ];

          const ariaSummary = `${tier.label}: ${tier.knownBaselineCount} known_baseline, ${tier.learningCount} learning, ${tier.masteredCount} mastered, ${tier.struggledCount} struggled, ${tier.unseenCount} unseen out of ${tier.totalWords} words`;

          let offsetX = 0;

          return (
            <li
              key={tier.tierId}
              className="profile-tier-row"
              data-testid={`profile-tier-${tier.tierId}`}
            >
              <div className="profile-tier-head">
                <span className="profile-tier-title">
                  <span>{tier.label}</span>
                  <span className="profile-tier-status">{formatTierStatus(tier.status)}</span>
                </span>
                <span className="profile-tier-total">{tier.totalWords.toLocaleString()} words</span>
              </div>

              <svg
                className="profile-tier-svg"
                viewBox="0 0 100 10"
                preserveAspectRatio="none"
                role="img"
                aria-label={ariaSummary}
              >
                <title>{ariaSummary}</title>
                {segmentTotal > 0 &&
                  segments.map((segment) => {
                    if (segment.count <= 0) return null;
                    const width = (segment.count / denominator) * 100;
                    const x = offsetX;
                    offsetX += width;
                    return (
                      <rect
                        key={segment.key}
                        x={x}
                        y={0}
                        width={width}
                        height={10}
                        className={segment.className}
                      />
                    );
                  })}
              </svg>

              <div className="profile-tier-counts">
                <span>Known baseline: {tier.knownBaselineCount}</span>
                <span>Learning: {tier.learningCount}</span>
                <span>Mastered: {tier.masteredCount}</span>
                <span>Struggled: {tier.struggledCount}</span>
                <span>Unseen: {tier.unseenCount}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface RetentionBucketsProps {
  readonly buckets: readonly RetentionBucket[];
}

export function RetentionBuckets({ buckets }: RetentionBucketsProps) {
  return (
    <div>
      <dl className="profile-retention-grid" aria-label="Retention accuracy by review interval">
        {buckets.map((bucket) => {
          const pct = Math.round(clamp01(bucket.accuracy) * 100);
          return (
            <div
              key={bucket.minIntervalDays}
              className="profile-retention-card"
              data-testid={`profile-retention-${bucket.minIntervalDays}d`}
            >
              <dt>&ge; {bucket.minIntervalDays}d interval</dt>
              {bucket.attempts === 0 ? (
                <>
                  <dd className="profile-empty">No reviews yet</dd>
                  <dd className="profile-stat-detail">0 / 0 attempts</dd>
                </>
              ) : (
                <>
                  <dd className="profile-retention-value">{formatPercent(bucket.accuracy)}</dd>
                  <dd className="profile-stat-detail">
                    {bucket.correct} / {bucket.attempts} correct
                  </dd>
                  <dd>
                    <progress
                      className="profile-progress"
                      max={100}
                      value={pct}
                      aria-label={`Retention at ${bucket.minIntervalDays} days or longer`}
                    >
                      {pct}%
                    </progress>
                  </dd>
                </>
              )}
            </div>
          );
        })}
      </dl>
      <p className="profile-section-caption">
        OKR-3 targets: &ge; 70% at 7d+ (passable), &ge; 82% at 14d+ (good), &ge; 90% at 30d+
        (excellent).
      </p>
    </div>
  );
}

interface AccuracyBreakdownListProps {
  readonly items: readonly AccuracyBreakdown[];
  readonly emptyText: string;
  readonly ariaLabel: string;
  readonly testIdPrefix: string;
  readonly labelMap?: ReadonlyMap<string, string>;
  readonly uncategorizedCount?: number;
  readonly uncategorizedLabel?: string;
  readonly uncategorizedTestId?: string;
}

export function AccuracyBreakdownList({
  items,
  emptyText,
  ariaLabel,
  testIdPrefix,
  labelMap,
  uncategorizedCount,
  uncategorizedLabel,
  uncategorizedTestId,
}: AccuracyBreakdownListProps) {
  return (
    <div>
      {items.length === 0 ? (
        <p className="profile-empty">{emptyText}</p>
      ) : (
        <ul className="profile-bar-list" aria-label={ariaLabel}>
          {items.map((item) => {
            const label = labelMap?.get(item.key) ?? item.key;
            const pct = Math.round(clamp01(item.accuracy) * 100);
            return (
              <li
                key={item.key}
                className="profile-bar-item"
                data-testid={`${testIdPrefix}-${item.key}`}
              >
                <div className="profile-bar-header">
                  <span className="profile-bar-label">{label}</span>
                  <span className="profile-bar-metric">
                    {formatPercent(item.accuracy)} ({item.correct}/{item.attempts})
                  </span>
                </div>
                <progress
                  className="profile-progress"
                  max={100}
                  value={pct}
                  aria-label={`${label} accuracy`}
                >
                  {pct}%
                </progress>
              </li>
            );
          })}
        </ul>
      )}

      {uncategorizedCount !== undefined && uncategorizedLabel !== undefined && (
        <p className="profile-uncategorized" data-testid={uncategorizedTestId}>
          Uncategorized ({uncategorizedLabel}): <strong>{uncategorizedCount}</strong> graded{' '}
          {uncategorizedCount === 1 ? 'review' : 'reviews'} excluded from ranked bars.
        </p>
      )}
    </div>
  );
}
