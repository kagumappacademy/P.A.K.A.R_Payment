import { NextRequest, NextResponse } from 'next/server';
import { compare } from 'bcryptjs';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z, ZodError } from 'zod';
import { db, getConfiguration, parseRegistration, rows } from '@/lib/db';
import { createSession, getAdmin, getStaff, credentialVersion, SESSION_COOKIE, FINANCE_COOKIE } from '@/lib/auth';
import { sessionSecret } from '@/lib/session-secret';
import { registrationSchema, moduleSchema, moduleSessionsSchema, registrationAvailabilitySchema, settingsSchema, interfaceTextSchema, visualDesignSchema } from '@/lib/validation';
import { calculatePrice } from '@/lib/pricing';
import { readFile, saveFile } from '@/lib/files';
import { participantGroup, receiptSnapshot } from '@/lib/receipts';
import {assertFinanceApproval,assertFinanceReopen,financeRecord,recordPaymentReview} from '@/lib/finance';
import {matchStaffCode} from '@/lib/staff-codes';
import {trackVisible} from '@/lib/tracks';
import {archiveRegistrationBatch,changeRegistrationArchive} from '@/lib/registration-records';
import {withUniqueRegistrationReference} from '@/lib/registration-references';
import {activeSessions,moduleSessions,selectModuleSessions,sessionText} from '@/lib/module-sessions';
import {paymentAvailability} from '@/lib/payment-availability';
import {registrationIsOpen} from '@/lib/registration-availability';
import type { Registration } from '@/lib/types';
import {buildMarketingReport,myDate,type SpendRow} from '@/lib/marketing-report';
import {adSpendSchema,parseSpendCsv} from '@/lib/ad-spend';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ path: string[] }> };
class HttpError extends Error { constructor(public status:number,message:string) {super(message);} }
const hash = (s:string) => createHash('sha256').update(s).digest('hex');
const accessToken = (id:string) => createHmac('sha256', sessionSecret()).update(`registration:${id}`).digest('hex');
const reply = (data:unknown,status=200) => NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});
async function rateLimit(request:NextRequest,scope:string,limit:number,windowMs=15*60*1000) {
  const ip=request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  const id=hash(`${scope}:${ip}`), now=Date.now();
  await db().execute('INSERT INTO rate_limits (id,hits,expires) VALUES (?,1,?) ON CONFLICT(id) DO UPDATE SET hits=CASE WHEN expires<? THEN 1 ELSE hits+1 END, expires=CASE WHEN expires<? THEN ? ELSE expires END',[id,now+windowMs,now,now,now+windowMs]);
  if(Number((await rows('SELECT hits FROM rate_limits WHERE id=?',[id]))[0]?.hits)>limit) throw new HttpError(429,'Terlalu banyak cubaan. Sila cuba semula selepas 15 minit.');
}
let spendTableReady=false;
/** Additive table for manual ad spend (P4); created on first use, never altered. */
async function ensureSpendTable(){
  if(spendTableReady)return;
  await db().execute("CREATE TABLE IF NOT EXISTS ad_spend (id TEXT PRIMARY KEY NOT NULL, spend_date TEXT NOT NULL, platform TEXT NOT NULL, campaign TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', amount_cents INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))");
  spendTableReady=true;
}
async function spendRows():Promise<SpendRow[]>{
  await ensureSpendTable();
  const {rows:list}=await db().execute('SELECT id,spend_date,platform,campaign,content,amount_cents,note FROM ad_spend ORDER BY spend_date DESC, created_at DESC');
  return list.map(r=>({id:String(r.id),date:String(r.spend_date),platform:String(r.platform) as SpendRow['platform'],campaign:String(r.campaign),content:String(r.content),amount:Number(r.amount_cents)/100,note:String(r.note)}));
}
async function requireAdmin() { const admin=await getAdmin(); if(!admin)throw new HttpError(401,'Sila log masuk sebagai admin.');return admin; }
async function audit(adminId:string,action:string,target:string) { await db().execute('INSERT INTO audit_logs (id,admin_id,action,target) VALUES (?,?,?,?)',[randomUUID(),adminId,action,target]); }
function verifyOrigin(request:NextRequest) {
  const origin=request.headers.get('origin');
  const requestUrl=new URL(request.url);
  const host=request.headers.get('host');
  const allowed=[requestUrl.origin,process.env.APP_URL,host?`${requestUrl.protocol}//${host}`:null].filter(Boolean);
  if(process.env.NODE_ENV!=='production') {
    const port=requestUrl.port?`:${requestUrl.port}`:'';
    allowed.push(`http://127.0.0.1${port}`,`http://localhost${port}`);
  }
  if(origin && !allowed.includes(origin))throw new HttpError(403,'Permintaan dari laman lain tidak dibenarkan.');
}
async function handle(request:NextRequest,context:Context) {
 try {
  const path=(await context.params).path; const route=path.join('/'); const method=request.method;
  if(method!=='GET') verifyOrigin(request);
  const size=Number(request.headers.get('content-length')||0);
  if(size>3.5*1024*1024)throw new HttpError(413,'Fail terlalu besar. Had muat naik ialah 3MB.');
  if(route==='config' && method==='GET') return reply(await getConfiguration());
  if(route==='auth/login' && method==='POST') {
    const input=z.object({code:z.string().regex(/^\d{6}$/)}).strict().parse(await request.json());
    await rateLimit(request,'staff-code-login',10);
    const accounts=await db().execute('SELECT id,role,code_hash FROM staff_accounts');
    const account=await matchStaffCode(input.code,accounts.rows.map(a=>({id:String(a.id),role:a.role as 'admin'|'finance',code_hash:String(a.code_hash)})));
    if(!account)throw new HttpError(401,'Kod akses tidak tepat.');
    const response=reply({ok:true,redirectTo:account.role==='admin'?'/admin':'/finance'});
    response.cookies.delete(account.role==='admin'?FINANCE_COOKIE:SESSION_COOKIE);
    response.cookies.set(account.role==='admin'?SESSION_COOKIE:FINANCE_COOKIE,await createSession(account.id,'',account.role,credentialVersion(account.code_hash)),{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'lax',path:'/',maxAge:8*60*60});return response;
  }
  if(route==='auth/logout'&&method==='POST'){const response=reply({ok:true});response.cookies.delete(SESSION_COOKIE);response.cookies.delete(FINANCE_COOKIE);return response;}
  if(path[0]==='staff'){
    const actor=await getStaff();if(!actor)throw new HttpError(401,'Sila log masuk.');
    if(route==='staff/registrations'&&method==='GET')return reply({registrations:(await rows('SELECT * FROM registrations ORDER BY created_at DESC')).map(parseRegistration).map(financeRecord)});
    if(route==='staff/marketing'&&method==='GET'){
      const q=request.nextUrl.searchParams,today=myDate(new Date().toISOString());
      const date=z.union([z.literal(''),z.iso.date()]);
      const to=date.parse(q.get('to')||'')||today,from=date.parse(q.get('from')||'')||myDate(new Date(Date.parse(to+'T00:00:00Z')-29*86400000).toISOString());
      const basis=z.enum(['registration','approval']).catch('registration').parse(q.get('basis'));
      if(from>to)throw new HttpError(400,'Tarikh mula mesti sebelum tarikh akhir.');
      const [records,spend]=await Promise.all([rows('SELECT * FROM registrations'),spendRows()]);
      return reply({report:buildMarketingReport(records.map(parseRegistration),spend,{from,to,basis}),spend:spend.filter(s=>s.date>=from&&s.date<=to),canManageSpend:actor.role==='admin'});
    }
    if((route==='staff/registrations/archive'||route==='staff/registrations/restore')&&method==='POST'){
      const input=z.object({id:z.uuid(),expectedUpdatedAt:z.string(),reason:z.string().trim().min(3).max(500).optional()}).strict().parse(await request.json());const action=route.endsWith('/restore')?'restore':'archive';
      const tx=await db().transaction('write');try{const found=await tx.execute({sql:'SELECT * FROM registrations WHERE id=?',args:[input.id]});if(!found.rows[0])throw new HttpError(404,'Pendaftaran tidak ditemui.');const record=parseRegistration(found.rows[0]);let updated;try{updated=changeRegistrationArchive(record,{...input,action},actor.role,new Date().toISOString());}catch(e){throw new HttpError(409,(e as Error).message);}
        await tx.execute({sql:'UPDATE registrations SET content=? WHERE id=?',args:[JSON.stringify(updated),input.id]});await tx.execute({sql:'INSERT INTO audit_logs(id,admin_id,action,target) VALUES(?,?,?,?)',args:[randomUUID(),actor.id,'registration.'+action,input.id]});await tx.commit();return reply({ok:true});
      }catch(e){if(!tx.closed)await tx.rollback();throw e;}finally{tx.close();}
    }throw new HttpError(404,'Halaman tidak ditemui.');
  }
  if(path[0]==='finance'){
    const actor=await getStaff();if(!actor)throw new HttpError(401,'Sila log masuk sebagai Finance.');
    if(route==='finance/registrations'&&method==='GET')return reply({registrations:(await rows("SELECT * FROM registrations WHERE json_extract(content,'$.deletedAt') IS NULL ORDER BY created_at DESC")).map(parseRegistration).map(financeRecord)});
    if(route==='finance/approve'&&method==='POST'){
      const input=z.object({items:z.array(z.object({id:z.uuid(),receiptId:z.uuid(),total:z.number().min(0)}).strict()).min(1).max(100)}).strict().parse(await request.json());
      if(new Set(input.items.map(i=>i.id)).size!==input.items.length)throw new HttpError(400,'Pilihan berulang tidak dibenarkan.');
      const tx=await db().transaction('write');let total=0;const batchId=randomUUID();
      try{for(const item of input.items){const found=await tx.execute({sql:'SELECT * FROM registrations WHERE id=?',args:[item.id]});if(!found.rows[0])throw new HttpError(409,'Pendaftaran tidak ditemui.');const record=parseRegistration(found.rows[0]);try{assertFinanceApproval(record,item);}catch(e){throw new HttpError(409,(e as Error).message);}
        const now=new Date().toISOString(),note=actor.role==='finance'?'Pembayaran disahkan oleh Finance.':'Pembayaran disahkan oleh Admin.';await tx.execute({sql:'UPDATE registrations SET status=?,content=? WHERE id=?',args:['approved',JSON.stringify({...record,status:'approved',paymentApprovedAt:now,verifiedByRole:actor.role,verifiedById:actor.id,adminNote:note,paymentHistory:recordPaymentReview(record,{action:'approved',at:now,role:actor.role,note,total:record.total,receiptId:record.receiptId,batchId})}),item.id]});
        await tx.execute({sql:'INSERT INTO audit_logs(id,admin_id,action,target) VALUES(?,?,?,?)',args:[randomUUID(),actor.id,actor.role+'.receipt.approved',item.id]});total+=record.total;}
        await tx.commit();return reply({ok:true,count:input.items.length,total:Math.round(total*100)/100,batchId});
      }catch(e){if(!tx.closed)await tx.rollback();throw e;}finally{tx.close();}
    }
    if(route==='finance/reopen'&&method==='POST'){
      const input=z.object({id:z.uuid(),receiptId:z.uuid(),total:z.number().min(0),approvedAt:z.string().nullable(),reason:z.string().trim().min(3).max(500)}).strict().parse(await request.json());
      const tx=await db().transaction('write');
      try{const found=await tx.execute({sql:'SELECT * FROM registrations WHERE id=?',args:[input.id]});if(!found.rows[0])throw new HttpError(409,'Pendaftaran tidak ditemui.');const record=parseRegistration(found.rows[0]);try{assertFinanceReopen(record,input);}catch(e){throw new HttpError(409,(e as Error).message);}
        const now=new Date().toISOString();await tx.execute({sql:'UPDATE registrations SET status=?,content=? WHERE id=?',args:['pending',JSON.stringify({...record,status:'pending',paymentApprovedAt:undefined,verifiedByRole:undefined,verifiedById:undefined,adminNote:input.reason,paymentHistory:recordPaymentReview(record,{action:'reopened',at:now,role:actor.role,note:input.reason,total:record.total,receiptId:record.receiptId})}),input.id]});
        await tx.execute({sql:'INSERT INTO audit_logs(id,admin_id,action,target) VALUES(?,?,?,?)',args:[randomUUID(),actor.id,actor.role+'.receipt.reopened',input.id]});await tx.commit();return reply({ok:true});
      }catch(e){if(!tx.closed)await tx.rollback();throw e;}finally{tx.close();}
    }
    throw new HttpError(404,'Halaman tidak ditemui.');
  }
  if(route==='registrations' && method==='POST') {
    await rateLimit(request,'register',20);
    const input=registrationSchema.parse(await request.json());
    const token=accessToken(input.idempotencyKey);
    const existing=(await rows('SELECT * FROM registrations WHERE id=?',[input.idempotencyKey]))[0];
    if(existing) {
      if(parseRegistration(existing).deletedAt)throw new HttpError(410,'Pendaftaran ini telah dibuang. Sila hubungi penganjur.');
      if(existing.email!==input.email)throw new HttpError(409,'Pendaftaran ini sudah wujud.');
      return reply({registration:parseRegistration(existing),accessToken:token});
    }
    const {settings,modules}=await getConfiguration();
    if(!registrationIsOpen(settings))throw new HttpError(400,'Pendaftaran program ditutup buat sementara waktu.');
    if(!trackVisible(settings,input.track))throw new HttpError(400,'Track ini tidak dibuka untuk pendaftaran.');
    const available=modules.filter(m=>m.track===input.track);
    const selected=available.filter(m=>input.moduleIds.includes(m.id));
    if(selected.length!==input.moduleIds.length)throw new HttpError(400,'Modul tidak tersedia atau tidak berada dalam track yang dipilih.');
    let moduleSnapshots:Registration['modules'];try{moduleSnapshots=selectModuleSessions(selected,input.sessionSelections);}catch(error){throw new HttpError(400,(error as Error).message);}
    const price=calculatePrice(selected.map(m=>m.price),settings,available.filter(module=>activeSessions(module).length>0).length);
    if(Math.abs(input.expectedTotal-price.total)>0.005) throw new HttpError(409,'Harga modul telah dikemas kini. Muat semula halaman untuk melihat jumlah terkini.');
    const id=input.idempotencyKey;
    const {moduleIds: _moduleIds,sessionSelections:_sessions,consent:_consent,idempotencyKey:_key,expectedTotal:_total,...details}=input;
    try {
      const registration=await withUniqueRegistrationReference(async reference=>{
        const record={...details,id,reference,modules:moduleSnapshots,...price,status:'awaiting_payment',receiptId:null,receiptName:null,adminNote:'',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
        await db().execute('INSERT INTO registrations (id,reference,access_hash,email,status,content) VALUES (?,?,?,?,?,?)',[id,reference,hash(token),input.email,'awaiting_payment',JSON.stringify(record)]);return record;
      },async(error,reference)=>String((error as {code?:string}).code).startsWith('SQLITE_CONSTRAINT')&&!!(await rows('SELECT id FROM registrations WHERE reference=?',[reference]))[0]);
      return reply({registration,accessToken:token},201);
    }
    catch(error) {
      if(!String((error as {code?:string}).code).startsWith('SQLITE_CONSTRAINT')) throw error;
      const row=(await rows('SELECT * FROM registrations WHERE id=?',[id]))[0];
      if(!row || row.email!==input.email)throw new HttpError(409,'Sila cuba semula.');
      return reply({registration:parseRegistration(row),accessToken:token});
    }
  }
  if(route==='registrations/lookup' && method==='POST') {
    await rateLimit(request,'lookup',20);
    const {reference,email}=z.object({reference:z.string().max(40),email:z.email().max(190)}).parse(await request.json());
    const row=(await rows('SELECT * FROM registrations WHERE reference=? AND email=?',[reference.trim().toUpperCase(),email.toLowerCase().trim()]))[0];
    if(!row||parseRegistration(row).deletedAt)throw new HttpError(404,'Pendaftaran tidak ditemui. Semak nombor pendaftaran dan e-mel anda.');
    return reply({registration:parseRegistration(row),accessToken:accessToken(row.id)});
  }
  if(route==='registrations/receipt' && method==='POST') {
    await rateLimit(request,'receipt',30);
    const form=await request.formData();
    const id=z.uuid().parse(form.get('registrationId')); const token=z.string().length(64).parse(form.get('accessToken'));
    const row=(await rows('SELECT * FROM registrations WHERE id=?',[id]))[0];
    if(!row || !timingSafeEqual(Buffer.from(row.access_hash),Buffer.from(hash(token))))throw new HttpError(403,'Akses pendaftaran tidak sah.');
    if(parseRegistration(row).deletedAt)throw new HttpError(410,'Pendaftaran ini telah dibuang. Sila hubungi penganjur.');
    if(!['awaiting_payment','rejected'].includes(row.status))throw new HttpError(409,'Resit telah dihantar dan sedang atau telah disahkan.');
    const {settings}=await getConfiguration();
    if(!paymentAvailability(settings).paymentReady)throw new HttpError(400,'Maklumat pembayaran belum lengkap. Sila hubungi penganjur.');
    const file=form.get('file');if(!(file instanceof File))throw new HttpError(400,'Sila pilih fail resit.');
    const uploaded=await saveFile(file,true,id);
    const registration=parseRegistration(row);
    if(registration.deletedAt)throw new HttpError(410,'Pendaftaran ini telah dibuang. Sila hubungi penganjur.');
    const submittedAt=new Date().toISOString();
    const paymentReceipt=receiptSnapshot({...registration,paymentSubmittedAt:submittedAt},settings);
    const updated={...registration,receiptId:uploaded.id,receiptName:uploaded.name,receiptMime:uploaded.mime,paymentReceipt,paymentSubmittedAt:submittedAt,paymentApprovedAt:undefined,updatedAt:submittedAt,adminNote:'',status:'pending'};
    const result=await db().execute("UPDATE registrations SET content=?,status=? WHERE id=? AND status IN (?,?) AND json_extract(content,'$.deletedAt') IS NULL",[JSON.stringify(updated),'pending',id,'awaiting_payment','rejected']);
    if(!result.rowsAffected) { await db().execute('DELETE FROM files WHERE id=?',[uploaded.id]);throw new HttpError(409,'Status telah berubah. Sila semak semula pendaftaran.'); }
    return reply({registration:updated});
  }
  if(route==='registrations/payment-receipt' && method==='POST') {
    await rateLimit(request,'document',60);
    const input=z.object({id:z.uuid(),accessToken:z.string().length(64).optional(),format:z.enum(['json','pdf']).default('json'),language:z.enum(['bm','en']).default('bm')}).parse(await request.json());
    const row=(await rows('SELECT * FROM registrations WHERE id=?',[input.id]))[0];
    const admin=await getAdmin();
    if(!row || (!admin && (!input.accessToken || !timingSafeEqual(Buffer.from(row.access_hash),Buffer.from(hash(input.accessToken))))))throw new HttpError(403,'Akses resit pendaftaran tidak sah.');
    if(parseRegistration(row).deletedAt)throw new HttpError(410,'Pendaftaran ini telah dibuang. Sila hubungi penganjur.');
    const registration=parseRegistration(row);
    if(!registration.receiptId || registration.status==='awaiting_payment')throw new HttpError(409,'Resit pendaftaran tersedia selepas bukti pembayaran dihantar.');
    const {settings}=await getConfiguration(false,true);
    const receipt=receiptSnapshot(registration,settings);
    if(input.format==='pdf') {
      const {createPaymentReceiptPdf}=await import('@/lib/receipt-pdf');
      const pdf=await createPaymentReceiptPdf(registration,settings,input.language);
      return new NextResponse(new Uint8Array(pdf),{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${receipt.number}.pdf"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
    }
    return reply({receipt,whatsappGroupUrl:participantGroup(registration,settings)});
  }
  if(path[0]==='files' && path[1] && method==='GET') {
    const id=z.uuid().parse(path[1]);
    const meta=(await rows('SELECT is_private FROM files WHERE id=?',[id]))[0];
    if(!meta)throw new HttpError(404,'Fail tidak ditemui.');
    if(meta.is_private&&!await getStaff())throw new HttpError(401,'Sila log masuk untuk melihat resit.');
    const file=await readFile(id);if(!file)throw new HttpError(404,'Fail tidak ditemui.');
    return new NextResponse(new Uint8Array(file.buffer),{headers:{'Content-Type':file.mime,'Content-Length':String(file.buffer.length),'Content-Disposition':`inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,'Cache-Control':meta.is_private?'private, no-store':'public, max-age=31536000, immutable','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
  }
  if(path[0]==='admin') {
    const admin=await requireAdmin();
    if(route==='admin/config' && method==='GET')return reply(await getConfiguration(true,true));
    if(route==='admin/track-visibility'&&method==='PUT'){
      const input=z.object({menengah:z.boolean(),universiti:z.boolean()}).strict().parse(await request.json());
      await db().execute("UPDATE settings SET content=json_set(content,'$.tracks.menengah.visible',json(?),'$.tracks.universiti.visible',json(?)) WHERE id=1",[JSON.stringify(input.menengah),JSON.stringify(input.universiti)]);
      await audit(admin.id,'tracks.visibility','settings');return reply({ok:true});
    }
    if(route==='admin/marketing/spend'&&method==='POST'){
      const input=adSpendSchema.parse(await request.json());await ensureSpendTable();const id=randomUUID();
      await db().batch([{sql:'INSERT INTO ad_spend (id,spend_date,platform,campaign,content,amount_cents,note,created_by) VALUES (?,?,?,?,?,?,?,?)',args:[id,input.date,input.platform,input.campaign,input.content,Math.round(input.amount*100),input.note,admin.id]},{sql:'INSERT INTO audit_logs (id,admin_id,action,target) VALUES (?,?,?,?)',args:[randomUUID(),admin.id,'ad-spend.create',id]}],'write');
      return reply({ok:true,id},201);
    }
    if(route==='admin/marketing/spend/import'&&method==='POST'){
      const {csv}=z.object({csv:z.string().max(200_000)}).strict().parse(await request.json());const {rows:list,errors}=parseSpendCsv(csv);
      if(errors.length)throw new HttpError(400,errors.slice(0,5).join(' · '));
      if(!list.length)throw new HttpError(400,'Tiada baris perbelanjaan untuk diimport.');
      await ensureSpendTable();const batchId=randomUUID();
      await db().batch([...list.map(r=>({sql:'INSERT INTO ad_spend (id,spend_date,platform,campaign,content,amount_cents,note,created_by) VALUES (?,?,?,?,?,?,?,?)',args:[randomUUID(),r.date,r.platform,r.campaign,r.content,Math.round(r.amount*100),r.note,admin.id]})),{sql:'INSERT INTO audit_logs (id,admin_id,action,target) VALUES (?,?,?,?)',args:[randomUUID(),admin.id,'ad-spend.import',`${batchId}:${list.length}`]}],'write');
      return reply({ok:true,count:list.length});
    }
    if(route==='admin/marketing/spend/delete'&&method==='POST'){
      const {id}=z.object({id:z.uuid()}).strict().parse(await request.json());await ensureSpendTable();
      const result=await db().execute('DELETE FROM ad_spend WHERE id=?',[id]);if(!result.rowsAffected)throw new HttpError(404,'Rekod perbelanjaan tidak ditemui.');
      await audit(admin.id,'ad-spend.delete',id);return reply({ok:true});
    }
    if(route==='admin/registrations' && method==='GET') return reply({registrations:(await rows("SELECT * FROM registrations WHERE json_extract(content,'$.deletedAt') IS NULL ORDER BY created_at DESC")).map(parseRegistration)});
    if(route==='admin/registrations/archive'&&method==='POST'){
      const input=z.object({items:z.array(z.object({id:z.uuid(),expectedUpdatedAt:z.string().min(1).max(60)}).strict()).min(1).max(100).refine(items=>new Set(items.map(item=>item.id)).size===items.length),reason:z.string().trim().min(3).max(500)}).strict().parse(await request.json());
      const tx=await db().transaction('write');try{
        const result=await tx.execute({sql:`SELECT * FROM registrations WHERE id IN (${input.items.map(()=>'?').join(',')})`,args:input.items.map(item=>item.id)});let updated:Registration[];
        try{updated=archiveRegistrationBatch(result.rows.map(parseRegistration),input.items,input.reason,new Date().toISOString());}catch(error){throw new HttpError(409,(error as Error).message);}
        await tx.batch(updated.flatMap(record=>[{sql:'UPDATE registrations SET content=? WHERE id=?',args:[JSON.stringify(record),record.id]},{sql:'INSERT INTO audit_logs(id,admin_id,action,target) VALUES(?,?,?,?)',args:[randomUUID(),admin.id,'registration.archive',record.id]}]));await tx.commit();return reply({ok:true,count:updated.length});
      }catch(error){if(!tx.closed)await tx.rollback();throw error;}finally{tx.close();}
    }
    if(route==='admin/review' && method==='POST') {
      const input=z.object({id:z.uuid(),status:z.enum(['approved','rejected']),note:z.string().trim().max(2000)}).parse(await request.json());
      if(input.status==='rejected' && !input.note)throw new HttpError(400,'Sila nyatakan sebab resit ditolak.');
      const connection=await db().transaction('write');
      try {
        const {rows:matches}=await connection.execute({sql:'SELECT * FROM registrations WHERE id=?',args:[input.id]});
        const row=matches[0];if(!row)throw new HttpError(404,'Pendaftaran tidak ditemui.');
        const registration=parseRegistration(row);
        if(registration.deletedAt||!registration.receiptId || row.status!=='pending')throw new HttpError(409,'Hanya resit yang menunggu semakan boleh disahkan atau ditolak.');
        const now=new Date().toISOString();await connection.execute({sql:'UPDATE registrations SET status=?,content=? WHERE id=?',args:[input.status,JSON.stringify({...registration,status:input.status,adminNote:input.note,paymentApprovedAt:input.status==='approved'?now:undefined,verifiedByRole:input.status==='approved'?'admin':undefined,verifiedById:input.status==='approved'?admin.id:undefined,paymentHistory:recordPaymentReview(registration,{action:input.status,at:now,role:'admin',note:input.note,total:registration.total,receiptId:registration.receiptId})}),input.id]});
        await connection.execute({sql:'INSERT INTO audit_logs (id,admin_id,action,target) VALUES (?,?,?,?)',args:[randomUUID(),admin.id,`receipt.${input.status}`,input.id]});
        await connection.commit();
      } catch(error) {if(!connection.closed)await connection.rollback();throw error;} finally {connection.close();}
      return reply({ok:true});
    }
    if(route==='admin/visual-design' && method==='PUT') {
      const value=z.object({interfaceText:interfaceTextSchema,visualDesign:visualDesignSchema}).strict().parse(await request.json());
      await db().batch([
        {sql:"UPDATE settings SET content=json_set(content,'$.interfaceText',json(?),'$.visualDesign',json(?)) WHERE id=1",args:[JSON.stringify(value.interfaceText),JSON.stringify(value.visualDesign)]},
        {sql:'INSERT INTO audit_logs (id,admin_id,action,target) VALUES (?,?,?,?)',args:[randomUUID(),admin.id,'visual-design.update','1']}
      ],'write');return reply({ok:true});
    }
    if(route==='admin/interface-text' && method==='PUT') {
      const copy=interfaceTextSchema.parse(await request.json());
      await db().batch([
        {sql:"UPDATE settings SET content=json_set(content,'$.interfaceText',json(?)) WHERE id=1",args:[JSON.stringify(copy)]},
        {sql:'INSERT INTO audit_logs (id,admin_id,action,target) VALUES (?,?,?,?)',args:[randomUUID(),admin.id,'interface-text.update','1']}
      ],'write');
      return reply({ok:true});
    }
    if(route==='admin/registration-availability'&&method==='PUT'){
      const value=registrationAvailabilitySchema.parse(await request.json());
      await db().execute("UPDATE settings SET content=json_set(content,'$.registrationOpen',json(?),'$.registrationScheduled',json(?),'$.registrationOpensAt',?) WHERE id=1",[JSON.stringify(value.registrationOpen),JSON.stringify(value.registrationScheduled),value.registrationOpensAt]);
      await audit(admin.id,'registration.availability','settings');return reply({ok:true});
    }
    if(route==='admin/settings' && method==='PUT') {
      const input=await request.json(),settings=settingsSchema.parse(input);
      const preserved=['visualDesign','interfaceText','collaborators','collaboratorTitle','collaboratorDescription','registrationScheduled','registrationOpensAt','paymentQrEnabled','whatsappSecondary'];
      if(preserved.some(key=>!Object.hasOwn(input,key))){
        const current=JSON.parse((await rows('SELECT content FROM settings WHERE id=1'))[0].content);
        for(const key of preserved)if(!Object.hasOwn(input,key)&&Object.hasOwn(current,key))Object.assign(settings,{[key]:current[key]});
      }
      if(settings.paymentQrEnabled&&(!settings.paymentQr||!settings.paymentName))throw new HttpError(400,'Muat naik QR dan isi nama penerima sebelum mengaktifkan DuitNow QR.');
      await db().execute('UPDATE settings SET content=? WHERE id=1',[JSON.stringify(settings)]);
      await audit(admin.id,'settings.update','1');return reply({ok:true});
    }
    if(route==='admin/modules' && method==='PUT') {
      const input=await request.json(),mod=moduleSchema.parse(input);
      if(!Object.hasOwn(input,'sessions')){const current=(await rows('SELECT content FROM modules WHERE id=?',[mod.id]))[0];if(current)mod.sessions=moduleSessions(JSON.parse(current.content));}
      await db().execute('INSERT INTO modules (id,content) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET content=excluded.content',[mod.id,JSON.stringify(mod)]);
      await audit(admin.id,'module.update',mod.id);return reply({ok:true});
    }
    if(route==='admin/module-sessions'&&method==='PUT'){
      const input=z.object({moduleId:z.string().min(1).max(80),sessions:moduleSessionsSchema}).strict().parse(await request.json());
      if(!(await rows('SELECT id FROM modules WHERE id=?',[input.moduleId]))[0])throw new HttpError(404,'Modul tidak ditemui.');
      await db().execute("UPDATE modules SET content=json_set(content,'$.sessions',json(?)) WHERE id=?",[JSON.stringify(input.sessions),input.moduleId]);
      await audit(admin.id,'module.sessions.update',input.moduleId);return reply({ok:true});
    }
    if(route==='admin/upload' && method==='POST') {
      const form=await request.formData();const file=form.get('file');
      if(!(file instanceof File))throw new HttpError(400,'Sila pilih imej.');
      return reply(await saveFile(file,false));
    }
    if(route==='admin/access-code'&&method==='PUT'){
      const input=z.object({role:z.enum(['admin','finance']),currentCode:z.string().regex(/^\d{6}$/),newCode:z.string().regex(/^\d{6}$/)}).parse(await request.json());
      await rateLimit(request,'change-access-code',10);
      const current=await db().execute('SELECT code_hash FROM staff_accounts WHERE id=?',[admin.id]);if(!current.rows[0]||!await compare(input.currentCode,String(current.rows[0].code_hash)))throw new HttpError(400,'Kod admin semasa tidak tepat.');
      const other=await db().execute('SELECT code_hash FROM staff_accounts WHERE role<>?',[input.role]);if(other.rows[0]&&await compare(input.newCode,String(other.rows[0].code_hash)))throw new HttpError(400,'Kod Admin dan Finance mesti berbeza.');
      const {hash:codeHash}=await import('bcryptjs');await db().execute('UPDATE staff_accounts SET code_hash=? WHERE role=?',[await codeHash(input.newCode,12),input.role]);await audit(admin.id,'access-code.update',input.role);return reply({ok:true});
    }
    if(route==='admin/export' && method==='GET') {
      const records=(await rows("SELECT * FROM registrations WHERE json_extract(content,'$.deletedAt') IS NULL ORDER BY created_at DESC")).map(parseRegistration);
      const escape=(v:unknown)=>`"${String(v??'').replace(/^[=+@\-\t\r]/,"'$&").replace(/"/g,'""')}"`;
      const csv=[['Rujukan','Nama','E-mel','Telefon','Institusi','Umur','Penjaga','Telefon penjaga','Track','Modul','Sesi dipilih','Jumlah (RM)','Diskaun (RM)','Status','Nombor resit pendaftaran','Tarikh hantar bukti','Tarikh pengesahan','Nota admin','Tarikh daftar'],...records.map(r=>[r.reference,r.fullName,r.email,r.phone,r.institution,r.age,r.guardianName,r.guardianPhone,r.track,r.modules.map(m=>m.title).join('; '),r.modules.map(m=>m.title+': '+(m.session?sessionText(m.session):'Tiada sesi dipilih')).join('; '),r.total,r.discount,r.status,r.paymentReceipt?.number||'',r.paymentSubmittedAt||'',r.paymentApprovedAt||'',r.adminNote,r.createdAt])].map(line=>line.map(escape).join(',')).join('\r\n');
      return new NextResponse('\uFEFF'+csv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="pakar-pendaftaran.csv"','Cache-Control':'no-store'}});
    }
  }
  throw new HttpError(404,'Halaman API tidak ditemui.');
 } catch(error) {
   if(error instanceof HttpError)return reply({error:error.message},error.status);
   if(error instanceof ZodError)return reply({error:error.issues.map(i=>`${i.path.join('.')}: ${i.message}`).join(' · ')},400);
   if(error instanceof Error && /Saiz fail|Format fail/.test(error.message))return reply({error:error.message},400);
   console.error('P.A.K.A.R API:',error instanceof Error?error.message:'Unknown error');
   return reply({error:'Permintaan tidak dapat diproses. Sila cuba semula atau hubungi penganjur.'},500);
 }
}
export {handle as GET,handle as POST,handle as PUT};
