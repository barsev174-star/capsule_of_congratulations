import * as THREE from 'three';
import { softShadow } from './sculpture.js';
import { domeCenter, domeRadius } from './glass.js';
import { frameRelief } from './relief.js';
import { inlay } from './finishes.js';
import { FRAME_WIDTH, FRAME_HEIGHT } from './photo-layout.js';

const images = {winter:'assets/stage6-twilight.webp',portrait:'assets/winter-portrait.webp'};

function contour(path, width, height, radius, arch) {
  const x = width / 2, y = height / 2;
  path.moveTo(-x + radius, -y);
  path.lineTo(x - radius, -y);
  path.quadraticCurveTo(x, -y, x, -y + radius);
  path.lineTo(x, y - radius - arch);
  path.quadraticCurveTo(x, y - arch, x - radius, y - arch);
  path.bezierCurveTo(x * .64, y - arch, x * .52, y, 0, y);
  path.bezierCurveTo(-x * .52, y, -x * .64, y - arch, -x + radius, y - arch);
  path.quadraticCurveTo(-x, y - arch, -x, y - radius - arch);
  path.lineTo(-x, -y + radius);
  path.quadraticCurveTo(-x, -y, -x + radius, -y);
  return path;
}

function molding(width, height, border, depth, bevel, material, arch) {
  const shape = contour(new THREE.Shape(), width, height, .076, arch);
  if (border) shape.holes.push(contour(new THREE.Path(), width - border * 2, height - border * 2, .050, arch * .82));
  return new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 8,
  }), material);
}

