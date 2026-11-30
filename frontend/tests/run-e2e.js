import {createServer} from 'vite';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createServer as createHttpServer} from 'node:http';
const servers=[];
const backend=createHttpServer((req,res)=>{res.setHeader('content-type','application/json');if(req.url==='/api/v1/proxy-check')res.end(JSON.stringify({via:'test-backend'}));else{res.statusCode=503;res.end(JSON.stringify({error:{code:'UNAVAILABLE',message:'服务暂不可用'}}));}});
try {
 await new Promise((resolve,reject)=>{backend.once('error',reject);backend.listen(5175,'127.0.0.1',resolve);});
 const server=await createServer({mode:'development',server:{host:'127.0.0.1',port:5173,strictPort:true,proxy:{'/api/v1':{target:'http://127.0.0.1:5175',changeOrigin:true}}}});servers.push(server);await server.listen();
 const cli=fileURLToPath(new URL('../node_modules/@playwright/test/cli.js',import.meta.url));
 const child=spawn(process.execPath,[cli,'test'],{stdio:'inherit',env:process.env});
 const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',value=>resolve(value ?? 1));});
 process.exitCode=code;
} finally {await Promise.all(servers.map(server=>server.close()));if(backend.listening)await new Promise(resolve=>backend.close(resolve));}
