/** Ordinary reblocking preserves approved installations. Change generation ONLY
 * for an explicitly authorized emergency reset of all existing approvals. */
export const TV_ACCESS_POLICY: { active: boolean; generation: number; requireFirstInstallation: boolean } = {
  // Do not force a lock before the private server secrets are installed.
  active: false,
  generation: 0,
  // Enrollment starts automatically as soon as server PIN and signing secret exist.
  requireFirstInstallation: true,
};
