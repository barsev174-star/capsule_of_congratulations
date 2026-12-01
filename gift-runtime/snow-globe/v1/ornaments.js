import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { snowLevel, treeHeight } from './sculpture.js';
import { baubleGlass } from './bauble-glass.js';

const tau = Math.PI * 2;
const yAxis = new THREE.Vector3(0, 1, 0);
const v = (x, y, z = 0) => new THREE.Vector3(x, y, z);
const standard = (color, roughness = .5, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const snow = standard(0xdaedfc, .66);
const gold = standard(0xd4a458, .25, .74);
const brassShadow = standard(0x9a632e, .43, .66);
const silver = standard(0xd8eefb, .23, .50);
const viridian = standard(0x176654, .47, .16);
const wood = standard(0x77462e, .66);
const woodGrain = standard(0x573521, .74);
const indigo = standard(0x1e435c, .41, .21);
const red = standard(0xb82b47, .34, .16);
const ivory = standard(0xffdf98, .42, .12);

function part(geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  return object;
}
const box = (m, w, h, d, x = 0, y = 0, z = 0) => part(new THREE.BoxGeometry(w, h, d), m, x, y, z);
const ball = (m, r, x = 0, y = 0, z = 0) => part(new THREE.SphereGeometry(r, 12, 8), m, x, y, z);
function rod(material, from, to, width, taper = 1, sides = 6) {
  const axis = to.clone().sub(from);
  const mesh = part(new THREE.CylinderGeometry(width * taper, width, axis.length(), sides), material);
  mesh.position.copy(from).lerp(to, .5);
  mesh.quaternion.setFromUnitVectors(yAxis, axis.normalize());
  return mesh;
}
function mergeParts(target, parts) {
  const byMaterial = new Map();
  for (const mesh of parts) {
    mesh.updateMatrix();
    mesh.geometry.applyMatrix4(mesh.matrix);
    const geometries = byMaterial.get(mesh.material) ?? [];
    geometries.push(mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry);
    byMaterial.set(mesh.material, geometries);
  }
  for (const [material, geometries] of byMaterial) target.add(part(mergeGeometries(geometries), material));
}

function beveled(points, material, depth, bevel) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  shape.closePath();
  return part(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true,
    bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 10 }), material, 0, 0, -depth / 2);
}

