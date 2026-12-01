import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { snowSurfaceY } from './sculpture.js';
import { inlay } from './finishes.js';
import { domeCenter, domeRadius } from './glass.js';

const tau = Math.PI * 2;
const vec = (x, y, z) => new THREE.Vector3(x, y, z);
const up = vec(0, 1, 0);
function material(color, roughness, metalness = 0, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
}
function mesh(geometry, mat, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, mat);
  object.position.set(x, y, z);
  return object;
}
function ellipsoid(mat, x, y, z, a, b, c, segments = 24, grain = 0) {
  const geometry = new THREE.SphereGeometry(1, segments, Math.ceil(segments * .65));
  if (grain) {
    const p = geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i), v = p.getY(i), w = p.getZ(i);
      const d = 1 + grain * (.51 * Math.sin(u * 8.7 + v * 5.1) * Math.sin(w * 7.8 - v * 5.8) + .37 * Math.cos(v * 12.7 + w * 3.4 + u));
      p.setXYZ(i, u * d, v * d, w * d);
    }
    geometry.computeVertexNormals();
  }
  const object = mesh(geometry, mat, x, y, z);
  object.scale.set(a, b, c);
  return object;
}
function lathe(mat, contour, segments, y = 0) {
  return mesh(new THREE.LatheGeometry(contour.map(([r, h]) => new THREE.Vector2(r, h)), segments), mat, 0, y);
}
function tube(mat, points, radius, resolution = 18, sides = 7) {
  return mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p => vec(...p))), resolution, radius, sides), mat);
}
function rod(mat, start, end, radius1, radius2 = radius1, sides = 8) {
  const a = vec(...start), b = vec(...end);
  const axis = b.clone().sub(a);
  const p = mesh(new THREE.CylinderGeometry(radius2, radius1, axis.length(), sides), mat);
  p.position.copy(a).lerp(b, .5);
  p.quaternion.setFromUnitVectors(up, axis.normalize());
  return p;
}
function rounded(mat, x, y, z, width, height, depth, bevel, dense) {
  return mesh(new RoundedBoxGeometry(width, height, depth, dense ? 3 : 1, bevel), mat, x, y, z);
}

function batch(group, parts, dense) {
  if (dense) { group.add(...parts); return; }
  const buckets = new Map();
  for (const p of parts) {
    if (p.material.transparent) { group.add(p); continue; }
    p.updateMatrix();
    const geometry = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry;
    if (p.geometry !== geometry) p.geometry.dispose();
    geometry.applyMatrix4(p.matrix);
    const bunch = buckets.get(p.material) ?? [];
    bunch.push(geometry);
    buckets.set(p.material, bunch);
  }
  for (const [mat, bunch] of buckets) {
    const geometry = bunch.length === 1 ? bunch[0] : mergeGeometries(bunch);
    if (bunch.length > 1) for (const part of bunch) part.dispose();
    group.add(mesh(geometry, mat));
  }
}

function createMap(draw, color = false, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 3;
  return map;
}
function grains(seed, buffer, size, level, roughness) {
  const pixels = buffer.createImageData(size, size);
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    const value = level + (seed / 4294967296 - .5) * roughness;
    pixels.data.fill(value, i, i + 3);
    pixels.data[i + 3] = 255;
  }
  buffer.putImageData(pixels, 0, 0);
}

function woolTexture() {
  return createMap((ctx, size) => {
    grains(319, ctx, size, 156, 33);
    ctx.lineWidth = 7;
    for (let j = -1; j <= 8; j++) {
      for (let i = -1; i <= 9; i++) {
        const x = i * 32, y = j * 32 - (i % 2) * 6;
        ctx.strokeStyle = '#eeeeee';
        ctx.beginPath();
        ctx.moveTo(x + 7, y);
        ctx.bezierCurveTo(x + 4, y + 8, x + 10, y + 16, x + 15, y + 22);
        ctx.bezierCurveTo(x + 20, y + 15, x + 28, y + 9, x + 24, y);
        ctx.stroke();
      }
    }
  });
}

function fabric(color, map) {
  return material(color, .92, 0, { map, bumpMap: map, bumpScale: .0021 });
}

