/** すべてのワークスペースの「メンションと返信」。取りこぼしを確かめるときに、まとめて読み直す */
export const ACTIVITY_KEY = ['activity'] as const

export function activityKey(workspaceId: number) {
  return [...ACTIVITY_KEY, workspaceId] as const
}