function starOutline(radius, inner, points) {
  return Array.from({ length: points * 2 }, (_, i) => {
    const a = Math.PI / 2 + i * Math.PI / points, r = i % 2 ? inner : radius;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
}

function facetedStar(radius, inner, thickness, points, face, edge) {
  const geometry = new THREE.BufferGeometry();
  const outline = starOutline(radius, inner, points);
  const positions = [];
  for (const sign of [1, -1]) {
    for (let i = 0; i < outline.length; i++) {
      const [x, y] = outline[i];
      const [u, w] = outline[(i + 1) % outline.length];
      const a = [0, 0, thickness * sign], b = [x, y, 0], c = [u, w, 0];
      const start = positions.length / 3;
      positions.push(...a, ...(sign > 0 ? b : c), ...(sign > 0 ? c : b));
      geometry.addGroup(start, 3, i % 2);
    }
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const separated = geometry.groups.reduce((lists, { start, count, materialIndex }) => {
    lists[materialIndex].push(...positions.slice(start * 3, (start + count) * 3));
    return lists;
  }, [[], []]);
  geometry.clearGroups();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(separated.flat(), 3));
  geometry.addGroup(0, separated[0].length / 3, 0);
  geometry.addGroup(separated[0].length / 3, separated[1].length / 3, 1);
  geometry.computeVertexNormals();
  return part(geometry, [face, edge]);
}

function cottage(light) {
  const pieces = [box(wood, .077, .047, .051, 0, -.009), box(wood, .012, .037, .014, -.020, .034, -.015),
    beveled([[-.0375, .014], [0, .039], [.0375, .014]], wood, .050, .0006),
    box(ivory, .075, .006, .057, 0, -.036)];
  for (const y of [-.026, -.015, -.005, .006, .013]) {
    pieces.push(box(woodGrain, .076, .0009, .0008, 0, y, .0256),
      box(woodGrain, .0008, .0009, .047, .0387, y, 0));
  }
  pieces.push(rod(ivory, v(0, .022, .025), v(0, .022, .028), .0044),
    rod(light, v(0, .022, .028), v(0, .022, .029), .0032));
  for (const side of [-1, 1]) {
    const roof = box(indigo, .057, .008, .065, side * .023, .029);
    roof.rotation.z = -side * .58;
    pieces.push(roof);
    const icing = box(snow, .057, .006, .067, side * .023, .034);
    icing.rotation.z = roof.rotation.z;
    pieces.push(icing);
    const x = side * .022;
    pieces.push(box(ivory, .019, .022, .004, x, -.005, .027), box(light, .014, .017, .004, x, -.005, .030),
      box(wood, .002, .017, .004, x, -.005, .033), box(wood, .016, .002, .004, x, -.004, .033));
  }
  pieces.push(box(indigo, .014, .025, .006, 0, -.016, .031), ball(gold, .002, .004, -.018, .035));
  const bank = ball(snow, .043, 0, -.044);
  bank.scale.set(1.13, .26, .76);
  pieces.push(bank);
  return pieces;
}

function cutCrystal(from, to, width, depth, material) {
  const direction = to.clone().sub(from);
  const length = direction.length();
  const crossSection = [[0,0],[width*.68,length*.13],[width,length*.48],[width*.48,length*.82],
    [0,length],[-width*.48,length*.82],[-width,length*.48],[-width*.68,length*.13]];
  const crystal = beveled(crossSection, material, depth, width*.15);
  crystal.position.add(from);
  crystal.quaternion.setFromUnitVectors(yAxis,direction.normalize());
  return crystal;
}

function flake(light) {
  const crystal = new THREE.MeshPhysicalMaterial({ color:0x89cbea, metalness:.19,
    roughness:.12, clearcoat:1, clearcoatRoughness:.078, iridescence:.39, iridescenceIOR:1.36 });
  const ridge = standard(0xe4f4ff,.23,.34);
  const heart = part(new THREE.IcosahedronGeometry(.016,1),light,0,0,.008);
  heart.scale.z=.76;
  const pieces = [heart];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI/2 + i * tau / 6, axis = v(Math.cos(a), Math.sin(a)), side = v(-axis.y, axis.x);
    const at = (distance,offset=0,z=0) => axis.clone().multiplyScalar(distance).addScaledVector(side,offset).setZ(z);
    pieces.push(cutCrystal(at(.011),at(.062),.0059,.0095,crystal),
      cutCrystal(at(.019,0,.004),at(.057,0,.004),.0018,.0025,ridge));
    for (const [r,offset,length] of [[.024,.015,.010],[.040,.013,.014]]) {
      for (const sign of [-1, 1]) {
        pieces.push(cutCrystal(at(r),at(r+length,offset*sign),.0036,.0058, i%2 ? crystal : light));
      }
    }
    const accent = part(new THREE.OctahedronGeometry(.0042), ridge);
    accent.position.copy(at(.022,.009,.009));
    accent.scale.z=.61;
    pieces.push(accent);
  }
  return pieces;
}

function pinecone(light) {
  const positions = [], colors = [], indices = [];
  const dark = new THREE.Color(0x6f4222), bright = new THREE.Color(0xf0bc58), tint = new THREE.Color();
  const scaleMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: .43, metalness: .57, emissive: 0xa45f15, side: THREE.DoubleSide,
  });
  const belt = t => .045 * (.30 + .70 * Math.sin(Math.PI * t) ** .74) * (1 - .51 * t * t);
  const length = .129, bottom = -.071;
  for (let j = 0; j < 64; j++) {
    const t = .032 + .935 * j / 63;
    const angle = j * 2.39996323 + .035 * Math.sin(j * 4.6);
    const radius = belt(t), width = radius * (.38 + .074 * Math.sin(j * 3.1));
    const height = length * (.195 - .115 * t), offset = positions.length / 3;
    for (let row = 0; row <= 5; row++) {
      const u = row / 5;
      for (let column = 0; column <= 6; column++) {
        const k = column / 3 - 1;
        const tip = u ** 2.8 * Math.abs(k) ** 1.8;
        const curl = Math.sin(u * Math.PI * .75);
        const ridge = Math.exp(-((u - .78) ** 2 * 65 + k * k * 7));
        const r = radius * (.75 + curl * .35 - .17 * Math.abs(k) * Math.sin(Math.PI * u) + .095 * ridge);
        const side = width * k * (.49 + .58 * Math.sin(Math.PI * u * .86));
        positions.push(Math.sin(angle) * r + Math.cos(angle) * side,
          bottom + length * t + height * (u - .29 * tip), Math.cos(angle) * r - Math.sin(angle) * side);
        const grain = .05 * Math.cos(k * 13 + j * 3.41) + .035 * Math.sin(k * 19 + u * 12);
        tint.copy(dark).lerp(bright, THREE.MathUtils.clamp(.18 + .62 * u + .144 * ridge + grain + .11 * Math.sin(j * 4.1), 0, 1));
        colors.push(tint.r, tint.g, tint.b);
        if (row && column) {
          const index = offset + row * 7 + column;
          indices.push(index - 8, index - 1, index - 7, index - 7, index - 1, index);
        }
      }
    }
  }
  const scales = new THREE.BufferGeometry();
  scales.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  scales.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  scales.setIndex(indices);
  scales.computeVertexNormals();
  scales.rotateZ(-.22);
  const core = new THREE.LatheGeometry(Array.from({ length: 22 }, (_, i) => {
    const t = i / 21;
    return new THREE.Vector2(i === 0 || i === 21 ? 0 : belt(t) * .76, bottom + length * t);
  }), 21);
  core.rotateZ(-.22);
  const support = part(core, brassShadow);
  const neck = rod(light, v(-.011, -.071, 0), v(-.018, -.050, 0), .008, .67, 8);
  return { pieces: [support, neck], surface: part(scales, scaleMaterial) };
}