function ribbonSurface(mat, pts, width, samples = 28, tail = false) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => vec(...p)));
  const vertices = [], uv = [], indices = [];
  const across = [-1,-.80,-.47,0,.47,.80,1];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pt = curve.getPoint(t), tangent = curve.getTangent(t);
    const side = tangent.clone().cross(vec(.5, .2, 1)).normalize();
    const curl = Math.sin(tau * t + .32);
    side.applyAxisAngle(tangent, curl * .41);
    const w = width * (tail ? .77+.23*t : .62 + .38 * Math.sin(Math.PI * t));
    const normal=tangent.clone().cross(side).normalize();
    for (const j of across) {
      const point = pt.clone().addScaledVector(side, w * j);
      point.addScaledVector(normal,(1-j*j)*width*.29);
      if(tail) point.addScaledVector(tangent,-Math.max(0,(t-.82)/.18)*(1-Math.abs(j))*width*.83);
      vertices.push(...point.toArray());
      uv.push((j + 1) * .5, t);
    }
    if (i < samples) for (let j=0;j<across.length-1;j++) {
      const a=i*across.length+j,b=a+across.length;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return mesh(g, mat);
}

function snowman(mats, dense) {
  const model = new THREE.Group();
  model.name = 'snowman';
  const { snow, woolMap, grainMap, gilt } = mats;
  const wine = fabric(0x9f344d, woolMap), stitching = material(0xba6d72, .78);
  const felt = material(0x203d3d, .89, 0, { bumpMap: grainMap, bumpScale: .004 });
  const coal = material(0x201d24, .56, .11);
  const glaze = material(0x22212a, .21, .23);
  const carrot = material(0xd47a34, .53, 0, { roughnessMap: grainMap });
  const twig = material(0x513127, .87, 0, { bumpMap: grainMap, bumpScale: .0018 });
  const rosy = material(0xcf8a84, .85);
  const detail = dense ? 49 : 31;
  const parts = [
    ellipsoid(snow, 0, .105, .001, .155, .139, .147, detail, .043),
    ellipsoid(snow, -.014, .235, .008, .124, .122, .119, detail, .048),
    ellipsoid(snow, -.021, .372, .014, .102, .102, .092, detail, .038),
    ellipsoid(wine, -.017, .306, .016, .121, .036, .124, detail, .035),
    ellipsoid(wine, -.017, .299, .026, .117, .030, .122, detail, .033),
    ellipsoid(rosy, -.085, .358, .080, .019, .010, .007, 16),
    ellipsoid(rosy, .041, .359, .082, .019, .010, .007, 16),
  ];
  for (const [x, y, z, a] of [[-.064,.390,.096,.012],[.008,.396,.104,.012]]) {
    parts.push(ellipsoid(glaze, x, y, z, a, a * 1.15, a * .84, 15, .05));
    parts.push(ellipsoid(snow, x - .003, y + .004, z + .010, .0034, .003, .0017, 10));
  }
  const nose = lathe(carrot, [[0,0],[.017,0],[.017,.013],[.012,.032],[.006,.051],[.002,.061],[0,.063]], 16);
  nose.position.set(-.024,.367,.101);
  nose.quaternion.setFromUnitVectors(up, vec(.44, .065, .88).normalize());
  parts.push(nose);
  for (let i = 0; i < 6; i++) {
    const u = (i - 2.5) / 2.5;
    parts.push(ellipsoid(coal, -.027 + .040*u, .342 + u*u*.014, .101 - u*u*.007,
      .0044 + i%2*.0008, .005, .0045, 10, .11));
  }
  for (const [x,y,z] of [[-.013,.235,.122],[-.017,.190,.123]]) {
    parts.push(ellipsoid(coal,x,y,z,.010,.010,.005,12,.12));
  }

  for (const side of [-1,1]) {
    parts.push(tube(twig, [[side*.094,.245,-.008],[side*.150,.253,.006],[side*.168,.284,.013],[side*.195,.319,.003]], .0058));
    parts.push(rod(twig,[side*.159,.271,.012],[side*.180,.282,.024],.0038,.0012));
    parts.push(rod(twig,[side*.177,.297,.011],[side*.177,.329,.008],.0035,.0014));
  }

  for (const [x,z,offset] of [[.061,.122,0],[.092,.098,.011]]) {
    const tail = wine.clone();
    tail.side = THREE.DoubleSide;
    parts.push(ribbonSurface(tail, [[x*.8,.315,z-.014],[x,.276,z],[x+.012,.222+offset,z+.012],[x+.021,.176+offset,z+.016]], .018));
    for (let j = -2; j <= 2; j++) {
      parts.push(rod(wine,[x+.021+j*.006,.179+offset,z+.016],[x+.024+j*.006,.164+offset+(j%2)*.002,z+.018],.0018,.0012,5));
    }
  }
  for (let i = 0; i < 29; i++) {
    const a = i * tau / 29, x = -.018 + Math.sin(a) * .115, z = .020 + Math.cos(a) * .125;
    const next = a + .11;
    parts.push(rod(stitching, [x,.304,z],[-.018+Math.sin(next)*.115,.313,.020+Math.cos(next)*.123],.00125,.00114,4));
  }

  const hat = new THREE.Group();
  hat.position.set(-.032,.446,.005);
  hat.rotation.set(.012,-.05,.18);
  const brim = lathe(felt, [[0,0],[.101,0],[.108,.003],[.112,.008],[.109,.014],[.099,.018],
    [.080,.016],[.070,.037],[.067,.078],[.064,.103],[.061,.109],[0,.109]], detail);
  const hatBand = lathe(wine, [[.071,.017],[.073,.019],[.071,.037],[.068,.041]], detail);
  const hatEdge = lathe(gilt, [[.073,.020],[.075,.020],[.074,.023],[.073,.023]], detail);
  const buckle = mesh(new THREE.TorusGeometry(.009,.0018,7,15),gilt,.028,.032,.068);
  buckle.scale.x=.77;
  buckle.rotation.y=.30;
  const hatBits = [brim, hatBand, hatEdge, buckle, ellipsoid(snow, -.052,.019,.048,.040,.009,.021,18,.04),
    ellipsoid(snow,.027,.107,-.006,.036,.008,.031,18,.04)];
  batch(hat, hatBits, dense);
  batch(model, parts, dense);
  model.add(hat);
  return model;
}

