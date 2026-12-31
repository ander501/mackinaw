// test/gameEngine.test.js
// Unit & Integration Tests for Contract Bridge Rules, AI, and Server Edge Cases

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBiddingDaemon } from '../server/biddingClient.js';

import {
  createDeck,
  shuffle,
  sortCards,
  calculateHCP,
  dealHands,
  cloneHands,
  reconstructInitialHands,
  nextSeat,
  isValidBid,
  evaluateAuction,
  getLegalPlays,
  determineTrickWinner,
  calculateHonors,
  calculateScore
} from '../server/gameEngine.js';

import {
  generateBotBid,
  generateBotBidDetailed,
  generateBotBidDetailedSync,
  generateBotPlay
} from '../server/ai.js';

test('1. Deck Creation & HCP Calculation', () => {
  const deck = createDeck();
  assert.equal(deck.length, 52, 'Deck must contain 52 cards');

  // Test HCP calculation (A=4, K=3, Q=2, J=1)
  const sampleHand = [
    { suit: 'S', rank: 14, name: 'A' }, // 4
    { suit: 'H', rank: 13, name: 'K' }, // 3
    { suit: 'D', rank: 12, name: 'Q' }, // 2
    { suit: 'C', rank: 11, name: 'J' }, // 1
    { suit: 'C', rank: 10, name: '10' } // 0
  ];
  assert.equal(calculateHCP(sampleHand), 10, 'HCP should equal 10');
});

test('2. Bidding Rules & Validation Edge Cases', () => {
  const history = [];

  // Opening bid validation
  assert.equal(isValidBid('1C', history, 'N'), true);
  assert.equal(isValidBid('1D', history, 'N'), true);
  assert.equal(isValidBid('P', history, 'N'), true);
  assert.equal(isValidBid('X', history, 'N'), false, 'Cannot Double with no prior bids');

  // Bid progression: 1D > 1C
  history.push({ seat: 'N', bid: '1C' });
  assert.equal(isValidBid('1C', history, 'E'), false, 'Cannot bid equal value');
  assert.equal(isValidBid('1D', history, 'E'), true, '1D is higher than 1C');

  // Double opponent bid
  assert.equal(isValidBid('X', history, 'E'), true, 'East can double North bid');
  history.push({ seat: 'E', bid: 'X' });

  // Redouble partner double invalid, but Redouble opponent double valid
  assert.equal(isValidBid('XX', history, 'S'), true, 'South can Redouble East double');
  assert.equal(isValidBid('X', history, 'S'), false, 'Cannot double an already doubled contract');
});

test('3. Passed Out Auction Evaluation Edge Case', () => {
  const passedOutHistory = [
    { seat: 'N', bid: 'P' },
    { seat: 'E', bid: 'P' },
    { seat: 'S', bid: 'P' },
    { seat: 'W', bid: 'P' }
  ];

  const result = evaluateAuction(passedOutHistory, 'N');
  assert.notEqual(result, null);
  assert.equal(result.status, 'PASSED_OUT', '4 initial passes must trigger PASSED_OUT state');
});

test('4. Contract Determination & Declarer Identification', () => {
  const history = [
    { seat: 'N', bid: '1H' }, // N bids H first
    { seat: 'E', bid: 'Pass' },
    { seat: 'S', bid: '3H' }, // S raises H
    { seat: 'W', bid: 'Pass' },
    { seat: 'N', bid: '4H' },
    { seat: 'E', bid: 'P' },
    { seat: 'S', bid: 'P' },
    { seat: 'W', bid: 'P' }
  ];

  const result = evaluateAuction(history, 'N');
  assert.equal(result.status, 'CONTRACT_SET');
  assert.equal(result.contract.bid, '4H');
  assert.equal(result.contract.level, 4);
  assert.equal(result.contract.suit, 'H');
  assert.equal(result.contract.declarer, 'N', 'North was first to bid Hearts for NS partnership');
  assert.equal(result.contract.dummy, 'S', 'South is Dummy');
  assert.equal(result.contract.openingLeader, 'E', 'East is to Declarer left');
});

test('5. Suit-Following Play Enforcement Edge Cases', () => {
  const hand = [
    { id: 'S14', suit: 'S', rank: 14 },
    { id: 'H10', suit: 'H', rank: 10 },
    { id: 'C5', suit: 'C', rank: 5 }
  ];

  const currentTrick = [{ seat: 'N', card: { id: 'H14', suit: 'H', rank: 14 } }];
  const ledSuit = 'H';

  const legalPlays = getLegalPlays(hand, currentTrick, ledSuit);
  assert.equal(legalPlays.length, 1, 'Must follow Hearts if player has Hearts');
  assert.equal(legalPlays[0].id, 'H10');

  // Void in led suit
  const voidHand = [
    { id: 'S14', suit: 'S', rank: 14 },
    { id: 'C5', suit: 'C', rank: 5 }
  ];
  const legalPlaysVoid = getLegalPlays(voidHand, currentTrick, ledSuit);
  assert.equal(legalPlaysVoid.length, 2, 'May play any card when void in led suit');
});

