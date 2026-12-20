import { MemoryRouter } from 'react-router-dom';
import '../src/index.css';

// Stories render inside the same CSS and a router (some components render links). The theme add-on sets data-theme on <html>,
// which is what src/shared/styles/dark.generated.css reads.
/** @type {import('@ladle/react').GlobalProvider} */
export const Provider = ({ children }) => (
  <MemoryRouter>
    <div className="min-h-40 bg-canvas p-6 text-slate-900">{children}</div>
  </MemoryRouter>
);
