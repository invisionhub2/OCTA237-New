import * as THREE from 'three';
import { THREE_PERFORMANCE_BUDGETS } from './interaction-spec.ts';
import {
  createBookCoverTexture,
  createPageSpreadTexture,
  createRadialContactShadowTexture,
} from './procedural-textures.ts';
import { createManagedSceneRuntime, type ManagedSceneRuntime } from './scene-runtime.ts';

export interface HeroBookController {
  readonly setOpen: (open: boolean) => void;
  readonly setSelectedSubject: (subject: string) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly dispose: () => void;
}

export interface HeroBookSceneOptions {
  readonly container: HTMLElement;
  readonly reducedMotion: boolean;
  readonly mobileSimplified: boolean;
  readonly subjects: readonly string[];
  readonly initialOpen: boolean;
  readonly initialSubject: string;
  readonly mode?: 'hero' | 'closing';
  readonly onToggleOpen?: (nextOpen: boolean) => void;
  readonly onContextLost?: () => void;
}

const _raycaster = new THREE.Raycaster();
const _pointer = new THREE.Vector2();

export function mountHeroBookScene(options: HeroBookSceneOptions): HeroBookController {
  const isClosingMode = options.mode === 'closing';
  const runtime: ManagedSceneRuntime = createManagedSceneRuntime({
    container: options.container,
    reducedMotion: options.reducedMotion,
    mobileSimplified: options.mobileSimplified,
    cameraPosition: isClosingMode ? [0.1, 2.35, 5.1] : [0.25, 2.45, 5.35],
    cameraTarget: [0, 0.08, 0],
    fov: 38,
    enableOrbit: true,
    minPolarAngle: Math.PI * 0.2,
    maxPolarAngle: Math.PI * 0.56,
    onContextLost: options.onContextLost,
  });

  const texSize = options.mobileSimplified
    ? THREE_PERFORMANCE_BUDGETS.maxTextureSizeMobile
    : THREE_PERFORMANCE_BUDGETS.maxTextureSizeDesktop;

  // Book root assembled as a 10-part composite THREE.Group (3 silhouette scales)
  const bookRoot = new THREE.Group();
  bookRoot.rotation.set(0.24, -0.32, 0.02);
  runtime.scene.add(bookRoot);

  // Dimensions of physical Knowledge Book
  const coverW = 2.05;
  const coverH = 2.68;
  const coverThick = 0.075;
  const pageThick = 0.22;

  // Textures & Materials
  const coverTex = createBookCoverTexture(
    runtime.renderer,
    texSize,
    isClosingMode ? 'READY TO BEGIN' : 'THE LEARNING UNIVERSE',
  );
  const leftSpreadTex = createPageSpreadTexture(
    runtime.renderer,
    texSize,
    'left',
    options.subjects,
    options.initialSubject,
  );
  let rightSpreadTex = createPageSpreadTexture(
    runtime.renderer,
    texSize,
    'right',
    options.subjects,
    options.initialSubject,
  );

  const leatherMat = new THREE.MeshPhysicalMaterial({
    color: 0x1e2b6b,
    roughness: 0.42,
    metalness: 0.08,
    clearcoat: 0.48,
    clearcoatRoughness: 0.35,
  });

  const frontCoverMat = new THREE.MeshPhysicalMaterial({
    map: coverTex,
    roughness: 0.36,
    metalness: 0.12,
    clearcoat: 0.6,
    clearcoatRoughness: 0.28,
  });

  const brassTrimMat = new THREE.MeshStandardMaterial({
    color: 0xf4b860,
    roughness: 0.28,
    metalness: 0.85,
  });

  const cyanGlowMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x0891b2,
    emissiveIntensity: 0.55,
    roughness: 0.22,
    metalness: 0.3,
  });

  const pageEdgeMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    roughness: 0.82,
    metalness: 0.0,
  });

  const leftPageFaceMat = new THREE.MeshStandardMaterial({
    map: leftSpreadTex,
    roughness: 0.78,
    metalness: 0.0,
  });

  const rightPageFaceMat = new THREE.MeshStandardMaterial({
    map: rightSpreadTex,
    roughness: 0.78,
    metalness: 0.0,
  });

  // 1. Back cover board (hinged around spine at x = -coverW/2)
  const backPivot = new THREE.Group();
  backPivot.position.set(0, -pageThick * 0.5 - coverThick * 0.5, 0);
  bookRoot.add(backPivot);

  const backBoard = new THREE.Mesh(new THREE.BoxGeometry(coverW, coverThick, coverH), leatherMat);
  backBoard.position.set(0, 0, 0);
  backBoard.castShadow = true;
  backBoard.receiveShadow = true;
  backPivot.add(backBoard);

  // 2. Spine cylinder cap
  const spineMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(
      pageThick * 0.64,
      pageThick * 0.64,
      coverH + 0.01,
      20,
      1,
      false,
      Math.PI * 0.5,
      Math.PI,
    ),
    leatherMat,
  );
  spineMesh.rotation.x = Math.PI * 0.5;
  spineMesh.position.set(-coverW * 0.5 - 0.02, 0, 0);
  spineMesh.castShadow = true;
  bookRoot.add(spineMesh);

  // 3. Spine Accent Rings (2 brass bands)
  for (const zOffset of [-coverH * 0.34, coverH * 0.34]) {
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(pageThick * 0.66, 0.018, 10, 20, Math.PI),
      brassTrimMat,
    );
    band.rotation.z = Math.PI * 0.5;
    band.position.set(-coverW * 0.5 - 0.02, 0, zOffset);
    bookRoot.add(band);
  }

  // 4. Right / Base Page Stack
  const rightPages = new THREE.Mesh(
    new THREE.BoxGeometry(coverW - 0.14, pageThick * 0.9, coverH - 0.16),
    [pageEdgeMat, pageEdgeMat, rightPageFaceMat, pageEdgeMat, pageEdgeMat, pageEdgeMat],
  );
  rightPages.position.set(0.02, -pageThick * 0.05, 0);
  rightPages.castShadow = true;
  rightPages.receiveShadow = true;
  bookRoot.add(rightPages);

  // 5. Left Hinged Spread Leaf + Inner Cover (rotates open from spine)
  const frontCoverPivot = new THREE.Group();
  frontCoverPivot.position.set(-coverW * 0.5, pageThick * 0.45 + coverThick * 0.5, 0);
  bookRoot.add(frontCoverPivot);

  const frontBoard = new THREE.Mesh(new THREE.BoxGeometry(coverW, coverThick, coverH), [
    leatherMat,
    leatherMat,
    frontCoverMat,
    leftPageFaceMat,
    leatherMat,
    leatherMat,
  ]);
  frontBoard.position.set(coverW * 0.5, 0, 0);
  frontBoard.castShadow = true;
  frontBoard.receiveShadow = true;
  frontCoverPivot.add(frontBoard);

  // 6. Intermediate Turning Page Leaf (soft physical page thickness between cover and base stack)
  const midPagePivot = new THREE.Group();
  midPagePivot.position.set(-coverW * 0.5, pageThick * 0.25, 0);
  bookRoot.add(midPagePivot);

  const midPageMesh = new THREE.Mesh(new THREE.BoxGeometry(coverW - 0.16, 0.028, coverH - 0.18), [
    pageEdgeMat,
    pageEdgeMat,
    rightPageFaceMat,
    leftPageFaceMat,
    pageEdgeMat,
    pageEdgeMat,
  ]);
  midPageMesh.position.set((coverW - 0.16) * 0.5 + 0.04, 0, 0);
  midPagePivot.add(midPageMesh);

  // 7. Golden Corner Clasps on Front Cover
  const claspGeo = new THREE.BoxGeometry(0.16, coverThick + 0.015, 0.16);
  for (const zSign of [-1, 1]) {
    const clasp = new THREE.Mesh(claspGeo, brassTrimMat);
    clasp.position.set(coverW - 0.07, 0, zSign * (coverH * 0.5 - 0.07));
    frontCoverPivot.add(clasp);
  }

  // 8. Satin Bookmark Ribbon
  const ribbonCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.32, pageThick * 0.36, coverH * 0.44),
    new THREE.Vector3(0.36, pageThick * 0.08, coverH * 0.56),
    new THREE.Vector3(0.39, -pageThick * 0.65, coverH * 0.68),
  ]);
  const ribbonMesh = new THREE.Mesh(
    new THREE.TubeGeometry(ribbonCurve, 18, 0.028, 8, false),
    brassTrimMat,
  );
  bookRoot.add(ribbonMesh);

  // 9. Restrained Orbital Knowledge Arc beneath open spread
  const orbitArc = new THREE.Mesh(
    new THREE.TorusGeometry(2.15, 0.022, 12, options.mobileSimplified ? 42 : 72, Math.PI * 1.15),
    cyanGlowMat,
  );
  orbitArc.rotation.set(Math.PI * 0.5, 0, -Math.PI * 0.08);
  orbitArc.position.set(0, -0.58, 0);
  runtime.scene.add(orbitArc);

  // 10. Grounded Contact Shadow Plane
  const shadowTex = createRadialContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.52,
  });
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(5.8, 4.6), shadowMat);
  shadowPlane.rotation.x = -Math.PI * 0.5;
  shadowPlane.position.y = -0.82;
  runtime.scene.add(shadowPlane);

  // Interactive State
  let isOpen = options.initialOpen;
  let openProgress = options.initialOpen ? 1 : 0;
  let paused = false;
  let pointerX = 0;
  let pointerY = 0;
  let dragStartX = 0;
  let dragStartY = 0;
  let userDraggingOrbit = false;
  let currentSubject = options.initialSubject;

  const applyKinematicPose = (progress: number, elapsed: number) => {
    // Smooth open hinge angle (0 = closed, ~2.82 rad = crisp readable open spread)
    frontCoverPivot.rotation.z = progress * 2.82;
    midPagePivot.rotation.z = THREE.MathUtils.clamp((progress - 0.12) / 0.88, 0, 1) * 2.68;

    // Gentle recentering when opening so both left & right pages stay centered in view
    const targetBookX = progress * 0.86;
    const baseTiltX = isClosingMode ? 0.28 : 0.22 + progress * 0.14;
    const baseRotY = isClosingMode ? -0.18 : -0.34 + progress * 0.24;

    const floatY = options.reducedMotion || paused ? 0 : Math.sin(elapsed * 1.15) * 0.035;
    const swayY = options.reducedMotion || paused ? 0 : Math.sin(elapsed * 0.55) * 0.045;

    bookRoot.position.x = THREE.MathUtils.lerp(bookRoot.position.x, targetBookX, 0.18);
    bookRoot.position.y = floatY;
    bookRoot.rotation.x = baseTiltX + pointerY * (options.reducedMotion ? 0 : 0.07);
    bookRoot.rotation.y = baseRotY + swayY + pointerX * (options.reducedMotion ? 0 : 0.12);

    orbitArc.scale.setScalar(0.88 + progress * 0.14);
    cyanGlowMat.emissiveIntensity = 0.3 + progress * 0.45;
  };

  // Initial pose
  applyKinematicPose(openProgress, 0);

  const canvasEl = runtime.renderer.domElement;
  canvasEl.style.cursor = 'grab';

  const handleOrbitStart = () => {
    userDraggingOrbit = true;
    canvasEl.style.cursor = 'grabbing';
  };
  const handleOrbitEnd = () => {
    userDraggingOrbit = false;
    canvasEl.style.cursor = 'grab';
  };
  runtime.controls?.addEventListener('start', handleOrbitStart);
  runtime.controls?.addEventListener('end', handleOrbitEnd);

  const handlePointerDown = (e: PointerEvent) => {
    dragStartX = e.clientX;
    dragStartY = e.clientY;
  };

  const handlePointerMove = (e: PointerEvent) => {
    const rect = canvasEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }
    pointerX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerY = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    if (!options.reducedMotion && !paused) {
      runtime.requestRender();
    }
  };

  const handlePointerUp = (e: PointerEvent) => {
    const dist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
    if (dist > 6 || userDraggingOrbit) {
      return;
    }
    const rect = canvasEl.getBoundingClientRect();
    _pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    _pointer.y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    _raycaster.setFromCamera(_pointer, runtime.camera);
    const hits = _raycaster.intersectObject(bookRoot, true);
    if (hits.length > 0) {
      isOpen = !isOpen;
      options.onToggleOpen?.(isOpen);
      runtime.requestRender();
    }
  };

  canvasEl.addEventListener('pointerdown', handlePointerDown);
  canvasEl.addEventListener('pointermove', handlePointerMove);
  canvasEl.addEventListener('pointerup', handlePointerUp);

  runtime.startLoop((delta, totalElapsed) => {
    const targetOpen = isOpen ? 1 : 0;
    const prev = openProgress;
    if (options.reducedMotion) {
      openProgress = targetOpen;
    } else {
      openProgress = THREE.MathUtils.damp(openProgress, targetOpen, 6.2, delta);
      if (Math.abs(openProgress - targetOpen) < 0.002) {
        openProgress = targetOpen;
      }
    }
    applyKinematicPose(openProgress, totalElapsed);
    const stillTransitioning =
      Math.abs(openProgress - prev) > 0.0005 || openProgress !== targetOpen;
    const continuousGentleMotion = !options.reducedMotion && !paused && !runtime.isSoftwareGl;
    return stillTransitioning || continuousGentleMotion;
  });

  return {
    setOpen: (nextOpen: boolean) => {
      if (isOpen === nextOpen) {
        return;
      }
      isOpen = nextOpen;
      if (options.reducedMotion) {
        openProgress = isOpen ? 1 : 0;
        applyKinematicPose(openProgress, 0);
      }
      runtime.requestRender();
    },
    setSelectedSubject: (subjectName: string) => {
      if (currentSubject === subjectName) {
        return;
      }
      currentSubject = subjectName;
      const oldRight = rightSpreadTex;
      const nextRight = createPageSpreadTexture(
        runtime.renderer,
        texSize,
        'right',
        options.subjects,
        subjectName,
      );
      rightPageFaceMat.map = nextRight;
      rightPageFaceMat.needsUpdate = true;
      rightSpreadTex = nextRight;
      oldRight.dispose();
      runtime.requestRender();
    },
    setPaused: (nextPaused: boolean) => {
      paused = nextPaused;
      if (!paused) {
        runtime.requestRender();
      }
    },
    dispose: () => {
      canvasEl.removeEventListener('pointerdown', handlePointerDown);
      canvasEl.removeEventListener('pointermove', handlePointerMove);
      canvasEl.removeEventListener('pointerup', handlePointerUp);
      runtime.controls?.removeEventListener('start', handleOrbitStart);
      runtime.controls?.removeEventListener('end', handleOrbitEnd);
      leftSpreadTex.dispose();
      rightSpreadTex.dispose();
      coverTex.dispose();
      shadowTex.dispose();
      runtime.dispose();
    },
  };
}