test('6. Trump Trick Winner Resolution Edge Cases', () => {
  const trick = [
    { seat: 'N', card: { id: 'H14', suit: 'H', rank: 14 } }, // Ace of Hearts led
    { seat: 'E', card: { id: 'H5', suit: 'H', rank: 5 } },
    { seat: 'S', card: { id: 'S2', suit: 'S', rank: 2 } },  // Trumped with 2 of Spades!
    { seat: 'W', card: { id: 'H13', suit: 'H', rank: 13 } }
  ];

  const winner = determineTrickWinner(trick, 'S'); // Trump is Spades
  assert.equal(winner, 'S', 'South 2 of Spades trump wins against Ace of Hearts');

  const winnerNT = determineTrickWinner(trick, 'NT'); // No Trump
  assert.equal(winnerNT, 'N', 'In No Trump, Ace of Hearts led wins trick');
});

test('7. Rubber Bridge Scoring Calculation Edge Cases', () => {
  // 4 Hearts Made with 1 Overtrick (5 tricks = 11 tricks won), Not Vulnerable
  const contract = { level: 4, suit: 'H', multiplier: 1, team: 'NS' };
  const scoreMade = calculateScore(contract, 11, false);

  assert.equal(scoreMade.isMade, true);
  assert.equal(scoreMade.belowLine, 120, '4 Hearts = 4 * 30 = 120 pts below line (Wins Game 1!)');
  assert.equal(scoreMade.aboveLine, 30, '1 overtrick at 30 pts');

  // Defeated contract 4 Spades Down 2, Doubled, Vulnerable
  const contractDoubled = { level: 4, suit: 'S', multiplier: 2, team: 'NS' };
  const scoreDefeated = calculateScore(contractDoubled, 8, true);

  assert.equal(scoreDefeated.isMade, false);
  assert.equal(scoreDefeated.team, 'EW', 'Defenders EW get undertrick points');
  assert.equal(scoreDefeated.aboveLine, 500, 'Vulnerable Doubled Down 2 = 200 (1st) + 300 (2nd) = 500 pts');
});

test('8. AI Bot Bidding Heuristics', () => {
  const botHand = [
    { suit: 'S', rank: 14 }, { suit: 'S', rank: 13 }, { suit: 'S', rank: 12 }, { suit: 'S', rank: 10 }, { suit: 'S', rank: 5 },
    { suit: 'H', rank: 14 }, { suit: 'H', rank: 10 },
    { suit: 'D', rank: 12 }, { suit: 'D', rank: 8 },
    { suit: 'C', rank: 11 }, { suit: 'C', rank: 4 }, { suit: 'C', rank: 3 }, { suit: 'C', rank: 2 }
  ]; // 16 HCP, 5 Spades

  const bid = generateBotBid(botHand, [], 'N');
  assert.equal(bid, '1S', 'Bot should open 1S with 16 HCP and 5 Spades');
});

test('9. Declarer Hand Visibility & Partner Exposing Logic', () => {
  const PARTNERSHIPS = { N: 'NS', S: 'NS', E: 'EW', W: 'EW' };

  const mockRoom = {
    gameState: 'PLAYING',
    contract: { declarer: 'S', dummy: 'N', team: 'NS' },
    seats: {
      N: { socketId: 'human_N_socket', name: 'Human Partner', isBot: false },
      E: { socketId: 'bot_E', name: 'Bot East', isBot: true },
      S: { socketId: 'bot_S', name: 'Bot Declarer', isBot: true },
      W: { socketId: 'bot_W', name: 'Bot West', isBot: true }
    },
    hands: {
      N: [{ id: 'H14', suit: 'H', rank: 14 }],
      E: [{ id: 'C2', suit: 'C', rank: 2 }],
      S: [{ id: 'S14', suit: 'S', rank: 14 }],
      W: [{ id: 'D2', suit: 'D', rank: 2 }]
    }
  };

  const mySeat = 'N';
  const declarer = mockRoom.contract.declarer;

  const isPartnerOfDeclarer = PARTNERSHIPS[mySeat] === PARTNERSHIPS[declarer];
  assert.equal(isPartnerOfDeclarer, true, 'Human partner of Declarer identified');

  const exposedDeclarerCards = isPartnerOfDeclarer ? mockRoom.hands[declarer] : null;
  assert.notEqual(exposedDeclarerCards, null);
  assert.equal(exposedDeclarerCards[0].id, 'S14', 'Human partner must receive unmasked Declarer hand');
});

