import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { THREE_PERFORMANCE_BUDGETS } from './interaction-spec.ts';

const _tempSize = new THREE.Vector2();

export function detectSoftwareWebGl(): boolean {
  if (typeof document === 'undefined') {
    return true;
  }
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') ?? probeCanvas.getContext('webgl');
    if (!gl) {
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function isWebGlSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false });
    if (!gl) {
      return false;
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function disposeObjectHierarchy(root: THREE.Object3D): void {
  root.traverse((obj: THREE.Object3D) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      obj.geometry.dispose();
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of materials) {
        if (!mat) {
          continue;
        }
        const record = mat as unknown as Record<string, unknown>;
        for (const value of Object.values(record) as readonly unknown[]) {
          if (value instanceof THREE.Texture) {
            value.dispose();
          }
        }
        mat.dispose();
      }
    }
  });
}

export interface ManagedSceneConfig {
  readonly container: HTMLElement;
  readonly reducedMotion: boolean;
  readonly mobileSimplified: boolean;
  readonly backgroundHex?: number;
  readonly fogHex?: number;
  readonly fogNear?: number;
  readonly fogFar?: number;
  readonly cameraPosition: readonly [number, number, number];
  readonly cameraTarget?: readonly [number, number, number];
  readonly fov?: number;
  readonly enableOrbit?: boolean;
  readonly minPolarAngle?: number;
  readonly maxPolarAngle?: number;
  readonly minAzimuthAngle?: number;
  readonly maxAzimuthAngle?: number;
  readonly onContextLost?: () => void;
}

export interface ManagedSceneRuntime {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls | null;
  readonly isSoftwareGl: boolean;
  readonly requestRender: () => void;
  readonly startLoop: (onFrame: (delta: number, elapsed: number) => boolean) => void;
  readonly stopLoop: () => void;
  readonly dispose: () => void;
}

