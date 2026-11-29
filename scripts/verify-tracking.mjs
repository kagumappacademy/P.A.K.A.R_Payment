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
 {const {context,page,external,gtm}=await session([{name:'_ga',value:'GA1.1.111.222'},{name:'_ga_K31MPRQXC9',value:'GS1.1.x'},{name:'pakar_attr',value:'stale'},{name:'pakar-theme',value:'dark'}]);
  await page.goto(base+'/');await banner(page).waitFor();assert.equal(gtm.length,0);
  await banner(page).getByRole('button',{name:'Terima analitik'}).click();await page.waitForFunction(()=>window.__gtmStubLoads===1);
  assert.equal(gtm.length,1);assert.match(gtm[0],/id=GTM-K7Z8P5T6&gtm_auth=QAlocalAUTH01&gtm_preview=env-99&gtm_cookies_win=x$/);
  const layer=await dataLayer(page);
  assert.deepEqual(layer[0].slice(0,2),['consent','default']);assert.equal(layer[0][2].analytics_storage,'denied');assert.equal(layer[0][2].ad_storage,'denied');
  assert.deepEqual(layer[1],['consent','update',{analytics_storage:'granted'}]);
  assert.deepEqual(layer[2],['set',{send_page_view:false}],'global send_page_view:false must be queued before GTM starts');
  assert.equal(layer[3].pakar_tracking_env,'test');assert.equal(layer[3].page_location,base+'/');assert.equal(layer[4].event,'gtm.js');
  assert.ok(layer.findIndex(entry=>Array.isArray(entry)&&entry[0]==='set')<layer.findIndex(entry=>entry&&entry.event==='gtm.js'));
  assert.ok(!layer.some(entry=>Array.isArray(entry)&&entry[0]==='consent'&&entry[2]?.ad_storage==='granted'));
  ok('accept: GTM (Preview environment) requested once, after consent defaults (ads denied) and analytics grant');
  await page.getByRole('navigation',{name:'Navigasi utama'}).getByRole('link',{name:'Semak status'}).click();await page.waitForURL(/\/semak$/);await page.waitForTimeout(500);
  assert.equal(gtm.length,1);assert.equal(await page.evaluate(()=>window.__gtmStubLoads),1);ok('client-side navigation does not load GTM again');
  await page.reload();await page.waitForFunction(()=>window.__gtmStubLoads===1);assert.equal(gtm.length,2);assert.equal(await banner(page).count(),0);ok('returning visitor: saved consent loads GTM once per page load without the banner');
  const other=external.filter(url=>GOOGLE.test(url)&&!/googletagmanager\.com\/gtm\.js/.test(url));assert.equal(other.length,0);ok('no pixel or advertising requests');
  // Record dataLayer commands across the withdrawal reload, to prove consent is revoked before cookies are deleted.
  await page.evaluate(()=>{const dl=window.dataLayer,push=dl.push.bind(dl);dl.push=(...items)=>{for(const item of items){const entry=item&&typeof item==='object'&&'length' in item&&!Array.isArray(item)?Array.from(item):item;const log=JSON.parse(sessionStorage.getItem('qa-dl')||'[]');log.push({entry,cookies:document.cookie.split(';').map(c=>c.split('=')[0].trim()).filter(n=>n.startsWith('_ga'))});sessionStorage.setItem('qa-dl',JSON.stringify(log));}return push(...items);};});
  await page.getByRole('button',{name:'Tetapan kuki'}).click();await banner(page).getByText('Status semasa: analitik dibenarkan.').waitFor();
  await Promise.all([page.waitForEvent('load'),banner(page).getByRole('button',{name:'Tolak'}).click()]);await page.waitForTimeout(800);
  const names=(await context.cookies(base)).map(cookie=>cookie.name);assert.ok(!names.some(name=>name.startsWith('_ga')),names.join());assert.ok(names.includes('pakar-theme'));
  assert.match(await consentCookie(context),/^1\.0\./);assert.equal(gtm.length,2);assert.equal(await page.evaluate(()=>window.dataLayer),undefined);
  assert.ok(!names.includes('pakar_attr'));const withdrawalLog=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('qa-dl')||'[]'));
  const revoke=withdrawalLog.find(item=>Array.isArray(item.entry)&&item.entry[0]==='consent'&&item.entry[2]?.analytics_storage==='denied');
  assert.ok(revoke,'consent update denied must be pushed on withdrawal');assert.ok(revoke.cookies.length>0,'revocation happens before analytics cookies are deleted');
  ok('withdrawal: consent revoked in running tags first, then _ga and attribution cookies deleted, preferences kept, page reloaded without GTM');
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

 // ---- P2/P3: registration funnel, PII absence and attribution persistence (local QA database only) ----
 const person={name:'Nur Aisyah QA',email:'aisyah.qa@example.invalid',phone:'0123456789',school:'SMK Ujian Tempatan',guardian:'Penjaga Rahsia',guardianPhone:'0198765432'};
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const events=layer=>layer.filter(entry=>entry&&!Array.isArray(entry)&&typeof entry.event==='string'&&!entry.event.startsWith('gtm.')).map(entry=>entry.event);
 async function fillAndSubmit(page,email){
  await page.getByPlaceholder('Nama seperti dalam kad pengenalan').fill(person.name);await page.getByPlaceholder('nama@email.com').fill(email);
  await page.getByPlaceholder('012 345 6789').first().fill(person.phone);await page.getByPlaceholder('Umur peserta').fill('15');
  await page.getByPlaceholder('Contoh: SMK Taman Melawati').fill(person.school);await page.getByPlaceholder('Nama ibu / bapa / penjaga').fill(person.guardian);
  await page.getByPlaceholder('012 345 6789').nth(1).fill(person.guardianPhone);
  await page.getByRole('button',{name:/Seterusnya: pilih modul/}).click();
  await page.locator('.selection-module').first().waitFor();if(!await page.locator('select[id^="module-session-"]').count())await page.locator('.selection-module input[type=checkbox]:not([disabled])').first().check();
  const select=page.locator('select[id^="module-session-"]').first();await select.waitFor();await select.selectOption({index:1});
  await page.locator('.consent-label input').check();await page.getByRole('button',{name:/Simpan & teruskan pembayaran/}).click();
  await page.getByText('Pendaftaran anda telah disimpan.').waitFor();
  const reference=(await page.locator('.reference-box strong').textContent()).trim();
  await page.locator('.receipt-panel input[type=file]').setInputFiles({name:'resit.png',mimeType:'image/png',buffer:png});
  await page.locator('.receipt-panel input[type=checkbox]').check();await page.getByRole('button',{name:/Hantar resit untuk semakan/}).click();
  await page.getByText('Resit diterima. Terima kasih!').waitFor();return reference;
 }
 const lookup=async(page,reference,email)=>(await (await page.request.post(base+'/api/registrations/lookup',{data:{reference,email}})).json()).registration;
 {const {context,page,external,gtm}=await session([granted]);
  await page.goto(base+'/?utm_source=meta&utm_medium=paid_social&utm_campaign=pakar2026_broad_national&utm_content=poster01&fbclid=IwAR_TESTCLICK',{referer:'https://l.facebook.com/l.php?u=private'});
  await page.waitForFunction(()=>window.__gtmStubLoads===1);
  const boot=(await dataLayer(page)).find(entry=>entry&&entry.pakar_tracking_env);
  assert.equal(boot.page_location,base+'/?utm_source=meta&utm_medium=paid_social&utm_campaign=pakar2026_broad_national&utm_content=poster01');assert.equal(boot.page_referrer,'https://l.facebook.com');
  ok('GTM receives a sanitised page_location (UTM kept, fbclid removed) and origin-only referrer');
  const attr=JSON.parse(decodeURIComponent((await context.cookies(base)).find(cookie=>cookie.name==='pakar_attr').value));
  assert.equal(attr.first.source,'meta');assert.equal(attr.last.campaign,'pakar2026_broad_national');assert.equal(attr.first.has_fbclid,true);assert.equal(attr.first.referrer_host,'l.facebook.com');
  assert.ok(!JSON.stringify(attr).includes('IwAR'));ok('consented landing stores campaign labels in pakar_attr (no click-ID value)');
  await page.locator('#program').scrollIntoViewIfNeeded();await page.waitForFunction(()=>window.dataLayer.some(entry=>entry.event==='view_item_list'));
  await page.locator('.module-detail-button').first().click();await page.waitForFunction(()=>window.dataLayer.some(entry=>entry.event==='view_item'));
  await page.getByRole('link',{name:'Pilih modul ini'}).click();await page.waitForURL(/\/daftar\?/);
  await page.waitForFunction(()=>window.dataLayer.some(entry=>entry.event==='registration_started'));
  const reference=await fillAndSubmit(page,person.email);
  const layer=await dataLayer(page);const sequence=events(layer);
  assert.deepEqual(sequence,['pakar_page_view','view_item_list','view_item','select_item','pakar_page_view','registration_started','registration_step','begin_checkout','add_payment_info']);
  ok('funnel order: page_view → view_item_list → view_item → select_item → page_view → registration_started → registration_step → begin_checkout → add_payment_info');
  assert.ok(!sequence.includes('purchase'));ok('no purchase event on receipt submission');
  const checkout=layer.find(entry=>entry.event==='begin_checkout').ecommerce;assert.equal(checkout.currency,'MYR');assert.ok(checkout.value>0);assert.match(checkout.items[0].item_id,/^[a-z0-9-]+$/);assert.ok(['online','physical'].includes(checkout.items[0].item_category2));
  const text=JSON.stringify(layer);
  for(const needle of [person.name,person.email,person.phone,person.school,person.guardian,person.guardianPhone,reference,reference.replace('PKR-','RCT-'),'IwAR','private','resit.png','sesi='])assert.ok(!text.includes(needle),`dataLayer leaked ${needle}`);
  ok('dataLayer contains no participant/guardian PII, registration reference, receipt number, file name or click ID');
  assert.equal(gtm.length,1);assert.equal(external.filter(url=>GOOGLE.test(url)&&!/gtm\.js/.test(url)).length,0);ok('one GTM load for the whole funnel; no other third-party requests');
  const saved=await lookup(page,reference,person.email);
  assert.equal(saved.status,'pending');assert.equal(saved.attribution.consent,true);assert.equal(saved.attribution.channel,'meta');assert.equal(saved.attribution.paid,true);assert.equal(saved.attribution.last.content,'poster01');
  assert.ok(!JSON.stringify(saved.attribution).includes('IwAR'));ok('registration record stores classified attribution (meta, paid); receipt leaves status pending');
  await page.reload();await page.waitForFunction(()=>window.__gtmStubLoads===1);await page.waitForTimeout(400);
  const afterReload=events(await dataLayer(page));assert.deepEqual(afterReload,['pakar_page_view','registration_started']);ok('refresh: one page_view; no repeated checkout or receipt events');
  await context.close();}
 {const {context,page}=await session();
  await page.goto(base+'/?utm_source=tiktok&utm_medium=paid_social&utm_campaign=pakar2026_online_national&ttclid=TT_SECRET');
  await banner(page).waitFor();await page.getByRole('link',{name:'Daftar cuti sekolah'}).click();await page.waitForURL(/\/daftar/);
  assert.equal((await context.cookies(base)).some(cookie=>cookie.name==='pakar_attr'),false);
  await banner(page).getByRole('button',{name:'Terima analitik'}).click();await page.waitForFunction(()=>window.__gtmStubLoads===1);
  const attr=JSON.parse(decodeURIComponent((await context.cookies(base)).find(cookie=>cookie.name==='pakar_attr').value));
  assert.equal(attr.first.source,'tiktok');assert.equal(attr.first.landing_path,'/');assert.equal(attr.first.has_ttclid,true);assert.ok(!JSON.stringify(attr).includes('TT_SECRET'));
  ok('consent given later in the visit: nothing stored before consent, landing campaign stored after');
  const email='tiktok.qa@example.invalid';const reference=await fillAndSubmit(page,email);
  assert.equal((await lookup(page,reference,email)).attribution.channel,'tiktok');ok('TikTok attribution persisted to the registration');
  await context.close();}
 {const {context,page,external}=await session();
  await page.goto(base+'/daftar?track=menengah&utm_source=meta&utm_campaign=pakar2026_broad_national');await banner(page).getByRole('button',{name:'Tolak'}).click();
  const email='declined.qa@example.invalid';const reference=await fillAndSubmit(page,email);
  assert.equal(await page.evaluate(()=>window.dataLayer),undefined);assert.equal(external.filter(url=>GOOGLE.test(url)).length,0);
  assert.equal((await context.cookies(base)).some(cookie=>cookie.name==='pakar_attr'),false);
  assert.deepEqual((await lookup(page,reference,email)).attribution,{v:1,consent:false});
  ok('declined: registration works, no analytics, no attribution stored (recorded as no consent)');
  await context.close();}
 console.log(`\n${checks} tracking checks passed.`);
}finally{await browser.close();}
