import React from 'react';
import { createRoot } from 'react-dom/client';
import '../mobile/scanner.css';
import MobileScanner from './components/MobileScanner';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <MobileScanner />
  </React.StrictMode>
);