test('10. Bot Opponent Opening Lead vs Declarer Control Permissions', () => {
  const declarer = 'S';
  const dummy = 'N';
  const openingLeader = 'W'; // Bot West is opening leader

  const seats = {
    N: { isBot: true },
    E: { isBot: true },
    S: { isBot: false }, // South is Human Declarer
    W: { isBot: true }  // West is Bot Opponent
  };

  // Check 1: When currentSeat is openingLeader ('W'), Bot West IS ALLOWED to lead!
  const currentSeat = openingLeader; // 'W'
  const isCurrentSeatBot = seats[currentSeat].isBot;
  assert.equal(isCurrentSeatBot, true);

  let shouldBotPlayCurrentSeat = false;
  if (currentSeat === declarer || currentSeat === dummy) {
    const declarerInfo = seats[declarer];
    const dummyInfo = seats[dummy];
    const hasHumanInPartnership = (declarerInfo && !declarerInfo.isBot) || (dummyInfo && !dummyInfo.isBot);
    shouldBotPlayCurrentSeat = !hasHumanInPartnership;
  } else {
    // Current seat is an Opponent Bot! Opponent Bot plays its lead/card!
    shouldBotPlayCurrentSeat = seats[currentSeat].isBot;
  }

  assert.equal(shouldBotPlayCurrentSeat, true, 'Bot opponent West MUST be allowed to lead!');

  // Check 2: When currentSeat is Declarer ('S'), human plays Declarer hand
  const declarerTurnSeat = declarer; // 'S'
  let shouldBotPlayDeclarerSeat = false;
  if (declarerTurnSeat === declarer || declarerTurnSeat === dummy) {
    const declarerInfo = seats[declarer];
    const dummyInfo = seats[dummy];
    const hasHumanInPartnership = (declarerInfo && !declarerInfo.isBot) || (dummyInfo && !dummyInfo.isBot);
    shouldBotPlayDeclarerSeat = !hasHumanInPartnership;
  }
  assert.equal(shouldBotPlayDeclarerSeat, false, 'Bot must NOT auto-play Declarer hand when Human Declarer is present');
});

test('11. SAYC 1NT Opening (15-17 HCP Balanced)', () => {
  // Hand with 16 HCP, 4-3-3-3 balanced distribution
  const hand1NT = [
    { suit: 'S', rank: 14 }, { suit: 'S', rank: 13 }, { suit: 'S', rank: 3 }, { suit: 'S', rank: 2 }, // 7 HCP
    { suit: 'H', rank: 12 }, { suit: 'H', rank: 5 }, { suit: 'H', rank: 4 }, // 2 HCP
    { suit: 'D', rank: 13 }, { suit: 'D', rank: 8 }, { suit: 'D', rank: 2 }, // 3 HCP
    { suit: 'C', rank: 14 }, { suit: 'C', rank: 7 }, { suit: 'C', rank: 4 }  // 4 HCP -> Total 16 HCP
  ];

  const bid = generateBotBid(hand1NT, [], 'N');
  assert.equal(bid, '1NT', 'Bot must open 1NT with 16 HCP balanced hand');
});

test('12. SAYC Stayman Convention (2C over partner 1NT with 4-card major)', () => {
  // Partner opens 1NT, responder has 10 HCP and 4-4 in majors
  const responderHand = [
    { suit: 'S', rank: 13 }, { suit: 'S', rank: 12 }, { suit: 'S', rank: 8 }, { suit: 'S', rank: 4 }, // 5 HCP
    { suit: 'H', rank: 14 }, { suit: 'H', rank: 11 }, { suit: 'H', rank: 9 }, { suit: 'H', rank: 2 }, // 5 HCP -> Total 10 HCP
    { suit: 'D', rank: 8 }, { suit: 'D', rank: 5 },
    { suit: 'C', rank: 7 }, { suit: 'C', rank: 4 }, { suit: 'C', rank: 2 }
  ];

  const auction = [
    { seat: 'N', bid: '1NT' },
    { seat: 'E', bid: 'P' }
  ];

  const result = generateBotBidDetailedSync(responderHand, auction, 'S', 'N');
  assert.equal(result.bid, '2C', 'Responder must bid 2C (Stayman) over partner 1NT');
  assert.equal(result.convention, 'Stayman', 'Convention must be tagged as Stayman');
});

