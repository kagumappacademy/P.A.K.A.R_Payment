/**
 * P4 marketing report. Pure function over registration records and manual ad spend.
 *
 * Source of truth: the registration database. A "verified paid registration" is a record whose
 * current status is `approved` and which is not archived. Revenue is the recorded total of those
 * registrations (staff-verified receipt, not bank-reconciled). Archived records are excluded from
 * every figure and counted separately. Reopened approvals are pending again, so they drop out.
 */
import type {Registration} from './types.ts';
import {locationBucket} from './analytics.ts';

export type SpendPlatform='meta'|'tiktok'|'google'|'other';
export type SpendRow={id:string;date:string;platform:SpendPlatform;campaign:string;content:string;amount:number;note:string};
export type DateBasis='registration'|'approval';
export type ReportFilter={from:string;to:string;basis:DateBasis};
export type ChannelKey='meta'|'tiktok'|'google'|'other_campaign'|'referral'|'direct'|'no_consent'|'not_captured';
type Money={revenue:number;spend:number;cppr:number|null;roas:number|null};
export type Row={key:string;label:string;registrations:number;approved:number}&Money;
export type MarketingReport={
 filter:ReportFilter;
 totals:{submitted:number;awaitingPayment:number;receiptSubmitted:number;approved:number;rejected:number;archived:number;conversionRate:number|null}&Money;
 coverage:{captured:number;noConsent:number;notCaptured:number};
 byChannel:Row[];byCampaign:Row[];byCreative:Row[];byModule:Row[];byMode:Row[];byLocation:Row[];
 daily:{date:string;registrations:number;approved:number;revenue:number;spend:number}[];
};

const round=(n:number)=>Math.round(n*100)/100;
/** Malaysia date (UTC+8) of an ISO timestamp, as YYYY-MM-DD. */
export const myDate=(iso?:string|null)=>iso?new Date(new Date(iso).getTime()+8*3600*1000).toISOString().slice(0,10):'';
const inRange=(date:string,f:ReportFilter)=>!!date&&date>=f.from&&date<=f.to;
export function channelOf(r:Registration):ChannelKey{
 const a=r.attribution;
 if(!a)return 'not_captured';
 if(!a.consent)return 'no_consent';
 return a.channel;
}
export const CHANNEL_LABELS:Record<ChannelKey,string>={meta:'Meta',tiktok:'TikTok',google:'Google',other_campaign:'Kempen lain',referral:'Rujukan laman lain',direct:'Terus',no_consent:'Tiada persetujuan analitik',not_captured:'Tidak direkod'};
const PLATFORM_CHANNEL:Record<SpendPlatform,ChannelKey>={meta:'meta',tiktok:'tiktok',google:'google',other:'other_campaign'};
const norm=(s:string)=>s.trim().toLowerCase();
const campaignOf=(r:Registration)=>r.attribution?.consent?(r.attribution.last.campaign||''):'';
const contentOf=(r:Registration)=>r.attribution?.consent?(r.attribution.last.content||''):'';
const finish=(row:Omit<Row,'cppr'|'roas'>):Row=>({...row,revenue:round(row.revenue),spend:round(row.spend),cppr:row.spend>0&&row.approved>0?round(row.spend/row.approved):null,roas:row.spend>0?round(row.revenue/row.spend):null});

/** Module lines with their share of the registration total (combo discount spread by list price). */
function lines(r:Registration){
 const sum=r.modules.reduce((s,m)=>s+(Number(m.price)||0),0);
 return r.modules.map(m=>({module:m,share:sum>0?(Number(m.price)||0)/sum:1/Math.max(1,r.modules.length)}));
}

