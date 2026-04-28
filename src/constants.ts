import { Address, BigDecimal, BigInt } from "@graphprotocol/graph-ts";

export const WETH_ADDRESS = Address.fromString(
  "0x4200000000000000000000000000000000000006"
);

export const ZERO_ADDRESS = Address.fromString(
  "0x0000000000000000000000000000000000000000"
);

export const ZERO_BD = BigDecimal.fromString("0");
export const ONE_BD = BigDecimal.fromString("1");
export const ZERO_BI = BigInt.fromI32(0);
export const ONE_BI = BigInt.fromI32(1);
export const ETH_DECIMALS = BigInt.fromI32(18);
