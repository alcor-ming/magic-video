export const meta = {
  id: 'map-page', title: '历史地图桌供页', dur: 6,
  surface: 'composite', textureFrame: 'none', safeZone: [120, 110, 1800, 800],
};

// Diagram of Austerlitz: positions are schematic, with north at the top of the paper.
const DEFAULT_SPEC = {
  hills: [[.8, -.6, 2.3, 1.15], [-2.9, -2.4, 1.3, .65], [3.6, 1.9, 1.2, .9]],
  stream: [[-2.3, -4.6], [-2.6, -2.8], [-2.1, -1.6], [-2.55, -.25], [-2.4, 1.3], [-2.9, 2.7], [-2.5, 4.6]],
  roads: [[[-6.7, 1.8], [-4, .8], [-2.4, 1.3], [.8, -.6], [5.9, -.7]], [[-4.2, -4.6], [-2.9, -2.4], [-2.1, -1.6], [.8, -.6], [2.8, 1.2], [4.2, 4.6]]],
  villages: [[-2.9, -2.4], [-2.4, 1.3], [-2.9, 2.7], [1.8, -.7]],
  pins: [[-3.8, -2.4, 'blue'], [-4.9, -.7, 'blue'], [-4.5, 1.75, 'blue'], [-3.8, 2.6, 'blue'],
    [1.4, -2.4, 'green'], [2.7, -.7, 'green'], [.1, 2.65, 'green'], [1.1, 3.4, 'green']],
  advances: [
    {from: [1.1, 3.15], to: [-2.5, 2.55], side: 'green', at: .1, end: 2},
    {from: [-3.9, -.2], to: [.7, -.7], side: 'blue', at: 2, end: 4},
    {from: [.95, -.75], to: [3.2, 1.6], side: 'blue', at: 4, end: 5.85},
  ],
  camera: [[-3.4, 10.6, 8.2, -1.1, 0, .6], [-2.8, 8.6, 6.5, -1.3, 0, 1.45],
    [1.1, 7.4, 6.4, .25, 0, -.5], [3.1, 10.7, 8.8, .05, 0, .2]],
  plates: [
    {id: 'date', kind: 'date', text: '1805年12月2日', x: 132, y: 120, from: 0, to: 6},
    {id: 'south', kind: 'place', text: '特尔尼茨', x: 1420, y: 225, from: 0, to: 2, side: 'green'},
    {id: 'opening', kind: 'action', text: '联军南下', x: 182, y: 653, from: 0, to: 2, side: 'green'},
    {id: 'ridge', kind: 'place', text: '普拉岑高地', x: 1400, y: 225, from: 2, to: 4, side: 'blue'},
    {id: 'advance', kind: 'action', text: '法军夺取高地', x: 182, y: 653, from: 2, to: 4, side: 'blue'},
    {id: 'east', kind: 'place', text: '高地东坡', x: 1420, y: 225, from: 4, to: 6, side: 'blue'},
    {id: 'split', kind: 'action', text: '联军阵线被切断', x: 182, y: 653, from: 4, to: 6, side: 'blue'},
  ],
};

const WIDTH = 1920, HEIGHT = 1080;
const COLORS = {blue: 0x2b4f8c, green: 0x3f6a46};
const CSS_URL = new URL('./map-page.css', import.meta.url).href;
const sheets = new WeakMap();
const clamp = (value, lo, hi) => Math.max(lo, Math.min(value, hi));

