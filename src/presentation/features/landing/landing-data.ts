export interface DemoOption {
  readonly key: 'A' | 'B' | 'C' | 'D';
  readonly text: string;
}

export type DemoSubjectKey = 'Use of English' | 'Mathematics' | 'Physics' | 'Chemistry';

export interface DemoQuestion {
  readonly id: string;
  readonly subject: DemoSubjectKey;
  readonly topic: string;
  readonly stem: string;
  readonly options: readonly DemoOption[];
  readonly correctKey: 'A' | 'B' | 'C' | 'D';
  readonly explanation: string;
}

export const HERO_ANCHOR_QUESTION: DemoQuestion = {
  id: 'hero-mth-1',
  subject: 'Mathematics',
  topic: 'Linear Equations',
  stem: 'If 3x + 5 = 20, what is the value of x?',
  options: [
    { key: 'A', text: '3' },
    { key: 'B', text: '5' },
    { key: 'C', text: '7' },
    { key: 'D', text: '8' },
  ],
  correctKey: 'B',
  explanation: 'Subtract 5 from both sides to get 3x = 15, then divide by 3 to obtain x = 5.',
};

export const CBT_DEMO_QUESTIONS: readonly DemoQuestion[] = [
  {
    id: 'demo-mth-1',
    subject: 'Mathematics',
    topic: 'Linear Equations',
    stem: 'If 3x + 5 = 20, what is the value of x?',
    options: [
      { key: 'A', text: '3' },
      { key: 'B', text: '5' },
      { key: 'C', text: '7' },
      { key: 'D', text: '8' },
    ],
    correctKey: 'B',
    explanation: 'Subtract 5 from both sides: 3x = 15, then divide by 3 to get x = 5.',
  },
  {
    id: 'demo-eng-1',
    subject: 'Use of English',
    topic: 'Tense Sequence',
    stem: 'By the time we reached the station, the train ______.',
    options: [
      { key: 'A', text: 'leaves' },
      { key: 'B', text: 'had left' },
      { key: 'C', text: 'has left' },
      { key: 'D', text: 'is leaving' },
    ],
    correctKey: 'B',
    explanation:
      "The past perfect tense ('had left') shows an action completed prior to another past action ('reached the station').",
  },
  {
    id: 'demo-eng-2',
    subject: 'Use of English',
    topic: 'Concord & Agreement',
    stem: 'Neither the principal nor the teachers ______ present at the briefing.',
    options: [
      { key: 'A', text: 'was' },
      { key: 'B', text: 'is' },
      { key: 'C', text: 'were' },
      { key: 'D', text: 'has been' },
    ],
    correctKey: 'C',
    explanation:
      "With 'neither...nor', the verb agrees with the nearer subject ('the teachers'), which is plural ('were').",
  },
  {
    id: 'demo-mth-2',
    subject: 'Mathematics',
    topic: 'Indices & Logarithms',
    stem: 'Evaluate log₁₀(1000) + log₁₀(0.01).',
    options: [
      { key: 'A', text: '1' },
      { key: 'B', text: '2' },
      { key: 'C', text: '5' },
      { key: 'D', text: '-1' },
    ],
    correctKey: 'A',
    explanation: 'log₁₀(10³) = 3 and log₁₀(10⁻²) = -2, so 3 + (-2) = 1.',
  },
  {
    id: 'demo-phy-1',
    subject: 'Physics',
    topic: 'Mechanics — Motion',
    stem: 'A car accelerates uniformly from rest at 4 m/s² for 5 s. What distance does it cover?',
    options: [
      { key: 'A', text: '20 m' },
      { key: 'B', text: '40 m' },
      { key: 'C', text: '50 m' },
      { key: 'D', text: '100 m' },
    ],
    correctKey: 'C',
    explanation: 'Using s = ut + ½at² with u = 0: s = 0 + ½ × 4 × 5² = 2 × 25 = 50 m.',
  },
  {
    id: 'demo-phy-2',
    subject: 'Physics',
    topic: 'Electricity',
    stem: 'Three 6 Ω resistors are connected in parallel. What is their equivalent resistance?',
    options: [
      { key: 'A', text: '2 Ω' },
      { key: 'B', text: '3 Ω' },
      { key: 'C', text: '9 Ω' },
      { key: 'D', text: '18 Ω' },
    ],
    correctKey: 'A',
    explanation: '1/R = 1/6 + 1/6 + 1/6 = 3/6 = 1/2, hence R = 2 Ω.',
  },
  {
    id: 'demo-chm-1',
    subject: 'Chemistry',
    topic: 'Stoichiometry',
    stem: 'What is the empirical formula of a compound containing 40% carbon, 6.7% hydrogen, and 53.3% oxygen by mass? (C = 12, H = 1, O = 16)',
    options: [
      { key: 'A', text: 'CH₂O' },
      { key: 'B', text: 'C₂H₄O' },
      { key: 'C', text: 'CHO₂' },
      { key: 'D', text: 'C₂H₂O' },
    ],
    correctKey: 'A',
    explanation:
      'Mole ratio C : H : O = (40/12) : (6.7/1) : (53.3/16) ≈ 3.33 : 6.7 : 3.33 = 1 : 2 : 1, giving CH₂O.',
  },
  {
    id: 'demo-chm-2',
    subject: 'Chemistry',
    topic: 'Acids, Bases & Salts',
    stem: 'Which gas is liberated when dilute hydrochloric acid reacts with zinc granules?',
    options: [
      { key: 'A', text: 'Oxygen' },
      { key: 'B', text: 'Chlorine' },
      { key: 'C', text: 'Hydrogen' },
      { key: 'D', text: 'Nitrogen' },
    ],
    correctKey: 'C',
    explanation: 'Zn(s) + 2HCl(aq) → ZnCl₂(aq) + H₂(g). Dilute acids liberate hydrogen with zinc.',
  },
];

