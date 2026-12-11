/**
 * Shared context for every proof script.
 *
 *  --network sepolia : real contracts from proofs/deployments.json, official cUSDTMock, real Zama relayer.
 *                      Every tx is appended to proofs/sepolia-runs.jsonl.
 *  --network localhost: (against `pnpm chain`, the FHEVM mock node) a fresh mock world (fresh mock token + both games, funded) so that every
 *                      script can be exercised before touching Sepolia. Output goes to proofs/local/ and is
 *                      labelled MOCK. Mock numbers are never presented as Sepolia proof.
 */
import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import * as fs from "fs";
import * as path from "path";
import type { Contract, ContractTransactionResponse, LogDescription, TransactionReceipt, TransactionResponse } from "ethers";
import { ethers, fhevm, network } from "hardhat";

import type { BlindMines, NaiveMines } from "../../types";

export const ROOT = path.resolve(__dirname, "../../..");
export const PROOFS = path.join(ROOT, "proofs");
export const IS_SEPOLIA = network.name === "sepolia";
export const OUT = IS_SEPOLIA ? PROOFS : path.join(PROOFS, "local");
export const UNIT = 10n ** 6n;
export const cUSDT = (n: number | bigint) => BigInt(n) * UNIT;
export const fmt = (v: bigint) => {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const s = `${a / UNIT}.${(a % UNIT).toString().padStart(6, "0")}`.replace(/\.?0+$/, "");
  return (neg ? "-" : "") + (s === "" ? "0" : s);
};

export const SEPOLIA = {
  CUSDT: "0x4E7B06D78965594eB5EF5414c357ca21E1554491",
  USDT: "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0",
  REGISTRY: "0x2f0750Bbb0A246059d80e94c454586a7F27a128e",
  ACL: "0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D",
  EXPLORER: "https://sepolia.etherscan.io",
};

export const TOKEN_ABI = [
  "function decimals() view returns (uint8)",
  "function confidentialBalanceOf(address) view returns (bytes32)",
  "function setOperator(address operator, uint48 until)",
  "function isOperator(address holder, address spender) view returns (bool)",
  "function wrap(address to, uint256 amount) returns (bytes32)",
  "function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) returns (bytes32)",
  "event ConfidentialTransfer(address indexed from, address indexed to, bytes32 indexed amount)",
];
export const USDT_ABI = [
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
];
export const ACL_ABI = [
  "function isAllowed(bytes32 handle, address account) view returns (bool)",
  "function isAllowedForDecryption(bytes32 handle) view returns (bool)",
];

export type Deployments = {
  network: string;
  chainId: number;
  token: string;
  underlying: string;
  BlindMines: { address: string; txHash: string; block: number };
  NaiveMines: { address: string; txHash: string; block: number };
  [k: string]: unknown;
};

export type Ctx = {
  signers: HardhatEthersSigner[];
  deployer: HardhatEthersSigner;
  game: BlindMines;
  naive: NaiveMines;
  token: Contract;
  usdt: Contract;
  acl: Contract;
  gameAddr: string;
  naiveAddr: string;
  tokenAddr: string;
  fromBlock: number;
  label: "SEPOLIA" | "MOCK";
};

