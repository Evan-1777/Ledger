import React from 'react';
import ReactDOM from 'react-dom/client';
import './styles/tokens.css';
import './styles/primitives.css';
import './index.css';
import App from './App';
import { applyMyGoPlatformDataset } from './native/mygo';

applyMyGoPlatformDataset();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
