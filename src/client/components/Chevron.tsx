/**
 * The arrows, drawn rather than typed.
 *
 * The bundled fonts are subsetted to the Latin ranges they need, so an arrow
 * glyph would fall through to whatever the device happens to have. A stroked
 * path is two lines of markup and always the same shape.
 */
export function Chevron({ back }: { back: boolean }): React.JSX.Element {
  return (
    <svg className="chevron" viewBox="0 0 12 20" width="12" height="20" aria-hidden="true">
      <path
        d={back ? 'M 9.5 3 L 2.5 10 L 9.5 17' : 'M 2.5 3 L 9.5 10 L 2.5 17'}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