function lantern(mats, dense) {
  const model = new THREE.Group();
  model.name = 'winter-lantern';
  const { snow, gilt } = mats;
  const bronze = material(0x514137, .38, .78);
  const aged = material(0x25323a, .35, .64);
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffd08e, metalness: .16, roughness: .095,
    opacity: .23, transparent: true, depthWrite: false, clearcoat: 1, side: THREE.DoubleSide, forceSinglePass: true });
  const wax = material(0xf6d383, .65);
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xffc366, toneMapped: false });
  const parts = [];
  parts.push(lathe(bronze, [[0,0],[.084,0],[.088,.005],[.086,.011],[.072,.016],[.071,.026],[.064,.028],[0,.028]], 28));
  parts.push(lathe(gilt, [[.079,.007],[.084,.007],[.084,.011],[.079,.011]], 28));
  parts.push(lathe(aged, [[0,.157],[.074,.157],[.080,.162],[.078,.171],[.066,.172],[.062,.184],[.050,.202],
    [.034,.214],[.024,.226],[.020,.235],[0,.235]], 30));
  parts.push(lathe(gilt, [[.073,.162],[.08,.163],[.077,.169],[.073,.166]], 30));
  parts.push(lathe(gilt, [[.065,.027],[.069,.028],[.071,.030],[.069,.032],[.065,.032]],32));
  parts.push(lathe(gilt, [[.035,.209],[.039,.211],[.039,.214],[.036,.216]],30));
  const panels = new THREE.Group();
  panels.name = 'lantern-windows';
  const panePositions = [];
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI/6 + i * tau/6;
    const p = [Math.sin(a)*.067, Math.cos(a)*.067];
    const b = a + tau/6;
    const q = [Math.sin(b)*.067, Math.cos(b)*.067];
    parts.push(rod(bronze,[p[0],.020,p[1]],[p[0],.163,p[1]],.0058,.0053));
    parts.push(rod(gilt,[p[0]*1.041,.041,p[1]*1.041],[p[0]*1.04,.148,p[1]*1.04],.0013,.00115,6));
    const middle = [(p[0]+q[0])*.5,(p[1]+q[1])*.5];
    parts.push(tube(gilt, [[p[0],.082,p[1]],[(p[0]+middle[0])*.504,.123,(p[1]+middle[1])*.504],
      [middle[0]*1.014,.149,middle[1]*1.014],[(q[0]+middle[0])*.504,.123,(q[1]+middle[1])*.504],
      [q[0],.082,q[1]]], .0025, 12, 5));
    const inlaid = (.988+(.002*(i%2)));
    parts.push(tube(gilt, [[p[0]*inlaid,.048,p[1]*inlaid],[middle[0]*1.018,.069,middle[1]*1.018],
      [q[0]*inlaid,.048,q[1]*inlaid]],.00165,10,5));
    const diamond=mesh(new THREE.OctahedronGeometry(.0047),gilt,middle[0]*1.043,.075,middle[1]*1.043);
    diamond.scale.y=1.60;
    parts.push(diamond);
    panePositions.push(p[0],.023,p[1],q[0],.023,q[1],p[0],.161,p[1],
      q[0],.023,q[1],q[0],.161,q[1],p[0],.161,p[1]);
  }
  const paneGeometry = new THREE.BufferGeometry();
  paneGeometry.setAttribute('position', new THREE.Float32BufferAttribute(panePositions, 3));
  paneGeometry.computeVertexNormals();
  const panes = mesh(paneGeometry, glass);
  panes.renderOrder = 8;
  panels.add(panes);
  const handle = mesh(new THREE.TorusGeometry(.021,.0032,8,24), bronze,0,.251,0);
  handle.rotation.y = .20;
  parts.push(handle);
  parts.push(ellipsoid(snow, -.019,.214,.010,.048,.011,.052,20,.08), ellipsoid(snow,.031,.202,.022,.028,.010,.029,18,.08));
  parts.push(lathe(wax, [[0,.029],[.021,.029],[.022,.069],[.017,.073],[.008,.071],[0,.070]], 20));
  const flameCore = new THREE.MeshBasicMaterial({color:0xfff1bd,toneMapped:false});
  const flame = ellipsoid(flameMat,0,.094,.001,.009,.023,.008,15,.06);
  flame.rotation.z = -.15;
  parts.push(flame,ellipsoid(flameCore,.001,.092,.006,.0055,.016,.004,15));
  batch(model, parts, dense);
  model.add(panels);
  const light = new THREE.PointLight(0xffad69, .084, .81, 1.75);
  light.position.set(0,.103,.047);
  model.add(light);
  const flareMap = createMap((ctx,size) => {
    const half = size*.5, gradient = ctx.createRadialGradient(half,half,0,half,half,half);
    gradient.addColorStop(0,'rgba(255,255,255,.85)');
    gradient.addColorStop(.25,'rgba(255,255,255,.37)');
    gradient.addColorStop(.62,'rgba(255,255,255,.08)');
    gradient.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0,0,size,size);
  },false,64);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map:flareMap, color:0xffb25d, blending:THREE.AdditiveBlending,
    transparent:true, depthWrite:false, opacity:.40, toneMapped:false }));
  halo.position.set(0,.101,.073);
  halo.scale.set(.36,.33,1);
  halo.renderOrder = 11;
  model.add(halo);
  return { model, setLight(active, finale, warmth = 1) {
    light.intensity = active ? (.133 + finale * .106) * warmth : 0;
    halo.material.opacity = active ? .36 + finale * .37 : 0;
    flameMat.color.setHex(active ? 0xffc669 : 0x4d3825);
    flameCore.color.setHex(active ? 0xfff1bd : 0x54412c);
  } };
}