export const CBT_DEMO_SUBJECTS: readonly DemoSubjectKey[] = [
  'Mathematics',
  'Use of English',
  'Physics',
  'Chemistry',
];

export interface FallbackSubjectSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly publishedTopicCount: number;
  readonly publishedVersionId?: string | null;
}

export const FALLBACK_JAMB_SUBJECTS: readonly FallbackSubjectSummary[] = [
  {
    id: 'subj-eng',
    code: 'ENG',
    name: 'Use of English',
    description: 'Comprehension passages, lexis and structure, tense sequence, and oral forms.',
    publishedTopicCount: 5,
  },
  {
    id: 'subj-mth',
    code: 'MTH',
    name: 'Mathematics',
    description: 'Indices, logarithms, quadratic equations, calculus, geometry, and statistics.',
    publishedTopicCount: 6,
  },
  {
    id: 'subj-phy',
    code: 'PHY',
    name: 'Physics',
    description: 'Mechanics, waves, optics, electricity, and modern physics problem solving.',
    publishedTopicCount: 5,
  },
  {
    id: 'subj-chm',
    code: 'CHM',
    name: 'Chemistry',
    description:
      'Stoichiometry, atomic structure, electrolysis, chemical equilibria, and organics.',
    publishedTopicCount: 5,
  },
  {
    id: 'subj-bio',
    code: 'BIO',
    name: 'Biology',
    description: 'Cell biology, genetics, ecology, plant and human physiology.',
    publishedTopicCount: 4,
  },
  {
    id: 'subj-eco',
    code: 'ECO',
    name: 'Economics',
    description: 'Demand and supply, national income, market structures, and public finance.',
    publishedTopicCount: 4,
  },
];

export interface TopicPathwayNode {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly samplePrompt: string;
  readonly sampleAnswer: string;
}

