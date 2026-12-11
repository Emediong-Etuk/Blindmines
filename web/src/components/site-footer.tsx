import { ADDRESSES, GITHUB_URL, X_POST_URL, addressUrl } from "@/lib/config";

export function SiteFooter() {
  const rows: [string, string | undefined][] = [
    ["BlindMines", ADDRESSES.blindMines],
    ["NaiveMines (vulnerable control)", ADDRESSES.naiveMines],
    ["cUSDTMock (ERC-7984)", ADDRESSES.cUSDT],
  ];
  return (
    <footer className="border-t hairline" data-tour="footer">
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-10 text-sm sm:grid-cols-2 sm:px-6">
        <div>
          <p className="font-display text-base font-semibold">Blind Mines</p>
          <p className="mt-2 max-w-sm text-muted">
            Testnet only (Ethereum Sepolia + Zama FHEVM). cUSDT is a mock token with no value. Real-money wagering would
            need gaming licences.
          </p>
          <div className="mt-3 flex gap-4">
            <a className="text-mint hover:underline" href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            {X_POST_URL && (
              <a className="text-mint hover:underline" href={X_POST_URL} target="_blank" rel="noreferrer">
                X post
              </a>
            )}
          </div>
        </div>
        <dl className="grid gap-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex flex-col">
              <dt className="text-muted">{k}</dt>
              <dd className="font-mono text-xs">
                {v ? (
                  <a className="break-all hover:text-mint" href={addressUrl(v)} target="_blank" rel="noreferrer">
                    {v}
                  </a>
                ) : (
                  <span className="text-muted">not deployed yet</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </footer>
  );
}
