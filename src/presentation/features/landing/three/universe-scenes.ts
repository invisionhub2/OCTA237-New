import * as THREE from 'three';
import { createRadialContactShadowTexture } from './procedural-textures.ts';
import { createManagedSceneRuntime, type ManagedSceneRuntime } from './scene-runtime.ts';

const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();

function addContactShadow(
  scene: THREE.Scene,
  y: number,
  width: number,
  depth: number,
): THREE.CanvasTexture {
  const tex = createRadialContactShadowTexture();
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    opacity: 0.45,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), mat);
  plane.rotation.x = -Math.PI * 0.5;
  plane.position.y = y;
  scene.add(plane);
  return tex;
}

/* ============================================================================
 * PART 4 — SUBJECT DISCOVERY PATHWAYS (Subject -> Topic -> Sample Question)
 * ============================================================================ */

export interface SubjectPathwaysController {
  readonly setSelection: (subjectIndex: number, topicIndex: number) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly dispose: () => void;
}

export interface SubjectPathwaysOptions {
  readonly container: HTMLElement;
  readonly reducedMotion: boolean;
  readonly mobileSimplified: boolean;
  readonly subjectCount: number;
  readonly topicCount: number;
  readonly initialSubjectIndex: number;
  readonly initialTopicIndex: number;
  readonly onSelectSubject?: (index: number) => void;
  readonly onSelectTopic?: (index: number) => void;
  readonly onContextLost?: () => void;
}