export function makePhotoFrame(scene, brass) {
  const stand = new THREE.Group();
  stand.name = 'standing-photograph';
  const portrait = new THREE.Group();
  portrait.position.set(0, .909, -.10);
  portrait.rotation.x = -.145;
  stand.add(portrait);
  const lacquer = new THREE.MeshPhysicalMaterial({ color: 0x122841, metalness: .32, roughness: .37,
    clearcoat: .64, clearcoatRoughness: .26 });
  const gilt = brass.clone();
  gilt.color.set(0xc2a475);
  gilt.roughness = .35;
  gilt.metalness = .74;
  const deep = new THREE.MeshStandardMaterial({ color: 0x183237, metalness: .43, roughness: .45 });
  const paper = new THREE.MeshStandardMaterial({ color: 0xafad9b, roughness: .96 });
  const backing = molding(1.264, 1.81, 0, .052, .014, deep, .111);
  backing.position.z = -.069;
  portrait.add(backing);

  const entries = [
    [1.28, 1.84, .088, .074, .017, lacquer, .112, -.015],
    [1.265, 1.825, .018, .008, .006, gilt, .109, .063],
    [1.174, 1.738, .019, .008, .005, deep, .106, .064],
    [1.132, 1.695, .015, .006, .005, gilt, .097, .069],
    [1.113, 1.663, .031, .004, .005, paper, .083, .047],
  ];
  for (const [w, h, edge, thickness, bevel, mat, arch, z] of entries) {
    const profile = molding(w, h, edge, thickness, bevel, mat, arch);
    profile.position.z = z;
    portrait.add(profile);
  }
  const liner = new THREE.Mesh(new THREE.PlaneGeometry(1.106, 1.556), paper);
  liner.position.set(0, -.025, .040);
  portrait.add(liner);
  const imageWidth = FRAME_WIDTH, imageHeight = FRAME_HEIGHT;
  const image = new THREE.Mesh(new THREE.PlaneGeometry(imageWidth, imageHeight),
    new THREE.MeshBasicMaterial({ color: 0xc1d0dc, toneMapped: false }));
  image.position.set(0, -.044, .053);
  image.name = 'replaceable-photo-plane';
  portrait.add(image);
  const innerRule = molding(1.061, 1.463, .008, .002, .0012, gilt, .016);
  innerRule.position.set(0, -.044, .056);
  portrait.add(innerRule);

  const beads = new THREE.InstancedMesh(new THREE.SphereGeometry(.015, 9, 6), gilt, 32);
  const stamp = new THREE.Object3D();
  for (let i = 0; i < beads.count; i++) {
    const side = i < 16 ? 1 : -1;
    stamp.position.set(side * .601, -.773 + i % 16 * .0965, .066);
    stamp.scale.set(.48, .64, .36);
    stamp.updateMatrix();
    beads.setMatrixAt(i, stamp.matrix);
  }
  portrait.add(beads);
  portrait.add(frameRelief(gilt));
  const appliqueMaterial=new THREE.MeshStandardMaterial({ color:0xe0b977,metalness:.47,roughness:.46,
    alphaTest:.45,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2 });
  const applique=new THREE.Mesh(new THREE.PlaneGeometry(.252,.066),appliqueMaterial);
  applique.position.set(0,.756,.086);
  applique.visible=false;
  portrait.add(applique);
  const ready=inlay().then(texture=>{
    appliqueMaterial.map=texture;
    appliqueMaterial.needsUpdate=true;
    applique.visible=true;
  });

  const stay = new THREE.Mesh(new THREE.BoxGeometry(.34, .99, .058), deep);
  const top = new THREE.Vector3(0, .89, -.27);
  const foot = new THREE.Vector3(0, .039, -.65);
  stay.scale.y = top.distanceTo(foot) / .99;
  stay.position.copy(top).lerp(foot, .5);
  stay.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.sub(foot).normalize());
  stand.add(stay);

  stand.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(stand);
  const baseHeight = bounds.max.y - bounds.min.y;
  const shadow = softShadow(1.1, .012, .69);
  shadow.renderOrder = 1;
  scene.add(shadow, stand);

  function setSize(ratio) {
    const factor = ratio * (domeCenter + domeRadius) / baseHeight;
    stand.scale.setScalar(factor);
    stand.position.set(1.48 + .34 * (ratio - 1), -bounds.min.y * factor, -1.43 - .28 * (ratio - 1));
    stand.rotation.y = -.26;
    shadow.position.set(stand.position.x, .013, stand.position.z - .18);
    shadow.scale.set(factor * .91, factor * .67, 1);
  }

  const materials = [lacquer, gilt, deep, paper, image.material,appliqueMaterial];
  function setPresence(value) {
    stand.visible = shadow.visible = value > .005;
    for (const mat of materials) {
      mat.opacity = value;
      if (mat.alphaHash !== (value < 1)) { mat.alphaHash = value < 1; mat.needsUpdate = true; }
    }
    shadow.material.opacity = value * .45;
  }
  let selectedPhoto, activeSource, customTexture;
  const loaded = new Map();
  async function readTexture(source) {
    const texture = await new THREE.TextureLoader().loadAsync(source);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const imageAspect = texture.image.width / texture.image.height;
    const frameAspect = imageWidth / imageHeight;
    texture.repeat.set(Math.min(1,frameAspect/imageAspect),Math.min(1,imageAspect/frameAspect));
    texture.offset.set((1-texture.repeat.x)*.5,(1-texture.repeat.y)*.5);
    return texture;
  }
  async function setPhoto(mode, localSource) {
    const source = localSource || images[mode] || images.winter;
    const request = {};
    selectedPhoto = request;
    if (!localSource && !loaded.has(source)) loaded.set(source, readTexture(source));
    try {
      const texture = await (localSource ? readTexture(source) : loaded.get(source));
      if (selectedPhoto !== request) {
        if (localSource) texture.dispose();
        return false;
      }
      customTexture?.dispose();
      customTexture = localSource ? texture : undefined;
      activeSource = source;
      image.material.map = texture;
      image.material.color.set(0xffffff);
      image.material.needsUpdate = true;
      return true;
    } catch {
      if (!localSource) loaded.delete(source);
      return false;
    }
  }
  function setFinish(mode) {
    const wood=mode==='b';
    lacquer.color.setHex(wood?0x35251e:0x112a43);
    gilt.color.setHex(wood?0xb59463:0xc2a475);
    deep.color.setHex(wood?0x31271e:0x173d45);
  }
  return { stand, image, setPhoto, setSize, setPresence, setFinish, ready,
    get source() { return activeSource; } };
}