export function readDeployments(): Deployments {
  const f = path.join(IS_SEPOLIA ? PROOFS : path.join(PROOFS, "local"), "deployments.json");
  if (!fs.existsSync(f)) throw new Error(`${path.relative(ROOT, f)} not found — deploy first`);
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

let cached: Ctx | undefined;

async function ctxFromDeployments(d: Deployments, signers: HardhatEthersSigner[], label: Ctx["label"]): Promise<Ctx> {
  const game = (await ethers.getContractAt("BlindMines", d.BlindMines.address)) as unknown as BlindMines;
  const naive = (await ethers.getContractAt("NaiveMines", d.NaiveMines.address)) as unknown as NaiveMines;
  const acl = new ethers.Contract((await fhevm.getCoprocessorConfig(d.BlindMines.address)).ACLAddress, ACL_ABI, ethers.provider);
  return {
    signers,
    deployer: signers[0],
    game,
    naive,
    token: new ethers.Contract(d.token, TOKEN_ABI, signers[0] ?? ethers.provider),
    usdt: new ethers.Contract(d.underlying, USDT_ABI, signers[0] ?? ethers.provider),
    acl,
    gameAddr: d.BlindMines.address,
    naiveAddr: d.NaiveMines.address,
    tokenAddr: d.token,
    fromBlock: Math.min(d.BlindMines.block, d.NaiveMines.block),
    label,
  };
}

/**
 * Build the script context.
 * Sepolia: from proofs/deployments.json. Localhost mock: from proofs/local/deployments.json if those contracts still
 * exist on the node, otherwise a fresh mock world is deployed, funded and recorded there.
 */
export async function getCtx(opts: { mockPlayers?: number } = {}): Promise<Ctx> {
  if (cached) return cached;
  installRpcRetry();
  if (network.name === "hardhat") {
    throw new Error("Proof scripts run on --network sepolia, or on --network localhost against `pnpm chain` (FHEVM mock node).");
  }
  await fhevm.initializeCLIApi();
  const signers = await ethers.getSigners();
  fs.mkdirSync(OUT, { recursive: true });

  if (IS_SEPOLIA) {
    cached = await ctxFromDeployments(readDeployments(), signers, "SEPOLIA");
    return cached;
  }

  const localFile = path.join(OUT, "deployments.json");
  if (fs.existsSync(localFile)) {
    const d = JSON.parse(fs.readFileSync(localFile, "utf8")) as Deployments;
    if ((await ethers.provider.getCode(d.BlindMines.address)) !== "0x") {
      cached = await ctxFromDeployments(d, signers, "MOCK");
      return cached;
    }
  }

  // ── fresh MOCK world ──
  const [owner] = signers;
  const usdtC = await (await ethers.getContractFactory("MockUSDT")).deploy();
  const tokenC = await (await ethers.getContractFactory("MockConfidentialUSDT")).deploy(await usdtC.getAddress());
  const tokenAddr = await tokenC.getAddress();
  const gameC = await (await ethers.getContractFactory("BlindMines")).deploy(tokenAddr, owner.address);
  const naiveC = await (await ethers.getContractFactory("NaiveMines")).deploy(tokenAddr, owner.address);
  const blockOf = async (c: { deploymentTransaction(): { hash: string } | null }) =>
    (await ethers.provider.getTransactionReceipt(c.deploymentTransaction()!.hash))!.blockNumber;
  const d: Deployments = {
    network: "localhost-mock",
    chainId: 31337,
    token: tokenAddr,
    underlying: await usdtC.getAddress(),
    owner: owner.address,
    deployer: owner.address,
    keeper: signers[5].address,
    BlindMines: { address: await gameC.getAddress(), txHash: gameC.deploymentTransaction()!.hash, block: await blockOf(gameC) },
    NaiveMines: { address: await naiveC.getAddress(), txHash: naiveC.deploymentTransaction()!.hash, block: await blockOf(naiveC) },
  };
  fs.writeFileSync(localFile, JSON.stringify(d, null, 2) + "\n");
  cached = await ctxFromDeployments(d, signers, "MOCK");
  const c = cached;
  await mintAndWrap(c, owner, owner.address, cUSDT(5_002_000));
  await setOperator(c, owner, c.gameAddr);
  await setOperator(c, owner, c.naiveAddr);
  await fundPool(c, "BlindMines", cUSDT(5_000_000));
  await fundPool(c, "NaiveMines", cUSDT(2_000));
  const n = opts.mockPlayers ?? 4;
  for (let i = 1; i <= n && i < signers.length; i++) {
    await mintAndWrap(c, owner, signers[i].address, cUSDT(1_000));
    await setOperator(c, signers[i], c.gameAddr);
    await setOperator(c, signers[i], c.naiveAddr);
  }
  return c;
}

// ─────────────────────────────────────────── tx log ───────────────────────────────────────────

export type TxLogEntry = {
  ts: string;
  script: string;
  action: string;
  contract: string;
  roundId?: string;
  txHash: string;
  block: number;
  gasUsed: string;
  hcu?: { global: number; depth: number };
  latencyMs: number;
  result: string;
  network: string;
};

const SCRIPT = path.basename(process.argv[1] ?? "script").replace(/\.ts$/, "");

/** Send a tx, wait for it, and append one line to proofs/sepolia-runs.jsonl (or proofs/local/mock-runs.jsonl). */
// ───────────────────────────── read-after-write on a load-balanced RPC ─────────────────────────────
// Public Sepolia RPCs are load-balanced: the node answering a read can be a block behind the one that mined our tx.
// A stale read would be silently wrong (e.g. the pre-tx balance handle, making a payout look like 0), so reads that
// follow our own writes are pinned to the block of our latest receipt, and retried while a node lacks that block.
let lastMinedBlock = 0;
/** Call overrides that pin a view call to (at least) the block of our latest mined transaction. */
export const fresh = () => (lastMinedBlock > 0 ? { blockTag: lastMinedBlock } : {});
const STALE = /not authorized|header not found|unknown block|block not found|missing trie node|after last accepted block|block.*(is|not) (yet )?(available|found)/i;
// Transient transport failures (proxy, TLS, relayer hiccups). Reads, input proofs and decryptions are idempotent.
const NET = /before secure TLS connection|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|other side closed|fetch failed|Fetch POST failed|UND_ERR|terminated|\b(502|503|504)\b|Bad Gateway|Service Unavailable|Gateway Time-?out/i;
// The request never left this machine: safe to retry any call, sends included.
const NOT_SENT = /before secure TLS connection|ECONNREFUSED|EAI_AGAIN|ENOTFOUND/i;
const errText = (e: unknown) => {
  const x = e as { message?: string; cause?: { message?: string; code?: string }; code?: string };
  return `${x?.message ?? e} ${x?.code ?? ""} ${x?.cause?.message ?? ""} ${x?.cause?.code ?? ""}`;
};

/** Retry `fn` on transient network failures only. Use for idempotent work (encrypting an input, decrypting). */
export async function retryNet<T>(fn: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries - 1 || !NET.test(errText(e))) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
}

