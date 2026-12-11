import type { Metadata } from "next";
import { RoundAudit } from "@/components/audit-view";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Round #${id}`, openGraph: { title: `Blind Mines round #${id} — verify it yourself` } };
}

export default async function RoundPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d{1,12}$/.test(id)) return <p className="text-coral">Invalid round id.</p>;
  return <RoundAudit id={id} />;
}
