/** Maximum normalized drag offset for a square crop viewport.
 * imageAspect is naturalWidth / naturalHeight. Bounds are calculated per axis
 * so a portrait/landscape image cannot be dragged far enough to expose blank
 * canvas while its rendered pixels still cover that axis.
 */
export function maxCategoryPhotoOffset(
  zoom: number,
  imageAspect = 1,
  axis: "x" | "y" = "x",
): number {
  const safeZoom = Number.isFinite(zoom) ? Math.min(3, Math.max(0.5, zoom)) : 0.5;
  const safeAspect = Number.isFinite(imageAspect) && imageAspect > 0 ? imageAspect : 1;
  const renderedAxis = axis === "x"
    ? safeZoom * Math.min(1, safeAspect)
    : safeZoom * Math.min(1, 1 / safeAspect);
  return Math.max(0, (renderedAxis - 1) / 2);
}

export function clampCategoryPhotoOffset(
  offset: number,
  zoom: number,
  imageAspect = 1,
  axis: "x" | "y" = "x",
): number {
  const max = maxCategoryPhotoOffset(zoom, imageAspect, axis);
  if (!Number.isFinite(offset) || max === 0) return 0;
  return Math.min(max, Math.max(-max, offset));
}
