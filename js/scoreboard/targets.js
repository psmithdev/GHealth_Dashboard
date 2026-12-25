// Where each target comes from. Numbers were checked against these pages in
// December 2026; change a number here only together with its source.

// Measured VO2 max on a treadmill, US adults (FRIEND registry), mL/kg/min:
// [50th, 75th percentile] by decade from 20-29 to 70-79.
const VO2 = {
  male: [[48.0, 55.2], [42.4, 49.2], [37.8, 45.0], [32.6, 39.7], [28.2, 34.5], [24.4, 30.4]],
  female: [[37.6, 44.7], [30.2, 36.1], [26.7, 32.4], [23.4, 27.6], [20.0, 23.8], [18.3, 20.8]],
};
// Grip strength, best of both hands, kg: [40th, 60th percentile] by five-year
// band from 20-24 to 95-99, then 100 and over.
const GRIP = {
  male: [[45.7, 50.4], [47.1, 51.5], [47.4, 52.0], [47.1, 51.9], [46.3, 51.2], [45.1, 50.2], [43.5, 48.8], [41.7, 47.0],
    [39.7, 45.0], [37.5, 42.8], [35.1, 40.3], [32.5, 37.6], [29.8, 34.8], [27.0, 31.8], [24.0, 28.7], [20.9, 25.4], [17.8, 22.0]],
  female: [[27.2, 30.0], [27.9, 30.9], [28.1, 31.3], [28.0, 31.4], [27.6, 31.1], [27.1, 30.6], [26.4, 29.9], [25.5, 29.0],
    [24.5, 27.9], [23.3, 26.6], [22.0, 25.2], [20.5, 23.6], [18.9, 21.9], [17.2, 20.0], [15.3, 18.0], [13.3, 15.9], [11.2, 13.6]],
};
const band = (table, age, years) => table[Math.max(0, Math.min(table.length - 1, Math.floor((age - 20) / years)))];

// -> { goal, close }: `close` is the nearest value still shown as "Close"
export const vo2Target = ({ sex, age }) => { const [close, goal] = band(VO2[sex], age, 10); return { goal, close }; };
export const gripTarget = ({ sex, age }) => { const [close, goal] = band(GRIP[sex], age, 5); return { goal, close }; };
export const fatTarget = ({ sex }) => (sex === 'male' ? { goal: 27, close: 29.7 } : { goal: 44, close: 48.4 });

export const SOURCES = {
  vo2: ['US fitness registry (FRIEND)', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4919021'],
  bp: ['2025 US blood pressure guideline', 'https://www.ama-assn.org/delivering-care/new-bp-guideline-5-things-physicians-should-know'],
  apob: ['2026 US cholesterol guideline, summary', 'https://dig.pharmacy.uic.edu/faqs/2026-2/may-2026-faqs/what-are-key-updates-from-the-2026-acc-aha-aacvpr-abc-acpm-ada-ags-apha-aspc-nla-pcna-guideline-on-dyslipidemia-management/'],
  a1c: ['American Diabetes Association', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12690183'],
  grip: ['International grip strength norms', 'https://publikationen.bibliothek.kit.edu/1000183719/163164559'],
  fat: ['US study of adults aged 20 to 49', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12306999'],
  sleep: ['Sleep medicine consensus', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4434546/'],
};
export const EMERGENCY_URL = 'https://www.heart.org/en/health-topics/high-blood-pressure/understanding-blood-pressure-readings/when-to-call-911-for-high-blood-pressure';
