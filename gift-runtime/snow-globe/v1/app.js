import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeGlass, domeRadius, domeCenter } from './glass.js';
import { sculpture, temporaryTree, testTransparency, treeHeight, titleExamples } from './sculpture.js';
import { createCameraMotion, wireCameraInput } from './camera.js';
import { makePhotoFrame } from './frame.js';
import { makeDecorations } from './ornaments.js';
import { makeWinterObjects, makeFlurry } from './winter.js';
import { blendLook, environmentPlate, lightLooks } from './lighting.js';
import { createFinale } from './finale.js';
import { testGift } from './gift-data.js';
import { wireGift } from './gift.js';
import { browserGiftProgress } from './progress-storage.js';
import { receiveGift } from './recipient-draft.js';
import { createSound, defaultSoundSelection, hasShortFinale, ornamentPhrases, soundSets } from './audio.js';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const requested = new URLSearchParams(location.search);
const inEditor = requested.get('mode') === 'editor' && window.parent !== window;
const access = new URLSearchParams(location.hash.slice(1));
const ownerPreview = access.has('owner');
const inspecting = access.has('inspection');
const recipientToken = access.get(inspecting ? 'inspection' : ownerPreview ? 'owner' : 'recipient');
const isPublicDemo = /^\/podarki\/[a-z0-9-]+\/demo\/?$/.test(location.pathname)
  || (requested.get('mode') === 'demo' && window.parent !== window && !recipientToken);
if (isPublicDemo && window.parent !== window) {
  THREE.DefaultLoadingManager.onError = () => document.dispatchEvent(new Event('gift-runtime:resource-error'));
}
if (!recipientToken && (!isPublicDemo && !inEditor || inspecting || ownerPreview || access.has('recipient'))) {
  throw new Error('Подарок недоступен.');
}
const handoff = recipientToken ? await receiveGift(recipientToken, ownerPreview, inspecting).catch(error => {
  ui.stage.dataset.giftState = 'error';
  ui.giftLoading.querySelector('[role="status"]').textContent = error.message;
  throw error;
}) : null;
const recipientCreditEnabled = requested.get("credit") === "1" && handoff && !ownerPreview && !inspecting;
const reportGift = event => {
  if (!document.cookie.split('; ').some(c => c.startsWith('slv_advertising_touch='))) return Promise.resolve(false);
  if (inspecting || !handoff || (ownerPreview && event !== 'preview')) return Promise.resolve(false);
  const endpoint = location.pathname.replace(/\/runtime\/.*$/, '/insights');
  return fetch(endpoint+'?event='+event,{method:'POST',headers:{Authorization:'Bearer '+recipientToken},
    keepalive:true,referrerPolicy:'strict-origin'}).then(response => response.ok,()=>false);
};
let opening;
const optionalMilestone = event => {
  if(handoff && !inspecting && !ownerPreview && document.cookie.split('; ').some(c=>c.startsWith('slv_advertising_touch='))) void reportGift(event);
};
document.addEventListener('gift-runtime:first-frame',()=>optionalMilestone('scene'),{once:true});
if (ownerPreview && document.cookie.split('; ').some(cookie=>cookie.startsWith('slv_advertising_touch='))) document.addEventListener('gift-runtime:first-frame',()=>reportGift('preview'),{once:true});
const query = new URLSearchParams({ shot: 'wide', theme: handoff?.theme ?? (requested.get('theme') === 'dawn' ? 'dawn' : 'evening') });
const singleTree = query.get('view') === 'tree';
const ornamentView = query.get('view') === 'ornament';
const topperView = query.get('view') === 'topper';
const objectView = query.get('view') === 'winter';
const preview = singleTree || ornamentView || topperView || objectView;
const recipient = !preview && query.get('mode') !== 'dev';
const draftGift = inEditor ? {id:'editor-session',address:'Снежный шар',sender:'',senderLine:'',letters:new Map(),main:null} : null;
const giftConfig = handoff?.config ?? draftGift ?? (isPublicDemo ? testGift(query.get('gift'),query.get('main')) : null);
const soundTools = false;
const sound = !preview ? createSound({preference:'slovesto-snow-audio-muted'}) : null;
let editorVisible = true, editorTitle = '', sampleRequest;
let immersive = false;
const immersiveChrome = [ui.giftHeading,ui.sceneThemes,ui.giftProgressPanel,
  document.querySelector('.toolbar'),ui.demoDetails,ui.giftBrand,ui.giftRecipientCredit,ui.audioTools];
if (inEditor) {
  document.body.classList.add('recipient-mode', 'editor-scene');
  ui.giftHeading.hidden = false;
  ui.giftTitle.textContent = 'Снежный шар';
}
if (sound) {
  const updateSound = () => {
    for (const button of [ui.toggleSound, ui.letterSound]) {
      button.setAttribute('aria-pressed', String(!sound.muted));
      button.title = sound.muted ? 'Включить звук' : 'Выключить звук';
    }
  };
  updateSound();
  for (const button of [ui.toggleSound, ui.letterSound]) {
    button.hidden = inEditor;
    button.append(ui.soundIcons.content.cloneNode(true));
    button.addEventListener('click', () => {
      sound.toggle();
      updateSound();
    });
  }
  if (soundTools) {
    ui.audioTools.hidden = false;
    const selectors = [ui.ornamentSounds, ui.mainSounds, ui.finaleSounds];
    for (const selector of selectors) {
      for (const [id, label] of Object.entries(soundSets)) {
        const detail = id==='i' && selector===ui.ornamentSounds ? ', одна нота' : '';
        selector.add(new Option(`${id.toUpperCase()} · ${label}${detail}`, id));
      }
    }
    const phrases = document.createElement('optgroup');
    phrases.label = 'Трёхнотный ксилофон';
    for (const [id,label] of Object.entries(ornamentPhrases)) phrases.append(new Option(label,id));
    ui.ornamentSounds.append(phrases);
    ui.ornamentSounds.value = defaultSoundSelection.ornaments;
    ui.mainSounds.value = defaultSoundSelection.gift;
    ui.finaleSounds.value = defaultSoundSelection.finale;
    ui.soundLength.value = defaultSoundSelection.length;
    ui.soundJingle.checked = defaultSoundSelection.jingle;
    const requested = query.get('ornaments');
    if (Object.hasOwn(ornamentPhrases,requested) || Object.hasOwn(soundSets,requested)) ui.ornamentSounds.value = requested;
    function selectSound() {
      const finale = ui.finaleSounds.value;
      ui.soundLengthRow.hidden = !hasShortFinale(finale);
      ui.soundJingleRow.hidden = finale !== 'g';
      sound.select({
        ornaments: ui.ornamentSounds.value, gift: ui.mainSounds.value, finale,
        length: ui.soundLength.value, jingle: ui.soundJingle.checked,
      });
    }
    for (const input of [...selectors, ui.soundLength, ui.soundJingle]) input.addEventListener('change', selectSound);
    selectSound();
  }
  if (!inEditor) sound.prepare();
}
const objectKind = ['snowman','lantern','gifts','base'].includes(query.get('object')) ? query.get('object') : 'snowman';
const compact = matchMedia('(max-width: 610px)').matches;
const classicNear = query.get('near') === 'classic';
const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
let reduceMotion = false;
const denseWinter = query.get('quality') === 'detail';
const propVariant = query.get('assets') === 'original' ? '-original' : '';
const mobileDpr = {legacy:1.45, balanced:1.9, sharp:2.35};
const profile = { compact, dpr: Math.min(devicePixelRatio, compact ? mobileDpr.balanced : 2) };
const nativeDpr = profile.dpr;
const previousDpr = Math.min(devicePixelRatio,compact ? mobileDpr.legacy : 2);
const economyDpr = Math.min(nativeDpr, compact ? .93 : .76);
let frameLimit = 60;
let economy = false;
const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const baseYaw = preview ? THREE.MathUtils.degToRad(Number(query.get('yaw')) || 0) : -0.09;
const basis = './three/examples/jsm/libs/basis/';
const initialZoom = Number(query.get('shot') === 'wide');
const motion = createCameraMotion({ initialZoom, reduced: reduceMotion,
  returnCurve: query.get('curve') === 'quintic' ? (t) => t ** 3 * (10 - t * (15 - 6*t)) : undefined });
