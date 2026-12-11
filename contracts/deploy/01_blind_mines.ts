import * as fs from "fs";
import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";
import * as path from "path";

const SEPOLIA_CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491"; // official cUSDTMock (Zama Sepolia registry)
const SEPOLIA_USDT = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0";

/**
 * Idempotent deploy (hardhat-deploy reuses an existing deployment with identical bytecode + args).
 * Sepolia: builds on the official cUSDTMock and writes proofs/deployments.json.
 * Local:   deploys MockUSDT + MockConfidentialUSDT first.
 */
const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  // Bring up the FHEVM environment (deploys the mock coprocessor on local networks): the game constructors
  // perform an FHE operation (pool = asEuint64(0)).
  if (hre.network.name === "hardhat") {
    hre.deployments.log("Skipping: deploy to `localhost` (pnpm chain) or `sepolia`. Tests deploy their own fixtures.");
    return;
  }
  await hre.fhevm.initializeCLIApi();
  const { deployer } = await hre.getNamedAccounts();
  const { deploy, log } = hre.deployments;
  const isSepolia = hre.network.name === "sepolia";
  const owner = process.env.OWNER_ADDRESS || deployer;

  let token = SEPOLIA_CUSDT;
  let underlying = SEPOLIA_USDT;
  if (!isSepolia) {
    const usdt = await deploy("MockUSDT", { from: deployer, log: true });
    const c = await deploy("MockConfidentialUSDT", { from: deployer, args: [usdt.address], log: true });
    token = c.address;
    underlying = usdt.address;
  }

  const blind = await deploy("BlindMines", { from: deployer, args: [token, owner], log: true, waitConfirmations: isSepolia ? 2 : 1 });
  const naive = await deploy("NaiveMines", { from: deployer, args: [token, owner], log: true, waitConfirmations: isSepolia ? 2 : 1 });
  log(`BlindMines: ${blind.address}\nNaiveMines: ${naive.address} (INTENTIONALLY VULNERABLE control)`);

  if (!isSepolia) return;

  const block = async (h?: string) => (h ? (await hre.ethers.provider.getTransactionReceipt(h))?.blockNumber ?? 0 : 0);
  const solc = hre.config.solidity.compilers[0];
  const out = {
    network: "sepolia",
    chainId: 11155111,
    deployedAt: new Date().toISOString(),
    deployer,
    owner,
    token,
    underlying,
    tokenProbe: "proofs/token-probe.json",
    BlindMines: {
      address: blind.address,
      txHash: blind.transactionHash,
      block: await block(blind.transactionHash),
      etherscan: `https://sepolia.etherscan.io/address/${blind.address}#code`,
    },
    NaiveMines: {
      address: naive.address,
      txHash: naive.transactionHash,
      block: await block(naive.transactionHash),
      etherscan: `https://sepolia.etherscan.io/address/${naive.address}#code`,
      note: "INTENTIONALLY VULNERABLE control for the Exploit Lab",
    },
    compiler: { version: solc.version, settings: solc.settings },
    packages: {
      "@fhevm/solidity": "0.11.1",
      "@openzeppelin/confidential-contracts": "0.5.3",
      "@openzeppelin/contracts": "5.6.1",
    },
  };
  const f = path.resolve(__dirname, "../../proofs/deployments.json");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(out, null, 2) + "\n");
  log(`wrote ${f}`);

  if (process.env.ETHERSCAN_API_KEY) {
    for (const [name, d] of [
      ["BlindMines", blind],
      ["NaiveMines", naive],
    ] as const) {
      try {
        await hre.run("verify:verify", { address: d.address, constructorArguments: [token, owner] });
        log(`verified ${name}`);
      } catch (e) {
        log(`verify ${name}: ${(e as Error).message.split("\n")[0]}`);
      }
    }
  }
};

export default func;
func.id = "deploy_blind_mines";
func.tags = ["BlindMines"];
