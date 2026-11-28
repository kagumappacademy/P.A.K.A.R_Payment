import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gtmScriptUrl,isAnalyticsCookie,isExcludedPath,parseConsent,readCookie,serializeConsent,trackingConfig,trackingEligible,TRACKING_OFF,CONSENT_DEFAULTS} from '../lib/consent.ts';

const query='gtm_auth=AbCdEf123456&gtm_preview=env-7&gtm_cookies_win=x';
const live={PAKAR_TRACKING_MODE:'live',PAKAR_GTM_ID:'GTM-K7Z8P5T6',VERCEL_ENV:'production'};
const preview={PAKAR_TRACKING_MODE:'test',PAKAR_GTM_ID:'GTM-K7Z8P5T6',PAKAR_GTM_ENV_QUERY:query,VERCEL_ENV:'preview'};
const page={pathname:'/',search:'',hostname:'pakar-kagum.vercel.app',framed:false,staffBrowser:false};

test('tracking is off unless explicitly configured',()=>{
 assert.deepEqual(trackingConfig({}),TRACKING_OFF);
 assert.deepEqual(trackingConfig({PAKAR_TRACKING_MODE:'off',PAKAR_GTM_ID:'GTM-K7Z8P5T6'}),TRACKING_OFF);
 assert.deepEqual(trackingConfig({...live,PAKAR_GTM_ID:'GTM-<script>'}),TRACKING_OFF);
});
test('live mode is honoured only on Vercel production without a GTM environment',()=>{
 assert.equal(trackingConfig(live).mode,'live');
 assert.equal(trackingConfig({...live,VERCEL_ENV:'preview'}).mode,'off');
 assert.equal(trackingConfig({...live,VERCEL_ENV:undefined}).mode,'off');
 assert.equal(trackingConfig({...live,PAKAR_GTM_ENV_QUERY:query}).mode,'off');
});
test('test mode requires a GTM environment and is never allowed on production',()=>{
 assert.equal(trackingConfig(preview).mode,'test');
 assert.equal(trackingConfig({...preview,PAKAR_GTM_ENV_QUERY:''}).mode,'off');
 assert.equal(trackingConfig({...preview,PAKAR_GTM_ENV_QUERY:'gtm_auth=x&evil=1'}).mode,'off');
 assert.equal(trackingConfig({...preview,VERCEL_ENV:'production'}).mode,'off');
});
test('GTM URL uses the container and, for tests, the GTM environment',()=>{
 assert.equal(gtmScriptUrl(trackingConfig(live)),'https://www.googletagmanager.com/gtm.js?id=GTM-K7Z8P5T6');
 assert.equal(gtmScriptUrl(trackingConfig(preview)),`https://www.googletagmanager.com/gtm.js?id=GTM-K7Z8P5T6&${query}`);
});
test('consent cookie round-trips and rejects unknown versions or formats',()=>{
 assert.deepEqual(parseConsent(serializeConsent(true,new Date('2026-11-28T10:00:00Z'))),{version:1,analytics:true,decidedAt:'2026-11-28'});
 assert.equal(parseConsent(serializeConsent(false))?.analytics,false);
 for(const bad of [null,'','2.1.2026-11-28','1.2.2026-11-28','yes','1.1.2026-11-28;x'])assert.equal(parseConsent(bad),null);
 assert.equal(readCookie('a=1; pakar-consent=1.1.2026-11-28; b=2','pakar-consent'),'1.1.2026-11-28');
 assert.equal(readCookie('xpakar-consent=1','pakar-consent'),null);
});
test('staff, finance, admin, API, editor, framed and staff-browser contexts are excluded',()=>{
 const config=trackingConfig(live);
 assert.equal(trackingEligible(config,page),true);
 for(const pathname of ['/admin','/admin/preview','/finance','/staff/registrations','/api/config'])assert.equal(trackingEligible(config,{...page,pathname}),false,pathname);
 assert.equal(isExcludedPath('/administrasi'),false);
 assert.equal(trackingEligible(config,{...page,pathname:'/daftar'}),true);
 assert.equal(trackingEligible(config,{...page,search:'?pakar-editor=1'}),false);
 assert.equal(trackingEligible(config,{...page,framed:true}),false);
 assert.equal(trackingEligible(config,{...page,staffBrowser:true}),false);
 assert.equal(trackingEligible(config,{...page,hostname:'pakar-git-branch.vercel.app'}),false,'live only on the production host');
 assert.equal(trackingEligible(TRACKING_OFF,page),false);
});
test('advertising consent stays denied by default',()=>{
 for(const key of ['analytics_storage','ad_storage','ad_user_data','ad_personalization'] as const)assert.equal(CONSENT_DEFAULTS[key],'denied');
});
test('withdrawal removes analytics and attribution cookies only',()=>{
 for(const name of ['_ga','_ga_K31MPRQXC9','_gid','_gat_UA','pakar_attr'])assert.equal(isAnalyticsCookie(name),true,name);
 for(const name of ['pakar-consent','pakar-theme','pakar-language','pakar_admin'])assert.equal(isAnalyticsCookie(name),false,name);
});
