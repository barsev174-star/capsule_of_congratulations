import * as THREE from 'three';

export const lightLooks = {
  c: {
    key: [0xffe8c9, 2.12, -3.8, 4.4, 2.7], rim: [0x9bd4ff, 2.33, -1.5, 3.4, -3.5],
    fill: [0xffbc82, .31, 3.8, 1.39, 2.0], sky: [0xa6c9dd, 0x423b38, .48],
    environment: .51, exposure: 1.02, background: 1.13, table: [.47, .62],
    reflection: [-.83, .48, .19], glints: 1, garland: 1, lantern: 1, daylight: 0, sun: 0, oak: 0,
  },
  'evening-alpine': {
    key: [0xffddbc, 1.72, -3.45, 4.48, 2.63], rim: [0x83bafd, 1.95, -3.7, 3.55, -3.25],
    fill: [0xffb679, .37, 3.75, 1.48, 2.1], sky: [0xa0bce4, 0x383942, .36],
    environment: .42, exposure: 1.01, background: .94, table: [.58, .76],
    reflection: [-.86, .46, .20], glints: 1.04, garland: 1.10, lantern: 1.04, daylight: 0, sun: 0, oak: .94,
  },
  'dawn-c': {
    key: [0xffc995, 3.03, -4.4, 4.7, 1.58], rim: [0xb7d7ff, 1.92, -.8, 3.4, -3.3],
    fill: [0xc7ddfd, .46, 3.2, 1.85, 3.0], sky: [0xc7daf4, 0x685759, .56],
    environment: .50, exposure: 1.01, background: .93, table: [.58, 1.04],
    reflection: [-.86, .49, .16], glints: 1.20, daylight: .80, sun: .94, oak: .94, garland: 1.22, lantern: 1.08,
  },
};

const loader = new THREE.TextureLoader();
const artPath = (name) => 'assets/lighting-' + name + '.webp';

export function blendLook(from, to, t) {
  const mix = (a,b) => THREE.MathUtils.lerp(a,b,t);
  const color = (a,b) => new THREE.Color(a).lerp(new THREE.Color(b),t).getHex();
  return Object.fromEntries(Object.entries(from).map(([name,value])=>[
    name, Array.isArray(value) ? value.map((item,i)=>{
      const colored = name==='sky' ? i<2 : i===0 && ['key','fill','rim'].includes(name);
      return (colored ? color : mix)(item,to[name][i]);
    }) : mix(value,to[name]),
  ]));
}

export function environmentPlate(scene, renderer) {
  const textures = new Map();
  let first, second;
  const uniforms = {
    source: {value:null}, target: {value:null}, blend: {value:0}, intensity: {value:1},
    sourceUv: {value:new THREE.Vector4()}, targetUv: {value:new THREE.Vector4()},
    viewWorld: {value:null}, inverseProjection: {value:null}, referenceViewProjection: {value:new THREE.Matrix4()},
  };
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms, depthTest:false, depthWrite:false, toneMapped:false,
    vertexShader: `varying vec3 roomUv;
      uniform mat4 viewWorld, inverseProjection, referenceViewProjection;
      void main() {
        vec4 ndc = vec4(position.xy,1.,1.);
        vec3 eye = viewWorld[3].xyz;
        vec3 ray = mat3(viewWorld) * (inverseProjection * ndc).xyz;
        // Intersect this screen ray with the fixed wall at world z = -4.2.
        vec4 onWall = vec4(eye*ray.z + ray*(-4.2-eye.z),ray.z);
        vec4 reference = referenceViewProjection * onWall;
        roomUv = vec3(reference.xy*.5 + reference.w*.5,reference.w);
        gl_Position = ndc;
      }`,
    fragmentShader: `varying vec3 roomUv;
      uniform sampler2D source, target;
      uniform vec4 sourceUv, targetUv;
      uniform float blend, intensity;
      void main() {
        vec2 plateUv = roomUv.xy/roomUv.z;
        vec3 color = texture2D(source, plateUv*sourceUv.xy + sourceUv.zw).rgb;
        if (blend>0.) color = mix(color,texture2D(target,plateUv*targetUv.xy + targetUv.zw).rgb,blend);
        gl_FragColor = vec4(color*intensity,1.);
        #include <colorspace_fragment>
      }`,
  }));
  backdrop.name = 'environment-plate';
  backdrop.renderOrder = -Infinity;
  backdrop.frustumCulled = false;
  backdrop.visible = false;
  scene.add(backdrop);

  function load(id) {
    if (!textures.has(id)) {
      const url = 'assets/' + id + '.webp';
      textures.set(id, loader.loadAsync(url).then(texture=>{
        texture.colorSpace = THREE.SRGBColorSpace;
        renderer.initTexture(texture);
        return { id, texture, aspect: texture.image.width/texture.image.height };
      }).catch(()=>{
        textures.delete(id);
        return null;
      }));
    }
    return textures.get(id);
  }
  function set(source, target = source) {
    first = source;
    second = target;
    uniforms.source.value = source.texture;
    uniforms.target.value = target.texture;
    uniforms.blend.value = 0;
    backdrop.visible = true;
  }
  function crop(frame, aspect, uv) {
    const sx = .94 * Math.min(1,aspect/frame.aspect);
    const sy = .94 * Math.min(1,frame.aspect/aspect);
    uv.set(sx,sy,(1-sx)*.37,(1-sy)*.22);
  }
  function reference(camera) {
    uniforms.referenceViewProjection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  }
  function place(camera) {
    if (!first) return;
    crop(first,camera.aspect,uniforms.sourceUv.value);
    if (first!==second) crop(second,camera.aspect,uniforms.targetUv.value);
    uniforms.viewWorld.value = camera.matrixWorld;
    uniforms.inverseProjection.value = camera.projectionMatrixInverse;
    uniforms.intensity.value = scene.backgroundIntensity;
  }
  return { load, set, place, reference, blend: value=>{ uniforms.blend.value=value; }, get ready() { return Boolean(first); } };
}