/**
 * Sepolia only: retry JSON-RPC calls that failed in transport. Reads are retried on any transient error. A send is
 * retried only if the request provably never left (connection not established); a raw transaction that may have
 * reached the node is re-sent byte for byte, which is idempotent ("already known" → its hash).
 */
function installRpcRetry() {
  const p = network.provider as unknown as {
    request: (a: { method: string; params?: unknown[] }) => Promise<unknown>;
    send: (method: string, params?: unknown[]) => Promise<unknown>;
    __bmRetry?: boolean;
  };
  if (!IS_SEPOLIA || p.__bmRetry) return;
  const orig = p.request.bind(p);
  p.__bmRetry = true;
  p.request = async (args) => {
    const isSend = args.method === "eth_sendTransaction" || args.method === "eth_sendRawTransaction";
    for (let i = 0; ; i++) {
      try {
        return await orig(args);
      } catch (e) {
        const t = errText(e);
        if (i > 0 && args.method === "eth_sendRawTransaction" && /already known|known transaction/i.test(t))
          return ethers.keccak256(args.params![0] as string);
        const retryable = NOT_SENT.test(t) || (NET.test(t) && (!isSend || args.method === "eth_sendRawTransaction"));
        if (i >= 7 || !retryable) throw e;
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
      }
    }
  };
  // hardhat-ethers calls the legacy `send(method, params)`, which would bypass `request`.
  p.send = (method, params) => p.request({ method, params: params ?? [] });
}

