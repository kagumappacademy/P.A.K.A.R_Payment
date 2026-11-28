import { createClient } from '@libsql/client';

export function createDatabaseClient(env:NodeJS.ProcessEnv=process.env) {
  const url=env.TURSO_DATABASE_URL;
  if(!url)throw new Error('Turso belum dikonfigurasi. Tetapkan TURSO_DATABASE_URL dan jalankan npm run db:setup.');
  const local=url.startsWith('file:');
  if(!local&&!/^(libsql|https):\/\//.test(url))throw new Error('Gunakan URL Turso libsql:// atau https://.');
  if(local&&env.VERCEL)throw new Error('Vercel memerlukan database Turso remote, bukan fail tempatan.');
  if(!local&&!env.TURSO_AUTH_TOKEN)throw new Error('TURSO_AUTH_TOKEN diperlukan untuk database remote.');
  assertPreviewDatabaseIsolated(url,env);
  return createClient({url,authToken:local?undefined:env.TURSO_AUTH_TOKEN,intMode:'number'});
}

/**
 * Vercel Preview deployments must never use the production database.
 * Fails closed: Preview needs PRODUCTION_DB_HOSTNAME (non-secret hostname of the
 * production Turso database) and a TURSO_DATABASE_URL on a different host.
 * Production and local development are unaffected.
 */
export function assertPreviewDatabaseIsolated(url:string,env:Record<string,string|undefined>=process.env) {
  if(env.VERCEL_ENV!=='preview')return;
  const production=(env.PRODUCTION_DB_HOSTNAME||'').trim().toLowerCase();
  if(!production)throw new Error('Preview database guard: tetapkan PRODUCTION_DB_HOSTNAME dan database Turso berasingan untuk Preview.');
  let host='';
  try{host=new URL(url).hostname.toLowerCase();}catch{throw new Error('Preview database guard: TURSO_DATABASE_URL tidak sah.');}
  if(host===production)throw new Error('Preview database guard: Preview tidak dibenarkan menggunakan database production.');
}
