import { SubjectCategory } from '../domain/curriculum/entities.ts';

export interface SeedTopicDefinition {
  readonly topicCode: string;
  readonly parentTopicCode: string | null;
  readonly title: string;
  readonly description: string;
  readonly objectives: readonly string[];
  readonly recommendedTexts: readonly string[];
  readonly examWeightPercent: number;
  readonly sortOrder: number;
}

export interface SeedSubjectDefinition {
  readonly code: string;
  readonly name: string;
  readonly category: SubjectCategory;
  readonly description: string;
  readonly versionLabel: string;
  readonly effectiveYear: number;
  readonly changeSummary: string;
  readonly topics: readonly SeedTopicDefinition[];
}

export const INITIAL_JAMB_SUBJECTS: readonly SeedSubjectDefinition[] = [
  {
    code: 'ENG',
    name: 'Use of English',
    category: SubjectCategory.CORE,
    description:
      'Compulsory UTME paper assessing reading comprehension, lexis and structure, oral forms, and logical reasoning.',
    versionLabel: '2026.1',
    effectiveYear: 2026,
    changeSummary: 'Aligned comprehension objectives and updated oral English phonetic emphases.',
    topics: [
      {
        topicCode: 'ENG-1',
        parentTopicCode: null,
        title: 'Comprehension and Summary',
        description:
          'Passage analysis covering exposition, narration, description, and argumentation.',
        objectives: [
          'Identify main points and topic sentences in passages',
          'Deduce contextual meanings of words and figurative expressions',
          'Evaluate author tone, mood, and logical attitude',
        ],
        recommendedTexts: [
          'JAMB Approved Comprehension Passages',
          'Effective English for Senior Secondary',
        ],
        examWeightPercent: 0,
        sortOrder: 1,
      },
      {
        topicCode: 'ENG-1.1',
        parentTopicCode: 'ENG-1',
        title: 'Cloze Passage Completion',
        description:
          'Register-appropriate lexical selection across technical and everyday domains.',
        objectives: [
          'Select contextually accurate words from domain registers',
          'Maintain grammatical agreement across gaps',
        ],
        recommendedTexts: ['Invisible Teacher by Dele Ashade'],
        examWeightPercent: 18,
        sortOrder: 1,
      },
      {
        topicCode: 'ENG-1.2',
        parentTopicCode: 'ENG-1',
        title: 'Reading Text & Inference',
        description: 'Inference, figurative usage, and literal/implied comprehension questions.',
        objectives: [
          'Distinguish stated facts from implied conclusions',
          'Interpret idioms and proverbs in context',
        ],
        recommendedTexts: ['Prescribed UTME Reading Text'],
        examWeightPercent: 22,
        sortOrder: 2,
      },
      {
        topicCode: 'ENG-2',
        parentTopicCode: null,
        title: 'Lexis and Structure',
        description:
          'Synonyms, antonyms, idioms, clause structure, concord, and tense consistency.',
        objectives: [
          'Apply standard English syntax and concord rules',
          'Differentiate denotative and connotative meaning',
        ],
        recommendedTexts: ['A-Z of Use of English by Dele Ashade'],
        examWeightPercent: 0,
        sortOrder: 2,
      },
      {
        topicCode: 'ENG-2.1',
        parentTopicCode: 'ENG-2',
        title: 'Sentence Structure & Concord',
        description: 'Subject-verb agreement, modifiers, conditionals, and clause subordination.',
        objectives: [
          'Resolve complex agreement involving collective and compound nouns',
          'Use correct tense sequences in reported speech',
        ],
        recommendedTexts: ['Practical English Usage by Michael Swan'],
        examWeightPercent: 20,
        sortOrder: 1,
      },
      {
        topicCode: 'ENG-2.2',
        parentTopicCode: 'ENG-2',
        title: 'Synonyms, Antonyms & Idioms',
        description: 'Precision vocabulary and standard idiomatic expressions.',
        objectives: [
          'Match words nearest and opposite in meaning',
          'Interpret standard English idioms accurately',
        ],
        recommendedTexts: ['Oxford Advanced Learner Dictionary'],
        examWeightPercent: 20,
        sortOrder: 2,
      },
      {
        topicCode: 'ENG-3',
        parentTopicCode: null,
        title: 'Oral Forms',
        description: 'Vowels, consonants, stress patterns, rhymes, and emphatic stress.',
        objectives: [
          'Distinguish monophthongs, diphthongs, and consonant clusters',
          'Identify primary word stress and emphatic sentence stress',
        ],
        recommendedTexts: ['Oral English for Schools and Colleges by Sam Onuigbo'],
        examWeightPercent: 20,
        sortOrder: 3,
      },
    ],
  },
  {
    code: 'MTH',
    name: 'Mathematics',
    category: SubjectCategory.SCIENCE,
    description:
      'Number and numeration, algebra, Euclidean and coordinate geometry, introductory calculus, and statistics.',
    versionLabel: '2026.1',
    effectiveYear: 2026,
    changeSummary:
      'Initial 2026 baseline with balanced topic weightings across all five UTME sections.',
    topics: [
      {
        topicCode: 'MTH-1',
        parentTopicCode: null,
        title: 'Number and Numeration',
        description: 'Number bases, fractions, decimals, indices, logarithms, surds, and sets.',
        objectives: [
          'Convert and compute in number bases 2 to 10',
          'Simplify expressions using laws of indices and logarithms',
        ],
        recommendedTexts: ['New General Mathematics SS 1–3', 'Hidden Facts in Mathematics'],
        examWeightPercent: 0,
        sortOrder: 1,
      },
      {
        topicCode: 'MTH-1.1',
        parentTopicCode: 'MTH-1',
        title: 'Number Bases & Modular Arithmetic',
        description: 'Arithmetic operations and conversions across bases 2–10.',
        objectives: [
          'Convert whole and fractional numbers between bases',
          'Solve simple base equations',
        ],
        recommendedTexts: ['New General Mathematics SS 1'],
        examWeightPercent: 10,
        sortOrder: 1,
      },
      {
        topicCode: 'MTH-1.2',
        parentTopicCode: 'MTH-1',
        title: 'Indices, Logarithms & Surds',
        description: 'Rationalization of surds, exponential laws, and change of base.',
        objectives: [
          'Rationalize denominators with binomial surds',
          'Solve indicial and logarithmic equations',
        ],
        recommendedTexts: ['Further Mathematics Project Vol. 1'],
        examWeightPercent: 12,
        sortOrder: 2,
      },
      {
        topicCode: 'MTH-2',
        parentTopicCode: null,
        title: 'Algebra',
        description:
          'Polynomials, variation, inequalities, progressions, binary operations, and matrices.',
        objectives: [
          'Factorize polynomials using remainder and factor theorems',
          'Compute determinants and inverses of 2x2 matrices',
        ],
        recommendedTexts: ['New General Mathematics SS 2–3'],
        examWeightPercent: 0,
        sortOrder: 2,
      },
      {
        topicCode: 'MTH-2.1',
        parentTopicCode: 'MTH-2',
        title: 'Polynomials & Quadratic Theory',
        description: 'Roots, factorization, remainder theorem, and simultaneous systems.',
        objectives: [
          'Apply sum and product of roots',
          'Solve linear-quadratic simultaneous equations',
        ],
        recommendedTexts: ['Comprehensive Mathematics for SSS'],
        examWeightPercent: 14,
        sortOrder: 1,
      },
      {
        topicCode: 'MTH-2.2',
        parentTopicCode: 'MTH-2',
        title: 'Progressions (AP & GP)',
        description: 'nth term, sum of finite series, and sum to infinity of convergent GPs.',
        objectives: [
          'Derive and apply AP and GP nth term formulae',
          'Determine convergence conditions for infinite GP',
        ],
        recommendedTexts: ['New General Mathematics SS 2'],
        examWeightPercent: 10,
        sortOrder: 2,
      },
      {
        topicCode: 'MTH-2.3',
        parentTopicCode: 'MTH-2',
        title: 'Matrices and Determinants',
        description: 'Matrix algebra up to 3x3 and determinant solutions for linear systems.',
        objectives: ['Multiply compatible matrices', 'Evaluate 2x2 and 3x3 determinants'],
        recommendedTexts: ['Further Mathematics Project Vol. 2'],
        examWeightPercent: 8,
        sortOrder: 3,
      },
      {
        topicCode: 'MTH-3',
        parentTopicCode: null,
        title: 'Geometry and Trigonometry',
        description:
          'Circle theorems, mensuration, loci, coordinate geometry, and trigonometric ratios.',
        objectives: [
          'Apply circle and polygon angle theorems',
          'Compute distances, gradients, and equations of lines',
        ],
        recommendedTexts: ['Essential Mathematics for SSS'],
        examWeightPercent: 18,
        sortOrder: 3,
      },
      {
        topicCode: 'MTH-4',
        parentTopicCode: null,
        title: 'Calculus',
        description:
          'Limits, differentiation of algebraic/trig functions, applications, and integration.',
        objectives: [
          'Find stationary points and rates of change',
          'Evaluate definite integrals for area under curves',
        ],
        recommendedTexts: ['Further Mathematics Project Vol. 2'],
        examWeightPercent: 14,
        sortOrder: 4,
      },
      {
        topicCode: 'MTH-5',
        parentTopicCode: null,
        title: 'Statistics and Probability',
        description:
          'Measures of central tendency, dispersion, permutation, combination, and probability.',
        objectives: [
          'Compute mean, variance, and standard deviation of grouped data',
          'Solve conditional and mutually exclusive probability tasks',
        ],
        recommendedTexts: ['New General Mathematics SS 3'],
        examWeightPercent: 14,
        sortOrder: 5,
      },
    ],
  },
  {
    code: 'PHY',
    name: 'Physics',
    category: SubjectCategory.SCIENCE,
    description:
      'Mechanics, thermal physics, waves and optics, electricity and magnetism, and modern atomic physics.',
    versionLabel: '2026.1',
    effectiveYear: 2026,
    changeSummary: 'Standardized SI unit references and updated semiconductor objectives.',
    topics: [
      {
        topicCode: 'PHY-1',
        parentTopicCode: null,
        title: 'Mechanics & Properties of Matter',
        description:
          'Measurement, scalars/vectors, kinematics, Newton laws, work/energy, and gravitation.',
        objectives: [
          'Resolve coplanar vectors analytically',
          'Apply conservation of momentum and mechanical energy',
        ],
        recommendedTexts: ['New School Physics by M.W. Anyakoha'],
        examWeightPercent: 30,
        sortOrder: 1,
      },
      {
        topicCode: 'PHY-2',
        parentTopicCode: null,
        title: 'Thermal Physics',
        description: 'Thermometry, expansion, gas laws, calorimetry, and heat transfer.',
        objectives: [
          'Solve specific heat and latent heat mixture problems',
          'Apply ideal gas equation across state transitions',
        ],
        recommendedTexts: ['New School Physics by M.W. Anyakoha'],
        examWeightPercent: 18,
        sortOrder: 2,
      },
      {
        topicCode: 'PHY-3',
        parentTopicCode: null,
        title: 'Waves, Sound and Optics',
        description:
          'Wave equations, reflection, refraction, lenses, optical instruments, and harmonics.',
        objectives: [
          'Apply mirror and thin-lens formulae with sign conventions',
          'Determine resonant frequencies in pipes and strings',
        ],
        recommendedTexts: ['All-Inclusive Calculations in Physics'],
        examWeightPercent: 20,
        sortOrder: 3,
      },
      {
        topicCode: 'PHY-4',
        parentTopicCode: null,
        title: 'Electricity and Magnetism',
        description:
          'Electrostatics, circuits, electrolysis, magnetic fields, and electromagnetic induction.',
        objectives: [
          'Analyze series-parallel resistive networks and internal resistance',
          'Apply Faraday and Lenz laws to induced EMF',
        ],
        recommendedTexts: ['Senior Secondary Physics by Okeke'],
        examWeightPercent: 22,
        sortOrder: 4,
      },
      {
        topicCode: 'PHY-5',
        parentTopicCode: null,
        title: 'Modern Physics',
        description:
          'Photoelectric effect, radioactivity, half-life, nuclear reactions, and semiconductors.',
        objectives: [
          'Calculate decay constants and half-life intervals',
          'Distinguish n-type and p-type extrinsic semiconductors',
        ],
        recommendedTexts: ['New School Physics by M.W. Anyakoha'],
        examWeightPercent: 10,
        sortOrder: 5,
      },
    ],
  },
  {
    code: 'CHM',
    name: 'Chemistry',
    category: SubjectCategory.SCIENCE,
    description:
      'Stoichiometry, atomic structure, bonding, energetics, equilibrium, inorganic chemistry, and organic compounds.',
    versionLabel: '2026.1',
    effectiveYear: 2026,
    changeSummary: 'IUPAC naming aligned with current secondary chemistry guidelines.',
    topics: [
      {
        topicCode: 'CHM-1',
        parentTopicCode: null,
        title: 'Stoichiometry & Separation Techniques',
        description:
          'Purification methods, mole concept, empirical formulas, and volumetric analysis.',
        objectives: [
          'Select optimal separation techniques for mixtures',
          'Calculate reacting masses and molar concentrations',
        ],
        recommendedTexts: ['New School Chemistry by O.Y. Ababio'],
        examWeightPercent: 25,
        sortOrder: 1,
      },
      {
        topicCode: 'CHM-2',
        parentTopicCode: null,
        title: 'Atomic Structure & Chemical Bonding',
        description:
          'Electronic configuration, periodicity, ionic/covalent/metallic bonds, and hybridization.',
        objectives: [
          'Predict periodic trends in ionization energy and atomic radius',
          'Explain molecular geometry via electron-pair repulsion',
        ],
        recommendedTexts: ['New School Chemistry by O.Y. Ababio'],
        examWeightPercent: 25,
        sortOrder: 2,
      },
      {
        topicCode: 'CHM-3',
        parentTopicCode: null,
        title: 'Equilibrium, Rates & Electrochemistry',
        description: 'Collision theory, Le Chatelier principle, redox balancing, and electrolysis.',
        objectives: [
          'Predict equilibrium shifts under pressure and temperature changes',
          'Apply Faraday laws of electrolysis',
        ],
        recommendedTexts: ['Lamlad SSCE & UTME Chemistry'],
        examWeightPercent: 25,
        sortOrder: 3,
      },
      {
        topicCode: 'CHM-4',
        parentTopicCode: null,
        title: 'Organic Chemistry',
        description:
          'Homologous series, isomerism, hydrocarbons, alkanols, alkanoic acids, and polymers.',
        objectives: [
          'Name organic compounds using IUPAC rules',
          'Distinguish substitution, addition, and esterification reactions',
        ],
        recommendedTexts: ['New School Chemistry by O.Y. Ababio'],
        examWeightPercent: 25,
        sortOrder: 4,
      },
    ],
  },
  {
    code: 'BIO',
    name: 'Biology',
    category: SubjectCategory.SCIENCE,
    description:
      'Variety of organisms, form and functions, ecology, heredity and variation, and evolution.',
    versionLabel: '2026.1',
    effectiveYear: 2026,
    changeSummary: 'Updated taxonomy classification and genetics problem scopes.',
    topics: [
      {
        topicCode: 'BIO-1',
        parentTopicCode: null,
        title: 'Variety of Organisms & Cell Biology',
        description:
          'Living characteristics, five-kingdom classification, cell organelles, and transport.',
        objectives: [
          'Compare prokaryotic and eukaryotic structures',
          'Differentiate diffusion, osmosis, and active transport',
        ],
        recommendedTexts: ['Modern Biology for SSS by Ramalingam'],
        examWeightPercent: 25,
        sortOrder: 1,
      },
      {
        topicCode: 'BIO-2',
        parentTopicCode: null,
        title: 'Form and Functions',
        description:
          'Nutrition, respiration, transport systems, excretion, coordination, and reproduction.',
        objectives: [
          'Trace mammalian circulatory and excretory pathways',
          'Compare hormonal and nervous coordination',
        ],
        recommendedTexts: ['Essential Biology for Senior Secondary Schools'],
        examWeightPercent: 35,
        sortOrder: 2,
      },
      {
        topicCode: 'BIO-3',
        parentTopicCode: null,
        title: 'Ecology & Conservation',
        description: 'Biomes, energy flow, nutrient cycles, population studies, and conservation.',
        objectives: [
          'Interpret ecological pyramids and food webs',
          'Describe nitrogen and carbon cycling processes',
        ],
        recommendedTexts: ['Modern Biology for SSS by Ramalingam'],
        examWeightPercent: 20,
        sortOrder: 3,
      },
      {
        topicCode: 'BIO-4',
        parentTopicCode: null,
        title: 'Heredity, Variation & Evolution',
        description:
          'Mendelian genetics, sex linkage, blood groups, adaptive radiation, and natural selection.',
        objectives: [
          'Solve monohybrid and sex-linked inheritance crosses',
          'Explain sources of morphological and physiological variation',
        ],
        recommendedTexts: ['College Biology by Idodo-Umeh'],
        examWeightPercent: 20,
        sortOrder: 4,
      },
    ],
  },
  {
    code: 'ECO',
    name: 'Economics',
    category: SubjectCategory.COMMERCIAL,
    description:
      'Microeconomic theory, demand and supply, production, market structures, national income, and international trade.',
    versionLabel: '2026.1',
    effectiveYear: 2026,
    changeSummary: 'Refreshed Nigerian monetary policy and ECOWAS trade framing.',
    topics: [
      {
        topicCode: 'ECO-1',
        parentTopicCode: null,
        title: 'Microeconomics & Price Determination',
        description:
          'Scarcity, opportunity cost, elasticity, consumer utility, and market equilibrium.',
        objectives: [
          'Compute price, income, and cross elasticities of demand',
          'Analyze effects of price ceilings and floors',
        ],
        recommendedTexts: ['Essential Economics by C.E. Ande'],
        examWeightPercent: 35,
        sortOrder: 1,
      },
      {
        topicCode: 'ECO-2',
        parentTopicCode: null,
        title: 'Production & Market Structures',
        description:
          'Theory of cost, diminishing returns, perfect competition, monopoly, and oligopoly.',
        objectives: [
          'Distinguish short-run and long-run cost curves',
          'Compare equilibrium output under monopoly and perfect competition',
        ],
        recommendedTexts: ['Comprehensive Economics for SSS'],
        examWeightPercent: 25,
        sortOrder: 2,
      },
      {
        topicCode: 'ECO-3',
        parentTopicCode: null,
        title: 'Macroeconomics & International Trade',
        description:
          'National income accounting, inflation, banking, fiscal policy, and balance of payments.',
        objectives: [
          'Calculate GDP via income, output, and expenditure approaches',
          'Evaluate comparative advantage and exchange rate policies',
        ],
        recommendedTexts: ['Essential Economics by C.E. Ande'],
        examWeightPercent: 40,
        sortOrder: 3,
      },
    ],
  },
];