export const SUBJECT_PATHWAY_TOPICS: Readonly<Record<string, readonly TopicPathwayNode[]>> = {
  ENG: [
    {
      id: 'eng-tense',
      title: 'Tense Sequence & Clauses',
      summary: 'Align verb tenses across subordinate clauses and reported speech.',
      samplePrompt: 'By the time we reached the station, the train ______.',
      sampleAnswer: 'had left — completes the earlier past action cleanly.',
    },
    {
      id: 'eng-concord',
      title: 'Lexis, Structure & Concord',
      summary: 'Subject-verb agreement with compound and correlative subjects.',
      samplePrompt: 'Neither the principal nor the teachers ______ present.',
      sampleAnswer: 'were — matches the nearer plural noun ("the teachers").',
    },
    {
      id: 'eng-oral',
      title: 'Oral Forms & Stress',
      summary: 'Primary syllable stress patterns and vowel contrast recognition.',
      samplePrompt:
        'Identify the word carrying stress on the second syllable: A-ca-DEM-ic vs re-SPOND.',
      sampleAnswer: 're-SPOND places primary stress on syllable two.',
    },
  ],
  MTH: [
    {
      id: 'mth-linear',
      title: 'Linear & Algebraic Equations',
      summary: 'Isolate unknown variables quickly under timed UTME pacing.',
      samplePrompt: 'If 3x + 5 = 20, what is the value of x?',
      sampleAnswer: 'x = 5 — subtract 5 from both sides and divide by 3.',
    },
    {
      id: 'mth-logs',
      title: 'Indices & Logarithms',
      summary: 'Apply base-10 log laws and fractional exponent transformations.',
      samplePrompt: 'Evaluate log₁₀(1000) + log₁₀(0.01).',
      sampleAnswer: '1 — combine 3 + (-2).',
    },
    {
      id: 'mth-quad',
      title: 'Quadratic Equations & Roots',
      summary: 'Connect sum/product of roots and discriminants without full expansion.',
      samplePrompt: 'For 2x² - 7x + 3 = 0, find the sum of roots.',
      sampleAnswer: '7/2 — equals -b / a.',
    },
  ],
  PHY: [
    {
      id: 'phy-mech',
      title: 'Mechanics & Uniform Motion',
      summary: 'Relate displacement, acceleration, and velocity-time graphs.',
      samplePrompt: 'Accelerating at 4 m/s² from rest for 5 s covers what distance?',
      sampleAnswer: '50 m — via s = ut + ½at².',
    },
    {
      id: 'phy-elec',
      title: 'Current Electricity & Resistors',
      summary: 'Compute equivalent resistance and potential division across branches.',
      samplePrompt: 'Three 6 Ω resistors in parallel yield what resistance?',
      sampleAnswer: '2 Ω — sum reciprocals 1/6 + 1/6 + 1/6 = 1/2.',
    },
    {
      id: 'phy-waves',
      title: 'Waves & Optics',
      summary: 'Connect wave frequency, wavelength, refraction, and focal length.',
      samplePrompt: 'What happens to wavelength when frequency doubles at constant wave speed?',
      sampleAnswer: 'It halves (v = fλ).',
    },
  ],
  CHM: [
    {
      id: 'chm-stoich',
      title: 'Stoichiometry & Mole Ratio',
      summary: 'Convert mass percentages into empirical and molecular formulae.',
      samplePrompt: '40% C, 6.7% H, 53.3% O gives what empirical formula?',
      sampleAnswer: 'CH₂O — simplest whole-number mole ratio 1:2:1.',
    },
    {
      id: 'chm-acids',
      title: 'Acids, Bases & Salts',
      summary: 'Predict gas products and ionic equations in inorganic reactions.',
      samplePrompt: 'Which gas forms when zinc reacts with dilute HCl?',
      sampleAnswer: 'Hydrogen gas — H₂(g).',
    },
    {
      id: 'chm-eq',
      title: 'Chemical Equilibria',
      summary: "Apply Le Chatelier's principle to temperature and pressure shifts.",
      samplePrompt: 'Increasing pressure shifts equilibrium toward which side?',
      sampleAnswer: 'The side with fewer moles of gas.',
    },
  ],
  BIO: [
    {
      id: 'bio-cell',
      title: 'Cell Structure & Osmosis',
      summary: 'Compare organelle functions and water movement across membranes.',
      samplePrompt: 'Which organelle regulates selective transport into the cell?',
      sampleAnswer: 'The plasma membrane.',
    },
    {
      id: 'bio-gen',
      title: 'Genetics & Variation',
      summary: 'Interpret monohybrid crosses, dominance, and phenotypic ratios.',
      samplePrompt: 'A cross between two heterozygous tall plants yields what ratio?',
      sampleAnswer: '3 tall : 1 short.',
    },
    {
      id: 'bio-eco',
      title: 'Ecology & Food Webs',
      summary: 'Trace trophic energy transfer and population adaptation.',
      samplePrompt: 'Why does energy decrease along higher trophic levels?',
      sampleAnswer: 'Energy is lost through respiration and heat at each step.',
    },
  ],
  ECO: [
    {
      id: 'eco-demand',
      title: 'Demand, Supply & Elasticity',
      summary: 'Distinguish shifts of demand curves from movements along the curve.',
      samplePrompt: 'What shifts the entire demand curve for a normal good rightward?',
      sampleAnswer: 'A rise in consumer income.',
    },
    {
      id: 'eco-income',
      title: 'National Income Accounting',
      summary: 'Compare GDP, GNP, and value-added measurement approaches.',
      samplePrompt: 'How do you avoid double-counting intermediate goods in GDP?',
      sampleAnswer: 'Sum only final goods and services or value added.',
    },
    {
      id: 'eco-market',
      title: 'Market Structures',
      summary: 'Contrast perfect competition, oligopoly, and monopoly pricing power.',
      samplePrompt: 'Why are firms price takers in perfect competition?',
      sampleAnswer: 'Identical products and many small sellers remove individual pricing power.',
    },
  ],
};

