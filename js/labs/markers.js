// The blood markers the Labs page knows: their names on different labs'
// reports, a common unit, and how to convert other printed units into it.
// Pure data and functions (no DOM), so it also runs under node for tests.

const HEART = 'Heart and lipids', SUGAR = 'Blood sugar', KIDNEY = 'Kidney and electrolytes';
const LIVER = 'Liver and pancreas', VIT = 'Vitamins, minerals and iron', HORM = 'Hormones and thyroid';
const CBC = 'Blood count', OTHER = 'Other';
export const GROUPS = [HEART, SUGAR, KIDNEY, LIVER, VIT, HORM, CBC, OTHER];

const CHOL = { 'mmol/L': 38.67 };
const CELLS = { 'cells/uL': 0.001 };
const GL = { 'g/L': 0.1 };

// [id, name, group, common unit, { other unit: factor or function }, [names on reports]]
// Names are compared after simplify(): lower case, punctuation as spaces.
const LIST = [
  ['chol', 'Total cholesterol', HEART, 'mg/dL', CHOL, ['cholesterol total', 'total cholesterol', 'cholesterol']],
  ['ldl', 'LDL cholesterol', HEART, 'mg/dL', CHOL, ['ldl cholesterol', 'ldl', 'ldl c', 'ldl chol', 'ldl cholesterol calc', 'ldl chol calc nih', 'ldl calculated', 'ldl cholesterol calculated', 'ldl cholesterol direct']],
  ['hdl', 'HDL cholesterol', HEART, 'mg/dL', CHOL, ['hdl cholesterol', 'hdl', 'hdl c', 'hdl chol']],
  ['nonhdl', 'Non-HDL cholesterol', HEART, 'mg/dL', CHOL, ['non hdl cholesterol', 'non hdl chol', 'non hdl']],
  ['vldl', 'VLDL cholesterol', HEART, 'mg/dL', CHOL, ['vldl cholesterol', 'vldl cholesterol cal', 'vldl']],
  ['tg', 'Triglycerides', HEART, 'mg/dL', { 'mmol/L': 88.57 }, ['triglycerides', 'triglyceride']],
  ['cholratio', 'Total to HDL cholesterol ratio', HEART, 'ratio', {}, ['chol hdlc ratio', 'chol hdl ratio', 'total hdl chol ratio', 't chol hdl ratio', 'cholesterol hdl ratio', 'total cholesterol hdl ratio']],
  ['apob', 'Apolipoprotein B', HEART, 'mg/dL', { 'g/L': 100 }, ['apolipoprotein b', 'apo b', 'apob']],
  ['apoa1', 'Apolipoprotein A-I', HEART, 'mg/dL', { 'g/L': 100 }, ['apolipoprotein a i', 'apolipoprotein a 1', 'apolipoprotein a1', 'apo a1', 'apo a 1']],
  ['lpa', 'Lipoprotein (a)', HEART, 'nmol/L', {}, ['lipoprotein a', 'lp a']],
  ['hscrp', 'hs-CRP', HEART, 'mg/L', { 'mg/dL': 10 }, ['hs crp', 'hscrp', 'high sensitivity c reactive protein', 'c reactive protein cardiac', 'c reactive protein ultra sensitive', 'c reactive protein high sensitivity', 'cardio crp']],
  ['crp', 'C-reactive protein', HEART, 'mg/L', { 'mg/dL': 10 }, ['c reactive protein', 'crp', 'c reactive protein quant']],
  ['hcy', 'Homocysteine', HEART, 'umol/L', {}, ['homocysteine', 'homocyst e ine', 'homocysteine cardiovascular']],
  ['ck', 'Creatine kinase', HEART, 'U/L', {}, ['creatine kinase', 'creatine kinase total', 'ck', 'ck total', 'cpk', 'creatine kinase ck total']],
  ['glucose', 'Glucose', SUGAR, 'mg/dL', { 'mmol/L': 18.016 }, ['glucose', 'fasting glucose', 'glucose fasting', 'blood glucose']],
  ['a1c', 'HbA1c', SUGAR, '%', { 'mmol/mol': (v) => v * 0.09148 + 2.152 }, ['hba1c', 'hemoglobin a1c', 'haemoglobin a1c', 'hb a1c', 'a1c', 'glycosylated hb', 'glycated hemoglobin', 'hba1c cal']],
  ['insulin', 'Insulin', SUGAR, 'uIU/mL', { 'pmol/L': 1 / 6 }, ['insulin', 'fasting insulin', 'insulin fasting']],
  ['cpep', 'C-peptide', SUGAR, 'ng/mL', { 'nmol/L': 3.021 }, ['c peptide']],
  ['creat', 'Creatinine', KIDNEY, 'mg/dL', { 'umol/L': 1 / 88.42 }, ['creatinine']],
  ['egfr', 'eGFR (as printed)', KIDNEY, 'mL/min/1.73m2', {}, ['egfr', 'estimated gfr', 'egfr non afr american', 'egfr if nonafricn am', 'egfr if nonafricn am', 'estimated glomerular filtration rate', 'egfr as printed', 'egfr ckd epi 2021']],
  ['cysc', 'Cystatin C', KIDNEY, 'mg/L', {}, ['cystatin c']],
  ['bun', 'Urea nitrogen (BUN)', KIDNEY, 'mg/dL', { 'mmol/L': 2.801 }, ['urea nitrogen', 'bun', 'urea', 'urea bun', 'blood urea nitrogen', 'urea nitrogen bun']],
  ['buncreat', 'BUN to creatinine ratio', KIDNEY, 'ratio', {}, ['bun creatinine ratio']],
  ['uric', 'Uric acid', KIDNEY, 'mg/dL', { 'umol/L': 1 / 59.48, 'mmol/L': 16.81 }, ['uric acid', 'urate']],
  ['na', 'Sodium', KIDNEY, 'mmol/L', { 'mEq/L': 1 }, ['sodium', 'sodium na']],
  ['k', 'Potassium', KIDNEY, 'mmol/L', { 'mEq/L': 1 }, ['potassium', 'potassium k']],
  ['cl', 'Chloride', KIDNEY, 'mmol/L', { 'mEq/L': 1 }, ['chloride', 'chloride cl']],
  ['co2', 'Carbon dioxide', KIDNEY, 'mmol/L', { 'mEq/L': 1 }, ['carbon dioxide', 'carbon dioxide total', 'co2', 'co2 total', 'bicarbonate']],
  ['ca', 'Calcium, total', KIDNEY, 'mg/dL', { 'mmol/L': 4.008 }, ['calcium', 'calcium total']],
  ['caadj', 'Calcium, albumin-adjusted', KIDNEY, 'mg/dL', { 'mmol/L': 4.008 }, ['calcium adjusted', 'corrected calcium', 'adjusted calcium', 'calcium corrected', 'calcium albumin adjusted']],
  ['mg', 'Magnesium, serum', KIDNEY, 'mg/dL', { 'mmol/L': 2.431 }, ['magnesium']],
  ['phos', 'Phosphorus', KIDNEY, 'mg/dL', { 'mmol/L': 3.097 }, ['phosphorus', 'phosphate', 'phosphate as phosphorus']],
  ['alt', 'ALT', LIVER, 'U/L', {}, ['alt', 'alt sgpt', 'sgpt', 'alanine aminotransferase']],
  ['ast', 'AST', LIVER, 'U/L', {}, ['ast', 'ast sgot', 'sgot', 'aspartate aminotransferase']],
  ['ggt', 'GGT', LIVER, 'U/L', {}, ['ggt', 'gamma glutamyltransferase', 'gamma glutamyl transferase', 'gamma gt']],
  ['alp', 'Alkaline phosphatase', LIVER, 'U/L', {}, ['alkaline phosphatase', 'alk phosphatase', 'alp']],
  ['bili', 'Bilirubin, total', LIVER, 'mg/dL', { 'umol/L': 1 / 17.1 }, ['bilirubin total', 'total bilirubin', 'bilirubin']],
  ['dbili', 'Bilirubin, direct', LIVER, 'mg/dL', { 'umol/L': 1 / 17.1 }, ['bilirubin direct', 'direct bilirubin']],
  ['alb', 'Albumin', LIVER, 'g/dL', GL, ['albumin']],
  ['glob', 'Globulin', LIVER, 'g/dL', GL, ['globulin', 'globulin total']],
  ['agratio', 'Albumin to globulin ratio', LIVER, 'ratio', {}, ['a g ratio', 'albumin globulin ratio']],
  ['protein', 'Protein, total', LIVER, 'g/dL', GL, ['protein total', 'total protein']],
  ['amylase', 'Amylase', LIVER, 'U/L', {}, ['amylase']],
  ['lipase', 'Lipase', LIVER, 'U/L', {}, ['lipase']],
  ['vitd', 'Vitamin D, 25-hydroxy', VIT, 'ng/mL', { 'nmol/L': 1 / 2.496 }, ['vitamin d', 'vitamin d 25 hydroxy', '25 hydroxy vitamin d', '25 hydroxyvitamin d', 'vitamin d 25 oh', 'vitamin d 25 oh total', 'vitamin d 25 oh total ia', 'total vitamin d 25 hydroxyvitamin d', 'total vitamin d']],
  ['b12', 'Vitamin B12', VIT, 'pg/mL', { 'pmol/L': 1.355, 'ng/L': 1 }, ['vitamin b12', 'b12', 'cobalamin']],
  ['mma', 'Methylmalonic acid', VIT, 'nmol/L', { 'umol/L': 1000 }, ['methylmalonic acid', 'mma']],
  ['folate', 'Folate', VIT, 'ng/mL', { 'nmol/L': 1 / 2.266, 'ug/L': 1 }, ['folate', 'folic acid', 'folic acid folate', 'folate folic acid']],
  ['ferritin', 'Ferritin', VIT, 'ng/mL', { 'ug/L': 1 }, ['ferritin']],
  ['iron', 'Iron, serum', VIT, 'ug/dL', { 'umol/L': 5.587 }, ['iron', 'iron total', 'serum iron']],
  ['tibc', 'Iron binding capacity (TIBC)', VIT, 'ug/dL', { 'umol/L': 5.587 }, ['tibc', 'iron binding capacity', 'total iron binding capacity', 'iron bind cap tibc', 'iron bind cap']],
  ['uibc', 'Unsaturated iron binding capacity', VIT, 'ug/dL', { 'umol/L': 5.587 }, ['uibc']],
  ['tsat', 'Iron saturation', VIT, '%', {}, ['iron saturation', 'transferrin saturation', '% saturation', 'saturation']],
  ['mgrbc', 'Magnesium, red cell', VIT, 'mg/dL', { 'mmol/L': 2.431 }, ['magnesium rbc', 'rbc magnesium', 'magnesium red cell']],
  ['zinc', 'Zinc', VIT, 'umol/L', { 'ug/dL': 1 / 6.54 }, ['zinc', 'zinc plasma or serum']],
  ['copper', 'Copper', VIT, 'ug/dL', { 'umol/L': 6.355 }, ['copper']],
  ['vita', 'Vitamin A', VIT, 'ug/dL', { 'umol/L': 28.65 }, ['vitamin a', 'vitamin a retinol', 'vitamin a units as printed']],
  ['vitc', 'Vitamin C', VIT, 'mg/dL', { 'umol/L': 1 / 56.78 }, ['vitamin c', 'vitamin c level', 'vitamin c deficiency', 'vitamin c units as printed']],
  ['vite', 'Vitamin E', VIT, 'mg/L', { 'umol/L': 0.4307 }, ['vitamin e', 'vitamine', 'alpha tocopherol']],
  ['carotene', 'Carotene', VIT, 'ug/dL', {}, ['carotene', 'beta carotene', 'carotene units as printed']],
  ['lead', 'Lead', VIT, 'ug/dL', {}, ['lead', 'lead blood']],
  ['mercury', 'Mercury', VIT, 'ug/L', { 'ng/mL': 1 }, ['mercury', 'mercury blood']],
  ['omega3', 'Omega-3 index', VIT, '%', {}, ['omega 3 index', 'omega 3 total', 'omegacheck']],
  ['testo', 'Testosterone, total', HORM, 'ng/dL', { 'nmol/L': 28.84, 'ng/mL': 100 }, ['testosterone total', 'testosterone', 'total testosterone', 'testosterone total ms', 'testosterone total lc ms ms']],
  ['ftesto', 'Testosterone, free', HORM, 'pg/mL', { 'pmol/L': 0.2884, 'ng/dL': 10 }, ['testosterone free', 'free testosterone', 'free testosterone direct', 'testosterone free direct']],
  ['shbg', 'SHBG', HORM, 'nmol/L', {}, ['shbg', 'sex hormone binding globulin', 'sex horm binding glob']],
  ['e2', 'Estradiol', HORM, 'pg/mL', { 'pmol/L': 1 / 3.671 }, ['estradiol', 'oestradiol', 'estradiol sensitive', 'estradiol ultrasensitive']],
  ['igf1', 'IGF-1', HORM, 'ng/mL', { 'nmol/L': 7.649, 'ug/L': 1 }, ['igf 1', 'insulin like growth factor 1', 'igf i', 'insulin like growth factor i']],
  ['tsh', 'TSH', HORM, 'uIU/mL', {}, ['tsh', 'thyroid stimulating hormone', 'tsh 3rd generation', 'thyrotropin']],
  ['ft4', 'Free T4', HORM, 'ng/dL', { 'pmol/L': 1 / 12.87 }, ['free t4', 't4 free', 'free thyroxine', 'thyroxine free', 't4 free direct']],
  ['ft3', 'Free T3', HORM, 'pg/mL', { 'pmol/L': 0.651 }, ['free t3', 't3 free', 'free tri iodothyronine', 'free triiodothyronine', 'triiodothyronine t3 free']],
  ['tpo', 'TPO antibodies', HORM, 'IU/mL', {}, ['thyroid peroxidase antibodies', 'thyroid peroxidase tpo ab', 'tpo antibodies', 'thyroid peroxidase ab']],
  ['cortisol', 'Cortisol', HORM, 'ug/dL', { 'nmol/L': 1 / 27.59 }, ['cortisol', 'cortisol total', 'cortisol am', 'cortisol a m']],
  ['dheas', 'DHEA sulfate', HORM, 'ug/dL', { 'umol/L': 36.85 }, ['dhea sulfate', 'dhea s', 'dheas', 'dehydroepiandrosterone sulfate']],
  ['prolactin', 'Prolactin', HORM, 'ng/mL', { 'ug/L': 1 }, ['prolactin']],
  ['fsh', 'FSH', HORM, 'mIU/mL', { 'IU/L': 1, 'U/L': 1 }, ['fsh', 'follicle stimulating hormone']],
  ['lh', 'LH', HORM, 'mIU/mL', { 'IU/L': 1, 'U/L': 1 }, ['lh', 'luteinizing hormone', 'luteinizing hormone lh']],
  ['hgb', 'Hemoglobin', CBC, 'g/dL', GL, ['hemoglobin', 'haemoglobin', 'haemoglobin hb', 'hgb', 'hb']],
  ['hct', 'Hematocrit', CBC, '%', { 'L/L': 100 }, ['hematocrit', 'haematocrit', 'haematocrit hct pcv', 'hct']],
  ['rbc', 'Red blood cells', CBC, '10^6/uL', {}, ['red blood cells', 'red blood cell', 'red blood cell count', 'rbc']],
  ['mcv', 'MCV', CBC, 'fL', {}, ['mcv', 'mean cell volume', 'mean corpuscular volume']],
  ['mch', 'MCH', CBC, 'pg', {}, ['mch', 'mean cell hemoglobin', 'mean corpuscular hemoglobin']],
  ['mchc', 'MCHC', CBC, 'g/dL', GL, ['mchc', 'mean cell hemoglobin concentration', 'mean corpuscular hemoglobin concentration']],
  ['rdw', 'RDW', CBC, '%', {}, ['rdw', 'rdw cv', 'red cell distribution width']],
  ['wbc', 'White blood cells', CBC, '10^3/uL', CELLS, ['white blood cells', 'white blood cell', 'white blood cell count', 'white blood cell total', 'wbc']],
  ['plt', 'Platelets', CBC, '10^3/uL', CELLS, ['platelets', 'platelet', 'platelet count']],
  ['mpv', 'MPV', CBC, 'fL', {}, ['mpv', 'mean platelet volume']],
];
for (const [id, name, ...al] of [
  ['neut', 'Neutrophils', 'neutrophils', 'neutrophil', 'neut'], ['lymph', 'Lymphocytes', 'lymphocytes', 'lymphs', 'lymphocyte'],
  ['mono', 'Monocytes', 'monocytes', 'monocyte'], ['eos', 'Eosinophils', 'eosinophils', 'eos', 'eosinophil'],
  ['baso', 'Basophils', 'basophils', 'basos', 'baso', 'basophil'], ['ig', 'Immature granulocytes', 'immature granulocytes', 'immature grans'],
]) {
  // labs print "Neutrophils" for both; the unit tells them apart
  LIST.push([id, `${name}, absolute`, CBC, '10^3/uL', CELLS, [...al, ...al.flatMap((a) => [`absolute ${a}`, `${a} absolute`, `${a} abs`, `abs ${a}`])]]);
  LIST.push([`${id}pct`, `${name}, %`, CBC, '%', {}, [...al, ...al.map((a) => `${a} %`)]]);
}
LIST.push(
  ['psa', 'PSA, total', OTHER, 'ng/mL', { 'ug/L': 1 }, ['psa', 'psa total', 'prostate specific ag', 'prostate specific antigen', 'total prostate specific antigen']],
  ['fpsa', 'PSA, free', OTHER, 'ng/mL', {}, ['psa free', 'free psa']],
  ['pctfpsa', 'PSA, % free', OTHER, '%', {}, ['% free psa']],
  ['ige', 'Immunoglobulin E', OTHER, 'IU/mL', { 'kU/L': 1 }, ['immunoglobulin e', 'ige', 'ige total', 'immunoglobulin e total']],
  ['esr', 'Sedimentation rate', OTHER, 'mm/hr', {}, ['esr', 'sed rate', 'sed rate by modified westergren', 'sedimentation rate westergren']],
);