await document.fonts.load('700 90px "Globe Lora"', 'Тихая зима slovesto').catch(()=>[]);

const renderer = initRenderer();
const gl = renderer.getContext();
const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info');
const gpu = gl.getParameter(rendererInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
const msaaSamples = gl.getParameter(gl.SAMPLES);
const camera = new THREE.PerspectiveCamera(30, 1, .05, 65);
const roomCamera = preview ? null : camera.clone();
let roomFrameRatio;
const scene = new THREE.Scene();
const center = new THREE.Vector3();
const plate = preview ? undefined : environmentPlate(scene,renderer);
const environment = new RoomEnvironment();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(environment, 0.065, .1, 65, { size: compact ? 128 : 256 }).texture;
scene.environmentIntensity = singleTree ? .39 : preview ? .56 : .43;
environment.dispose();
pmrem.dispose();

function initRenderer() {
  let webgl;
  try { webgl = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' }); }
  catch (error) {
    const failure = new Error('WebGL 2 unavailable', { cause: error });
    failure.name = 'GiftWebGLUnavailable';
    throw failure;
  }
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = preview ? 1.06 : 1.10;
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.domElement.setAttribute('aria-label', 'Перетащите для поворота. Измените масштаб колесом или двумя пальцами. Клавиши со стрелками поворачивают, плюс и минус меняют план.');
  webgl.domElement.tabIndex = 0;
  ui.viewport.append(webgl.domElement);
  return webgl;
}

function directional(color, intensity, x, y, z) {
  const light = new THREE.DirectionalLight(color, intensity);
  light.position.set(x, y, z);
  scene.add(light);
  return light;
}
const key = directional(singleTree ? 0xfff4e8 : 0xffe3bf, singleTree ? 2.1 : 2.01, -3.2, 4.7, 3.0);
const rimLight = directional(0x9dccff, singleTree ? 1.22 : 2.45, 3.3, 3.2, -3.7);
const goldFill = directional(0xffd1a0, preview ? .65 : .35, 2.4, 1.3, 3.7);
const hemisphere = new THREE.HemisphereLight(0xb5d7f6, 0x41332d, preview ? .63 : .40);
scene.add(hemisphere);
const garlandBounce = new THREE.PointLight(0xffbf77, 0, 1.33, 1.9);
garlandBounce.position.set(.05, 1.11, .50);

const starAccent = new THREE.PointLight(0xffc375,0,1.20,2);
starAccent.position.set(-.02,2.54,.25);
const lowerAccent = new THREE.PointLight(0xffab52,0,1.10,2);
lowerAccent.position.set(-.33,1.01,.35);
const { shell, pedestal, treeMount, decor, brass, table, tableShadow, title, setBase,
  ready:baseReady, warmSnow, garlandSnow, reflections, tableSun, tableOak } =
  sculpture(scene, compact, Math.min(16,renderer.capabilities.getMaxAnisotropy()));
if (!preview) shell.add(garlandBounce,starAccent,lowerAccent);
const dome = makeGlass(compact);
const tests = testTransparency(shell);
const ornaments = !singleTree ? makeDecorations(decor, compact && !ornamentView, query.get('edition'),query.get('cue')) : undefined;
const winter = !preview || (objectView && ['gifts','snowman','lantern'].includes(objectKind))
  ? makeWinterObjects(shell, denseWinter) : undefined;
const flurry = !preview ? makeFlurry(shell, compact) : undefined;
decor.visible = false;
const photo = !preview ? makePhotoFrame(scene, brass) : undefined;
photo?.setPresence(1);
let photoReady = false;
let currentPhoto, photoRequest=0, demoFileUrl;
let frameRatio = 1.15;
function assignOption(element, value) {
  if ([...element.options].some((option) => option.value === value)) element.value = value;
}
assignOption(ui.photo, query.get('photo'));
if (giftConfig?.photo && !query.has('photo')) assignOption(ui.photo,giftConfig.photo);
if (!recipient) assignOption(ui.frameSize, query.get('frame'));
assignOption(ui.plaque, query.get('plaque'));
assignOption(ui.baseFinish, query.get('base'));
assignOption(ui.motionMode, query.get('motion'));
assignOption(ui.letterLayout, query.get('letter'));
assignOption(ui.lidMode, query.get('lid'));
assignOption(ui.ornamentState, query.get('state'));
assignOption(ui.ornamentTarget, query.get('target'));
assignOption(ui.topperStyle, query.get('topper'));
ornaments?.setState(ui.ornamentState.value,Number(ui.ornamentTarget.value));
if (query.has('starLight') && Number.isFinite(Number(query.get('starLight')))) {
  ui.starLight.value = String(THREE.MathUtils.clamp(Number(query.get('starLight')),0,100));
}
assignOption(ui.artLook, query.get('theme') === 'dawn' ? 'b' : query.get('theme') === 'evening' ? 'c' : query.get('look'));
assignOption(ui.renderQuality, query.get('quality'));
function applyFrameSize() {
  frameRatio = Number(ui.frameSize.value);
  photo?.setSize(frameRatio);
}
async function applyPhoto(requested=ui.photo.value, localSource) {
  if (!photo) return false;
  const request = ++photoRequest;
  const ok = await photo.setPhoto(requested,localSource);
  if (!ok || photoRequest!==request) return false;
  photoReady=true;
  currentPhoto=requested;
  ui.openPhoto.hidden=!recipient || (inEditor && requested!=='custom');
  const landscape = !['portrait','custom'].includes(requested);
  ui.openPhoto.textContent = landscape ? 'Открыть пейзаж' : 'Открыть фото';
  ui.demoSwap.textContent = landscape ? 'Вернуть фото в рамку' : 'Показать зимний пейзаж';
  return true;
}
applyFrameSize();
const initialPhoto = handoff?.photo ? applyPhoto('custom',handoff.photo.frame) : applyPhoto();
ui.frameSize.addEventListener('change', applyFrameSize);
ui.photo.addEventListener('change', ()=>applyPhoto());
if (recipient && !handoff && giftConfig?.letters.size===7 && giftConfig.main) {
  ui.demoDetails.hidden=false;
  ui.demoSwap.addEventListener('click',()=>{
    ui.demoStatus.hidden=true;
    if (['portrait','custom'].includes(currentPhoto)) applyPhoto('winter');
    else applyPhoto(demoFileUrl?'custom':'portrait',demoFileUrl);
  });
  ui.demoChoose.addEventListener('click',()=>ui.demoFile.click());
  ui.demoFile.addEventListener('change',async()=>{
    const file=ui.demoFile.files[0];
    ui.demoFile.value='';
    if (!file) return;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>16*1024*1024) {
      ui.demoStatus.textContent='Выбери JPG, PNG или WebP размером до 16 МБ';
      ui.demoStatus.hidden=false;
      return;
    }
    ui.demoChoose.disabled=ui.demoSwap.disabled=true;
    const url=URL.createObjectURL(file);
    try {
      if (await applyPhoto('custom',url)) {
        if (demoFileUrl) URL.revokeObjectURL(demoFileUrl);
        demoFileUrl=url;
        ui.demoStatus.textContent='Фото в рамке. Оно открыто только в этом браузере.';
      } else {
        URL.revokeObjectURL(url);
        ui.demoStatus.textContent='Не удалось открыть фото. Попробуй другой файл.';
      }
      ui.demoStatus.hidden=false;
    } finally { ui.demoChoose.disabled=ui.demoSwap.disabled=false; }
  });
}
function plaqueTitle() { return inEditor ? editorTitle || 'Снежный шар' : query.get('title')?.trim().slice(0,80) ||
  (recipient ? giftConfig.title : titleExamples[Number(ui.plaque.value)]); }
function applyTitle() { title(plaqueTitle(),inEditor); }
applyTitle();
ui.plaque.addEventListener('change', applyTitle);
function changeBase() {
  setBase(ui.baseFinish.value);
  photo?.setFinish(ui.baseFinish.value);
}
changeBase();
ui.baseFinish.addEventListener('change',changeBase);
function applyMotion() {
  reduceMotion = !recipient && ui.motionMode.value === 'still';
  motion.setReduced(reduceMotion,performance.now());
  ui.stage.dataset.motion = reduceMotion ? 'still' : 'gentle';
}
applyMotion();
ui.motionMode.addEventListener('change', applyMotion);
ui.resetAngle.addEventListener('click', () => motion.reset(performance.now()));
shell.add(dome.shell);

if (preview) {
  for (const item of shell.children) item.visible = item === treeMount;
  table.visible = tableShadow.visible = false;
  scene.background = new THREE.Color(0x313d46);
  ui.shot.hidden = true;
  ui.artLook.hidden = ui.finaleToggle.hidden = true;
}
if (ornamentView) {
  const index = THREE.MathUtils.clamp(Math.floor(Number(query.get('ornament'))) || 1, 1, ornaments.ornaments.length);
  const { group } = ornaments.ornaments[index - 1];
  scene.add(group);
  ui.stage.dataset.ornament = String(index);
  ui.gesture.textContent = group.name;
  ui.checks.hidden = true;
}
if (topperView) {
  scene.add(ornaments.topper);
  ui.stage.dataset.ornament = 'topper';
  ui.gesture.textContent = ui.topperStyle.value === 'b' ? 'Ажурная звезда' : 'Хрустальная звезда';
  ui.checks.hidden = true;
}
if (objectView) {
  if (objectKind === 'base') {
    scene.add(pedestal);
    pedestal.visible=true;
  } else if (objectKind === 'gifts') for (const [i, gift] of winter.gifts.entries()) {
    scene.add(gift);
    gift.position.x = [-.099,.219,-.347,.406][i];
    gift.position.z = [.082,-.021,.031,.081][i];
    gift.position.y -= .61;
  }
  else {
    const object = winter[objectKind];
    scene.add(object);
    object.position.set(0,0,0);
  }
  ui.stage.dataset.ornament = objectKind;
  ui.gesture.textContent = { snowman:'Снеговик', lantern:'Зимний фонарь', gifts:'Подарки',
    base:'Основание' }[objectKind];
  ui.checks.hidden = true;
}

const ktx = new KTX2Loader().setTranscoderPath(basis).setWorkerLimit(compact ? 1 : 2).detectSupport(renderer);
const loader = new GLTFLoader().setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
const loadedProps=new Set();
function requiredProps() {
  if (!preview) return ['snowman','cottage','fawn'];
  if (objectView && objectKind==='snowman') return ['snowman'];
  if (ornamentView) {
    const kind=ornaments.ornaments[Number(ui.stage.dataset.ornament)-1].config.kind;
    if (['cottage','fawn'].includes(kind)) return [kind];
  }
  return [];
}
const propLoads=Promise.all(requiredProps().map(async (kind)=>{
  try {
    const path = 'assets/stage4-'+kind+propVariant+'.glb';
    const result=await loader.loadAsync(path);
    if(kind==='snowman') winter.useSnowman(result.scene);
    else ornaments.useMiniature(kind,result.scene);
    loadedProps.add(kind);
  } catch (error) {
    throw new Error('Missing scene model: ' + kind, { cause: error });
  }
})).then(()=>{
  ui.stage.dataset.props=[...loadedProps].sort().join(',');
  applyLight();
});
let current, currentRequest, config, activeTree = 'scaffold', hitCount = 0;
let currentStats = { fps: 0, ms: 0, p95Ms: 0, calls: 0, triangles: 0, bytes: 0, loadMs: 0 };
let framesRendered = 0;
let draws = [], last, nextDraw;
let slowWindows = 0;
let fastWindows = 0;
function resetFrameTiming() {
  last = nextDraw = undefined;
  draws = [];
  slowWindows = fastWindows = 0;
}
const finale=createFinale();
let transformation=finale.step(0,false);
let pose = motion.sample(performance.now()), lighting = 0;
let look = lightLooks.c;
let motionSnow = false;
let warmed = false;
let fullFinale = false;
let giftCelebration = false;
let readTarget = 0;
let readLight = 0;
const finaleQuiet = () => reduceMotion && !fullFinale;

ui.lighting.checked = query.get('lit') === '1';
ui.lanternLight.checked = query.get('lantern') !== '0';
ui.flurry.checked = query.get('snow') === '1';
lighting = Number(ui.lighting.checked);
finale.show(ui.lighting.checked);
transformation=finale.step(0,reduceMotion);
function applyLight() {
  const wave = transformation.mode==='playing' ? transformation.wave : lighting;
  const star = transformation.mode==='playing' ? transformation.star : lighting;
  const festive = giftCelebration ? transformation.light : 0;
  ornaments?.lightUp(lighting, preview ? 1 : look.garland, economy,wave,readLight,festive);
  ornaments?.lightTopper((.11 + star * .89) * Number(ui.starLight.value)/100, economy);
  winter?.setLight(ui.lanternLight.checked, lighting, preview ? 1 : look.lantern);
  warmSnow.value = ui.lanternLight.checked ? (.86 + lighting * .57) * look.lantern : 0;
  garlandSnow.value = (.29 + .50 * readLight + lighting * 1.35) * look.garland;
  if (preview) return;
  const lantern = +ui.lanternLight.checked;
  key.intensity = look.key[1] * (1 - lighting * .14);
  rimLight.intensity = look.rim[1] * (1 - lighting * .10);
  goldFill.intensity = look.fill[1] + lighting * .48;
  hemisphere.intensity = look.sky[2] * (1 - lighting * .17);
  garlandBounce.intensity = (.07 + .27 * readLight + .58 * lighting + .21 * wave) * look.garland;
  starAccent.intensity = (.025 + .62 * star + .10 * readLight) * look.garland;
  lowerAccent.intensity = (.027 + .23 * readLight + .65 * lighting) * look.garland;
  const waveY = THREE.MathUtils.lerp(2.44,1.06,wave);
  garlandBounce.position.set(.10,waveY,.45);
  renderer.toneMappingExposure = look.exposure;
  scene.environmentIntensity = look.environment - lighting * .09;
  scene.backgroundIntensity = look.background - lighting * .11;
  reflections.value.set(look.table[0] * (.70 + lighting * .18 + lantern * .27), look.table[1]);
  tableSun.value = look.sun;
  tableOak.value = look.oak;
  flurry.light(look.daylight);
  dome.light(look, (.29 + lighting * .62 + lantern * .14) * look.lantern);
}
const themeButtons = [...ui.sceneThemes.querySelectorAll('button')];
const themeDuration = 720;
let currentPlate, lookTransition, latestLook = 0;
function setLookLights(settings) {
  look = settings;
  for (const [light, settings] of [[key,look.key],[rimLight,look.rim],[goldFill,look.fill]]) {
    light.color.setHex(settings[0]);
    light.position.fromArray(settings, 2);
  }
  hemisphere.color.setHex(look.sky[0]);
  hemisphere.groundColor.setHex(look.sky[1]);
  applyLight();
}
function commitLook(picture) {
  currentPlate = picture;
  plate.set(picture);
  const isDawn = picture.id.startsWith('dawn-');
  const mode = isDawn ? 'b' : 'c';
  ui.artLook.value = ui.stage.dataset.look = mode;
  if (isDawn) ui.stage.dataset.dawn = picture.id.slice(-1);
  else delete ui.stage.dataset.dawn;
  for (const button of themeButtons) button.setAttribute('aria-pressed',String(button.dataset.look===mode));
  setLookLights(lightLooks[picture.id]);
}
function advanceLook(now) {
  if (!lookTransition) return;
  const { since, to, finish } = lookTransition;
  if (now - since >= themeDuration) {
    commitLook(to);
    lookTransition = null;
    finish();
    return;
  }
  const t = THREE.MathUtils.smoothstep(now-since,0,themeDuration);
  plate.blend(t);
  setLookLights(blendLook(lightLooks[currentPlate.id],lightLooks[to.id],t));
}
async function applyLook(id) {
  if (!plate) return false;
  const request = ++latestLook;
  const picture = await plate.load(id);
  if (!picture || request!==latestLook) return false;
  if (lookTransition) await lookTransition.done;
  if (request!==latestLook) return false;
  if (currentPlate===picture) return true;
  if (!currentPlate || !warmed) commitLook(picture);
  else {
    plate.set(currentPlate,picture);
    let finish;
    const done = new Promise(resolve=>{ finish = resolve; });
    lookTransition = { since: performance.now(), to: picture, done, finish };
    await done;
  }
  return request===latestLook;
}
const idForTheme = mode=>mode==='b' ? 'dawn-c' : 'evening-alpine';
const lookReady = plate && applyLook(idForTheme(ui.artLook.value)).then(applied=>applied || applyLook('dawn-c'));
lookReady?.then(()=>{ ui.sceneThemes.hidden = !recipient || Boolean(handoff); });
async function switchTheme(mode) {
  if (!await applyLook(idForTheme(mode))) return;
  const url = new URL(location.href);
  url.searchParams.set('theme',mode==='b' ? 'dawn' : 'evening');
  history.replaceState(history.state,'',url);
}
for (const button of themeButtons) {
  button.addEventListener('click',()=>{
    if (inEditor) window.parent.postMessage({type:'globe-editor:theme-chosen',
      value:button.dataset.look==='b' ? 'dawn' : 'evening'}, location.origin);
    switchTheme(button.dataset.look);
  });
}
applyLight();
function applyTopper() { ornaments?.setTopper(ui.topperStyle.value); }
applyTopper();
ui.topperStyle.addEventListener('change',applyTopper);
ui.starLight.addEventListener('input',applyLight);
ui.artLook.addEventListener('change',()=>switchTheme(ui.artLook.value));
const phaseLabels={ordinary:'Обычный вид',star:'Зажигается звезда',wave:'Свет спускается по ёлке',
  warmth:'Разгорается тёплый свет',rock:'Шар покачивается',lift:'Снег поднимается',swirl:'Снег кружится',
  settle:'Снег оседает',complete:'Финальное свечение'};
let lastPhase;
function setImmersive(active) {
  if (immersive === active) return;
  immersive = active;
  document.body.classList.toggle('finale-immersive',active);
  const focused = document.activeElement;
  for (const element of immersiveChrome) element.inert = active;
  if (active && immersiveChrome.some(element=>element.contains(focused))) {
    renderer.domElement.focus({preventScroll:true});
  }
}
function showFinaleState() {
  const {phase,mode}=transformation;
  gift?.setFinaleMode(mode,phase,transformation.kind);
  setImmersive(recipient && mode==='playing' && transformation.kind==='full' && giftCelebration);
  if (lastPhase===phase) return;
  lastPhase=phase;
  ui.stage.dataset.finale=phase;
  ui.finaleStatus.value=phaseLabels[phase];
  ui.lighting.checked=mode==='complete';
  ui.finaleToggle.setAttribute('aria-pressed',String(mode!=='ordinary'));
  ui.finaleToggle.textContent=mode==='playing'?'Остановить':mode==='complete'?'Обычный вид':'Преображение';
}
function startFinale({ full = false, shake = false, replay = false } = {}) {
  if (!warmed) return;
  if (replay) finale.reset();
  if (!finale.play(shake?'shake':'full')) return;
  fullFinale = full || shake;
  giftCelebration = Boolean(gift?.progress.finished);
  flurry?.reset();
  ui.stage.dataset.finaleMotion = finaleQuiet() ? 'quiet' : 'full';
  ui.lighting.checked=false;
  ui.flurry.checked=false;
  transformation = finale.step(0,finaleQuiet());
  lighting = transformation.light;
  applyLight();
  showFinaleState();
  if (shake) { sound?.stop(); sound?.play('shake'); }
  else sound?.finale({limit:finaleQuiet() ? 3.5 : undefined,
    elapsed:() => transformation.mode==='playing' && transformation.kind==='full' ? transformation.elapsed : null});
}
function freezeCamera() {
  const now=performance.now();
  motion.hold(now);
  motion.scale(motion.sample(now).zoom,now,0);
}
const resumeCamera = () => motion.release(performance.now());
let editorPhoto, editorPhotoVersion = 0;
const gift = giftConfig ? wireGift({config:giftConfig, ui, ornaments, recipient, draft:inEditor,
  progressStorage:inEditor || ownerPreview || inspecting ? undefined : browserGiftProgress(handoff ? 'recipient' : 'demo'), reduced:()=>reduceMotion,
  onOpen:()=>{ if (handoff && !ownerPreview) opening ??= reportGift('opened'); },
  onCompleted:async()=>{ optionalMilestone("read"); if (handoff && !ownerPreview && (await opening || await reportGift('opened'))) await reportGift('completed'); },
  startFinale, mayInteract:()=>warmed && (transformation.mode !== 'playing' ||
    transformation.elapsed >= (transformation.kind==='shake' ? 2.6 : 6.75)),
  freezeCamera,
  resumeCamera,
  anchor: id=>id==='main' ? mainGiftPoint() : projectHits().find(hit=>hit.id===id),
  sceneEdges:()=>({left:worldToScreen(shell.localToWorld(new THREE.Vector3(-domeRadius,domeCenter,.43))).x,
    right:photoBounds()?.right ?? innerWidth}),
  restart:()=>{
    if (handoff && !ownerPreview && !inspecting) {
      // Recreate the document and its WebGL context after the native dialog closes.
      gift.progress.reset();
      sound?.stop();
      window.top.location.reload();
      return false;
    }
    resetGift({keepCamera:inEditor});
    resetFrameTiming();
  },
  onSampleClose: inEditor ? () => window.parent.postMessage({type:'globe-editor:sample-done'}, location.origin) : undefined,
  sound,
  onChange:(fraction)=>{
    readTarget = fraction;
    if (!warmed) readLight = fraction;
    applyLight();
  }}) : null;
if (gift?.progress.finished) {
  giftCelebration = true;
  finale.show(true);
  transformation = finale.step(0,reduceMotion);
  lighting = 1;
  applyLight();
}
showFinaleState();
ui.giftReplay.addEventListener('click',()=>startFinale({full:true,replay:true}));
ui.giftShake.addEventListener('click',()=>startFinale({shake:true}));
function viewPhoto() {
  if (inEditor && !editorPhoto) return;
  const title = ['portrait','custom'].includes(currentPhoto) ? 'Фотография' : 'Зимний пейзаж';
  gift?.openPhoto(handoff?.photo?.full || editorPhoto?.full || photo?.source,title);
}
ui.openPhoto.addEventListener('click',viewPhoto);
function resetFinale() {
  sound?.stop();
  setImmersive(false);
  finale.reset();
  fullFinale=false;
  giftCelebration=false;
  flurry?.reset();
  ui.lighting.checked=false;
  ui.flurry.checked=false;
}
ui.playFinale.addEventListener('click',() => { ui.checks.open=false; startFinale(); });
ui.replayFinale.addEventListener('click',() => { ui.checks.open=false; startFinale({replay:true}); });
function resetGift({keepCamera = false} = {}) {
  resetFinale();
  transformation=finale.step(0,reduceMotion);
  lighting=readLight=readTarget=0;
  if (!keepCamera) {
    const now=performance.now();
    motion.turn(0,now,0);
    motion.scale(initialZoom,now,0);
    pose=motion.sample(now);
    moveCamera();
    updateShotLabel();
  }
  shell.rotation.set(0,0,0);
  shell.position.y=0;
  motionSnow=false;
  winter?.updateGift(0,false,0,true,false);
  if (gift) {
    ornaments?.setState('decorative',0);
    gift.reset();
    ui.ornamentState.value=ornaments.getState(Number(ui.ornamentTarget.value));
  } else {
    ornaments?.setState('decorative',0);
    ui.ornamentState.value='decorative';
  }
  applyLight();
  showFinaleState();
}
ui.resetFinale.addEventListener('click',resetGift);
ui.lighting.addEventListener('change', () => {
  sound?.stop();
  finale.show(ui.lighting.checked);
  ui.flurry.checked=false;
});
ui.finaleToggle.addEventListener('click', () => {
  if (transformation.mode==='ordinary') startFinale();
  else resetFinale();
});
ui.lanternLight.addEventListener('change',applyLight);
ui.ornamentState.addEventListener('change',() => {
  ornaments?.setState(ui.ornamentState.value,Number(ui.ornamentTarget.value));
  applyLight();
});
ui.ornamentTarget.addEventListener('change',() => {
  if (ornaments) ui.ornamentState.value=ornaments.getState(Number(ui.ornamentTarget.value));
});
function updateShotLabel() {
  const wide = motion.sample(performance.now()).zoomTo >= .57;
  ui.shot.textContent = wide ? 'Ближний план' : 'Общий план';
  ui.stage.dataset.plan = wide ? 'wide' : 'near';
}
updateShotLabel();
ui.shot.addEventListener('click', () => {
  const now = performance.now();
  motion.scale(motion.sample(now).zoomTo < .57 ? 1 : 0, now);
  updateShotLabel();
});

function positionCamera(view, zoom, angle) {
  const yaw = baseYaw + angle;
  const near = Math.max(1.72, (compact ? (classicNear ? 1.60 : 1.445) : 1.50) / view.aspect);
  const wide = Math.max(1.96 + Math.max(0, frameRatio - 1) * .87,
    ((compact ? 2.22 : 2.08) + (frameRatio - 1) * .55) / view.aspect);
  const objectVertical = {snowman:.49,lantern:.26,gifts:.35,base:.69}[objectKind];
  const vertical = singleTree ? Math.max(1.35, 1.03 / view.aspect)
    : ornamentView ? Math.max(.200, .166 / view.aspect)
    : topperView ? Math.max(.224,.214/view.aspect)
    : objectView ? Math.max(objectVertical, ({gifts:.54,base:1.19,snowman:.53,lantern:.21}[objectKind])/view.aspect)
    : THREE.MathUtils.lerp(near, wide, zoom);
  const distance = vertical / Math.tan(THREE.MathUtils.degToRad(view.fov / 2));
  const elevation = objectView && objectKind === 'gifts' ? .24 : preview ? .057 : THREE.MathUtils.lerp(.133, .083, zoom);
  if (ornamentView) center.set(0, .014, 0);
  else if (topperView) center.set(0, -.015, 0);
  else if (objectView) center.set(0, {snowman:.38,lantern:.19,gifts:.135,base:.293}[objectKind], 0);
  else if (singleTree) center.set(0, 1.68, 0);
  else center.set(THREE.MathUtils.lerp(compact ? (classicNear ? .26 : .15) : 0, compact ? .43 : .48, zoom),
    THREE.MathUtils.lerp(1.41, 1.47 + (frameRatio-1)*.25, zoom), -.22 * zoom);
  if (inEditor && compact && document.body.dataset.editorDesktop!=='true') center.y += .14 * zoom;
  view.position.set(center.x + Math.sin(yaw) * distance, center.y + distance * elevation, center.z + Math.cos(yaw) * distance);
  view.lookAt(center);
  view.updateMatrixWorld();
}
function moveCamera() {
  positionCamera(camera, pose.zoom, pose.angle);
  if (roomCamera && (roomCamera.aspect!==camera.aspect || roomFrameRatio!==frameRatio)) {
    roomCamera.aspect = camera.aspect;
    roomCamera.updateProjectionMatrix();
    positionCamera(roomCamera,1,0);
    plate.reference(roomCamera);
    roomFrameRatio = frameRatio;
  }
}
let canvasWidth, canvasHeight, canvasDpr;
function sizeCanvas() {
  const { clientWidth: width, clientHeight: height } = ui.viewport;
  if (!width || !height) return;
  const layoutChanged = width !== canvasWidth || height !== canvasHeight;
  if (layoutChanged || canvasDpr !== profile.dpr) {
    renderer.setDrawingBufferSize(width, height, profile.dpr);
    canvasWidth = width;
    canvasHeight = height;
    canvasDpr = profile.dpr;
  }
  if (layoutChanged) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  flurry?.quality(economy, height, profile.dpr);
  moveCamera();
}
new ResizeObserver(sizeCanvas).observe(ui.viewport);

function setQuality(dpr, cap) {
  profile.dpr = dpr;
  frameLimit = cap;
  economy = cap === 30 || dpr < previousDpr * .81;
  ui.renderScale.textContent = `${nf.format(dpr)}× · ${cap} FPS`;
  resetFrameTiming();
  sizeCanvas();
  applyLight();
}
function updateQuality() {
  const quality = ui.renderQuality.value;
  if (quality === 'eco') setQuality(economyDpr, 30);
  else if (compact && Object.hasOwn(mobileDpr,quality)) setQuality(Math.min(devicePixelRatio,mobileDpr[quality]),60);
  else setQuality(nativeDpr, 60);
}
updateQuality();
ui.renderQuality.addEventListener('change', updateQuality);

function updateGlass() { dome.set(preview ? 'none' : ui.glass.value); }
if ([...ui.glass.options].some((option) => option.value === query.get('glass'))) ui.glass.value = query.get('glass');
updateGlass();
ui.glass.addEventListener('change', updateGlass);

function updateTest() {
  tests.root.visible = !preview && ui.transparency.checked;
  ui.hit.hidden = true;
}
ui.transparency.checked = query.get('test') === '1';
updateTest();
ui.transparency.addEventListener('change', updateTest);

function setNotice(message) {
  ui.status.hidden = !message;
  ui.status.textContent = message || '';
}

function releaseTree(root) {
  const resources = new Set(), images = new Set();
  root.traverse((node) => {
    if (node.geometry) resources.add(node.geometry);
    for (const material of [node.material].flat().filter(Boolean)) {
      resources.add(material);
      for (const value of Object.values(material)) {
        if (!value?.isTexture) continue;
        resources.add(value);
        if (typeof value.image?.close === 'function') images.add(value.image);
      }
    }
  });
  for (const resource of resources) resource.dispose();
  for (const image of images) image.close();
}

function setTree(root, item, bytes, loadMs) {
  root.rotation.y = THREE.MathUtils.degToRad(item?.rotation || 0);
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root, true);
  const dimensions = bounds.getSize(new THREE.Vector3());
  const middle = bounds.getCenter(new THREE.Vector3());
  const scale = Math.min(treeHeight / (dimensions.y || 1), 1.85 / Math.max(dimensions.x, dimensions.z, .001));
  root.scale.setScalar(scale);
  root.position.set(-middle.x * scale, -bounds.min.y * scale, -middle.z * scale);
  const actualHeight = scale * dimensions.y;
  if (current) {
    treeMount.remove(current);
    releaseTree(current);
  }
  treeMount.add(root);
  if (!preview) {
    ornaments.align(root, actualHeight);
    decor.visible = true;
  }
  current = root;
  activeTree = item?.id || 'scaffold';
  currentStats.bytes = bytes;
  currentStats.loadMs = loadMs;
  ui.bytes.textContent = bytes ? `${nf.format(bytes / 1e6)} МБ` : '—';
  ui.load.textContent = bytes ? `${nf.format(loadMs)} мс` : '—';
  ui.stage.dataset.tree = activeTree;
}