export function mountSubjectPathwaysScene(
  options: SubjectPathwaysOptions,
): SubjectPathwaysController {
  const runtime: ManagedSceneRuntime = createManagedSceneRuntime({
    container: options.container,
    reducedMotion: options.reducedMotion,
    mobileSimplified: options.mobileSimplified,
    cameraPosition: [0, 3.2, 6.2],
    cameraTarget: [0, 0.15, 0],
    fov: 38,
    enableOrbit: true,
    minPolarAngle: Math.PI * 0.2,
    maxPolarAngle: Math.PI * 0.52,
    onContextLost: options.onContextLost,
  });

  const count = Math.max(3, Math.min(options.subjectCount, 8));
  const topicCount = Math.max(1, Math.min(options.topicCount, 4));
  let activeSubject = options.initialSubjectIndex % count;
  let activeTopic = options.initialTopicIndex % topicCount;
  let paused = false;

  const subjectPalette = [0x3b82f6, 0x22d3ee, 0x7957d5, 0xf4b860, 0x16845b, 0x6366f1];

  // Central Curriculum Core Crystal
  const coreGroup = new THREE.Group();
  runtime.scene.add(coreGroup);

  const coreCrystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.46, 0),
    new THREE.MeshPhysicalMaterial({
      color: 0x3730a3,
      emissive: 0x1e1b4b,
      emissiveIntensity: 0.45,
      roughness: 0.18,
      metalness: 0.25,
      clearcoat: 0.8,
    }),
  );
  coreCrystal.position.set(0, 0.3, -0.8);
  coreCrystal.castShadow = true;
  coreGroup.add(coreCrystal);

  const coreRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.75, 0.02, 10, 48),
    new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0891b2,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.6,
    }),
  );
  coreRing.rotation.x = Math.PI * 0.5;
  coreRing.position.set(0, -0.08, -0.8);
  coreGroup.add(coreRing);

  // Subject Plinths in an organised spatial semicircle
  const subjectNodes: {
    group: THREE.Group;
    cap: THREE.Mesh;
    mat: THREE.MeshPhysicalMaterial;
    index: number;
    baseX: number;
    baseZ: number;
  }[] = [];

  for (let i = 0; i < count; i++) {
    const angle = -Math.PI * 0.78 + (i / Math.max(1, count - 1)) * (Math.PI * 0.56);
    const radius = 2.45;
    const bx = Math.cos(angle) * radius * -1.05;
    const bz = -0.75 + Math.sin(angle) * -1.15;

    const grp = new THREE.Group();
    grp.position.set(bx, 0, bz);
    runtime.scene.add(grp);

    const mat = new THREE.MeshPhysicalMaterial({
      color: subjectPalette[i % subjectPalette.length],
      roughness: 0.28,
      metalness: 0.22,
      clearcoat: 0.55,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.22, 6), mat);
    base.castShadow = true;
    base.receiveShadow = true;
    base.userData = { kind: 'subject', index: i };
    grp.add(base);

    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.08, 0.42),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x3b82f6,
        emissiveIntensity: 0.15,
        roughness: 0.2,
        metalness: 0.1,
      }),
    );
    cap.position.y = 0.2;
    cap.userData = { kind: 'subject', index: i };
    grp.add(cap);

    subjectNodes.push({ group: grp, cap, mat, index: i, baseX: bx, baseZ: bz });
  }

  // Connected Topic Nodes fanning forward from the focused subject
  const topicNodes: {
    mesh: THREE.Mesh;
    mat: THREE.MeshPhysicalMaterial;
    index: number;
  }[] = [];

  for (let t = 0; t < topicCount; t++) {
    const mat = new THREE.MeshPhysicalMaterial({
      color: 0x22d3ee,
      emissive: 0x0e7490,
      emissiveIntensity: 0.35,
      roughness: 0.24,
      metalness: 0.3,
      clearcoat: 0.65,
    });
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.14, 18), mat);
    mesh.position.set((t - (topicCount - 1) / 2) * 1.15, 0.1, 1.45);
    mesh.castShadow = true;
    mesh.userData = { kind: 'topic', index: t };
    runtime.scene.add(mesh);
    topicNodes.push({ mesh, mat, index: t });
  }

  // Final Question Beacon Node at the front focal point
  const questionCrystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.22, 0),
    new THREE.MeshStandardMaterial({
      color: 0xf4b860,
      emissive: 0xd97706,
      emissiveIntensity: 0.45,
      roughness: 0.2,
      metalness: 0.55,
    }),
  );
  questionCrystal.position.set(0, 0.28, 2.35);
  runtime.scene.add(questionCrystal);

  // Pathway lines updated dynamically
  const pathwayMat = new THREE.LineBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.85,
  });
  const pathwayPositions = new Float32Array(topicCount * 2 * 3 + 6);
  const pathwayGeo = new THREE.BufferGeometry();
  pathwayGeo.setAttribute('position', new THREE.BufferAttribute(pathwayPositions, 3));
  const pathwayLines = new THREE.LineSegments(pathwayGeo, pathwayMat);
  runtime.scene.add(pathwayLines);

  const shadowTex = addContactShadow(runtime.scene, -0.32, 6.8, 5.4);

  const syncPathwayGeometry = () => {
    const activeNode = subjectNodes[activeSubject];
    if (!activeNode) {
      return;
    }
    const sx = activeNode.group.position.x;
    const sy = activeNode.group.position.y + 0.15;
    const sz = activeNode.group.position.z;

    let idx = 0;
    const writeVal = (val: number) => {
      pathwayPositions[idx] = val;
      idx += 1;
    };
    for (const tNode of topicNodes) {
      writeVal(sx);
      writeVal(sy);
      writeVal(sz);
      writeVal(tNode.mesh.position.x);
      writeVal(tNode.mesh.position.y);
      writeVal(tNode.mesh.position.z);
    }
    const selectedTopic = topicNodes[activeTopic];
    if (selectedTopic) {
      writeVal(selectedTopic.mesh.position.x);
      writeVal(selectedTopic.mesh.position.y);
      writeVal(selectedTopic.mesh.position.z);
      writeVal(questionCrystal.position.x);
      writeVal(questionCrystal.position.y);
      writeVal(questionCrystal.position.z);
    }
    pathwayGeo.attributes.position!.needsUpdate = true;
  };

  let dragStart = { x: 0, y: 0 };
  const canvasEl = runtime.renderer.domElement;
  const onPointerDown = (e: PointerEvent) => {
    dragStart = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) > 6) {
      return;
    }
    const rect = canvasEl.getBoundingClientRect();
    _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    _raycaster.setFromCamera(_pointer, runtime.camera);
    const hits = _raycaster.intersectObjects(runtime.scene.children, true);
    for (const hit of hits) {
      const data = hit.object.userData as { kind?: string; index?: number };
      if (data.kind === 'subject' && typeof data.index === 'number') {
        activeSubject = data.index;
        options.onSelectSubject?.(data.index);
        runtime.requestRender();
        return;
      }
      if (data.kind === 'topic' && typeof data.index === 'number') {
        activeTopic = data.index;
        options.onSelectTopic?.(data.index);
        runtime.requestRender();
        return;
      }
    }
  };
  canvasEl.addEventListener('pointerdown', onPointerDown);
  canvasEl.addEventListener('pointerup', onPointerUp);

  runtime.startLoop((delta, totalElapsed) => {
    let moving = false;
    const dampRate = options.reducedMotion ? 60 : 7;

    if (!options.reducedMotion && !paused) {
      coreCrystal.rotation.y = totalElapsed * 0.45;
      questionCrystal.rotation.y = -totalElapsed * 0.65;
    }

    for (const node of subjectNodes) {
      const isSelected = node.index === activeSubject;
      const targetX = isSelected ? 0 : node.baseX;
      const targetY = isSelected ? 0.45 : -0.1;
      const targetZ = isSelected ? 0.35 : node.baseZ - 0.55;
      const targetScale = isSelected ? 1.25 : 0.85;

      node.group.position.x = THREE.MathUtils.damp(node.group.position.x, targetX, dampRate, delta);
      node.group.position.y = THREE.MathUtils.damp(node.group.position.y, targetY, dampRate, delta);
      node.group.position.z = THREE.MathUtils.damp(node.group.position.z, targetZ, dampRate, delta);
      const nextScale = THREE.MathUtils.damp(node.group.scale.x, targetScale, dampRate, delta);
      node.group.scale.setScalar(nextScale);
      node.mat.emissiveIntensity = isSelected ? 0.45 : 0.05;
      if (Math.abs(node.group.position.z - targetZ) > 0.005) {
        moving = true;
      }
    }

    for (const tNode of topicNodes) {
      const isSelTopic = tNode.index === activeTopic;
      const ty = isSelTopic ? 0.28 : 0.06;
      tNode.mesh.position.y = THREE.MathUtils.damp(tNode.mesh.position.y, ty, dampRate, delta);
      const s = THREE.MathUtils.damp(tNode.mesh.scale.x, isSelTopic ? 1.22 : 0.92, dampRate, delta);
      tNode.mesh.scale.setScalar(s);
      tNode.mat.emissiveIntensity = isSelTopic ? 0.65 : 0.15;
    }

    syncPathwayGeometry();
    return moving || (!options.reducedMotion && !paused && !runtime.isSoftwareGl);
  });

  return {
    setSelection: (subjectIndex: number, topicIndex: number) => {
      activeSubject = Math.max(0, Math.min(subjectIndex, count - 1));
      activeTopic = Math.max(0, Math.min(topicIndex, topicCount - 1));
      runtime.requestRender();
    },
    setPaused: (nextPaused: boolean) => {
      paused = nextPaused;
      if (!paused) {
        runtime.requestRender();
      }
    },
    dispose: () => {
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      canvasEl.removeEventListener('pointerup', onPointerUp);
      shadowTex.dispose();
      runtime.dispose();
    },
  };
}

