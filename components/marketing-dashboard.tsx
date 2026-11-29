'use client';
import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import {Download,ExternalLink,RefreshCw,Trash2,Upload,Plus} from 'lucide-react';
import type {MarketingReport,Row,SpendRow} from '@/lib/marketing-report';
import {reportCsv} from '@/lib/marketing-report';
import {CSV_TEMPLATE} from '@/lib/ad-spend';
import {money} from '@/lib/pricing';
import {Brand} from './header';
import {LogoutButton} from './logout-button';
import {Localized,PreferenceControls} from './preferences';
import {api,Notice} from './ui';

type Data={report:MarketingReport;spend:SpendRow[];canManageSpend:boolean};
type TableKey='byChannel'|'byCampaign'|'byCreative'|'byModule'|'byMode'|'byLocation'|'daily';
const TABLES:{key:TableKey;label:string}[]=[{key:'byChannel',label:'Saluran'},{key:'byCampaign',label:'Kempen'},{key:'byCreative',label:'Kreatif'},{key:'byModule',label:'Modul'},{key:'byMode',label:'Online / fizikal'},{key:'byLocation',label:'Lokasi'},{key:'daily',label:'Harian'}];
const PLATFORMS={meta:'Meta',tiktok:'TikTok',google:'Google',other:'Lain-lain'} as const;
const pct=(n:number|null)=>n===null?'—':`${n.toFixed(1)}%`;
const ratio=(n:number|null)=>n===null?'—':`${n.toFixed(2)}×`;
const rm=(n:number|null)=>n===null?'—':money(n);

function download(name:string,text:string){const url=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);}