export const MARKERS = new Map(LIST.map(([id, name, group, unit, conv, names]) => [id, { id, name, group, unit, conv, names }]));

// ---------- names ----------
export const simplify = (s) => String(s).toLowerCase()
  .replace(/[^a-z0-9%]+/g, ' ').trim();

const BY_NAME = new Map();
for (const m of MARKERS.values()) {
  for (const n of new Set([simplify(m.name), ...m.names])) {
    if (!BY_NAME.has(n)) BY_NAME.set(n, []);
    if (!BY_NAME.get(n).includes(m)) BY_NAME.get(n).push(m);
  }
}

// Every marker a printed name could mean (usually one; "Neutrophils" is two).
export function lookup(printed) {
  const raw = String(printed).replace(/[\u2E80-\u9FFF\uF900-\uFAFF]+/g, ' ').replace(/^[\s*~•-]+/, '').replace(/^quest_/i, '');
  const inside = (raw.match(/\(([^)]*)\)/) || [])[1];
  const bare = raw.replace(/\([^)]*\)/g, ' ');
  const tries = [];
  for (const t of [raw, bare]) {
    const s = simplify(t);
    tries.push(s,
      s.replace(/ \d{2}$/, ''), // LabCorp prints the lab's number ("Glucose 01") after the name
      s.replace(/ (serum|plasma|s|p|calc|calculated|direct|quant)$/, ''),
      s.replace(/ (serum|plasma|s|p|calc|calculated)( \d{2})$/, ''),
      s.replace(/^serum /, ''));
  }
  if (inside && inside.length > 1) tries.push(simplify(inside));
  for (const t of tries) if (t && BY_NAME.has(t)) return BY_NAME.get(t);
  return [];
}