test('13. SAYC Jacoby Transfer Convention (2D transfer to Hearts over 1NT)', () => {
  // Partner opens 1NT, responder has 10 HCP and 5+ hearts
  const transferHand = [
    { suit: 'H', rank: 14 }, { suit: 'H', rank: 13 }, { suit: 'H', rank: 12 }, { suit: 'H', rank: 8 }, { suit: 'H', rank: 2 }, // 9 HCP, 5 Hearts
    { suit: 'S', rank: 11 }, { suit: 'S', rank: 4 }, // 1 HCP -> Total 10 HCP
    { suit: 'D', rank: 8 }, { suit: 'D', rank: 5 },
    { suit: 'C', rank: 7 }, { suit: 'C', rank: 4 }, { suit: 'C', rank: 3 }, { suit: 'C', rank: 2 }
  ];

  const auction = [
    { seat: 'N', bid: '1NT' },
    { seat: 'E', bid: 'P' }
  ];

  const result = generateBotBidDetailedSync(transferHand, auction, 'S', 'N');
  assert.equal(result.bid, '2D', 'Responder must bid 2D (Jacoby Transfer) over 1NT with 5+ hearts');
  assert.equal(result.convention, 'Jacoby Transfer (Hearts)');
});

test('14. SAYC Strong 2C Opening (22+ HCP)', () => {
  // Hand with 24 HCP
  const monsterHand = [
    { suit: 'S', rank: 14 }, { suit: 'S', rank: 13 }, { suit: 'S', rank: 12 }, { suit: 'S', rank: 11 }, // 10 HCP
    { suit: 'H', rank: 14 }, { suit: 'H', rank: 13 }, { suit: 'H', rank: 12 }, // 9 HCP
    { suit: 'D', rank: 14 }, { suit: 'D', rank: 13 }, // 7 HCP -> Total 26 HCP
    { suit: 'D', rank: 4 }, { suit: 'C', rank: 5 }, { suit: 'C', rank: 4 }, { suit: 'C', rank: 3 }
  ];

  const bid = generateBotBid(monsterHand, [], 'N');
  assert.equal(bid, '2C', 'Bot must open 2C with 22+ HCP');
});

test('15. Doubled and Redoubled Auction Evaluation', () => {
  // Test 1: Doubled contract (1D - X - P - P - P)
  const doubledAuction = [
    { seat: 'N', bid: '1D' },
    { seat: 'E', bid: 'X' },
    { seat: 'S', bid: 'P' },
    { seat: 'W', bid: 'P' },
    { seat: 'N', bid: 'P' }
  ];
  const res1 = evaluateAuction(doubledAuction, 'N');
  assert.equal(res1.status, 'CONTRACT_SET');
  assert.equal(res1.contract.bid, '1D');
  assert.equal(res1.contract.level, 1);
  assert.equal(res1.contract.suit, 'D');
  assert.equal(res1.contract.multiplier, 2);
  assert.equal(res1.contract.declarer, 'N');
  assert.equal(res1.contract.targetTricks, 7);

  // Test 2: Redoubled contract (1D - X - P - P - XX - P - P - P)
  const redoubledAuction = [
    { seat: 'N', bid: '1D' },
    { seat: 'E', bid: 'X' },
    { seat: 'S', bid: 'P' },
    { seat: 'W', bid: 'P' },
    { seat: 'N', bid: 'XX' },
    { seat: 'E', bid: 'P' },
    { seat: 'S', bid: 'P' },
    { seat: 'W', bid: 'P' }
  ];
  const res2 = evaluateAuction(redoubledAuction, 'N');
  assert.equal(res2.status, 'CONTRACT_SET');
  assert.equal(res2.contract.bid, '1D');
  assert.equal(res2.contract.level, 1);
  assert.equal(res2.contract.suit, 'D');
  assert.equal(res2.contract.multiplier, 4);
  assert.equal(res2.contract.declarer, 'N');
  assert.equal(res2.contract.targetTricks, 7);

  // Test 3: Double canceled by subsequent suit bid
  const canceledDoubleAuction = [
    { seat: 'N', bid: '1D' },
    { seat: 'E', bid: 'X' },
    { seat: 'S', bid: '1S' },
    { seat: 'W', bid: 'P' },
    { seat: 'N', bid: 'P' },
    { seat: 'E', bid: 'P' }
  ];
  const res3 = evaluateAuction(canceledDoubleAuction, 'N');
  assert.equal(res3.status, 'CONTRACT_SET');
  assert.equal(res3.contract.bid, '1S');
  assert.equal(res3.contract.multiplier, 1);
  assert.equal(res3.contract.declarer, 'S');
});

