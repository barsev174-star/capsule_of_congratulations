import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { walnutTable } from './lighting.js';
import { inlay, walnutFinish } from './finishes.js';

export const snowLevel = 0.61;
export const treeHeight = 2.05;
const angle = Math.PI * 2;
export const titleExamples = ['Тихая зима', 'Почему я тебя люблю', 'За что я тебя ценю', 'С Новым годом, любимая!'];
const powderClearance = .870;
export function snowSurfaceY(x, z) {
  const round = Math.sqrt(Math.max(0, 1 - (x * x + z * z) / ((powderClearance + .012) ** 2)));
  const leftBank = .080 * Math.exp(-((x + .55) ** 2 * 12 + (z + .31) ** 2 * 15));
  const rightBank = .073 * Math.exp(-((x - .55) ** 2 * 15 + (z + .26) ** 2 * 14));
  const drift = .028 * Math.exp(-((x - .11) ** 2 * 4 + (z - .62) ** 2 * 63));
  const waves = .019 * Math.sin(x * 16 + z * 10) * Math.sin(z * 14 - x * 5) + .008 * Math.sin(x * 29 - z * 18);
  return .554 + round * (.071 + leftBank + rightBank + drift + waves);
}
const randomStream = (seed) => () => {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
};

function canvasTexture(width, height, draw, density=1) {
  const canvas = document.createElement('canvas');
  canvas.width = width*density;
  canvas.height = height*density;
  const context=canvas.getContext('2d');
  context.scale(density,density);
  draw(context, width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export function softShadow(radius, height, strength) {
  const map = canvasTexture(128, 128, (ctx) => {
    const gradient = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(.40, '#000d');
    gradient.addColorStop(1, '#0000');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 1.69), new THREE.MeshBasicMaterial({
    map, transparent: true, opacity: strength, depthWrite: false,
  }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = height;
  return mesh;
}

function lathe(profile, mat, segments) {
  return new THREE.Mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), segments), mat);
}

function goldRing(radius, height, size, material) {
  const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, size, 9, 80), material);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = height;
  return ring;
}

