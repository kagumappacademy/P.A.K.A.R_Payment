import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildMarketingReport,channelOf,myDate,reportCsv,type SpendRow} from '../lib/marketing-report.ts';
import {parseSpendCsv} from '../lib/ad-spend.ts';
import type {Registration} from '../lib/types.ts';

const touch=(campaign:string,content='',source='meta')=>({source,medium:'paid_social',campaign,content,landing_path:'/',has_fbclid:source==='meta',has_ttclid:source==='tiktok',captured_at:'2026-12-01'});
let n=0;
function reg(p:Partial<Registration>&{created?:string;approvedAt?:string;camp?:string;content?:string;source?:string;channel?:'meta'|'tiktok'|'direct';consent?:boolean|null}):Registration{
 n++;const attribution=p.consent===null?undefined:p.consent===false?{v:1 as const,consent:false as const}:{v:1 as const,consent:true as const,first:touch(p.camp||'',p.content,p.source),last:touch(p.camp||'',p.content,p.source),channel:p.channel||'meta',paid:true,first_channel:p.channel||'meta'};
 return {id:`id-${n}`,reference:`PKR-T${n}`,fullName:'x',email:'x@example.invalid',phone:'0',institution:'x',age:15,guardianName:'',guardianPhone:'',track:'menengah',
  modules:p.modules||[{id:'ai-game-builder',title:'AI Game Builder',price:90,session:{id:'s1',label:'Sesi 1',date:'2026-12-16',startTime:'09:00',endTime:'17:00',mode:'physical',location:'Medini'}}],
  subtotal:0,discount:0,discountPercent:0,total:p.total??90,status:p.status||'awaiting_payment',receiptId:null,receiptName:null,adminNote:'',
  createdAt:p.created||'2026-12-01T02:00:00.000Z',updatedAt:'2026-12-01T02:00:00.000Z',paymentApprovedAt:p.approvedAt,deletedAt:p.deletedAt,attribution} as Registration;
}
const filter={from:'2026-12-01',to:'2026-12-31',basis:'registration' as const};
const combo=[{id:'ai-game-builder',title:'AI Game Builder',price:90,session:{id:'a',label:'S1',date:'2026-12-16',startTime:'09:00',endTime:'17:00',mode:'physical' as const,location:'Larkin'}},{id:'slaid',title:'Slaid',price:30,session:{id:'b',label:'S1',date:'2026-12-09',startTime:'09:00',endTime:'13:00',mode:'online' as const,location:'Pautan kelas'}}];
const records=[
 reg({status:'approved',approvedAt:'2026-12-02T03:00:00.000Z',camp:'pakar2026_broad_national',content:'poster01'}),
 reg({status:'approved',approvedAt:'2026-12-03T03:00:00.000Z',camp:'pakar2026_broad_national',content:'poster02',total:108,modules:combo}),
 reg({status:'pending',camp:'pakar2026_broad_national',content:'poster01'}),                 // receipt submitted, not verified
 reg({status:'pending',camp:'pakar2026_online',source:'tiktok',channel:'tiktok'}),           // reopened approval is pending again
 reg({status:'rejected',consent:false}),
 reg({status:'awaiting_payment',consent:null}),
 reg({status:'approved',approvedAt:'2026-12-02T03:00:00.000Z',deletedAt:'2026-12-04T00:00:00.000Z',camp:'pakar2026_broad_national'}), // archived
 reg({status:'approved',created:'2026-11-20T02:00:00.000Z',approvedAt:'2026-12-05T03:00:00.000Z',camp:'pakar2026_broad_national'})  // registered before range
];
const spend:SpendRow[]=[
 {id:'1',date:'2026-12-01',platform:'meta',campaign:'pakar2026_broad_national',content:'poster01',amount:100,note:''},
 {id:'2',date:'2026-12-02',platform:'meta',campaign:'PAKAR2026_Broad_National',content:'',amount:50,note:''},
 {id:'3',date:'2026-12-02',platform:'tiktok',campaign:'pakar2026_online',content:'',amount:40,note:''},
 {id:'4',date:'2026-11-30',platform:'meta',campaign:'pakar2026_broad_national',content:'',amount:999,note:'outside range'}
];