/* ============================================================================
 * PARTS 5 & 6 — 3D CBT LEARNING STATION & FEEDBACK PRISM
 * ============================================================================ */

export type CbtStationFeedbackState = 'idle' | 'selected' | 'correct' | 'review' | 'explained';

export interface CbtStationController {
  readonly setFeedbackState: (state: CbtStationFeedbackState) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly dispose: () => void;
}

export function mountCbtStationScene(options: {
  readonly container: HTMLElement;
  readonly reducedMotion: boolean;
  readonly mobileSimplified: boolean;
  readonly initialState: CbtStationFeedbackState;
  readonly onContextLost?: () => void;
}): CbtStationController {
  const runtime = createManagedSceneRuntime({
    container: options.container,
    reducedMotion: options.reducedMotion,
    mobileSimplified: options.mobileSimplified,
    cameraPosition: [0, 1.8, 4.4],
    cameraTarget: [0, 0.2, 0],
    fov: 36,
    enableOrbit: false,
    onContextLost: options.onContextLost,
  });

  let state: CbtStationFeedbackState = options.initialState;
  let paused = false;

  const plinthGroup = new THREE.Group();
  runtime.scene.add(plinthGroup);

  const baseMat = new THREE.MeshPhysicalMaterial({
    color: 0x172554,
    roughness: 0.34,
    metalness: 0.35,
    clearcoat: 0.6,
  });
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.55, 0.26, 24), baseMat);
  plinth.position.y = -0.35;
  plinth.receiveShadow = true;
  plinthGroup.add(plinth);

  const ringMat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    emissive: 0x2563eb,
    emissiveIntensity: 0.45,
    roughness: 0.22,
    metalness: 0.55,
  });
  const haloRing = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.04, 12, 48), ringMat);
  haloRing.rotation.x = Math.PI * 0.5;
  haloRing.position.y = -0.18;
  plinthGroup.add(haloRing);

  const prismMat = new THREE.MeshPhysicalMaterial({
    color: 0x3b82f6,
    emissive: 0x1d4ed8,
    emissiveIntensity: 0.35,
    roughness: 0.14,
    metalness: 0.2,
    clearcoat: 0.9,
  });
  const prism = new THREE.Mesh(new THREE.OctahedronGeometry(0.62, 0), prismMat);
  prism.position.y = 0.55;
  prism.castShadow = true;
  plinthGroup.add(prism);

  const clarityBeamMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
  });
  const clarityBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.95, 1.65, 24, 1, true),
    clarityBeamMat,
  );
  clarityBeam.position.y = 0.55;
  plinthGroup.add(clarityBeam);

  const shadowTex = addContactShadow(runtime.scene, -0.5, 4.2, 4.2);

  const targetColor = new THREE.Color(0x3b82f6);
  const applyStateColors = (s: CbtStationFeedbackState) => {
    if (s === 'correct') {
      targetColor.setHex(0x16845b);
    } else if (s === 'review') {
      targetColor.setHex(0xf4b860);
    } else if (s === 'explained') {
      targetColor.setHex(0x22d3ee);
    } else if (s === 'selected') {
      targetColor.setHex(0x3730a3);
    } else {
      targetColor.setHex(0x3b82f6);
    }
  };
  applyStateColors(state);

  runtime.startLoop((delta, elapsed) => {
    const damp = options.reducedMotion ? 50 : 6;
    ringMat.color.lerp(targetColor, Math.min(1, delta * damp));
    ringMat.emissive.lerp(targetColor, Math.min(1, delta * damp));
    prismMat.color.lerp(targetColor, Math.min(1, delta * damp));
    prismMat.emissive.lerp(targetColor, Math.min(1, delta * damp));
    clarityBeamMat.color.lerp(targetColor, Math.min(1, delta * damp));

    const targetBeamOpacity =
      state === 'correct' || state === 'explained' ? 0.34 : state === 'review' ? 0.28 : 0.12;
    clarityBeamMat.opacity = THREE.MathUtils.damp(
      clarityBeamMat.opacity,
      targetBeamOpacity,
      damp,
      delta,
    );

    if (!options.reducedMotion && !paused) {
      prism.rotation.y = elapsed * (state === 'correct' ? 0.8 : 0.38);
      prism.position.y = 0.55 + Math.sin(elapsed * 1.4) * 0.06;
    }
    return !options.reducedMotion && !paused && !runtime.isSoftwareGl;
  });

  return {
    setFeedbackState: (next) => {
      state = next;
      applyStateColors(next);
      runtime.requestRender();
    },
    setPaused: (next) => {
      paused = next;
      if (!paused) {
        runtime.requestRender();
      }
    },
    dispose: () => {
      shadowTex.dispose();
      runtime.dispose();
    },
  };
}

