import * as THREE from 'three';

const textureLoader = new THREE.TextureLoader();
const finishes = new Map();
const emptyPaint = new THREE.DataTexture(new Uint8Array(4), 1, 1);
emptyPaint.needsUpdate = true;

export function loadPaint(name) {
  if (!finishes.has(name)) {
    finishes.set(name, textureLoader.loadAsync('assets/stage53-' + name + '.webp').then(texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      return texture;
    }));
  }
  return finishes.get(name);
}

const vertexShader = `
  varying vec3 surfacePoint;
  varying vec3 surfaceNormal;
  varying vec3 surfaceView;
  varying vec3 ballNormal;
  void main() {
    surfacePoint = (modelMatrix * vec4(position,1.)).xyz;
    surfaceNormal = normalize(mat3(modelMatrix) * normal);
    surfaceView = normalize(normalMatrix * normal);
    ballNormal = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }
`;

const fragmentShader = `
  uniform vec3 tint;
  uniform vec3 lightColor;
  uniform vec3 windowDirection;
  uniform float glow;
  uniform sampler2D paintMap;
  uniform vec2 paintTurn;
  uniform float paintStrength;
  uniform float frostedInk;
  uniform float paintLight;
  uniform vec2 reveal;
  uniform vec3 stateCue;
  varying vec3 surfacePoint;
  varying vec3 surfaceNormal;
  varying vec3 surfaceView;
  varying vec3 ballNormal;
  float reflectedPanel(vec3 mirror, vec3 direction, vec2 size) {
    vec3 across = normalize(cross(vec3(0.,1.,0.),direction));
    vec3 up = cross(direction,across);
    vec2 point = vec2(dot(mirror,across),dot(mirror,up))/size;
    return smoothstep(.70,.94,dot(mirror,direction))*exp(-point.x*point.x-pow(abs(point.y),4.));
  }
  void main() {
    vec3 n = normalize(surfaceNormal);
    vec3 viewToSurface = normalize(surfacePoint-cameraPosition);
    vec3 normalClip = normalize(surfaceView);
    vec3 mirror = reflect(viewToSurface,n);
    float facing = abs(dot(n,viewToSurface));
    float grazing = 1.-facing;
    float base = smoothstep(.12,.92,-normalClip.y);
    float edge = pow(grazing,3.6);
    float internalLight = smoothstep(.30,.94,glow) * base * (1.-edge*.45);
    float waiting = stateCue.x * stateCue.z;
    float opened = stateCue.y;
    #ifdef BACK_GLASS
      float mist = .58 + .12*base;
      vec3 deep = mix(vec3(.021,.029,.033),tint,.43);
      vec3 color = mix(deep,tint,.25*edge) + lightColor * (glow*.045 + internalLight*.32)
        + vec3(.77,.31,.064)*opened*(.04+.24*base);
      float alpha = mix(mist,.32,edge);
    #else
      float pane = reflectedPanel(mirror,windowDirection,vec2(.11,.39));
      float border = reflectedPanel(mirror,normalize(windowDirection+vec3(.030,-.06,-.18)),vec2(.036,.32));
      float warm = reflectedPanel(mirror,normalize(vec3(.76,.35,-.38)),vec2(.097,.22));
      float foot = reflectedPanel(mirror,normalize(vec3(-.36,-.87,-.33)),vec2(.24,.053));
      vec3 cool = mix(tint,vec3(.79,.90,1.),.68+pane*.24);
      vec3 color = mix(cool,vec3(1.,.72,.34),clamp(warm*.66+foot*.72,0.,1.));
      color += lightColor*glow*(.025+edge*.14);
      color = mix(color,lightColor,internalLight*.68);
      float alpha = .007 + edge*(.43+.10*base) + pane*.26 + border*.35 + warm*.30 + foot*.24
        + glow*edge*.15 + internalLight*.28;
      float tracing = smoothstep(.43,.88,grazing) * (1.-smoothstep(.955,1.,grazing));
      float bottomRim = tracing * (.43 + .57*base);
      color = mix(color,vec3(.73,.89,1.),clamp(waiting*tracing*.92,0.,1.));
      color = mix(color,vec3(1.,.78,.38),clamp(opened*bottomRim*.78,0.,1.));
      alpha += .66*waiting*tracing + opened*(.40*bottomRim+.095*base);
      vec3 local = normalize(ballNormal);
      vec2 printCoord = mat2(paintTurn.x,-paintTurn.y,paintTurn.y,paintTurn.x)*local.xy;
      vec4 ink = texture2D(paintMap, printCoord*.539+vec2(.5));
      float wipe = smoothstep(.510,.632,length(printCoord));
      float surface = smoothstep(.05,.30,local.z);
      float deposit = ink.a*wipe*surface*paintStrength;
      float foil = .74 + .28*pane + .19*border + .14*warm;
      vec3 gilded = ink.rgb*foil;
      vec3 ice = mix(ink.rgb, vec3(.63,.79,.87),.32) * (.75+.15*pane);
      float detail = smoothstep(.30,.72,dot(ink.rgb,vec3(.55,.34,.11)));
      float flourish = smoothstep(-.3,.95,-printCoord.y + printCoord.x*.34);
      vec3 painted = mix(gilded,ice,frostedInk) + vec3(1.,.51,.15)*paintLight*detail*(.15+.82*flourish);
      painted += vec3(.74,.44,.11)*opened*(.20+.49*detail)*(.36+.64*flourish);
      float path = dot(printCoord,vec2(.68,-.53)) - mix(-.52,.53,reveal.x);
      float sweep = exp(-path*path*57.) * reveal.y * (.32+.68*detail);
      painted += vec3(.96,.63,.24)*(.73*sweep);
      deposit *= 1. + paintLight*.29*detail;
      deposit = min(.97,deposit);
      float resultAlpha = alpha*(1.-deposit)+deposit;
      color = (color*alpha*(1.-deposit) + painted*deposit)/max(.0001,resultAlpha);
      alpha = resultAlpha;
    #endif
    gl_FragColor = vec4(color,clamp(alpha,0.,.91));
    #include <colorspace_fragment>
  }
`;

