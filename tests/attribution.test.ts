import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {attributionRetainUntil,classifyTouch,decodeAttribution,encodeAttribution,isDirect,mergeTouch,registrationAttributionSchema,touchFromLanding,type Touch} from '../lib/attribution.ts';
import {registrationSchema} from '../lib/validation.ts';
const now=new Date('2026-11-28T08:00:00Z');
const meta=touchFromLanding('https://pakar-kagum.vercel.app/?utm_source=Meta&utm_medium=Paid_Social&utm_campaign=pakar2026_broad_national&utm_content=poster01&fbclid=IwAR_secret_click_id&email=x%40y.com','https://l.facebook.com/l.php?u=https%3A%2F%2Fpakar',now)!;
test('landing capture keeps campaign labels, click-ID presence and referrer hostname only',()=>{
 assert.deepEqual(meta,{landing_path:'/',has_fbclid:true,has_ttclid:false,captured_at:'2026-11-28',source:'meta',medium:'paid_social',campaign:'pakar2026_broad_national',content:'poster01',referrer_host:'l.facebook.com'});
 assert.ok(!JSON.stringify(meta).includes('IwAR'),'click-ID value never stored');
 assert.ok(!JSON.stringify(meta).includes('x@y'),'other query values never stored');
});
test('invalid UTM values and internal referrers are ignored',()=>{
 const t=touchFromLanding('https://pakar-kagum.vercel.app/daftar?utm_source=%3Cscript%3E&utm_campaign='+'a'.repeat(101),'https://pakar-kagum.vercel.app/',now)!;
 assert.equal(t.source,undefined);assert.equal(t.campaign,undefined);assert.equal(t.referrer_host,undefined);assert.equal(isDirect(t),true);
});
test('first touch is kept and last non-direct touch wins',()=>{
 const direct=touchFromLanding('https://pakar-kagum.vercel.app/','',now)!;
 const tiktok=touchFromLanding('https://pakar-kagum.vercel.app/?utm_source=tiktok&utm_medium=paid_social&utm_campaign=pakar2026_online_national','',now)!;
 let stored=mergeTouch(null,meta);stored=mergeTouch(stored,direct);assert.equal(stored.last.source,'meta','direct visit does not overwrite');
 stored=mergeTouch(stored,tiktok);assert.equal(stored.first.source,'meta');assert.equal(stored.last.source,'tiktok');
 assert.deepEqual(decodeAttribution(encodeAttribution(stored)),stored);
 assert.equal(decodeAttribution('%7Bbad'),null);assert.equal(decodeAttribution(encodeURIComponent(JSON.stringify({...stored,email:'x@y.com'}))),null,'unknown keys rejected');
});
test('channel classification for Meta, TikTok, Google, other, referral and direct',()=>{
 const base:Touch={landing_path:'/',has_fbclid:false,has_ttclid:false,captured_at:'2026-11-28'};
 assert.deepEqual(classifyTouch(meta),{channel:'meta',paid:true});
 assert.deepEqual(classifyTouch({...base,has_fbclid:true}),{channel:'meta',paid:true},'untagged Meta ad click');
 assert.deepEqual(classifyTouch({...base,referrer_host:'m.facebook.com'}),{channel:'meta',paid:false},'organic Meta');
 assert.deepEqual(classifyTouch({...base,source:'tiktok',medium:'paid_social'}),{channel:'tiktok',paid:true});
 assert.deepEqual(classifyTouch({...base,referrer_host:'www.tiktok.com'}),{channel:'tiktok',paid:false});
 assert.deepEqual(classifyTouch({...base,referrer_host:'www.google.com.my'}),{channel:'google',paid:false});
 assert.deepEqual(classifyTouch({...base,source:'whatsapp_group'}),{channel:'other_campaign',paid:false});
 assert.deepEqual(classifyTouch({...base,referrer_host:'example.edu.my'}),{channel:'referral',paid:false});
 assert.deepEqual(classifyTouch(base),{channel:'direct',paid:false});
});
const registration={fullName:'Peserta Ujian',email:'peserta@example.com',phone:'0123456789',institution:'Sekolah Ujian',age:16,guardianName:'Penjaga Ujian',guardianPhone:'0198765432',track:'menengah',moduleIds:['ai-game-builder'],consent:true,idempotencyKey:randomUUID(),expectedTotal:39};
test('registration stores classified attribution when consent was given',()=>{
 const parsed=registrationSchema.parse({...registration,attribution:{consent:true,...mergeTouch(null,meta)}});
 assert.equal(parsed.attribution?.consent,true);
 assert.ok(parsed.attribution?.consent&&parsed.attribution.channel==='meta'&&parsed.attribution.paid===true&&parsed.attribution.first_channel==='meta');
});
test('registration records a refusal marker or nothing, and never fails on bad attribution',()=>{
 assert.deepEqual(registrationSchema.parse({...registration,attribution:{v:1,consent:false}}).attribution,{v:1,consent:false});
 assert.equal(registrationSchema.parse(registration).attribution,undefined);
 for(const bad of ['x',{v:1,consent:true},{v:1,consent:false,email:'a@b.com'},{consent:true,...mergeTouch(null,meta),fbclid:'IwAR'}]){
  const result=registrationSchema.safeParse({...registration,attribution:bad});
  assert.equal(result.success,true);assert.equal(result.data?.attribution,undefined);
 }
});
test('registration without attribution is unchanged (existing behaviour)',()=>{
 const parsed=registrationSchema.parse(registration);assert.equal('attribution' in parsed&&parsed.attribution!==undefined,false);
 assert.equal(registrationSchema.safeParse({...registration,consent:false}).success,false,'privacy consent still required');
});
test('attribution schema output never contains click-ID values',()=>{
 const out=registrationAttributionSchema.parse({consent:true,...mergeTouch(null,meta)});assert.ok(!JSON.stringify(out).includes('IwAR'));
});
test('retention date is configurable with a safe default',()=>{
 assert.equal(attributionRetainUntil({}),'2027-06-30');
 assert.equal(attributionRetainUntil({PAKAR_ATTRIBUTION_RETAIN_UNTIL:'2027-03-31'}),'2027-03-31');
 assert.equal(attributionRetainUntil({PAKAR_ATTRIBUTION_RETAIN_UNTIL:'soon'}),'2027-06-30');
});
