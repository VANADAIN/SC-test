// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title MockRewardToken
 * @dev A simple ERC20 token for testing purposes with minting functionality
 */
contract MockRewardToken is ERC20, Ownable {
    uint8 private _decimals;
    
    constructor(
        string memory name,
        string memory symbol,
        uint256 initialSupply
    ) ERC20(name, symbol) Ownable(msg.sender) {
        
        if (initialSupply > 0) {
            _mint(msg.sender, initialSupply);
        }
    }
    
    
    /**
     * @dev Mint tokens to specified address
     * @param to Address to mint tokens to
     * @param amount Amount of tokens to mint (in wei)
     */
    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
    
    /**
     * @dev Burn tokens from caller's balance
     * @param amount Amount of tokens to burn (in wei)
     */
    function burn(uint256 amount) external {
        _burn(msg.sender, amount);
    }
    
    
    /**
     * @dev Transfer ownership and mint tokens to new owner
     * @param newOwner New owner address
     * @param amount Amount to mint to new owner
     */
    function transferOwnershipAndMint(address newOwner, uint256 amount) external onlyOwner {
        if (amount > 0) {
            _mint(newOwner, amount);
        }
        _transferOwnership(newOwner);
    }
}