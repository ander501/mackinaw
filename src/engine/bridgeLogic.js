// src/engine/bridgeLogic.js
// Shared Bridge rules and legal play helpers for client UI & server

export function getLegalPlays(hand, currentTrick = [], ledSuit = null) {
  if (!Array.isArray(hand) || hand.length === 0) return [];
  if (!ledSuit || !currentTrick || currentTrick.length === 0) return hand;

  const sameSuitCards = hand.filter(c => c.suit === ledSuit);
  if (sameSuitCards.length > 0) {
    return sameSuitCards;
  }
  return hand;
}

const PARTNERSHIPS = { N: 'NS', S: 'NS', E: 'EW', W: 'EW' };

export function getBidValue(bid) {
  if (['P', 'Pass', 'X', 'XX'].includes(bid)) return 0;
  const level = parseInt(bid[0], 10);
  const suit = bid.slice(1);
  const suitVal = { C: 1, D: 2, H: 3, S: 4, NT: 5 }[suit];
  return (level - 1) * 5 + suitVal;
}

export function isValidBid(bid, biddingHistory = [], playerSeat = null) {
  const nonPassBids = biddingHistory.filter(b => b.bid !== 'P' && b.bid !== 'Pass');
  const lastNonPass = nonPassBids.length > 0 ? nonPassBids[nonPassBids.length - 1] : null;

  if (bid === 'P' || bid === 'Pass') return true;

  if (bid === 'X') {
    if (!lastNonPass) return false;
    if (lastNonPass.bid === 'X' || lastNonPass.bid === 'XX') return false;
    if (!playerSeat) return true;
    return PARTNERSHIPS[lastNonPass.seat] !== PARTNERSHIPS[playerSeat];
  }

  if (bid === 'XX') {
    if (!lastNonPass) return false;
    if (lastNonPass.bid !== 'X') return false;
    if (!playerSeat) return true;
    return PARTNERSHIPS[lastNonPass.seat] !== PARTNERSHIPS[playerSeat];
  }

  const newValue = getBidValue(bid);
  const lastContractBid = biddingHistory.slice().reverse().find(b => !['P', 'Pass', 'X', 'XX'].includes(b.bid));
  if (!lastContractBid) return true;

  const lastValue = getBidValue(lastContractBid.bid);
  return newValue > lastValue;
}

export function getSuitOrdering(trumpSuit = null) {
  const allSuits = ['S', 'H', 'D', 'C'];

  if (trumpSuit && trumpSuit !== 'NT' && allSuits.includes(trumpSuit)) {
    const nonTrumps = allSuits.filter((s) => s !== trumpSuit);
    const reds = nonTrumps.filter((s) => s === 'H' || s === 'D');
    const blacks = nonTrumps.filter((s) => s === 'S' || s === 'C');
    const trumpIsRed = trumpSuit === 'H' || trumpSuit === 'D';

    const suitOrder = [trumpSuit];
    if (trumpIsRed) {
      if (blacks.length > 0) suitOrder.push(blacks[0]);
      if (reds.length > 0) suitOrder.push(reds[0]);
      if (blacks.length > 1) suitOrder.push(blacks[1]);
    } else {
      if (reds.length > 0) suitOrder.push(reds[0]);
      if (blacks.length > 0) suitOrder.push(blacks[0]);
      if (reds.length > 1) suitOrder.push(reds[1]);
    }
    return suitOrder;
  }

  return ['S', 'H', 'C', 'D']; // Alternating colors: black, red, black, red
}

export function sortCardsBySuitOrder(cards, trumpSuit = null) {
  if (!Array.isArray(cards)) return [];
  const order = getSuitOrdering(trumpSuit);
  const rankBySuit = Object.fromEntries(order.map((suit, idx) => [suit, idx]));

  return [...cards].sort((a, b) => {
    const suitDiff = (rankBySuit[a.suit] ?? 99) - (rankBySuit[b.suit] ?? 99);
    if (suitDiff !== 0) return suitDiff;
    return b.rank - a.rank;
  });
}

const SEATS = ['N', 'E', 'S', 'W'];
const DISPLAY_SLOTS = ['S', 'W', 'N', 'E']; // bottom=declarer, left=LHO, top=dummy, right=RHO

export function getRelativeSlot(seat, declarer) {
  if (!seat || !declarer) return seat;
  const sIdx = SEATS.indexOf(seat);
  const dIdx = SEATS.indexOf(declarer);
  if (sIdx === -1 || dIdx === -1) return seat;
  return DISPLAY_SLOTS[(sIdx - dIdx + 4) % 4];
}

export function getSeatForSlot(slot, declarer) {
  if (!declarer) return slot;
  const dIdx = SEATS.indexOf(declarer);
  const offset = DISPLAY_SLOTS.indexOf(slot);
  if (dIdx === -1 || offset === -1) return slot;
  return SEATS[(dIdx + offset) % 4];
}
