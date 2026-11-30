import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import 'antd/dist/reset.css';
import './style.css';
import AppRoutes from './navigation/AppRoutes';

createRoot(document.getElementById('root')).render(
  <ConfigProvider theme={{ token: { colorPrimary: '#1677ff', borderRadius: 6 } }}>
    <BrowserRouter><AppRoutes /></BrowserRouter>
  </ConfigProvider>,
);
