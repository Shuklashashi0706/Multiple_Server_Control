import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { Dashboard } from '@/components/Dashboard';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const user = await currentUser();
  if (!user) redirect('/login');
  return <Dashboard userEmail={user.email} />;
}
