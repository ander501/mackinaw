// src/components/ReplayHand.jsx
import React from 'react';

const SUIT_ORDER = ['S', 'H', 'D', 'C'];
const SUIT_SYMBOLS = { S: '♠', H: '♥', D: '♦', C: '♣' };

function calculateHCP(cards) {
  let hcp = 0;
  for (const card of cards) {
    if (card.rank === 14) hcp += 4;
    else if (card.rank === 13) hcp += 3;
    else if (card.rank === 12) hcp += 2;
    else if (card.rank === 11) hcp += 1;
  }
  return hcp;
}

export default function ReplayHand({
  cards = [],
  playedBeforeIds = new Set(),
  currentTrickCardId = null,
  isCurrentTrickWinner = false,
  isCurrentTrickLeader = false,
  hidePlayed = false
}) {
  if (!Array.isArray(cards) || cards.length === 0) {
    return <div className="replay-hand-card replay-hand-empty">No hand data</div>;
  }

  const groups = { S: [], H: [], D: [], C: [] };
  for (const card of cards) {
    if (groups[card.suit]) {
      groups[card.suit].push(card);
    }
  }
  for (const suit of SUIT_ORDER) {
    groups[suit].sort((a, b) => b.rank - a.rank);
  }

  const hcp = calculateHCP(cards);

  return (
    <div
      className={`replay-hand-card ${isCurrentTrickWinner ? 'replay-hand-winner' : ''}`}
    >
      <div className="replay-hand-meta">
        <span>{hcp} HCP</span>
        {isCurrentTrickWinner && <span className="replay-tag replay-tag-win">WIN</span>}
        {!isCurrentTrickWinner && isCurrentTrickLeader && <span className="replay-tag replay-tag-lead">LEAD</span>}
      </div>

      <div className="replay-suit-list">
        {SUIT_ORDER.map((suit) => {
          const isRed = suit === 'H' || suit === 'D';
          const suitCards = groups[suit].filter(
            (card) => !hidePlayed || !playedBeforeIds.has(card.id)
          );

          return (
            <div key={suit} className="replay-suit-row">
              <span className={`replay-suit-symbol ${isRed ? 'suit-red' : 'suit-black'}`}>
                {SUIT_SYMBOLS[suit]}
              </span>
              <div className="replay-ranks">
                {suitCards.length === 0 ? (
                  <span className="replay-void">—</span>
                ) : (
                  suitCards.map((card) => {
                    const isPlayedBefore = playedBeforeIds.has(card.id);
                    const isCurrent = card.id === currentTrickCardId;
                    let rankClass = 'replay-rank';
                    if (isRed) rankClass += ' suit-red';
                    else rankClass += ' suit-black';
                    if (isCurrent) rankClass += ' replay-rank-current';
                    else if (isPlayedBefore) rankClass += ' replay-rank-played';

                    return (
                      <span key={card.id} className={rankClass}>
                        {card.name}
                      </span>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
