// server/cardPlayModel.js
// Node.js ONNX inference engine for Contract Bridge card play

import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import ort from 'onnxruntime-node';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_PATH = path.join(__dirname, '..', 'training', 'bridge_policy.onnx');

const SUITS = ['C', 'D', 'H', 'S'];
const SUIT_MAP = { C: 0, D: 1, H: 2, S: 3 };
const SEATS = ['N', 'E', 'S', 'W'];
const PARTNERSHIPS = { N: 'NS', S: 'NS', E: 'EW', W: 'EW' };

let inferenceSession = null;
let sessionLoadingPromise = null;

export function cardToIdx(card) {
  const suitIdx = SUIT_MAP[card.suit];
  const rankIdx = card.rank - 2;
  return suitIdx * 13 + rankIdx;
}

export function idxToCardId(idx) {
  const suitIdx = Math.floor(idx / 13);
  const rank = (idx % 13) + 2;
  const suit = SUITS[suitIdx];
  return `${suit}${rank}`;
}

export async function getInferenceSession() {
  if (inferenceSession) return inferenceSession;
  if (sessionLoadingPromise) return sessionLoadingPromise;

  sessionLoadingPromise = (async () => {
    if (!fs.existsSync(MODEL_PATH)) {
      console.warn(`[cardPlayModel] ONNX model not found at ${MODEL_PATH}. Neural network card play disabled.`);
      return null;
    }

    try {
      console.log(`[cardPlayModel] Loading ONNX model from ${MODEL_PATH}...`);
      inferenceSession = await ort.InferenceSession.create(MODEL_PATH, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all'
      });
      console.log('[cardPlayModel] Bridge card play model loaded successfully.');
      return inferenceSession;
    } catch (err) {
      console.error('[cardPlayModel] Error loading ONNX model:', err.message);
      return null;
    } finally {
      sessionLoadingPromise = null;
    }
  })();

  return sessionLoadingPromise;
}

/**
 * Builds the 334-dimensional feature vector matching state_encoder.py
 */
export function encodeState({
  playerSeat,
  playerHand,
  dummySeat,
  dummyHand,
  currentTrick = [],
  pastCards = [],
  contract = {},
  vulnerability = 'None',
  nsTricksWon = 0,
  ewTricksWon = 0,
  trickIndex = 0
}) {
  const stateVec = new Float32Array(334);
  let offset = 0;

  // 1. Player hand (52)
  for (const c of playerHand) {
    stateVec[offset + cardToIdx(c)] = 1.0;
  }
  offset += 52;

  // 2. Dummy hand (52) - visible if trickIndex > 0 or currentTrick.length > 0
  const dummyVisible = (trickIndex > 0 || currentTrick.length > 0) && Boolean(dummySeat);
  if (dummyVisible && dummyHand) {
    for (const c of dummyHand) {
      stateVec[offset + cardToIdx(c)] = 1.0;
    }
  }
  offset += 52;

  // 3, 4, 5. Current trick plays (3 x 52 = 156)
  for (let i = 0; i < 3; i++) {
    if (i < currentTrick.length && currentTrick[i].card) {
      stateVec[offset + cardToIdx(currentTrick[i].card)] = 1.0;
    }
    offset += 52;
  }

  // 6. Past completed trick cards (52)
  for (const c of pastCards) {
    stateVec[offset + cardToIdx(c)] = 1.0;
  }
  offset += 52;

  // 7. Game context (22 floats)
  const playerPartner = PARTNERSHIPS[playerSeat] || 'NS';
  const ourTricks = playerPartner === 'NS' ? nsTricksWon : ewTricksWon;
  const theirTricks = playerPartner === 'NS' ? ewTricksWon : nsTricksWon;

  stateVec[offset++] = ourTricks / 13.0;
  stateVec[offset++] = theirTricks / 13.0;
  stateVec[offset++] = trickIndex / 12.0;

  // Position in trick (4 one-hot)
  const pos = Math.min(currentTrick.length, 3);
  stateVec[offset + pos] = 1.0;
  offset += 4;

  // Trump suit (5 one-hot: C, D, H, S, NT)
  const trump = contract.suit || 'NT';
  const trumpSuits = ['C', 'D', 'H', 'S', 'NT'];
  const trumpIdx = trumpSuits.indexOf(trump);
  stateVec[offset + (trumpIdx !== -1 ? trumpIdx : 4)] = 1.0;
  offset += 5;

  // Contract level (1 normalized float)
  const level = contract.level || 1;
  stateVec[offset++] = level / 7.0;

  // Doubled status (3 one-hot: normal, X, XX)
  let doubled = 0;
  if (contract.multiplier === 2) doubled = 1;
  else if (contract.multiplier === 4) doubled = 2;
  else if (contract.doubled) doubled = Math.min(contract.doubled, 2);
  stateVec[offset + doubled] = 1.0;
  offset += 3;

  // Vulnerability (2 floats: our_vul, their_vul)
  const vulUpper = typeof vulnerability === 'string' ? vulnerability.toUpperCase() : 'NONE';
  const ourVul = (vulUpper === 'ALL' || vulUpper === 'BOTH' || vulUpper === playerPartner) ? 1.0 : 0.0;
  const oppPartner = playerPartner === 'NS' ? 'EW' : 'NS';
  const theirVul = (vulUpper === 'ALL' || vulUpper === 'BOTH' || vulUpper === oppPartner) ? 1.0 : 0.0;
  stateVec[offset++] = ourVul;
  stateVec[offset++] = theirVul;

  // Role relative to declarer (4 one-hot: Declarer, Dummy, LHO, RHO)
  const dec = contract.declarer || 'S';
  const decOrder = [];
  let curr = dec;
  for (let i = 0; i < 4; i++) {
    decOrder.push(curr);
    curr = SEATS[(SEATS.indexOf(curr) + 1) % 4];
  }
  // decOrder is [Declarer, LHO, Dummy, RHO]
  if (playerSeat === dec) {
    stateVec[offset + 0] = 1.0;
  } else if (playerSeat === decOrder[2]) {
    stateVec[offset + 1] = 1.0; // Dummy
  } else if (playerSeat === decOrder[1]) {
    stateVec[offset + 2] = 1.0; // LHO
  } else if (playerSeat === decOrder[3]) {
    stateVec[offset + 3] = 1.0; // RHO
  }
  offset += 4;

  return stateVec;
}

