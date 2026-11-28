/**
 * Consent-aware campaign attribution (Option A: stored only after analytics consent).
 *
 * Only campaign labels are kept: UTM values, the landing path, the referrer HOSTNAME and
 * whether a Meta/TikTok click ID was present (boolean). Click-ID values, full referrer URLs,
 * other query parameters and personal data are never stored.
 */
import {z} from 'zod';

export const ATTRIBUTION_COOKIE='pakar_attr';
export const ATTRIBUTION_MAX_AGE_SECONDS=30*24*60*60;
export const DEFAULT_ATTRIBUTION_RETAIN_UNTIL='2027-06-30';
const UTM_KEYS=['utm_source','utm_medium','utm_campaign','utm_content','utm_term'] as const;
type UtmKey=typeof UTM_KEYS[number];
const UTM_VALUE=/^[A-Za-z0-9 _.+\-|:]{1,100}$/;
const HOSTNAME=/^[a-z0-9.-]{1,253}$/;
const PATH=/^\/[A-Za-z0-9\-._~/]{0,199}$/;

export type Touch={
 source?:string;medium?:string;campaign?:string;content?:string;term?:string;
 landing_path:string;referrer_host?:string;has_fbclid:boolean;has_ttclid:boolean;captured_at:string;
};
export type StoredAttribution={v:1;first:Touch;last:Touch};
export type Channel='meta'|'tiktok'|'google'|'other_campaign'|'referral'|'direct';

const utmValue=(value:string|null)=>{const clean=(value||'').trim();return UTM_VALUE.test(clean)?clean:undefined;};
const field:Record<UtmKey,keyof Touch>={utm_source:'source',utm_medium:'medium',utm_campaign:'campaign',utm_content:'content',utm_term:'term'};

/** Builds a touch from the landing URL and document.referrer. Internal referrers are ignored. */
export function touchFromLanding(href:string,referrer:string,now=new Date()):Touch|null{
 let url:URL;try{url=new URL(href);}catch{return null;}
 const touch:Touch={landing_path:PATH.test(url.pathname)?url.pathname:'/',has_fbclid:url.searchParams.has('fbclid'),has_ttclid:url.searchParams.has('ttclid'),captured_at:now.toISOString().slice(0,10)};
 for(const key of UTM_KEYS){const value=utmValue(url.searchParams.get(key));if(value)(touch as Record<string,unknown>)[field[key]]=key==='utm_source'||key==='utm_medium'?value.toLowerCase():value;}
 try{const host=referrer?new URL(referrer).hostname.toLowerCase():'';if(host&&host!==url.hostname.toLowerCase()&&HOSTNAME.test(host))touch.referrer_host=host;}catch{}
 return touch;
}
export const isDirect=(touch:Touch)=>!touch.source&&!touch.medium&&!touch.campaign&&!touch.has_fbclid&&!touch.has_ttclid&&!touch.referrer_host;

/** First touch is kept; last touch is replaced only by a non-direct visit (last non-direct click). */
export function mergeTouch(previous:StoredAttribution|null,touch:Touch):StoredAttribution{
 if(!previous)return {v:1,first:touch,last:touch};
 return isDirect(touch)?previous:{v:1,first:previous.first,last:touch};
}

export const touchSchema=z.object({
 source:z.string().regex(UTM_VALUE).optional(),medium:z.string().regex(UTM_VALUE).optional(),campaign:z.string().regex(UTM_VALUE).optional(),
 content:z.string().regex(UTM_VALUE).optional(),term:z.string().regex(UTM_VALUE).optional(),
 landing_path:z.string().regex(PATH),referrer_host:z.string().regex(HOSTNAME).optional(),
 has_fbclid:z.boolean(),has_ttclid:z.boolean(),captured_at:z.iso.date()
}).strict();
export const storedAttributionSchema=z.object({v:z.literal(1),first:touchSchema,last:touchSchema}).strict();

export function encodeAttribution(value:StoredAttribution):string{return encodeURIComponent(JSON.stringify(value));}
export function decodeAttribution(raw:string|null|undefined):StoredAttribution|null{
 if(!raw||raw.length>3000)return null;
 try{const parsed=storedAttributionSchema.safeParse(JSON.parse(decodeURIComponent(raw)));return parsed.success?parsed.data:null;}catch{return null;}
}

const META_SOURCE=/^(facebook|fb|instagram|ig|meta|messenger|an|audience_network)$/;
const META_HOST=/(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|messenger\.com)$/;
const TIKTOK_HOST=/(^|\.)(tiktok\.com|tiktokv\.com)$/;
const GOOGLE_HOST=/(^|\.)google\.[a-z.]+$/;
const PAID_MEDIUM=/^(paid|paid_social|paidsocial|cpc|ppc|cpm|ads?|display|paid_search)$/;

/** Server-side channel classification (also used for reporting). */
export function classifyTouch(touch:Touch):{channel:Channel;paid:boolean}{
 const source=touch.source||'',host=touch.referrer_host||'';
 const paid=PAID_MEDIUM.test(touch.medium||'')||touch.has_fbclid||touch.has_ttclid;
 if(META_SOURCE.test(source)||touch.has_fbclid||(!source&&META_HOST.test(host)))return {channel:'meta',paid};
 if(source==='tiktok'||touch.has_ttclid||(!source&&TIKTOK_HOST.test(host)))return {channel:'tiktok',paid};
 if(source==='google'||(!source&&GOOGLE_HOST.test(host)))return {channel:'google',paid};
 if(source||touch.campaign)return {channel:'other_campaign',paid};
 if(host)return {channel:'referral',paid:false};
 return {channel:'direct',paid:false};
}

/**
 * Registration payload field. Invalid input becomes undefined and never blocks registration.
 * - consent:true  → captured campaign data (classified server-side)
 * - consent:false → visitor did not allow analytics; nothing captured
 * - absent        → tracking not available on this deployment
 */
export const registrationAttributionSchema=z.discriminatedUnion('consent',[
 z.object({v:z.literal(1),consent:z.literal(true),first:touchSchema,last:touchSchema}).strict(),
 z.object({v:z.literal(1),consent:z.literal(false)}).strict()
]).transform(value=>value.consent?{...value,channel:classifyTouch(value.last).channel,paid:classifyTouch(value.last).paid,first_channel:classifyTouch(value.first).channel}:value);
export type RegistrationAttribution=z.output<typeof registrationAttributionSchema>;

/** Retention cut-off for attribution on registration records (configurable, D6). */
export function attributionRetainUntil(env:Record<string,string|undefined>=process.env):string{
 const value=(env.PAKAR_ATTRIBUTION_RETAIN_UNTIL||'').trim();
 return /^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))?value:DEFAULT_ATTRIBUTION_RETAIN_UNTIL;
}