test('16. Doubled and Redoubled Contract Scoring (calculateScore)', () => {
  const redoubledContract = {
    bid: '1D',
    level: 1,
    suit: 'D',
    multiplier: 4,
    team: 'NS'
  };

  // 1D (XX) made with 1 overtrick (8 tricks won), Not Vulnerable
  // Trick points: 1 * 20 * 4 = 80
  // Overtrick points: 1 * 200 = 200
  // Insult bonus: 100
  // Total: 80 + 300 = 380
  const scoreNonVul = calculateScore(redoubledContract, 8, false);
  assert.equal(scoreNonVul.isMade, true);
  assert.equal(scoreNonVul.belowLine, 80);
  assert.equal(scoreNonVul.aboveLine, 300);
  assert.equal(scoreNonVul.pointsDeclarer, 380);
  assert.equal(scoreNonVul.overtricks, 1);
  assert.equal(scoreNonVul.undertricks, 0);

  // 1D (XX) made with 1 overtrick (8 tricks won), Vulnerable
  // Trick points: 80
  // Overtrick points: 1 * 400 = 400
  // Insult bonus: 100
  // Total: 80 + 500 = 580
  const scoreVul = calculateScore(redoubledContract, 8, true);
  assert.equal(scoreVul.isMade, true);
  assert.equal(scoreVul.belowLine, 80);
  assert.equal(scoreVul.aboveLine, 500);
  assert.equal(scoreVul.pointsDeclarer, 580);

  // 1D (X) made with 1 overtrick (8 tricks won), Not Vulnerable
  // Trick points: 1 * 20 * 2 = 40
  // Overtrick points: 1 * 100 = 100
  // Insult bonus: 50
  // Total: 40 + 150 = 190
  const doubledContract = { ...redoubledContract, multiplier: 2 };
  const scoreDoubled = calculateScore(doubledContract, 8, false);
  assert.equal(scoreDoubled.isMade, true);
  assert.equal(scoreDoubled.belowLine, 40);
  assert.equal(scoreDoubled.aboveLine, 150);
  assert.equal(scoreDoubled.pointsDeclarer, 190);

  // 1D (XX) down 1 (6 tricks won), Not Vulnerable
  // Penalty: 100 * 2 = 200 to defenders
  const scoreDefeated = calculateScore(redoubledContract, 6, false);
  assert.equal(scoreDefeated.isMade, false);
  assert.equal(scoreDefeated.belowLine, 0);
  assert.equal(scoreDefeated.aboveLine, 200);
  assert.equal(scoreDefeated.pointsDefenders, 200);
  assert.equal(scoreDefeated.undertricks, 1);
});

test('17. Neural Network Card Play Model Integration (ONNX)', async () => {
  const hand = [
    { id: 'SA', suit: 'S', rank: 14, name: 'A' },
    { id: 'SK', suit: 'S', rank: 13, name: 'K' },
    { id: 'H10', suit: 'H', rank: 10, name: '10' },
    { id: 'C2', suit: 'C', rank: 2, name: '2' }
  ];

  const dummyHand = [
    { id: 'SQ', suit: 'S', rank: 12, name: 'Q' },
    { id: 'H2', suit: 'H', rank: 2, name: '2' }
  ];

  const contract = {
    bid: '4S',
    level: 4,
    suit: 'S',
    multiplier: 1,
    declarer: 'S',
    dummy: 'N',
    openingLeader: 'W'
  };

  // Test opening lead / leading a trick with neural model
  const leadPlay = await generateBotPlay(
    hand,
    [],
    null,
    'S',
    dummyHand,
    false,
    {
      playerSeat: 'W',
      dummySeat: 'N',
      declarer: 'S',
      contract
    }
  );

  assert.ok(leadPlay, 'Model must return a card to lead');
  assert.ok(hand.some(c => c.id === leadPlay.id), 'Lead card must come from the hand');

  // Test following suit constraint with neural model
  const currentTrickWithClub = [
    { seat: 'S', card: { id: 'C9', suit: 'C', rank: 9, name: '9' } }
  ];

  const followPlay = await generateBotPlay(
    hand,
    currentTrickWithClub,
    'C',
    'S',
    dummyHand,
    false,
    {
      playerSeat: 'W',
      dummySeat: 'N',
      declarer: 'S',
      contract
    }
  );

  assert.ok(followPlay, 'Model must return a card when following');
  assert.equal(followPlay.suit, 'C', 'Must follow suit when holding cards in led suit (C2)');
  assert.equal(followPlay.id, 'C2', 'Must play C2');
});

test('18. State Encoding & Feature Dimensions for Card Play Model', async () => {
  const { encodeState, computeLegalMask } = await import('../server/cardPlayModel.js');

  const hand = [
    { id: 'SA', suit: 'S', rank: 14, name: 'A' },
    { id: 'C2', suit: 'C', rank: 2, name: '2' }
  ];

  const stateVec = encodeState({
    playerSeat: 'W',
    playerHand: hand,
    dummySeat: 'N',
    dummyHand: [],
    currentTrick: [],
    pastCards: [],
    contract: { suit: 'NT', level: 3, declarer: 'S', multiplier: 1 }
  });

  assert.equal(stateVec.length, 334, 'State feature vector must have exactly 334 elements');

  const maskVec = computeLegalMask(hand, 'S');
  assert.equal(maskVec.length, 52, 'Legal mask vector must have exactly 52 elements');
  // Card SA is index 51 (3 * 13 + 12)
  assert.equal(maskVec[51], 1.0, 'SA must be legal when S is led');
  // Card C2 is index 0 (0 * 13 + 0)
  assert.equal(maskVec[0], 0.0, 'C2 must be illegal when player holds S');
});