export interface ProgressMilestoneItem {
  readonly id: string;
  readonly stepNumber: string;
  readonly title: string;
  readonly progressPercent: number;
  readonly summary: string;
  readonly note: string;
}

export const PROGRESS_MILESTONES: readonly ProgressMilestoneItem[] = [
  {
    id: 'milestone-1',
    stepNumber: 'Stage 01',
    title: 'Establish Your Baseline',
    progressPercent: 25,
    summary: 'Complete an initial diagnostic mock across your four JAMB UTME subjects.',
    note: 'Illustrative benchmark: spot strong areas and weak syllabus topics immediately.',
  },
  {
    id: 'milestone-2',
    stepNumber: 'Stage 02',
    title: 'Drill Weak Topics',
    progressPercent: 50,
    summary:
      'Focus evening study sessions on lower-accuracy topics with step-by-step explanations.',
    note: 'Illustrative study habit: fix conceptual gaps before attempting another full mock.',
  },
  {
    id: 'milestone-3',
    stepNumber: 'Stage 03',
    title: 'Build Timed CBT Stamina',
    progressPercent: 75,
    summary: 'Practise under authentic UTME timing using flagging and the built-in calculator.',
    note: 'Illustrative benchmark: improve question pacing without sacrificing accuracy.',
  },
  {
    id: 'milestone-4',
    stepNumber: 'Stage 04',
    title: 'Consistent Exam Readiness',
    progressPercent: 100,
    summary: 'Review balanced syllabus coverage and revisit flagged questions calmly.',
    note: 'Illustrative preview only — progress tracks practice effort, never guaranteeing scores.',
  },
];

export interface SubjectScoreBreakdown {
  readonly id: string;
  readonly subject: string;
  readonly score: number;
  readonly total: number;
}

export interface WeakTopicBreakdown {
  readonly id: string;
  readonly subject: string;
  readonly topic: string;
  readonly accuracyPercent: number;
  readonly missedQuestions: number;
  readonly sampleReference: string;
  readonly recommendation: string;
}

