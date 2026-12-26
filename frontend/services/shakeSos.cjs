const SHAKE_SOS_ENABLED_KEY = 'shakeSosEnabled_v1';
const SHAKE_THRESHOLD_G = 1.8;
const SHAKE_REQUIRED_PEAKS = 3;
const SHAKE_WINDOW_MS = 1800;
const SHAKE_PEAK_GAP_MS = 250;

function createShakeActivationDetector({
  threshold = SHAKE_THRESHOLD_G,
  requiredPeaks = SHAKE_REQUIRED_PEAKS,
  windowMs = SHAKE_WINDOW_MS,
  peakGapMs = SHAKE_PEAK_GAP_MS,
} = {}) {
  let peakTimes = [];
  let lastPeakAt = -Infinity;

  return {
    evaluate(x, y, z, now = Date.now()) {
      const magnitude = Math.sqrt(x * x + y * y + z * z);
      if (
        magnitude < threshold ||
        now - lastPeakAt < peakGapMs
      ) {
        return false;
      }

      lastPeakAt = now;
      peakTimes = peakTimes.filter((time) => now - time <= windowMs);
      peakTimes.push(now);

      if (peakTimes.length < requiredPeaks) {
        return false;
      }

      peakTimes = [];
      return true;
    },
    reset() {
      peakTimes = [];
      lastPeakAt = -Infinity;
    },
  };
}

module.exports = {
  SHAKE_SOS_ENABLED_KEY,
  SHAKE_THRESHOLD_G,
  SHAKE_REQUIRED_PEAKS,
  SHAKE_WINDOW_MS,
  SHAKE_PEAK_GAP_MS,
  createShakeActivationDetector,
};
