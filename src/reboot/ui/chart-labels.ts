/** 端の日付を必ず含め、端同士の間を等分して最も近い観測日に置く。 */
export function chartLabels(count: number, plotWidth: number) {
  if (count <= 1) return new Set(count ? [0] : []);
  const last = count - 1;
  const intervals = Math.max(1, Math.min(last, Math.floor(plotWidth / 105)));
  return new Set(
    Array.from({ length: intervals + 1 }, (_, i) => Math.round((last * i) / intervals)),
  );
}
