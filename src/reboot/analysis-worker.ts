import { AnalysisCache, type Request, type Reply } from './analysis-cache.ts';
const cache = new AnalysisCache();
let latest = 0;
self.onmessage = async ({ data: { seq, query, reset } }: MessageEvent<Request>) => {
  latest = seq;
  if (reset) cache.clear();
  if (!query) return;
  const reply = (r: Reply) => {
    if (seq === latest) postMessage(r);
  };
  try {
    const result = await cache.load(
      query,
      (progress) => reply({ seq, progress }),
      () => seq !== latest,
    );
    if (result) reply({ seq, result });
  } catch (e) {
    reply({ seq, error: e instanceof Error ? e.message : '原記録を読み込めません。' });
  }
};
