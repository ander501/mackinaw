// src/components/BiddingBox.jsx
import React, { useState, useEffect } from 'react';
import { isValidBid } from '../engine/bridgeLogic';

const SUITS = ['C', 'D', 'H', 'S', 'NT'];
const SUIT_SYMBOLS = { C: '♣', D: '♦', H: '♥', S: '♠', NT: 'NT' };
const SUIT_NAMES = { C: 'Clubs', D: 'Diamonds', H: 'Hearts', S: 'Spades', NT: 'NT' };
const SEAT_NAMES = { N: 'North', E: 'East', S: 'South', W: 'West' };
const ALL_LEVELS = [1, 2, 3, 4, 5, 6, 7];

function formatBidLabel(bid) {
  if (!bid) return '';
  if (bid === 'P') return 'Pass';
  if (bid === 'X') return 'Double (X)';
  if (bid === 'XX') return 'Redouble (XX)';
  const level = bid[0];
  const suit = bid.slice(1);
  return `${level}${SUIT_SYMBOLS[suit] || suit}`;
}

export default function BiddingBox({
  isMyTurn,
  biddingHistory = [],
  onPlaceBid,
  mySeat,
  currentTurn,
  seats
}) {
  const [selectedBid, setSelectedBid] = useState(null);

  // Clear selection whenever the auction advances or turn changes
  useEffect(() => {
    setSelectedBid(null);
  }, [biddingHistory.length, isMyTurn, currentTurn]);

  // Check eligibility for special calls
  const canPass = isValidBid('P', biddingHistory, mySeat);
  const canDouble = isValidBid('X', biddingHistory, mySeat);
  const canRedouble = isValidBid('XX', biddingHistory, mySeat);

  // Only show columns (levels) that have at least one eligible bid, increasing left to right
  const eligibleLevels = ALL_LEVELS.filter((level) =>
    SUITS.some((suit) => isValidBid(`${level}${suit}`, biddingHistory, mySeat))
  );

  const turnPlayerName =
    seats && seats[currentTurn]
      ? seats[currentTurn].name
      : SEAT_NAMES[currentTurn] || currentTurn;

  const isSelectionValid =
    Boolean(selectedBid) && isMyTurn && isValidBid(selectedBid, biddingHistory, mySeat);

  const handleSelect = (bid) => {
    if (!isMyTurn) return;
    setSelectedBid((prev) => (prev === bid ? null : bid));
  };

  const handleSubmit = () => {
    if (!isSelectionValid) return;
    onPlaceBid(selectedBid);
    setSelectedBid(null);
  };

  const colCount = Math.max(eligibleLevels.length, 1);
  const gridTemplate = `32px repeat(${colCount}, minmax(36px, 1fr))`;

  return (
    <div className={`bidding-box-center ${isMyTurn ? 'my-turn' : 'waiting-turn'}`}>
      {/* Header Banner */}
      <div className="bidding-box-header">
        {isMyTurn ? (
          <div className="bidding-turn-active">
            <span className="bidding-glow-dot" />
            <span>
              ★ YOUR TURN TO BID {mySeat ? `(${SEAT_NAMES[mySeat]})` : ''}
            </span>
          </div>
        ) : (
          <div className="bidding-turn-waiting">
            <span>
              Waiting for {turnPlayerName} ({SEAT_NAMES[currentTurn]}) to bid...
            </span>
          </div>
        )}
      </div>

      {/* Suit-Row x Level-Column Grid (Clubs, Diamonds, Hearts, Spades, NT; levels 1->7 left to right) */}
      {eligibleLevels.length > 0 && (
        <div className="bidding-matrix-scroll">
          <div className="bidding-matrix">
            {/* Level Header Row */}
            <div
              className="bidding-matrix-row bidding-matrix-header"
              style={{ gridTemplateColumns: gridTemplate }}
            >
              <span className="bidding-suit-row-label" />
              {eligibleLevels.map((level) => (
                <span key={level} className="level-col-header">
                  {level}
                </span>
              ))}
            </div>

            {/* One row per suit: C, D, H, S, NT */}
            {SUITS.map((suit) => {
              const isRed = suit === 'H' || suit === 'D';
              const isNT = suit === 'NT';
              const rowHasEligible = eligibleLevels.some((level) =>
                isValidBid(`${level}${suit}`, biddingHistory, mySeat)
              );
              if (!rowHasEligible) return null;

              return (
                <div
                  key={suit}
                  className="bidding-matrix-row"
                  style={{ gridTemplateColumns: gridTemplate }}
                >
                  <span
                    className={`bidding-suit-row-label ${isRed ? 'red' : isNT ? 'nt' : ''}`}
                    title={SUIT_NAMES[suit]}
                  >
                    {SUIT_SYMBOLS[suit]}
                  </span>

                  {eligibleLevels.map((level) => {
                    const bidStr = `${level}${suit}`;
                    const isEligible = isValidBid(bidStr, biddingHistory, mySeat);

                    if (!isEligible) {
                      return <div key={bidStr} className="bid-slot-empty" />;
                    }

                    const isSelected = selectedBid === bidStr;
                    return (
                      <button
                        key={bidStr}
                        type="button"
                        className={`bid-btn ${isRed ? 'bid-red' : isNT ? 'bid-nt' : 'bid-black'} ${isSelected ? 'bid-selected' : ''}`}
                        disabled={!isMyTurn}
                        aria-pressed={isSelected}
                        onClick={() => handleSelect(bidStr)}
                      >
                        {level}
                        {SUIT_SYMBOLS[suit]}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Special Calls + Submit Finalization Bar */}
      <div className="bidding-action-footer">
        <div className="bidding-special-bar">
          {canPass && (
            <button
              type="button"
              className={`special-bid-btn pass-btn ${selectedBid === 'P' ? 'bid-selected' : ''}`}
              disabled={!isMyTurn}
              aria-pressed={selectedBid === 'P'}
              onClick={() => handleSelect('P')}
              title="Select Pass"
            >
              PASS
            </button>
          )}
          {canDouble && (
            <button
              type="button"
              className={`special-bid-btn double-btn ${selectedBid === 'X' ? 'bid-selected' : ''}`}
              disabled={!isMyTurn}
              aria-pressed={selectedBid === 'X'}
              onClick={() => handleSelect('X')}
              title="Select Double"
            >
              DOUBLE
            </button>
          )}
          {canRedouble && (
            <button
              type="button"
              className={`special-bid-btn redouble-btn ${selectedBid === 'XX' ? 'bid-selected' : ''}`}
              disabled={!isMyTurn}
              aria-pressed={selectedBid === 'XX'}
              onClick={() => handleSelect('XX')}
              title="Select Redouble"
            >
              REDOUBLE
            </button>
          )}
        </div>

        <button
          type="button"
          className="submit-bid-btn"
          disabled={!isSelectionValid}
          onClick={handleSubmit}
        >
          {isSelectionValid
            ? `Submit ${formatBidLabel(selectedBid)}`
            : 'Select a Bid'}
        </button>
      </div>
    </div>
  );
}
