/**
 * Stage 1 — OCTA237: The Learning Universe 3D Interaction & Purpose Specification
 *
 * Every 3D scene and interactive mesh in the landing experience must justify its
 * spatial presence, interaction contract, performance budget, and accessible 2D fallback.
 */

export type SceneId =
  | 'hero-book'
  | 'subject-pathways'
  | 'cbt-station'
  | 'progress-pathway'
  | 'analytics-constellation'
  | 'story-journey'
  | 'closing-convergence';

export interface ThreeObjectInteractionSpec {
  readonly id: SceneId;
  readonly objectName: string;
  readonly represents: string;
  readonly why3D: string;
  readonly onHover: string;
  readonly onClick: string;
  readonly onTouch: string;
  readonly onScroll: string;
  readonly reveals: string;
  readonly educationalBenefit: string;
  readonly fallback2D: string;
}

export const THREE_PERFORMANCE_BUDGETS = {
  maxPixelRatioGpu: 2,
  maxPixelRatioSoftwareGl: 1,
  maxTextureSizeDesktop: 1024,
  maxTextureSizeMobile: 512,
  maxActiveLightsPerScene: 4,
  maxShadowCastersPerScene: 1,
  mobileBreakpointPx: 768,
  offscreenPauseMargin: '120px',
  softwareGlAfterDrawPauseMs: 80,
} as const;