/* ============================================================================
 * PART 7 — PROGRESS MILESTONES STAIRCASE (Connected Rising Platforms)
 * ============================================================================ */

export interface ProgressPathwayController {
  readonly setActiveMilestone: (index: number) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly dispose: () => void;
}

export function mountProgressPathwayScene(options: {
  readonly container: HTMLElement;
  readonly reducedMotion: boolean;
  readonly mobileSimplified: boolean;
  readonly milestoneCount: number;
  readonly initialMilestone: number;
  readonly onSelectMilestone?: (index: number) => void;
  readonly onContextLost?: () => void;
}): ProgressPathwayController {
  const runtime = createManagedSceneRuntime({
    container: options.container,
    reducedMotion: options.reducedMotion,
    mobileSimplified: options.mobileSimplified,
    cameraPosition: [0.3, 2.75, 6.1],
    cameraTarget: [0, 0.45, 0],
    fov: 38,
    enableOrbit: true,
    minPolarAngle: Math.PI * 0.22,
    maxPolarAngle: Math.PI * 0.52,
    onContextLost: options.onContextLost,
  });

  const count = Math.max(2, Math.min(options.milestoneCount, 6));
  let activeIndex = options.initialMilestone % count;
  let paused = false;

  const platforms: {
    mesh: THREE.Mesh;
    mat: THREE.MeshPhysicalMaterial;
    index: number;
    topY: number;
  }[] = [];
  const curvePoints: THREE.Vector3[] = [];

  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) / 2) * 1.45;
    const height = 0.45 + i * 0.44;
    const mat = new THREE.MeshPhysicalMaterial({
      color: i <= activeIndex ? 0x3b82f6 : 0x334155,
      emissive: i === activeIndex ? 0x22d3ee : 0x172554,
      emissiveIntensity: i === activeIndex ? 0.55 : 0.15,
      roughness: 0.28,
      metalness: 0.25,
      clearcoat: 0.55,
    });
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.56, height, 6), mat);
    mesh.position.set(x, -0.5 + height * 0.5, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { index: i };
    runtime.scene.add(mesh);

    const topY = -0.5 + height + 0.35;
    platforms.push({ mesh, mat, index: i, topY });
    curvePoints.push(new THREE.Vector3(x, topY - 0.1, 0));
  }

  const railCurve = new THREE.CatmullRomCurve3(curvePoints);
  const railMesh = new THREE.Mesh(
    new THREE.TubeGeometry(railCurve, 36, 0.035, 8, false),
    new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x0891b2,
      emissiveIntensity: 0.45,
      roughness: 0.2,
      metalness: 0.6,
    }),
  );
  runtime.scene.add(railMesh);

  const milestoneBeacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 20, 20),
    new THREE.MeshStandardMaterial({
      color: 0xf4b860,
      emissive: 0xd97706,
      emissiveIntensity: 0.65,
      roughness: 0.15,
      metalness: 0.4,
    }),
  );
  const firstPlat = platforms[activeIndex]!;
  milestoneBeacon.position.set(firstPlat.mesh.position.x, firstPlat.topY, 0);
  runtime.scene.add(milestoneBeacon);

  const shadowTex = addContactShadow(runtime.scene, -0.52, 7.2, 3.6);

  let dragStart = { x: 0, y: 0 };
  const canvasEl = runtime.renderer.domElement;
  const onPointerDown = (e: PointerEvent) => {
    dragStart = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) > 6) {
      return;
    }
    const rect = canvasEl.getBoundingClientRect();
    _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    _raycaster.setFromCamera(_pointer, runtime.camera);
    const hits = _raycaster.intersectObjects(
      platforms.map((p) => p.mesh),
      false,
    );
    if (hits.length > 0) {
      const idx = hits[0]!.object.userData.index as number;
      activeIndex = idx;
      options.onSelectMilestone?.(idx);
      runtime.requestRender();
    }
  };
  canvasEl.addEventListener('pointerdown', onPointerDown);
  canvasEl.addEventListener('pointerup', onPointerUp);

  runtime.startLoop((delta, elapsed) => {
    const targetPlat = platforms[activeIndex];
    let moving = false;
    const damp = options.reducedMotion ? 50 : 7;

    if (targetPlat) {
      const tx = targetPlat.mesh.position.x;
      const ty =
        targetPlat.topY + (options.reducedMotion || paused ? 0 : Math.sin(elapsed * 2) * 0.04);
      milestoneBeacon.position.x = THREE.MathUtils.damp(
        milestoneBeacon.position.x,
        tx,
        damp,
        delta,
      );
      milestoneBeacon.position.y = THREE.MathUtils.damp(
        milestoneBeacon.position.y,
        ty,
        damp,
        delta,
      );
      if (Math.abs(milestoneBeacon.position.x - tx) > 0.01) {
        moving = true;
      }
    }

    for (const p of platforms) {
      const reached = p.index <= activeIndex;
      const isCurrent = p.index === activeIndex;
      p.mat.color.setHex(isCurrent ? 0x22d3ee : reached ? 0x3b82f6 : 0x475569);
      p.mat.emissive.setHex(isCurrent ? 0x06b6d4 : reached ? 0x1d4ed8 : 0x1e293b);
      p.mat.emissiveIntensity = isCurrent ? 0.65 : reached ? 0.28 : 0.08;
    }

    return moving || (!options.reducedMotion && !paused && !runtime.isSoftwareGl);
  });

  return {
    setActiveMilestone: (idx) => {
      activeIndex = Math.max(0, Math.min(idx, count - 1));
      runtime.requestRender();
    },
    setPaused: (next) => {
      paused = next;
      if (!paused) {
        runtime.requestRender();
      }
    },
    dispose: () => {
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      canvasEl.removeEventListener('pointerup', onPointerUp);
      shadowTex.dispose();
      runtime.dispose();
    },
  };
}

