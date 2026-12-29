// 報告用の軽量SVG。各点に年度・系列・数値を保持し、欠測点を結ばない。
const colors = ['#037874', '#2458b5', '#a5481b', '#942858', '#6353aa', '#596e09'];
const dash = ['', '8 3', '2 3', '11 3 2 3', '5 3', '12 4'];
const esc = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function chart(title, labels, series, options = {}) {
  const width = 980,
    height = 386,
    left = 70,
    top = 99,
    bottom = 335,
    right = 939;
  const values = series.flatMap(([, v]) => v).filter(Number.isFinite);
  const low = options.floor ?? Math.min(...values),
    high = options.cap ?? Math.max(...values);
  const steps = options.steps ?? 5;
  const quantum = 10 ** Math.floor(Math.log10((high - low || 1) / steps));
  const start = options.floor ?? Math.floor(low / quantum) * quantum;
  const end = options.cap ?? Math.ceil(high / quantum) * quantum;
  const y = (v) =>
    Math.round(top + ((options.rank ? v - start : end - v) / (end - start || 1)) * (bottom - top));
  const x = (i) => Math.round(left + (i * (right - left)) / Math.max(1, labels.length - 1));
  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
      width +
      ' ' +
      height +
      '" role="img" aria-labelledby="title">',
    '<title id="title">' + esc(title) + '</title>',
    '<rect width="100%" height="100%" fill="#f8fafc"/>',
    '<g font-family="system-ui,sans-serif" font-size="14" fill="#253854">',
  ];
  const text = (x, y, s, attr = '') =>
    parts.push('<text x="' + x + '" y="' + y + '" ' + attr + '>' + esc(s) + '</text>');
  const line = (x, u, X, v, stroke = '#ccd7e1', attr = '') =>
    parts.push(
      '<line x1="' +
        x +
        '" y1="' +
        u +
        '" x2="' +
        X +
        '" y2="' +
        v +
        '" stroke="' +
        stroke +
        '" ' +
        attr +
        '/>',
    );
  text(22, 33, title, 'font-size="20" font-weight="bold"');
  for (let i = 0; i <= steps; i++) {
    const v = start + ((end - start) * i) / steps;
    line(left, y(v), right, y(v));
    text(left - 13, y(v) + 5, +v.toFixed(2), 'text-anchor="end"');
  }
  labels.forEach((label, i) => {
    if (labels.length <= 21 || i % 2 === 0)
      text(x(i), bottom + 27, label, 'text-anchor="middle" font-size="13"');
  });
  series.forEach(([name, nums], index) => {
    const color = colors[index % colors.length],
      legendX = 22 + (index * (width - 20)) / series.length;
    const attr = 'stroke-width="2.6" stroke-dasharray="' + (dash[index] || 'none') + '"';
    line(legendX, 65, legendX + 30, 65, color, attr);
    text(legendX + 38, 70, name, 'font-size="14" font-weight="600"');
    nums.forEach((n, i) => {
      if (!Number.isFinite(n)) return;
      if (Number.isFinite(nums[i - 1])) line(x(i - 1), y(nums[i - 1]), x(i), y(n), color, attr);
      parts.push(
        '<circle cx="' +
          x(i) +
          '" cy="' +
          y(n) +
          '" r="3.6" stroke="#fff" stroke-width="1" fill="' +
          color +
          '"><title>' +
          esc([labels[i], name, +n.toFixed(3)].join('　')) +
          '</title></circle>',
      );
    });
  });
  parts.push('</g></svg>');
  return parts.join('\n') + '\n';
}