export function MarketingDashboard({role}:{role:'admin'|'finance'}){
 const [filter,setFilter]=useState({from:'',to:'',basis:'registration' as 'registration'|'approval'});
 const [data,setData]=useState<Data|null>(null),[table,setTable]=useState<TableKey>('byChannel'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const load=useCallback(async(f=filter)=>{setBusy(true);setError('');try{const q=new URLSearchParams({basis:f.basis,...(f.from?{from:f.from}:{}),...(f.to?{to:f.to}:{})});const d=await api<Data>('/api/staff/marketing?'+q);setData(d);setFilter({from:d.report.filter.from,to:d.report.filter.to,basis:d.report.filter.basis});}catch(e){setError((e as Error).message);}finally{setBusy(false);}},[filter]);
 useEffect(()=>{load();},[]);
 const r=data?.report,t=r?.totals,cov=r?.coverage,covTotal=cov?cov.captured+cov.noConsent+cov.notCaptured:0;
 const cards=t&&cov?[
  {label:'Pendaftaran',value:String(t.submitted),hint:'Dihantar dalam tempoh (tidak termasuk diarkib)'},
  {label:'Berbayar disahkan',value:String(t.approved),hint:'Status semasa: diluluskan oleh staf'},
  {label:'Hasil direkod',value:money(t.revenue),hint:'Jumlah pendaftaran diluluskan (bukan penyesuaian bank)'},
  {label:'Kadar penukaran',value:pct(t.conversionRate),hint:'Pendaftaran yang kini diluluskan'},
  {label:'Perbelanjaan iklan',value:money(t.spend),hint:'Dimasukkan secara manual'},
  {label:'Kos / pendaftaran berbayar',value:rm(t.cppr),hint:'Perbelanjaan ÷ berbayar disahkan'},
  {label:'ROAS',value:ratio(t.roas),hint:'Hasil direkod ÷ perbelanjaan'},
  {label:'Liputan atribusi',value:covTotal?pct(cov.captured/covTotal*100):'—',hint:`${cov.captured} direkod · ${cov.noConsent} tiada persetujuan · ${cov.notCaptured} tidak direkod`}
 ]:[];
 function exportTable(){if(!r)return;const label=TABLES.find(x=>x.key===table)!.label;const name=`pakar-${table}-${r.filter.from}-${r.filter.to}.csv`;
  if(table==='daily'){const cell=(v:unknown)=>`"${String(v).replace(/"/g,'""')}"`;download(name,'﻿'+[['Tarikh','Pendaftaran','Berbayar disahkan','Hasil direkod (RM)','Perbelanjaan (RM)'],...r.daily.map(d=>[d.date,d.registrations,d.approved,d.revenue.toFixed(2),d.spend.toFixed(2)])].map(l=>l.map(cell).join(',')).join('\r\n'));}
  else download(name,reportCsv(r[table] as Row[],label));}
 return <Localized><main id="main" className="finance-page marketing-page"><header className="finance-header"><Brand/><div><PreferenceControls/><Link className="text-link" href={role==='admin'?'/admin':'/finance'}>Kembali ke dashboard</Link><LogoutButton/></div></header>
  <div className="finance-heading"><div><span className="eyebrow">PEMASARAN</span><h1>Prestasi kempen</h1><p>Pendaftaran dan bayaran disahkan mengikut sumber kempen. Data daripada pangkalan data pendaftaran.</p></div><button className="button button-secondary" disabled={busy} onClick={()=>load()}><RefreshCw size={17}/>Muat semula</button></div>
  <form className="admin-card marketing-filter" onSubmit={e=>{e.preventDefault();load();}}>
   <label className="field"><span>Dari</span><input type="date" value={filter.from} max={filter.to||undefined} onChange={e=>setFilter({...filter,from:e.target.value})}/></label>
   <label className="field"><span>Hingga</span><input type="date" value={filter.to} min={filter.from||undefined} onChange={e=>setFilter({...filter,to:e.target.value})}/></label>
   <label className="field"><span>Kira bayaran mengikut</span><select value={filter.basis} onChange={e=>setFilter({...filter,basis:e.target.value as 'registration'|'approval'})}><option value="registration">Tarikh pendaftaran</option><option value="approval">Tarikh kelulusan</option></select></label>
   <button className="button" disabled={busy}>Tunjuk laporan</button>
  </form>
  {error&&<Notice error>{error}</Notice>}{message&&<Notice>{message}</Notice>}
  {!r?<p className="marketing-empty">{busy?'Memuatkan laporan...':'Tiada data.'}</p>:<>
   <div className="stats-grid marketing-stats">{cards.map(c=><div className="stat-card" key={c.label}><div><span>{c.label}</span></div><strong>{c.value}</strong><small>{c.hint}</small></div>)}</div>
   <div className="marketing-status" aria-label="Status pendaftaran"><span>Menunggu bayaran <b>{t!.awaitingPayment}</b></span><span>Resit dihantar <b>{t!.receiptSubmitted}</b></span><span>Diluluskan <b>{t!.approved}</b></span><span>Ditolak <b>{t!.rejected}</b></span><span>Diarkib <b>{t!.archived}</b></span></div>
   <section className="admin-card"><div className="marketing-table-head"><nav className="finance-tabs" aria-label="Pecahan laporan">{TABLES.map(x=><button key={x.key} type="button" aria-pressed={table===x.key} onClick={()=>setTable(x.key)}>{x.label}</button>)}</nav><button type="button" className="button button-secondary button-small" onClick={exportTable}><Download size={16}/>Muat turun CSV</button></div>
    <div className="table-scroll">{table==='daily'?<table><thead><tr><th>Tarikh</th><th>Pendaftaran</th><th>Berbayar disahkan</th><th>Hasil direkod</th><th>Perbelanjaan</th></tr></thead><tbody>{r.daily.length?r.daily.map(d=><tr key={d.date}><td>{d.date}</td><td>{d.registrations}</td><td>{d.approved}</td><td>{money(d.revenue)}</td><td>{money(d.spend)}</td></tr>):<tr><td colSpan={5}>Tiada data dalam tempoh ini.</td></tr>}</tbody></table>
     :<table><thead><tr><th>{TABLES.find(x=>x.key===table)!.label}</th><th>Pendaftaran</th><th>Berbayar disahkan</th><th>Hasil direkod</th><th>Perbelanjaan</th><th>Kos / berbayar</th><th>ROAS</th></tr></thead><tbody>{(r[table] as Row[]).length?(r[table] as Row[]).map(x=><tr key={x.key}><td data-no-translate={table==='byCampaign'||table==='byCreative'?'true':undefined}>{x.label}</td><td>{x.registrations}</td><td>{x.approved}</td><td>{money(x.revenue)}</td><td>{money(x.spend)}</td><td>{rm(x.cppr)}</td><td>{ratio(x.roas)}</td></tr>):<tr><td colSpan={7}>Tiada data dalam tempoh ini.</td></tr>}</tbody></table>}</div>
    <p className="marketing-note">{table==='byModule'||table==='byMode'||table==='byLocation'?'Pendaftaran kombo dikira dalam setiap modul; hasil dibahagikan mengikut harga senarai modul. Lokasi diterbitkan daripada nama lokasi sesi.':table==='byCreative'?'Kreatif memerlukan utm_campaign dan utm_content. Perbelanjaan dipadankan apabila kempen dan kreatif sama.':'Saluran dan kempen datang daripada sumber kempen terakhir (bukan terus) yang direkodkan dengan persetujuan analitik. Perbelanjaan dipadankan mengikut nama kempen (utm_campaign).'}</p>
   </section>
   <SpendPanel data={data!} onChanged={async msg=>{setMessage("");await load();setMessage(msg);}} onError={setError}/>
   <section className="admin-card marketing-ga"><div><h2>Trafik laman web (Google Analytics)</h2><p>Paparan halaman, sesi dan corong pendaftaran hanya dikira untuk pelawat yang membenarkan analitik. Gunakan Google Analytics untuk trafik; gunakan halaman ini untuk pendaftaran dan bayaran disahkan.</p></div><a className="button button-secondary" href="https://analytics.google.com/" target="_blank" rel="noopener noreferrer">Buka Google Analytics <ExternalLink size={16}/></a></section>
  </>}
 </main></Localized>;
}

function SpendPanel({data,onChanged,onError}:{data:Data;onChanged:(message:string)=>Promise<void>;onError:(message:string)=>void}){
 const today=new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
 const blank={date:today,platform:'meta' as keyof typeof PLATFORMS,campaign:'',content:'',amount:'',note:''};
 const [form,setForm]=useState(blank),[csv,setCsv]=useState(''),[busy,setBusy]=useState(false);
 async function run(action:()=>Promise<string>){setBusy(true);onError('');try{await onChanged(await action());}catch(e){onError((e as Error).message);}finally{setBusy(false);}}
 const add=(e:React.FormEvent)=>{e.preventDefault();run(async()=>{await api('/api/admin/marketing/spend',{method:'POST',body:JSON.stringify({...form,amount:Number(form.amount)})});setForm({...blank,date:form.date,platform:form.platform});return 'Perbelanjaan disimpan.';});};
 const importCsv=()=>run(async()=>{const res=await api<{count:number}>('/api/admin/marketing/spend/import',{method:'POST',body:JSON.stringify({csv})});setCsv('');return `${res.count} baris perbelanjaan diimport.`;});
 const remove=(row:SpendRow)=>{if(!confirm(`Padam perbelanjaan ${row.date} · ${row.campaign} · ${money(row.amount)}?`))return;run(async()=>{await api('/api/admin/marketing/spend/delete',{method:'POST',body:JSON.stringify({id:row.id})});return 'Perbelanjaan dipadam.';});};
 return <section className="admin-card marketing-spend"><div className="admin-card-title"><div><h2>Perbelanjaan iklan</h2><p>{data.canManageSpend?'Masukkan jumlah daripada Meta Ads Manager atau TikTok Ads Manager. Nama kempen mesti sama dengan utm_campaign.':'Paparan sahaja. Hanya Admin boleh menambah atau memadam perbelanjaan.'}</p></div></div>
  {data.canManageSpend&&<><form className="marketing-spend-form" onSubmit={add}>
   <label className="field"><span>Tarikh</span><input type="date" required value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></label>
   <label className="field"><span>Platform</span><select value={form.platform} onChange={e=>setForm({...form,platform:e.target.value as keyof typeof PLATFORMS})}>{Object.entries(PLATFORMS).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
   <label className="field"><span>Kempen (utm_campaign)</span><input required value={form.campaign} onChange={e=>setForm({...form,campaign:e.target.value})} placeholder="pakar2026_broad_national"/></label>
   <label className="field"><span>Kreatif (utm_content, pilihan)</span><input value={form.content} onChange={e=>setForm({...form,content:e.target.value})} placeholder="poster01"/></label>
   <label className="field"><span>Jumlah (RM)</span><input required type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})}/></label>
   <label className="field"><span>Nota (pilihan)</span><input maxLength={200} value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></label>
   <button className="button" disabled={busy}><Plus size={16}/>Tambah</button>
  </form>
  <details className="marketing-import"><summary>Import CSV</summary><p>Lajur: <code>date,platform,campaign,content,amount,note</code>. Semua baris mesti sah atau tiada yang diimport (maksimum 500 baris).</p>
   <label className="field"><span>Fail CSV</span><input type="file" accept=".csv,text/csv" onChange={async e=>{const f=e.target.files?.[0];if(f)setCsv(await f.text());}}/></label>
   <label className="field"><span>Atau tampal kandungan CSV</span><textarea rows={5} value={csv} onChange={e=>setCsv(e.target.value)} placeholder={CSV_TEMPLATE}/></label>
   <div className="marketing-import-actions"><button type="button" className="button" disabled={busy||!csv.trim()} onClick={importCsv}><Upload size={16}/>Import</button><button type="button" className="text-link" onClick={()=>download('pakar-templat-perbelanjaan.csv',CSV_TEMPLATE)}>Muat turun templat</button></div>
  </details></>}
  <div className="table-scroll"><table><thead><tr><th>Tarikh</th><th>Platform</th><th>Kempen</th><th>Kreatif</th><th>Jumlah</th><th>Nota</th>{data.canManageSpend&&<th>Tindakan</th>}</tr></thead><tbody>{data.spend.length?data.spend.map(s=><tr key={s.id}><td>{s.date}</td><td>{PLATFORMS[s.platform]}</td><td data-no-translate="true">{s.campaign}</td><td data-no-translate="true">{s.content||'—'}</td><td>{money(s.amount)}</td><td data-no-translate="true">{s.note}</td>{data.canManageSpend&&<td><button type="button" className="text-link danger-link" disabled={busy} onClick={()=>remove(s)}><Trash2 size={15}/>Padam</button></td>}</tr>):<tr><td colSpan={data.canManageSpend?7:6}>Tiada perbelanjaan dalam tempoh ini.</td></tr>}</tbody></table></div>
 </section>;
}
