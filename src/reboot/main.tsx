import { createRoot } from 'react-dom/client';
import { Recovery } from './ui/Recovery.tsx';
import RebootApp from './ui/RebootApp.tsx';

createRoot(document.getElementById('root')!).render(
  <Recovery>
    <RebootApp />
  </Recovery>,
);
