import { BigDecimal, BigInt, Bytes } from "@graphprotocol/graph-ts";
import { MEVBot } from "../generated/schema";
import { ZERO_BD, ZERO_BI } from "./constants";

export function toDecimal(value: BigInt, decimals: i32 = 18): BigDecimal {
  let divisor = BigInt.fromI32(10)
    .pow(u8(decimals))
    .toBigDecimal();
  return value.toBigDecimal().div(divisor);
}

export function getOrCreateMEVBot(address: Bytes, timestamp: BigInt): MEVBot {
  let bot = MEVBot.load(address);
  if (bot === null) {
    bot = new MEVBot(address);
    bot.attackCount = 0;
    bot.totalProfit = ZERO_BD;
    bot.firstSeen = timestamp;
    bot.lastSeen = timestamp;
    bot.save();
  }
  return bot;
}
