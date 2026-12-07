import type {
  LighterTradingEnvironment,
  LighterTradingMarket,
  LighterTradingMarketType,
} from "@shared/schemas/lighter-trading.js";
import { verifiedLighterStockTicker } from "@vex-lib/lighter-stock-listings.js";
import { marketSymbols } from "./format.js";

export type LighterMarketSection = "stocks" | "perp" | "spot";
export type LighterMarketAssetClass = "stock" | "unclassified";

type MarketIdentity = Pick<
  LighterTradingMarket,
  "baseAssetId" | "marketId" | "marketType" | "quoteAssetId" | "symbol"
>;

export interface LighterMarketClassification {
  readonly assetClass: LighterMarketAssetClass;
  readonly executionType: LighterTradingMarketType;
  readonly section: LighterMarketSection;
  readonly ticker: string;
}

export function classifyLighterMarket(
  environment: LighterTradingEnvironment,
  market: MarketIdentity,
): LighterMarketClassification {
  const verifiedTicker = verifiedLighterStockTicker(environment, market);
  if (verifiedTicker !== undefined) {
    return {
      assetClass: "stock",
      executionType: market.marketType,
      section: "stocks",
      ticker: verifiedTicker,
    };
  }

  return {
    assetClass: "unclassified",
    executionType: market.marketType,
    section: market.marketType,
    ticker: marketSymbols(market.symbol, market.marketType).base,
  };
}

export function marketSectionFor(
  environment: LighterTradingEnvironment,
  market: MarketIdentity,
): LighterMarketSection {
  return classifyLighterMarket(environment, market).section;
}

export function marketProductLabel(
  classification: LighterMarketClassification,
): string {
  if (classification.assetClass === "stock") {
    return classification.executionType === "spot"
      ? "Stock token · Spot"
      : "Stock · Perpetual";
  }
  return classification.executionType === "perp" ? "Perpetual" : "Spot";
}
