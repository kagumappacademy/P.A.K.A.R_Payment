/** Manual advertising spend (P4). Entered by Admin or imported from a simple CSV; no ad-platform API. */
import {z} from 'zod';

const LABEL=/^[A-Za-z0-9 _.+\-|:]{1,100}$/;
export const adSpendSchema=z.object({
 date:z.iso.date(),
 platform:z.enum(['meta','tiktok','google','other']),
 campaign:z.string().trim().regex(LABEL,'Nama kempen: huruf, nombor dan _ . - sahaja (sama seperti utm_campaign).'),
 content:z.string().trim().max(100).refine(v=>!v||LABEL.test(v),'Kreatif: huruf, nombor dan _ . - sahaja (sama seperti utm_content).').default(''),
 amount:z.number().min(0).max(1_000_000),
 note:z.string().trim().max(200).default('')
}).strict();
export type AdSpendInput=z.output<typeof adSpendSchema>;

export const CSV_TEMPLATE='date,platform,campaign,content,amount,note\n2026-12-01,meta,pakar2026_broad_national,poster01,150.00,\n';

/** Parses `date,platform,campaign,content,amount,note`. Every row must be valid or nothing is imported. */
export function parseSpendCsv(text:string):{rows:AdSpendInput[];errors:string[]}{
 const lines=text.replace(/^﻿/,'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
 const rows:AdSpendInput[]=[],errors:string[]=[];
 if(!lines.length)return {rows,errors:['Tiada data.']};
 const header=lines[0].toLowerCase().split(',').map(h=>h.trim());
 const body=header[0]==='date'?lines.slice(1):lines;
 if(body.length>500)return {rows,errors:['Maksimum 500 baris setiap import.']};
 body.forEach((line,index)=>{
  const [date='',platform='',campaign='',content='',amount='',...note]=line.split(',').map(c=>c.trim().replace(/^"|"$/g,''));
  const parsed=adSpendSchema.safeParse({date,platform:platform.toLowerCase(),campaign,content,amount:Number(amount.replace(/^RM/i,'')),note:note.join(',')});
  if(parsed.success&&amount!=='')rows.push(parsed.data);else errors.push(`Baris ${index+(header[0]==='date'?2:1)}: ${parsed.success?'jumlah kosong':parsed.error.issues.map(i=>`${i.path.join('.')||'baris'} ${i.message}`).join('; ')}`);
 });
 return {rows,errors};
}
