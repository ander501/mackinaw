// src/components/Table.jsx
import React, { useState, useEffect, useMemo } from 'react';
import Hand from './Hand';
import ReplayHand from './ReplayHand';
import BiddingTable from './BiddingTable';
import BiddingBox from './BiddingBox';
import { getLegalPlays, getRelativeSlot } from '../engine/bridgeLogic';
import {
  User,
  Bot,
  History,
  X,
  Settings,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff
} from 'lucide-react';

const SEATS = ['N', 'E', 'S', 'W'];
const SEAT_NAMES = { N: 'North', E: 'East', S: 'South', W: 'West' };
const SUIT_SYMBOLS = { C: '♣', D: '♦', H: '♥', S: '♠', NT: 'NT' };
const PARTNERSHIPS = { N: 'NS', S: 'NS', E: 'EW', W: 'EW' };

function getCardCount(hand) {
  if (Array.isArray(hand)) return hand.length;
  if (typeof hand === 'number') return hand;
  return 0;
}

export default function Table({
  roomState,
  socket,
  onPlaceBid,
  onPlayCard,
  onAddBot,
  onRemoveBot,
  onClaimSeat,
  sidebarOpen = true
}) {
  const [showLastTrickModal, setShowLastTrickModal] = useState(false);
  const [showBiddingTableModal, setShowBiddingTableModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [replayStep, setReplayStep] = useState(0); // 0 = Initial Deal, 1..13 = Trick number
  const [hidePlayedCards, setHidePlayedCards] = useState(false);

  // Table setting for auto-clearing previous trick (default 1.5 seconds = 1500 ms)
  const [clearDelayMs, setClearDelayMs] = useState(() => {
    const saved = localStorage.getItem('bridge_clear_delay_ms');
    return saved !== null ? Number(saved) : 1500;
  });

  const [visiblePreviousTrick, setVisiblePreviousTrick] = useState(null);

  const {
    seats,
    currentTurn,
    gameState,
    hands,
    initialHands,
    dealer,
    contract,
    currentTrick,
    lastCompletedTrick,
    trickHistory = [],
    biddingHistory,
    tricksWon,
    ledSuit,
    mySeat,
    isSpectator
  } = roomState;

  const allSeated = SEATS.every((s) => Boolean(seats[s]));
  const isBiddingPhase = gameState === 'BIDDING';
  const isPlayingPhase = gameState === 'PLAYING';
  const isRoundFinished = gameState === 'ROUND_OVER' || gameState === 'RUBBER_OVER';
  const hasReplayData =
    isRoundFinished &&
    initialHands &&
    SEATS.every((s) => Array.isArray(initialHands[s]) && initialHands[s].length > 0);
  const totalTricks = Array.isArray(trickHistory) ? trickHistory.length : 0;

  // Reset replay to initial hands whenever a new hand finishes or starts
  useEffect(() => {
    setReplayStep(0);
    setHidePlayedCards(false);
  }, [gameState, dealer, roomState.roomId]);

  // Keyboard navigation for stepping through tricks during hand replay
  useEffect(() => {
    if (!hasReplayData) return;

    const handleKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setReplayStep((s) => Math.max(0, s - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setReplayStep((s) => Math.min(totalTricks, s + 1));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setReplayStep(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setReplayStep(totalTricks);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasReplayData, totalTricks]);

  const replayState = useMemo(() => {
    if (!hasReplayData) return null;

    const clampedStep = Math.min(Math.max(replayStep, 0), totalTricks);
    const playedBeforeIds = new Set();
    const tricksWonSoFar = { NS: 0, EW: 0 };

    for (let i = 0; i < clampedStep - 1; i++) {
      const entry = trickHistory[i];
      if (!entry) continue;
      if (Array.isArray(entry.trick)) {
        for (const play of entry.trick) {
          if (play?.card?.id) playedBeforeIds.add(play.card.id);
        }
      }
      if (entry.winner && PARTNERSHIPS[entry.winner]) {
        tricksWonSoFar[PARTNERSHIPS[entry.winner]]++;
      }
    }

    const activeTrick = clampedStep > 0 ? trickHistory[clampedStep - 1] : null;
    if (activeTrick?.winner && PARTNERSHIPS[activeTrick.winner]) {
      tricksWonSoFar[PARTNERSHIPS[activeTrick.winner]]++;
    }

    const currentTrickCardBySeat = {};
    let leader = null;
    if (activeTrick && Array.isArray(activeTrick.trick)) {
      leader = activeTrick.trick[0]?.seat || null;
      for (const play of activeTrick.trick) {
        if (play?.seat && play?.card?.id) {
          currentTrickCardBySeat[play.seat] = play.card.id;
        }
      }
    }

    return {
      step: clampedStep,
      activeTrick,
      playedBeforeIds,
      currentTrickCardBySeat,
      leader,
      winner: activeTrick?.winner || null,
      tricksWonSoFar
    };
  }, [hasReplayData, replayStep, trickHistory, totalTricks]);

  // Auto-clear previous trick after configured delay (e.g. 1.5s)
  useEffect(() => {
    if (currentTrick && currentTrick.length > 0) {
      setVisiblePreviousTrick(null);
    } else if (lastCompletedTrick) {
      setVisiblePreviousTrick(lastCompletedTrick);

      if (clearDelayMs > 0) {
        const timer = setTimeout(() => {
          setVisiblePreviousTrick(null);
        }, clearDelayMs);
        return () => clearTimeout(timer);
      }
    } else {
      setVisiblePreviousTrick(null);
    }
  }, [currentTrick, lastCompletedTrick, clearDelayMs]);

  const handleUpdateDelaySetting = (newDelayMs) => {
    setClearDelayMs(newDelayMs);
    localStorage.setItem('bridge_clear_delay_ms', String(newDelayMs));
  };

  const declarer = contract ? contract.declarer : null;
  const dummy = contract ? contract.dummy : null;
  const trumpSuit = contract ? contract.suit : null;

  // Determine whether the current human can play a specific seat right now
  const canControlSeat = (seatKey) => {
    if (!isPlayingPhase || currentTurn !== seatKey) return false;
    if (seatKey === mySeat) return true;
    if (seatKey === dummy && declarer === mySeat) return true;
    if (
      declarer &&
      dummy &&
      seats[declarer] &&
      seats[declarer].isBot &&
      mySeat === dummy &&
      (seatKey === declarer || seatKey === dummy)
    ) {
      return true;
    }
    return false;
  };

  // Calculate legal cards for the hand currently to play
  const currentHandCards = hands[currentTurn] && Array.isArray(hands[currentTurn]) ? hands[currentTurn] : [];
  const currentLegalCards = getLegalPlays(currentHandCards, currentTrick, ledSuit);

  const isDisplayingPreviousTrick = !hasReplayData && currentTrick.length === 0 && visiblePreviousTrick;
  const displayCards = hasReplayData
    ? replayState?.activeTrick?.trick || []
    : isDisplayingPreviousTrick
      ? visiblePreviousTrick.trick
      : currentTrick;

  const isMyActionNow =
    (isBiddingPhase && currentTurn === mySeat) ||
    (isPlayingPhase && (canControlSeat(mySeat) || canControlSeat(dummy) || canControlSeat(declarer)));

  // Turn guidance text
  let turnGuidanceText = '';
  if (!allSeated) {
    turnGuidanceText = 'Fill all 4 seats to begin';
  } else if (hasReplayData) {
    turnGuidanceText =
      replayState?.step === 0
        ? `Hand Review — Initial Hands (${totalTricks} Tricks)`
        : `Hand Review — Trick ${replayState.step} of ${totalTricks}`;
  } else if (isPlayingPhase) {
    if (currentTurn === dummy) {
      if (canControlSeat(dummy)) {
        turnGuidanceText = `★ Your Turn (Play Dummy — ${SEAT_NAMES[dummy]})`;
      } else {
        turnGuidanceText = `Turn: ${SEAT_NAMES[dummy]} (Dummy)`;
      }
    } else if (currentTurn === declarer && mySeat === dummy && canControlSeat(declarer)) {
      turnGuidanceText = `★ Your Turn (Play Declarer — ${SEAT_NAMES[declarer]})`;
    } else if (currentTurn === mySeat) {
      turnGuidanceText = `★ Your Turn (${SEAT_NAMES[mySeat]})`;
    } else {
      turnGuidanceText = `Turn: ${SEAT_NAMES[currentTurn]}`;
    }
  } else if (isBiddingPhase) {
    if (currentTurn === mySeat) {
      turnGuidanceText = `★ Your Turn to Bid (${SEAT_NAMES[mySeat]})`;
    } else {
      turnGuidanceText = `Turn to Bid: ${SEAT_NAMES[currentTurn]}`;
    }
  }

  const renderSeatPill = (seatKey, extraClass = '') => {
    const seatObj = seats[seatKey];
    const isTurn = !hasReplayData && currentTurn === seatKey;
    const isDealer = dealer === seatKey;
    const isDecl = (isPlayingPhase || hasReplayData) && declarer === seatKey;
    const isDum = (isPlayingPhase || hasReplayData) && dummy === seatKey;
    const count = getCardCount(hands[seatKey]);

    const roles = [];
    if (isDealer) roles.push('D');
    if (isDecl) roles.push('Decl');
    if (isDum) roles.push('Dummy');

    return (
      <div
        key={seatKey}
        className={`seat-pill ${isTurn ? 'active-turn' : ''} ${extraClass}`}
      >
        <div className="seat-pill-top">
          <span className="seat-pill-dir">{seatKey}</span>
          {seatObj?.isBot ? <Bot size={12} color="#e5c158" /> : <User size={12} color="#60a5fa" />}
          <span className="seat-pill-name">{seatObj ? seatObj.name : SEAT_NAMES[seatKey]}</span>
        </div>
        <div className="seat-pill-meta">
          {roles.length > 0 && <span className="seat-pill-role">{roles.join(' · ')}</span>}
          {isPlayingPhase && <span className="seat-pill-count">{count} left</span>}
        </div>
      </div>
    );
  };

  // Top table controls (turn banner + Settings / Bidding Table / Last Trick)
  const topToolbar = (
    <div className="table-toolbar">
      <div className={`turn-banner ${isMyActionNow ? 'turn-banner-active' : ''}`}>
        {turnGuidanceText}
      </div>

      <div className="table-toolbar-actions">
        <button
          className="nav-btn toolbar-btn"
          onClick={() => setShowSettingsModal(true)}
          title="Table Settings"
        >
          <Settings size={14} /> <span className="btn-label-desktop">Settings</span>
        </button>

        {!isBiddingPhase && biddingHistory.length > 0 && (
          <button
            className="nav-btn toolbar-btn"
            onClick={() => setShowBiddingTableModal(true)}
            title="View Bidding Table"
          >
            <span>📋</span> <span className="btn-label-desktop">Bidding</span>
          </button>
        )}

        {lastCompletedTrick && !hasReplayData && (
          <button
            className="nav-btn toolbar-btn"
            onClick={() => setShowLastTrickModal(true)}
            title="View Last Trick"
          >
            <History size={14} /> <span className="btn-label-desktop">Last Trick</span>
          </button>
        )}
      </div>
    </div>
  );

  // Shared Trick Circle renderer for live play and replay
  const renderTrickSurface = (isReplay = false) => (
    <div className={`trick-surface ${isReplay ? 'trick-surface-replay' : ''}`}>
      {displayCards.map((play, idx) => {
        const isWinnerCard = isReplay && replayState?.winner === play.seat;
        const isLeadCard = isReplay && idx === 0;
        const slot = getRelativeSlot(play.seat, declarer);
        return (
          <div key={idx} className={`trick-card played-${slot}`}>
            {isLeadCard && <div className="trick-lead-pill">LEAD</div>}
            <div
              className={`card-item trick-card-face ${play.card.suit === 'H' || play.card.suit === 'D' ? 'card-red' : 'card-black'} ${isWinnerCard ? 'trick-card-winner' : ''}`}
            >
              <div className="card-top">
                <span className="card-rank">{play.card.name}</span>
                <span className="card-suit-sm">{SUIT_SYMBOLS[play.card.suit]}</span>
              </div>
              <div className="card-center-suit">{SUIT_SYMBOLS[play.card.suit]}</div>
            </div>
          </div>
        );
      })}

      {isDisplayingPreviousTrick && visiblePreviousTrick && (
        <div className="prev-trick-pill">
          Won by {SEAT_NAMES[visiblePreviousTrick.winner]}
        </div>
      )}

      {displayCards.length === 0 && (
        <div className="trick-empty-state">
          {isReplay ? (
            <>
              <div className="trick-empty-title">Initial Hands</div>
              <div className="trick-empty-sub">
                Final: NS {tricksWon?.NS ?? 0} — EW {tricksWon?.EW ?? 0}
              </div>
              <div className="trick-empty-hint">Step forward to replay tricks</div>
            </>
          ) : (
            <span>{isBiddingPhase ? 'Bidding in progress...' : 'Lead a card'}</span>
          )}
        </div>
      )}
    </div>
  );

  const renderContractBadge = () => {
    if (!contract) return null;
    const isRed = contract.suit === 'H' || contract.suit === 'D';
    return (
      <div className="contract-badge-inline">
        <span>Contract: </span>
        <strong style={{ color: isRed ? '#f87171' : '#e5c158' }}>
          {contract.level}{SUIT_SYMBOLS[contract.suit] || contract.suit}
          {contract.multiplier === 2 ? ' (X)' : contract.multiplier === 4 ? ' (XX)' : ''}
        </strong>
        <span> by {SEAT_NAMES[contract.declarer]}</span>
      </div>
    );
  };

  // Bottom player's hand area (shared between Bidding & Play once all players are seated)
  const renderMyHandZone = () => {
    if (isSpectator || !mySeat) {
      return (
        <div className="my-hand-zone">
          <div className="hand-status-note">
            Spectator Mode — Watching live table
          </div>
        </div>
      );
    }

    if (isPlayingPhase && mySeat === dummy) {
      const botDeclarerActive = Boolean(declarer && seats[declarer]?.isBot && Array.isArray(hands[declarer]));
      if (botDeclarerActive) {
        const declarerTurnHere = canControlSeat(declarer);
        return (
          <div className={`my-hand-zone ${declarerTurnHere ? 'my-hand-zone-active' : ''}`}>
            <div className="my-hand-header">
              <span className="my-hand-title">
                Declarer&apos;s Hand ({SEAT_NAMES[declarer]} · {seats[declarer]?.name || 'Bot'} — You Play)
              </span>
              {declarerTurnHere && <span className="my-turn-chip">★ PLAY FROM DECLARER</span>}
            </div>
            <Hand
              cards={hands[declarer]}
              isMyTurn={declarerTurnHere}
              legalPlays={declarerTurnHere ? currentLegalCards : []}
              onPlayCard={onPlayCard}
              isDummyExposed={false}
              isDeclarer={true}
              seatKey={declarer}
              trumpSuit={trumpSuit}
            />
          </div>
        );
      }

      return (
        <div className="my-hand-zone">
          <div className="hand-status-note">
            You are Dummy — your hand is displayed above while {SEAT_NAMES[declarer]} plays both hands
          </div>
        </div>
      );
    }

    const myTurnHere = isPlayingPhase && canControlSeat(mySeat);
    const isDeclarerMe = isPlayingPhase && declarer === mySeat;
    const myHandCards = hands[mySeat];

    return (
      <div className={`my-hand-zone ${myTurnHere ? 'my-hand-zone-active' : ''}`}>
        <div className="my-hand-header">
          <span className="my-hand-title">
            Your Hand ({SEAT_NAMES[mySeat]}
            {dealer === mySeat ? ' · Dealer' : ''}
            {isDeclarerMe ? ' · Declarer' : ''})
          </span>
          {myTurnHere && <span className="my-turn-chip">★ YOUR TURN TO PLAY</span>}
          {isBiddingPhase && currentTurn === mySeat && <span className="my-turn-chip">★ YOUR TURN TO BID</span>}
        </div>
        <Hand
          cards={myHandCards}
          isMyTurn={myTurnHere}
          legalPlays={myTurnHere ? currentLegalCards : []}
          onPlayCard={onPlayCard}
          isDummyExposed={false}
          isDeclarer={isDeclarerMe}
          seatKey={mySeat}
          trumpSuit={trumpSuit}
        />
      </div>
    );
  };

  return (
    <div className="table-viewport">
      {/* MODE 1: PRE-GAME SEATING (before all 4 seats are filled) */}
      {!allSeated && (
        <div className="felt-table felt-table-seating">
          {topToolbar}
          <div className="seating-grid">
            {SEATS.map((seatKey) => {
              const seatObj = seats[seatKey];
              return (
                <div key={seatKey} className={`seat-box seat-setup-${seatKey}`}>
                  <div className="player-badge">
                    <span className="seat-label">
                      {SEAT_NAMES[seatKey]} {dealer === seatKey ? '(Dealer)' : ''}
                    </span>
                  </div>
                  {seatObj ? (
                    <div className="seat-occupied-card">
                      {seatObj.isBot ? <Bot size={18} color="#e5c158" /> : <User size={18} color="#60a5fa" />}
                      <span className="player-name">{seatObj.name}</span>
                      {seatObj.isBot && isSpectator && (
                        <button
                          onClick={() => onRemoveBot(seatKey)}
                          className="remove-bot-btn"
                          title="Remove Bot"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="seat-empty-actions">
                      <button className="claim-seat-btn" onClick={() => onClaimSeat(seatKey)}>
                        Sit Here
                      </button>
                      <button
                        className="claim-seat-btn claim-bot-btn"
                        onClick={() => onAddBot(seatKey)}
                      >
                        + Bot
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <div className="seating-center-prompt">
              <div className="seating-prompt-title">Waiting for 4 Players</div>
              <div className="seating-prompt-sub">Claim a seat or add bots to start the rubber</div>
            </div>
          </div>
        </div>
      )}

      {/* MODE 2: BIDDING PHASE (all seated -> Bidding Table on top half, only player's hand at bottom) */}
      {allSeated && isBiddingPhase && (
        <div className="felt-table felt-table-focused">
          {topToolbar}

          <div className="bidding-stage-layout">
            <aside className="bidding-seats-left" aria-label="Players and bidding turn">
              {SEATS.map((s) => renderSeatPill(s, 'seat-pill-side'))}
            </aside>

            <div className="bidding-center-column">
              <div className="bidding-table-stage">
                <BiddingTable biddingHistory={biddingHistory} dealer={dealer} />
              </div>

              <div className="inline-bidding-box-wrap">
                <BiddingBox
                  isMyTurn={currentTurn === mySeat}
                  biddingHistory={biddingHistory}
                  onPlaceBid={onPlaceBid}
                  mySeat={mySeat}
                  currentTurn={currentTurn}
                  seats={seats}
                />
              </div>
            </div>
          </div>

          <div className="zone-bottom">
            {renderMyHandZone()}
          </div>
        </div>
      )}

      {/* MODE 3: PLAYING PHASE (Dummy on top half, current trick in middle, only player's hand at bottom) */}
      {allSeated && isPlayingPhase && (
        <div className="felt-table felt-table-focused">
          {topToolbar}

          <div className="zone-top zone-dummy-top">
            <div className="dummy-header-row">
              <span className="dummy-title-badge">
                Dummy — {SEAT_NAMES[dummy]} ({seats[dummy]?.name || 'Dummy'})
              </span>
              {currentTurn === dummy && canControlSeat(dummy) && (
                <span className="my-turn-chip">★ PLAY FROM DUMMY</span>
              )}
              {currentTurn === dummy && !canControlSeat(dummy) && (
                <span className="other-turn-chip">Playing Dummy...</span>
              )}
            </div>

            {Array.isArray(hands[dummy]) ? (
              <Hand
                cards={hands[dummy]}
                isMyTurn={canControlSeat(dummy)}
                legalPlays={canControlSeat(dummy) ? currentLegalCards : []}
                onPlayCard={onPlayCard}
                isDummyExposed={true}
                seatKey={dummy}
                trumpSuit={trumpSuit}
              />
            ) : (
              <div className="dummy-hidden-card">
                Dummy will be revealed after the opening lead by{' '}
                <strong>{SEAT_NAMES[contract?.openingLeader]}</strong>
              </div>
            )}
          </div>

          <div className="zone-middle zone-play-middle">
            {renderContractBadge()}

            <div className="play-arena">
              <div className="trick-score-pill score-ns">
                <span className="trick-score-label">NS</span>
                <span className="trick-score-val">{tricksWon?.NS ?? 0}</span>
              </div>

              <div className="trick-compass-clean">
                {renderTrickSurface(false)}
              </div>

              <div className="trick-score-pill score-ew">
                <span className="trick-score-label">EW</span>
                <span className="trick-score-val">{tricksWon?.EW ?? 0}</span>
              </div>
            </div>
          </div>

          <div className="zone-bottom">
            {renderMyHandZone()}
          </div>
        </div>
      )}

      {/* MODE 4: HAND REPLAY (ROUND_OVER / RUBBER_OVER) */}
      {allSeated && !isBiddingPhase && !isPlayingPhase && hasReplayData && (
        <div className="felt-table felt-table-replay">
          {topToolbar}

          <div className="replay-grid">
            {SEATS.map((seatKey) => {
              const seatObj = seats[seatKey];
              const isDealer = dealer === seatKey;
              const isDummy = dummy === seatKey;
              const isDeclarerSeat = declarer === seatKey;
              const isReplayWinner = replayState?.winner === seatKey;
              const isReplayLeader = replayState?.leader === seatKey;
              const replaySlot = getRelativeSlot(seatKey, declarer);

              return (
                <div
                  key={seatKey}
                  className={`seat-box replay-seat-${replaySlot} ${isReplayWinner ? 'replay-winner-seat' : ''}`}
                >
                  <div className={`player-badge ${isReplayWinner ? 'replay-winner-badge' : ''}`}>
                    <span className="seat-label">
                      {SEAT_NAMES[seatKey]} {isDealer ? '(D)' : ''} {isDeclarerSeat ? '(Decl)' : ''} {isDummy ? '(Dummy)' : ''}
                    </span>
                    {seatObj && (
                      <span className="player-name" style={{ fontSize: '0.78rem' }}>
                        {seatObj.name}
                      </span>
                    )}
                  </div>

                  <ReplayHand
                    cards={initialHands[seatKey]}
                    playedBeforeIds={replayState.playedBeforeIds}
                    currentTrickCardId={replayState.currentTrickCardBySeat[seatKey] || null}
                    isCurrentTrickWinner={isReplayWinner}
                    isCurrentTrickLeader={isReplayLeader}
                    hidePlayed={hidePlayedCards}
                  />
                </div>
              );
            })}

            <div className="table-center table-center-replay replay-center-area">
              {renderContractBadge()}
              {renderTrickSurface(true)}

              {replayState && (
                <div className="replay-controls">
                  <div className="replay-status-row">
                    {replayState.step === 0 ? (
                      <span>Initial Deal • All 4 hands revealed</span>
                    ) : (
                      <span>
                        Led: <strong>{SEAT_NAMES[replayState.leader]}</strong> • Won by{' '}
                        <strong>{SEAT_NAMES[replayState.winner]}</strong> • NS{' '}
                        {replayState.tricksWonSoFar.NS}–EW {replayState.tricksWonSoFar.EW}
                      </span>
                    )}
                  </div>

                  <div className="replay-btn-row">
                    <button
                      className="replay-btn"
                      onClick={() => setReplayStep(0)}
                      disabled={replayState.step === 0}
                      title="Initial Hands (Home)"
                    >
                      <SkipBack size={14} />
                    </button>
                    <button
                      className="replay-btn"
                      onClick={() => setReplayStep((s) => Math.max(0, s - 1))}
                      disabled={replayState.step === 0}
                      title="Previous Trick (←)"
                    >
                      <ChevronLeft size={14} /> Prev
                    </button>

                    <select
                      className="replay-select"
                      value={replayState.step}
                      onChange={(e) => setReplayStep(Number(e.target.value))}
                      aria-label="Select replay trick"
                    >
                      <option value={0}>Initial</option>
                      {Array.from({ length: totalTricks }).map((_, idx) => (
                        <option key={idx + 1} value={idx + 1}>
                          Trick {idx + 1}
                        </option>
                      ))}
                    </select>

                    <button
                      className="replay-btn"
                      onClick={() => setReplayStep((s) => Math.min(totalTricks, s + 1))}
                      disabled={replayState.step >= totalTricks}
                      title="Next Trick (→)"
                    >
                      Next <ChevronRight size={14} />
                    </button>
                    <button
                      className="replay-btn"
                      onClick={() => setReplayStep(totalTricks)}
                      disabled={replayState.step >= totalTricks}
                      title="Final Trick (End)"
                    >
                      <SkipForward size={14} />
                    </button>

                    <button
                      className={`replay-btn replay-btn-toggle ${hidePlayedCards ? 'active' : ''}`}
                      onClick={() => setHidePlayedCards((prev) => !prev)}
                      title="Toggle showing played cards dimmed vs remaining only"
                    >
                      {hidePlayedCards ? <Eye size={13} /> : <EyeOff size={13} />}
                      {hidePlayedCards ? 'All' : 'Left'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Table Settings Modal */}
      {showSettingsModal && (
        <div className="modal-backdrop" onClick={() => setShowSettingsModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '440px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.1rem', fontWeight: '800', color: '#e5c158', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Settings size={18} /> TABLE SETTINGS
              </div>
              <button onClick={() => setShowSettingsModal(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ marginBottom: '20px' }}>
              <label style={{ display: 'block', fontSize: '0.9rem', fontWeight: '700', color: '#e2e8f0', marginBottom: '8px' }}>
                Previous Trick Auto-Clear Delay
              </label>
              <p style={{ fontSize: '0.78rem', color: '#94a3b8', marginBottom: '12px' }}>
                Controls how long completed trick cards remain displayed on table center before clearing automatically.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {[
                  { label: '1.5 Seconds (Default)', value: 1500 },
                  { label: '3.0 Seconds', value: 3000 },
                  { label: 'Instant (0.5s)', value: 500 },
                  { label: 'Keep Until Next Card Led (Manual)', value: -1 }
                ].map((option) => (
                  <button
                    key={option.value}
                    onClick={() => handleUpdateDelaySetting(option.value)}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      border: clearDelayMs === option.value ? '2px solid #e5c158' : '1px solid var(--glass-border)',
                      background: clearDelayMs === option.value ? 'rgba(229, 193, 88, 0.15)' : 'rgba(15, 23, 42, 0.6)',
                      color: clearDelayMs === option.value ? '#e5c158' : '#cbd5e1',
                      fontWeight: clearDelayMs === option.value ? '700' : '500',
                      cursor: 'pointer',
                      textAlign: 'left',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}
                  >
                    <span>{option.label}</span>
                    {clearDelayMs === option.value && <span>✓</span>}
                  </button>
                ))}
              </div>
            </div>

            <button className="copy-btn" style={{ width: '100%', padding: '10px' }} onClick={() => setShowSettingsModal(false)}>
              Done
            </button>
          </div>
        </div>
      )}

      {/* Bidding Table Modal (available during play via toolbar button) */}
      {showBiddingTableModal && (
        <div className="modal-backdrop" onClick={() => setShowBiddingTableModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '440px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.1rem', fontWeight: '800', color: '#e5c158' }}>
                BIDDING HISTORY
              </div>
              <button onClick={() => setShowBiddingTableModal(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <BiddingTable biddingHistory={biddingHistory} dealer={dealer} />

            <button className="copy-btn" style={{ width: '100%', marginTop: '14px', padding: '10px' }} onClick={() => setShowBiddingTableModal(false)}>
              Close Table
            </button>
          </div>
        </div>
      )}

      {/* View Last Trick Inspector Modal */}
      {showLastTrickModal && lastCompletedTrick && (
        <div className="modal-backdrop" onClick={() => setShowLastTrickModal(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '420px', textAlign: 'center' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div style={{ fontFamily: 'Outfit, sans-serif', fontSize: '1.1rem', fontWeight: '800', color: '#e5c158' }}>
                LAST TRICK TAKEN
              </div>
              <button onClick={() => setShowLastTrickModal(false)} style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ marginBottom: '16px', fontSize: '0.88rem', color: '#cbd5e1' }}>
              Won by <strong>{SEAT_NAMES[lastCompletedTrick.winner]}</strong>
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', marginBottom: '20px' }}>
              {lastCompletedTrick.trick.map((play, i) => (
                <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                  <div className="seat-label" style={{ fontSize: '0.75rem' }}>{SEAT_NAMES[play.seat]}</div>
                  <div
                    className={`card-item ${play.card.suit === 'H' || play.card.suit === 'D' ? 'card-red' : 'card-black'}`}
                    style={{ width: '54px', height: '80px', padding: '4px', position: 'relative', marginLeft: 0 }}
                  >
                    <div className="card-top">
                      <span className="card-rank">{play.card.name}</span>
                      <span className="card-suit-sm">{SUIT_SYMBOLS[play.card.suit]}</span>
                    </div>
                    <div className="card-center-suit" style={{ fontSize: '1.2rem' }}>
                      {SUIT_SYMBOLS[play.card.suit]}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <button className="copy-btn" style={{ width: '100%', padding: '10px' }} onClick={() => setShowLastTrickModal(false)}>
              Close Inspector
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
