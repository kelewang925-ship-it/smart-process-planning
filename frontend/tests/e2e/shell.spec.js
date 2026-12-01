import {test,expect} from '@playwright/test';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

test('routes and role switching follow API authorization',async({page})=>{
 await page.route('**/api/v1/auth/me',route=>{const role=route.request().headers()['x-demo-role'];return route.fulfill({json:{person:{name:role==='planner'?'模拟工艺员':'模拟维护人员'},accessScope:'测试范围',allowedActions:role==='planner'?['task.read']:['workflow.edit','knowledge.review','rule.read','rule.write']}});});
 await page.route('**/api/v1/tasks',route=>route.fulfill({json:[{id:'sample'}]}));
 await page.goto('/tasks');await expect(page.getByRole('link',{name:'智能工艺任务',exact:true})).toBeVisible();await page.getByRole('link',{name:'工艺编制工作台',exact:true}).click();await expect(page).toHaveURL(/\/tasks\/sample$/);
 await expect(page.getByRole('heading',{name:'工艺编制工作台'})).toBeVisible();await expect(page.locator('.ant-menu-item-selected')).toContainText('工艺编制工作台');await page.reload();await expect(page.getByText('测试范围')).toBeVisible();
 await page.goto('/knowledge-reviews');await expect(page.getByText('无权访问此页面')).toBeVisible();
 await page.locator('.ant-select').click();await page.locator('.ant-select-item-option[title="模拟维护人员"]').click();await expect(page.getByText('测试范围')).toBeVisible();await expect(page.getByText('无权访问此页面')).toHaveCount(0);
 await page.reload();await expect(page.getByText('测试范围')).toBeVisible();await page.getByRole('menuitem',{name:'规则库'}).click();await expect(page).toHaveURL(/\/rules$/);
 await page.goto('/workflows/w/versions/v');await expect(page.getByRole('heading',{name:'工作流编排'})).toBeVisible();await expect(page.locator('.ant-menu-item-selected')).toContainText('工作流管理');await page.getByRole('link',{name:'规则库'}).click();await page.goBack();await expect(page.getByRole('heading',{name:'工作流编排'})).toBeVisible();await page.goForward();await expect(page).toHaveURL(/\/rules$/);await page.goto('/tasks/sample');await expect(page.getByText('无权访问此页面')).toBeVisible();
});
test('home fallback, empty access and unknown URL are distinct',async({page})=>{
 let actions=['knowledge.review'];await page.route('**/api/v1/auth/me',route=>route.fulfill({json:{person:{name:'测试'},accessScope:'测试范围',allowedActions:actions}}));
 await page.goto('/');await expect(page).toHaveURL(/\/knowledge-reviews$/);await page.goto('/unknown');await expect(page.getByText('页面不存在').last()).toBeVisible();
 actions=[];await page.goto('/');await expect(page.getByText('暂无可访问入口')).toBeVisible();
});
test('desktop collapsed sidebar persists and narrow drawer can close',async({page})=>{
 await page.route('**/api/v1/auth/me',route=>route.fulfill({json:{person:{name:'测试'},accessScope:'测试范围',allowedActions:['task.read']}}));
 await page.goto('/tasks');await page.getByRole('button',{name:'折叠菜单'}).click();await expect(page.getByRole('button',{name:'展开菜单'})).toBeVisible();await page.reload();await expect(page.getByRole('button',{name:'展开菜单'})).toBeVisible();await expect(page.getByRole('menuitem',{name:'智能工艺任务'})).toBeVisible();
 await page.setViewportSize({width:600,height:800});await page.getByRole('button',{name:'打开菜单'}).click();await expect(page.getByRole('dialog',{name:'系统导航'})).toBeVisible();await page.getByRole('button',{name:'Close'}).click();await expect(page.getByRole('dialog',{name:'系统导航'})).toBeHidden();
});
test('403 errors show reason and request id',async({page})=>{
 let attempts=0;await page.route('**/api/v1/auth/me',route=>{attempts++;return attempts===1?route.fulfill({status:403,json:{error:{code:'FORBIDDEN',message:'服务端拒绝'},requestId:'e2e-403'}}):route.fulfill({json:{person:{name:'测试'},accessScope:'测试范围',allowedActions:['task.read']}});});
 await page.goto('/tasks');await expect(page.getByText(/服务端拒绝.*e2e-403/)).toBeVisible();await page.getByRole('button',{name:/重\s*试/}).click();await expect(page.getByText('测试范围')).toBeVisible();
});
test('unavailable backend does not trigger a fallback and proxy forwards requests',async({page,request})=>{
 const result=await request.get('/api/v1/proxy-check');expect(result.status()).toBe(200);expect((await result.json()).via).toBe('test-backend');
 await page.goto('/tasks');await expect(page.getByText(/服务暂不可用|无法连接服务/).first()).toBeVisible();await expect(page.getByText('测试范围')).toHaveCount(0);
});
test('offline prototype operates without network',async({page})=>{
 const requests=[];page.on('request',request=>{if(/^https?:/.test(request.url()))requests.push(request.url());});
 await page.goto(pathToFileURL(resolve('../demo/智能工艺系统页面原型.html')).href);await expect(page.getByLabel('演示角色')).toBeVisible();
 await page.getByLabel('演示角色').selectOption('maintainer');await page.getByRole('button',{name:/知识审核/}).click();await expect(page.getByText('审核权限已启用')).toBeVisible();expect(requests).toEqual([]);
});
test('offline authorization and error examples require no server',async({page})=>{
 const requests=[];page.on('request',request=>{if(/^https?:/.test(request.url()))requests.push(request.url());});
 await page.goto(pathToFileURL(resolve('../demo/DEV-01权限与错误演示.html')).href);await page.getByRole('button',{name:'模拟写入'}).click();await expect(page.getByText(/403 FORBIDDEN/)).toBeVisible();
 await page.getByLabel('演示角色').selectOption('maintainer');await page.getByRole('button',{name:'模拟写入'}).click();await expect(page.getByText(/写入成功/)).toBeVisible();await page.getByRole('button',{name:'模拟连接失败'}).click();await expect(page.getByText(/无法连接服务/)).toBeVisible();expect(requests).toEqual([]);
});