export const SAMPLE_SESSION_SUMMARY = {
  score: 30,
  total: 40,
  percentage: 75,
  correct: 30,
  incorrect: 8,
  unanswered: 2,
  subjectScores: [
    { id: 'mth', subject: 'Mathematics', score: 6, total: 10 },
    { id: 'phy', subject: 'Physics', score: 7, total: 10 },
    { id: 'eng', subject: 'Use of English', score: 8, total: 10 },
    { id: 'chm', subject: 'Chemistry', score: 9, total: 10 },
  ] satisfies readonly SubjectScoreBreakdown[],
  weakTopics: [
    {
      id: 'quadratics',
      subject: 'Mathematics',
      topic: 'Quadratic Equations & Roots',
      accuracyPercent: 40,
      missedQuestions: 3,
      sampleReference:
        'MTH-Q04 & MTH-Q09: Discriminant and sum/product of roots under time pressure.',
      recommendation: 'Run a 10-question Mathematics topic drill focused on root relationships.',
    },
    {
      id: 'logarithms',
      subject: 'Mathematics',
      topic: 'Indices & Logarithms',
      accuracyPercent: 50,
      missedQuestions: 2,
      sampleReference: 'MTH-Q07: Change of base identity with fractional exponents.',
      recommendation:
        'Review base-10 and natural logarithm identities before your next timed mock.',
    },
    {
      id: 'mechanics',
      subject: 'Physics',
      topic: 'Mechanics — Motion & Vectors',
      accuracyPercent: 60,
      missedQuestions: 2,
      sampleReference:
        'PHY-Q03 & PHY-Q08: Uniform acceleration and projectile vertical components.',
      recommendation: 'Practice medium-difficulty kinematics problems with explicit unit checks.',
    },
    {
      id: 'tenses',
      subject: 'Use of English',
      topic: 'Lexis, Structure & Tense Sequence',
      accuracyPercent: 75,
      missedQuestions: 1,
      sampleReference: 'ENG-Q12: Past perfect alignment across subordinate time clauses.',
      recommendation: 'Complete one short diagnostic set on reported speech and clause sequence.',
    },
  ] satisfies readonly WeakTopicBreakdown[],
  recentHistory: [
    { label: 'Timed Mock #3', subjects: 'ENG · MTH · PHY · CHM', score: '30 / 40 (75%)' },
    { label: 'Mathematics Topic Drill', subjects: 'Indices & Logarithms', score: '8 / 10 (80%)' },
    { label: 'Diagnostic Baseline', subjects: 'ENG · MTH · PHY · CHM', score: '24 / 40 (60%)' },
  ],
} as const;

export interface HowItWorksStep {
  readonly number: string;
  readonly title: string;
  readonly description: string;
  readonly previewLabel: string;
  readonly previewDetail: string;
}

export const HOW_IT_WORKS_STEPS: readonly HowItWorksStep[] = [
  {
    number: '01',
    title: 'Choose your subjects and topics.',
    description: 'Select the active UTME subjects and syllabus topics you want to focus on.',
    previewLabel: 'Subject & Topic Selector',
    previewDetail: 'Mathematics · Quadratic Equations · Medium',
  },
  {
    number: '02',
    title: 'Practise questions.',
    description: 'Complete structured topic drills or timed JAMB UTME CBT simulations.',
    previewLabel: 'Timed CBT Interface',
    previewDetail: '00:44:18 · Question 4 of 40 · Built-in calculator',
  },
  {
    number: '03',
    title: 'Understand your performance.',
    description: 'Review graded solutions, explanations, and topic accuracy after every attempt.',
    previewLabel: 'Topic Diagnostic Report',
    previewDetail: '30 Correct · 8 Incorrect · 2 Weak Topics',
  },
  {
    number: '04',
    title: 'Improve your preparation.',
    description:
      'Use your mastery trend and historical topic patterns to guide your next study session.',
    previewLabel: 'Personal Study Queue',
    previewDetail: 'Next drill: Quadratic Equations (40% accuracy)',
  },
];

export interface FaqItem {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
}

