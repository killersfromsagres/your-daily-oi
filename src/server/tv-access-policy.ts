/** Activation is a server-side release decision. Increment generation on EVERY new lock. */
export const TV_ACCESS_POLICY: { active: boolean; generation: number } = {
  active: false,
  generation: 0,
};
