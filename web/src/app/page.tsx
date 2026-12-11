import Link from "next/link";
import { HeroBoard } from "@/components/hero-board";
import { LiveStats } from "@/components/live-stats";
import { StartButtons } from "@/components/account-chip";
import { Video } from "@/components/video";
import { PITCH_VIDEO_URL } from "@/lib/config";
import { FairnessSteps } from "@/components/fairness-steps";

export default function Home() {
  return (
    <div className="space-y-20">
      <section className="grid items-center gap-10 pt-6 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-mint">Zama FHEVM · Ethereum Sepolia</p>
          <h1 className="mt-3 font-display text-4xl font-semibold leading-tight sm:text-5xl">
            Nobody knows where the mines are.
            <span className="block text-muted">Not you. Not us. Not the chain.</span>
          </h1>
          <p className="mt-5 max-w-xl text-muted">
            A 5×5 Mines game whose board is generated <b className="text-ink">encrypted</b> inside your bet transaction. No
            account can decrypt it while the round is live. When the round is over, the board is published and anyone can
            check the result against a KMS proof.
          </p>
          <div className="mt-8">
            <StartButtons />
          </div>
          <p className="mt-3 text-xs text-muted">Testnet only. Guest wallets get free Sepolia ETH and test cUSDT.</p>
        </div>
        <HeroBoard />
      </section>

      <section aria-labelledby="fair">
        <h2 id="fair" className="font-display text-2xl">How fairness works</h2>
        <FairnessSteps />
      </section>

      <section aria-labelledby="live" className="card p-6">
        <div className="flex items-baseline justify-between">
          <h2 id="live" className="font-display text-2xl">Live from the chain</h2>
          <Link href="/verify" className="text-sm text-mint hover:underline">
            Verify every round →
          </Link>
        </div>
        <p className="mt-1 text-sm text-muted">
          Mine rates count only boards that were publicly decrypted and attested on-chain with Zama KMS signatures.
        </p>
        <div className="mt-5">
          <LiveStats compact />
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div>
          <h2 className="font-display text-2xl">The pitch</h2>
          <div className="mt-4">
            <Video url={PITCH_VIDEO_URL} title="Blind Mines — pitch" />
          </div>
        </div>
        <Link href="/lab" className="card group block p-6 transition hover:border-coral/40">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-coral">Exploit Lab</p>
          <h2 className="mt-2 font-display text-2xl">A wallet with 0.000001 cUSDT beats a naive confidential casino</h2>
          <p className="mt-3 text-muted">
            On Zama, an ERC-7984 transfer that exceeds your balance does not revert. It confirms and moves 0. A game that pays
            on the stake it <i>asked for</i> instead of the stake it <i>received</i> gives out free bets, and a short pool
            “pays” winners exactly 0. Watch the same attack fail against Blind Mines.
          </p>
          <span className="mt-4 inline-block text-coral group-hover:underline">Open the lab →</span>
        </Link>
      </section>
    </div>
  );
}
