import {getStaff} from '@/lib/auth';
import {redirect} from 'next/navigation';
export const dynamic='force-dynamic';
/** The dashboard lives inside the Admin and Finance portals; this URL is kept as a stable shortcut. */
export default async function MarketingPage(){const staff=await getStaff();redirect(staff?.role==='admin'?'/admin?tab=marketing':staff?'/finance?view=marketing':'/admin');}
