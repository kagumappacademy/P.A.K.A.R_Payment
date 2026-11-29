import {getStaff} from '@/lib/auth';
import {redirect} from 'next/navigation';
import {MarketingDashboard} from '@/components/marketing-dashboard';
export const dynamic='force-dynamic';
export const metadata={title:'Prestasi pemasaran',robots:{index:false,follow:false}};
export default async function MarketingPage(){const staff=await getStaff();if(!staff)redirect('/admin');return <MarketingDashboard role={staff.role}/>;}
