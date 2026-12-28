// Pure, fail-closed planner for category-image orphan cleanup.
// This module deliberately performs no Object Storage reads or deletes.
const BUCKET = "smh-category-images";
const CATEGORY_KEY = new RegExp("^categories/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(?:jpg|png|webp)$", "i");
export const CATEGORY_IMAGE_CLEANUP_MIN_GRACE_MS = 24 * 60 * 60 * 1000;
export const CATEGORY_IMAGE_CLEANUP_DEFAULT_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

function storageObjectKey(value, endpoint) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value);
    const base = new URL(endpoint);
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/"
      || url.origin !== base.origin || url.username || url.password || url.search || url.hash) return null;
    const prefix = `/${BUCKET}/`;
    if (!url.pathname.startsWith(prefix)) return null;
    const rawKey = url.pathname.slice(prefix.length);
    const key = decodeURIComponent(rawKey);
    // Object keys are restricted to ASCII UUID paths; reject encoded separators,
    // dot-segment tricks, and alternate encodings instead of canonicalizing them.
    if (rawKey !== key) return null;
    return CATEGORY_KEY.test(key) ? key : null;
  } catch {
    return null;
  }
}

/**
 * Return only old, valid category objects with no current DB photo_url reference.
 * Callers must re-check DB references immediately before any deletion. Never
 * delete directly from this plan without a second, transactionally fresh check.
 */
export function planOrphanCategoryImages({ objects, referencedPhotoUrls, endpoint, now = new Date(), graceMs = CATEGORY_IMAGE_CLEANUP_DEFAULT_GRACE_MS }) {
  if (!Array.isArray(objects) || !(referencedPhotoUrls instanceof Set)
    || typeof endpoint !== "string" || !endpoint) throw new TypeError("Invalid cleanup planner input");
  if (!Number.isSafeInteger(graceMs) || graceMs < CATEGORY_IMAGE_CLEANUP_MIN_GRACE_MS) {
    throw new RangeError("Cleanup grace period must be at least 24 hours");
  }
  let base;
  try { base = new URL(endpoint); } catch { throw new TypeError("Invalid cleanup storage endpoint"); }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new TypeError("Invalid cleanup storage endpoint");
  }
  const nowMs = now instanceof Date ? now.getTime() : NaN;
  if (!Number.isFinite(nowMs)) throw new TypeError("Invalid cleanup planning time");
  const referencedKeys = new Set();
  for (const photoUrl of referencedPhotoUrls) {
    const key = storageObjectKey(photoUrl, endpoint);
    if (key) referencedKeys.add(key);
  }
  const cutoff = nowMs - graceMs;
  const candidates = [];
  const plannedKeys = new Set();
  for (const object of objects) {
    if (!object || typeof object.key !== "string" || !CATEGORY_KEY.test(object.key)
      || referencedKeys.has(object.key) || plannedKeys.has(object.key)) continue;
    plannedKeys.add(object.key);
    const modifiedMs = Date.parse(object.lastModified);
    if (!Number.isFinite(modifiedMs) || modifiedMs > cutoff) continue;
    candidates.push({ key: object.key, lastModified: new Date(modifiedMs).toISOString(), sizeBytes: Number.isSafeInteger(object.sizeBytes) && object.sizeBytes >= 0 ? object.sizeBytes : null });
  }
  return candidates.sort((a, b) => a.key.localeCompare(b.key));
}
