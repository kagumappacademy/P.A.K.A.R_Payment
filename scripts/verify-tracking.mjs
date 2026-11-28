// Local browser verification for consent-gated tracking (P1).
// Runs against a local server only, backed by an isolated local database. Requires Playwright
// to be available in the environment (it is not a project dependency).
// Start the server with PAKAR_TRACKING_MODE=test, PAKAR_GTM_ID and PAKAR_GTM_ENV_QUERY set, then:
//   TEST_BASE_URL=http://127.0.0.1:3100 node scripts/verify-tracking.mjs
// External requests are never sent: Google Tag Manager is answered by a local stub and all
// other third-party requests are aborted and counted.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const base=process.env.TEST_BASE_URL||'http://127.0.0.1:3000';
if(!['127.0.0.1','localhost'].includes(new URL(base).hostname))throw new Error('This verification runs on localhost only.');
let chromium;try{({chromium}=createRequire(import.meta.url)('playwright'));}catch{throw new Error('Playwright is required for this check (a global install works with NODE_PATH=$(npm root -g)).');}
const GOOGLE=/(googletagmanager|google-analytics|analytics\.google|doubleclick|googleadservices|google\.com\/ccm|facebook|fbcdn|tiktok|byteoversea)/i;
const browser=await chromium.launch();let checks=0;const ok=(label)=>{checks++;console.log('✓',label);};
async function session(cookies=[]){
 const context=await browser.newContext();const external=[];const gtm=[];
 if(cookies.length)await context.addCookies(cookies.map(cookie=>({url:base,...cookie})));
 await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(base))return route.continue();external.push(url);if(/googletagmanager\.com\/gtm\.js/.test(url)){gtm.push(url);return route.fulfill({contentType:'application/javascript',body:'window.__gtmStubLoads=(window.__gtmStubLoads||0)+1;'});}return route.abort();});
 const page=await context.newPage();return {context,page,external,gtm};
}
const dataLayer=page=>page.evaluate(()=>JSON.parse(JSON.stringify((window.dataLayer||[]).map(entry=>entry&&typeof entry==='object'&&'length' in entry&&!Array.isArray(entry)?Array.from(entry):entry))));
const consentCookie=async context=>(await context.cookies(base)).find(cookie=>cookie.name==='pakar-consent')?.value;
const banner=page=>page.getByRole('dialog',{name:'Kuki & analitik'});
try{
 {const {context,page,external}=await session();
  await page.goto(base+'/');await banner(page).waitFor();await page.waitForTimeout(800);
  assert.equal(external.filter(url=>GOOGLE.test(url)).length,0);assert.equal(await page.evaluate(()=>window.dataLayer),undefined);ok('first visit: banner shown, zero analytics requests, no dataLayer');
  await page.goto(base+'/daftar?track=menengah');await page.waitForTimeout(500);assert.equal(external.filter(url=>GOOGLE.test(url)).length,0);ok('no consent: registration page sends no analytics requests');
  await banner(page).getByRole('button',{name:'Tolak'}).click();await banner(page).waitFor({state:'detached'});
  assert.match(await consentCookie(context),/^1\.0\./);await page.reload();await page.waitForTimeout(800);
  assert.equal(await banner(page).count(),0);assert.equal(external.filter(url=>GOOGLE.test(url)).length,0);ok('reject: stored, banner hidden after refresh, still zero analytics requests');
  await context.close();}
 {const {context,page,external,gtm}=await session([{name:'_ga',value:'GA1.1.111.222'},{name:'_ga_K31MPRQXC9',value:'GS1.1.x'},{name:'pakar-theme',value:'dark'}]);
  await page.goto(base+'/');await banner(page).waitFor();assert.equal(gtm.length,0);
  await banner(page).getByRole('button',{name:'Terima analitik'}).click();await page.waitForFunction(()=>window.__gtmStubLoads===1);
  assert.equal(gtm.length,1);assert.match(gtm[0],/id=GTM-K7Z8P5T6&gtm_auth=QAlocalAUTH01&gtm_preview=env-99&gtm_cookies_win=x$/);
  const layer=await dataLayer(page);
  assert.deepEqual(layer[0].slice(0,2),['consent','default']);assert.equal(layer[0][2].analytics_storage,'denied');assert.equal(layer[0][2].ad_storage,'denied');
  assert.deepEqual(layer[1],['consent','update',{analytics_storage:'granted'}]);
  assert.deepEqual(layer[2],{pakar_tracking_env:'test'});assert.equal(layer[3].event,'gtm.js');
  assert.ok(!layer.some(entry=>Array.isArray(entry)&&entry[0]==='consent'&&entry[2]?.ad_storage==='granted'));
  ok('accept: GTM (Preview environment) requested once, after consent defaults (ads denied) and analytics grant');
  await page.getByRole('navigation',{name:'Navigasi utama'}).getByRole('link',{name:'Semak status'}).click();await page.waitForURL(/\/semak$/);await page.waitForTimeout(500);
  assert.equal(gtm.length,1);assert.equal(await page.evaluate(()=>window.__gtmStubLoads),1);ok('client-side navigation does not load GTM again');
  await page.reload();await page.waitForFunction(()=>window.__gtmStubLoads===1);assert.equal(gtm.length,2);assert.equal(await banner(page).count(),0);ok('returning visitor: saved consent loads GTM once per page load without the banner');
  const other=external.filter(url=>GOOGLE.test(url)&&!/googletagmanager\.com\/gtm\.js/.test(url));assert.equal(other.length,0);ok('no pixel or advertising requests');
  await page.getByRole('button',{name:'Tetapan kuki'}).click();await banner(page).getByText('Status semasa: analitik dibenarkan.').waitFor();
  await Promise.all([page.waitForEvent('load'),banner(page).getByRole('button',{name:'Tolak'}).click()]);await page.waitForTimeout(800);
  const names=(await context.cookies(base)).map(cookie=>cookie.name);assert.ok(!names.some(name=>name.startsWith('_ga')),names.join());assert.ok(names.includes('pakar-theme'));
  assert.match(await consentCookie(context),/^1\.0\./);assert.equal(gtm.length,2);assert.equal(await page.evaluate(()=>window.dataLayer),undefined);
  ok('withdrawal: _ga cookies deleted, preferences kept, page reloaded without GTM');
  await context.close();}
 const granted={name:'pakar-consent',value:'1.1.2026-11-28'};
 for(const [label,path,cookies] of [['admin page','/admin',[granted]],['finance redirect','/finance',[granted]],['staff page','/staff/registrations',[granted]],['visual editor preview','/?pakar-editor=1',[granted]],['staff browser on a public page','/',[granted,{name:'pakar_admin',value:'presence-only'}]]]){
  const {context,page,gtm}=await session(cookies);await page.goto(base+path);await page.waitForTimeout(800);
  assert.equal(gtm.length,0,label);assert.equal(await banner(page).count(),0,label);ok(`excluded: ${label}`);await context.close();}
 {const {context,page,gtm}=await session([granted]);
  await page.setContent(`<iframe src="${base}/"></iframe>`);await page.waitForTimeout(1500);assert.equal(gtm.length,0);ok('excluded: page inside an iframe');await context.close();}
 {const {context,page}=await session();await page.setViewportSize({width:375,height:740});await page.goto(base+'/');await banner(page).waitFor();
  const box=await banner(page).boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=375);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=375),true);
  await page.getByRole('button',{name:'ENG'}).click();await page.getByRole('dialog',{name:'Cookies & analytics'}).getByRole('button',{name:'Accept analytics'}).waitFor();
  ok('mobile 375px: banner fits without horizontal scroll; English translation works');await context.close();}
 console.log(`\n${checks} tracking checks passed.`);
}finally{await browser.close();}