export function createManagedSceneRuntime(config: ManagedSceneConfig): ManagedSceneRuntime {
  const isSoftwareGl = detectSoftwareWebGl();
  const maxDpr = isSoftwareGl
    ? THREE_PERFORMANCE_BUDGETS.maxPixelRatioSoftwareGl
    : config.mobileSimplified
      ? Math.min(window.devicePixelRatio || 1, 1.5)
      : Math.min(window.devicePixelRatio || 1, THREE_PERFORMANCE_BUDGETS.maxPixelRatioGpu);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: config.backgroundHex === undefined,
    powerPreference: config.mobileSimplified ? 'default' : 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setPixelRatio(maxDpr);
  renderer.shadowMap.enabled = !isSoftwareGl && !config.mobileSimplified;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const width = Math.max(config.container.clientWidth, 300);
  const height = Math.max(config.container.clientHeight, 240);
  renderer.setSize(width, height, false);
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.touchAction = 'pan-y';
  config.container.innerHTML = '';
  config.container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  if (config.backgroundHex !== undefined) {
    scene.background = new THREE.Color(config.backgroundHex);
  }
  if (config.fogHex !== undefined) {
    scene.fog = new THREE.Fog(config.fogHex, config.fogNear ?? 14, config.fogFar ?? 34);
  }

  // Mandatory Studio Environment Reflections (RoomEnvironment) on all devices
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
  scene.environment = envTarget.texture;
  roomEnv.dispose();
  pmremGenerator.dispose();

  // Balanced Scholar Glow 3-Point Rig (max 1 shadow caster)
  const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x172554, 0.85);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfffbeb, 1.45);
  keyLight.position.set(4.5, 7.5, 5.5);
  if (renderer.shadowMap.enabled) {
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 24;
    const d = 5.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
  }
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x22d3ee, 0.9);
  rimLight.position.set(-5.0, 3.5, -4.5);
  scene.add(rimLight);

  const camera = new THREE.PerspectiveCamera(config.fov ?? 40, width / height, 0.1, 80);
  camera.position.set(...config.cameraPosition);
  const targetVec = new THREE.Vector3(...(config.cameraTarget ?? [0, 0, 0]));
  camera.lookAt(targetVec);

  let controls: OrbitControls | null = null;
  if (config.enableOrbit) {
    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(targetVec);
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl && !config.reducedMotion;
    controls.dampingFactor = 0.06;
    controls.rotateSpeed = config.mobileSimplified ? 0.55 : 0.72;
    controls.minPolarAngle = config.minPolarAngle ?? Math.PI * 0.24;
    controls.maxPolarAngle = config.maxPolarAngle ?? Math.PI * 0.54;
    if (config.minAzimuthAngle !== undefined) {
      controls.minAzimuthAngle = config.minAzimuthAngle;
    }
    if (config.maxAzimuthAngle !== undefined) {
      controls.maxAzimuthAngle = config.maxAzimuthAngle;
    }
    controls.update();
  }

  let disposed = false;
  let inViewport = true;
  let frameId = 0;
  let renderBusy = false;
  let renderDirty = false;
  let loopCallback: ((delta: number, elapsed: number) => boolean) | null = null;
  let lastTimestamp = 0;
  let elapsed = 0;
  let compiled = false;

  const afterDraw = (cb: () => void) => {
    if (disposed) {
      return;
    }
    try {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) {
              gl.deleteSync(sync);
            }
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) {
              gl.deleteSync(sync);
            }
            frameId = window.setTimeout(cb, THREE_PERFORMANCE_BUDGETS.softwareGlAfterDrawPauseMs);
          }
        };
        frameId = window.setTimeout(poll, 5);
        return;
      }
    } catch {
      // Fallback below if WebGL1 or context temporarily unavailable
    }
    frameId = window.setTimeout(cb, THREE_PERFORMANCE_BUDGETS.softwareGlAfterDrawPauseMs);
  };

  const renderFrame = (delta: number, totalElapsed: number) => {
    if (disposed || !inViewport) {
      return false;
    }
    if (!compiled && !isSoftwareGl) {
      renderer.compile(scene, camera);
      compiled = true;
    }
    let keepAnimating = false;
    if (loopCallback) {
      keepAnimating = loopCallback(delta, totalElapsed);
    }
    if (controls) {
      const moved = controls.update();
      if (moved) {
        keepAnimating = true;
      }
    }
    renderer.render(scene, camera);
    return keepAnimating;
  };

  const requestRender = () => {
    if (disposed || !inViewport) {
      return;
    }
    if (renderBusy) {
      renderDirty = true;
      return;
    }
    renderBusy = true;
    frameId = window.requestAnimationFrame((now) => {
      if (disposed) {
        renderBusy = false;
        return;
      }
      renderDirty = false;
      const dt = lastTimestamp > 0 ? Math.min((now - lastTimestamp) / 1000, 0.06) : 0.016;
      lastTimestamp = now;
      elapsed += dt;
      const shouldContinue = renderFrame(dt, elapsed);
      const done = () => {
        renderBusy = false;
        if (disposed || !inViewport) {
          return;
        }
        if (shouldContinue || renderDirty) {
          requestRender();
        }
      };
      if (isSoftwareGl) {
        afterDraw(done);
      } else {
        done();
      }
    });
  };

  const stopLoop = () => {
    window.cancelAnimationFrame(frameId);
    window.clearTimeout(frameId);
    renderBusy = false;
    renderDirty = false;
  };

  const startLoop = (onFrame: (delta: number, totalElapsed: number) => boolean) => {
    loopCallback = onFrame;
    lastTimestamp = 0;
    requestRender();
  };

  const handleOrbitChange = () => {
    requestRender();
  };
  controls?.addEventListener('change', handleOrbitChange);

  const handleResize = () => {
    if (disposed) {
      return;
    }
    const w = Math.max(config.container.clientWidth, 300);
    const h = Math.max(config.container.clientHeight, 240);
    renderer.getSize(_tempSize);
    if (_tempSize.width === w && _tempSize.height === h) {
      return;
    }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    requestRender();
  };

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(config.container);
  }
  window.addEventListener('resize', handleResize);

  let intersectionObserver: IntersectionObserver | null = null;
  if (typeof IntersectionObserver === 'function') {
    intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) {
          return;
        }
        const nowVisible = entry.isIntersecting;
        if (nowVisible && !inViewport) {
          inViewport = true;
          lastTimestamp = 0;
          requestRender();
        } else if (!nowVisible && inViewport) {
          inViewport = false;
          stopLoop();
        }
      },
      { rootMargin: THREE_PERFORMANCE_BUDGETS.offscreenPauseMargin, threshold: 0.01 },
    );
    intersectionObserver.observe(config.container);
  }

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    stopLoop();
    config.onContextLost?.();
  };
  renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    stopLoop();
    resizeObserver?.disconnect();
    intersectionObserver?.disconnect();
    window.removeEventListener('resize', handleResize);
    controls?.removeEventListener('change', handleOrbitChange);
    controls?.dispose();
    renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
    disposeObjectHierarchy(scene);
    envTarget.dispose();
    renderer.dispose();
  };

  return {
    scene,
    camera,
    renderer,
    controls,
    isSoftwareGl,
    requestRender,
    startLoop,
    stopLoop,
    dispose,
  };
}
