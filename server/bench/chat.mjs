// 무거운 가짜 채팅방으로 서버 CPU·누르기 반응·전송량을 잰다. 리눅스 전용(/proc으로 CPU를 읽음).
// 실행: cd server && CHROME_BIN=... npm run bench   (비교: PARLOR_PAINT=1 npm run bench)
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { startMirror } from '../src/mirror-server.mjs';
const mode = process.env.PARLOR_PAINT ? '서버 화면 그림' : '서버 화면 안 그림(기본)';
const PAGE = `<!doctype html><meta charset=utf8><style>
body{margin:0;background:linear-gradient(135deg,#112,#326);color:#eee;font:16px sans-serif;height:100vh;overflow:hidden}
#chat{height:80vh;overflow:auto}.m{margin:12px;padding:16px;border-radius:16px;background:#ffffff18;backdrop-filter:blur(12px);box-shadow:0 8px 30px #0008}
.m img{width:200px;height:260px;object-fit:cover;filter:saturate(1.2)}
.glow{animation:g 2s infinite alternate}@keyframes g{from{box-shadow:0 0 4px #88f}to{box-shadow:0 0 40px #f8f}}
#bg{position:fixed;inset:0;z-index:-1;background:linear-gradient(90deg,#113,#525,#113);background-size:300%;animation:b 8s linear infinite}@keyframes b{to{background-position:300% 0}}
</style><div id=bg></div><div id=chat></div><button id=b>0</button><script>
const chat=document.getElementById('chat');let h='';for(let i=0;i<60;i++)h+='<div class="m '+(i%10?'':'glow')+'"><img src="/i'+(i%8)+'.svg">'+('<p>'+'가나다라 마바사 '.repeat(30)+'</p>').repeat(6)+'</div>';
chat.innerHTML=h;chat.scrollTop=1e9;let n=0;b.onclick=()=>{b.textContent=++n};
window.stream=(tokens,ms)=>new Promise(r=>{const m=document.createElement('div');m.className='m';chat.append(m);let s='',k=0;const t=setInterval(()=>{s+='토큰'+k+' ';if(k%20==19)s+='\\n';m.innerHTML=s.split('\\n').map(x=>'<p>'+x.split(' ').map(w=>'<span>'+w+'</span>').join(' ')+'</p>').join('');chat.scrollTop=1e9;if(++k>=tokens){clearInterval(t);r()}},ms)})
</script>`;
const app = http.createServer((q, s) => { if (/svg/.test(q.url)) { s.setHeader('content-type','image/svg+xml'); s.end('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><defs><linearGradient id="a"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><rect width="1200" height="1600" fill="url(#a)"/></svg>'); } else if (q.url==='/api/login'||q.url==='/api/crypto'){s.statusCode=q.url==='/api/login'?400:404;s.end('{"error":"Password not set"}')} else { s.setHeader('content-type','text/html'); s.end(PAGE);} }).listen(0);
await new Promise(r => app.on('listening', r));
const m = await startMirror({ target: `http://127.0.0.1:${app.address().port}/`, port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${m.port}/__parlor/`;
const lr = await fetch(base + 'login', { method: 'POST', body: '{"password":""}' });
const cookie = lr.headers.get('set-cookie').split(';')[0];
await new Promise(r => setTimeout(r, 1500));
let bytes = 0, waiters = [], buf='';
const st = await fetch(base + 'stream', { headers: { cookie } });
(async()=>{ try{ const d=new TextDecoder(); for await (const c of st.body) { bytes += c.length; buf=(buf+d.decode(c,{stream:true})).slice(-3000); waiters=waiters.filter(w=>!(buf.includes(w.t)&&(w.r(),true))); } }catch{} })();
await new Promise(r => setTimeout(r, 2500));
const cpu = () => { // 자식 프로세스 전체 CPU(초)
  const P = {}; for (const p of readdirSync('/proc')) if (/^\d+$/.test(p)) try { const s = readFileSync(`/proc/${p}/stat`,'utf8'); const f = s.slice(s.lastIndexOf(')')+2).split(' '); P[p]={pp:f[1],t:(+f[11]+ +f[12])/100}; } catch {}
  let tot=0; for (const p in P){ let q=p; while(P[q]&&q!=process.pid) q=P[q].pp; if(q==process.pid&&p!=process.pid) tot+=P[p].t;} return tot; };
const idle = async s => { const a=cpu(), t=Date.now(); await new Promise(r=>setTimeout(r,s*1000)); return ((cpu()-a)/((Date.now()-t)/1000)*100).toFixed(0)+'%'; };
const out = { mode, '가만히 CPU(100=코어1개)': await idle(5) };
const snap = await m.evaluate('(()=>{let i=__parlor.idOf(document.getElementById("b"));return i})()');
const click = async () => { const t=performance.now(); const n = +(await m.evaluate('b.textContent'))+1; const t0=performance.now(); const seen=new Promise(r=>waiters.push({t:`"v":"${n}"`,r})); const seen2=new Promise(r=>waiters.push({t:`"v":"${n}"}`,r})); await Promise.all([fetch(base+'event',{method:'POST',headers:{cookie,'x-parlor-sid':m.sid},body:JSON.stringify({f:'top',type:'click',i:snap,fx:.5,fy:.5})}), Promise.race([seen,seen2,new Promise(r=>setTimeout(r,8000))])]); return performance.now()-t0; };
const med = a => a.sort((x,y)=>x-y)[a.length>>1].toFixed(0)+'ms (최대 '+a.at(-1).toFixed(0)+')';
let L=[]; for(let i=0;i<15;i++) L.push(await click()); out['누르기 반응']=med(L);
const b0=bytes,c0=cpu(),t0=Date.now(); const sp=m.evaluate('stream(300,30)'); L=[]; for(let i=0;i<12;i++){ await new Promise(r=>setTimeout(r,400)); L.push(await click()); } await sp;
out['응답 300토막 걸린 시간']=((Date.now()-t0)/1000).toFixed(1)+'초'; out['스트리밍 CPU']=((cpu()-c0)/((Date.now()-t0)/1000)*100).toFixed(0)+'%'; out['스트리밍 중 누르기']=med(L); out['스트리밍 전송량']=((bytes-b0)/1024).toFixed(0)+'KB';
console.log(JSON.stringify(out,null,1)); await m.close(); app.close(); process.exit(0);