function paperPattern(base, ink, variant) {
  const map=createMap((ctx, width) => {
    ctx.fillStyle=base;
    ctx.fillRect(0,0,width,width);
    ctx.strokeStyle=ink;
    ctx.fillStyle=ink;
    ctx.globalAlpha=.16;
    for (let y=0;y<width;y+=3) {
      ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.lineWidth=.55;ctx.stroke();
    }
    ctx.globalAlpha=variant===0 ? .22 : .72;
    const step=width/8;
    for (let row=-1;row<9;row++) for (let col=-1;col<9;col++) {
      const x=(col+.5+(row%2)*.5)*step,y=(row+.5)*step;
      ctx.save();ctx.translate(x,y);ctx.scale(step/64,step/64);
      ctx.lineWidth=1.1;
      if (variant===0) {
        for (const side of [-1,1]) {
          ctx.beginPath();ctx.moveTo(0,23);
          ctx.bezierCurveTo(side*14,12,side*4,4,side*16,-9);
          ctx.bezierCurveTo(side*24,-19,side*10,-22,side*11,-14);ctx.stroke();
          for(let j=0;j<4;j++){
            ctx.beginPath();ctx.moveTo(side*(3+j*4),13-j*8);
            ctx.quadraticCurveTo(side*(13+j*2),8-j*8,side*(17+j),3-j*8);
            ctx.quadraticCurveTo(side*(10+j*2),18-j*8,side*(3+j*4),13-j*8);
            ctx.fill();
          }
        }
        ctx.beginPath();ctx.moveTo(0,-16);ctx.lineTo(4,-23);ctx.lineTo(0,-30);ctx.lineTo(-4,-23);ctx.fill();
      } else if(variant===1) {
        for(let k=0;k<8;k++){
          ctx.rotate(tau/8);ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(0,17);
          ctx.moveTo(0,11);ctx.lineTo(4,15);ctx.moveTo(0,11);ctx.lineTo(-4,15);ctx.stroke();
        }
      } else {
        ctx.beginPath();ctx.moveTo(0,20);ctx.quadraticCurveTo(2,4,0,-16);ctx.stroke();
        for(let j=0;j<5;j++) for(const side of [-1,1]){
          const y2=14-j*6;ctx.beginPath();ctx.moveTo(0,y2);
          ctx.bezierCurveTo(side*5,y2-7,side*10,y2-4,side*9,y2-10);ctx.quadraticCurveTo(side*13,y2,0,y2);ctx.fill();
        }
      }
      ctx.restore();
    }
  },true,640);
  const relief=createMap((ctx,width)=>{
    ctx.fillStyle='rgb(105,196,18)';
    ctx.fillRect(0,0,width,width);
  },false,640);
  const ready=inlay().then(texture=>{
    const pigment=document.createElement('canvas');
    pigment.width=texture.image.width;
    pigment.height=texture.image.height;
    const drawing=pigment.getContext('2d');
    drawing.drawImage(texture.image,0,0);
    drawing.globalCompositeOperation='source-in';
    drawing.fillStyle=variant===0 ? 'rgb(189,78,191)' : 'rgb(160,116,129)';
    drawing.fillRect(0,0,pigment.width,pigment.height);
    const positions=variant===0 ? 5 : 4;
    for(const [target,stamp] of [[map,texture.image],[relief,pigment]]){
      const ctx=target.image.getContext('2d');
      const width=target.image.width, step=width/positions;
      for(let row=-1;row<=positions;row++)for(let col=-1;col<=positions;col++){
        ctx.save();
        ctx.translate((col+.50+.47*(row%2))*step,(row+.50)*step);
        ctx.rotate((row%2 ? 1 : -1)*.34+(variant*.28));
        ctx.globalAlpha=target===relief?1:variant===0?.91:.47;
        ctx.drawImage(stamp,-step*.50,-step*.25,step,step*.50);
        ctx.restore();
      }
      target.needsUpdate=true;
    }
  });
  return {map,relief,ready};
}