function makePlaque(anisotropy) {
  let redraw, foliage;
  let selected = titleExamples[0], personalTitle = false;
  let finish = 'a';
  const map = canvasTexture(1440, 360, (ctx, width, height) => {
    redraw = () => {
    ctx.clearRect(0, 0, width, height);
    const gold = ctx.createLinearGradient(0, 0, width, height);
    gold.addColorStop(0, finish==='a' ? '#97703e' : '#a77d4a');
    gold.addColorStop(.19, '#dcc090');
    gold.addColorStop(.42, '#f0dbb3');
    gold.addColorStop(.72, '#e0c39a');
    gold.addColorStop(1, '#ad804a');
    ctx.fillStyle = gold;
    ctx.beginPath();
    ctx.moveTo(36,88);
    ctx.bezierCurveTo(108,83,88,32,181,37);
    ctx.bezierCurveTo(422,41,464,22,width/2,19);
    ctx.bezierCurveTo(width-464,22,width-422,41,width-181,37);
    ctx.bezierCurveTo(width-88,32,width-108,83,width-36,88);
    ctx.bezierCurveTo(width-62,109,width-67,137,width-57,156);
    ctx.quadraticCurveTo(width-36,179,width-57,204);
    ctx.bezierCurveTo(width-67,226,width-62,250,width-36,272);
    ctx.bezierCurveTo(width-118,274,width-86,315,width-174,317);
    ctx.quadraticCurveTo(width/2,353,174,317);
    ctx.bezierCurveTo(86,315,118,274,36,272);
    ctx.bezierCurveTo(62,250,67,226,57,204);
    ctx.quadraticCurveTo(36,179,57,156);
    ctx.bezierCurveTo(67,137,62,109,36,88);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#f4e0af';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.save();
    ctx.clip();
    for(let y=31;y<height-26;y+=4){
      ctx.strokeStyle=y%3?'#50331708':'#fff5d514';
      ctx.lineWidth=.7;
      ctx.beginPath(); ctx.moveTo(40,y); ctx.lineTo(width-40,y); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = '#856437';
    ctx.lineWidth = 2.9;
    ctx.beginPath();
    ctx.roundRect(89, 59, width - 178, height - 118, 77);
    ctx.stroke();
    if (foliage) for (const side of [-1,1]) {
      ctx.save();
      ctx.translate(side<0?190:width-190,184);
      ctx.scale(side*.68,.68);
      ctx.rotate(.54);
      ctx.globalAlpha=.75;
      ctx.drawImage(foliage,-104,-43,208,111);
      ctx.restore();
    }
    ctx.fillStyle = '#271e19';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = [['Тихая зима'],['Почему я','тебя люблю'],['За что я','тебя ценю'],['С Новым годом,','любимая!']];
    let rows = lines[titleExamples.indexOf(selected)] ?? [selected];
    ctx.font = '700 123px "Globe Lora", Georgia, serif';
    const words = selected.split(/\s+/);
    if (rows.length === 1 && words.length > 1 && ctx.measureText(selected).width > width - 410) {
      const breaks = words.slice(1).map((_, index) => [words.slice(0,index+1).join(' '), words.slice(index+1).join(' ')]);
      const longest = pair => Math.max(...pair.map(row => ctx.measureText(row).width));
      rows = breaks.reduce((best,pair) => longest(pair) < longest(best) ? pair : best);
    } else if (personalTitle && words.length === 1 && ctx.measureText(selected).width > width - 410) {
      const letters = Array.from(selected);
      const middle = Math.ceil(letters.length / 2);
      rows = [letters.slice(0,middle).join(''),letters.slice(middle).join('')];
    }
    const preferred = rows.length > 1 ? 106 : 130;
    ctx.font = `700 ${preferred}px 'Globe Lora', Georgia, serif`;
    const measured = Math.max(...rows.map(row=>ctx.measureText(row).width));
    ctx.font = `700 ${preferred*Math.min(1,(width-410)/Math.max(1,measured))}px 'Globe Lora', Georgia, serif`;
    rows.forEach((row, index) => ctx.fillText(row, width / 2, rows.length > 1 ? 126 + 102 * index : 176));
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(width * .462, 274);
    ctx.lineTo(width * .538, 274);
    ctx.stroke();
    };
    redraw();
  },2);
  map.anisotropy = anisotropy;
  const plaque = new THREE.Mesh(new THREE.CylinderGeometry(1.029, 1.029, .253, 80, 1, true, -.667, 1.334),
    new THREE.MeshStandardMaterial({ map, color: 0xffffff, metalness: .20, roughness: .58, alphaTest: .35 }));
  plaque.name = 'changeable-title-plate';
  plaque.position.y = .316;
  const refresh = () => { redraw(); map.needsUpdate=true; };
  return { plaque, title(value, personal = false) { selected=value; personalTitle=personal; refresh(); }, style(value) { finish=value; refresh(); },
    paint(value) { foliage=value; refresh(); } };
}

export function sculpture(scene, compact, anisotropy=8) {
  const shell = new THREE.Group();
  shell.name = 'globe-assembly';
  scene.add(shell);
  const pedestal=new THREE.Group();
  pedestal.name='navy-and-gilt-pedestal';
  shell.add(pedestal);
  const segments = compact ? 64 : 96;
  const brass = new THREE.MeshStandardMaterial({ color: 0xc4a16a, metalness: .81, roughness: .29 });
  const darkerBrass = new THREE.MeshStandardMaterial({ color: 0x776044, metalness: .74, roughness: .41 });
  const enamel = new THREE.MeshPhysicalMaterial({ color: 0x0a1b36, metalness: .22, roughness: .27,
    clearcoat: .75, clearcoatRoughness: .23 });
  const walnut = new THREE.MeshPhysicalMaterial({ color:0x8d7061,roughness:.51,bumpScale:.018,
    specularIntensity:.40,clearcoat:.33,clearcoatRoughness:.34 });
  const profile = [[0, .025], [.89, .025], [1.00, .037], [1.055, .067], [1.068, .092], [1.053, .125],
    [1.022, .144], [1.02, .180], [1.014, .208], [1.015, .412], [1.013, .441], [.987, .463],
    [.962, .479], [.932, .502], [.908, .525], [.895, .556], [.878, .573], [0, .573]];
  const body=lathe(profile, enamel, segments);
  pedestal.add(body);
  const plaqueFace = makePlaque(anisotropy);
  const signature = canvasTexture(672,132,(ctx,w,h) => {
    ctx.font='700 101px "Globe Lora", Georgia, serif';
    ctx.fillStyle='#ead0a0';
    ctx.letterSpacing='3px';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    ctx.fillText('slovesto',w/2,h/2);
  },2);
  signature.anisotropy=anisotropy;
  const makerMark = new THREE.Mesh(new THREE.CylinderGeometry(1.063,1.063,.067,48,1,true,-.31,.62),
    new THREE.MeshBasicMaterial({map:signature,alphaTest:.045,transparent:true,depthWrite:false,toneMapped:false}));
  makerMark.position.y=.143;
  pedestal.add(plaqueFace.plaque, makerMark);
  pedestal.add(goldRing(1.049, .104, .012, brass), goldRing(1.018, .178, .005, darkerBrass),
    goldRing(1.015, .421, .009, brass), goldRing(1.013, .440, .006, darkerBrass), goldRing(.938, .501, .014, brass),
    goldRing(.898, .556, .012, brass), goldRing(1.054, .061, .004, darkerBrass));

  const reliefMaterial=new THREE.MeshStandardMaterial({alphaTest:.28,metalness:.52,roughness:.37,
    polygonOffset:true,polygonOffsetFactor:-1});
  const branches=[.67,-1.34].map((start,index)=>{
    const geo=new THREE.CylinderGeometry(1.020,1.020,.159,28,1,true,start,.67);
    if(index) for(let i=0,uv=geo.attributes.uv;i<uv.count;i++)uv.setX(i,1-uv.getX(i));
    return geo;
  });
  const inlaidBand = new THREE.Mesh(mergeGeometries(branches),reliefMaterial);
  inlaidBand.position.y=.316;
  inlaidBand.visible=false;
  pedestal.add(inlaidBand);
  function setBase(value) {
    const wood=value==='b';
    body.material=wood?walnut:enamel;
    reliefMaterial.color.setHex(wood?0xe1bc83:0xffe7b6);
    plaqueFace.style(value);
  }
  const ready = Promise.all([walnutFinish(walnut),inlay().then(texture=>{
    reliefMaterial.map=texture;
    reliefMaterial.needsUpdate=true;
    inlaidBand.visible=true;
    plaqueFace.paint(texture.image);
  })]);

  const snow = new THREE.Mesh(new THREE.SphereGeometry(1, segments, 20),
    new THREE.MeshStandardMaterial({ color: 0xd8e5ee, roughness: .93 }));
  const warmSnow = { value: 1 };
  const garlandSnow = { value: .33 };
  snow.material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec2 snowFootprint;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n snowFootprint = position.xz;');
    shader.uniforms.warmSnow = warmSnow;
    shader.uniforms.garlandSnow = garlandSnow;
    shader.fragmentShader = `varying vec2 snowFootprint;
      uniform float warmSnow;
      uniform float garlandSnow;
      float floorShade(vec2 center, vec2 scale) {
        vec2 offset = (snowFootprint - center) * scale;
        return exp(-dot(offset, offset));
      }
      float grainAt(vec2 point) {
        return fract(sin(dot(point, vec2(43.51,27.63)))*13758.5453);
      }
      ` + shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
       float shade = .46 * floorShade(vec2(-.055,-.02),vec2(2.5,2.84))
         + .32 * floorShade(vec2(-.63,.397),vec2(4.9,6.6))
         + .38 * floorShade(vec2(-.588,.445),vec2(7.9,10.3))
         + .52 * floorShade(vec2(.558,.449),vec2(9.1,13.))
         + .44 * floorShade(vec2(.044,.653),vec2(5.5,9.3))
         + .36 * floorShade(vec2(.280,.457),vec2(8.3,11.))
         + .32 * floorShade(vec2(-.219,.645),vec2(8.6,12.));
       vec2 crystals = snowFootprint * 128.;
       float antialias = 1. - smoothstep(.50,1.55,max(fwidth(crystals.x),fwidth(crystals.y)));
       float granular = mix(.975, .934 + .10 * grainAt(floor(crystals)), antialias);
       diffuseColor.rgb *= vec3(granular) - min(.64, shade) * vec3(.94,.87,.76);
      `).replace('#include <emissivemap_fragment>', `
       #include <emissivemap_fragment>
       float pool = .7 * floorShade(vec2(.477,.516),vec2(4.35,4.4))
         + .3 * floorShade(vec2(.408,.602),vec2(2.8,5.2));
       float branchGlow = floorShade(vec2(.066,.227),vec2(2.7,3.4));
       float crystalsGlow = smoothstep(.97,1.,grainAt(floor(crystals))) * antialias;
       totalEmissiveRadiance += vec3(.37,.166,.046) * pool * warmSnow;
       totalEmissiveRadiance += vec3(.13,.082,.036) * branchGlow * garlandSnow;
       totalEmissiveRadiance += vec3(.08,.10,.14) * crystalsGlow;`);
  };
  const snowPositions = snow.geometry.attributes.position;
  for (let i = 0; i < snowPositions.count; i++) {
    const x = snowPositions.getX(i), y = snowPositions.getY(i), z = snowPositions.getZ(i);
    const edge = powderClearance + .012 * Math.sin(12 * x + 6 * z) * Math.cos(7 * z - 2 * x);
    const u = x * edge, v = z * edge;
    const drift = .026 * Math.exp(-((u + .34) ** 2 * 22 + (v - .13) ** 2 * 33))
      + .023 * Math.exp(-((u - .68) ** 2 * 37 + (v - .07) ** 2 * 17))
      + .016 * Math.exp(-((u + .18) ** 2 * 21 + (v - .74) ** 2 * 65));
    snowPositions.setXYZ(i, u, y >= 0 ? snowSurfaceY(u, v) - .554 + Math.sqrt(y) * drift : y * .062, v);
  }
  snow.geometry.computeVertexNormals();
  snow.position.y = .554;
  shell.add(snow);

  const { table, reflections, tableSun, tableOak } = walnutTable();
  const tableShadow = softShadow(1.29, .016, .52);
  tableShadow.renderOrder = 1;
  scene.add(table, tableShadow);

  const treeMount = new THREE.Group();
  treeMount.position.y = snowLevel;
  treeMount.name = 'tree-mount';
  const decor = new THREE.Group();
  decor.name = 'independent-tree-decorations';
  shell.add(treeMount, decor);
  return { shell, pedestal, treeMount, decor, brass, table, tableShadow, title:plaqueFace.title,
    setBase, ready, warmSnow, garlandSnow, reflections, tableSun, tableOak };
}

export function temporaryTree() {
  const root = new THREE.Group();
  root.name = 'scaffold-tree';
  const bark = new THREE.Mesh(new THREE.CylinderGeometry(.045, .08, treeHeight, 10),
    new THREE.MeshStandardMaterial({ color: 0x544137, roughness: 1 }));
  bark.position.y = treeHeight / 2;
  root.add(bark);
  const count = 52;
  const clump = new THREE.SphereGeometry(1, 12, 8);
  const greens = new THREE.InstancedMesh(clump, new THREE.MeshStandardMaterial({ color: 0x395741, roughness: .84 }), count);
  const drifts = new THREE.InstancedMesh(clump, new THREE.MeshStandardMaterial({ color: 0xd9e9eb, roughness: .89 }), count);
  const rng = randomStream(17);
  const branch = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const tier = Math.floor(i / 8);
    const a = i * 2.39996;
    const y = .31 + tier * .22 + rng() * .09;
    const length = .62 * (1 - tier / 8) * (.85 + rng() * .2);
    branch.rotation.set(0, a, 0);
    branch.position.set(Math.sin(a) * length * .57, y, Math.cos(a) * length * .57);
    branch.scale.set(length * .37, .128, length * .80);
    branch.updateMatrix();
    greens.setMatrixAt(i, branch.matrix);
    greens.setColorAt(i, new THREE.Color().setHSL(.35 + rng() * .065, .28 + rng() * .15, .32 + rng() * .18));
    branch.position.y += .072;
    branch.scale.multiplyScalar(.83);
    branch.updateMatrix();
    drifts.setMatrixAt(i, branch.matrix);
  }
  const tip = new THREE.Mesh(new THREE.ConeGeometry(.135, .35, 12), greens.material);
  tip.position.y = 1.875;
  root.add(greens, drifts, tip);
  return root;
}

export function testTransparency(shell) {
  const root = new THREE.Group();
  const targets = [];
  const orbGeometry = new THREE.SphereGeometry(.115, 20, 14);
  const positions = [[-.72, 1.28, .50], [.56, 1.57, .60], [.03, .85, .80]];
  positions.forEach(([x, y, z], i) => {
    const sphere = new THREE.Mesh(orbGeometry, new THREE.MeshPhysicalMaterial({ color: [0xaedaff, 0xffd2aa, 0xbbfff1][i],
      transparent: true, opacity: .49, roughness: .14, metalness: .15, depthWrite: false, clearcoat: 1 }));
    sphere.position.set(x, y, z);
    sphere.renderOrder = 5;
    sphere.name = `Тестовая игрушка ${i + 1}`;
    root.add(sphere);
    targets.push(sphere);
  });
  const rng = randomStream(913);
  const vertices = [];
  for (let i = 0; i < 34; i++) {
    const y = .74 + rng() * 2.03;
    const r = Math.sqrt(rng()) * .91 * Math.sqrt(1 - ((y - 1.65) / 1.44) ** 2);
    const a = rng() * angle;
    vertices.push(Math.cos(a) * r, y, Math.sin(a) * r);
  }
  const flake = canvasTexture(32, 32, (ctx) => {
    const fill = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
    fill.addColorStop(0, '#fffffff0');
    fill.addColorStop(.4, '#ffffffaa');
    fill.addColorStop(1, '#ffffff00');
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, 32, 32);
  });
  const snow = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)),
    new THREE.PointsMaterial({ map: flake, size: .052, transparent: true, depthWrite: false, color: 0xdff4ff }));
  snow.renderOrder = 7;
  root.add(snow);
  root.visible = false;
  shell.add(root);
  return { root, targets };
}