export const LANDING_FAQS: readonly FaqItem[] = [
  {
    id: 'faq-what',
    question: 'What is OCTA237?',
    answer:
      'OCTA237 is a JAMB UTME examination intelligence and preparation platform combining timed computer-based testing, syllabus-aligned past-question practice, detailed explanations, and weak-topic analytics.',
  },
  {
    id: 'faq-start',
    question: 'How do I start practising?',
    answer:
      'Click "Start Practising Free" to create a student account in under a minute, or try the interactive sample CBT simulator right on this page before signing up.',
  },
  {
    id: 'faq-subjects-topics',
    question: 'Can I practise by subject and topic?',
    answer:
      'Yes. Inside Practice & CBT you can launch full timed UTME mocks, topic-filtered drills, or diagnostic sessions across Use of English, Mathematics, Physics, Chemistry, Biology, and Economics, with difficulty filtering.',
  },
  {
    id: 'faq-timed-cbt',
    question: 'Can I practise under timed CBT conditions?',
    answer:
      'Yes. Timed mock sessions run against a server-authoritative clock, include question navigation grids, flagging, an inline calculator, and preserve your selected answers cleanly.',
  },
  {
    id: 'faq-weak-areas',
    question: 'How does OCTA237 help me identify weak areas?',
    answer:
      'Every graded CBT submission computes per-topic accuracy, updates your confidence-weighted mastery profile, and highlights lowest-scoring topics in Mastery & Study Plan.',
  },
  {
    id: 'faq-free',
    question: 'Is there a free plan?',
    answer:
      'Yes. The Standard Candidate plan is free (₦0) and includes daily CBT sessions, core syllabus exploration, mastery tracking, and offline pack support.',
  },
  {
    id: 'faq-phone',
    question: 'Can I use OCTA237 on my phone?',
    answer:
      'Yes. OCTA237 is built mobile-first as a Progressive Web App, supporting smooth phone browsers as well as offline subject packs when connectivity drops.',
  },
  {
    id: 'faq-subscriptions',
    question: 'How do subscriptions work?',
    answer:
      'Plans are evaluated server-side by daily CBT session limits and offline pack allowances. You can begin on the free tier and upgrade to UTME Pro or Institutional plans inside Subscriptions whenever needed.',
  },
];

export type PublicInfoKind = 'about' | 'contact' | 'privacy' | 'terms';

export interface PublicInfoContent {
  readonly kind: PublicInfoKind;
  readonly title: string;
  readonly subtitle: string;
  readonly sections: readonly { readonly heading: string; readonly body: string }[];
}

export const PUBLIC_INFO_PAGES: Readonly<Record<PublicInfoKind, PublicInfoContent>> = {
  about: {
    kind: 'about',
    title: 'About OCTA237',
    subtitle:
      'Built to turn JAMB UTME past-question practice into structured, measurable preparation.',
    sections: [
      {
        heading: 'Our approach to exam preparation',
        body: 'OCTA237 connects syllabus-aligned question banks, timed computer-based testing, historical topic frequency analytics, and confidence-weighted mastery tracking so students see exactly why marks are gained or lost.',
      },
      {
        heading: 'Honest analytics, no false guarantees',
        body: 'Predictive mocks and topic weightings are grounded in historical UTME distribution patterns to guide study priorities. They exist to sharpen understanding rather than promise exact examination questions.',
      },
    ],
  },
  contact: {
    kind: 'contact',
    title: 'Contact & Support',
    subtitle: 'Questions from candidates, parents, or tutorial centres.',
    sections: [
      {
        heading: 'Candidate & school enquiries',
        body: 'For account assistance, institutional onboarding, or syllabus feedback, sign in to your workspace notifications panel or reach out to the OCTA237 platform administrator for your centre.',
      },
      {
        heading: 'Account recovery',
        body: 'If you are locked out of an existing account, use the self-service Password Recovery page to issue a time-limited reset token.',
      },
    ],
  },
  privacy: {
    kind: 'privacy',
    title: 'Privacy Policy',
    subtitle: 'How OCTA237 handles student profiles, CBT attempts, and study metrics.',
    sections: [
      {
        heading: 'Personal study isolation',
        body: 'Student CBT attempts, mastery analytics, study plans, and billing records are strictly isolated per authenticated account. No student can view another candidate’s private records.',
      },
      {
        heading: 'Session & credential protection',
        body: 'Passwords are never stored in plain text, access tokens are verified server-side, and public landing demonstrations never transmit or store guest answers.',
      },
    ],
  },
  terms: {
    kind: 'terms',
    title: 'Terms of Use',
    subtitle: 'Fair use guidelines for individual candidates and tutorial institutions.',
    sections: [
      {
        heading: 'Educational purpose',
        body: 'All syllabus trees, past questions, explanations, and topic frequency models on OCTA237 are provided solely for personal examination preparation and authorised institutional instruction.',
      },
      {
        heading: 'Subscription & quotas',
        body: 'Daily CBT session limits and offline subject pack entitlements are enforced according to your active subscription tier and renewal period.',
      },
    ],
  },
};