export function baubleGlass(geometry, config, finish, turn, strength) {
  const uniforms = {
    tint: { value:new THREE.Color(config.color) },
    lightColor: { value:new THREE.Color(config.light) },
    windowDirection: { value:new THREE.Vector3(-.83,.48,.19).normalize() },
    glow: { value:0 },
    paintMap: { value:emptyPaint },
    paintTurn: { value:new THREE.Vector2(Math.cos(turn), Math.sin(turn)) },
    paintStrength: { value:strength },
    frostedInk: { value:finish === 'frost' ? 1 : 0 },
    paintLight: { value:0 },
    reveal: { value:new THREE.Vector2() },
    stateCue: { value:new THREE.Vector3() },
  };
  const front = new THREE.Mesh(geometry,new THREE.ShaderMaterial({
    vertexShader, fragmentShader, uniforms,
    transparent:true, depthWrite:false, toneMapped:false,
  }));
  const back = new THREE.Mesh(geometry,new THREE.ShaderMaterial({
    vertexShader, fragmentShader, side:THREE.BackSide,
    defines:{BACK_GLASS:true}, uniforms:{...uniforms, tint:{ value:new THREE.Color(config.back) }},
    transparent:true, depthWrite:false, toneMapped:false,
  }));
  front.name = 'crystal-front';
  back.name = 'smoked-inner-glass';
  front.renderOrder = 14;
  back.renderOrder = 8;
  back.scale.setScalar(.988);
  const ready = loadPaint(finish).then(map => { uniforms.paintMap.value = map; });
  return { front, back, uniforms, ready };
}
