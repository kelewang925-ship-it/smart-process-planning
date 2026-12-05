import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import './style.css';
import AppRoutes from './navigation/AppRoutes';

createRoot(document.getElementById('root')).render(
  <ConfigProvider form={{ validateMessages: zhCN.Form.defaultValidateMessages }} theme={{
    token: { colorPrimary: '#1677ff', borderRadius: 6, colorBgLayout: '#f3f6f9', colorText: '#17253a' },
    components: { Layout: { headerHeight: 56 }, Menu: { itemHeight: 38 } },
  }}>
    <App><BrowserRouter><AppRoutes /></BrowserRouter></App>
  </ConfigProvider>,
);
