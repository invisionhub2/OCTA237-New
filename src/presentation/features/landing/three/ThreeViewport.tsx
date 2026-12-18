import { Eye, Pause, Play } from 'lucide-react';
import { Component, type ReactNode, useEffect, useRef, useState } from 'react';
import { THREE_PERFORMANCE_BUDGETS } from './interaction-spec.ts';

interface FallbackErrorBoundaryProps {
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

interface FallbackErrorBoundaryState {
  readonly hasError: boolean;
}

class ThreeErrorBoundary extends Component<FallbackErrorBoundaryProps, FallbackErrorBoundaryState> {
  public override state: FallbackErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): FallbackErrorBoundaryState {
    return { hasError: true };
  }

  public override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export interface ThreeSceneEnvironment {
  readonly reducedMotion: boolean;
  readonly mobileSimplified: boolean;
}

export interface ThreeSceneLifecycle {
  readonly setPaused?: (paused: boolean) => void;
  readonly dispose: () => void;
}

export interface ThreeViewportProps {
  readonly label: string;
  readonly heightClassName?: string;
  readonly fallback: ReactNode;
  readonly footerHint?: string;
  readonly mountScene: (
    container: HTMLElement,
    env: ThreeSceneEnvironment,
    onContextLost: () => void,
  ) => Promise<ThreeSceneLifecycle>;
  readonly className?: string;
  readonly variant?: 'dark' | 'light';
}

function readReducedMotionPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function readMobileViewport(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return window.innerWidth < THREE_PERFORMANCE_BUDGETS.mobileBreakpointPx;
}

function canUseWebGl(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  try {
    const testCanvas = document.createElement('canvas');
    const gl =
      testCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
      testCanvas.getContext('webgl', { failIfMajorPerformanceCaveat: false });
    if (!gl) {
      return false;
    }
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function ThreeViewport({
  label,
  heightClassName = 'h-[320px] sm:h-[380px]',
  fallback,
  footerHint,
  mountScene,
  className = '',
  variant = 'dark',
}: ThreeViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const lifecycleRef = useRef<ThreeSceneLifecycle | null>(null);

  const [webglReady] = useState(() => canUseWebGl());
  const [forceFallback2D, setForceFallback2D] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [paused, setPaused] = useState(false);
  const [reducedMotion] = useState(() => readReducedMotionPreference());

  const mountSceneRef = useRef(mountScene);
  useEffect(() => {
    mountSceneRef.current = mountScene;
  }, [mountScene]);

  const show3D = webglReady && !forceFallback2D && !contextLost;

  useEffect(() => {
    if (!show3D || !containerRef.current) {
      return;
    }
    let active = true;
    const host = containerRef.current;

    void mountSceneRef
      .current(
        host,
        {
          reducedMotion: readReducedMotionPreference(),
          mobileSimplified: readMobileViewport(),
        },
        () => {
          if (active) {
            setContextLost(true);
          }
        },
      )
      .then((lifecycle) => {
        if (!active) {
          lifecycle.dispose();
          return;
        }
        lifecycleRef.current = lifecycle;
        lifecycle.setPaused?.(paused);
      })
      .catch(() => {
        if (active) {
          setContextLost(true);
        }
      });

    return () => {
      active = false;
      lifecycleRef.current?.dispose();
      lifecycleRef.current = null;
    };
  }, [show3D]);

  useEffect(() => {
    lifecycleRef.current?.setPaused?.(paused);
  }, [paused]);

  const controlSurfaceClass =
    variant === 'dark'
      ? 'border-white/25 bg-[var(--color-brand-navy)] text-white hover:bg-[#1E3A8A]'
      : 'border-rule-strong bg-white text-ink hover:bg-surface-subtle';

  return (
    <ThreeErrorBoundary fallback={fallback}>
      <div className={`relative ${className}`}>
        {show3D ? (
          <div className="relative overflow-hidden rounded-2xl">
            <div
              ref={containerRef}
              role="img"
              aria-label={label}
              className={`w-full ${heightClassName}`}
            />

            {/* Single compact top-right accessibility bar (no backdrop-blur over WebGL) */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1">
              {footerHint ? (
                <p
                  className={`text-xs font-medium ${
                    variant === 'dark' ? 'text-[#CBD5E1]' : 'text-muted'
                  }`}
                >
                  {footerHint}
                </p>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                {!reducedMotion ? (
                  <button
                    type="button"
                    onClick={() => setPaused((prev) => !prev)}
                    aria-pressed={paused}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${controlSurfaceClass}`}
                  >
                    {paused ? (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Resume Motion</span>
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Pause Motion</span>
                      </>
                    )}
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => setForceFallback2D(true)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${controlSurfaceClass}`}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>2D Summary</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div>
            {fallback}
            {webglReady && forceFallback2D && !contextLost ? (
              <div className="mt-2 flex justify-end px-1">
                <button
                  type="button"
                  onClick={() => setForceFallback2D(false)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${controlSurfaceClass}`}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Restore 3D Scene</span>
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </ThreeErrorBoundary>
  );
}