test('Malaysia dates are used for daily grouping',()=>{
 assert.equal(myDate('2026-11-30T17:30:00.000Z'),'2026-12-01');
 assert.equal(myDate('2026-12-01T15:59:00.000Z'),'2026-12-01');
});
test('verified paid registrations are current approved, non-archived records; receipts and reopened approvals do not count',()=>{
 const r=buildMarketingReport(records,spend,filter);
 assert.equal(r.totals.submitted,6,'archived and out-of-range registrations excluded');
 assert.equal(r.totals.approved,2);assert.equal(r.totals.receiptSubmitted,2);assert.equal(r.totals.rejected,1);assert.equal(r.totals.awaitingPayment,1);
 assert.equal(r.totals.archived,1);
 assert.equal(r.totals.revenue,198,'90 + 108; archived approval excluded');
 assert.equal(r.totals.conversionRate,33.33);
});
test('approval-date basis counts approvals in range regardless of registration date',()=>{
 const r=buildMarketingReport(records,spend,{...filter,basis:'approval'});
 assert.equal(r.totals.approved,3);assert.equal(r.totals.revenue,288);
});
test('spend in range only; cost per paid registration and ROAS',()=>{
 const r=buildMarketingReport(records,spend,filter);
 assert.equal(r.totals.spend,190);assert.equal(r.totals.cppr,95);assert.equal(r.totals.roas,1.04);
 const meta=r.byChannel.find(c=>c.key==='meta')!;assert.equal(meta.spend,150);assert.equal(meta.approved,2);assert.equal(meta.revenue,198);assert.equal(meta.cppr,75);assert.equal(meta.roas,1.32);
 const tiktok=r.byChannel.find(c=>c.key==='tiktok')!;assert.equal(tiktok.approved,0);assert.equal(tiktok.cppr,null);assert.equal(tiktok.roas,0);
});
test('campaign spend matches utm_campaign case-insensitively; creative needs campaign + content',()=>{
 const r=buildMarketingReport(records,spend,filter);
 const c=r.byCampaign.find(x=>x.key==='pakar2026_broad_national')!;assert.equal(c.spend,150);assert.equal(c.registrations,3);assert.equal(c.approved,2);
 const creative=r.byCreative.find(x=>x.key==='pakar2026_broad_national|poster01')!;assert.equal(creative.spend,100);assert.equal(creative.registrations,2);assert.equal(creative.approved,1);
});
test('attribution coverage separates captured, no consent and not captured',()=>{
 assert.deepEqual(buildMarketingReport(records,spend,filter).coverage,{captured:4,noConsent:1,notCaptured:1});
 assert.equal(channelOf(records[4]),'no_consent');assert.equal(channelOf(records[5]),'not_captured');
});
test('combo revenue is allocated by list price across modules, delivery mode and derived location',()=>{
 const r=buildMarketingReport(records,spend,filter);
 const slaid=r.byModule.find(m=>m.key==='slaid')!;assert.equal(slaid.revenue,27,'108 × 30/120');assert.equal(slaid.approved,1);
 const game=r.byModule.find(m=>m.key==='ai-game-builder')!;assert.equal(game.revenue,171,'90 + 108 × 90/120');
 assert.equal(r.byMode.find(m=>m.key==='online')!.revenue,27);assert.equal(r.byMode.find(m=>m.key==='physical')!.revenue,171);
 assert.equal(r.byLocation.find(m=>m.key==='larkin')!.revenue,81);assert.equal(r.byLocation.find(m=>m.key==='medini')!.revenue,90);
 const total=r.byModule.reduce((s,m)=>s+m.revenue,0);assert.equal(Math.round(total*100)/100,r.totals.revenue);
});
test('daily trend includes registrations, approvals and spend',()=>{
 const d=buildMarketingReport(records,spend,filter).daily;
 assert.deepEqual(d.find(x=>x.date==='2026-12-01'),{date:'2026-12-01',registrations:6,approved:2,revenue:198,spend:100});
});
test('CSV export is spreadsheet-safe',()=>{
 const csv=reportCsv([{key:'x',label:'=HYPERLINK("x")',registrations:1,approved:1,revenue:1,spend:0,cppr:null,roas:null}],'Kempen');
 assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
});
test('spend CSV import validates every row and rejects unsafe values',()=>{
 const ok=parseSpendCsv('date,platform,campaign,content,amount,note\n2026-12-01,Meta,pakar2026_broad_national,poster01,RM150.50,first week\n2026-12-02,tiktok,pakar2026_online,,40,');
 assert.equal(ok.errors.length,0);assert.equal(ok.rows.length,2);assert.equal(ok.rows[0].platform,'meta');assert.equal(ok.rows[0].amount,150.5);
 const bad=parseSpendCsv('2026-13-01,meta,x,,1,\n2026-12-01,facebook,x,,1,\n2026-12-01,meta,<script>,,1,\n2026-12-01,meta,x,,,');
 assert.equal(bad.rows.length,0);assert.equal(bad.errors.length,4);
});