export interface SeedQuestionDefinition {
  readonly questionCode: string;
  readonly subjectCode: string;
  readonly topicCode: string;
  readonly examYear: number;
  readonly paperType: string;
  readonly difficulty: 'easy' | 'medium' | 'hard';
  readonly sourceProvenance: string;
  readonly versionLabel: string;
  readonly sourceBlocks: readonly import('../domain/questions/content-blocks.ts').ContentBlock[];
  readonly stemBlocks: readonly import('../domain/questions/content-blocks.ts').ContentBlock[];
  readonly options: readonly import('../domain/questions/entities.ts').QuestionOption[];
  readonly correctOption: 'A' | 'B' | 'C' | 'D';
  readonly explanationBlocks: readonly import('../domain/questions/content-blocks.ts').ContentBlock[];
}

export const INITIAL_JAMB_QUESTIONS: readonly SeedQuestionDefinition[] = [
  {
    questionCode: 'MTH-2024-Q01',
    subjectCode: 'MTH',
    topicCode: 'MTH-2.1',
    examYear: 2024,
    paperType: 'UTME Type A',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2024 Mathematics Paper A, Q14 (reconstructed OCR)',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-mth-1',
        type: 'text',
        text: '14. If alpha and beta are roots of 2x^2 - 5x + 3 = 0, evaluate 1/alpha + 1/beta.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-mth-1-txt',
        type: 'text',
        text: 'If α and β are the roots of the quadratic equation below, find the exact value of:',
        emphasis: 'lead',
      },
      {
        id: 'stem-mth-1-eq',
        type: 'formula',
        latex: String.raw`2x^2 - 5x + 3 = 0 \quad \Longrightarrow \quad \frac{1}{\alpha} + \frac{1}{\beta} = \,?`,
        displayMode: true,
        fallbackText: '2x^2 - 5x + 3 = 0, find 1/alpha + 1/beta',
      },
    ],
    options: [
      {
        key: 'A',
        blocks: [
          { id: 'opt-m1-a', type: 'formula', latex: String.raw`\frac{5}{3}`, displayMode: false },
        ],
      },
      {
        key: 'B',
        blocks: [
          { id: 'opt-m1-b', type: 'formula', latex: String.raw`\frac{3}{5}`, displayMode: false },
        ],
      },
      {
        key: 'C',
        blocks: [
          { id: 'opt-m1-c', type: 'formula', latex: String.raw`\frac{5}{2}`, displayMode: false },
        ],
      },
      {
        key: 'D',
        blocks: [
          { id: 'opt-m1-d', type: 'formula', latex: String.raw`-\frac{5}{3}`, displayMode: false },
        ],
      },
    ],
    correctOption: 'A',
    explanationBlocks: [
      {
        id: 'exp-mth-1-txt',
        type: 'text',
        text: 'From Vieta relations, sum of roots α + β = 5/2 and product αβ = 3/2.',
      },
      {
        id: 'exp-mth-1-eq',
        type: 'formula',
        latex: String.raw`\frac{1}{\alpha} + \frac{1}{\beta} = \frac{\alpha + \beta}{\alpha\beta} = \frac{5/2}{3/2} = \frac{5}{3}`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'MTH-2023-Q02',
    subjectCode: 'MTH',
    topicCode: 'MTH-4',
    examYear: 2023,
    paperType: 'UTME Type B',
    difficulty: 'hard',
    sourceProvenance: 'UTME 2023 Mathematics Paper B, Q31',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-mth-2',
        type: 'text',
        text: '31. Find the area bounded by y = 3x^2, the x-axis, x = 1 and x = 3.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-mth-2-txt',
        type: 'text',
        text: 'Evaluate the definite integral representing the area enclosed between the curve and the x-axis from x = 1 to x = 3:',
      },
      {
        id: 'stem-mth-2-eq',
        type: 'formula',
        latex: String.raw`A = \int_{1}^{3} 3x^2 \, dx`,
        displayMode: true,
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-m2-a', type: 'text', text: '18 sq. units' }] },
      { key: 'B', blocks: [{ id: 'opt-m2-b', type: 'text', text: '26 sq. units' }] },
      { key: 'C', blocks: [{ id: 'opt-m2-c', type: 'text', text: '27 sq. units' }] },
      { key: 'D', blocks: [{ id: 'opt-m2-d', type: 'text', text: '28 sq. units' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-mth-2-eq',
        type: 'formula',
        latex: String.raw`\left[x^3\right]_1^3 = 3^3 - 1^3 = 27 - 1 = 26`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'PHY-2024-Q01',
    subjectCode: 'PHY',
    topicCode: 'PHY-1',
    examYear: 2024,
    paperType: 'UTME Core',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2024 Physics Past Paper, Q08',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-phy-1',
        type: 'text',
        text: '8. A projectile is launched at 40 m/s at 30 degrees to the horizontal. Calculate maximum height (g = 10 m/s^2).',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-phy-1-txt',
        type: 'text',
        text: 'A projectile is fired from ground level with an initial velocity of 40 m/s at an angle of 30° above the horizontal. Taking g = 10 m/s², calculate the maximum height attained.',
      },
      {
        id: 'stem-phy-1-eq',
        type: 'formula',
        latex: String.raw`H_{\max} = \frac{u^2 \sin^2\theta}{2g}`,
        displayMode: true,
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-p1-a', type: 'text', text: '10 m' }] },
      { key: 'B', blocks: [{ id: 'opt-p1-b', type: 'text', text: '20 m' }] },
      { key: 'C', blocks: [{ id: 'opt-p1-c', type: 'text', text: '40 m' }] },
      { key: 'D', blocks: [{ id: 'opt-p1-d', type: 'text', text: '80 m' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-phy-1-eq',
        type: 'formula',
        latex: String.raw`H_{\max} = \frac{40^2 \times (0.5)^2}{2 \times 10} = \frac{1600 \times 0.25}{20} = 20\,\text{m}`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'CHM-2024-Q01',
    subjectCode: 'CHM',
    topicCode: 'CHM-3',
    examYear: 2024,
    paperType: 'UTME Core',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2024 Chemistry Paper, Q19',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-chm-1',
        type: 'text',
        text: '19. Given electrode potentials in the table below, determine the standard cell EMF for Zn / Cu cell.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-chm-1-txt',
        type: 'text',
        text: 'Using the standard reduction potentials provided in the data table below, calculate the standard EMF of a Daniell cell constructed from zinc and copper half-cells.',
      },
      {
        id: 'stem-chm-1-tbl',
        type: 'table',
        caption: 'Standard Reduction Potentials at 298 K',
        headers: ['Half-Reaction', 'E° (V)'],
        rows: [
          ['Zn²⁺(aq) + 2e⁻ → Zn(s)', '-0.76'],
          ['Cu²⁺(aq) + 2e⁻ → Cu(s)', '+0.34'],
        ],
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-c1-a', type: 'text', text: '+0.42 V' }] },
      { key: 'B', blocks: [{ id: 'opt-c1-b', type: 'text', text: '-1.10 V' }] },
      { key: 'C', blocks: [{ id: 'opt-c1-c', type: 'text', text: '+1.10 V' }] },
      { key: 'D', blocks: [{ id: 'opt-c1-d', type: 'text', text: '-0.42 V' }] },
    ],
    correctOption: 'C',
    explanationBlocks: [
      {
        id: 'exp-chm-1-eq',
        type: 'formula',
        latex: String.raw`E^\circ_{\text{cell}} = E^\circ_{\text{cathode}} - E^\circ_{\text{anode}} = +0.34 - (-0.76) = +1.10\,\text{V}`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'ENG-2024-Q01',
    subjectCode: 'ENG',
    topicCode: 'ENG-2.1',
    examYear: 2024,
    paperType: 'UTME Core',
    difficulty: 'easy',
    sourceProvenance: 'UTME 2024 Use of English, Q42',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-eng-1',
        type: 'text',
        text: '42. Neither the principal nor the teachers ____ aware of the rescheduled examination timetable.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-eng-1-callout',
        type: 'callout',
        label: 'Instruction',
        body: 'Choose the option that best completes the gap grammatically.',
      },
      {
        id: 'stem-eng-1-txt',
        type: 'text',
        text: 'Neither the principal nor the teachers ______ aware of the rescheduled examination timetable.',
        emphasis: 'blockquote',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-e1-a', type: 'text', text: 'was' }] },
      { key: 'B', blocks: [{ id: 'opt-e1-b', type: 'text', text: 'were' }] },
      { key: 'C', blocks: [{ id: 'opt-e1-c', type: 'text', text: 'is' }] },
      { key: 'D', blocks: [{ id: 'opt-e1-d', type: 'text', text: 'has been' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-eng-1',
        type: 'text',
        text: 'Under the proximity concord rule for "neither ... nor", the verb agrees with the nearer subject ("the teachers", plural).',
      },
    ],
  },
  {
    questionCode: 'MTH-2022-Q03',
    subjectCode: 'MTH',
    topicCode: 'MTH-1.1',
    examYear: 2022,
    paperType: 'UTME Type A',
    difficulty: 'easy',
    sourceProvenance: 'UTME 2022 Mathematics Paper A, Q03',
    versionLabel: 'v1.0',
    sourceBlocks: [{ id: 'src-mth-3', type: 'text', text: '3. Convert 11011 base 2 to base 10.' }],
    stemBlocks: [
      {
        id: 'stem-mth-3',
        type: 'formula',
        latex: String.raw`\text{Convert } 11011_2 \text{ to base } 10.`,
        displayMode: true,
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-m3-a', type: 'text', text: '25' }] },
      { key: 'B', blocks: [{ id: 'opt-m3-b', type: 'text', text: '27' }] },
      { key: 'C', blocks: [{ id: 'opt-m3-c', type: 'text', text: '29' }] },
      { key: 'D', blocks: [{ id: 'opt-m3-d', type: 'text', text: '31' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-mth-3',
        type: 'formula',
        latex: String.raw`16 + 8 + 0 + 2 + 1 = 27`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'MTH-2021-Q04',
    subjectCode: 'MTH',
    topicCode: 'MTH-1.2',
    examYear: 2021,
    paperType: 'UTME Type A',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2021 Mathematics Paper A, Q09',
    versionLabel: 'v1.0',
    sourceBlocks: [{ id: 'src-mth-4', type: 'text', text: '9. Simplify log_2(16) + log_2(4).' }],
    stemBlocks: [
      {
        id: 'stem-mth-4',
        type: 'formula',
        latex: String.raw`\text{Evaluate } \log_2(16) + \log_2(4).`,
        displayMode: true,
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-m4-a', type: 'text', text: '4' }] },
      { key: 'B', blocks: [{ id: 'opt-m4-b', type: 'text', text: '6' }] },
      { key: 'C', blocks: [{ id: 'opt-m4-c', type: 'text', text: '8' }] },
      { key: 'D', blocks: [{ id: 'opt-m4-d', type: 'text', text: '10' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      { id: 'exp-mth-4', type: 'formula', latex: String.raw`\log_2(64) = 6`, displayMode: true },
    ],
  },
  {
    questionCode: 'MTH-2024-Q05',
    subjectCode: 'MTH',
    topicCode: 'MTH-2.2',
    examYear: 2024,
    paperType: 'UTME Type A',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2024 Mathematics Paper A, Q17',
    versionLabel: 'v1.0',
    sourceBlocks: [
      { id: 'src-mth-5', type: 'text', text: '17. Find the sum to infinity of 8 + 4 + 2 + ...' },
    ],
    stemBlocks: [
      {
        id: 'stem-mth-5',
        type: 'formula',
        latex: String.raw`S_\infty = 8 + 4 + 2 + \cdots`,
        displayMode: true,
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-m5-a', type: 'text', text: '12' }] },
      { key: 'B', blocks: [{ id: 'opt-m5-b', type: 'text', text: '14' }] },
      { key: 'C', blocks: [{ id: 'opt-m5-c', type: 'text', text: '16' }] },
      { key: 'D', blocks: [{ id: 'opt-m5-d', type: 'text', text: '24' }] },
    ],
    correctOption: 'C',
    explanationBlocks: [
      {
        id: 'exp-mth-5',
        type: 'formula',
        latex: String.raw`S_\infty = \frac{a}{1-r} = \frac{8}{1 - 0.5} = 16`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'MTH-2023-Q06',
    subjectCode: 'MTH',
    topicCode: 'MTH-2.3',
    examYear: 2023,
    paperType: 'UTME Type A',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2023 Mathematics Paper A, Q22',
    versionLabel: 'v1.0',
    sourceBlocks: [
      { id: 'src-mth-6', type: 'text', text: '22. Find the determinant of [[4, 3], [2, 5]].' },
    ],
    stemBlocks: [
      {
        id: 'stem-mth-6',
        type: 'formula',
        latex: String.raw`\det \begin{pmatrix} 4 & 3 \\ 2 & 5 \end{pmatrix} = \,?`,
        displayMode: true,
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-m6-a', type: 'text', text: '14' }] },
      { key: 'B', blocks: [{ id: 'opt-m6-b', type: 'text', text: '20' }] },
      { key: 'C', blocks: [{ id: 'opt-m6-c', type: 'text', text: '26' }] },
      { key: 'D', blocks: [{ id: 'opt-m6-d', type: 'text', text: '10' }] },
    ],
    correctOption: 'A',
    explanationBlocks: [
      {
        id: 'exp-mth-6',
        type: 'formula',
        latex: String.raw`4(5) - 3(2) = 20 - 6 = 14`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'MTH-2022-Q07',
    subjectCode: 'MTH',
    topicCode: 'MTH-5',
    examYear: 2022,
    paperType: 'UTME Type B',
    difficulty: 'easy',
    sourceProvenance: 'UTME 2022 Mathematics Paper B, Q38',
    versionLabel: 'v1.0',
    sourceBlocks: [
      { id: 'src-mth-7', type: 'text', text: '38. Find the mean of 4, 8, 6, 10, 12.' },
    ],
    stemBlocks: [
      {
        id: 'stem-mth-7',
        type: 'text',
        text: 'Calculate the arithmetic mean of the dataset: 4, 8, 6, 10, 12.',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-m7-a', type: 'text', text: '7' }] },
      { key: 'B', blocks: [{ id: 'opt-m7-b', type: 'text', text: '8' }] },
      { key: 'C', blocks: [{ id: 'opt-m7-c', type: 'text', text: '9' }] },
      { key: 'D', blocks: [{ id: 'opt-m7-d', type: 'text', text: '10' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      { id: 'exp-mth-7', type: 'text', text: '(4 + 8 + 6 + 10 + 12) / 5 = 40 / 5 = 8.' },
    ],
  },
  {
    questionCode: 'ENG-2023-Q02',
    subjectCode: 'ENG',
    topicCode: 'ENG-2.2',
    examYear: 2023,
    paperType: 'UTME Core',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2023 Use of English, Q18',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-eng-2',
        type: 'text',
        text: '18. Choose the option opposite in meaning to EPHEMERAL.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-eng-2',
        type: 'text',
        text: 'Choose the word most nearly OPPOSITE in meaning to the capitalized word: The festival brought EPHEMERAL joy to the town.',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-e2-a', type: 'text', text: 'brief' }] },
      { key: 'B', blocks: [{ id: 'opt-e2-b', type: 'text', text: 'enduring' }] },
      { key: 'C', blocks: [{ id: 'opt-e2-c', type: 'text', text: 'sudden' }] },
      { key: 'D', blocks: [{ id: 'opt-e2-d', type: 'text', text: 'quiet' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-eng-2',
        type: 'text',
        text: 'Ephemeral means short-lived or transitory; enduring means long-lasting.',
      },
    ],
  },
  {
    questionCode: 'ENG-2022-Q03',
    subjectCode: 'ENG',
    topicCode: 'ENG-3',
    examYear: 2022,
    paperType: 'UTME Core',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2022 Use of English, Q54',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-eng-3',
        type: 'text',
        text: '54. Identify the word with the same vowel sound as "caught".',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-eng-3',
        type: 'text',
        text: 'Choose the word that contains the same vowel sound /ɔː/ as the underlined letters in "cAUGHt".',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-e3-a', type: 'text', text: 'cot' }] },
      { key: 'B', blocks: [{ id: 'opt-e3-b', type: 'text', text: 'court' }] },
      { key: 'C', blocks: [{ id: 'opt-e3-c', type: 'text', text: 'cut' }] },
      { key: 'D', blocks: [{ id: 'opt-e3-d', type: 'text', text: 'cart' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-eng-3',
        type: 'text',
        text: 'Both "caught" and "court" share the long back rounded vowel /ɔː/.',
      },
    ],
  },
  {
    questionCode: 'PHY-2023-Q02',
    subjectCode: 'PHY',
    topicCode: 'PHY-4',
    examYear: 2023,
    paperType: 'UTME Core',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2023 Physics Core, Q27',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-phy-2',
        type: 'text',
        text: '27. Calculate equivalent resistance of 6 ohm and 3 ohm resistors in parallel.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-phy-2',
        type: 'text',
        text: 'Two resistors of 6 Ω and 3 Ω are connected in parallel across a battery. What is their effective resistance?',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-p2-a', type: 'text', text: '2 Ω' }] },
      { key: 'B', blocks: [{ id: 'opt-p2-b', type: 'text', text: '4.5 Ω' }] },
      { key: 'C', blocks: [{ id: 'opt-p2-c', type: 'text', text: '9 Ω' }] },
      { key: 'D', blocks: [{ id: 'opt-p2-d', type: 'text', text: '18 Ω' }] },
    ],
    correctOption: 'A',
    explanationBlocks: [
      {
        id: 'exp-phy-2',
        type: 'formula',
        latex: String.raw`R_{\text{eq}} = \frac{6 \times 3}{6 + 3} = \frac{18}{9} = 2\,\Omega`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'PHY-2022-Q03',
    subjectCode: 'PHY',
    topicCode: 'PHY-3',
    examYear: 2022,
    paperType: 'UTME Core',
    difficulty: 'easy',
    sourceProvenance: 'UTME 2022 Physics Core, Q19',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-phy-3',
        type: 'text',
        text: '19. A wave has frequency 50 Hz and wavelength 4 m. Find its velocity.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-phy-3',
        type: 'text',
        text: 'A progressive wave has a frequency of 50 Hz and a wavelength of 4.0 m. Determine its speed.',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-p3-a', type: 'text', text: '12.5 m/s' }] },
      { key: 'B', blocks: [{ id: 'opt-p3-b', type: 'text', text: '54 m/s' }] },
      { key: 'C', blocks: [{ id: 'opt-p3-c', type: 'text', text: '200 m/s' }] },
      { key: 'D', blocks: [{ id: 'opt-p3-d', type: 'text', text: '400 m/s' }] },
    ],
    correctOption: 'C',
    explanationBlocks: [
      {
        id: 'exp-phy-3',
        type: 'formula',
        latex: String.raw`v = f\lambda = 50 \times 4.0 = 200\,\text{m/s}`,
        displayMode: true,
      },
    ],
  },
  {
    questionCode: 'CHM-2023-Q02',
    subjectCode: 'CHM',
    topicCode: 'CHM-1',
    examYear: 2023,
    paperType: 'UTME Core',
    difficulty: 'easy',
    sourceProvenance: 'UTME 2023 Chemistry Core, Q04',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-chm-2',
        type: 'text',
        text: '4. Which method separates miscible liquids with close boiling points?',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-chm-2',
        type: 'text',
        text: 'Which separation technique is most suitable for separating a mixture of ethanol and water?',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-c2-a', type: 'text', text: 'Separating funnel' }] },
      { key: 'B', blocks: [{ id: 'opt-c2-b', type: 'text', text: 'Fractional distillation' }] },
      { key: 'C', blocks: [{ id: 'opt-c2-c', type: 'text', text: 'Sublimation' }] },
      { key: 'D', blocks: [{ id: 'opt-c2-d', type: 'text', text: 'Filtration' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-chm-2',
        type: 'text',
        text: 'Ethanol and water are miscible liquids with different boiling points (78°C vs 100°C), separated via fractional distillation.',
      },
    ],
  },
  {
    questionCode: 'BIO-2024-Q01',
    subjectCode: 'BIO',
    topicCode: 'BIO-1',
    examYear: 2024,
    paperType: 'UTME Core',
    difficulty: 'easy',
    sourceProvenance: 'UTME 2024 Biology Core, Q07',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-bio-1',
        type: 'text',
        text: '7. Which organelle is the site of aerobic cellular respiration?',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-bio-1',
        type: 'text',
        text: 'Which eukaryotic organelle is primarily responsible for ATP synthesis during aerobic respiration?',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-b1-a', type: 'text', text: 'Ribosome' }] },
      { key: 'B', blocks: [{ id: 'opt-b1-b', type: 'text', text: 'Mitochondrion' }] },
      { key: 'C', blocks: [{ id: 'opt-b1-c', type: 'text', text: 'Golgi apparatus' }] },
      { key: 'D', blocks: [{ id: 'opt-b1-d', type: 'text', text: 'Lysosome' }] },
    ],
    correctOption: 'B',
    explanationBlocks: [
      {
        id: 'exp-bio-1',
        type: 'text',
        text: 'Mitochondria carry out the Krebs cycle and oxidative phosphorylation to generate ATP.',
      },
    ],
  },
  {
    questionCode: 'BIO-2023-Q02',
    subjectCode: 'BIO',
    topicCode: 'BIO-4',
    examYear: 2023,
    paperType: 'UTME Core',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2023 Biology Core, Q33',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-bio-2',
        type: 'text',
        text: '33. Cross between two heterozygous tall pea plants (Tt x Tt).',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-bio-2',
        type: 'text',
        text: 'In a monohybrid cross between two heterozygous tall pea plants (Tt × Tt), what fraction of the offspring is expected to be dwarf (tt)?',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-b2-a', type: 'text', text: '1/4' }] },
      { key: 'B', blocks: [{ id: 'opt-b2-b', type: 'text', text: '1/2' }] },
      { key: 'C', blocks: [{ id: 'opt-b2-c', type: 'text', text: '3/4' }] },
      { key: 'D', blocks: [{ id: 'opt-b2-d', type: 'text', text: '2/3' }] },
    ],
    correctOption: 'A',
    explanationBlocks: [
      {
        id: 'exp-bio-2',
        type: 'text',
        text: 'Genotypic ratio of Tt × Tt is 1 TT : 2 Tt : 1 tt, yielding 1/4 dwarf.',
      },
    ],
  },
  {
    questionCode: 'ECO-2024-Q01',
    subjectCode: 'ECO',
    topicCode: 'ECO-1',
    examYear: 2024,
    paperType: 'UTME Core',
    difficulty: 'medium',
    sourceProvenance: 'UTME 2024 Economics Core, Q12',
    versionLabel: 'v1.0',
    sourceBlocks: [
      {
        id: 'src-eco-1',
        type: 'text',
        text: '12. Price rises by 10% and quantity demanded falls by 25%. Compute PED.',
      },
    ],
    stemBlocks: [
      {
        id: 'stem-eco-1',
        type: 'text',
        text: 'If a 10% increase in the price of a commodity causes quantity demanded to fall by 25%, the absolute price elasticity of demand is:',
      },
    ],
    options: [
      { key: 'A', blocks: [{ id: 'opt-ec1-a', type: 'text', text: '0.4' }] },
      { key: 'B', blocks: [{ id: 'opt-ec1-b', type: 'text', text: '1.5' }] },
      { key: 'C', blocks: [{ id: 'opt-ec1-c', type: 'text', text: '2.5' }] },
      { key: 'D', blocks: [{ id: 'opt-ec1-d', type: 'text', text: '3.5' }] },
    ],
    correctOption: 'C',
    explanationBlocks: [
      {
        id: 'exp-eco-1',
        type: 'formula',
        latex: String.raw`|\text{PED}| = \frac{25\%}{10\%} = 2.5`,
        displayMode: true,
      },
    ],
  },
];

export interface HistoricalYearObservationFixture {
  readonly subjectCode: string;
  readonly topicCode: string;
  readonly examYear: number;
  readonly difficulty: 'easy' | 'medium' | 'hard';
  readonly questionCount: number;
}

/**
 * Deterministic multi-year UTME topic observation dataset (2015–2025) with 2020 explicitly missing
 * (simulating archival gap) so missing-year interpolation/handling and rolling-origin backtesting
 * run over realistic historical signals.
 */
export function buildSeedHistoricalObservations(): readonly HistoricalYearObservationFixture[] {
  const years = [2015, 2016, 2017, 2018, 2019, 2021, 2022, 2023, 2024, 2025];
  const rows: HistoricalYearObservationFixture[] = [];

  for (const subject of INITIAL_JAMB_SUBJECTS) {
    const leafTopics = subject.topics.filter((t) => t.examWeightPercent > 0);
    leafTopics.forEach((topic, topicIdx) => {
      years.forEach((year, yIdx) => {
        const wave = ((topicIdx * 3 + yIdx) % 4) - 1;
        const base = Math.max(1, Math.round(topic.examWeightPercent / 4));
        const trendBump = topicIdx % 2 === 0 && year >= 2022 ? 2 : 0;
        const count = Math.max(0, base + wave + trendBump);
        if (count === 0) {
          return;
        }
        const diffCycle = (topicIdx + yIdx) % 3;
        const difficulty: 'easy' | 'medium' | 'hard' =
          diffCycle === 0 ? 'easy' : diffCycle === 1 ? 'medium' : 'hard';
        rows.push({
          subjectCode: subject.code,
          topicCode: topic.topicCode,
          examYear: year,
          difficulty,
          questionCount: count,
        });
      });
    });
  }
  return rows;
}
