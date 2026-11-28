/**
 * GA4 funnel events pushed to the GTM dataLayer.
 *
 * Every event is rebuilt from an allow-list: module slugs and titles, track, delivery mode,
 * derived location bucket, prices and totals in MYR, a step name and a payment method label.
 * Anything else (names, e-mails, phones, ages, schools, guardian details, registration IDs,
 * references, receipt numbers, file names, click IDs) is dropped by construction.
 *
 * There is intentionally NO purchase event: verified payment is decided by staff approval in
 * the database, never in the browser.
 */
export type ModuleMode='online'|'physical'|'mixed'|'unknown';
export type AnalyticsItem={item_id:string;item_name:string;item_category:string;item_category2:ModuleMode;item_category3?:string;price:number;quantity:1};
type Ecommerce={currency?:'MYR';value?:number;coupon?:string;payment_type?:string;item_list_id?:string;item_list_name?:string;items:AnalyticsItem[]};
export type AnalyticsEvent=
 |{event:'pakar_page_view';page_location:string;page_path:string;page_title:string;page_referrer?:string}
 |{event:'view_item_list'|'view_item'|'select_item'|'begin_checkout'|'add_payment_info';page_location:string;ecommerce:Ecommerce}
 |{event:'registration_started';page_location:string;pakar_track:string}
 |{event:'registration_step';page_location:string;pakar_track:string;step_name:'details_completed'};

const SLUG=/^[a-z0-9-]{1,80}$/;
const TRACKS=new Set(['menengah','universiti']);
const PAYMENT_TYPES=new Set(['duitnow_qr','bank_transfer']);
const UTM_KEYS=['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
const UTM_VALUE=/^[A-Za-z0-9 _.+\-|:]{1,100}$/;
const money=(value:unknown)=>{const n=Number(value);return Number.isFinite(n)&&n>=0&&n<=100000?Math.round(n*100)/100:undefined;};
const label=(value:unknown,max=100)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const trackName=(value:unknown)=>TRACKS.has(String(value))?String(value):'unknown';

/** Keeps origin + path + validated UTM parameters only (no click IDs, no other query values). */
export function sanitizePageLocation(href:string):string{
 try{
  const url=new URL(href),clean=new URL(url.origin+url.pathname);
  for(const key of UTM_KEYS){const value=url.searchParams.get(key)?.trim();if(value&&UTM_VALUE.test(value))clean.searchParams.set(key,value);}
  return clean.toString();
 }catch{return '';}
}
/** Referrer reduced to its origin, so external query strings never reach analytics. */
export function sanitizeReferrer(referrer:string):string|undefined{
 try{return referrer?new URL(referrer).origin:undefined;}catch{return undefined;}
}

/** D7: keyword-derived location bucket. Labelled "derived" in reports; never authoritative. */
export function locationBucket(session:{mode?:string;location?:string}|undefined):string{
 if(!session)return 'unclassified';
 if(session.mode==='online')return 'online';
 const text=(session.location||'').toLowerCase();
 for(const place of ['skudai','medini','larkin'])if(text.includes(place))return place;
 return 'unclassified';
}
type ModuleLike={id:string;title:string;track:string;price:number;sessions?:{mode?:string;active?:boolean;location?:string}[]};
export function moduleMode(module:ModuleLike):ModuleMode{
 const modes=new Set((module.sessions||[]).filter(session=>session.active!==false).map(session=>session.mode));
 return modes.size===1?(modes.has('online')?'online':modes.has('physical')?'physical':'unknown'):modes.size>1?'mixed':'unknown';
}
/** Item from a module (landing) or a module snapshot with the chosen session (registration). */
export function analyticsItem(module:ModuleLike,session?:{mode?:string;location?:string}):AnalyticsItem|null{
 if(!SLUG.test(module.id))return null;
 const price=money(module.price);if(price===undefined)return null;
 const mode:ModuleMode=session?.mode==='online'||session?.mode==='physical'?session.mode:moduleMode(module);
 return {item_id:module.id,item_name:label(module.title),item_category:trackName(module.track),item_category2:mode,...(session?{item_category3:locationBucket(session)}:{}),price,quantity:1};
}

type Input=
 |{event:'pakar_page_view';href:string;title:string;referrer?:string}
 |{event:'view_item_list'|'select_item';href:string;listId:string;items:(AnalyticsItem|null)[]}
 |{event:'view_item';href:string;items:(AnalyticsItem|null)[]}
 |{event:'begin_checkout';href:string;value:number;discountPercent:number;items:(AnalyticsItem|null)[]}
 |{event:'add_payment_info';href:string;value:number;paymentType:string;items:(AnalyticsItem|null)[]}
 |{event:'registration_started';href:string;track:string}
 |{event:'registration_step';href:string;track:string};

/** Pure builder; returns null when the input cannot be represented safely. */
export function buildEvent(input:Input):AnalyticsEvent|null{
 const page_location=sanitizePageLocation(input.href);if(!page_location)return null;
 const items=()=>('items' in input?input.items:[]).filter((item):item is AnalyticsItem=>!!item).slice(0,20);
 switch(input.event){
  case 'pakar_page_view':{const url=new URL(page_location);const referrer=input.referrer?sanitizeReferrer(input.referrer):undefined;return {event:'pakar_page_view',page_location,page_path:url.pathname,page_title:label(input.title,150),...(referrer?{page_referrer:referrer}:{})};}
  case 'view_item_list':case 'select_item':{if(!SLUG.test(input.listId)||!items().length)return null;return {event:input.event,page_location,ecommerce:{item_list_id:input.listId,item_list_name:input.listId,items:items()}};}
  case 'view_item':{const list=items();if(!list.length)return null;return {event:'view_item',page_location,ecommerce:{currency:'MYR',value:list[0].price,items:list}};}
  case 'begin_checkout':{const value=money(input.value),list=items();if(value===undefined||!list.length)return null;const pct=Math.round(Number(input.discountPercent)||0);return {event:'begin_checkout',page_location,ecommerce:{currency:'MYR',value,...(pct>0&&pct<=90?{coupon:`combo_${pct}pct`}:{}),items:list}};}
  case 'add_payment_info':{const value=money(input.value),list=items();if(value===undefined||!list.length||!PAYMENT_TYPES.has(input.paymentType))return null;return {event:'add_payment_info',page_location,ecommerce:{currency:'MYR',value,payment_type:input.paymentType,items:list}};}
  case 'registration_started':return {event:'registration_started',page_location,pakar_track:trackName(input.track)};
  case 'registration_step':return {event:'registration_step',page_location,pakar_track:trackName(input.track),step_name:'details_completed'};
 }
}

type TrackingWindow=Window&{dataLayer?:unknown[];__pakarGtmBooted?:boolean};
const sent=new Set<string>();
/**
 * Pushes an event only when analytics consent was granted and GTM was started on this page.
 * Events before consent are dropped, not queued. `onceKey` de-duplicates within the page session
 * (keys stay in memory only; they are never sent or stored).
 */
export function track(input:Input,onceKey?:string):boolean{
 if(typeof window==='undefined')return false;
 const w=window as TrackingWindow;
 if(!w.__pakarGtmBooted||!w.dataLayer)return false;
 if(onceKey&&sent.has(onceKey))return false;
 const event=buildEvent(input);if(!event)return false;
 if(onceKey)sent.add(onceKey);
 if('ecommerce' in event)w.dataLayer.push({ecommerce:null});
 w.dataLayer.push(event);
 return true;
}