/* ============================================================================
 * PART 8 — ANALYTICS 3D PERFORMANCE COLUMNS (Synced with Illustrative Figures)
 * ============================================================================ */

export interface AnalyticsBarMetric {
  readonly id: string;
  readonly label: string;
  readonly percentage: number;
}

export interface AnalyticsConstellationController {
  readonly setSelectedBar: (index: number) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly dispose: () => void;
}

export function mountAnalyticsConstellationScene(options: {
  readonly container: HTMLElement;
  readonly reducedMotion: boolean;
  readonly mobileSimplified: boolean;
  readonly metrics: readonly AnalyticsBarMetric[];
  readonly initialSelected: number;
  readonly onSelectBar?: (index: number) => void;
  readonly onContextLost?: () => void;
}): AnalyticsConstellationController {
  const runtime = createManagedSceneRuntime({
    container: options.container,
    reducedMotion: options.reducedMotion,
    mobileSimplified: options.mobileSimplified,
    cameraPosition: [0.4, 2.5, 5.4],
    cameraTarget: [0, 0.55, 0],
    fov: 38,
    enableOrbit: true,
    minPolarAngle: Math.PI * 0.24,
    maxPolarAngle: Math.PI * 0.5,
    onContextLost: options.onContextLost,
  });

  let selectedIndex = options.initialSelected;
  let paused = false;

  const basePlate = new THREE.Mesh(
    new THREE.BoxGeometry(4.8, 0.14, 1.8),
    new THREE.MeshPhysicalMaterial({
      color: 0x172554,
      roughness: 0.35,
      metalness: 0.3,
      clearcoat: 0.5,
    }),
  );
  basePlate.position.y = -0.35;
  basePlate.receiveShadow = true;
  runtime.scene.add(basePlate);

  const columns: {
    mesh: THREE.Mesh;
    mat: THREE.MeshPhysicalMaterial;
    targetHeight: number;
    index: number;
  }[] = [];

  options.metrics.forEach((metric, idx) => {
    const x = (idx - (options.metrics.length - 1) / 2) * 1.1;
    const h = Math.max(0.35, (metric.percentage / 100) * 2.15);
    const hex = metric.percentage >= 80 ? 0x16845b : metric.percentage >= 70 ? 0x3b82f6 : 0xb43b50;

    const mat = new THREE.MeshPhysicalMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: idx === selectedIndex ? 0.35 : 0.08,
      roughness: 0.24,
      metalness: 0.18,
      clearcoat: 0.65,
    });

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1, 0.62), mat);
    mesh.position.set(x, -0.28, 0);
    mesh.scale.y = 0.05;
    mesh.castShadow = true;
    mesh.userData = { index: idx };
    runtime.scene.add(mesh);

    columns.push({ mesh, mat, targetHeight: h, index: idx });
  });

  const shadowTex = addContactShadow(runtime.scene, -0.45, 5.8, 3.0);

  let dragStart = { x: 0, y: 0 };
  const canvasEl = runtime.renderer.domElement;
  const onPointerDown = (e: PointerEvent) => {
    dragStart = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - dragStart.x, e.clientY - dragStart.y) > 6) {
      return;
    }
    const rect = canvasEl.getBoundingClientRect();
    _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    _raycaster.setFromCamera(_pointer, runtime.camera);
    const hits = _raycaster.intersectObjects(
      columns.map((c) => c.mesh),
      false,
    );
    if (hits.length > 0) {
      const idx = hits[0]!.object.userData.index as number;
      selectedIndex = idx;
      options.onSelectBar?.(idx);
      runtime.requestRender();
    }
  };
  canvasEl.addEventListener('pointerdown', onPointerDown);
  canvasEl.addEventListener('pointerup', onPointerUp);

  runtime.startLoop((delta) => {
    let stillRising = false;
    const damp = options.reducedMotion ? 60 : 6.5;
    for (const col of columns) {
      const curH = THREE.MathUtils.damp(col.mesh.scale.y, col.targetHeight, damp, delta);
      col.mesh.scale.y = curH;
      col.mesh.position.y = -0.28 + curH * 0.5;
      col.mat.emissiveIntensity = col.index === selectedIndex ? 0.38 : 0.08;
      if (Math.abs(curH - col.targetHeight) > 0.005) {
        stillRising = true;
      }
    }
    return stillRising && !paused;
  });

  return {
    setSelectedBar: (idx) => {
      selectedIndex = idx;
      runtime.requestRender();
    },
    setPaused: (next) => {
      paused = next;
      if (!paused) {
        runtime.requestRender();
      }
    },
    dispose: () => {
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      canvasEl.removeEventListener('pointerup', onPointerUp);
      shadowTex.dispose();
      runtime.dispose();
    },
  };
}
