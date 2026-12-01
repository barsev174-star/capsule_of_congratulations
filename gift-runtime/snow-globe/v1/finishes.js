import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const textures = new Map();

export function finishTexture(path) {
  if (!textures.has(path)) {
    const pending = loader.loadAsync('assets/' + path).then(texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 5;
      return texture;
    });
    textures.set(path,pending);
  }
  return textures.get(path);
}

export const inlay = () => finishTexture('stage53-inlay.webp');

export function walnutFinish(material) {
  return finishTexture('lighting-walnut.webp').then(texture => {
    material.map = material.bumpMap = texture;
    material.needsUpdate = true;
  });
}
