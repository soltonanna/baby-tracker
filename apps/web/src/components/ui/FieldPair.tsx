import type { ReactNode } from 'react';

/**
 * Two short `TextField`s side by side, or stacked where a phone is too narrow
 * for both. Every direct child must be a `TextField`; see `field-pair` in
 * `styles/index.css`.
 *
 * The outer element is there for the spacing: `field-pair` has a negative
 * bottom margin of its own, which must not replace the one a form's `space-y`
 * puts on its children.
 */
export function FieldPair({ children }: { children: ReactNode }) {
  return (
    <div>
      <div className="field-pair">{children}</div>
    </div>
  );
}
