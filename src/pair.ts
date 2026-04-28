import { BigDecimal, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts";
import { Swap } from "../generated/templates/UniswapV2Pair/UniswapV2Pair";
import {
  SwapEvent,
  SandwichAttack,
  TrackedPair,
  PairBlock,
} from "../generated/schema";
import { WETH_ADDRESS, ZERO_BD, ZERO_BI } from "./constants";
import { toDecimal, getOrCreateMEVBot } from "./helpers";

export function handleSwap(event: Swap): void {
  let pairAddress = event.address;
  let pairId = Bytes.fromHexString(pairAddress.toHexString());

  // Load TrackedPair to get token info and WETH position
  let trackedPair = TrackedPair.load(pairId);
  if (trackedPair === null) {
    return;
  }

  let token0 = trackedPair.token0;
  let token1 = trackedPair.token1;
  let tokenAddr = trackedPair.token;

  // Determine if token0 is WETH
  let wethBytes = Bytes.fromHexString(WETH_ADDRESS.toHexString());
  let isToken0WETH = token0.equals(wethBytes);

  // Determine swap direction and amounts
  let amountETH: BigDecimal;
  let amountToken: BigDecimal;
  let direction: string;

  if (isToken0WETH) {
    // WETH is token0
    // BUY token: ETH goes in (amount0In > 0), token comes out (amount1Out > 0)
    // SELL token: token goes in (amount1In > 0), ETH comes out (amount0Out > 0)
    if (event.params.amount0In.gt(ZERO_BI)) {
      direction = "BUY";
      amountETH = toDecimal(event.params.amount0In);
      amountToken = toDecimal(event.params.amount1Out);
    } else {
      direction = "SELL";
      amountETH = toDecimal(event.params.amount0Out);
      amountToken = toDecimal(event.params.amount1In);
    }
  } else {
    // WETH is token1
    // BUY token: ETH goes in (amount1In > 0), token comes out (amount0Out > 0)
    // SELL token: token goes in (amount0In > 0), ETH comes out (amount1Out > 0)
    if (event.params.amount1In.gt(ZERO_BI)) {
      direction = "BUY";
      amountETH = toDecimal(event.params.amount1In);
      amountToken = toDecimal(event.params.amount0Out);
    } else {
      direction = "SELL";
      amountETH = toDecimal(event.params.amount1Out);
      amountToken = toDecimal(event.params.amount0In);
    }
  }

  // Get tx sender (the from address of the transaction)
  let txFrom = event.transaction.from;
  let txFromBytes = Bytes.fromHexString(txFrom.toHexString());

  // Create SwapEvent entity
  let swapId = Bytes.fromByteArray(
    event.transaction.hash.concatI32(event.logIndex.toI32())
  );
  let swapEvent = new SwapEvent(swapId);
  swapEvent.pair = pairId;
  swapEvent.token = tokenAddr;
  swapEvent.txFrom = txFromBytes;
  if (direction == "BUY") {
    swapEvent.direction = "BUY";
  } else {
    swapEvent.direction = "SELL";
  }
  swapEvent.amountETH = amountETH;
  swapEvent.amountToken = amountToken;
  swapEvent.block = event.block.number;
  swapEvent.logIndex = event.logIndex;
  swapEvent.timestamp = event.block.timestamp;
  swapEvent.txHash = event.transaction.hash;
  swapEvent.save();

  // Load/create PairBlock to track swaps in this block for this pair
  let pairBlockId =
    pairAddress.toHexString() + "-" + event.block.number.toString();
  let pairBlock = PairBlock.load(pairBlockId);
  if (pairBlock === null) {
    pairBlock = new PairBlock(pairBlockId);
    pairBlock.pair = pairId;
    pairBlock.block = event.block.number;
    pairBlock.swapCount = 0;
    pairBlock.actors = new Array<Bytes>(0);
    pairBlock.directions = new Array<string>(0);
    pairBlock.txHashes = new Array<Bytes>(0);
    pairBlock.logIndices = new Array<BigInt>(0);
    pairBlock.ethAmounts = new Array<BigDecimal>(0);
  }

  // Append this swap data using array mutation pattern
  let actors = pairBlock.actors;
  actors.push(txFromBytes);
  pairBlock.actors = actors;

  let directions = pairBlock.directions;
  directions.push(direction);
  pairBlock.directions = directions;

  let txHashes = pairBlock.txHashes;
  txHashes.push(event.transaction.hash);
  pairBlock.txHashes = txHashes;

  let logIndices = pairBlock.logIndices;
  logIndices.push(event.logIndex);
  pairBlock.logIndices = logIndices;

  let ethAmounts = pairBlock.ethAmounts;
  ethAmounts.push(amountETH);
  pairBlock.ethAmounts = ethAmounts;

  pairBlock.swapCount = pairBlock.swapCount + 1;
  pairBlock.save();

  // Scan for sandwich pattern after appending
  let currentActors = pairBlock.actors;
  let currentDirections = pairBlock.directions;
  let currentTxHashes = pairBlock.txHashes;
  let currentEthAmounts = pairBlock.ethAmounts;
  let len = currentActors.length;

  if (len >= 3) {
    let i = len - 1;
    // Check if latest swap completes a sandwich
    // actors[i] == actors[i-2] AND actors[i] != actors[i-1]
    // directions[i-2] == BUY AND directions[i] == SELL
    if (
      currentActors[i].equals(currentActors[i - 2]) &&
      !currentActors[i].equals(currentActors[i - 1]) &&
      currentDirections[i - 2] == "BUY" &&
      currentDirections[i] == "SELL"
    ) {
      let attackerAddr = currentActors[i];
      let victimAddr = currentActors[i - 1];

      // Profit estimate: what they got back minus what they spent
      let profit = currentEthAmounts[i].minus(currentEthAmounts[i - 2]);

      // Victim loss estimate: difference between what victim paid and backrun ETH
      let victimLoss = currentEthAmounts[i - 1].minus(currentEthAmounts[i - 1]);
      // A rough victim loss is the attacker's profit
      victimLoss = profit;

      // Create sandwich ID from frontrun tx + victim tx + backrun tx
      let sandwichId = Bytes.fromByteArray(
        currentTxHashes[i - 2]
          .concat(currentTxHashes[i - 1])
          .concat(currentTxHashes[i])
      );

      let sandwich = new SandwichAttack(sandwichId);
      sandwich.attacker = attackerAddr;
      sandwich.victim = victimAddr;
      sandwich.pair = pairId;
      sandwich.token = tokenAddr;
      sandwich.tokenName = trackedPair.tokenName;
      sandwich.tokenSymbol = trackedPair.tokenSymbol;
      sandwich.frontrunTx = currentTxHashes[i - 2];
      sandwich.victimTx = currentTxHashes[i - 1];
      sandwich.backrunTx = currentTxHashes[i];
      sandwich.attackerProfit = profit;
      sandwich.victimLoss = victimLoss;
      sandwich.block = event.block.number;
      sandwich.timestamp = event.block.timestamp;
      sandwich.save();

      // Update MEVBot entity
      let bot = getOrCreateMEVBot(attackerAddr, event.block.timestamp);
      bot.attackCount = bot.attackCount + 1;
      bot.totalProfit = bot.totalProfit.plus(profit);
      bot.lastSeen = event.block.timestamp;
      bot.save();

      // Update TrackedPair sandwich count
      trackedPair.sandwichCount = trackedPair.sandwichCount + 1;
      trackedPair.save();
    }
  }
}
