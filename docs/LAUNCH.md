# Launch checklist and X post

## X post (draft: rewrite it in your own voice before posting)

> In every online Mines game, someone knows where the mines are.
>
> On Blind Mines, nobody does: the board is encrypted on-chain with @zama FHE, and no one (not the player, not the
> house, not us) holds a key to it while the round is live.
>
> We also found the trap confidential games fall into: a cUSDT transfer bigger than your balance doesn't revert, it
> moves 0. On Sepolia, a wallet holding 0.000001 cUSDT took a naive Mines contract for +197.999572 cUSDT in 20
> rounds. Against Blind Mines: 0.
>
> Play on Sepolia, no wallet needed: YOUR-SITE
> [15-second GIF of a Quick round]

Numbers in the post come from `proofs/exploit-results.json` (`summary.unfundedBets`). Re-check them on posting day.

**Alt text for the GIF:** "A 5×5 grid. Three tiles are picked, one transaction is sent, and the tiles flip to gems
while the multiplier and payout appear."

## GIF

Record 15 s of `PRESENT_ONLY=quick pnpm --filter web present YOUR-SITE`, trim the transaction wait to a short caption
("~12 s on Sepolia"), and export at 800 px wide. Save it as `docs/media/quick-round.gif`; the README links it.

## Submission form fields

| Field | Value |
|---|---|
| Project name | Blind Mines |
| One-liner | Confidential Mines on Zama FHEVM: a board nobody can decrypt while you play, and payouts that can't be faked by ERC-7984 silent-zero transfers. |
| Live demo | YOUR-SITE |
| GitHub | the public repository URL |
| Pitch video (≤ 3:00) | YouTube link |
| Technical video (≤ 3:00) | YouTube link |
| X post | link to the post |
| Contracts (Sepolia) | see `proofs/deployments.json` and the README |

## Go-live checklist

- [ ] Vercel env vars set (README → "Run it yourself"), production deploy green.
- [ ] Guest "Play instantly" works in a fresh browser with zero wallet popups.
- [ ] Keeper workflow enabled in GitHub Actions with its secrets; `/verify` shows attested rounds.
- [ ] Videos uploaded; `NEXT_PUBLIC_PITCH_VIDEO_URL` and `NEXT_PUBLIC_TECH_VIDEO_URL` set; redeployed.
- [ ] Sponsor wallet funded; `ONBOARD_DAILY_ETH_BUDGET` set; kill switch (`ONBOARD_DISABLED=1`) tested.
- [ ] Contract ownership accepted from your own wallet (README → "Ownership").
- [ ] X post published; form submitted before 14 Dec (Lagos time).