export function walnutTable() {
  const texture = loader.load(artPath('walnut'));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const material = new THREE.MeshPhysicalMaterial({ color: 0xb8afa7, map: texture, bumpMap: texture,
    bumpScale: .012, roughness: .65, specularIntensity: .34, transparent: true });
  const reflections = { value: new THREE.Vector2() };
  const tableSun = { value: 0 };
  const tableOak = { value: 0 };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tableReflections = reflections;
    shader.uniforms.tableSun = tableSun;
    shader.uniforms.tableOak = tableOak;
    shader.vertexShader = 'varying vec2 tableXZ;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n tableXZ = vec2(position.x, 1.28 - position.y);');
    shader.fragmentShader = `
      varying vec2 tableXZ;
      uniform vec2 tableReflections;
      uniform float tableSun;
      uniform float tableOak;
      float ellipseAt(vec2 at, vec2 scale) {
        vec2 delta = (tableXZ - at) * scale;
        return exp(-dot(delta, delta));
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float backEdge = smoothstep(-5.4, -2.8, tableXZ.y);
      diffuseColor.a *= mix(backEdge,smoothstep(-3.88,-3.36,tableXZ.y),min(1.,tableOak*1.5));
      float globeShadow = .66 * ellipseAt(vec2(-.06,.075),vec2(.85,.99))
        + .29 * ellipseAt(vec2(-.10,-.49),vec2(.63,.52));
      float frameShadow = .58 * ellipseAt(vec2(1.53,-1.51),vec2(.92,3.8))
        + .31 * ellipseAt(vec2(2.01,-1.95),vec2(.70,1.5));
      float sunPool = 0.;
      if (tableOak>0.) {
        float grain = pow(max(0.,dot(diffuseColor.rgb,vec3(.31,.55,.14))),.57);
        vec3 oak = vec3(.103,.058,.029) + grain * vec3(.68,.52,.37);
        vec2 window = mat2(.77,-.64,.64,.77) * (tableXZ-vec2(-1.95,-.25));
        float mullions = 1. - .56*exp(-pow(abs(window.y+.26)*7.,2.))
                            - .44*exp(-pow(abs(window.x-.34)*4.8,2.));
        sunPool = ellipseAt(vec2(-1.72,-.28),vec2(.36,.58))*max(.16,mullions);
        float longerShadow = .32 * ellipseAt(vec2(.88,.29),vec2(.59,1.58))
                           + .16 * ellipseAt(vec2(2.40,-1.29),vec2(.71,2.0));
        diffuseColor.rgb = mix(diffuseColor.rgb,oak*(1.+(.37*sunPool - longerShadow)*tableSun/tableOak),tableOak);
      }
      float contact = min(.89, globeShadow + frameShadow);
      diffuseColor.rgb *= 1. - contact;
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float windowWash = ellipseAt(vec2(-1.94,-.54),vec2(.39,.42));
      float lanternWash = ellipseAt(vec2(.55,1.36),vec2(.94,.92));
      float warmEdge = ellipseAt(vec2(2.29,.22),vec2(.51,.59))*.35;
      totalEmissiveRadiance += vec3(.032,.040,.051) * tableReflections.y * windowWash;
      totalEmissiveRadiance += vec3(.086,.033,.011) * tableReflections.x * (lanternWash + warmEdge);
      totalEmissiveRadiance += vec3(.118,.073,.031)*sunPool*tableSun*(1.-contact);
    `);
  };
  const table = new THREE.Mesh(new THREE.PlaneGeometry(17, 16), material);
  table.rotation.x = -Math.PI / 2;
  table.position.set(0, 0, 1.28);
  table.name = 'walnut-table';
  return { table, reflections, tableSun, tableOak };
}
