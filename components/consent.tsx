'use client';
import Script from 'next/script';
import {usePathname} from 'next/navigation';
import {createContext,useCallback,useContext,useEffect,useState,type ReactNode} from 'react';
import {ShieldCheck} from 'lucide-react';
import {Localized,usePreferences} from './preferences';
import {CONSENT_COOKIE,CONSENT_DEFAULTS,CONSENT_MAX_AGE_SECONDS,gtmScriptUrl,isAnalyticsCookie,isExcludedPath,parseConsent,readCookie,serializeConsent,trackingEligible,type ConsentState,type TrackingConfig} from '@/lib/consent';
import {ATTRIBUTION_COOKIE,ATTRIBUTION_MAX_AGE_SECONDS,decodeAttribution,encodeAttribution,mergeTouch,touchFromLanding,type StoredAttribution} from '@/lib/attribution';
import {sanitizePageLocation,sanitizeReferrer,track} from '@/lib/analytics';

/** What the registration form sends: nothing when tracking is unavailable, a refusal marker, or campaign labels. */
export type RegistrationAttributionPayload={v:1;consent:false}|({consent:true}&StoredAttribution)|undefined;
/** trackingReady: GTM was started on this page, so components may push events (child effects run before the provider's). */
type ConsentContextValue={available:boolean;analyticsGranted:boolean;trackingReady:boolean;openSettings:()=>void;attributionForRegistration:()=>RegistrationAttributionPayload};
const ConsentContext=createContext<ConsentContextValue>({available:false,analyticsGranted:false,trackingReady:false,openSettings:()=>{},attributionForRegistration:()=>undefined});
export const useConsent=()=>useContext(ConsentContext);

type TrackingWindow=Window&{dataLayer?:unknown[];__pakarGtmBooted?:boolean};
/** Landing URL and referrer of this page load, held in memory only. Persisted solely after analytics consent. */
let landing:{href:string;referrer:string}|null=null;
let lastPageView='',lastLocation='';

function writeAttribution(value:StoredAttribution){
 document.cookie=`${ATTRIBUTION_COOKIE}=${encodeAttribution(value)}; Path=/; Max-Age=${ATTRIBUTION_MAX_AGE_SECONDS}; SameSite=Lax${location.protocol==='https:'?'; Secure':''}`;
}
function currentAttribution():StoredAttribution|null{
 const stored=decodeAttribution(readCookie(document.cookie,ATTRIBUTION_COOKIE));
 if(stored||!landing)return stored;
 const touch=touchFromLanding(landing.href,landing.referrer);return touch?mergeTouch(null,touch):null;
}

function writeConsentCookie(analytics:boolean){
 document.cookie=`${CONSENT_COOKIE}=${serializeConsent(analytics)}; Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax${location.protocol==='https:'?'; Secure':''}`;
}
/** Deletes Google Analytics (and future attribution) cookies on every domain level they may have been set on. */
function deleteAnalyticsCookies(){
 const names=document.cookie.split(';').map(part=>part.split('=')[0].trim()).filter(isAnalyticsCookie);
 const labels=location.hostname.split('.');
 const domains=['',...labels.map((_,index)=>labels.slice(index).join('.')).filter(domain=>domain.includes('.'))];
 for(const name of names)for(const domain of domains)document.cookie=`${name}=; Path=/; Max-Age=0${domain?`; Domain=.${domain}`:''}`;
}
/** Consent defaults and the GTM start event are queued before the container script is requested. */
function bootTagManager(config:TrackingConfig):boolean{
 const w=window as TrackingWindow;
 if(w.__pakarGtmBooted)return false;
 w.__pakarGtmBooted=true;
 const dataLayer=(w.dataLayer=w.dataLayer||[]);
 function gtag(..._args:unknown[]){dataLayer.push(arguments);}
 gtag('consent','default',{...CONSENT_DEFAULTS});
 gtag('consent','update',{analytics_storage:'granted'});
 // The GA4 destination initialises itself as soon as its script loads and would send its own page_view
 // with the raw URL and referrer. A global set before GTM starts is the only setting it honours, so every
 // page_view comes from our sanitised pakar_page_view tag (one per path).
 gtag('set',{send_page_view:false});
 // GTM uses these (via Data Layer Variables) instead of the raw URL/referrer, so click IDs and other query values are never sent.
 dataLayer.push({pakar_tracking_env:config.mode,page_location:sanitizePageLocation(location.href),page_referrer:sanitizeReferrer(landing?.referrer||'')});
 dataLayer.push({'gtm.start':Date.now(),event:'gtm.js'});
 return true;
}

