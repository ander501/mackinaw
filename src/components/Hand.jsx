// src/components/Hand.jsx
import React from 'react';
import { getSuitOrdering, sortCardsBySuitOrder } from '../engine/bridgeLogic';

const SUIT_SYMBOLS = { C: '♣', D: '♦', H: '♥', S: '♠' };

function groupCardsBySuit(cards) {
  const groups = { S: [], H: [], D: [], C: [] };
  if (Array.isArray(cards)) {
    cards.forEach((card) => {
      if (groups[card.suit]) {
        groups[card.suit].push(card);
      }
    });
  }
  // Sort descending rank in each suit
  for (const s in groups) {
    groups[s].sort((a, b) => b.rank - a.rank);
  }
  return groups;
}

export default function Hand({
  cards,
  isMyTurn,
  legalPlays = [],
  onPlayCard,
  isDummyExposed = false,
  isDeclarer = false,
  seatKey = '',
  trumpSuit = null
}) {
  if (typeof cards === 'number') {
    // Face-down cards (shown only during pre-game seating)
    const count = cards;
    return (
      <div className="hand-container hand-backs">
        {Array.from({ length: count }).map((_, idx) => (
          <div
            key={idx}
            className="card-item card-back"
            style={{
              marginLeft: idx === 0 ? 0 : '-32px'
            }}
          >
            <div className="card-back-emblem">🂠</div>
          </div>
        ))}
      </div>
    );
  }

  if (!cards || cards.length === 0) {
    return <div className="hand-container" style={{ color: '#94a3b8', fontSize: '0.8rem' }}>No cards left</div>;
  }

  // SPECIAL DUMMY EXPOSED LAYOUT: Horizontal columns per suit, trump on left, alternating colors
  if (isDummyExposed) {
    const suitGroups = groupCardsBySuit(cards);
    const suitOrdering = getSuitOrdering(trumpSuit);

    return (
      <div className="dummy-hand-container">
        {suitOrdering.map((suit) => {
          const suitCards = suitGroups[suit];
          if (!suitCards || suitCards.length === 0) return null;

          const isRed = suit === 'H' || suit === 'D';

          return (
            <div key={suit} className="dummy-suit-column">
              {suitCards.map((card, idx) => {
                const isPlayable = isMyTurn && legalPlays.some((c) => c.id === card.id);

                return (
                  <div
                    key={card.id}
                    className={`card-item dummy-card ${isRed ? 'card-red' : 'card-black'} ${isPlayable ? 'playable' : 'disabled'}`}
                    style={{
                      marginTop: idx > 0 ? '-44px' : 0,
                      zIndex: idx + 1
                    }}
                    onClick={() => {
                      if (isPlayable && onPlayCard) {
                        onPlayCard(card.id);
                      }
                    }}
                  >
                    <div className="card-top">
                      <span className="card-rank">{card.name}</span>
                      <span className="card-suit-sm">{SUIT_SYMBOLS[card.suit]}</span>
                    </div>
                    <div className="card-center-suit">{SUIT_SYMBOLS[card.suit]}</div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  }

  // Standard player hand:
  // Always alternate suit colors so red suits and black suits are clearly separated.
  // Declarer puts trump suit on the left (matching dummy); other hands use alternating S-H-C-D.
  const displayCards = sortCardsBySuitOrder(cards, isDeclarer ? trumpSuit : 'NT');

  return (
    <div className="hand-container player-hand-scroll">
      <div className="player-hand-fan">
        {displayCards.map((card, idx) => {
          const isRed = card.suit === 'H' || card.suit === 'D';
          const isPlayable = isMyTurn && legalPlays.some((c) => c.id === card.id);
          const isNewSuit = idx > 0 && displayCards[idx - 1].suit !== card.suit;

          return (
            <div
              key={card.id}
              className={`card-item player-card ${isRed ? 'card-red' : 'card-black'} ${isPlayable ? 'playable' : 'disabled'} ${isNewSuit ? 'new-suit-gap' : ''}`}
              style={{
                zIndex: idx + 1
              }}
              onClick={() => {
                if (isPlayable && onPlayCard) {
                  onPlayCard(card.id);
                }
              }}
            >
              <div className="card-top">
                <span className="card-rank">{card.name}</span>
                <span className="card-suit-sm">{SUIT_SYMBOLS[card.suit]}</span>
              </div>
              <div className="card-center-suit">{SUIT_SYMBOLS[card.suit]}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