/** Retry `fn` while the failure looks like a lagging node (never on other errors). */
export async function retryStale<T>(fn: () => Promise<T>, tries = 8): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const t = errText(e);
      if (i >= tries - 1 || !(STALE.test(t) || NET.test(t))) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

// Pre-broadcast failures caused by a lagging node: gas estimation against state that lacks our previous tx
// ("execution reverted"), or a stale pending nonce. Nothing was broadcast, so the send can be retried safely.
const PRE_BROADCAST = /execution reverted|nonce too low|nonce has already been used|replacement (transaction )?underpriced/i;
const nonceManagers = new Map<string, { reset: () => void }>();
/** Derived wallets register their ethers NonceManager so a failed (never broadcast) send can release its nonce. */
export function registerNonceManager(address: string, m: { reset: () => void }) {
  nonceManagers.set(address.toLowerCase(), m);
}
function fromOf(e: unknown): string | undefined {
  const t = (e as { transaction?: { from?: string } })?.transaction;
  return t?.from?.toLowerCase();
}

export async function sendLogged(
  action: string,
  contract: string,
  send: () => Promise<ContractTransactionResponse | TransactionResponse>,
  extra: { roundId?: bigint; result?: string } = {},
): Promise<{ rc: TransactionReceipt; entry: TxLogEntry }> {
  const t0 = Date.now();
  let tx: ContractTransactionResponse | TransactionResponse;
  for (let attempt = 0; ; attempt++) {
    try {
      tx = await send();
      break;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (attempt >= 4 || !PRE_BROADCAST.test(msg)) throw e;
      // ethers' NonceManager counts the nonce even when estimation fails: release it before retrying.
      const from = fromOf(e);
      if (from) nonceManagers.get(from)?.reset();
      else nonceManagers.forEach((m) => m.reset());
      console.warn(`  [retry ${attempt + 1}/4] ${action}: ${msg.split("\n")[0].slice(0, 120)}`);
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
  const rc = (await tx.wait())!;
  const latencyMs = Date.now() - t0;
  lastMinedBlock = Math.max(lastMinedBlock, rc.blockNumber);
  let hcu: TxLogEntry["hcu"];
  try {
    const h = fhevm.computeTransactionHCU(rc);
    hcu = { global: h.globalHCU, depth: h.maxHCUDepth };
  } catch {
    hcu = undefined;
  }
  const entry: TxLogEntry = {
    ts: new Date().toISOString(),
    script: SCRIPT,
    action,
    contract,
    roundId: extra.roundId?.toString(),
    txHash: rc.hash,
    block: rc.blockNumber,
    gasUsed: rc.gasUsed.toString(),
    hcu,
    latencyMs,
    result: extra.result ?? (rc.status === 1 ? "ok" : "reverted"),
    network: network.name,
  };
  const file = IS_SEPOLIA ? path.join(PROOFS, "sepolia-runs.jsonl") : path.join(OUT, "mock-runs.jsonl");
  fs.appendFileSync(file, JSON.stringify(entry) + "\n");
  return { rc, entry };
}

export const txUrl = (h: string) => (IS_SEPOLIA ? `${SEPOLIA.EXPLORER}/tx/${h}` : `mock:${h.slice(0, 10)}`);

// ───────────────────────────────────────── token helpers ──────────────────────────────────────

export async function mintAndWrap(ctx: Ctx, payer: HardhatEthersSigner, to: string, amount: bigint) {
  const chunk = cUSDT(1_000_000);
  let left = amount;
  while (left > 0n) {
    const a = left > chunk ? chunk : left;
    await sendLogged("usdt.mint", "USDT", () => (ctx.usdt.connect(payer) as Contract).mint(payer.address, a));
    // USDT-style approve: a non-zero allowance must be reset to 0 before it can be changed.
    // An earlier run that stopped between approve and wrap leaves one behind.
    const current: bigint = await retryStale(() => ctx.usdt.allowance(payer.address, ctx.tokenAddr, fresh()));
    if (current !== a) {
      if (current !== 0n)
        await sendLogged("usdt.approve(reset)", "USDT", () => (ctx.usdt.connect(payer) as Contract).approve(ctx.tokenAddr, 0));
      await sendLogged("usdt.approve", "USDT", () => (ctx.usdt.connect(payer) as Contract).approve(ctx.tokenAddr, a));
    }
    await sendLogged("cusdt.wrap", "cUSDT", () => (ctx.token.connect(payer) as Contract).wrap(to, a));
    left -= a;
  }
}

export async function setOperator(ctx: Ctx, who: HardhatEthersSigner, operator: string, days = 30) {
  if (await ctx.token.isOperator(who.address, operator)) return;
  const until = Math.floor(Date.now() / 1000) + days * 86400;
  const latest = (await ethers.provider.getBlock("latest"))!.timestamp;
  await sendLogged("cusdt.setOperator", "cUSDT", () =>
    (ctx.token.connect(who) as Contract).setOperator(operator, Math.max(until, latest + days * 86400)),
  );
}

export async function fundPool(ctx: Ctx, which: "BlindMines" | "NaiveMines", amount: bigint) {
  const g = which === "BlindMines" ? ctx.game : ctx.naive;
  const addr = await g.getAddress();
  const e = await fhevm.createEncryptedInput(addr, ctx.deployer.address).add64(amount).encrypt();
  return sendLogged(`${which}.fundPool`, which, () => g.connect(ctx.deployer).fundPool(e.handles[0], e.inputProof));
}

/** Decrypt a balance the signer owns (real user decryption on Sepolia; ACL-enforced in the mock too). */
export async function myBalance(ctx: Ctx, who: HardhatEthersSigner): Promise<bigint> {
  const h: string = await retryStale(() => ctx.token.confidentialBalanceOf(who.address, fresh()));
  if (h === ethers.ZeroHash) return 0n;
  return retryStale(() => fhevm.userDecryptEuint(FhevmType.euint64, h, ctx.tokenAddr, who));
}

export async function decrypt64(h: string, contract: string, who: HardhatEthersSigner): Promise<bigint> {
  if (h === ethers.ZeroHash) return 0n;
  return retryStale(() => fhevm.userDecryptEuint(FhevmType.euint64, h, contract, who));
}

export function writeJson(name: string, data: unknown) {
  const f = path.join(OUT, name);
  fs.writeFileSync(f, JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  return f;
}

export function writeText(name: string, text: string) {
  const f = path.join(OUT, name);
  fs.writeFileSync(f, text);
  return f;
}

/** Parse game events from a receipt. */
export function gameEvents(g: BlindMines | NaiveMines, rc: TransactionReceipt) {
  return rc.logs
    .map((l) => {
      try {
        return g.interface.parseLog(l);
      } catch {
        return null;
      }
    })
    .filter((x): x is LogDescription => x !== null);
}

export async function playRound(
  ctx: Ctx,
  which: "BlindMines" | "NaiveMines",
  who: HardhatEthersSigner,
  stake: bigint,
  level: number,
  tiles: number,
  settleNow: boolean,
  action = "play",
) {
  const g = which === "BlindMines" ? ctx.game : ctx.naive;
  const addr = await g.getAddress();
  const t0 = Date.now();
  const e = await retryNet(() => fhevm.createEncryptedInput(addr, who.address).add64(stake).encrypt());
  const encryptMs = Date.now() - t0;
  const { rc, entry } = await sendLogged(`${which}.${action}`, which, () =>
    g.connect(who).play(e.handles[0], e.inputProof, level, tiles, settleNow),
  );
  const ev = gameEvents(g, rc).find((x) => x.name === "RoundStarted")!;
  return { roundId: ev.args.roundId as bigint, rc, entry, encryptMs, totalMs: Date.now() - t0 };
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