// ---------- units ----------
const UNIT_ALIASES = {
  'iu/l': 'U/L', 'u/l': 'U/L', 'units/l': 'U/L',
  'uu/ml': 'uIU/mL', 'miu/l': 'uIU/mL', 'mu/l': 'uIU/mL', 'uiu/ml': 'uIU/mL',
  'mcg/dl': 'ug/dL', 'mcg/l': 'ug/L', 'miu/ml': 'mIU/mL', 'iu/ml': 'IU/mL', 'ku/l': 'kU/L',
  'ml/min/1.73': 'mL/min/1.73m2', 'ml/min/1.73m2': 'mL/min/1.73m2', 'ml/min/1.73m^2': 'mL/min/1.73m2', 'ml/min/bsa': 'mL/min/1.73m2', 'ml/min': 'mL/min/1.73m2',
  'thousand/ul': '10^3/uL', 'x10e3/ul': '10^3/uL', '10e3/ul': '10^3/uL', '10*3/ul': '10^3/uL', 'x10*3/ul': '10^3/uL', '10^3/ul': '10^3/uL', '103/ul': '10^3/uL',
  'tho/cumm': '10^3/uL', 'k/ul': '10^3/uL', '10^9/l': '10^3/uL', 'x10^9/l': '10^3/uL', '10*9/l': '10^3/uL', 'x10e9/l': '10^3/uL', 'k/cumm': '10^3/uL', 'x10(9)/l': '10^3/uL',
  'million/ul': '10^6/uL', 'x10e6/ul': '10^6/uL', '10e6/ul': '10^6/uL', '10*6/ul': '10^6/uL', 'x10*6/ul': '10^6/uL', '10^6/ul': '10^6/uL', '106/ul': '10^6/uL',
  'mil/cumm': '10^6/uL', 'm/ul': '10^6/uL', '10^12/l': '10^6/uL', 'x10^12/l': '10^6/uL', '10*12/l': '10^6/uL', 'x10e12/l': '10^6/uL', 'm/cumm': '10^6/uL', 'x10(12)/l': '10^6/uL',
  'cells/ul': 'cells/uL', '/ul': 'cells/uL', 'cells/mcl': 'cells/uL', 'thousand/mcl': '10^3/uL', 'million/mcl': '10^6/uL', 'k/mcl': '10^3/uL', 'm/mcl': '10^6/uL',
  'fl': 'fL', 'pg': 'pg', '%': '%', 'mm/h': 'mm/hr', 'mm/hr': 'mm/hr', 'mmol/mol': 'mmol/mol', 'l/l': 'L/L',
  'index': 'ratio', 'ratio': 'ratio',
};
const UNIT_WORDS = Object.keys(UNIT_ALIASES).filter((u) => !['index', 'ratio', '%', '/ul'].includes(u));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PLAIN = '(?:m|u|n|p|k)?(?:g|mol|iu|eq)/(?:dl|ml|l)';
const UNIT_SRC = [...UNIT_WORDS].sort((a, b) => b.length - a.length).map(escRe).concat(PLAIN, 'index', 'ratio').join('|');
const UNIT_FIND = new RegExp(`(?:^|[\\s(\\d])(${UNIT_SRC}|%|/ul)(?=$|[\\s,;)])`, 'i');

