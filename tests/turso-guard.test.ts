import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertPreviewDatabaseIsolated,createDatabaseClient} from '../lib/turso.ts';
const prodUrl='libsql://pakar-prod-example.turso.io';
test('preview refuses to start without the production hostname guard',()=>assert.throws(()=>assertPreviewDatabaseIsolated(prodUrl,{VERCEL_ENV:'preview'}),/PRODUCTION_DB_HOSTNAME/));
test('preview refuses the production database host',()=>{
 assert.throws(()=>assertPreviewDatabaseIsolated(prodUrl,{VERCEL_ENV:'preview',PRODUCTION_DB_HOSTNAME:'pakar-prod-example.turso.io'}),/production/);
 assert.throws(()=>createDatabaseClient({NODE_ENV:'production',VERCEL_ENV:'preview',VERCEL:'1',TURSO_DATABASE_URL:prodUrl,TURSO_AUTH_TOKEN:'placeholder',PRODUCTION_DB_HOSTNAME:'PAKAR-PROD-EXAMPLE.turso.io'}),/production/);
});
test('preview may use a separate database',()=>assert.doesNotThrow(()=>assertPreviewDatabaseIsolated('libsql://pakar-preview-example.turso.io',{VERCEL_ENV:'preview',PRODUCTION_DB_HOSTNAME:'pakar-prod-example.turso.io'})));
test('production and local development are unaffected',()=>{
 assert.doesNotThrow(()=>assertPreviewDatabaseIsolated(prodUrl,{VERCEL_ENV:'production'}));
 assert.doesNotThrow(()=>assertPreviewDatabaseIsolated('file:.local/pakar.db',{}));
});
