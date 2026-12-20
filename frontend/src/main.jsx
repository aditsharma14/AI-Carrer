import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { startAnalytics } from './shared/lib/analytics';

startAnalytics(); // does nothing unless the operator set VITE_ANALYTICS_SRC

createRoot(/** @type {any} */ (document.getElementById('root'))).render(
  <StrictMode>
    <App />
  </StrictMode>
);
