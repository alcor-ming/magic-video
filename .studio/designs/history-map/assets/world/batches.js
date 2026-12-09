// 同底图的薄纸片、重复实体纸片和图钉共用批次提交；接触阴影合并为一笔。
import { blobTex, cardGeometry } from './card.js';

const FLAG_W = 128, FLAG_H = 80, FLAG_PAD = 8, FLAG_STRIDE = FLAG_W + FLAG_PAD * 2;

export function createCardBatches(THREE, scene, { resources, env, glossy } = {}) {
  resources = resources || {};
  const cards = [], pins = [], thin = [], solid = [];
  const batches = new Map();
  const matrix = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const view = new THREE.Frustum();
  const shadowViews = [];
  const shadowMatrix = new THREE.Matrix4();
  let shadowViewCount = 0;
  const meshes = [];
  const ownedTextures = [];
  const envMaterials = [];
  let blobs, pinNeedles, pinHeads, pinFlags, pinFlagOffsets;
  let envIntensity = 1, prepared = false, disposed = false;

  const instances = (geometry, material, capacity) => {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.boundingSphere = new THREE.Sphere();
    mesh.frustumCulled = true;
    scene.add(mesh);
    meshes.push(mesh);
    return mesh;
  };

  // r160 原生 Sphere.makeEmpty / union：包围球直接合并，不经 Box3，避免半径被撑大到 √3 倍。
  const fitBounds = (mesh, count) => {
    if (!count) { mesh.visible = false; return; }
    const geometry = mesh.geometry;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    mesh.boundingSphere.makeEmpty();
    for (let i = 0; i < count; i++) {
      mesh.getMatrixAt(i, matrix);
      mesh.boundingSphere.union(sphere.copy(geometry.boundingSphere).applyMatrix4(matrix));
    }
  };

  // 主视锥或任一活跃阴影视锥命中即保留；未传 shadowCameras 时保持旧的 castShadow 回退。
  const inActiveView = (bounds, castShadow, castShadowFallback) => {
    if (view.intersectsSphere(bounds)) return true;
    for (let i = 0; i < shadowViewCount; i++) if (shadowViews[i].intersectsSphere(bounds)) return true;
    return castShadowFallback && castShadow;
  };

  const keyOf = (card, kind) => {
    const source = card.mesh;
    return [card.tex.id, kind, source.castShadow, source.receiveShadow, card.front.roughness,
      card.front.bumpMap?.id ?? 0, card.front.bumpScale].join(':');
  };

  function prepare() {
    prepared = true;
    const capacity = cards.length + pins.length;
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.computeBoundingSphere();
    const opacity = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('blobOpacity', opacity);
    const texture = blobTex(resources);
    ownedTextures.push(texture);
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, color: 0x000000, opacity: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute float blobOpacity; varying float vBlobOpacity;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBlobOpacity = blobOpacity;');
      shader.fragmentShader = 'varying float vBlobOpacity;\n' + shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vBlobOpacity;');
    };
    blobs = { mesh: instances(geometry, material, capacity), opacity };
    blobs.mesh.renderOrder = 1;

    const thinGroups = new Map();
    for (const card of thin) {
      const key = keyOf(card, 'thin');
      if (!thinGroups.has(key)) thinGroups.set(key, []);
      thinGroups.get(key).push(card);
      card.mesh.visible = false;
    }
    for (const group of thinGroups.values()) {
      const { mesh: source, front } = group[0];
      const unit = new THREE.PlaneGeometry(1, 1);
      unit.computeBoundingSphere();
      const material = front.clone();
      material.color.setScalar(1);
      material.onBeforeCompile = front.onBeforeCompile;
      material.customProgramCacheKey = front.customProgramCacheKey;
      const mesh = instances(unit, material, group.length);
      mesh.castShadow = source.castShadow;
      mesh.receiveShadow = source.receiveShadow;
      mesh.customDepthMaterial = source.customDepthMaterial;
      mesh.setColorAt(0, material.color);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      batches.set(mesh, group);
    }

    const solidGroups = new Map();
    for (const card of solid) {
      const key = keyOf(card, 'solid');
      if (!solidGroups.has(key)) solidGroups.set(key, []);
      solidGroups.get(key).push(card);
      card.unitToSolid = new THREE.Matrix4().makeScale(card.height, card.height, card.thick);
    }
    for (const group of solidGroups.values()) {
      if (group.length < 2) continue; // 单张实体纸片保留原 Mesh
      const { mesh: source, front } = group[0];
      const unit = cardGeometry(group[0].dc, 1, 1).geometry;
      unit.computeBoundingSphere();
      const material = front.clone();
      material.color.setScalar(1);
      // r160 的 Material.clone() 不复制 onBeforeCompile，须显式接回。
      material.onBeforeCompile = front.onBeforeCompile;
      material.customProgramCacheKey = front.customProgramCacheKey;
      const mesh = instances(unit, material, group.length);
      mesh.castShadow = source.castShadow;
      mesh.receiveShadow = source.receiveShadow;
      mesh.customDepthMaterial = source.customDepthMaterial;
      mesh.customDistanceMaterial = source.customDistanceMaterial;
      mesh.setColorAt(0, material.color);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      for (const card of group) card.mesh.visible = false;
      batches.set(mesh, group);
    }

    if (!pins.length) return;
    const needleMaterial = new THREE.MeshStandardMaterial({ color: 0xb8b2a8, metalness: 1, roughness: 0.3 });
    const headMaterial = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15 });
    for (const material of [needleMaterial, headMaterial]) {
      if (env) material.envMap = env;
      material.envMapIntensity = envIntensity;
      envMaterials.push(material);
      glossy?.push(material);
    }
    const needleGeometry = new THREE.CylinderGeometry(0.008, 0.003, 0.46, 8);
    needleGeometry.computeBoundingSphere();
    const headGeometry = new THREE.SphereGeometry(0.058, 20, 14);
    headGeometry.computeBoundingSphere();
    pinNeedles = instances(needleGeometry, needleMaterial, pins.length);
    pinNeedles.castShadow = true;
    pinNeedles.receiveShadow = false;
    pinHeads = instances(headGeometry, headMaterial, pins.length);
    pinHeads.castShadow = true;
    pinHeads.receiveShadow = false;
    pinHeads.setColorAt(0, headMaterial.color);
    pinHeads.instanceColor.setUsage(THREE.DynamicDrawUsage);

    const flagPins = pins.filter(pin => pin.flagColor);
    if (!flagPins.length) return;
    const colors = [...new Set(flagPins.map(pin => pin.flagColor))];
    const atlasW = colors.length * FLAG_STRIDE;
    const atlas = document.createElement('canvas');
    atlas.width = atlasW; atlas.height = FLAG_H;
    const context = atlas.getContext('2d');
    colors.forEach((color, index) => {
      const tile = index * FLAG_STRIDE, inner = tile + FLAG_PAD;
      context.fillStyle = '#f3eee2'; context.fillRect(tile, 0, FLAG_STRIDE, FLAG_H);
      context.fillStyle = color; context.fillRect(inner + 6, 6, 116, 68);
      context.strokeStyle = 'rgba(255,255,255,.55)'; context.lineWidth = 3;
      context.strokeRect(inner + 14, 14, 100, 52);
    });
    const flagTexture = new THREE.CanvasTexture(atlas);
    flagTexture.colorSpace = THREE.SRGBColorSpace;
    ownedTextures.push(flagTexture);
    const flagMaterial = new THREE.MeshStandardMaterial({ map: flagTexture, roughness: 0.9 });
    flagMaterial.onBeforeCompile = shader => {
      shader.uniforms.uFlagAtlasW = { value: atlasW };
      shader.vertexShader = 'attribute float flagOffset;\nuniform float uFlagAtlasW;\n' + shader.vertexShader
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv.x = (flagOffset + vMapUv.x * 128.0) / uFlagAtlasW;');
    };
    flagMaterial.customProgramCacheKey = () => 'pin-flag-atlas';
    const flagGeometry = new THREE.BoxGeometry(0.22, 0.138, 0.005);
    flagGeometry.computeBoundingSphere();
    pinFlagOffsets = new THREE.InstancedBufferAttribute(new Float32Array(flagPins.length), 1).setUsage(THREE.DynamicDrawUsage);
    flagGeometry.setAttribute('flagOffset', pinFlagOffsets);
    pinFlags = instances(flagGeometry, flagMaterial, flagPins.length);
    pinFlags.castShadow = true;
    pinFlags.receiveShadow = false;
    for (const pin of flagPins) pin.flagOffset = colors.indexOf(pin.flagColor) * FLAG_STRIDE + FLAG_PAD;
  }

  function update(camera, shadowCameras) {
    if (!cards.length && !pins.length) return;
    if (disposed) return;
    if (!prepared) prepare();
    view.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    // 阴影视锥池：只按需扩容，逐帧复用，不每帧 new Frustum。
    const shadowCulling = Array.isArray(shadowCameras);
    shadowViewCount = 0;
    if (shadowCulling) {
      for (const shadowCamera of shadowCameras) {
        if (!shadowCamera) continue;
        if (!shadowViews[shadowViewCount]) shadowViews[shadowViewCount] = new THREE.Frustum();
        shadowViews[shadowViewCount++].setFromProjectionMatrix(
          shadowMatrix.multiplyMatrices(shadowCamera.projectionMatrix, shadowCamera.matrixWorldInverse));
      }
    }
    const castShadowFallback = !shadowCulling;
    let blobCount = 0;
    for (const card of cards) {
      if (!card.root.visible) continue;
      card.root.updateMatrixWorld();
      const blob = card.blob;
      if (blob.material.opacity <= 0) continue;
      matrix.copy(blob.matrixWorld);
      if (!view.intersectsSphere(sphere.copy(blob.geometry.boundingSphere).applyMatrix4(matrix))) continue;
      blobs.mesh.setMatrixAt(blobCount, matrix);
      blobs.opacity.setX(blobCount++, blob.material.opacity);
    }
    for (const pin of pins) {
      if (!pin.group.visible) continue;
      pin.group.updateMatrixWorld();
      matrix.multiplyMatrices(pin.group.matrixWorld, pin.blob);
      if (!view.intersectsSphere(sphere.copy(blobs.mesh.geometry.boundingSphere).applyMatrix4(matrix))) continue;
      blobs.mesh.setMatrixAt(blobCount, matrix);
      blobs.opacity.setX(blobCount++, 0.45);
    }
    blobs.mesh.count = blobCount;
    blobs.mesh.visible = blobCount > 0;
    if (blobCount) {
      blobs.mesh.instanceMatrix.needsUpdate = true;
      blobs.opacity.needsUpdate = true;
      fitBounds(blobs.mesh, blobCount);
    }

    for (const [mesh, group] of batches) {
      let count = 0;
      for (const card of group) {
        if (!card.root.visible) continue;
        card.root.updateMatrixWorld();
        const source = card.mesh;
        matrix.copy(source.matrixWorld);
        // 邻近视锥外的纸片仍可能向画面内投影，交给活跃阴影视锥判断。
        if (inActiveView(sphere.copy(source.geometry.boundingSphere).applyMatrix4(matrix), mesh.castShadow, castShadowFallback)) {
          matrix.multiply(card.unitToSolid || card.unitToPlane);
          mesh.setMatrixAt(count, matrix);
          mesh.setColorAt(count++, card.front.color);
        }
      }
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
        fitBounds(mesh, count);
      }
    }

    if (!pinNeedles) return;
    let needleCount = 0, headCount = 0, flagCount = 0;
    for (const pin of pins) {
      if (!pin.group.visible) continue;
      pin.group.updateMatrixWorld();
      matrix.multiplyMatrices(pin.group.matrixWorld, pin.needle);
      if (inActiveView(sphere.copy(pinNeedles.geometry.boundingSphere).applyMatrix4(matrix), pinNeedles.castShadow, castShadowFallback)) {
        pinNeedles.setMatrixAt(needleCount++, matrix);
      }
      matrix.multiplyMatrices(pin.group.matrixWorld, pin.head);
      if (inActiveView(sphere.copy(pinHeads.geometry.boundingSphere).applyMatrix4(matrix), pinHeads.castShadow, castShadowFallback)) {
        pinHeads.setMatrixAt(headCount, matrix);
        pinHeads.setColorAt(headCount++, pin.color);
      }
      if (pinFlags && pin.flagColor) {
        matrix.multiplyMatrices(pin.group.matrixWorld, pin.flag);
        if (inActiveView(sphere.copy(pinFlags.geometry.boundingSphere).applyMatrix4(matrix), pinFlags.castShadow, castShadowFallback)) {
          pinFlags.setMatrixAt(flagCount, matrix);
          pinFlagOffsets.setX(flagCount++, pin.flagOffset);
        }
      }
    }
    for (const [mesh, count] of [[pinNeedles, needleCount], [pinHeads, headCount], [pinFlags, flagCount]]) {
      if (!mesh) continue;
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) {
        mesh.instanceMatrix.needsUpdate = true;
        fitBounds(mesh, count);
      }
    }
    if (headCount) pinHeads.instanceColor.needsUpdate = true;
    if (flagCount) pinFlagOffsets.needsUpdate = true;
  }

  return {
    add(card) {
      if (prepared || disposed) throw new Error('纸片批次须在首帧前建完');
      card.batched = true;
      card.blob.visible = false;
      card.blob.geometry.computeBoundingSphere();
      card.mesh.geometry.computeBoundingSphere();
      if (!card.solid) {
        card.unitToPlane = new THREE.Matrix4().makeScale(card.width, card.height, 1);
        card.unitToPlane.setPosition(0, card.height * (0.5 - card.floorV), 0);
      }
      cards.push(card);
      (card.solid ? solid : thin).push(card);
      return card;
    },
    addPin(group, { height = 0.46, color, flagColor } = {}) {
      if (prepared || disposed) return false;
      const h = height || 0.46;
      const needle = new THREE.Matrix4().makeScale(1, h / 0.46, 1);
      needle.setPosition(0, h / 2, 0);
      const head = new THREE.Matrix4().setPosition(0, h, 0);
      const flag = new THREE.Matrix4().setPosition(0.112, h - 0.13, 0);
      const blob = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
      blob.multiply(new THREE.Matrix4().makeScale(0.16, 0.16, 1));
      blob.setPosition(0, 0.003, 0);
      pins.push({ group, height: h, color: new THREE.Color(color), flagColor: flagColor || null, needle, head, flag, blob, flagOffset: 0 });
      return true;
    },
    setEnvIntensity(value) {
      envIntensity = value;
      for (const material of envMaterials) material.envMapIntensity = value;
    },
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mesh of meshes) {
        // 释放 instanceMatrix / instanceColor 的 GPU 缓冲；借用来的深度/距离材质由 world.dispose() 释放。
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.material.dispose();
        if (mesh.parent === scene) scene.remove?.(mesh);
      }
      meshes.length = 0;
      for (const texture of ownedTextures) texture.dispose();
      ownedTextures.length = 0;
      envMaterials.length = 0;
      batches.clear();
      blobs = pinNeedles = pinHeads = pinFlags = pinFlagOffsets = null;
    },
  };
}
