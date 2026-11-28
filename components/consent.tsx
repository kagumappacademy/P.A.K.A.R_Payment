'use client';
import Script from 'next/script';
import {usePathname} from 'next/navigation';
import {createContext,useCallback,useContext,useEffect,useState,type ReactNode} from 'react';
import {ShieldCheck} from 'lucide-react';
import {Localized,usePreferences} from './preferences';
import {CONSENT_COOKIE,CONSENT_DEFAULTS,CONSENT_MAX_AGE_SECONDS,gtmScriptUrl,isAnalyticsCookie,parseConsent,readCookie,serializeConsent,trackingEligible,type ConsentState,type TrackingConfig} from '@/lib/consent';

type ConsentContextValue={available:boolean;analyticsGranted:boolean;openSettings:()=>void};
const ConsentContext=createContext<ConsentContextValue>({available:false,analyticsGranted:false,openSettings:()=>{}});
export const useConsent=()=>useContext(ConsentContext);

type TrackingWindow=Window&{dataLayer?:unknown[];__pakarGtmBooted?:boolean};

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
 dataLayer.push({pakar_tracking_env:config.mode});
 dataLayer.push({'gtm.start':Date.now(),event:'gtm.js'});
 return true;
}

export function ConsentProvider({config,staffBrowser,children}:{config:TrackingConfig;staffBrowser:boolean;children:ReactNode}){
 const pathname=usePathname();
 const [consent,setConsent]=useState<ConsentState|null>(null),[ready,setReady]=useState(false);
 const [eligible,setEligible]=useState(false),[settingsOpen,setSettingsOpen]=useState(false),[loadGtm,setLoadGtm]=useState(false);
 useEffect(()=>{setConsent(parseConsent(readCookie(document.cookie,CONSENT_COOKIE)));setReady(true);},[]);
 useEffect(()=>{
  setEligible(trackingEligible(config,{pathname,search:location.search,hostname:location.hostname,framed:window.top!==window,staffBrowser}));
 },[config,pathname,staffBrowser]);
 const analyticsGranted=ready&&eligible&&!!consent?.analytics;
 useEffect(()=>{if(analyticsGranted&&bootTagManager(config))setLoadGtm(true);},[analyticsGranted,config]);
 const decide=useCallback((analytics:boolean)=>{
  const wasLoaded=!!(window as TrackingWindow).__pakarGtmBooted;
  writeConsentCookie(analytics);
  if(!analytics){
   deleteAnalyticsCookies();
   // A loaded container cannot be unloaded; reloading guarantees no further collection.
   if(wasLoaded){location.reload();return;}
  }
  setConsent(parseConsent(serializeConsent(analytics)));setSettingsOpen(false);
 },[]);
 const openSettings=useCallback(()=>setSettingsOpen(true),[]);
 const available=config.mode!=='off'&&eligible;
 return <ConsentContext.Provider value={{available,analyticsGranted,openSettings}}>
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
