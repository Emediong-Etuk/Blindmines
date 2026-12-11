// Read-only probe of the official Sepolia cUSDTMock (ERC-7984 wrapper) before we build on it.
// Usage: pnpm probe:token   (no private key needed)
import { ethers } from "hardhat";
import * as fs from "fs";
import * as path from "path";

const CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491";
const USDT = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0";
const REGISTRY = "0x2f0750Bbb0A246059d80e94c454586a7F27a128e";

async function main() {
  const p = ethers.provider;
  const net = await p.getNetwork();
  const out: Record<string, unknown> = { chainId: Number(net.chainId), block: await p.getBlockNumber(), at: new Date().toISOString() };
  for (const [name, a] of Object.entries({ CUSDT, USDT, REGISTRY })) {
    const code = await p.getCode(a);
    out[`${name}.codeSize`] = (code.length - 2) / 2;
  }
  const w = new ethers.Contract(
    CUSDT,
    [
      "function name() view returns (string)",
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)",
      "function rate() view returns (uint256)",
      "function underlying() view returns (address)",
      "function isOperator(address,address) view returns (bool)",
      "function supportsInterface(bytes4) view returns (bool)",
    ],
    p,
  );
  const u = new ethers.Contract(USDT, ["function decimals() view returns (uint8)", "function symbol() view returns (string)"], p);
  const safe = async (k: string, f: () => Promise<unknown>) => {
    try {
      const v = await f();
      out[k] = typeof v === "bigint" ? v.toString() : v;
    } catch (e) {
      out[k] = `ERR: ${(e as Error).message.slice(0, 120)}`;
    }
  };
  await safe("cUSDT.name", () => w.name());
  await safe("cUSDT.symbol", () => w.symbol());
  await safe("cUSDT.decimals", () => w.decimals());
  await safe("cUSDT.rate", () => w.rate());
  await safe("cUSDT.underlying", () => w.underlying());
  await safe("cUSDT.isOperator(0x1,0x2)", () => w.isOperator("0x0000000000000000000000000000000000000001", "0x0000000000000000000000000000000000000002"));
  // ERC-7984 interface id per OZ IERC7984 (computed below from the local artifact)
  await safe("USDT.decimals", () => u.decimals());
  await safe("USDT.symbol", () => u.symbol());

  // Check that the selectors we depend on exist in the deployed bytecode (PUSH4 selector heuristic).
  // cUSDTMock is a proxy: resolve the ERC-1967 implementation (or beacon) before scanning selectors.
  const IMPL_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
  const BEACON_SLOT = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
  const ADMIN_SLOT = "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103";
  const slotAddr = async (a: string, s: string) => ethers.getAddress("0x" + (await p.getStorage(a, s)).slice(26));
  let impl = await slotAddr(CUSDT, IMPL_SLOT);
  if (impl === ethers.ZeroAddress) {
    const beacon = await slotAddr(CUSDT, BEACON_SLOT);
    out["cUSDT.beacon"] = beacon;
    if (beacon !== ethers.ZeroAddress) impl = await new ethers.Contract(beacon, ["function implementation() view returns (address)"], p).implementation();
  }
  out["cUSDT.implementation"] = impl;
  out["cUSDT.proxyAdmin"] = await slotAddr(CUSDT, ADMIN_SLOT);
  out["cUSDT.implementation.codeSize"] = ((await p.getCode(impl)).length - 2) / 2;
  const code = (await p.getCode(impl)).toLowerCase();
  const sigs = [
    "confidentialTransferFrom(address,address,bytes32)",
    "confidentialTransfer(address,bytes32)",
    "confidentialTransferFrom(address,address,bytes32,bytes)",
    "confidentialTransfer(address,bytes32,bytes)",
    "setOperator(address,uint48)",
    "isOperator(address,address)",
    "wrap(address,uint256)",
    "confidentialBalanceOf(address)",
  ];
  for (const s of sigs) {
    const sel = ethers.id(s).slice(2, 10);
    out[`selector ${s} (0x${sel})`] = code.includes(`63${sel}`) ? "present" : "NOT FOUND";
  }
  console.table(out);
  const dir = path.resolve(__dirname, "../../proofs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "token-probe.json"), JSON.stringify(out, null, 2) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
