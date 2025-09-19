# Comments

We can enhance the current approach of the contract with:
- Moving to OwnableTwoStep or AC (safety)
- Minor gas optimizations
- Handle changing of reward rate by ADMIN/owner
- Combine withdrawal with claiming for better UX
- Param reward rate initialization (DX)
- Introduce custom errors (DX, gas optimization)
- Named imports (optional, solidity conventions)
- Better rounding math
- Better test coverage (safety)
- Add ADMIN withdrawals from the contract of other non-reward tokens (optional, misclicks and ocassional transfers, UX)
- Use non static multiplier for any possible, but limited to X period of lockup (optional, architecture)
- Make it UUPS Upgradeable for flexibility (optional, if upgrades are required)



# Sample Hardhat Project

This project demonstrates a basic Hardhat use case. It comes with a sample contract, a test for that contract, and a Hardhat Ignition module that deploys that contract.

Try running some of the following tasks:

```shell
npx hardhat help
npx hardhat test
REPORT_GAS=true npx hardhat test
npx hardhat node
npx hardhat ignition deploy ./ignition/modules/Lock.js
```