function giftSet(mats, dense) {
  const items = [];
  const patterns=[];
  const satin=(color,sheen)=>new THREE.MeshPhysicalMaterial({color,metalness:.31,roughness:.38,sheen,
    sheenRoughness:.45,sheenColor:0xf2dcb0,clearcoat:.18,clearcoatRoughness:.41,
    bumpMap:mats.grainMap,bumpScale:.00046,side:THREE.DoubleSide});
  const satinGold=satin(0xc9a468,.68), ivory=satin(0xe8d2a4,.56), forest=satin(0x366651,.49);
  const colors = [['#61192f','#deb277'],['#173d53','#a9c4cc'],['#c8b697','#ffdb96'],['#24433e','#cdbb87']];
  const entries = [
    [ .045,.653,.344,.229,.226, -.145],
    [ .280,.438,.177,.225,.162, .24],
    [-.219,.645,.174,.139,.169, .27],
    [-.257,.442,.148,.111,.132, -.28],
  ];
  for (const [i,[x,z,w,h,d,angle]] of entries.entries()) {
    const group = new THREE.Group();
    group.name = i === 0 ? 'message-gift' : 'gift-'+(i+1);
    if (i===0) group.userData.hitSize = [w,h+.09,d];
    group.position.set(x,snowSurfaceY(x,z)-.012,z);
    group.rotation.y=angle;
    const lid = new THREE.Group();
    lid.name=i===0?'message-gift-lid':'gift-lid';
    lid.position.y = h;
    const [base,ink] = colors[i];
    const pattern=paperPattern(base,ink,i%3);
    patterns.push(pattern.ready);
    const wrapping=material(0xffffff,.92,.57,{map:pattern.map,roughnessMap:pattern.relief,
      metalnessMap:pattern.relief,bumpMap:pattern.relief,bumpScale:.0019});
    const ribbon = [satinGold, ivory, forest, ivory][i];
    const shell = [
      rounded(wrapping,0,h*.48,0,w,h,d,.009,dense),
      rounded(ribbon,0,h*.49,d*.5+.001,w*.19,h*.97,.003,.0011,dense),
      rounded(ribbon,-w*.5-.001,h*.49,0,.003,h*.97,d*.17,.0011,dense),
    ];
    const top = [
      rounded(wrapping,0,.004,0,w*1.043,.041,d*1.065,.008,dense),
      rounded(ribbon,0,.026,0,w*.94,.004,d*.18,.0011,dense),
      rounded(ribbon,0,.027,0,w*.17,.004,d*.95,.0011,dense),
      ellipsoid(ribbon,0,.038,0,.017,.012,.018,14),
    ];
    for (const side of [-1,1]) {
      const main=i===0;
      const l=w*(main?.40:.36), ribbonWidth=w*(main?.091:.081), lift=w*(main?.17:.13);
      top.push(ribbonSurface(ribbon,[[0,.037,0],[side*l*.48,.043+lift,-.026],[side*l,.052+lift*.73,-.042],
        [side*l*.82,.043,-.053],[side*l*.33,.034,-.019],[0,.039,-.001]],ribbonWidth));
      if(main) top.push(ribbonSurface(ribbon,[[0,.041,0],[side*l*.48,.050+lift*.49,.023],
        [side*l*.72,.048+lift*.44,.049],[side*l*.67,.042,.044],[0,.038,.001]],ribbonWidth*.73));
      top.push(ribbonSurface(ribbon,[[0,.035,.002],[side*l*.30,.053,.035],[side*l*.75,.027,.065],
        [side*l*.97,.018,.087]],ribbonWidth*.76,20,true));
    }
    batch(group,shell,dense);
    batch(lid,top,dense);
    group.add(lid);
    items.push(group);
  }
  satinGold.emissive.set(0xffa73d);
  return {items,mainRibbon:satinGold,ready:Promise.all(patterns)};
}

