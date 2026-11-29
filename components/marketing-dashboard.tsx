'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {AlertTriangle,BarChart3,CalendarDays,CheckCircle2,CircleDollarSign,Download,ExternalLink,Info,Megaphone,Plus,RefreshCw,Target,Trash2,TrendingUp,Trophy,Upload,Wallet,X} from 'lucide-react';
import type {MarketingReport,Row,SpendRow} from '@/lib/marketing-report';
import {reportCsv} from '@/lib/marketing-report';
import {CSV_TEMPLATE} from '@/lib/ad-spend';
import {money} from '@/lib/pricing';
import {Localized,usePreferences} from './preferences';
import {api,Notice} from './ui';

type Data={report:MarketingReport;spend:SpendRow[];canManageSpend:boolean};
type Basis='registration'|'approval';
type Filter={from:string;to:string;basis:Basis};
type TableKey='byChannel'|'byCampaign'|'byCreative'|'byModule'|'byMode'|'byLocation'|'daily';
const TABLES:{key:TableKey;label:string;hint:string;empty:string}[]=[
 {key:'byChannel',label:'Saluran',hint:'Sumber kempen terakhir (bukan terus) yang direkodkan dengan persetujuan analitik.',empty:'Belum ada pendaftaran dalam tempoh ini.'},
 {key:'byCampaign',label:'Kempen',hint:'Dipadankan dengan utm_campaign. Perbelanjaan dikira apabila nama kempen sama.',empty:'Belum ada kempen direkod. Pastikan pautan iklan menggunakan utm_campaign.'},
 {key:'byCreative',label:'Kreatif',hint:'Memerlukan utm_campaign dan utm_content dalam pautan iklan.',empty:'Belum ada kreatif direkod. Tambah utm_content pada pautan iklan untuk membandingkan poster.'},
 {key:'byModule',label:'Modul',hint:'Pendaftaran kombo dikira dalam setiap modul; hasil dibahagikan mengikut harga senarai.',empty:'Belum ada pendaftaran modul dalam tempoh ini.'},
 {key:'byMode',label:'Online / fizikal',hint:'Mengikut jenis sesi yang dipilih.',empty:'Belum ada pendaftaran dalam tempoh ini.'},
 {key:'byLocation',label:'Lokasi',hint:'Diterbitkan daripada nama lokasi sesi.',empty:'Belum ada pendaftaran dalam tempoh ini.'},
 {key:'daily',label:'Harian',hint:'Terkini di atas. Tarikh mengikut waktu Malaysia.',empty:'Belum ada aktiviti dalam tempoh ini.'}
];
const PLATFORMS={meta:'Meta',tiktok:'TikTok',google:'Google',other:'Lain-lain'} as const;
const pct=(n:number|null)=>n===null?'—':`${n.toFixed(1)}%`;
const ratio=(n:number|null)=>n===null?'—':`${n.toFixed(2)}×`;
const rm=(n:number|null)=>n===null?'—':money(n);
const myToday=()=>new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
const shift=(date:string,days:number)=>new Date(Date.parse(date+'T00:00:00Z')+days*86400e3).toISOString().slice(0,10);
const ALL_FROM='2025-01-01';
const PRESETS=[{label:'Hari ini',days:0},{label:'7 hari',days:6},{label:'30 hari',days:29},{label:'Semua',days:null}] as const;
const fmtDate=(d:string)=>new Date(d+'T00:00:00Z').toLocaleDateString('ms-MY',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

function download(name:string,text:string){const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}

export function MarketingDashboard(){
 const {t}=usePreferences();
 const today=myToday();
 const [filter,setFilter]=useState<Filter>({from:shift(today,-29),to:today,basis:'registration'});
 const [data,setData]=useState<Data|null>(null),[table,setTable]=useState<TableKey>('byChannel'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const request=useRef(0);
 const load=useCallback(async(f:Filter)=>{if(!f.from||!f.to||f.from>f.to)return;const id=++request.current;setBusy(true);setError('');try{const d=await api<Data>('/api/staff/marketing?'+new URLSearchParams(f));if(id===request.current)setData(d);}catch(e){if(id===request.current)setError((e as Error).message);}finally{if(id===request.current)setBusy(false);}},[]);
 useEffect(()=>{const timer=setTimeout(()=>load(filter),250);return()=>clearTimeout(timer);},[filter,load]);
 const r=data?.report,tt=r?.totals,cov=r?.coverage,covTotal=cov?cov.captured+cov.noConsent+cov.notCaptured:0,covRate=covTotal&&cov?cov.captured/covTotal*100:null;
 const cohortApproved=tt?Math.max(0,tt.submitted-tt.awaitingPayment-tt.receiptSubmitted-tt.rejected):0;
 const activePreset=PRESETS.find(p=>filter.to===today&&filter.from===(p.days===null?ALL_FROM:shift(today,-p.days)))?.label;
 const tableInfo=TABLES.find(x=>x.key===table)!;

 function exportTable(){if(!r)return;const name=`pakar-${table}-${r.filter.from}-${r.filter.to}.csv`;
  if(table==='daily'){const cell=(v:unknown)=>`"${String(v).replace(/"/g,'""')}"`;download(name,'﻿'+[['Tarikh','Pendaftaran','Berbayar disahkan','Hasil direkod (RM)','Perbelanjaan (RM)'],...r.daily.map(d=>[d.date,d.registrations,d.approved,d.revenue.toFixed(2),d.spend.toFixed(2)])].map(l=>l.map(cell).join(',')).join('\r\n'));}
  else download(name,reportCsv(r[table] as Row[],tableInfo.label));}

 // Short, actionable notes for the daily check. Derived only from the report already loaded.
 const notes:{tone:'good'|'warn'|'info';icon:typeof Info;text:string}[]=[];
 if(r&&tt&&cov){
  const best=[...r.byCampaign].filter(c=>c.approved>0).sort((a,b)=>b.approved-a.approved||b.revenue-a.revenue)[0];
  if(best)notes.push({tone:'good',icon:Trophy,text:`Kempen terbaik: ${best.label} — ${best.approved} berbayar disahkan, ${money(best.revenue)}${best.cppr!==null?`, kos ${money(best.cppr)} setiap berbayar`:''}.`});
  if(tt.receiptSubmitted>0)notes.push({tone:'info',icon:Info,text:`${tt.receiptSubmitted} resit menunggu semakan Finance. Berbayar disahkan akan bertambah selepas disemak.`});
  for(const c of r.byCampaign.filter(c=>c.spend>0&&c.approved===0).sort((a,b)=>b.spend-a.spend).slice(0,2))notes.push({tone:'warn',icon:AlertTriangle,text:`${c.label}: ${money(c.spend)} dibelanjakan, belum ada bayaran disahkan.`});
  if(tt.submitted>0&&tt.spend===0)notes.push({tone:'info',icon:Wallet,text:'Tiada perbelanjaan iklan direkod untuk tempoh ini, jadi kos setiap berbayar dan ROAS belum dapat dikira.'});
  if(covTotal>=5&&covRate!==null&&covRate<50)notes.push({tone:'warn',icon:AlertTriangle,text:`Hanya ${covRate.toFixed(0)}% pendaftaran mempunyai sumber kempen. Angka saluran adalah anggaran minimum.`});
 }

 return <Localized><section className="mkt" aria-busy={busy}>
  <form className="mkt-toolbar admin-card" onSubmit={e=>{e.preventDefault();load(filter);}}>
   <div className="mkt-presets" role="group" aria-label={t('Julat tarikh')}>{PRESETS.map(p=><button key={p.label} type="button" aria-pressed={activePreset===p.label} onClick={()=>setFilter({...filter,to:today,from:p.days===null?ALL_FROM:shift(today,-p.days)})}>{p.label}</button>)}</div>
   <div className="mkt-range"><CalendarDays size={17} aria-hidden="true"/><input type="date" aria-label={t('Dari')} value={filter.from} max={filter.to} onChange={e=>e.target.value&&setFilter({...filter,from:e.target.value})}/><span aria-hidden="true">–</span><input type="date" aria-label={t('Hingga')} value={filter.to} min={filter.from} max={today} onChange={e=>e.target.value&&setFilter({...filter,to:e.target.value})}/></div>
   <div className="mkt-basis" role="group" aria-label={t('Kira bayaran mengikut')}><span>{t('Kira bayaran ikut')}</span>{([['registration','Tarikh daftar'],['approval','Tarikh lulus']] as const).map(([k,l])=><button key={k} type="button" aria-pressed={filter.basis===k} onClick={()=>setFilter({...filter,basis:k})}>{l}</button>)}</div>
   <button type="submit" className="icon-button mkt-refresh" aria-label={t('Muat semula')} title={t('Muat semula')} disabled={busy}><RefreshCw size={17} className={busy?'spin':''}/></button>
  </form>
  {error&&<Notice error>{error}</Notice>}{message&&<Notice>{message}</Notice>}
  {!r||!tt||!cov?<div className="admin-card empty-state">{busy?'Memuatkan laporan...':'Laporan belum dimuatkan.'}</div>:<>
   <p className="mkt-period">{fmtDate(r.filter.from)} – {fmtDate(r.filter.to)} · {r.filter.basis==='approval'?t('bayaran dikira mengikut tarikh kelulusan'):t('bayaran dikira mengikut tarikh pendaftaran')}</p>

   <div className="mkt-kpis">
    <section className="mkt-hero" aria-label={t('Hasil kempen')}>
     <div className="mkt-hero-main"><span className="mkt-label"><CheckCircle2 size={18}/>Berbayar disahkan</span><strong className="mkt-paid">{tt.approved}</strong><small>daripada {tt.submitted} pendaftaran · {pct(tt.conversionRate)} penukaran</small></div>
     <div className="mkt-hero-main"><span className="mkt-label"><CircleDollarSign size={18}/>Hasil direkod</span><strong className="mkt-revenue">{money(tt.revenue)}</strong><small>Diluluskan staf, bukan penyesuaian bank</small></div>
    </section>
    <div className="mkt-metric amber"><span className="mkt-label"><Megaphone size={17}/>Perbelanjaan iklan</span><strong>{money(tt.spend)}</strong><small>Dimasukkan secara manual</small></div>
    <div className="mkt-metric purple"><span className="mkt-label"><Target size={17}/>Kos / berbayar</span><strong>{rm(tt.cppr)}</strong><small>{tt.cppr===null?(tt.spend>0?'Belum ada berbayar disahkan':'Perlukan perbelanjaan'):'Perbelanjaan ÷ berbayar disahkan'}</small></div>
    <div className={`mkt-metric ${tt.roas!==null&&tt.roas>=1?'green':'cyan'}`}><span className="mkt-label"><TrendingUp size={17}/>ROAS</span><strong>{ratio(tt.roas)}</strong><small>{tt.roas===null?'Perlukan perbelanjaan':tt.roas>=1?'Hasil melebihi perbelanjaan':'Hasil belum menampung perbelanjaan'}</small></div>
   </div>

   {notes.length>0&&<ul className="mkt-notes" aria-label={t('Perlu perhatian')}>{notes.slice(0,4).map((n,i)=><li key={i} className={n.tone}><n.icon size={17} aria-hidden="true"/><span data-no-translate={n.text.includes('_')?'true':undefined}>{n.text}</span></li>)}</ul>}

   <div className="mkt-secondary">
    <section className="admin-card mkt-funnel"><div className="mkt-card-head"><h2>Status pendaftaran</h2><span><b>{tt.submitted}</b> pendaftaran</span></div>
     <div className="mkt-stack" role="img" aria-label={`${tt.awaitingPayment} menunggu bayaran, ${tt.receiptSubmitted} resit dihantar, ${cohortApproved} diluluskan, ${tt.rejected} ditolak`}>{tt.submitted>0?[['amber',tt.awaitingPayment],['cyan',tt.receiptSubmitted],['green',cohortApproved],['red',tt.rejected]].map(([tone,n])=>Number(n)>0&&<span key={tone as string} className={tone as string} style={{flexGrow:Number(n)}}/>):<span className="empty"/>}</div>
     <ul className="mkt-legend"><li className="amber">Menunggu bayaran <b>{tt.awaitingPayment}</b></li><li className="cyan">Resit dihantar <b>{tt.receiptSubmitted}</b></li><li className="green">Diluluskan <b>{cohortApproved}</b></li><li className="red">Ditolak <b>{tt.rejected}</b></li></ul>
     {tt.archived>0&&<p className="mkt-muted">{tt.archived} pendaftaran diarkib tidak dikira.</p>}
    </section>
    <section className="admin-card mkt-coverage"><div className="mkt-card-head"><h2>Liputan atribusi</h2><span><b>{pct(covRate)}</b></span></div>
     <div className="mkt-bar" role="progressbar" aria-label={t('Liputan atribusi')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(covRate??0)}><span style={{width:`${covRate??0}%`}}/></div>
     <ul className="mkt-legend"><li className="cyan">Sumber direkod <b>{cov.captured}</b></li><li className="muted">Tiada persetujuan analitik <b>{cov.noConsent}</b></li><li className="muted">Tidak direkod <b>{cov.notCaptured}</b></li></ul>
    </section>
   </div>

   <section className="admin-card mkt-breakdown">
    <div className="mkt-card-head"><div><h2>Pecahan prestasi</h2><p>{tableInfo.hint}</p></div><button type="button" className="button button-secondary button-small" onClick={exportTable}><Download size={15}/>CSV</button></div>
    <div className="mkt-tabs" role="tablist" aria-label={t('Pecahan laporan')}>{TABLES.map(x=><button key={x.key} type="button" role="tab" aria-selected={table===x.key} onClick={()=>setTable(x.key)}>{x.label}</button>)}</div>
    {table==='daily'?(r.daily.length?<DailyTable rows={[...r.daily].reverse()}/>:<Empty text={tableInfo.empty}/>)
     :(r[table] as Row[]).length?<BreakdownTable rows={r[table] as Row[]} label={tableInfo.label} totalApproved={tt.approved} code={table==='byCampaign'||table==='byCreative'}/>:<Empty text={tableInfo.empty}/>}
   </section>

   <SpendPanel data={data!} onChanged={async msg=>{setMessage('');await load(filter);setMessage(msg);}} onError={setError}/>

   <footer className="mkt-foot">
    <details><summary><Info size={15}/>Cara membaca angka</summary><ul>
     <li><b>Berbayar disahkan</b>: pendaftaran yang status semasanya diluluskan oleh staf. Kelulusan yang dibuka semula tidak dikira.</li>
     <li><b>Hasil direkod</b>: jumlah pendaftaran yang diluluskan. Ia bukan penyesuaian akaun bank.</li>
     <li><b>Kos / berbayar</b> = perbelanjaan ÷ berbayar disahkan. <b>ROAS</b> = hasil direkod ÷ perbelanjaan; melebihi 1.00× bermakna hasil menampung kos iklan.</li>
     <li>Saluran dan kempen hanya diketahui bagi pelawat yang membenarkan analitik, jadi angka saluran ialah anggaran minimum.</li>
    </ul></details>
    <a className="text-link" href="https://analytics.google.com/" target="_blank" rel="noopener noreferrer"><BarChart3 size={15}/>Trafik laman web di Google Analytics <ExternalLink size={14}/></a>
   </footer>
  </>}
 </section></Localized>;
}

function Empty({text}:{text:string}){return <div className="empty-state mkt-empty"><BarChart3 size={26} aria-hidden="true"/><p>{text}</p></div>;}

function BreakdownTable({rows,label,totalApproved,code}:{rows:Row[];label:string;totalApproved:number;code:boolean}){
 const {t}=usePreferences();
 return <div className="table-scroll"><table className="mkt-table"><thead><tr><th>{label}</th><th>Pendaftaran</th><th>Berbayar</th><th>Hasil</th><th>Perbelanjaan</th><th>Kos / berbayar</th><th>ROAS</th></tr></thead><tbody>{rows.map(x=><tr key={x.key}>
  <td className="mkt-name"><strong data-no-translate={code?'true':undefined}>{x.label}</strong>{totalApproved>0&&<span className="mkt-share" aria-hidden="true"><span style={{width:`${x.approved/totalApproved*100}%`}}/></span>}</td>
  <td data-label={t('Pendaftaran')}>{x.registrations}</td>
  <td data-label={t('Berbayar')} className={x.approved?'mkt-good':''}>{x.approved}</td>
  <td data-label={t('Hasil')}>{money(x.revenue)}</td>
  <td data-label={t('Perbelanjaan')}>{x.spend?money(x.spend):'—'}</td>
  <td data-label={t('Kos / berbayar')}>{rm(x.cppr)}</td>
  <td data-label="ROAS" className={x.roas!==null&&x.roas>=1?'mkt-good':x.roas!==null?'mkt-warn':''}>{ratio(x.roas)}</td>
 </tr>)}</tbody></table></div>;
}

function DailyTable({rows}:{rows:MarketingReport['daily']}){
 const {t}=usePreferences();const max=Math.max(1,...rows.map(d=>d.registrations));
 return <div className="table-scroll"><table className="mkt-table mkt-daily"><thead><tr><th>Tarikh</th><th>Pendaftaran</th><th>Berbayar</th><th>Hasil</th><th>Perbelanjaan</th></tr></thead><tbody>{rows.map(d=><tr key={d.date}>
  <td className="mkt-name"><strong>{fmtDate(d.date)}</strong></td>
  <td data-label={t('Pendaftaran')}><span className="mkt-inline-bar"><span style={{width:`${d.registrations/max*100}%`}}/></span>{d.registrations}</td>
  <td data-label={t('Berbayar')} className={d.approved?'mkt-good':''}>{d.approved}</td>
  <td data-label={t('Hasil')}>{money(d.revenue)}</td>
  <td data-label={t('Perbelanjaan')}>{d.spend?money(d.spend):'—'}</td>
 </tr>)}</tbody></table></div>;
}

function SpendPanel({data,onChanged,onError}:{data:Data;onChanged:(message:string)=>Promise<void>;onError:(message:string)=>void}){
 const {t}=usePreferences();
 const blank={date:myToday(),platform:'meta' as keyof typeof PLATFORMS,campaign:'',content:'',amount:'',note:''};
 const [form,setForm]=useState(blank),[csv,setCsv]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState<'add'|'import'|null>(null),[showAll,setShowAll]=useState(false);
 const LIMIT=8,visible=showAll?data.spend:data.spend.slice(0,LIMIT);
 const total=data.spend.reduce((s,x)=>s+x.amount,0);
 async function run(action:()=>Promise<string>){setBusy(true);onError('');try{await onChanged(await action());}catch(e){onError((e as Error).message);}finally{setBusy(false);}}
 const add=(e:React.FormEvent)=>{e.preventDefault();run(async()=>{await api('/api/admin/marketing/spend',{method:'POST',body:JSON.stringify({...form,amount:Number(form.amount)})});setForm({...blank,date:form.date,platform:form.platform});return 'Perbelanjaan disimpan.';});};
 const importCsv=()=>run(async()=>{const res=await api<{count:number}>('/api/admin/marketing/spend/import',{method:'POST',body:JSON.stringify({csv})});setCsv('');setOpen(null);return `${res.count} baris perbelanjaan diimport.`;});
 const remove=(row:SpendRow)=>{if(!confirm(`Padam perbelanjaan ${row.date} · ${row.campaign} · ${money(row.amount)}?`))return;run(async()=>{await api('/api/admin/marketing/spend/delete',{method:'POST',body:JSON.stringify({id:row.id})});return 'Perbelanjaan dipadam.';});};
 const toggle=(panel:'add'|'import')=>setOpen(open===panel?null:panel);
 return <section className="admin-card mkt-spend">
  <div className="mkt-card-head"><div><h2>Perbelanjaan iklan</h2><p>{money(total)} dalam tempoh ini · {data.spend.length} rekod</p></div>
   {data.canManageSpend?<div className="mkt-actions"><button type="button" className={`button button-small ${open==='add'?'':'button-secondary'}`} aria-expanded={open==='add'} onClick={()=>toggle('add')}>{open==='add'?<X size={15}/>:<Plus size={15}/>}Tambah perbelanjaan</button><button type="button" className={`button button-small ${open==='import'?'':'button-secondary'}`} aria-expanded={open==='import'} onClick={()=>toggle('import')}>{open==='import'?<X size={15}/>:<Upload size={15}/>}Import CSV</button></div>
   :<span className="mkt-badge">Paparan sahaja</span>}
  </div>
  {data.canManageSpend&&open==='add'&&<form className="mkt-panel mkt-spend-form" onSubmit={add}>
   <label className="field"><span>Tarikh</span><input type="date" required value={form.date} max={myToday()} onChange={e=>setForm({...form,date:e.target.value})}/></label>
   <label className="field"><span>Platform</span><select value={form.platform} onChange={e=>setForm({...form,platform:e.target.value as keyof typeof PLATFORMS})}>{Object.entries(PLATFORMS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   <label className="field"><span>Jumlah (RM)</span><input required type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})}/></label>
   <label className="field mkt-wide"><span>Kempen (utm_campaign)</span><input required value={form.campaign} onChange={e=>setForm({...form,campaign:e.target.value})} placeholder="pakar2026_broad_national"/></label>
   <label className="field"><span>Kreatif (pilihan)</span><input value={form.content} onChange={e=>setForm({...form,content:e.target.value})} placeholder="poster01"/></label>
   <label className="field mkt-wide"><span>Nota (pilihan)</span><input maxLength={200} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></label>
   <div className="mkt-panel-actions"><button className="button button-small" disabled={busy}><Plus size={15}/>Simpan</button><small>Nama kempen mesti sama dengan utm_campaign dalam pautan iklan.</small></div>
  </form>}
  {data.canManageSpend&&open==='import'&&<div className="mkt-panel mkt-import">
   <p>Lajur: <code>date,platform,campaign,content,amount,note</code>. Semua baris mesti sah atau tiada yang diimport (maksimum 500 baris).</p>
   <div className="mkt-import-row"><label className="field"><span>Fail CSV</span><input type="file" accept=".csv,text/csv" onChange={async e=>{const f=e.target.files?.[0];if(f)setCsv(await f.text());}}/></label><button type="button" className="text-link" onClick={()=>download('pakar-templat-perbelanjaan.csv',CSV_TEMPLATE)}><Download size={14}/>Muat turun templat</button></div>
   <label className="field"><span>Atau tampal kandungan CSV</span><textarea rows={4} value={csv} onChange={e=>setCsv(e.target.value)} placeholder={CSV_TEMPLATE}/></label>
   <div className="mkt-panel-actions"><button type="button" className="button button-small" disabled={busy||!csv.trim()} onClick={importCsv}><Upload size={15}/>Import</button></div>
  </div>}
  {data.spend.length?<div className="table-scroll"><table className="mkt-table mkt-spend-table"><thead><tr><th>Kempen</th><th>Tarikh</th><th>Platform</th><th>Kreatif</th><th>Jumlah</th>{data.canManageSpend&&<th><span className="mkt-sr">Tindakan</span></th>}</tr></thead><tbody>{visible.map(s=><tr key={s.id}>
   <td className="mkt-name"><strong data-no-translate="true">{s.campaign}</strong>{s.note&&<small data-no-translate="true">{s.note}</small>}</td>
   <td data-label={t('Tarikh')}>{fmtDate(s.date)}</td><td data-label={t('Platform')}>{PLATFORMS[s.platform]}</td><td data-label={t('Kreatif')} data-no-translate="true">{s.content||'—'}</td><td data-label={t('Jumlah')}><b>{money(s.amount)}</b></td>
   {data.canManageSpend&&<td className="mkt-row-action"><button type="button" className="icon-button mkt-delete" disabled={busy} onClick={()=>remove(s)} aria-label={`${t('Padam')} ${s.campaign} ${s.date}`} title={t('Padam')}><Trash2 size={15}/></button></td>}
  </tr>)}</tbody></table>{data.spend.length>LIMIT&&<button type="button" className="text-link mkt-more" onClick={()=>setShowAll(!showAll)}>{showAll?'Tunjuk terkini sahaja':`Tunjuk semua (${data.spend.length})`}</button>}</div>
  :<div className="empty-state mkt-empty"><Wallet size={26} aria-hidden="true"/><p>{data.canManageSpend?'Belum ada perbelanjaan untuk tempoh ini. Klik "Tambah perbelanjaan" untuk merekod jumlah daripada Ads Manager.':'Belum ada perbelanjaan direkod untuk tempoh ini.'}</p></div>}
 </section>;
}
