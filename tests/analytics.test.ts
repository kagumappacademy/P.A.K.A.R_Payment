import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyticsItem,buildEvent,locationBucket,moduleMode,sanitizePageLocation,sanitizeReferrer} from '../lib/analytics.ts';
const href='https://pakar-kagum.vercel.app/daftar?track=menengah&modul=ai-game-builder&sesi=ai-game-builder-sesi-1&utm_source=meta&utm_campaign=pakar2026_broad_national&fbclid=IwAR123&email=a%40b.com';
const module={id:'ai-game-builder',title:'AI Game Builder',track:'menengah',price:39,sessions:[{mode:'physical',active:true,location:'Dewan, Skudai'},{mode:'physical',active:true,location:'Medini'}]};
const PII=['Nur Aisyah','aisyah@example.com','0123456789','SMK Taman','Penjaga','PKR-','RCT-','IwAR','a@b.com','b3d7c2a0'];
const assertNoPII=(value:unknown)=>{const text=JSON.stringify(value);for(const needle of PII)assert.ok(!text.includes(needle),`${needle} leaked: ${text}`);};
test('page location keeps path and UTM only; referrer keeps origin only',()=>{
 assert.equal(sanitizePageLocation(href),'https://pakar-kagum.vercel.app/daftar?utm_source=meta&utm_campaign=pakar2026_broad_national');
 assert.equal(sanitizeReferrer('https://l.facebook.com/l.php?u=secret'),'https://l.facebook.com');
 assert.equal(sanitizePageLocation('not a url'),'');
});
test('items carry module data only, with derived location and delivery mode',()=>{
 assert.equal(moduleMode(module),'physical');
 assert.equal(moduleMode({...module,sessions:[{mode:'online',active:true},{mode:'physical',active:true}]}),'mixed');
 assert.deepEqual(analyticsItem(module),{item_id:'ai-game-builder',item_name:'AI Game Builder',item_category:'menengah',item_category2:'physical',price:39,quantity:1});
 assert.equal(analyticsItem(module,{mode:'physical',location:'Dewan, Skudai'})?.item_category3,'skudai');
 assert.equal(locationBucket({mode:'online',location:'Zoom'}),'online');
 assert.equal(locationBucket({mode:'physical',location:'Lokasi akan dimaklumkan'}),'unclassified');
 assert.equal(analyticsItem({...module,id:'Nur Aisyah'}),null);
});
test('participant data passed in by mistake is dropped by construction',()=>{
 const dirty={...module,fullName:'Nur Aisyah',email:'aisyah@example.com',phone:'0123456789',institution:'SMK Taman',guardianName:'Penjaga',reference:'PKR-ABC123',id:'ai-game-builder'};
 const event=buildEvent({event:'begin_checkout',href,value:70.2,discountPercent:10,items:[analyticsItem(dirty as typeof module,{mode:'physical',location:'Skudai'})]});
 assert.ok(event);assertNoPII(event);
 assert.deepEqual(Object.keys(event!).sort(),['ecommerce','event','page_location']);
 assert.deepEqual(Object.keys((event as {ecommerce:object}).ecommerce).sort(),['coupon','currency','items','value']);
});
test('funnel events have the expected GA4 shape',()=>{
 assert.deepEqual(buildEvent({event:'registration_started',href,track:'menengah'}),{event:'registration_started',page_location:sanitizePageLocation(href),pakar_track:'menengah'});
 assert.equal((buildEvent({event:'registration_step',href,track:'evil<script>'}) as {pakar_track:string}).pakar_track,'unknown');
 const checkout=buildEvent({event:'begin_checkout',href,value:70.2,discountPercent:10,items:[analyticsItem(module)]}) as {ecommerce:{currency:string;value:number;coupon:string}};
 assert.equal(checkout.ecommerce.currency,'MYR');assert.equal(checkout.ecommerce.value,70.2);assert.equal(checkout.ecommerce.coupon,'combo_10pct');
 const receipt=buildEvent({event:'add_payment_info',href,value:39,paymentType:'duitnow_qr',items:[analyticsItem(module)]}) as {event:string;ecommerce:{payment_type:string}};
 assert.equal(receipt.event,'add_payment_info');assert.equal(receipt.ecommerce.payment_type,'duitnow_qr');
 assert.equal(buildEvent({event:'add_payment_info',href,value:39,paymentType:'cash',items:[analyticsItem(module)]}),null);
 assert.equal(buildEvent({event:'view_item_list',href,listId:'landing menengah',items:[analyticsItem(module)]}),null);
 const page=buildEvent({event:'pakar_page_view',href,title:'Daftar Program | P.A.K.A.R',referrer:'https://l.facebook.com/l.php?u=x'});
 assert.deepEqual(page,{event:'pakar_page_view',page_location:sanitizePageLocation(href),page_path:'/daftar',page_title:'Daftar Program | P.A.K.A.R',page_referrer:'https://l.facebook.com'});
});
test('there is no purchase event in the browser builder',()=>{
 assert.equal(buildEvent({event:'purchase',href,value:39,items:[]} as never),undefined);
});
