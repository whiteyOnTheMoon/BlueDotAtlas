import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function ProduceIndex({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect('/admin/projects/' + encodeURIComponent(id) + '/produce/topic');
}
