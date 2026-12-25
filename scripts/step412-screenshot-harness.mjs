import { chromium } from "playwright";
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const DIST = process.argv[2], OUT = process.argv[3];
const types={".html":"text/html",".png":"image/png",".svg":"image/svg+xml",".js":"text/javascript",".css":"text/css",".webmanifest":"application/manifest+json"};
const srv=http.createServer((req,res)=>{let p=decodeURIComponent(req.url.split("?")[0]); if(p==="/")p="/index.html";
  const f=path.join(DIST,p); if(!f.startsWith(DIST)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){res.writeHead(404);return res.end("nf");}
  res.writeHead(200,{"content-type":types[path.extname(f)]||"application/octet-stream"}); fs.createReadStream(f).pipe(res);});
await new Promise(r=>srv.listen(0,"127.0.0.1",r)); const port=srv.address().port;
// Step412 QA harness: serve dist/ locally, screenshot social.html
// desktop+mobile, report broken images / OG meta. Uses the cached
// Playwright chromium when the pinned headless shell is absent.
// Run: node scripts/step412-screenshot-harness.mjs <dist> <outdir>
const exe = process.env.PW_CHROMIUM ||
  `${process.env.HOME}/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`;
const browser=await chromium.launch(
  fs.existsSync(exe) ? { executablePath: exe } : {}); const page=await browser.newPage({viewport:{width:1280,height:900}});
const bad=[]; page.on("response",r=>{if(r.status()>=400)bad.push(r.status()+" "+r.url())});
await page.goto(`http://127.0.0.1:${port}/social.html`,{waitUntil:"networkidle"});
await page.screenshot({path:`${OUT}/social-desktop.png`});
await page.setViewportSize({width:390,height:844}); await page.reload({waitUntil:"networkidle"});
await page.screenshot({path:`${OUT}/social-mobile.png`});
const meta=await page.evaluate(()=>[...document.querySelectorAll('meta[property^="og:"],meta[name^="twitter:"]')].map(m=>m.getAttribute("property")||m.getAttribute("name")));
const imgs=await page.evaluate(()=>[...document.images].map(i=>({src:i.getAttribute("src"),ok:i.complete&&i.naturalWidth>0})));
await page.goto(`http://127.0.0.1:${port}/`,{waitUntil:"domcontentloaded"});
const og=await page.evaluate(()=>document.querySelector('meta[property="og:image"]')?.content);
console.log(JSON.stringify({bad,metaCount:meta.length,imgs,og},null,1));
await browser.close(); srv.close();
