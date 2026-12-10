import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import 'katex/dist/katex.min.css';
import './index.css';
import { createBrowserContainer } from './infrastructure/di/browser-container.ts';

const rootElement = document.getElementById('root');

if (rootElement === null) {
  throw new Error("Root element '#root' was not found in the document.");
}

const browserDependencies = createBrowserContainer();

createRoot(rootElement).render(
  <StrictMode>
    <App dependencies={browserDependencies} />
  </StrictMode>,
);