const clean = (s) => String(s || '').replace(/[µμ]/g, 'u').replace(/10³/g, '10^3').replace(/10⁶/g, '10^6').replace(/⁹/g, '^9').replace(/²/g, '2')
  .replace(/\s*\/\s*/g, '/');

export function normUnit(s) {
  const t = clean(s).toLowerCase().replace(/\s+/g, '');
  if (!t) return '';
  if (UNIT_ALIASES[t]) return UNIT_ALIASES[t];
  const m = t.match(/^(m|u|n|p|k)?(g|mol|iu|eq)\/(dl|ml|l)$/);
  if (!m) return String(s).trim();
  return (m[1] || '') + { g: 'g', mol: 'mol', iu: 'IU', eq: 'Eq' }[m[2]] + '/' + { dl: 'dL', ml: 'mL', l: 'L' }[m[3]];
}
// First unit printed in a piece of text: { unit, printed, rest } or null.
export function findUnit(text) {
  const t = clean(text);
  const m = t.match(UNIT_FIND);
  if (!m) return null;
  const at = m.index + m[0].length - m[1].length;
  return { unit: normUnit(m[1]), printed: m[1], rest: `${t.slice(0, at)} ${t.slice(at + m[1].length)}`.trim() };
}

// value in the marker's common unit, or null when the unit doesn't convert
export function convert(marker, value, unit) {
  if (value == null) return null;
  if (unit === marker.unit) return value;
  const f = marker.conv[unit];
  if (f == null) return null;
  return typeof f === 'function' ? f(value) : value * f;
}
export const knowsUnit = (marker, unit) => unit === marker.unit || marker.conv[unit] != null;

// four significant digits: more than any lab prints, without float noise
export const tidy = (v) => (v == null ? null : Number(Number(v).toPrecision(4)));
