export const FRAME_WIDTH = 1.043;
export const FRAME_HEIGHT = 1.443;
export const FRAME_ASPECT = FRAME_WIDTH / FRAME_HEIGHT;
export const defaultCrop = () => ({mode:'fill', rotation:0, scale:1, x:0, y:0});
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function photoLayout(image, width, height, crop) {
  const swapped = crop.rotation % 2;
  const imageWidth = swapped ? image.height : image.width;
  const imageHeight = swapped ? image.width : image.height;
  const whole = crop.mode === 'whole';
  const base = (whole ? Math.min : Math.max)(width / imageWidth, height / imageHeight);
  const scale = base * (whole ? 1 : crop.scale);
  const x = Math.max(0, (imageWidth * scale - width) / 2);
  const y = Math.max(0, (imageHeight * scale - height) / 2);
  return {scale, x, y, dx:x * crop.x, dy:y * crop.y};
}

export function changeCrop(image, width, height, crop, scale, from, to) {
  if (crop.mode !== 'fill') return crop;
  const before = photoLayout(image, width, height, crop);
  const next = {...crop, scale:clamp(scale, 1, 3.5)};
  const after = photoLayout(image, width, height, next);
  const ratio = after.scale / before.scale;
  const x = to.x - (from.x - before.dx) * ratio;
  const y = to.y - (from.y - before.dy) * ratio;
  next.x = after.x > .01 ? clamp(x / after.x, -1, 1) : 0;
  next.y = after.y > .01 ? clamp(y / after.y, -1, 1) : 0;
  return next;
}

export function paintPhoto(canvas, image, crop, aperture = 1) {
  const {width, height} = canvas;
  const ctx = canvas.getContext('2d');
  const frameWidth = width * aperture, frameHeight = height * aperture;
  const {scale, dx, dy} = photoLayout(image, frameWidth, frameHeight, crop);
  ctx.fillStyle = '#e5e6e4';
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2 + dx, height / 2 + dy);
  ctx.rotate(crop.rotation * Math.PI / 2);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, -image.width * scale / 2, -image.height * scale / 2,
    image.width * scale, image.height * scale);
  ctx.restore();
  if (aperture < 1) {
    const x = (width - frameWidth) / 2, y = (height - frameHeight) / 2;
    ctx.fillStyle = '#18202bd0';
    ctx.fillRect(0, 0, width, y);
    ctx.fillRect(0, height - y, width, y);
    ctx.fillRect(0, y, x, frameHeight);
    ctx.fillRect(width - x, y, x, frameHeight);
    ctx.strokeStyle = '#f7f8fa';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, frameWidth, frameHeight);
  }
}

function encodePhoto(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Не удалось подготовить изображение.'));
  }, 'image/webp', .88));
}

export async function openPhotoBitmap(blob) {
  try {
    return await createImageBitmap(blob, {imageOrientation:'from-image'});
  } catch {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.src = url;
    try { await image.decode(); return image; }
    finally { URL.revokeObjectURL(url); }
  }
}

export async function optimizePhoto(file) {
  const heic = /\.(?:heic|heif)$/i.test(file.name) || /image\/(?:heic|heif)/i.test(file.type);
  if (!heic && !/\.(?:jpg|jpeg|png|webp)$/i.test(file.name) && !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    throw new Error('Выберите фотографию в формате JPG, PNG или WebP.');
  }
  if (file.size > 25 * 1024 ** 2) throw new Error('Фото больше 25 МБ. Уменьшите файл и попробуйте снова.');
  let source;
  try { source = await openPhotoBitmap(file); }
  catch {
    throw new Error(heic ? 'Этот браузер не открывает HEIC. Сохраните фото как JPG и попробуйте снова.' :
      'Не удалось открыть фото. Попробуйте другой файл.');
  }
  try {
    const canvas = document.createElement('canvas');
    const ratio = Math.min(1, 1920 / Math.max(source.width, source.height));
    canvas.width = Math.max(1, Math.round(source.width * ratio));
    canvas.height = Math.max(1, Math.round(source.height * ratio));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#e5e6e4';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return await encodePhoto(canvas);
  } finally { source.close?.(); }
}

export function framePhoto(image, crop) {
  const canvas = document.createElement('canvas');
  const maxWidth = 768;
  const {scale} = photoLayout(image, maxWidth, Math.round(maxWidth / FRAME_ASPECT), crop);
  canvas.width = Math.max(1, Math.floor(maxWidth / Math.max(1, scale)));
  canvas.height = Math.round(canvas.width / FRAME_ASPECT);
  paintPhoto(canvas, image, crop);
  return encodePhoto(canvas);
}

export function fullPhoto(image, rotation, original) {
  if (!rotation) return original;
  const canvas = document.createElement('canvas');
  canvas.width = rotation % 2 ? image.height : image.width;
  canvas.height = rotation % 2 ? image.width : image.height;
  paintPhoto(canvas, image, {...defaultCrop(), mode:'whole', rotation});
  return encodePhoto(canvas);
}