function crescent(light) {
  const shape = new THREE.Shape();
  shape.moveTo(.030, .048);
  shape.bezierCurveTo(-.007,.061,-.052,.036,-.052,.002);
  shape.bezierCurveTo(-.055,-.035,-.017,-.066,.038,-.041);
  shape.bezierCurveTo(.003,-.048,-.029,-.027,-.031,.002);
  shape.bezierCurveTo(-.032,.026,-.009,.043,.030,.048);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth:.007, bevelEnabled:true,
    bevelThickness:.0014, bevelSize:.00115, bevelSegments:3, curveSegments:24 });
  const moon = part(geometry, light,0,0,-.0035);
  moon.rotation.set(-.08,-.16,-.16);
  const glints = [[.021,.016,.009,.0105],[.042,-.009,-.002,.006],[.008,-.013,.017,.0045]];
  return [moon, ...glints.map(([x,y,z,r], index) => {
    const star = facetedStar(r,r*.24,r*.46,4,index === 1 ? silver : gold, brassShadow);
    star.position.set(x,y,z);
    star.rotation.z = .21 - index * .31;
    return star;
  })];
}

function aurora(light) {
  const pieces = [];
  for (const [i, shade] of [viridian, light, silver].entries()) {
    const control = Array.from({ length: 9 }, (_, k) => {
      const x = (k - 4) * .012;
      return v(x, Math.sin(k * .83 + i * .35) * .013 + (i - 1) * .009 + x * .35, 
        Math.cos(k * .72 - i * .38) * .013 + (i - 1) * .006);
    });
    pieces.push(part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(control), 22, .0032, 6, false), shade));
  }
  for (const [x, y, z, s] of [[-.028, .025, .012, .004], [.017, .037, .018, .006], [.036, -.015, .033, .004]]) {
    pieces.push(part(new THREE.OctahedronGeometry(s), gold, x, y, z));
  }
  return pieces;
}

function bell(light) {
  const shape=[[.036,-.042],[.046,-.035],[.047,-.029],[.041,-.026],[.031,-.009],[.024,.016],[.022,.028],
    [.017,.038],[.011,.044],[.007,.047],[0,.047],[.018,.031],[.024,.012],[.032,-.021],[.042,-.034],[.036,-.042]];
  const geometry=new THREE.LatheGeometry(shape.map(p=>new THREE.Vector2(...p)),38);
  const bellShell=part(geometry, gold);
  const ring=(r,d,y,mat)=>{const mesh=part(new THREE.TorusGeometry(r,d,8,36),mat,0,y);mesh.rotation.x=Math.PI/2;return mesh;};
  const pieces=[bellShell,ring(.043,.0022,-.032,light),ring(.038,.0022,-.038,brassShadow),ring(.022,.0025,.026,light),
    ring(.039,.0011,-.026,ivory),part(new THREE.TorusGeometry(.009,.0028,7,28),gold,0,.049),
    ball(light,.0088,0,-.047,.005)];
  for(let i=0;i<16;i++){
    const theta=i*tau/16;
    const r=.0345;
    const point=part(new THREE.OctahedronGeometry(.0038),light,r*Math.sin(theta),-.014,r*Math.cos(theta));
    point.scale.y=1.55;
    point.rotation.y=theta;
    pieces.push(point);
  }
  return pieces;
}

