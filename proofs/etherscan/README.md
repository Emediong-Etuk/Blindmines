# Etherscan verification

**Both contracts are verified** (2026-12-11, `hardhat verify --network sepolia`):
[BlindMines](https://sepolia.etherscan.io/address/0xDDd5442Fdd125459a4f27135CD3bC65F8bbb7428#code) ·
[NaiveMines](https://sepolia.etherscan.io/address/0xacad23EfA09D2f90b21fe2A189e86F0a519c41E0#code).
`verified.json` is Etherscan's own answer (API v2 `getsourcecode`): contract name, solc v0.8.27, optimizer 200,
`cancun`, constructor arguments.

## Inputs

`standard-input.json` is the exact Solidity standard-JSON input that hardhat-deploy compiled for the Sepolia deployment
(`contracts/deployments/sepolia/solcInputs/e177cda400937773d98fb34dc178615b.json`). Recompiling it with solc 0.8.27
reproduces the on-chain runtime bytecode of both contracts byte for byte (immutables aside), checked 2026-12-11.

| Contract | Address | Contract name field | Constructor arguments (ABI-encoded) |
|---|---|---|---|
| BlindMines | `0xDDd5442Fdd125459a4f27135CD3bC65F8bbb7428` | `contracts/BlindMines.sol:BlindMines` | `0000000000000000000000004e7b06d78965594eb5ef5414c357ca21e15544910000000000000000000000009aa3de0ec4743b7eddb909a91473a3f7138c4dea` |
| NaiveMines | `0xacad23EfA09D2f90b21fe2A189e86F0a519c41E0` | `contracts/NaiveMines.sol:NaiveMines` | `0000000000000000000000004e7b06d78965594eb5ef5414c357ca21e15544910000000000000000000000009aa3de0ec4743b7eddb909a91473a3f7138c4dea` |

Arguments: `(token = 0x4E7B06D78965594eB5EF5414c357ca21E1554491, owner = 0x9aA3dE0ec4743b7Eddb909A91473A3F7138C4deA)`.

**With an API key** (in `.env`), from `contracts/`:
`pnpm exec hardhat verify --network sepolia <address> 0x4E7B06D78965594eB5EF5414c357ca21E1554491 0x9aA3dE0ec4743b7Eddb909A91473A3F7138C4deA`.

**In the browser:** sepolia.etherscan.io → the contract → *Contract* → *Verify and Publish* → compiler type
"Solidity (Standard-Json-Input)", compiler v0.8.27+commit.40a35a09, licence "BSD-3-Clause-Clear" → upload `standard-input.json` →
paste the constructor arguments above.
