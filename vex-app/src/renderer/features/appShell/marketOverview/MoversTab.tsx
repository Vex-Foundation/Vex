/**
 * The Movers tab: the biggest 24 hour gainers and losers, merged by asset or
 * on one venue, from `market.topMovers`'s own handler in main.
 */

import type { JSX } from "react";
import type { MoverRow } from "@vex-lib/market-overview/result-schema.js";
import type { MarketMoversOutput } from "@shared/schemas/market-overview.js";
import { AskVexKey, moverQuestion } from "./AskVexKey.js";
import { changeDirection, changeText, marketWords, priceText, venueName, volumeText } from "./overview-format.js";

export function MoversTab({ movers }: { readonly movers: MarketMoversOutput }): JSX.Element {
  return (
    <div className="vex-mk__cols" data-testid="overview-movers">
      <MoverList title="Gainers" rows={movers.gainers} testId="overview-gainers" />
      <MoverList title="Losers" rows={movers.losers} testId="overview-losers" />
    </div>
  );
}

function MoverList({
  title,
  rows,
  testId,
}: {
  readonly title: string;
  readonly rows: readonly MoverRow[];
  readonly testId: string;
}): JSX.Element {
  return (
    <section aria-label={title} className="vex-mk__col vex-mk__sec" data-testid={testId}>
      <div className="vex-mk__hrow">
        <h2 className="vex-mk__h">{title}</h2>
        <span className="vex-mk__count">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="vex-mk__note">Nothing passes the filters right now.</p>
      ) : (
        <div className="vex-mk__table">
          <div className="vex-mk__row vex-mk__row--figs vex-mk__row--head" aria-hidden="true">
            <span>Asset</span>
            <span className="vex-mk__r">Price</span>
            <span className="vex-mk__r">24h volume</span>
            <span />
          </div>
          {rows.map((row) => (
            <MoverLine key={`${row.venue}:${row.symbol}`} row={row} />
          ))}
        </div>
      )}
    </section>
  );
}

function MoverLine({ row }: { readonly row: MoverRow }): JSX.Element {
  const others = row.otherVenues.length === 0 ? "" : ` · also ${row.otherVenues.map(venueName).join(", ")}`;
  return (
    <div className="vex-mk__item" data-testid="overview-mover" data-base={row.base}>
      <div className="vex-mk__row vex-mk__row--figs">
        <span className="vex-mk__name">
          <span className="vex-mk__label">{row.base}</span>
          <span className="vex-mk__sub">{`${marketWords(row.venue, row.symbol)}${others}`}</span>
        </span>
        <span className="vex-mk__r vex-mk__fig">
          <span className="vex-num vex-mk__price">{priceText(row.price)}</span>
          <span className="vex-num vex-mk__change" data-trade={changeDirection(row.changePct24h)}>
            {changeText(row.changePct24h)}
          </span>
        </span>
        <span className="vex-mk__r vex-num">{volumeText(row.quoteVolume24h)}</span>
        <span className="vex-mk__keys">
          <AskVexKey message={moverQuestion(row)} label={row.base} />
        </span>
      </div>
    </div>
  );
}
