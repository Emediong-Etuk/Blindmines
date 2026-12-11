import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";
import "@typechain/hardhat";
import "hardhat-deploy";
import "hardhat-gas-reporter";
import "solidity-coverage";

import * as dotenv from "dotenv";
import * as path from "path";
import type { HardhatUserConfig } from "hardhat/config";

import "./tasks/accounts";

// Secrets live in the repo-root .env (git-ignored). See .env.example.
dotenv.config({ path: path.resolve(__dirname, "../.env") });

// Hardhat's HTTP provider only reads lowercase `http_proxy`. Behind an HTTPS-only egress proxy,
// reuse HTTPS_PROXY so JSON-RPC calls are tunnelled (no-op when no proxy is configured).
if (!process.env.http_proxy && process.env.HTTPS_PROXY) process.env.http_proxy = process.env.HTTPS_PROXY;

const SEPOLIA_RPC_URL = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
const TEST_MNEMONIC = "test test test test test test test test test test test junk";

// Sepolia signers: [deployer, keeper, sponsor, labAttacker]. Only the ones that are set are loaded.
const sepoliaKeys = [process.env.DEPLOYER_PK, process.env.KEEPER_PK, process.env.SPONSOR_PK, process.env.LAB_ATTACKER_PK]
  .filter((k): k is string => !!k && k.length > 0)
  .map((k) => (k.startsWith("0x") ? k : `0x${k}`));

const config: HardhatUserConfig = {
  defaultNetwork: "hardhat",
  namedAccounts: {
    deployer: 0,
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY || "",
  },
  sourcify: { enabled: false },
  gasReporter: {
    currency: "USD",
    enabled: process.env.REPORT_GAS ? true : false,
    excludeContracts: [],
  },
  networks: {
    hardhat: {
      accounts: { mnemonic: TEST_MNEMONIC, count: 20 },
      chainId: 31337,
      allowUnlimitedContractSize: false,
    },
    localhost: {
      accounts: { mnemonic: TEST_MNEMONIC, count: 20 },
      chainId: 31337,
      url: "http://localhost:8545",
    },
    sepolia: {
      accounts: sepoliaKeys,
      chainId: 11155111,
      url: SEPOLIA_RPC_URL,
      timeout: 180_000,
    },
  },
  paths: {
    artifacts: "./artifacts",
    cache: "./cache",
    sources: "./contracts",
    tests: "./test",
  },
  mocha: {
    timeout: 600_000,
  },
  solidity: {
    version: "0.8.27",
    settings: {
      metadata: {
        bytecodeHash: "none",
      },
      optimizer: {
        enabled: true,
        runs: 200,
      },
      viaIR: false,
      evmVersion: "cancun",
    },
  },
  typechain: {
    outDir: "types",
    target: "ethers-v6",
  },
};

export default config;