async function loadTree(id) {
  currentRequest?.abort();
  const controller = new AbortController();
  currentRequest = controller;
  const item = config.trees.find((tree) => tree.id === id);
  if (!item) {
    if (!current || activeTree !== 'scaffold') setTree(temporaryTree(), undefined, 0, 0);
    ui.stage.ariaBusy = 'false';
    setNotice();
    return;
  }
  ui.stage.ariaBusy = 'true';
  const start = performance.now();
  try {
    const response = await fetch(item.path, { signal: controller.signal });
    if (!response.ok) throw new Error(`GLB HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    controller.signal.throwIfAborted();
    const gltf = await loader.parseAsync(buffer, 'assets/');
    if (controller.signal.aborted) { releaseTree(gltf.scene); return; }
    setTree(gltf.scene, item, buffer.byteLength, performance.now() - start);
    setNotice();
  } catch (error) {
    if (controller.signal.aborted) return;
    ui.tree.value = activeTree;
    throw error;
  } finally {
    if (!controller.signal.aborted) ui.stage.ariaBusy = 'false';
  }
}

function projectHits() {
  if (preview || (!tests.root.visible && (!decor.visible || (!gift && pose.zoom > .34)))) return [];
  const rect = renderer.domElement.getBoundingClientRect();
  const targets = tests.root.visible ? tests.targets : ornaments.ornaments.map(({ group }) => group)
    .filter(group => !gift || gift.hasLetter(group.userData.ornamentId));
  return targets.map((object) => {
    const position = object.getWorldPosition(new THREE.Vector3()).project(camera);
    return { label: object.name, id: object.userData.ornamentId, x: rect.left + (.5 + position.x / 2) * rect.width,
      y: rect.top + (.5 - position.y / 2) * rect.height, minDiameter: 44 };
  });
}

const pointerRay = new THREE.Raycaster();
function worldToScreen(world) {
  const rect = renderer.domElement.getBoundingClientRect();
  world.project(camera);
  return {x:rect.left + (.5 + world.x * .5) * rect.width, y:rect.top + (.5 - world.y * .5) * rect.height};
}
function mainGiftPoint() {
  return winter?.gifts[0] && worldToScreen(winter.gifts[0].localToWorld(new THREE.Vector3(0,.155,.10)));
}
function mainGiftBounds() {
  const box=winter?.gifts[0];
  if (!box) return null;
  const [w,h,d]=box.userData.hitSize;
  const points=[-1,1].flatMap(x=>[0,h].flatMap(y=>[-1,1].map(z=>
    worldToScreen(box.localToWorld(new THREE.Vector3(x*w/2,y,z*d/2))))));
  const near=mainGiftPoint();
  return { left:Math.min(near.x-33,...points.map(p=>p.x-9)), right:Math.max(near.x+33,...points.map(p=>p.x+9)),
    top:Math.min(near.y-31,...points.map(p=>p.y-8)), bottom:Math.max(near.y+31,...points.map(p=>p.y+8)) };
}
function photoBounds() {
  if (!photo?.stand.visible) return null;
  const {width,height} = photo.image.geometry.parameters;
  const points = [-1,1].flatMap(x => [-1,1].map(y =>
    worldToScreen(photo.image.localToWorld(new THREE.Vector3(x * width / 2,y * height / 2,0)))));
  return { left:Math.min(...points.map(p=>p.x)), right:Math.max(...points.map(p=>p.x)),
    top:Math.min(...points.map(p=>p.y)), bottom:Math.max(...points.map(p=>p.y)) };
}
function hitInnerObject(x, y) {
  if (gift?.locked) return;
  if (immersive) return;
  if (gift?.mainAvailable()) {
    const area = mainGiftBounds();
    if (x>=area.left && x<=area.right && y>=area.top && y<=area.bottom && gift.request('main')) return;
  }
  // Screen-space hit areas stay usable through the dome and beyond the visible glass rims.
  const target = projectHits().map((candidate) => ({ ...candidate, distance: Math.hypot(candidate.x - x, candidate.y - y) }))
    .filter((candidate) => candidate.distance <= candidate.minDiameter / 2).sort((first, second) => first.distance - second.distance)[0];
  ui.hit.hidden = !target;
  if (target && (!inEditor || draftGift.letters.has(target.id))) {
    ui.hit.value = `Нажатие · ${target.label}`;
    ui.stage.dataset.hit = target.label;
    hitCount++;
    if (!tests.root.visible) gift?.request(target.id);
  } else {
    delete ui.stage.dataset.hit;
    if (gift && photoReady && (!inEditor || editorPhoto)) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerRay.setFromCamera(new THREE.Vector2((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2),camera);
      if (pointerRay.intersectObject(photo.image).length) viewPhoto();
    }
  }
}

wireCameraInput(renderer.domElement, motion, { onTap: hitInnerObject, onZoom: updateShotLabel, locked:()=>gift?.locked });

await Promise.all([propLoads,baseReady,photo?.ready,winter?.ready,ornaments?.ready,
  lookReady.then(ready=>{ if (!ready) throw new Error('Background could not be loaded'); }),
  initialPhoto.then(ready=>{ if (!ready) throw new Error('Photo could not be loaded'); })]);
if (ornamentView || topperView || objectView) {
  ui.stage.ariaBusy = 'false';
  setNotice();
} else {
  const treeFile = await fetch('./trees.json');
  if (!treeFile.ok) throw new Error('Tree manifest could not be loaded');
  config = await treeFile.json();
  for (const item of config.trees) ui.tree.append(new Option(item.label, item.id));
  const requested = config.trees.some((item) => item.id === query.get('tree')) ? query.get('tree') : config.selected;
  ui.tree.value = requested || 'scaffold';
  ui.tree.addEventListener('change', () => { loadTree(ui.tree.value); });
  await loadTree(ui.tree.value);
  const restore=flurry.prepare();
  ornaments.lightUp(1,look.garland,economy,1,1);
  ornaments.lightTopper(1,economy);
  if (gift) winter.updateGift(1,true,0,true);
  const preparation=renderer.compileAsync(scene,camera);
  if (gift) winter.updateGift(0,false,0,true);
  restore();
  applyLight();
  await preparation;
  warmed=true;
  ui.finaleToggle.disabled=ui.playFinale.disabled=ui.replayFinale.disabled=false;
  if (sampleRequest) { gift.request(sampleRequest,true);sampleRequest=undefined; }
  if (!inEditor) setTimeout(() => sound?.prepare({finale:true}), 0);
}

document.addEventListener('visibilitychange',resetFrameTiming);

if (inEditor) {
  let letterVersion, runActive = false;
  const releasePhoto = urls => {
    if (urls) for (const url of Object.values(urls)) URL.revokeObjectURL(url);
  };
  async function setEditorPhoto(image) {
    if (image && !(image.frame instanceof Blob && image.full instanceof Blob)) return;
    const version = ++editorPhotoVersion;
    const urls = image ? {frame:URL.createObjectURL(image.frame),full:URL.createObjectURL(image.full)} : null;
    const applied = await (urls ? applyPhoto('custom',urls.frame) : applyPhoto('winter'));
    if (!applied || version !== editorPhotoVersion) { releasePhoto(urls); return; }
    releasePhoto(editorPhoto);
    editorPhoto = urls;
  }
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const {type,value} = event.data ?? {};
    if (type === 'globe-editor:text' && value) {
      const field = key => typeof value[key] === 'string' ? Array.from(value[key]).slice(0,50).join('') : '';
      const newTitle = field('title');
      draftGift.address=field('recipient')||'Снежный шар';
      draftGift.sender=field('sender');
      ui.giftSender.textContent = draftGift.sender;
      ui.giftTitle.textContent = draftGift.address;
      if (editorTitle !== newTitle) { editorTitle = newTitle; applyTitle(); }
    } else if (type === 'globe-editor:theme' && (value === 'dawn' || value === 'evening')) {
      switchTheme(value === 'dawn' ? 'b' : 'c');
    } else if (type === 'globe-editor:photo') {
      setEditorPhoto(value);
    } else if (type === 'globe-editor:letters' && Array.isArray(value?.letters)) {
      const version = JSON.stringify(value);
      if (version===letterVersion) return;
      letterVersion=version;
      gift.update(new Map(value.letters),value.main);
      resetGift({keepCamera:true});
    } else if (type === 'globe-editor:sample' && draftGift.letters.has(value)) {
      if (warmed) gift.request(value,true);
      else sampleRequest=value;
    } else if (type === 'globe-editor:cancel-sample') {
      sampleRequest=undefined;
      gift.cancelSample();
    } else if (type === 'globe-editor:activate-draft' || (type === 'globe-editor:restart' && runActive)) {
      resetGift({keepCamera:true});
    } else if (type === 'globe-editor:layout' && value) {
      const showingDesktop = String(value.desktop === true);
      if (document.body.dataset.editorDesktop!==showingDesktop) {
        document.body.dataset.editorDesktop=showingDesktop;
        roomFrameRatio=undefined;
      }
      const wasRunning=runActive;
      runActive=value.running===true;
      gift.setRunning(runActive);
      for (const button of [ui.toggleSound,ui.letterSound]) button.hidden=!runActive;
      if (runActive&&!wasRunning) { sound.prepare();sound.prepare({finale:true}); }
      if (!runActive&&wasRunning) {
        sound.stop();
        if (transformation.mode==='playing') {
          finale.show(true);
          flurry?.reset();
        }
      }
      editorVisible = value.visible === true;
      resetFrameTiming();
    }
  });
  window.parent.postMessage({type:'globe-editor:ready'}, location.origin);
}

renderer.setAnimationLoop((now) => {
  if (document.hidden || !editorVisible) return;
  const interval = 1000 / frameLimit;
  nextDraw ??= now;
  if (now + .55 < nextDraw) return;
  nextDraw += Math.max(1, 1 + Math.floor((now - nextDraw) / interval)) * interval;
  const span = last === undefined ? 0 : now - last;
  last = now;
  if (span > 0) draws.push(span);
  pose = motion.sample(now);
  advanceLook(now);
  const previous=transformation;
  const quiet = finaleQuiet();
  transformation=finale.step(Math.min(span/1000,.66),quiet);
  if (previous.mode === 'playing' && transformation.mode === 'complete' && transformation.kind === 'full') {
    optionalMilestone('finaleEnd');
    if (recipientCreditEnabled && gift?.progress.finished) {
      ui.giftBrand.hidden = true;
      ui.giftRecipientCredit.hidden = false;
    }
  }
  const oldRead = readLight;
  readLight = reduceMotion || Math.abs(readLight-readTarget)<.004 ? readTarget :
    THREE.MathUtils.damp(readLight,readTarget,4.1,span/1000);
  const lightTarget=transformation.light;
  const changed=previous.mode!==transformation.mode || previous.star!==transformation.star || previous.wave!==transformation.wave;
  if (lighting !== lightTarget || changed || readLight !== oldRead) {
    lighting = transformation.mode==='playing' || reduceMotion || Math.abs(lighting - lightTarget) < .001 ? lightTarget :
      THREE.MathUtils.damp(lighting, lightTarget, 8.5, span / 1000);
    applyLight();
  }
  if (!preview) {
    shell.rotation.set(transformation.pitch,0,transformation.roll);
    shell.position.y=Math.hypot(transformation.pitch,transformation.roll)*.93;
    showFinaleState();
  }
  moveCamera();
  ornaments?.shimmer(now*.001,reduceMotion);
  if (gift) {
    const sequence = gift.step(now);
    ornaments.reveal(sequence.id,sequence.age,sequence.pulse);
    winter.updateGift(sequence.lift,sequence.ready,now,reduceMotion,sequence.afterglow);
  }
  plate?.place(camera);
  motionSnow=!quiet && transformation.mode==='playing' && transformation.snow>0;
  const lingering = !reduceMotion && transformation.mode==='complete' && !!gift?.progress.finished;
  flurry?.tick(motionSnow || lingering || ui.flurry.checked,motionSnow ? transformation.snow : reduceMotion ? 0 : now*.001,
    motionSnow ? 'storm' : lingering && !ui.flurry.checked ? 'drift' : 'ambient');
  renderer.render(scene, camera);
  framesRendered++;
  if (framesRendered === 1) document.dispatchEvent(new Event('gift-runtime:first-frame'));
  const duration = draws.reduce((sum, time) => sum + time, 0);
  if (duration < 950 || (draws.length < 4 && duration < 1400)) return;
  const sorted = draws.slice().sort((a,b) => a - b);
  currentStats = { ...currentStats, fps: 1000 * draws.length / duration, ms: duration / draws.length,
    p95Ms: sorted[Math.ceil(sorted.length * .95) - 1],
    triangles: renderer.info.render.triangles, calls: renderer.info.render.calls };
  ui.fps.textContent = nf.format(currentStats.fps);
  ui.frame.textContent = `${nf.format(currentStats.ms)} мс`;
  ui.triangles.textContent = nf.format(currentStats.triangles);
  ui.calls.textContent = nf.format(currentStats.calls);
  draws = [];
  if (preview || ui.renderQuality.value !== 'auto' || frameLimit === 30 ||
      ui.stage.ariaBusy !== 'false' || !plate?.ready) return;
  slowWindows = currentStats.fps < 51 ? slowWindows + 1 : 0;
  fastWindows = currentStats.fps > 58 ? fastWindows + 1 : 0;
  if (slowWindows >= 2) {
    if (profile.dpr > economyDpr + .05) setQuality(Math.max(economyDpr, profile.dpr - .18), 60);
    else setQuality(profile.dpr, 30);
  } else if (fastWindows >= 12 && profile.dpr < nativeDpr) {
    setQuality(Math.min(nativeDpr, profile.dpr + .10), 60);
  }
});

export function inspection() {
  return { ...currentStats, triangles: renderer.info.render.triangles, calls: renderer.info.render.calls,
    scale: profile.dpr, deviceDpr:devicePixelRatio, msaaSamples,
    buffer:[renderer.domElement.width,renderer.domElement.height],
    viewport:[ui.viewport.clientWidth,ui.viewport.clientHeight], immersive, tree: activeTree, glass: ui.glass.value, test: tests.root.visible,
    yaw: THREE.MathUtils.radToDeg(pose.angle), zoom: pose.zoom, zoomTarget: pose.zoomTo, lighting, photoReady,
    reduced:reduceMotion, systemReduced:systemMotion.matches, camera:camera.position.toArray(),
    ornamentState:ui.ornamentState.value, frameRatio, photo:currentPhoto, lantern:ui.lanternLight.checked,
    loadedProps:[...loadedProps].sort(), look:ui.stage.dataset.look, dawn:ui.stage.dataset.dawn,
    globeAngle:shell.rotation.y, tableRotation:table.rotation.toArray().slice(0,3),
    lookReady:plate?.ready ?? true, lookTransition: lookTransition?.to.id ?? null, frameLimit,
    topperStyle:ornaments?.topper.userData.style, topperGlow:ornaments?.topper.userData.glow,
    plaqueTitle:plaqueTitle(), readLight, near:classicNear?'classic':'close', baseFinish:ui.baseFinish.value,
    giftLid:!!winter?.gifts[0].getObjectByName('message-gift-lid'),
    gift:gift?.info(), mainGift:mainGiftPoint(), mainGiftBounds:gift?.mainAvailable() ? mainGiftBounds() : null, photoBounds:photoBounds(),
    ornaments:ornaments?.ornaments.map(({group,glass})=>{
      const scale=glass.front.getWorldScale(new THREE.Vector3());
      return {state:group.userData.state,sphere:scale.toArray(),glow:glass.uniforms.glow.value,
        cue:glass.uniforms.stateCue.value.toArray(), paintGlow:glass.uniforms.paintLight.value, reveal:glass.uniforms.reveal.value.y, roll:group.rotation.z};
    }),
    snow:motionSnow || ui.flurry.checked, particles:flurry?.count ?? 0,
    transformation:{...transformation,quiet:finaleQuiet(),angle:shell.rotation.toArray().slice(0,3)}, warmed, economy, framesRendered,
    bulbs: ornaments?.bulbs ?? 0, garlandIntensity:ornaments?.intensity,
    hangers: ornaments?.ornaments.filter(({ thread }) => thread.visible).length ?? 0,
    hitCount, touchTargets: projectHits(),
    gpu, memory:{...renderer.info.memory},
    decoder: performance.getEntriesByType('resource').filter((item) => new URL(item.name).pathname.startsWith(basis))
      .reduce((sum, item) => sum + item.decodedBodySize, 0) };
}

export function visibleResources() {
  const materials = new Set(), textures = new Set();
  let meshes = 0, triangles = 0;
  scene.traverseVisible((node) => {
    if (!node.material) return;
    for (const mat of [node.material].flat()) {
      materials.add(mat);
      for (const item of Object.values(mat)) if (item?.isTexture) textures.add(item);
    }
    if (!node.isMesh) return;
    meshes++;
    const geometry = node.geometry;
    triangles += (geometry.index?.count ?? geometry.attributes.position.count) / 3 * (node.isInstancedMesh ? node.count : 1);
  });
  return { meshes, triangles, materials:materials.size, textures:[...textures].map(texture => ({
    width:texture.image?.width ?? 0, height:texture.image?.height ?? 0, compressed:Boolean(texture.isCompressedTexture),
  })) };
}
