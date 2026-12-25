// The "next move" for each measure and status. General advice that follows the
// sources in targets.js; nothing here depends on anyone's history.
const RETEST_BP = 'Take two readings a minute apart, seated and rested, on a few different days.';
const RUN = 'Do an outdoor run of 10 minutes or more on flat ground with GPS on. That’s how Fitbit estimates it.';
const SCALE = 'Weigh in on a smart scale that syncs with Google Health, or type in a reading.';
const SQUEEZE = 'Squeeze a hand dynamometer three times with each hand, then type in the best one.';

const NEXT = {
  vo2: {
    on: 'Keep your current mix of easy and hard cardio.',
    close: 'Add one hard interval session a week, then check the trend in three months.',
    off: 'Build up to 150 minutes of cardio a week, with one interval session, then check the trend in three months.',
    none: RUN, old: RUN,
  },
  bp: {
    on: 'Recheck every month or so.',
    close: 'Cut back on salt and alcohol, keep up the cardio, and measure weekly.',
    off: 'Measure at home for a week and take the readings to your doctor.',
    none: `${RETEST_BP} Use an upper-arm cuff.`, old: RETEST_BP,
  },
  apob: {
    on: 'Recheck with your next yearly blood test.',
    close: 'Swap saturated fat for unsaturated fat, add fiber, and retest in about three months.',
    off: 'Ask your doctor what goal fits your overall heart risk and how to reach it.',
    none: 'Ask for ApoB on your next blood test. It’s often left off the standard panel.',
    old: 'Add ApoB to your next blood test.',
  },
  a1c: {
    on: 'Recheck with your next yearly blood test.',
    off: 'Take this result to your doctor. It’s in the prediabetes range or higher, and usually gets confirmed with a second test.',
    none: 'Ask for HbA1c on your next blood test.', old: 'Add HbA1c to your next blood test.',
  },
  grip: {
    on: 'Keep lifting at least twice a week. Retest in three to six months.',
    close: 'Add heavy carries, rows or deadlifts to two sessions a week. Retest in three months.',
    off: 'Strength train at least twice a week, with rows, carries and deadlifts. Retest in three months.',
    none: SQUEEZE, old: SQUEEZE,
  },
  fat: {
    on: 'Hold steady. Watch the trend, not single readings.',
    close: 'Keep protein and lifting up while you trim calories a little.',
    off: 'Aim to lose fat slowly while you keep lifting, so you don’t lose muscle.',
    none: SCALE, old: SCALE,
  },
  sleep: {
    on: 'Keep your bedtime and wake time steady, on weekends too.',
    close: 'Go to bed 30 minutes earlier, at the same time every night.',
    off: 'Set a fixed bedtime at least 8 hours before you need to get up. If you’re tired however long you sleep, ask your doctor about it.',
    none: 'Wear your tracker to bed.', old: 'Wear your tracker to bed.', few: 'Wear your tracker to bed for a week to get an average.',
  },
};
const TRACKED = new Set(['sleep', 'vo2', 'fat']);

export function nextMove(item, sync) {
  if (item.status === 'noprofile') return 'Add your birth year and sex to get a target.';
  if (item.status === 'none' && sync === 'off' && TRACKED.has(item.id)) return 'Turn on Auto-sync on the dashboard, so your Fitbit readings are saved here.';
  if (item.status === 'none' && item.lab) return `Add your past blood tests on the Labs page. ${NEXT[item.id].none}`;
  return NEXT[item.id][item.status];
}
export const HOW_TO = { bp: `${RETEST_BP} Save each reading.`, grip: SQUEEZE, fat: 'From a smart scale, a scan or calipers. Stick to one method, because they don’t agree with each other.', vo2: 'From a lab test, or another watch’s estimate.' };
