import type { MoveClassification } from '@hidden-queen/engine';

export function ClassificationIcon({
  classification,
  size = 14,
}: {
  readonly classification: MoveClassification;
  readonly size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={`class-icon class-icon--${classification}`}
      aria-hidden="true"
    >
      {classification === 'best' && (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path
            d="M4.6 8.2l2.3 2.3 4.5-4.7"
            fill="none"
            stroke="#fff"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {classification === 'good' && (
        <>
          <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="8" cy="8" r="2.6" fill="currentColor" />
        </>
      )}
      {classification === 'inaccuracy' && (
        <>
          <polygon points="8,1.5 14.8,13.5 1.2,13.5" fill="currentColor" />
          <path d="M8 5.8v3.6M8 11.4v.4" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
        </>
      )}
      {classification === 'mistake' && (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <text
            x="8"
            y="11.6"
            textAnchor="middle"
            fill="#fff"
            fontSize="11"
            fontWeight="800"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
          >
            ?
          </text>
        </>
      )}
      {classification === 'blunder' && (
        <>
          <rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="currentColor" />
          <text
            x="8"
            y="11.5"
            textAnchor="middle"
            fill="#fff"
            fontSize="9.5"
            fontWeight="800"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
          >
            ??
          </text>
        </>
      )}
    </svg>
  );
}