function mainGiftEffects(gift, ribbon) {
  const lid = gift.getObjectByName('message-gift-lid');
  const originalHeight = lid.position.y;
  const halo = createMap((context, size) => {
    const middle = size / 2;
    const gradient = context.createRadialGradient(middle, middle, 0, middle, middle, middle);
    for (const [stop,alpha] of [[0,.87],[.18,.59],[.43,.24],[.75,.04],[1,0]]) {
      gradient.addColorStop(stop, `rgba(255,255,255,${alpha})`);
    }
    context.fillStyle = gradient;
    context.fillRect(0,0,size,size);
  }, false, 64);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map:halo, color:0xffb852, transparent:true,
    depthWrite:false, blending:THREE.AdditiveBlending, toneMapped:false }));
  glow.position.set(0, originalHeight + .025, .028);
  glow.scale.set(.68,.49,1);
  glow.renderOrder = 11;
  const opening = mesh(new THREE.PlaneGeometry(.30,.186), new THREE.MeshBasicMaterial({ color:0xffc46b,
    transparent:true, depthWrite:false, toneMapped:false, blending:THREE.AdditiveBlending }),0,originalHeight+.004,0);
  opening.rotation.x = -Math.PI / 2;
  const [w,,d] = gift.userData.hitSize;
  const outlineBox = new THREE.BoxGeometry(w*1.035,originalHeight+.025,d*1.045);
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(outlineBox), new THREE.LineBasicMaterial({
    color:0xffd18a,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false,
  }));
  outlineBox.dispose();
  outline.position.y = originalHeight*.51;
  outline.renderOrder = 12;
  gift.add(opening,glow,outline);
  return function update(lift, ready, now, reduced, afterglow=false) {
    lid.position.set(-.032*lift, originalHeight + .172*lift, -.032*lift);
    lid.rotation.set(-.24*lift,0,.16*lift);
    glow.visible = lift > .005 || ready || afterglow;
    opening.visible = lift > .005;
    const breathe = reduced ? .60 : .60 + .19 * Math.sin(now * .00255);
    ribbon.emissiveIntensity = ready ? breathe * 1.42 : afterglow ? .21 : lift * .11;
    glow.scale.set(.68,.49*(afterglow ? .39 + .61*lift : 1),1);
    glow.material.opacity = Math.max(lift * 1.13, ready ? breathe : afterglow ? .32 : 0);
    outline.visible = ready;
    outline.material.opacity = (.42+.47*breathe)*(1-lift);
    opening.material.opacity = lift * .94;
  };
}

