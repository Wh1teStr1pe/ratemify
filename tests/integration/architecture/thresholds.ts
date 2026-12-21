// Architecture thresholds: ceilings the code stays under. The port limit is the review
// checklist's; the others were set at or above the code's maximum when each check was added.
// Lower one when the code allows, never raise it. A hook rejects a raised or removed threshold.
export const maxPortMembers = 7;
export const maxProductionLines = 150;
export const maxFanOut = 14;
export const maxComplexity = 18;