function stylesheet(doc) {
  let sheet = sheets.get(doc);
  if (!sheet) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = CSS_URL;
    let finish;
    const ready = new Promise((resolve, reject) => {
      finish = resolve;
      link.addEventListener('load', resolve, {once: true});
      link.addEventListener('error', () => reject(new Error('地图供页样式载入失败')), {once: true});
    });
    sheet = {link, ready, finish, count: 0};
    sheets.set(doc, sheet);
    doc.head.append(link);
  }
  sheet.count++;
  return sheet;
}

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function paint(THREE, doc, spec, seed, wood) {
  const canvas = doc.createElement('canvas');
  canvas.width = wood ? 768 : 1280;
  canvas.height = wood ? 384 : 870;
  const ctx = canvas.getContext('2d');
  const {width, height} = canvas;
  const next = random(seed);
  const wash = ctx.createLinearGradient(0, 0, width, height);
  wash.addColorStop(0, wood ? '#71503b' : '#ecd8a6');
  wash.addColorStop(.56, wood ? '#4c3428' : '#e5cd96');
  wash.addColorStop(1, wood ? '#64432f' : '#c6a46f');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, width, height);
  for (let i = 0; i < (wood ? 3400 : 14000); i++) {
    ctx.fillStyle = i % 3 ? '#412913' : '#fff5d5';
    ctx.globalAlpha = next() * (wood ? .17 : .13);
    ctx.fillRect(next() * width, next() * height, 1 + next() * (wood ? 184 : 5), 1 + next() * 2);
  }
  ctx.globalAlpha = 1;
  if (!wood) {
    const point = ([x, z]) => [width * (.5 + x / 14), height * (.5 + z / 9.4)];
    const line = (points, color, size, dash = []) => {
      ctx.beginPath();
      points.forEach((position, index) => ctx[index ? 'lineTo' : 'moveTo'](...point(position)));
      ctx.setLineDash(dash);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      ctx.stroke();
    };
    for (let x = -6; x <= 6; x++) line([[x, -4.45], [x, 4.45]], '#74583232', 1);
    for (let z = -4; z <= 4; z++) line([[-6.7, z], [6.7, z]], '#74583232', 1);
    for (const [x, z, rx, rz] of spec.hills) {
      for (const scale of [1.14, .96, .77, .55, .33]) {
        ctx.beginPath();
        ctx.ellipse(...point([x, z]), rx * width / 14 * scale, rz * height / 9.4 * scale, -.16, 0, Math.PI * 2);
        ctx.fillStyle = '#78824a15';
        ctx.fill();
        ctx.strokeStyle = '#6555344d';
        ctx.stroke();
      }
    }
    for (const road of spec.roads) line(road, '#8a623c8c', 3, [12, 7]);
    line(spec.stream, '#54747c', 8);
    line(spec.stream, '#aac6b3', 2);
    for (const route of spec.advances) line([route.from, route.to], route.side === 'blue' ? '#2b4f8c62' : '#3f6a4662', 4, [5, 10]);
    ctx.setLineDash([]);
    ctx.strokeStyle = '#685031aa';
    ctx.lineWidth = 2;
    ctx.strokeRect(18, 18, width - 36, height - 36);
    ctx.strokeRect(24, 24, width - 48, height - 48);
    const [cx, cy] = point([5.65, -3.2]);
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.arc(0, 0, 27, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -36); ctx.lineTo(10, 0); ctx.lineTo(0, 33); ctx.lineTo(-10, 0); ctx.closePath();
    ctx.fillStyle = '#634833';
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createMap(canvas, doc, spec, seed, quality) {
  const THREE = globalThis.THREE;
  if (THREE?.REVISION !== '160') throw new TypeError('地图供页需要宿主 Three.js r160');
  const renderer = new THREE.WebGLRenderer({canvas, antialias: quality !== 'low'});
  renderer.setSize(WIDTH, HEIGHT, false);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x38291f);
  const camera = new THREE.PerspectiveCamera(43, WIDTH / HEIGHT, .1, 100);
  scene.add(new THREE.HemisphereLight(0xfff0ce, 0x534039, 2));
  const key = new THREE.DirectionalLight(0xffdfae, 2.4);
  key.position.set(-5, 9, 4);
  scene.add(key);
  const textures = [paint(THREE, doc, spec, seed, true), paint(THREE, doc, spec, seed, false)];
  const material = (color, map = null) => new THREE.MeshStandardMaterial({color, map, roughness: .95});
  const add = (geometry, surface, x, y, z) => {
    const mesh = new THREE.Mesh(geometry, surface);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  };
  add(new THREE.BoxGeometry(35, .45, 25), material(0xc8aa8a, textures[0]), 0, -.33, 0);
  add(new THREE.BoxGeometry(14.15, .095, 9.53), material(0xaa8c60), 0, -.04, 0);
  const sheet = add(new THREE.PlaneGeometry(14, 9.4), material(0xffffff, textures[1]), 0, .01, 0);
  sheet.rotation.x = -Math.PI / 2;
  const hillMaterial = material(0x9a9a65);
  for (const [x, z, rx, rz] of spec.hills) {
    const hill = add(new THREE.SphereGeometry(1, 23, 9, 0, Math.PI * 2, 0, Math.PI / 2), hillMaterial, x, .012, z);
    hill.scale.set(rx * .62, .16, rz * .66);
  }
  const walls = material(0xe4cead), roofs = material(0x8f5f48);
  for (const [x, z] of spec.villages) for (let i = 0; i < 3; i++) {
    const px = x + (i - 1) * .23, pz = z + (i % 2) * .2;
    add(new THREE.BoxGeometry(.16, .15, .18), walls, px, .09, pz);
    const roof = add(new THREE.ConeGeometry(.143, .11, 4), roofs, px, .218, pz);
    roof.rotation.y = Math.PI / 4;
  }
  const sides = Object.fromEntries(Object.entries(COLORS).map(([side, color]) => [side, material(color)]));
  const stem = material(0xb0986e);
  for (const [x, z, side] of spec.pins) {
    add(new THREE.CylinderGeometry(.11, .17, .07, 20), sides[side], x, .055, z);
    add(new THREE.CylinderGeometry(.019, .026, .36, 12), stem, x, .21, z);
    add(new THREE.SphereGeometry(.104, 18, 9), sides[side], x, .42, z);
  }
  const arrows = spec.advances.map(route => {
    const start = new THREE.Vector3(route.from[0], .22, route.from[1]);
    const delta = new THREE.Vector3(route.to[0] - route.from[0], 0, route.to[1] - route.from[1]);
    const direction = delta.clone().normalize();
    const bar = add(new THREE.CylinderGeometry(.044, .044, 1, 12), sides[route.side], 0, 0, 0);
    const tip = add(new THREE.ConeGeometry(.19, .42, 16), sides[route.side], 0, 0, 0);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    tip.quaternion.copy(bar.quaternion);
    return {route, start, delta, bar, tip};
  });
  const curve = offset => new THREE.CatmullRomCurve3(spec.camera.map(keyframe => new THREE.Vector3(...keyframe.slice(offset, offset + 3))));
  const positions = curve(0), targets = curve(3);
  function apply(t) {
    const progress = t / meta.dur;
    positions.getPoint(progress, camera.position);
    camera.lookAt(targets.getPoint(progress));
    for (const {route, start, delta, bar, tip} of arrows) {
      const u = clamp((t - route.at) / (route.end - route.at), 0, 1);
      const length = u * delta.length();
      bar.visible = tip.visible = length > .22;
      if (bar.visible) {
        bar.position.copy(start).addScaledVector(delta, u * .5);
        bar.scale.y = length;
        tip.position.copy(start).addScaledVector(delta, u);
      }
    }
    renderer.render(scene, camera);
  }
  function dispose() {
    const materials = new Set();
    scene.traverse(node => {
      node.geometry?.dispose();
      if (node.material) materials.add(node.material);
    });
    for (const surface of materials) surface.dispose();
    for (const texture of textures) texture.dispose();
    renderer.dispose();
  }
  return {apply, dispose};
}

