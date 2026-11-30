import {afterEach,expect,it,vi} from 'vitest';
import {request} from './client';
afterEach(()=>vi.unstubAllGlobals());
it('surfaces server error and request id',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,json:async()=>({error:{message:'拒绝'},requestId:'abc'})}));await expect(request('/demo/writes')).rejects.toThrow('拒绝（请求号 abc）');});
it('reports network failure',async()=>{vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new Error()));await expect(request('/auth/me')).rejects.toThrow('无法连接服务');});