const design = [
  { name: 'Полярная звезда', kind: 'star', x: .141, y: .805, color: 0xb88843, back:0x37414a, light: 0xffd27c, anchor:1.12 },
  { name: 'Хрустальная снежинка', kind: 'flake', x: -.249, y: .66, color: 0x406eae, back:0x102a54, light: 0xb9e5ff, anchor:1.03 },
  { name: 'Зимний домик', kind: 'cottage', x: .317, y: .581, color: 0xd59c4f, back:0x2d3640, light: 0xffca69, anchor:1.02 },
  { name: 'Лесной оленёнок', kind: 'fawn', x: -.400, y: .46, color: 0x8f7541, back:0x243c38, light: 0xffb878, anchor:1.02 },
  { name: 'Лунный свет', kind: 'moon', x: .020, y: .401, color: 0x5d61b9, back:0x222040, light: 0xffce83, anchor:1.15 },
  { name: 'Золотая шишка', kind: 'cone', x: .550, y: .266, color: 0x287f82, back:0x1a3c41, light: 0xffc768, anchor:1.01 },
  { name: 'Золотой колокольчик', kind: 'bell', x: -.216, y: .219, color: 0xa84c6e, back:0x44283d, light: 0xffcb77, anchor:1.10 },
];
const ornamentScale = 1.428;
const insert = { cottage, flake, fawn:aurora, bell, moon: crescent };
function newHalo(color, halo, order = 12) {
  const mesh = new THREE.Sprite(new THREE.SpriteMaterial({ color, map: halo, transparent: true,
    blending: THREE.AdditiveBlending, opacity: 0, depthWrite: false, toneMapped: false }));
  mesh.renderOrder = order;
  return mesh;
}
function haloTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d'), grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [t, a] of [[0, .87], [.19, .52], [.42, .21], [.72, .047], [1, 0]]) grad.addColorStop(t, `rgba(255,255,255,${a})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function litSnow(glow) {
  const material = snow.clone();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.snowGlow=glow;
    shader.vertexShader='varying vec2 bankXZ;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n bankXZ = position.xz;');
    shader.fragmentShader='varying vec2 bankXZ; uniform float snowGlow;\n'+shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',`
        #include <emissivemap_fragment>
        vec2 delta = (bankXZ-vec2(.009,.025))*vec2(17.,21.);
        float pool = exp(-dot(delta,delta));
        totalEmissiveRadiance += vec3(.70,.25,.043) * pool * snowGlow;
      `);
  };
  return material;
}

function makeTopper(halo) {
  const group = new THREE.Group();
  group.name = 'crystal-star-topper';
  const front = new THREE.Group(), skeleton = new THREE.Group();
  const bright = new THREE.MeshPhysicalMaterial({color:0xffeba8,emissive:0xffb550,roughness:.21,
    metalness:.23,clearcoat:1,clearcoatRoughness:.073,iridescence:.13,iridescenceIOR:1.37});
  const honey = new THREE.MeshPhysicalMaterial({color:0xd99743,emissive:0xec8f32,roughness:.25,
    metalness:.45,clearcoat:1,clearcoatRoughness:.16});
  const rimMaterial = gold.clone();
  rimMaterial.emissive.set(0xffb64d);
  const outline = beveled(starOutline(.156,.062,5),rimMaterial,.024,.0034);
  const prism = facetedStar(.144,.057,.049,5,bright,honey);
  prism.position.z=.014;
  const spark = part(new THREE.IcosahedronGeometry(.017,1),ivory,0,0,.061);
  spark.scale.z=.60;
  front.add(outline,prism,spark);

  const outer = new THREE.Shape(starOutline(.155,.068,5).map(([x,y])=>new THREE.Vector2(x,y)));
  outer.closePath();
  const inset = new THREE.Path(starOutline(.127,.052,5).reverse().map(([x,y])=>new THREE.Vector2(x,y)));
  inset.closePath();
  outer.holes.push(inset);
  const fretwork = part(new THREE.ExtrudeGeometry(outer,{depth:.024,bevelSize:.0023,bevelThickness:.0024,
    bevelSegments:2,curveSegments:4}),rimMaterial,0,0,-.012);
  const gem = facetedStar(.060,.029,.040,5,bright,honey);
  gem.rotation.z=.21;
  skeleton.add(fretwork,gem);
  const wires = [];
  for (const [x,y] of starOutline(.143,.060,5).filter((_,i)=>i%2===0)) {
    wires.push(rod(brassShadow,v(x*.23,y*.23),v(x,y),.00235,.63,5));
  }
  mergeParts(skeleton,wires);
  front.rotation.set(-.09,-.12,-.044);
  skeleton.rotation.copy(front.rotation);
  const glow = newHalo(0xffa853, halo);
  glow.position.z=.034;
  glow.scale.set(.54,.54,1);
  const spindle = rod(gold,v(0,-.168,-.010),v(0,-.044,-.010),.008,.54);
  const outerGlow = newHalo(0xff9862,halo,10);
  outerGlow.position.set(0,-.06,-.10);
  outerGlow.scale.set(.95,.81,1);
  group.add(front,skeleton,spindle,outerGlow,glow);
  function light(level, economy) {
    bright.emissiveIntensity=.085 + level*1.61;
    honey.emissiveIntensity=.07 + level*.89;
    rimMaterial.emissiveIntensity=.045 + level*.92;
    glow.material.opacity=.14 + .78 * level;
    outerGlow.material.opacity=.35*level;
    outerGlow.visible=level>.18;
    glow.visible=level>.006;
    const size=economy ? .58 : .69;
    glow.scale.set(size,size,1);
    group.userData.glow=level;
  }
  function style(variant) {
    skeleton.visible=variant==='b';
    front.visible=!skeleton.visible;
    group.userData.style=variant;
  }
  style('a');
  return {group,light,style};
}

function makeOrnament(config, index, geometry, halo, cueTexture, edition) {
  const group = new THREE.Group();
  group.scale.setScalar(ornamentScale);
  group.name = config.name;
  group.userData.ornamentId = index + 1;
  group.userData.state = 'decorative';
  group.rotation.y = -.10 + (index % 3 - 1) * .16;
  const finish = edition === 'frost' || (edition !== 'gold' && ['flake','cone'].includes(config.kind)) ? 'frost' : 'gold';
  const twists = [-.29,.13,-.20,.28,-.52,.32,.24];
  const glass = baubleGlass(geometry,config,finish,twists[index], finish === 'frost' ? .67 : .88);
  group.add(glass.front,glass.back);
  const contents = new THREE.Group();
  contents.name='independent-miniature';
  group.add(contents);
  const light = new THREE.MeshStandardMaterial({ color: config.light, emissive: config.light,
    emissiveIntensity: .10, roughness: .34, metalness: .17 });
  let coneSurface;
  if (config.kind === 'star') {
    const gilt = beveled(starOutline(.055,.022,8),gold,.009,.0016);
    const star = facetedStar(.050, .019, .018, 8, light, brassShadow);
    star.position.z=.005;
    star.rotation.z = Math.PI / 16;
    gilt.rotation.z=star.rotation.z;
    const sapphire=part(new THREE.IcosahedronGeometry(.010,1),silver,0,0,.022);
    sapphire.scale.z=.54;
    contents.add(gilt,star,sapphire);
  } else if (config.kind === 'cone') {
    const { pieces, surface } = pinecone(light);
    mergeParts(contents, pieces);
    contents.add(surface);
    coneSurface = surface.material;
  } else {
    mergeParts(contents, insert[config.kind](light));
  }
  contents.scale.setScalar(config.kind==='flake' ? 1.19 : config.kind==='cone' ? 1.05 : config.kind==='moon' ? 1.19 : 1.28);
  const collar = .090;
  const profile = [[.015,-.006],[.020,-.006],[.021,-.003],[.018,-.001],[.016,.007],[.012,.012],[.004,.014],[0,.014]];
  const capParts = [
    part(new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),28),gold,0,collar),
    part(new THREE.TorusGeometry(.010, .00175, 6, 18), gold, 0, collar+.023),
  ];
  for (let i = 0; i < 12; i++) {
    const a = i * tau / 12;
    const x = Math.cos(a), z = Math.sin(a);
    capParts.push(rod(brassShadow,v(.018*x,collar-.001,.018*z),v(.015*x,collar+.008,.015*z),.00105,.66));
    const bead = part(new THREE.OctahedronGeometry(.0019),gold,.049*x,.076,.049*z);
    bead.scale.y=1.42;
    bead.rotation.y=-a;
    capParts.push(bead);
  }
  mergeParts(group, capParts);
  const haloSprite = newHalo(0xffa951, halo);
  haloSprite.position.set(0,-.012,-.038);
  haloSprite.scale.set(.319, .292, 1);
  group.add(haloSprite);
  const hint = newHalo(0xc5e8ff, cueTexture, 15);
  hint.scale.set(.229,.229,1);
  hint.position.z = .021;
  group.add(hint);
  const thread = part(new THREE.CylinderGeometry(.00135, .00135, 1, 6), gold);
  thread.name = 'branch-hanger';
  thread.visible=false;
  return { group, glass, contents, importedMaterials:[], light, halo: haloSprite, hint, thread, config, coneSurface };
}

function ornamentCueTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context=canvas.getContext('2d'), middle=64;
  const ring=context.createRadialGradient(middle,middle,0,middle,middle,middle);
  for (const [position,alpha] of [[0,0],[.69,0],[.755,.09],[.795,.47],[.826,.32],[.89,.105],[.98,0]]) {
    ring.addColorStop(position,`rgba(255,255,255,${alpha})`);
  }
  context.fillStyle=ring;
  context.fillRect(0,0,128,128);
  for (const [x,y,outer,center] of [[102,26,13,3.4],[32,101,9,2.2],[108,73,8,1.9]]) {
    const star=context.createRadialGradient(x,y,0,x,y,outer);
    for (const [edge,alpha] of [[0,1],[.26,.87],[.55,.34],[1,0]]) star.addColorStop(edge,`rgba(255,255,255,${alpha})`);
    context.fillStyle=star;
    context.fillRect(x-outer,y-outer,outer*2,outer*2);
    context.fillStyle='#fff';
    context.beginPath();
    context.moveTo(x,y-center*2);
    context.lineTo(x+center*.54,y-center*.42);
    context.lineTo(x+center,y);
    context.lineTo(x+center*.54,y+center*.42);
    context.lineTo(x,y+center*2);
    context.lineTo(x-center*.54,y+center*.42);
    context.lineTo(x-center,y);
    context.lineTo(x-center*.54,y-center*.42);
    context.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

export function makeDecorations(parent, compact, edition, cue) {
  const halo = haloTexture();
  const cueTexture = ornamentCueTexture();
  const cueWeight = cue === 'soft' ? .73 : cue === 'bold' ? 1.25 : 1;
  const shape = new THREE.SphereGeometry(.091, compact ? 20 : 36, compact ? 14 : 24);
  const ornaments = design.map((config, index) => makeOrnament(config, index, shape, halo, cueTexture, edition));
  for (const { group, thread } of ornaments) parent.add(group, thread);
  const crown = makeTopper(halo);
  const topper=crown.group;
  parent.add(topper);

  const bulbCapacity = compact ? 51 : 62;
  const lens = new THREE.LatheGeometry([[.005,-.010],[.006,-.002],[.008,.002],[.008,.008],
    [.006,.014],[.002,.018],[0,.019]].map(([radius,y])=>new THREE.Vector2(radius,y)),10);
  const bulbs = new THREE.InstancedMesh(lens,
    new THREE.MeshBasicMaterial({ color: 0xffdcaa, toneMapped: false }), bulbCapacity);
  bulbs.count=0;
  bulbs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bulbs.frustumCulled = false;
  const pointBuffer = new THREE.Float32BufferAttribute(new Float32Array(bulbCapacity * 3),3);
  const points = new THREE.BufferGeometry().setAttribute('position',pointBuffer);
  points.setDrawRange(0,0);
  const glows = new THREE.Points(points, new THREE.PointsMaterial({color:0xffa758,size:.076,map:halo,transparent:true,
    depthWrite:false,opacity:.37,blending:THREE.AdditiveBlending,toneMapped:false}));
  const wireGeometry = new THREE.BufferGeometry();
  const wire = new THREE.Line(wireGeometry,new THREE.LineBasicMaterial({color:0x1d3423,transparent:true,opacity:.83}));
  wire.frustumCulled=false;
  const waveFront = {value:0}, fire = {value:.18};
  for (const mat of [bulbs.material,glows.material]) {
    const instanced=mat===bulbs.material;
    mat.onBeforeCompile = shader => {
      shader.uniforms.waveFront=waveFront;
      shader.uniforms.fire=fire;
      shader.vertexShader = 'varying float lightHeight; varying float glassTip;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\n lightHeight = ' + (instanced ? 'instanceMatrix[3].y' : 'position.y') + '; glassTip = position.y;');
      shader.fragmentShader = 'varying float lightHeight; varying float glassTip; uniform float waveFront; uniform float fire;\n' + shader.fragmentShader.replace(
        '#include <color_fragment>',`#include <color_fragment>
        float branch = clamp((2.47-lightHeight)/1.55,0.,1.);
        float distance = branch-(waveFront*1.25-.115);
        float wave = 1.-smoothstep(-.065,.08,distance);
        float leading = exp(-pow(distance/.132,2.0))*step(.01,waveFront)*step(waveFront,.995);
        float charge = clamp(fire+wave*.39+leading*.43,0.,1.18);
        ${instanced ? `
          float wick = smoothstep(-.004,.009,glassTip);
          vec3 low = vec3(.50,.26,.095);
          vec3 med = mix(vec3(.68,.37,.12),vec3(1.,.75,.37),charge);
          vec3 core = mix(med,vec3(1.,.94,.77),wick*charge);
          diffuseColor.rgb = mix(low,core,smoothstep(-.009,.002,glassTip));`
          : 'diffuseColor.a *= .28+.67*charge+.39*leading;'}`);
    };
  }
  glows.frustumCulled = false;
  glows.renderOrder = 10;
  const garland = new THREE.Group();
  garland.name = 'branch-garland';
  garland.add(wire,bulbs,glows);
  parent.add(garland);
  const ray = new THREE.Raycaster(), place = new THREE.Object3D();
  ray.far = 2.8;

  function align(tree, height) {
    tree.updateWorldMatrix(true, true);
    const meshes = [];
    tree.traverse((node) => { if (node.isMesh) meshes.push(node); });
    function front(x, y) {
      ray.set(v(x, y, 1.48), v(0, 0, -1));
      return ray.intersectObjects(meshes, false)[0]?.point;
    }
    const heightScale = height / treeHeight;
    for (const ornament of ornaments) {
      const { group, thread, config } = ornament;
      const y = snowLevel + height * config.y;
      let x = config.x * heightScale;
      const hookY = y + (.092 * config.anchor + .022) * ornamentScale;
      const attachingY = hookY + .019;
      let attaching;
      const ratios = [1, .94, .85, .75, .64, .52];
      for (const offset of [0, .024, -.022, .052, -.043, .078, -.070]) {
        for (const ratio of ratios) {
          const sampleX = config.x * heightScale * ratio;
          const hit = front(sampleX, attachingY + offset);
          if (!hit) continue;
          attaching = hit;
          x = sampleX;
          break;
        }
        if (attaching) break;
      }
      const onBranch = Boolean(attaching);
      attaching ??= v(x, attachingY, .05);
      const branches = [[x, y], [x - .063, y], [x + .063, y], [x, y + .059], [x, y - .057]];
      const frontDepth = Math.max(...branches.map(([sampleX, sampleY]) => front(sampleX, sampleY)?.z ?? -1));
      const z = Math.max(attaching.z + .065, frontDepth + .157);
      group.position.set(x, y, z);
      const hook = v(x, y + .124 * ornamentScale, z);
      const direction = attaching.clone().sub(hook);
      thread.position.copy(hook).lerp(attaching, .5);
      thread.scale.y = direction.length();
      thread.quaternion.setFromUnitVectors(yAxis, direction.normalize());
      thread.visible = onBranch;
    }

    topper.position.set(0, snowLevel + height + .057, .025);
    let count = 0;
    const path = [];
    const steps = bulbCapacity * 3;
    const direction = v(0,0), socketAxis = v(0,0);
    for (let i = 0; i <= steps; i++) {
      const phase = i / steps;
      const theta = -.28 + phase * tau * 3.85 + .085 * Math.sin(phase * 38);
      const y = snowLevel + height * (.185 + .704 * phase) + .024*Math.sin(theta*2.0);
      direction.set(Math.sin(theta),0,Math.cos(theta));
      const rayStart = direction.clone().multiplyScalar(1.16);
      rayStart.y = y;
      ray.set(rayStart,direction.clone().negate());
      const hit = ray.intersectObjects(meshes,false)[0];
      if (!hit || hit.distance > 1.09) continue;
      const anchor = hit.point.addScaledVector(direction,.013);
      path.push(anchor);
      if (i % 3 !== 1 || count >= bulbCapacity || ornaments.some(({group})=>group.position.distanceToSquared(anchor)<.145**2)) continue;
      place.position.copy(anchor).addScaledVector(direction,.013);
      socketAxis.copy(direction).multiplyScalar(.67).add(v(.07,-.68,.04)).normalize();
      place.quaternion.setFromUnitVectors(yAxis,socketAxis);
      place.scale.setScalar(.87+(i%7)*.042);
      place.updateMatrix();
      bulbs.setMatrixAt(count,place.matrix);
      pointBuffer.setXYZ(count,...place.position.clone().addScaledVector(socketAxis,.011).toArray());
      count++;
    }
    wire.geometry.dispose();
    wire.geometry = new THREE.BufferGeometry().setFromPoints(path);
    bulbs.count = count;
    bulbs.instanceMatrix.needsUpdate = true;
    pointBuffer.needsUpdate = true;
    points.setDrawRange(0,count);
  }
  function setState(state, target) {
    if (!['decorative','unread','opened'].includes(state)) return;
    for (const {group} of ornaments) {
      if (!target || group.userData.ornamentId===target) group.userData.state=state;
    }
  }
  function getState(target) {
    if (target) return ornaments[target-1]?.group.userData.state;
    const states=new Set(ornaments.map(({group})=>group.userData.state));
    return states.size===1 ? states.values().next().value : '';
  }
  function lightUp(level, warmth = 1, economy = false, wave = level, read = 0, festive = 0) {
    waveFront.value=wave;
    fire.value=.13 + read*.43 + level*.49;
    for (const item of ornaments) {
      const viewState=item.group.userData.state;
      const awaiting = viewState === 'unread';
      const opened = viewState === 'opened';
      const warmState = opened ? 1 : festive;
      const reached=THREE.MathUtils.smoothstep(wave*1.24-.11,.84-item.config.y,1.01-item.config.y);
      const finalGlow = Math.max(reached, level);
      const base = awaiting ? .14+.10*finalGlow : .085+.085*finalGlow;
      const brightness = THREE.MathUtils.lerp(base,.93+.26*finalGlow,warmState);
      item.light.emissiveIntensity = brightness * 1.06;
      if (item.coneSurface) item.coneSurface.emissiveIntensity = brightness * .46;
      for (const material of item.importedMaterials) {
        if (item.config.kind === 'cottage') material.value = .25 + brightness * 1.03;
        else material.emissiveIntensity = .045 + brightness * .37;
      }
      const uniforms = item.glass.uniforms;
      uniforms.glow.value = brightness;
      uniforms.paintLight.value = (1.04+.26*finalGlow)*warmState;
      uniforms.stateCue.value.x = awaiting ? .92*cueWeight*(1-festive) : 0;
      uniforms.stateCue.value.y = (.98 + .19*finalGlow)*cueWeight*warmState;
      if (item.groundGlow) item.groundGlow.value = THREE.MathUtils.smoothstep(brightness,.22,.95);
      item.halo.material.opacity = (.52 + .30*finalGlow)*cueWeight*(economy?.78:1)*warmState;
      item.halo.visible = warmState>0;
      item.hint.visible = awaiting && festive<1;
    }
    glows.material.opacity = Math.min(1, (.38 + .19*read + .40*level) * warmth);
    glows.material.size = (economy ? .077 : .091) + read*.023 + level*.072;
  }
  function shimmer(seconds, reduced) {
    for (const [index,item] of ornaments.entries()) {
      if (!item.hint.visible) continue;
      const breath = reduced ? .83 : .79 + .19*Math.sin(seconds * 1.79 + index*.79);
      item.glass.uniforms.stateCue.value.z=breath;
      item.hint.material.opacity=Math.min(1.1, (.48 + .52*breath)*cueWeight);
    }
  }
  let activeReveal;
  function reveal(id, time, pulse) {
    const item = id ? ornaments[id - 1] : undefined;
    if (item !== activeReveal && activeReveal) {
      activeReveal.group.rotation.z = 0;
      activeReveal.glass.uniforms.reveal.value.set(0, 0);
    }
    activeReveal = item;
    if (!item) return;
    item.group.rotation.z = .106 * pulse * Math.sin(time * 12.4);
    item.glass.uniforms.reveal.value.set(Math.min(1,time / .71), pulse);
  }
  function useMiniature(kind, model) {
    const item=ornaments.find(({config})=>config.kind===kind);
    if(!item) return;
    const holder=new THREE.Group();
    holder.rotation.y=kind==='cottage'?.43:-.29;
    holder.add(model);
    holder.updateMatrixWorld(true);
    const bounds=new THREE.Box3().setFromObject(holder,true);
    const size=bounds.getSize(v(0,0)), center=bounds.getCenter(v(0,0));
    const largest=Math.max(size.x,size.y,size.z);
    if(!(largest>0)) return;
    const maxSize = kind==='fawn' ? .133 : .148;
    const fit=Math.min(maxSize/largest,.151/Math.hypot(size.x,size.y,size.z)*1.22);
    const mount=new THREE.Group();
    mount.add(holder);
    holder.position.copy(center).negate();
    mount.scale.setScalar(fit);
    mount.position.y=kind==='cottage' ? -.007 : -.051 + size.y * fit * .5;
    const materialSet=new Set();
    model.traverse(node=>{
      if(!node.isMesh)return;
      for(const material of [node.material].flat()) {
        if(!material?.emissive)continue;
        if (kind === 'cottage') {
          const glow = {value:.18};
          material.onBeforeCompile = (shader) => {
            shader.uniforms.windowGlow = glow;
            shader.fragmentShader = 'uniform float windowGlow;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>',`
              #include <emissivemap_fragment>
              vec3 surface = diffuseColor.rgb;
              float amber = smoothstep(.47,.74,surface.r) * smoothstep(.24,.45,surface.g)
                * smoothstep(.29,.47,surface.r-surface.b) * (1.-smoothstep(.22,.46,surface.b));
              totalEmissiveRadiance += vec3(1.0,.57,.19) * amber * windowGlow;
            `);
          };
          materialSet.add(glow);
        } else {
          material.emissive.set(0xffb464);
          material.emissiveMap=material.map;
          materialSet.add(material);
        }
      }
    });
    item.contents.clear();
    item.contents.scale.setScalar(1);
    if (kind==='cottage' || kind==='fawn') {
      let ground = snow;
      if (kind==='cottage') {
        item.groundGlow = {value:0};
        ground = litSnow(item.groundGlow);
      }
      const bank = ball(ground,.061,0,-.057,.005);
      bank.scale.set(kind==='fawn'?.85:1.13,kind==='fawn'?.16:.19,.79);
      const drift = ball(ground,.039,-.022,-.048,.034);
      drift.scale.set(1.02,.17,.57);
      mergeParts(item.contents,[bank,drift]);
    }
    item.contents.add(mount);
    item.importedMaterials=[...materialSet];
  }
  lightUp(0);
  return { ornaments, topper, garland, align, lightUp, useMiniature, setState, getState, shimmer, reveal,
    ready:Promise.all(ornaments.map(({glass})=>glass.ready)),
    setTopper:crown.style, lightTopper:crown.light,
    get bulbs() { return bulbs.count; },
    get intensity() { return fire.value; } };
}
