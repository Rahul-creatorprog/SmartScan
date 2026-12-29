import React from 'react';
import { createRoot } from 'react-dom/client';
import '../desktop/panel.css';
import DesktopHub from './components/DesktopHub';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <DesktopHub />
  </React.StrictMode>
);
