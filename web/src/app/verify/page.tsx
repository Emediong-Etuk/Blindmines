import type { Metadata } from "next";
import { AuditTable } from "@/components/audit-view";

export const metadata: Metadata = { title: "Verify" };

export default function VerifyPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-3xl">Verify every round</h1>
        <p className="mt-2 max-w-3xl text-muted">
          Everything below is recomputed in your browser from public Sepolia data, with no wallet: the board handle in the
          bet transaction, every ACL grant ever made on it, the publication delay, the KMS-verified public decryption, the
          outcome and multiplier, and the payout transfer. The same checks run in <code className="font-mono">pnpm verify</code>.
        </p>
      </header>
      <AuditTable />
    </div>
  );
}
