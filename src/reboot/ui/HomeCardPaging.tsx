import { useSyncExternalStore } from 'react';

const subscribe = (onChange: () => void) => {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
};

/** 表示件数だけを調整。文字・操作領域を縮めず、残りはページ切替で閲覧する。 */
const pageSizes = () => {
  const { innerWidth: width, innerHeight: height } = window;
  if (width < 900 || height < 600 || height >= 800) return '6/5';
  if (height >= 720) return '5/4';
  if (height >= 660) return '4/3';
  if (height >= 640) return '3/2';
  return '2/2';
};

export function useHomeCardPageSizes() {
  const size = useSyncExternalStore(subscribe, pageSizes, () => '6/5');
  const [schedule, leaders] = size.split('/').map(Number);
  return { schedule: schedule!, leaders: leaders! };
}

export function HomeCardPager({
  page,
  size,
  total,
  label,
  onPage,
  onOpen,
}: {
  page: number;
  size: number;
  total: number;
  label: string;
  onPage: (page: number) => void;
  onOpen: () => void;
}) {
  const count = Math.ceil(total / size);
  return (
    <div className="rh-page-footer">
      {count > 1 && (
        <div className="rh-page-actions" role="group" aria-label={`${label}のページ切替`}>
          <button
            aria-label={`前の${label}`}
            disabled={page === 0}
            onClick={() => onPage(page - 1)}
          >
            ‹
          </button>
          <span aria-live="polite">
            {page * size + 1}–{Math.min(total, (page + 1) * size)} / {total}
          </span>
          <button
            aria-label={`次の${label}`}
            disabled={page + 1 === count}
            onClick={() => onPage(page + 1)}
          >
            ›
          </button>
        </div>
      )}
      <button className="rh-more" onClick={onOpen}>
        {label}を開く →
      </button>
    </div>
  );
}
