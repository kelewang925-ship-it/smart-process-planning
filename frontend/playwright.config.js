import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./tests/e2e',timeout:60000,expect:{timeout:15000},use:{baseURL:process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173',...(process.env.PLAYWRIGHT_CHROME_PATH?{launchOptions:{executablePath:process.env.PLAYWRIGHT_CHROME_PATH}}:{})}});