export const LEARNING_UNIVERSE_SPECS: Readonly<Record<SceneId, ThreeObjectInteractionSpec>> = {
  'hero-book': {
    id: 'hero-book',
    objectName: 'The Knowledge Book',
    represents:
      'A structured, layered physical study volume containing OCTA237 JAMB UTME subjects and syllabus topics.',
    why3D:
      'Depth, thickness, hinged covers, and turning spreads convey that OCTA237 organises real curriculum breadth rather than flat random question lists.',
    onHover: 'Gentle cursor tilt parallax and subtle cyan bookmark sheen.',
    onClick:
      'Toggles the cover open or closed; selecting internal subject tabs switches active study preview.',
    onTouch: 'One-finger drag rotates the book gently; tap toggles open/closed.',
    onScroll: 'Subtly settles cover inclination while keeping primary CTAs unobstructed.',
    reveals:
      'Active supported JAMB subjects (English, Mathematics, Physics, Chemistry, Biology, Economics).',
    educationalBenefit:
      'Visitors immediately grasp how OCTA237 turns past questions into a structured study resource.',
    fallback2D:
      'Layered Scholar Glow HTML book card displaying supported JAMB subjects with instant Open/Close toggle.',
  },
  'subject-pathways': {
    id: 'subject-pathways',
    objectName: 'Spatial Subject & Topic Pathway Network',
    represents:
      'The hierarchical curriculum graph: Subject -> Syllabus Topic -> Practice Question.',
    why3D:
      'Spatial elevation isolates the chosen subject in the foreground while dimming unselected nodes and drawing luminous pathway arcs to child topics.',
    onHover: 'Highlights hovered subject plinth or topic node with subtle rim lift.',
    onClick:
      'Focuses the chosen subject, recedes other subjects, and expands selectable topic nodes.',
    onTouch:
      'Tap a subject or topic node (synced with accessible button controls below) to inspect topics and sample questions.',
    onScroll: 'Gently rotates the pathway orbit angle when entering the viewport.',
    reveals:
      'Topic nodes belonging to the selected subject and an interactive topic sample question.',
    educationalBenefit:
      'Clarifies how OCTA237 decomposes broad JAMB subjects into actionable syllabus objectives.',
    fallback2D:
      'Interactive 2D SVG pathway graph + HTML subject & topic buttons with identical sample question reveal.',
  },
  'cbt-station': {
    id: 'cbt-station',
    objectName: '3D Examination Plinth & Feedback Prism',
    represents:
      'A calm CBT study station responding to question selection, grading, and explanation states.',
    why3D:
      'Physical depth and light-state shifts communicate the transition between attempting a question, receiving restrained feedback, and gaining conceptual clarity.',
    onHover: 'Subtle inclination toward pointer without disturbing HTML question legibility.',
    onClick: 'Synchronised directly with HTML radio choices, Submit, and Explanation steps.',
    onTouch: 'Syncs with touch taps on question options and explanation steps.',
    onScroll: 'Unfolds the station bezel cleanly into resting reading posture.',
    reveals:
      'Restrained Success Green clarity beam on correct answers or gentle Learning Amber correction glow on misses.',
    educationalBenefit:
      'Demonstrates calm, mistake-focused learning feedback without visual shaming.',
    fallback2D:
      'Scholar Glow gradient bezel housing the readable HTML CBT simulator and step-by-step explanation strip.',
  },
  'progress-pathway': {
    id: 'progress-pathway',
    objectName: 'Rising Learning Milestone Staircase',
    represents:
      'Four connected preparation platforms advancing from baseline diagnostic through steady review.',
    why3D:
      'Ascending stepped platforms make cumulative improvement tangible across repeated study sessions.',
    onHover: 'Softly illuminates the hovered milestone platform cap.',
    onClick: 'Activates the clicked milestone stage and advances the illuminated progress beam.',
    onTouch: 'Tap any milestone step button or platform to inspect that stage.',
    onScroll: 'Gradually advances active highlight without ever locking page scroll.',
    reveals: 'Illustrative milestone description and study guidance (never guaranteed outcomes).',
    educationalBenefit:
      'Reinforces that steady topic practice drives measurable readiness over time.',
    fallback2D: 'Accessible 4-step milestone selector with progress bar and stage notes.',
  },
  'analytics-constellation': {
    id: 'analytics-constellation',
    objectName: '3D Subject & Weak-Topic Comparison Columns',
    represents: 'Illustrative subject accuracy columns alongside weak-topic priority indicators.',
    why3D:
      'Height differentials across foreground/midground pillars highlight low-accuracy weak topics beside stronger subjects.',
    onHover:
      'Emphasises the hovered subject column while synced HTML labels announce exact ratios.',
    onClick:
      'Selects a subject or weak topic to inspect missed-question diagnostics and suggested drills.',
    onTouch: 'Tap a pillar or HTML list item to inspect weak-topic recommendations.',
    onScroll: 'Rises columns smoothly from baseline to illustrative target percentages.',
    reveals: 'Subject accuracy, weak-topic breakdowns, and illustrative practice progression.',
    educationalBenefit:
      'Shows how students quickly spot low-accuracy topics that deserve evening focus.',
    fallback2D: 'Accessible HTML/SVG bars, weak-topic accordion, and numeric tables.',
  },
  'story-journey': {
    id: 'story-journey',
    objectName: 'Connected 4-Stage Waypoint Ribbon',
    represents: 'The continuous study loop: Choose -> Practise -> Understand -> Improve.',
    why3D:
      'A continuous curved spine visually binds all four workflow steps into one repeatable study habit.',
    onHover: 'Brightens the corresponding stage beacon.',
    onClick: 'Selects stage 1-4 and reveals its workspace explanation.',
    onTouch: 'Tap any stage control to move the active waypoint.',
    onScroll: 'Advances active waypoint softly as the visitor reads down the section.',
    reveals: 'How each OCTA237 module fits into daily candidate preparation.',
    educationalBenefit: 'Simplifies the platform workflow into four memorable actions.',
    fallback2D: 'Connected 4-stage HTML stepper with clear descriptions.',
  },
  'closing-convergence': {
    id: 'closing-convergence',
    objectName: 'Converging Knowledge Book & Start Pathway',
    represents: 'The open study pathway closing neatly into a ready-to-launch preparation plan.',
    why3D:
      'Closing the book covers cleanly echoes the opening Hero book and invites the visitor to begin their first question.',
    onHover: 'Gentle compass ribbon shimmer.',
    onClick: 'Toggles closing/ready pose while CTA buttons remain immediately clickable.',
    onTouch: 'Tap to preview open/ready state alongside primary signup and login CTAs.',
    onScroll: 'Aligns the book spine and pathway beam cleanly above the conversion buttons.',
    reveals: 'Direct transition into registration or login.',
    educationalBenefit: 'Creates narrative closure from exploration to taking action.',
    fallback2D:
      'Scholar Glow geometric crest framing the Start Practising Free and Log In actions.',
  },
};
