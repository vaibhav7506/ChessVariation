import type { Ruleset } from '../types.js';

/**
 * Standard chess ruleset. Overrides NO hooks — all behavior comes from the
 * core engine baseline.
 */
export const standardRuleset: Ruleset = {
  id: 'standard',
  name: 'Standard',
  defaultVariantState: undefined,
  defaultPublicVariantState: undefined,
};
