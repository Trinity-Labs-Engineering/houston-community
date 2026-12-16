export interface PreparedPresetReference {
  songId: string;
  revision: string;
  generation: number;
  slot: number;
  path: string;
}

const CURRENT_JAM_SCENE_PREFIX = 'current-jam-layout';

function stableSceneHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Return the backend scene-bank owner for a Jam layout.
 *
 * Saved songs retain their persistent object identity. An unsaved Current Jam
 * layout has no Song object, so give its stable slot layout a deterministic
 * synthetic identity instead of excluding it from prepared activation.
 */
export function preparedJamSceneOwnerId(
  activeSongId: string | null | undefined,
  layoutSignature: string,
): string {
  const savedSongId = String(activeSongId ?? '').trim();
  return savedSongId || `${CURRENT_JAM_SCENE_PREFIX}:${stableSceneHash(layoutSignature)}`;
}

/**
 * Keep hot-path revisions compact while including the scene owner. The epoch
 * is bumped for same-path preset edits which a slot-layout digest cannot see.
 */
export function preparedJamSceneRevision(
  ownerId: string,
  layoutSignature: string,
  epoch: number,
): string {
  return `${epoch}-${stableSceneHash(JSON.stringify({ ownerId, layoutSignature }))}`;
}
