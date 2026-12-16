import React from 'react';
import ReactDOM from 'react-dom/client';
// Importing `runtime-config` for its side-effect: it validates
// `window.__ANNUMICA_CONFIG__` at boot and throws an explicit error if the
// configuration is missing or invalid. Doing this BEFORE any other module
// is loaded guarantees a fast, deterministic failure mode.
import './auth/runtime-config';
import App from './App';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