test('19. Clone & Reconstruct Initial Hands for Hand Replay', () => {
  const original = dealHands();
  const snapshot = cloneHands(original);

  // Mutating original hands (as play does) must not mutate snapshot
  const trickHistory = [];
  for (let t = 0; t < 13; t++) {
    const trick = [];
    for (const seat of ['N', 'E', 'S', 'W']) {
      const card = original[seat].pop();
      trick.push({ seat, card });
    }
    trickHistory.push({ trick, winner: 'N', ledSuit: trick[0].card.suit });
  }

  for (const seat of ['N', 'E', 'S', 'W']) {
    assert.equal(original[seat].length, 0, 'All cards played out');
    assert.equal(snapshot[seat].length, 13, 'Snapshot retains all 13 initial cards');
  }

  const reconstructed = reconstructInitialHands({
    hands: original,
    currentTrick: [],
    trickHistory
  });

  for (const seat of ['N', 'E', 'S', 'W']) {
    assert.deepEqual(
      reconstructed[seat].map(c => c.id),
      snapshot[seat].map(c => c.id),
      `Reconstructed hand for ${seat} must match original dealt hand`
    );
  }
});

test('20. Suit Ordering: Trump on Left with Alternating Colors', async () => {
  const { getSuitOrdering, sortCardsBySuitOrder } = await import('../src/engine/bridgeLogic.js');

  const isRed = (s) => s === 'H' || s === 'D';
  const checkAlternating = (order, label) => {
    assert.equal(order.length, 4, `${label}: must contain 4 suits`);
    assert.equal(new Set(order).size, 4, `${label}: suits must be unique`);
    for (let i = 0; i < 3; i++) {
      assert.notEqual(isRed(order[i]), isRed(order[i + 1]), `${label}: adjacent suits ${order[i]}/${order[i + 1]} must alternate colors`);
    }
  };

  for (const trump of ['S', 'H', 'D', 'C']) {
    const order = getSuitOrdering(trump);
    assert.equal(order[0], trump, `Trump ${trump} must be first (leftmost)`);
    checkAlternating(order, `trump=${trump}`);
  }

  checkAlternating(getSuitOrdering('NT'), 'trump=NT');

  const sampleHand = [
    { id: 'S2', suit: 'S', rank: 2 },
    { id: 'SA', suit: 'S', rank: 14 },
    { id: 'H10', suit: 'H', rank: 10 },
    { id: 'DK', suit: 'D', rank: 13 },
    { id: 'D5', suit: 'D', rank: 5 },
    { id: 'C9', suit: 'C', rank: 9 }
  ];

  const sortedForDiamonds = sortCardsBySuitOrder(sampleHand, 'D');
  assert.deepEqual(
    sortedForDiamonds.map((c) => c.id),
    ['DK', 'D5', 'SA', 'S2', 'H10', 'C9'],
    'Declarer hand for diamond trump must place diamonds first, descending ranks, alternating suit colors'
  );

  const sortedForClubs = sortCardsBySuitOrder(sampleHand, 'C');
  assert.deepEqual(
    sortedForClubs.map((c) => c.id),
    ['C9', 'H10', 'SA', 'S2', 'DK', 'D5'],
    'Declarer hand for club trump must place clubs first, descending ranks, alternating suit colors'
  );
});

