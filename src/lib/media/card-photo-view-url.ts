export function cardPhotoViewUrl(src: string) {
  return /^\/(?:uploads\/cards|share|gift)\//.test(src) ? src + (src.includes("?") ? "&" : "?") + "view=1" : src;
}
