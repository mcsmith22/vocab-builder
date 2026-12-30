import type { PlacementBandConfidence } from '../../domain/types.ts';
import { formatPercent, formatTierLabel } from './adapter.ts';

interface BandConfidenceChartProps {
  readonly bandConfidences: readonly PlacementBandConfidence[];
  readonly startingTierId: string;
}

const SVG_WIDTH = 520;
const SVG_HEIGHT = 128;
const PAD_LEFT = 28;
const PAD_RIGHT = 16;
const PAD_TOP = 14;
const PAD_BOTTOM = 24;

export function BandConfidenceChart({
  bandConfidences,
  startingTierId,
}: BandConfidenceChartProps) {
  if (bandConfidences.length === 0) {
    return null;
  }

  const plotWidth = SVG_WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotHeight = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const stepX = bandConfidences.length > 1 ? plotWidth / (bandConfidences.length - 1) : 0;

  const points = bandConfidences.map((band, index) => {
    const x =
      bandConfidences.length > 1
        ? PAD_LEFT + index * stepX
        : PAD_LEFT + plotWidth / 2;
    const clampedRatio = Math.min(1, Math.max(0, band.knownRatio));
    const y = PAD_TOP + (1 - clampedRatio) * plotHeight;
    return { x, y, band };
  });

  const polylinePoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return (
    <div className="placement-bands">
      <figure className="placement-curve-figure">
        <svg
          className="placement-curve-svg"
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          role="img"
          aria-label="Estimated knowledge curve across frequency tiers"
        >
          <line
            x1={PAD_LEFT}
            y1={PAD_TOP}
            x2={PAD_LEFT}
            y2={PAD_TOP + plotHeight}
            className="placement-curve-axis"
          />
          <line
            x1={PAD_LEFT}
            y1={PAD_TOP + plotHeight}
            x2={SVG_WIDTH - PAD_RIGHT}
            y2={PAD_TOP + plotHeight}
            className="placement-curve-axis"
          />
          <line
            x1={PAD_LEFT}
            y1={PAD_TOP + plotHeight * 0.3}
            x2={SVG_WIDTH - PAD_RIGHT}
            y2={PAD_TOP + plotHeight * 0.3}
            className="placement-curve-threshold"
          />
          <text x={PAD_LEFT - 4} y={PAD_TOP + 4} textAnchor="end" className="placement-curve-tick">
            100%
          </text>
          <text
            x={PAD_LEFT - 4}
            y={PAD_TOP + plotHeight + 4}
            textAnchor="end"
            className="placement-curve-tick"
          >
            0%
          </text>
          {points.length > 1 && (
            <polyline
              fill="none"
              points={polylinePoints}
              className="placement-curve-line"
            />
          )}
          {points.map(({ x, y, band }) => {
            const isStart = band.tierId === startingTierId;
            return (
              <g key={band.tierId}>
                <circle
                  cx={x}
                  cy={y}
                  r={isStart ? 5 : 3.5}
                  className={isStart ? 'placement-curve-dot is-start' : 'placement-curve-dot'}
                />
                <text
                  x={x}
                  y={SVG_HEIGHT - 6}
                  textAnchor="middle"
                  className="placement-curve-tick"
                >
                  {formatTierLabel(band.tierId).replace('Tier ', 'T')}
                </text>
              </g>
            );
          })}
        </svg>
        <figcaption className="placement-curve-caption">
          Smoothed estimated familiarity by frequency tier (dashed line marks 70% baseline threshold;
          highlighted node marks your starting frontier).
        </figcaption>
      </figure>

      <ul className="placement-band-list" aria-label="Per-tier band confidence breakdown">
        {bandConfidences.map((band) => {
          const isStart = band.tierId === startingTierId;
          const knownPct = Math.round(Math.min(1, Math.max(0, band.knownRatio)) * 100);
          return (
            <li
              key={band.tierId}
              className={isStart ? 'placement-band-row is-start' : 'placement-band-row'}
              data-testid={`band-row-${band.tierId}`}
            >
              <span className="placement-band-label">
                {formatTierLabel(band.tierId)}
                {isStart && <span className="placement-start-badge">Start</span>}
              </span>
              <progress
                className="placement-band-progress"
                max={100}
                value={knownPct}
                aria-label={`${formatTierLabel(band.tierId)} estimated known ratio`}
              >
                {knownPct}%
              </progress>
              <span className="placement-band-metrics">
                {formatPercent(band.knownRatio)} known · {formatPercent(band.confidence)} conf ·{' '}
                {band.sampleCount} {band.sampleCount === 1 ? 'probe' : 'probes'}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
