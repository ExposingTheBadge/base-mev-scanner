import { Address, Bytes } from "@graphprotocol/graph-ts";
import { PairCreated } from "../generated/UniswapV2Factory/UniswapV2Factory";
import { UniswapV2Pair as PairTemplate } from "../generated/templates";
import { ERC20 } from "../generated/UniswapV2Factory/ERC20";
import { TrackedPair } from "../generated/schema";
import { WETH_ADDRESS } from "./constants";

export function handlePairCreated(event: PairCreated): void {
  let token0 = event.params.token0;
  let token1 = event.params.token1;
  let pairAddress = event.params.pair;

  // Only track WETH pairs
  let isToken0WETH = token0.equals(WETH_ADDRESS);
  let isToken1WETH = token1.equals(WETH_ADDRESS);

  if (!isToken0WETH && !isToken1WETH) {
    return;
  }

  // The non-WETH token
  let tokenAddress: Address;
  if (isToken0WETH) {
    tokenAddress = token1;
  } else {
    tokenAddress = token0;
  }

  // Read token metadata
  let tokenContract = ERC20.bind(tokenAddress);
  let nameResult = tokenContract.try_name();
  let symbolResult = tokenContract.try_symbol();

  let tokenName = "Unknown";
  let tokenSymbol = "???";
  if (!nameResult.reverted) {
    tokenName = nameResult.value;
  }
  if (!symbolResult.reverted) {
    tokenSymbol = symbolResult.value;
  }

  // Create TrackedPair entity
  let pairId = Bytes.fromHexString(pairAddress.toHexString());
  let pair = new TrackedPair(pairId);
  pair.token0 = Bytes.fromHexString(token0.toHexString());
  pair.token1 = Bytes.fromHexString(token1.toHexString());
  pair.token = Bytes.fromHexString(tokenAddress.toHexString());
  pair.tokenName = tokenName;
  pair.tokenSymbol = tokenSymbol;
  pair.createdBlock = event.block.number;
  pair.sandwichCount = 0;
  pair.save();

  // Start indexing this pair
  PairTemplate.create(pairAddress);
}