test('21. Rubber Bridge Honours Scoring (4/5 Trump Honours & 4 Aces in NT)', () => {
  const card = (suit, rank) => ({ id: `${suit}${rank}`, suit, rank });

  // 1) 4 of 5 trump honours in South's hand (NS declarer makes 4S)
  const fourHonorsHands = {
    N: [card('S', 10)],
    E: [card('C', 2)],
    S: [card('S', 14), card('S', 13), card('S', 12), card('S', 11)],
    W: [card('D', 2)]
  };
  const fourHonors = calculateHonors(fourHonorsHands, 'S');
  assert.deepEqual(fourHonors, {
    seat: 'S',
    team: 'NS',
    count: 4,
    type: 'FOUR_TRUMP_HONORS',
    points: 100
  });

  const contract4S = { bid: '4S', level: 4, suit: 'S', multiplier: 1, declarer: 'S', team: 'NS' };
  const scoreMadeFourHonors = calculateScore(contract4S, 10, false, fourHonorsHands);
  assert.equal(scoreMadeFourHonors.belowLine, 120);
  assert.equal(scoreMadeFourHonors.aboveLineByTeam.NS, 100);
  assert.equal(scoreMadeFourHonors.aboveLineByTeam.EW, 0);
  assert.equal(scoreMadeFourHonors.pointsDeclarer, 220);

  // 2) All 5 trump honours in East's hand (defender) even when NS makes 4H + 1 overtrick
  const fiveHonorsHands = {
    N: [card('H', 2)],
    E: [card('H', 14), card('H', 13), card('H', 12), card('H', 11), card('H', 10)],
    S: [card('H', 3)],
    W: [card('H', 4)]
  };
  const contract4H = { bid: '4H', level: 4, suit: 'H', multiplier: 1, declarer: 'S', team: 'NS' };
  const scoreDefFiveHonors = calculateScore(contract4H, 11, false, fiveHonorsHands);
  assert.equal(scoreDefFiveHonors.belowLine, 120);
  assert.equal(scoreDefFiveHonors.aboveLineByTeam.NS, 30, 'NS gets overtrick above line');
  assert.equal(scoreDefFiveHonors.aboveLineByTeam.EW, 150, 'EW gets 150 above line for all 5 trump honours');
  assert.equal(scoreDefFiveHonors.pointsDeclarer, 150);
  assert.equal(scoreDefFiveHonors.pointsDefenders, 150);

  // 3) Declarer holds 4 trump honours on a defeated contract (credits NS honours & EW undertricks separately)
  const scoreDefeatedWithHonors = calculateScore(contract4S, 8, false, fourHonorsHands);
  assert.equal(scoreDefeatedWithHonors.isMade, false);
  assert.equal(scoreDefeatedWithHonors.aboveLineByTeam.NS, 100, 'NS keeps honours bonus even when set');
  assert.equal(scoreDefeatedWithHonors.aboveLineByTeam.EW, 100, 'EW gets 2 undertricks penalty');
  assert.equal(scoreDefeatedWithHonors.pointsDeclarer, 100);
  assert.equal(scoreDefeatedWithHonors.pointsDefenders, 100);

  // 4) All 4 Aces in one hand in NT (150 above line)
  const fourAcesHands = {
    N: [card('S', 2)],
    E: [card('H', 2)],
    S: [card('C', 2)],
    W: [card('S', 14), card('H', 14), card('D', 14), card('C', 14)]
  };
  const fourAces = calculateHonors(fourAcesHands, 'NT');
  assert.deepEqual(fourAces, {
    seat: 'W',
    team: 'EW',
    count: 4,
    type: 'FOUR_ACES_NT',
    points: 150
  });
  const contract3NT = { bid: '3NT', level: 3, suit: 'NT', multiplier: 1, declarer: 'S', team: 'NS' };
  const score3NT = calculateScore(contract3NT, 9, false, fourAcesHands);
  assert.equal(score3NT.belowLine, 100);
  assert.equal(score3NT.aboveLineByTeam.NS, 0);
  assert.equal(score3NT.aboveLineByTeam.EW, 150);

  // 5) Split honours (3 in N, 2 in S) or 3 aces in NT -> no bonus
  const splitHonorsHands = {
    N: [card('S', 14), card('S', 13), card('S', 12)],
    E: [card('C', 2)],
    S: [card('S', 11), card('S', 10)],
    W: [card('D', 2)]
  };
  assert.equal(calculateHonors(splitHonorsHands, 'S'), null);

  const threeAcesHands = {
    N: [card('C', 14)],
    E: [card('H', 2)],
    S: [card('C', 2)],
    W: [card('S', 14), card('H', 14), card('D', 14)]
  };
  assert.equal(calculateHonors(threeAcesHands, 'NT'), null);
});

