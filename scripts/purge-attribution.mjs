// Attribution retention and deletion (D6). Removes ONLY the `attribution` field from registration
// records; registration, payment and approval data are untouched.
//
// Dry run (default, read-only):
//   node --env-file=.env.local scripts/purge-attribution.mjs --expired
//   node --env-file=.env.local scripts/purge-attribution.mjs --reference PKR-ABC123
// Apply (writes):
//   ... --apply [--confirm-host <database hostname>]   (--confirm-host is required for remote databases)
//
// --expired uses PAKAR_ATTRIBUTION_RETAIN_UNTIL (default 2027-06-30): runs only after that date.
// --reference handles an individual deletion request received by the organiser.
// Note: editing a record updates its updated_at, so a staff member with that record open may be asked
// to reload before archiving it (existing optimistic check). Run outside busy review hours.
import {createDatabaseClient} from '../lib/turso.ts';
import {attributionRetainUntil} from '../lib/attribution.ts';
const args=process.argv.slice(2);
const flag=name=>args.includes(name),value=name=>{const index=args.indexOf(name);return index>=0?args[index+1]:undefined;};
const apply=flag('--apply'),expired=flag('--expired'),reference=value('--reference')?.trim().toUpperCase();
if(expired===!!reference)throw new Error('Choose exactly one of --expired or --reference PKR-XXXXXX.');
if(reference&&!/^PKR-[A-Z0-9]{4,12}$/.test(reference))throw new Error('Invalid registration reference.');
const url=process.env.TURSO_DATABASE_URL||'';
const remote=!url.startsWith('file:');
if(apply&&remote){
 const host=new URL(url).hostname;
 if(value('--confirm-host')!==host)throw new Error(`Writing to a remote database requires --confirm-host ${host}`);
}
const retainUntil=attributionRetainUntil();
const today=new Date().toISOString().slice(0,10);
if(expired&&today<=retainUntil){console.log(`Retention period runs until ${retainUntil}. Nothing is due for deletion.`);process.exit(0);}
const where=reference?'reference=? AND ':'';
const params=reference?[reference]:[];
const client=createDatabaseClient();
try{
 const {rows}=await client.execute({sql:`SELECT COUNT(*) AS n FROM registrations WHERE ${where}json_extract(content,'$.attribution') IS NOT NULL`,args:params});
 const count=Number(rows[0].n);
 console.log(`${count} registration record(s) hold attribution${reference?` for ${reference}`:''}.`);
 if(!apply){console.log('Dry run only. Add --apply to delete the attribution field.');process.exit(0);}
 const result=await client.execute({sql:`UPDATE registrations SET content=json_remove(content,'$.attribution') WHERE ${where}json_extract(content,'$.attribution') IS NOT NULL`,args:params});
 console.log(`Attribution removed from ${result.rowsAffected} record(s).`);
}finally{client.close();}
