/**
 * Consent and tracking configuration for P.A.K.A.R (analytics only).
 *
 * Basic consent mode: Google Tag Manager is never requested until the visitor
 * grants analytics consent, so no analytics request can happen before consent.
 * Advertising consent types stay denied; advertising pixels are not part of P1.
 */
export const CONSENT_COOKIE='pakar-consent';
export const CONSENT_VERSION=1;
export const CONSENT_MAX_AGE_SECONDS=180*24*60*60;
export const STAFF_COOKIES=['pakar_admin','pakar_finance'] as const;
export const DEFAULT_LIVE_HOST='pakar-kagum.vercel.app';

export type ConsentState={version:number;analytics:boolean;decidedAt:string};
export type TrackingMode='off'|'test'|'live';
export type TrackingConfig={mode:TrackingMode;gtmId:string;gtmEnvQuery:string;liveHost:string};
export const TRACKING_OFF:TrackingConfig={mode:'off',gtmId:'',gtmEnvQuery:'',liveHost:DEFAULT_LIVE_HOST};

const GTM_ID=/^GTM-[A-Z0-9]{4,12}$/;
const GTM_ENV_QUERY=/^gtm_auth=[A-Za-z0-9_-]{6,64}&gtm_preview=env-\d{1,4}&gtm_cookies_win=x$/;
const HOST=/^[a-z0-9.-]{3,253}$/;

/** Cookie value format: `<version>.<0|1>.<YYYY-MM-DD>`. Anything else counts as "no decision". */
export function parseConsent(raw:string|null|undefined):ConsentState|null{
 if(!raw)return null;
 const match=/^(\d{1,3})\.([01])\.(\d{4}-\d{2}-\d{2})$/.exec(decodeURIComponent(raw).trim());
 if(!match||Number(match[1])!==CONSENT_VERSION)return null;
 return {version:CONSENT_VERSION,analytics:match[2]==='1',decidedAt:match[3]};
}
export function serializeConsent(analytics:boolean,now=new Date()):string{
 return `${CONSENT_VERSION}.${analytics?1:0}.${now.toISOString().slice(0,10)}`;
}
export function readCookie(cookieHeader:string,name:string):string|null{
 for(const part of cookieHeader.split(';')){const index=part.indexOf('=');if(index>0&&part.slice(0,index).trim()===name)return part.slice(index+1).trim();}
 return null;
}

/**
 * Resolved on the server at request time (pages are dynamic), so values are not
 * baked into the client bundle. Fails closed: any invalid or missing value means "off".
 * - live is only honoured on the Vercel Production environment.
 * - test requires a GTM Environment query so Preview never loads the Live container version.
 */
export function trackingConfig(env:Record<string,string|undefined>=process.env):TrackingConfig{
 const mode=env.PAKAR_TRACKING_MODE;
 const gtmId=(env.PAKAR_GTM_ID||'').trim();
 const gtmEnvQuery=(env.PAKAR_GTM_ENV_QUERY||'').trim();
 const liveHost=(env.PAKAR_TRACKING_LIVE_HOST||DEFAULT_LIVE_HOST).trim().toLowerCase();
 if((mode!=='test'&&mode!=='live')||!GTM_ID.test(gtmId)||!HOST.test(liveHost))return TRACKING_OFF;
 if(mode==='live'){
  if(env.VERCEL_ENV!=='production'||gtmEnvQuery)return TRACKING_OFF;
  return {mode,gtmId,gtmEnvQuery:'',liveHost};
 }
 if(env.VERCEL_ENV==='production'||!GTM_ENV_QUERY.test(gtmEnvQuery))return TRACKING_OFF;
 return {mode,gtmId,gtmEnvQuery,liveHost};
}

/** Staff, finance, admin and API paths never load tracking. */
export function isExcludedPath(pathname:string):boolean{
 return /^\/(admin|finance|staff|api)(\/|$)/.test(pathname);
}

export type TrackingContext={pathname:string;search:string;hostname:string;framed:boolean;staffBrowser:boolean};
/** Whether this page view may show the banner and (after consent) load GTM. */
export function trackingEligible(config:TrackingConfig,context:TrackingContext):boolean{
 if(config.mode==='off'||context.staffBrowser||context.framed)return false;
 if(isExcludedPath(context.pathname))return false;
 if(new URLSearchParams(context.search).has('pakar-editor'))return false;
 if(config.mode==='live'&&context.hostname.toLowerCase()!==config.liveHost)return false;
 return true;
}

export function gtmScriptUrl(config:TrackingConfig):string{
 return `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(config.gtmId)}${config.gtmEnvQuery?`&${config.gtmEnvQuery}`:''}`;
}

/** Consent mode defaults. Applied before the GTM script is requested. */
export const CONSENT_DEFAULTS={
 analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',
 functionality_storage:'denied',personalization_storage:'denied',security_storage:'granted'
} as const;

/** Names of Google Analytics cookies to delete on withdrawal. */
export function isAnalyticsCookie(name:string):boolean{
 return name==='_ga'||name.startsWith('_ga_')||name==='_gid'||name.startsWith('_gat')||name==='pakar_attr';
}