export function computeLegalMask(hand, ledSuit) {
  const mask = new Float32Array(52);
  if (!hand || hand.length === 0) return mask;

  const matchingSuit = ledSuit ? hand.filter(c => c.suit === ledSuit) : [];
  if (matchingSuit.length > 0) {
    for (const c of matchingSuit) {
      mask[cardToIdx(c)] = 1.0;
    }
  } else {
    for (const c of hand) {
      mask[cardToIdx(c)] = 1.0;
    }
  }
  return mask;
}

/**
 * Predicts the optimal card to play using the trained ONNX model.
 * Returns { card, logit, confidence } or null if model unavailable.
 */
export async function predictModelPlay(
  hand,
  currentTrick = [],
  ledSuit = null,
  trumpSuit = 'NT',
  dummyHand = [],
  context = {}
) {
  const session = await getInferenceSession();
  if (!session) return null;

  try {
    const playerSeat = context.playerSeat || 'S';
    const dummySeat = context.dummySeat || (context.contract ? context.contract.dummy : null);
    const contract = context.contract || { suit: trumpSuit, level: 1, declarer: 'S', multiplier: 1 };

    // Format vulnerability
    let vulnerability = 'None';
    if (context.rubberScore && context.rubberScore.vulnerable) {
      const v = context.rubberScore.vulnerable;
      if (v.NS && v.EW) vulnerability = 'All';
      else if (v.NS) vulnerability = 'NS';
      else if (v.EW) vulnerability = 'EW';
    } else if (context.vulnerability) {
      vulnerability = context.vulnerability;
    }

    // Past cards
    let pastCards = [];
    if (context.trickHistory && Array.isArray(context.trickHistory)) {
      for (const th of context.trickHistory) {
        if (th.trick) {
          for (const item of th.trick) {
            if (item.card) pastCards.push(item.card);
          }
        }
      }
    }

    const nsTricksWon = context.tricksWon ? context.tricksWon.NS || 0 : 0;
    const ewTricksWon = context.tricksWon ? context.tricksWon.EW || 0 : 0;
    const trickIndex = Math.min(12, nsTricksWon + ewTricksWon);

    const stateVec = encodeState({
      playerSeat,
      playerHand: hand,
      dummySeat,
      dummyHand,
      currentTrick,
      pastCards,
      contract,
      vulnerability,
      nsTricksWon,
      ewTricksWon,
      trickIndex
    });

    const maskVec = computeLegalMask(hand, ledSuit);

    // Ensure legal plays exist
    const hasLegal = maskVec.some(v => v > 0.5);
    if (!hasLegal) return null;

    const stateTensor = new ort.Tensor('float32', stateVec, [1, 334]);
    const maskTensor = new ort.Tensor('float32', maskVec, [1, 52]);

    const results = await session.run({
      state: stateTensor,
      legal_mask: maskTensor
    });

    const logits = results.logits.data;

    // Find the highest logit among legal cards
    let bestIdx = -1;
    let bestLogit = -Infinity;

    for (let i = 0; i < 52; i++) {
      if (maskVec[i] > 0.5 && logits[i] > bestLogit) {
        bestLogit = logits[i];
        bestIdx = i;
      }
    }

    if (bestIdx === -1) return null;

    const chosenCard = hand.find(c => cardToIdx(c) === bestIdx);
    if (!chosenCard) return null;

    return {
      card: chosenCard,
      logit: bestLogit,
      source: 'neural_network'
    };
  } catch (err) {
    console.warn('[cardPlayModel] Inference failed, falling back to heuristic:', err.message);
    return null;
  }
}