export function makeWinterObjects(parent, dense) {
  const grainsMap = createMap((ctx,size) => grains(7401,ctx,size,137,132));
  const snowMat = material(0xdce9f0,.96,0,{bumpMap:grainsMap,bumpScale:.0034});
  snowMat.onBeforeCompile=(shader)=>{
    shader.vertexShader='varying vec3 specklePosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n specklePosition = position;');
    shader.fragmentShader='varying vec3 specklePosition;\n'+shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
      vec3 granule=floor(specklePosition*980.);
      float crystal=fract(sin(dot(granule,vec3(45.19,13.33,68.17)))*39176.381);
      diffuseColor.rgb *= .88 + .18 * smoothstep(.13,.85,crystal);`);
  };
  const mats = { grainMap:grainsMap, woolMap:woolTexture(), snow:snowMat, gilt:material(0xbfa05d,.34,.63) };
  const frosty = snowman(mats,dense);
  frosty.rotation.y=.27;
  const lanternObject=lantern(mats,dense);
  lanternObject.model.rotation.y=-.11;
  const collection=giftSet(mats,dense);
  const gifts=collection.items;
  const updateGift=mainGiftEffects(gifts[0],collection.mainRibbon);
  updateGift(0,false,0,true);
  const x1=-.595,z1=.427,x2=.556,z2=.449;
  frosty.position.set(x1,snowSurfaceY(x1,z1)-.006,z1);
  lanternObject.model.position.set(x2,snowSurfaceY(x2,z2)-.006,z2);
  lanternObject.model.scale.setScalar(1.42);
  const assembly = new THREE.Group();
  assembly.name='winter-miniatures';
  assembly.add(frosty, lanternObject.model,...gifts);
  parent.add(assembly);
  function useSnowman(model) {
    model.rotation.y = .08;
    model.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(model,true);
    const dimensions=box.getSize(vec(0,0,0)), center=box.getCenter(vec(0,0,0));
    if(!(dimensions.y>0))return;
    const scale=.758/dimensions.y;
    frosty.clear();
    model.position.set(-center.x*scale,-box.min.y*scale,-center.z*scale);
    model.scale.setScalar(scale);
    frosty.add(model);
  }
  return { assembly, snowman:frosty, lantern:lanternObject.model, gifts, setLight:lanternObject.setLight,
    useSnowman,updateGift,ready:collection.ready };
}

export function makeFlurry(parent, compact) {
  const count = compact ? 1520 : 2440;
  const particles = [];
  const flakesRandom = [];
  let state = 32;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  for (let i = 0; i < count; i++) {
    const angle = next() * tau;
    const radius = Math.sqrt(next()) * .98;
    particles.push(Math.cos(angle)*radius, next(), Math.sin(angle)*radius);
    flakesRandom.push(next(),next(),next());
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(particles,3))
    .setAttribute('flakeType',new THREE.Float32BufferAttribute(flakesRandom,3));
  const time = { value:0 };
  const storm = {value:0};
  const daylight = {value:0};
  let capacity=count;
  const pointScale = { value:1 };
  const material = new THREE.ShaderMaterial({
    uniforms:{ time, pointScale, storm, daylight, glassBounds:{value:new THREE.Vector2(domeCenter,domeRadius-.075)} }, transparent:true, depthWrite:false, toneMapped:false,
    vertexShader:`
      uniform float time;
      uniform float pointScale;
      uniform float storm;
      uniform vec2 glassBounds;
      attribute vec3 flakeType;
      varying float lightness;
      varying float softness;
      void main() {
        float family = flakeType.x;
        float phase = fract(position.y - time * mix(.048,.15,flakeType.y));
        float y = .63 + phase * 2.24;
        float density = smoothstep(0.,.12,phase)*(1. - smoothstep(.875,1.,phase));
        float rotation = time*(.045+.048*family) + .17*sin(time*.54+family*20.);
        float spread = .89;
        if(storm>.5) {
          float delay = position.y*1.85;
          float life = mix(10.3,17.85,flakeType.y);
          float p = clamp((time-delay)/life,0.,1.);
          float climb = sin(min(p/.155,1.)*1.5708);
          float fall = smoothstep(.40,.995,p);
          float peak = mix(.30,2.19,flakeType.z);
          float loft = .135*sin(climb*time*mix(.54,1.28,position.y) + position.y*23.)*climb;
          y = max(.59,.61 + peak*climb*(1.-fall) + loft*(1.-fall));
          rotation = (1.-exp(-max(time-delay,0.)*.24))*mix(4.1,6.6,flakeType.y)
            + max(time-delay,0.)*mix(.15,.37,position.y) + .25*sin(time*.68+position.y*11.);
          density = smoothstep(delay,delay+.56,time)*(1.-smoothstep(.78,.999,p));
          spread = .58 + .30*climb;
        }
        float radius = sqrt(max(0.,glassBounds.y*glassBounds.y - (y-glassBounds.x)*(y-glassBounds.x)));
        float a = rotation;
        vec2 swirl = mat2(cos(a),-sin(a),sin(a),cos(a)) * position.xz;
        vec2 xy = (swirl*spread + vec2(.065*sin(time*.65+position.y*14.),
          .046*cos(time*.44+position.y*23.))) * radius;
        xy *= min(1.,radius*.98/max(.0001,length(xy)));
        vec4 view = modelViewMatrix * vec4(xy.x,y,xy.y,1.);
        lightness = density*(.25+.58*family)*(xy.y<0. ? .67 : 1.);
        softness=family;
        gl_PointSize = clamp((6.+65.*pow(family,2.2)) * pointScale / -view.z,1.,10.5);
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader:`
      varying float lightness; varying float softness;
      uniform float daylight;
      void main() {
        vec2 point = gl_PointCoord-vec2(.5);
        float angle = softness*6.283;
        point = mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*point;
        float radius = length(point*vec2(1.,1.36));
        float edge = 1. - smoothstep(.095,.48,radius+.032*cos(point.x*30.));
        float crystal = 1. - smoothstep(.008,.24,radius);
        vec3 snowColor = mix(vec3(.76,.90,1.),vec3(1.,.95,.81),softness*.42);
        float outline = daylight * smoothstep(.12,.29,radius) * (1. - smoothstep(.35,.49,radius));
        snowColor = mix(snowColor,vec3(.33,.44,.59),outline*.73);
        gl_FragColor=vec4(snowColor,min(1.,lightness*(edge*.68+crystal*.28+outline*.25)));
      }
    `
  });
  const flakes = new THREE.Points(geometry,material);
  flakes.renderOrder=16;
  flakes.frustumCulled=false;
  parent.add(flakes);
  geometry.setDrawRange(0,0);
  return {
    light(value) { daylight.value=value; },
    reset() { flakes.visible=false; time.value=0; storm.value=0; geometry.setDrawRange(0,0); },
    tick(visible, seconds, mode) {
      flakes.visible = visible;
      time.value = seconds;
      storm.value = Number(mode==='storm');
      const visibleCount=visible ? mode==='storm' ? capacity : mode==='drift' ? 26 : 98 : 0;
      if (geometry.drawRange.count!==visibleCount) geometry.setDrawRange(0,visibleCount);
    },
    prepare() {
      flakes.visible=true;
      geometry.setDrawRange(0,capacity);
      return () => { flakes.visible=false; geometry.setDrawRange(0,0); };
    },
    quality(low, height, dpr) {
      capacity=low ? 680 : count;
      pointScale.value = height * dpr / 735;
    },
    get count() { return geometry.drawRange.count; },
  };
}