test('22. SAYC Slam Bidding (RKCB 1430), Transfer/Stayman Follow-ups & Proper Seat Guards', () => {
  const mk = (s, h, d, c) => {
    const rmap = { A: 14, K: 13, Q: 12, J: 11, T: 10 };
    const cards = [];
    for (const [suit, str] of [['S', s], ['H', h], ['D', d], ['C', c]]) {
      for (const ch of str) {
        const rank = rmap[ch] || parseInt(ch, 10);
        cards.push({ id: `${suit}${rank}`, suit, rank });
      }
    }
    return cards;
  };

  // 1) RKCB 1430 response: 2 keycards + trump queen -> 5S (not Pass, not inverted 5H)
  const rkcbResp = generateBotBidDetailedSync(
    mk('AKQ2', '543', '543', '543'),
    [
      { seat: 'N', bid: '1S' }, { seat: 'E', bid: 'P' },
      { seat: 'S', bid: '3S' }, { seat: 'W', bid: 'P' },
      { seat: 'N', bid: '4NT' }, { seat: 'E', bid: 'P' }
    ],
    'S',
    'N'
  );
  assert.equal(rkcbResp.bid, '5S', 'Responder must answer 4NT RKCB with 5S (2 keycards + Q)');

  // 2) RKCB follow-up: 2 kc + Q + partner 5D (3 kc) = 5 kc -> 7S grand slam
  const slamBid = generateBotBidDetailedSync(
    mk('AKQ43', 'K32', 'KQ2', 'Q2'),
    [
      { seat: 'N', bid: '1S' }, { seat: 'E', bid: 'P' },
      { seat: 'S', bid: '3S' }, { seat: 'W', bid: 'P' },
      { seat: 'N', bid: '4NT' }, { seat: 'E', bid: 'P' },
      { seat: 'S', bid: '5D' }, { seat: 'W', bid: 'P' }
    ],
    'N',
    'N'
  );
  assert.equal(slamBid.bid, '7S', 'Opener must bid 7S with all 5 keycards and trump queen');

  // 3) Opener completes Jacoby Transfer to Spades (2S instead of raising 2H to 3H)
  const transferAccept = generateBotBidDetailedSync(
    mk('K432', 'A54', 'KQ2', 'Q32'),
    [
      { seat: 'N', bid: '1NT' }, { seat: 'E', bid: 'P' },
      { seat: 'S', bid: '2H' }, { seat: 'W', bid: 'P' }
    ],
    'N',
    'N'
  );
  assert.equal(transferAccept.bid, '2S', '1NT opener must complete Jacoby Transfer to 2S');

  // 4) Opener responds to Jacoby 2NT even after opponent double
  const j2ntRebid = generateBotBidDetailedSync(
    mk('K43', 'AQ543', 'KQ32', '2'),
    [
      { seat: 'W', bid: '1H' }, { seat: 'N', bid: 'P' },
      { seat: 'E', bid: '2NT' }, { seat: 'S', bid: 'X' }
    ],
    'W',
    'W'
  );
  assert.equal(j2ntRebid.bid, '3C', 'Opener must show club shortness after Jacoby 2NT');

  // 5) Opponent opening 1H must NOT trigger Jacoby 2NT
  const overOpp1H = generateBotBidDetailedSync(
    mk('432', 'AKQ2', 'KQ32', '32'),
    [{ seat: 'E', bid: '1H' }],
    'S',
    'E'
  );
  assert.notEqual(overOpp1H.bid, '2NT', 'Must not bid Jacoby 2NT over opponent opening');

  // 6) 2nd seat opens after dealer Pass
  const secondSeatOpen = generateBotBidDetailedSync(
    mk('AKQ32', 'KQ2', '432', '32'),
    [{ seat: 'N', bid: 'P' }],
    'E',
    'N'
  );
  assert.equal(secondSeatOpen.bid, '1S', '2nd seat must open 1S after dealer passes');
});

test('23. Trick Orientation Relative to Declarer & Dummy', async () => {
  const { getRelativeSlot, getSeatForSlot } = await import('../src/engine/bridgeLogic.js');

  // South declarer (North dummy): W left, N top, E right, S bottom
  assert.equal(getRelativeSlot('W', 'S'), 'W');
  assert.equal(getRelativeSlot('N', 'S'), 'N');
  assert.equal(getRelativeSlot('E', 'S'), 'E');
  assert.equal(getRelativeSlot('S', 'S'), 'S');

  // West declarer (East dummy): N left, E top, S right, W bottom
  assert.equal(getRelativeSlot('N', 'W'), 'W');
  assert.equal(getRelativeSlot('E', 'W'), 'N');
  assert.equal(getRelativeSlot('S', 'W'), 'E');
  assert.equal(getRelativeSlot('W', 'W'), 'S');

  // North declarer (South dummy): E left, S top, W right, N bottom
  assert.equal(getRelativeSlot('E', 'N'), 'W');
  assert.equal(getRelativeSlot('S', 'N'), 'N');
  assert.equal(getRelativeSlot('W', 'N'), 'E');
  assert.equal(getRelativeSlot('N', 'N'), 'S');

  // East declarer (West dummy): S left, W top, N right, E bottom
  assert.equal(getRelativeSlot('S', 'E'), 'W');
  assert.equal(getRelativeSlot('W', 'E'), 'N');
  assert.equal(getRelativeSlot('N', 'E'), 'E');
  assert.equal(getRelativeSlot('E', 'E'), 'S');

  // Inverse mapping sanity check
  for (const declarer of ['N', 'E', 'S', 'W']) {
    for (const seat of ['N', 'E', 'S', 'W']) {
      assert.equal(getSeatForSlot(getRelativeSlot(seat, declarer), declarer), seat);
    }
  }
});

after(() => {
  closeBiddingDaemon();
});


