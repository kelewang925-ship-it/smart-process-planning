import {describe,expect,it} from 'vitest';
import {resolveRoute,canAccess,firstAccessible,routes} from './routes';
describe('route access',()=>{
 it('resolves detail routes and preserves parent navigation',()=>{expect(resolveRoute('/tasks/abc').title).toBe('工艺编制工作台');expect(resolveRoute('/workflows/w/versions/v').menuKey).toBe('/workflows');});
 it('denies missing identity and grants only the declared operation',()=>{const route=resolveRoute('/knowledge-reviews');expect(canAccess(route,null)).toBe(false);expect(canAccess(route,{allowedActions:['task.read']})).toBe(false);expect(canAccess(route,{allowedActions:['knowledge.review']})).toBe(true);});
 it('does not grant an unknown path',()=>{expect(resolveRoute('/unknown')).toBeNull();});
 it('routes home to first authorized visible entry or none',()=>{expect(firstAccessible({allowedActions:['task.read']})?.path).toBe('/tasks');expect(firstAccessible({allowedActions:['knowledge.review']})?.path).toBe('/knowledge-reviews');expect(firstAccessible({allowedActions:[]})).toBeNull();});
 it('keeps detail routes out of the menu',()=>{expect(routes.find(r=>r.path==='/tasks/:taskId').hidden).toBe(true);});
});