export function buildMarketingReport(records:Registration[],spendRows:SpendRow[],filter:ReportFilter):MarketingReport{
 const active=records.filter(r=>!r.deletedAt);
 const archived=records.filter(r=>r.deletedAt&&inRange(myDate(r.createdAt),filter)).length;
 const submitted=active.filter(r=>inRange(myDate(r.createdAt),filter));
 // Verified paid registrations: by registration date (cohort) or by approval date.
 const approved=active.filter(r=>r.status==='approved'&&inRange(myDate(filter.basis==='approval'?r.paymentApprovedAt:r.createdAt),filter));
 const spend=spendRows.filter(s=>inRange(s.date,filter));
 const spendTotal=spend.reduce((s,x)=>s+x.amount,0);
 const revenue=approved.reduce((s,r)=>s+(Number(r.total)||0),0);

 type Acc={key:string;label:string;registrations:number;approved:number;revenue:number;spend:number};
 const group=(keyOf:(r:Registration)=>{key:string;label:string}|null,spendOf:(key:string)=>number=()=>0)=>{
  const map=new Map<string,Acc>();
  const get=(k:{key:string;label:string})=>map.get(k.key)??map.set(k.key,{...k,registrations:0,approved:0,revenue:0,spend:0}).get(k.key)!;
  for(const r of submitted){const k=keyOf(r);if(k)get(k).registrations++;}
  for(const r of approved){const k=keyOf(r);if(!k)continue;const a=get(k);a.approved++;a.revenue+=Number(r.total)||0;}
  for(const a of map.values())a.spend=spendOf(a.key);
  return [...map.values()].map(finish).sort((a,b)=>b.revenue-a.revenue||b.registrations-a.registrations||a.label.localeCompare(b.label));
 };
 /** Module-level grouping: a combo counts in each module; revenue is allocated by price share. */
 const groupLines=(keyOf:(m:Registration['modules'][number])=>{key:string;label:string})=>{
  const map=new Map<string,Acc>();
  const get=(k:{key:string;label:string})=>map.get(k.key)??map.set(k.key,{...k,registrations:0,approved:0,revenue:0,spend:0}).get(k.key)!;
  for(const r of submitted){const seen=new Set<string>();for(const {module} of lines(r)){const k=keyOf(module);if(!seen.has(k.key)){seen.add(k.key);get(k).registrations++;}}}
  for(const r of approved){const seen=new Set<string>();for(const {module,share} of lines(r)){const k=keyOf(module);const a=get(k);a.revenue+=(Number(r.total)||0)*share;if(!seen.has(k.key)){seen.add(k.key);a.approved++;}}}
  return [...map.values()].map(finish).sort((a,b)=>b.revenue-a.revenue||b.registrations-a.registrations);
 };
 const spendBy=(match:(s:SpendRow)=>boolean)=>spend.filter(match).reduce((s,x)=>s+x.amount,0);

 const byChannel=group(r=>{const c=channelOf(r);return {key:c,label:CHANNEL_LABELS[c]};},key=>spendBy(s=>PLATFORM_CHANNEL[s.platform]===key));
 // Spend-only channels (ads running without any registration yet) still appear.
 for(const p of ['meta','tiktok','google','other'] as SpendPlatform[]){const key=PLATFORM_CHANNEL[p];const amount=spendBy(s=>s.platform===p);if(amount>0&&!byChannel.some(c=>c.key===key))byChannel.push(finish({key,label:CHANNEL_LABELS[key],registrations:0,approved:0,revenue:0,spend:amount}));}
 const byCampaign=group(r=>{const c=campaignOf(r);return c?{key:norm(c),label:c}:null;},key=>spendBy(s=>norm(s.campaign)===key));
 for(const s of spend){const key=norm(s.campaign);if(!byCampaign.some(c=>c.key===key))byCampaign.push(finish({key,label:s.campaign,registrations:0,approved:0,revenue:0,spend:spendBy(x=>norm(x.campaign)===key)}));}
 const byCreative=group(r=>{const c=campaignOf(r),k=contentOf(r);return c&&k?{key:`${norm(c)}|${norm(k)}`,label:`${c} · ${k}`}:null;},key=>spendBy(s=>!!s.content&&`${norm(s.campaign)}|${norm(s.content)}`===key));
 const byModule=groupLines(m=>({key:m.id,label:m.title}));
 const byMode=groupLines(m=>{const mode=m.session?.mode==='online'?'online':m.session?.mode==='physical'?'physical':'unknown';return {key:mode,label:mode==='online'?'Online':mode==='physical'?'Fizikal':'Tiada sesi'};});
 const byLocation=groupLines(m=>{const b=locationBucket(m.session);const labels:Record<string,string>={online:'Online',skudai:'Skudai',medini:'Medini',larkin:'Larkin',unclassified:'Tidak dikelaskan'};return {key:b,label:labels[b]||b};});

 const days=new Map<string,{date:string;registrations:number;approved:number;revenue:number;spend:number}>();
 const day=(d:string)=>days.get(d)??days.set(d,{date:d,registrations:0,approved:0,revenue:0,spend:0}).get(d)!;
 for(const r of submitted)day(myDate(r.createdAt)).registrations++;
 for(const r of approved){const d=day(myDate(filter.basis==='approval'?r.paymentApprovedAt:r.createdAt));d.approved++;d.revenue+=Number(r.total)||0;}
 for(const s of spend)day(s.date).spend+=s.amount;

 const totals={
  submitted:submitted.length,
  awaitingPayment:submitted.filter(r=>r.status==='awaiting_payment').length,
  receiptSubmitted:submitted.filter(r=>r.status==='pending').length,
  approved:approved.length,
  rejected:submitted.filter(r=>r.status==='rejected').length,
  archived,
  conversionRate:submitted.length?round(submitted.filter(r=>r.status==='approved').length/submitted.length*100):null
 };
 const money=finish({key:'',label:'',registrations:submitted.length,approved:approved.length,revenue,spend:spendTotal});
 const coverage={captured:submitted.filter(r=>r.attribution?.consent).length,noConsent:submitted.filter(r=>r.attribution&&!r.attribution.consent).length,notCaptured:submitted.filter(r=>!r.attribution).length};
 return {filter,totals:{submitted:totals.submitted,awaitingPayment:totals.awaitingPayment,receiptSubmitted:totals.receiptSubmitted,approved:totals.approved,rejected:totals.rejected,archived:totals.archived,conversionRate:totals.conversionRate,revenue:money.revenue,spend:money.spend,cppr:money.cppr,roas:money.roas},coverage,byChannel,byCampaign,byCreative,byModule,byMode,byLocation,daily:[...days.values()].map(d=>({...d,revenue:round(d.revenue),spend:round(d.spend)})).sort((a,b)=>a.date.localeCompare(b.date))};
}

/** CSV export of a report table (spreadsheet-safe). */
export function reportCsv(rows:Row[],title:string):string{
 const cell=(v:unknown)=>`"${String(v??'').replace(/^[=+@\-\t\r]/,"'$&").replace(/"/g,'""')}"`;
 const head=[title,'Pendaftaran','Berbayar disahkan','Hasil direkod (RM)','Perbelanjaan (RM)','Kos / pendaftaran berbayar (RM)','ROAS'];
 return '﻿'+[head,...rows.map(r=>[r.label,r.registrations,r.approved,r.revenue.toFixed(2),r.spend.toFixed(2),r.cppr?.toFixed(2)??'',r.roas?.toFixed(2)??''])].map(l=>l.map(cell).join(',')).join('\r\n');
}
