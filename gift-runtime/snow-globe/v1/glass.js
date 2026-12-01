import * as THREE from 'three';

export const domeCenter = 1.61;
export const domeRadius = 1.36;
export const domeBottom = 0.56;

const vertexShader = /* glsl */`
  varying vec3 viewNormal;
  varying vec3 viewPosition;
  varying vec3 worldNormal;
  varying vec3 worldPosition;
  void main() {
    vec4 positionInView = modelViewMatrix * vec4(position, 1.0);
    viewPosition = positionInView.xyz;
    viewNormal = normalize(normalMatrix * normal);
    worldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    worldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * positionInView;
  }
`;

const fragmentShader = /* glsl */`
  uniform float ribbons;
  uniform float warmth;
  uniform float glint;
  uniform float daylight;
  uniform float sun;
  uniform vec3 windowDirection;
  varying vec3 viewNormal;
  varying vec3 viewPosition;
  varying vec3 worldPosition;
  varying vec3 worldNormal;
  float lightPanel(vec3 reflected, vec3 axis, vec2 size) {
    vec3 u = normalize(cross(vec3(0.,1.,0.),axis));
    vec3 v = cross(axis,u);
    vec2 xy = vec2(dot(reflected,u),dot(reflected,v)) / size;
    return smoothstep(.69,.93,dot(reflected,axis)) *
      exp(-xy.x * xy.x - pow(abs(xy.y),4.));
  }
  void main() {
    vec3 n = normalize(viewNormal);
    float grazing = 1.0 - max(dot(n, normalize(-viewPosition)), 0.0);
    vec3 nw = normalize(worldNormal);
    vec3 reflected = reflect(normalize(worldPosition-cameraPosition), nw);
    float rim = pow(grazing, 4.7);
    float contour = rim * (.34 + .66*smoothstep(-.68,.58,n.y-n.x*.28));
    float softRim = pow(grazing, 2.0);
    float window = lightPanel(reflected,windowDirection,vec2(.092,.37));
    float windowEdge = lightPanel(reflected,normalize(windowDirection+vec3(.023,-.052,-.15)),vec2(.026,.29));
    float topEdge = lightPanel(reflected,normalize(vec3(-.19,.91,-.38)),vec2(.29,.046));
    float gold = lightPanel(reflected,normalize(vec3(.88,.13,-.46)),vec2(.057,.21));
    float bounce = lightPanel(reflected,normalize(vec3(-.94,-.26,-.25)),vec2(.16,.073));
    float clearPortrait = 1.0 - .72 * smoothstep(.22,.8,n.x) * smoothstep(-.26,.18,n.y);
    float coolAmount = (window*.21 + windowEdge*.34 + topEdge*.19) * glint * ribbons;
    float warmAmount = (gold*.24 + bounce*.15) * ribbons * warmth * clearPortrait;
    float solarGlint = sun * lightPanel(reflected,normalize(windowDirection+vec3(.085,.11,-.13)),vec2(.046,.23)) * ribbons * clearPortrait;
    float outerEdge = daylight * contour * clearPortrait;
    float alpha = .003 + softRim*.018 + contour*.48*clearPortrait + coolAmount + warmAmount + outerEdge*.19 + solarGlint*.29;
    vec3 cool = mix(vec3(.26,.52,.67),vec3(.68,.84,.96),clamp(coolAmount*2.+topEdge*.28,0.,1.));
    vec3 color = mix(cool,vec3(1.,.70,.37),clamp(warmAmount*4.,0.,.93));
    color = mix(color,vec3(.041,.100,.163),clamp(outerEdge*1.30,0.,.83));
    color = mix(color,vec3(1.,.85,.60),clamp(solarGlint*1.4,0.,.85));
    gl_FragColor = vec4(color, min(alpha,.66));
    #include <colorspace_fragment>
  }
`;

export function makeGlass(compact) {
  const geometry = new THREE.SphereGeometry(domeRadius, compact ? 48 : 72, compact ? 30 : 44,
    0, Math.PI * 2, 0, Math.acos((domeBottom - domeCenter) / domeRadius));
  const shader = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: {
    ribbons: { value: 1 }, warmth: { value: .56 }, glint: { value: 1 }, daylight: { value: 0 }, sun: { value: 0 },
    windowDirection: { value: new THREE.Vector3(-.83,.48,.19).normalize() },
  },
    transparent: true, depthWrite: false, toneMapped: false });
  const reflected = new THREE.MeshPhysicalMaterial({ color: 0x8cbdd6, transparent: true,
    opacity: 0.15, metalness: 0.30, roughness: 0.085, clearcoat: 1, clearcoatRoughness: 0.06,
    envMapIntensity: 1.3, depthWrite: false });
  const shell = new THREE.Mesh(geometry, shader);
  shell.name = 'glass-dome';
  shell.position.y = domeCenter;
  shell.renderOrder = 20;
  shell.raycast = () => {};
  return { shell, set(mode) {
    shell.visible = mode !== 'none';
    shell.material = mode === 'reflection' ? reflected : shader;
    shader.uniforms.ribbons.value = mode === 'fresnel' ? 0 : 1;
  }, light(look, warmth) {
    shader.uniforms.windowDirection.value.fromArray(look.reflection).normalize();
    shader.uniforms.glint.value = look.glints;
    shader.uniforms.daylight.value = look.daylight ?? 0;
    shader.uniforms.sun.value = look.sun ?? 0;
    shader.uniforms.warmth.value = warmth;
  } };
}