function createMapPage({canvas, overlay, fontFamily, seed = 1, quality = 'medium', spec} = {}) {
  const data = {...DEFAULT_SPEC, ...spec};
  const doc = overlay.ownerDocument;
  const map = createMap(canvas, doc, data, seed, quality);
  const sheet = stylesheet(doc);
  const layer = doc.createElement('div');
  layer.className = 'hm-page-plates';
  if (fontFamily) layer.style.fontFamily = fontFamily;
  overlay.append(layer);
  const plates = data.plates.map(plate => {
    const node = doc.createElement('div');
    node.className = `hm-page-plate hm-page-${plate.kind}`;
    if (plate.side) node.style.setProperty('--hm-side', '#' + COLORS[plate.side].toString(16));
    node.textContent = plate.text;
    layer.append(node);
    return {...plate, node};
  });
  let measured = false;
  const ready = sheet.ready.then(() => doc.fonts.ready).then(() => {});
  function finalize() {
    if (measured) return true;
    if (!sheet.link.sheet || !layer.isConnected || !layer.getClientRects().length) return false;
    for (const plate of plates) {
      plate.w = plate.node.offsetWidth;
      plate.h = plate.node.offsetHeight;
    }
    if (plates.some(plate => !plate.w || !plate.h)) return false;
    const [x0, y0, x1, y1] = meta.safeZone;
    for (const plate of plates) {
      plate.x = clamp(plate.x, x0, x1 - plate.w);
      plate.y = clamp(plate.y, y0, y1 - plate.h);
      plate.node.style.transform = `translate(${plate.x}px, ${plate.y}px)`;
    }
    measured = true;
    return true;
  }
  const active = (plate, t) => t >= plate.from && t <= plate.to;
  function layoutAt(t) {
    if (!finalize()) return [];
    return plates.filter(plate => active(plate, t)).map(({id, kind, x, y, w, h}) => ({id, kind, x, y, w, h}));
  }
  function apply(t) {
    t = clamp(t, 0, meta.dur);
    map.apply(t);
    if (!finalize()) return;
    for (const plate of plates) {
      const elapsed = plate.from === 0 ? 1 : (t - plate.from) / .25;
      const remaining = plate.to === meta.dur ? 1 : (plate.to - t) / .25;
      const opacity = active(plate, t) ? clamp(Math.min(elapsed, remaining), 0, 1) : 0;
      plate.node.style.opacity = opacity;
    }
  }
  function dispose() {
    map.dispose();
    layer.remove();
    if (--sheet.count === 0) {
      sheet.link.remove();
      sheet.finish();
      sheets.delete(doc);
    }
  }
  return {ready, apply, layoutAt, dispose, texts: () => []};
}

// Accept the same factory interface as the direct page for work-local battles.
export function wrapHistoryPage(factory, pageMeta) {
  return {meta: {...pageMeta, surface: 'composite', textureFrame: 'none', safeZone: pageMeta.safeZone ?? meta.safeZone},
    create(options = {}) {
      const page = factory({...options, mode: options.mode ?? 'page'});
      const win = (options.overlay || options.el || options.canvas).ownerDocument.defaultView;
      const texts = () => page.texts?.() ?? [];
      let disposed = false;
      const ready = Promise.resolve(page.ready).then(() => {
        if (!disposed) (win.__hfTextSources ??= new Set()).add(texts);
      }).catch(error => { dispose(); throw error; });
      function dispose() {
        if (disposed) return;
        disposed = true;
        win.__hfTextSources?.delete(texts);
        page.dispose();
      }
      return {...page, ready, texts, dispose,
        apply(t, view) { if (!disposed) page.apply(t, view); },
        layoutAt: page.layoutAt && (t => disposed ? [] : page.layoutAt(t)),
        textureFrame() { throw new TypeError('Composite page requires a live node'); },
      };
    },
  };
}

export const create = wrapHistoryPage(createMapPage, meta).create;