export function ConsentProvider({config,staffBrowser,children}:{config:TrackingConfig;staffBrowser:boolean;children:ReactNode}){
 const pathname=usePathname();
 const [consent,setConsent]=useState<ConsentState|null>(null),[ready,setReady]=useState(false);
 const [eligible,setEligible]=useState(false),[settingsOpen,setSettingsOpen]=useState(false),[loadGtm,setLoadGtm]=useState(false);
 useEffect(()=>{landing??={href:location.href,referrer:document.referrer};setConsent(parseConsent(readCookie(document.cookie,CONSENT_COOKIE)));setReady(true);},[]);
 useEffect(()=>{
  setEligible(trackingEligible(config,{pathname,search:location.search,hostname:location.hostname,framed:window.top!==window,staffBrowser}));
 },[config,pathname,staffBrowser]);
 const analyticsGranted=ready&&eligible&&!!consent?.analytics;
 useEffect(()=>{if(analyticsGranted&&bootTagManager(config))setLoadGtm(true);},[analyticsGranted,config]);
 // Attribution (Option A): stored only once analytics consent exists, from this page load's landing URL.
 useEffect(()=>{
  if(!analyticsGranted||!landing)return;
  const touch=touchFromLanding(landing.href,landing.referrer);
  if(touch)writeAttribution(mergeTouch(decodeAttribution(readCookie(document.cookie,ATTRIBUTION_COOKIE)),touch));
 },[analyticsGranted]);
 // The only page_view source: one per path, never for excluded paths. GA4 history tracking must stay off.
 useEffect(()=>{
  if(!analyticsGranted||!(window as TrackingWindow).__pakarGtmBooted||isExcludedPath(pathname)||lastPageView===pathname)return;
  if(track({event:'pakar_page_view',href:location.href,title:document.title,referrer:lastLocation||landing?.referrer||''})){lastPageView=pathname;lastLocation=location.origin+pathname;}
 },[analyticsGranted,pathname]);
 const decide=useCallback((analytics:boolean)=>{
  const wasLoaded=!!(window as TrackingWindow).__pakarGtmBooted;
  writeConsentCookie(analytics);
  if(!analytics){
   // Revoke consent in the running tags first; otherwise GA4 rewrites its cookies while the page unloads.
   if(wasLoaded){const dataLayer=(window as TrackingWindow).dataLayer;if(dataLayer)(function(..._args:unknown[]){dataLayer.push(arguments);})('consent','update',{analytics_storage:'denied'});}
   deleteAnalyticsCookies();
   // A loaded container cannot be unloaded; reloading guarantees no further collection.
   if(wasLoaded){location.reload();return;}
  }
  setConsent(parseConsent(serializeConsent(analytics)));setSettingsOpen(false);
 },[]);
 const openSettings=useCallback(()=>setSettingsOpen(true),[]);
 const attributionForRegistration=useCallback(():RegistrationAttributionPayload=>{
  if(config.mode==='off'||!eligible)return undefined;
  if(!analyticsGranted)return {v:1,consent:false};
  const value=currentAttribution();return value?{consent:true,...value}:{v:1,consent:false};
 },[config.mode,eligible,analyticsGranted]);
 const available=config.mode!=='off'&&eligible;
 return <ConsentContext.Provider value={{available,analyticsGranted,trackingReady:loadGtm&&analyticsGranted,openSettings,attributionForRegistration}}>
  {children}
  {available&&ready&&(!consent||settingsOpen)&&<ConsentBanner current={consent} settings={settingsOpen} onDecide={decide} onClose={consent?()=>setSettingsOpen(false):undefined}/>}
  {loadGtm&&<Script id="pakar-gtm" src={gtmScriptUrl(config)} strategy="afterInteractive"/>}
 </ConsentContext.Provider>;
}

function ConsentBanner({current,settings,onDecide,onClose}:{current:ConsentState|null;settings:boolean;onDecide:(analytics:boolean)=>void;onClose?:()=>void}){
 const {t}=usePreferences();
 return <Localized><section className="consent-banner" role="dialog" aria-modal="false" aria-labelledby="consent-title" aria-describedby="consent-description">
  <div className="consent-banner-inner">
   <span className="consent-icon" aria-hidden="true"><ShieldCheck size={22}/></span>
   <div className="consent-copy">
    <h2 id="consent-title">Kuki & analitik</h2>
    <p id="consent-description">Kami menggunakan Google Analytics untuk memahami cara website ini digunakan dan menilai keberkesanan kempen. Analitik hanya diaktifkan dengan kebenaran anda. Maklumat peserta dan penjaga tidak dihantar kepada pihak analitik.</p>
    {settings&&current&&<p className="consent-current">{current.analytics?'Status semasa: analitik dibenarkan.':'Status semasa: analitik tidak dibenarkan.'}</p>}
    <p className="consent-note">Anda boleh menukar pilihan pada bila-bila masa melalui Tetapan kuki di bahagian bawah halaman.</p>
   </div>
   <div className="consent-actions">
    <button type="button" className="button button-small" onClick={()=>onDecide(true)}>Terima analitik</button>
    <button type="button" className="button button-small button-secondary" onClick={()=>onDecide(false)}>Tolak</button>
    {onClose&&<button type="button" className="text-link consent-close" onClick={onClose} aria-label={t('Tutup tetapan kuki')}>Tutup</button>}
   </div>
  </div>
 </section></Localized>;
}

export function ConsentSettingsLink(){
 const {available,openSettings}=useConsent();
 if(!available)return null;
 return <Localized><button type="button" className="footer-consent-link" onClick={openSettings}>Tetapan kuki</button></Localized>;
}
