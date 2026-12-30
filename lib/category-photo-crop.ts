/** Maximum drag offset as a fraction of the crop viewport.
 * At zoom 1 the square crop fills the viewport, so no translation is valid.
 * At zoom 3 the image has 2x extra width/height, allowing one viewport
 * width of total travel (half a viewport in either direction).
 */
export function maxCategoryPhotoOffset(zoom: number): number {
  const safeZoom = Number.isFinite(zoom) ? Math.min(3, Math.max(0.5, zoom)) : 0.5;
  return Math.max(0, (safeZoom - 1) / 2);
}

export function clampCategoryPhotoOffset(offset: number, zoom: number): number {
  const max = maxCategoryPhotoOffset(zoom);
  if (!Number.isFinite(offset) || max === 0) return 0;
  return Math.min(max, Math.max(-max, offset));
}
