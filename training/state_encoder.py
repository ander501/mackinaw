"""
state_encoder.py - Feature Encoder and Legal Action Masking for Bridge Card Play.

Transforms game state into normalized numerical feature vectors for deep learning models.
"""

from typing import List, Dict, Tuple, Optional, Any
import numpy as np

SUITS = ['C', 'D', 'H', 'S']
SUIT_MAP = {'C': 0, 'D': 1, 'H': 2, 'S': 3}
SEATS = ['N', 'E', 'S', 'W']
PARTNERSHIPS = {'N': 'NS', 'S': 'NS', 'E': 'EW', 'W': 'EW'}

# Card indexing: 0..51
# C2=0, ..., CA=12, D2=13, ..., DA=25, H2=26, ..., HA=38, S2=39, ..., SA=51
def card_to_idx(card: Dict[str, Any]) -> int:
    suit_idx = SUIT_MAP[card['suit']]
    rank_idx = card['rank'] - 2
    return suit_idx * 13 + rank_idx

def idx_to_card(idx: int) -> Dict[str, Any]:
    suit_idx = idx // 13
    rank = (idx % 13) + 2
    suit = SUITS[suit_idx]
    rank_chars = {10: 'T', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'}
    name = rank_chars.get(rank, str(rank))
    return {
        'suit': suit,
        'rank': rank,
        'name': name,
        'code': f"{suit}{name}"
    }

def get_partnership(seat: str) -> str:
    return PARTNERSHIPS[seat]

def determine_trick_winner(trick_plays: List[Dict[str, Any]], trump_suit: Optional[str]) -> str:
    """
    Given 4 plays in a trick [{'seat': 'W', 'card': {...}}, ...],
    determines the winning seat.
    """
    if not trick_plays:
        return 'N'
        
    led_card = trick_plays[0]['card']
    led_suit = led_card['suit']
    
    best_play = trick_plays[0]
    
    for play in trick_plays[1:]:
        card = play['card']
        best_card = best_play['card']
        
        # Check trump condition
        if trump_suit and trump_suit != 'NT':
            if card['suit'] == trump_suit and best_card['suit'] != trump_suit:
                best_play = play
                continue
            elif card['suit'] == trump_suit and best_card['suit'] == trump_suit:
                if card['rank'] > best_card['rank']:
                    best_play = play
                continue
            elif best_card['suit'] == trump_suit:
                # current card is not trump, best is trump
                continue
                
        # Non-trump (or both following led suit)
        if card['suit'] == led_suit:
            if best_card['suit'] != led_suit or card['rank'] > best_card['rank']:
                best_play = play
                
    return best_play['seat']

def compute_legal_mask(hand: List[Dict[str, Any]], led_suit: Optional[str]) -> np.ndarray:
    """
    Returns a binary 52-vector of 1.0 for legal plays, 0.0 for illegal plays.
    Rule: Player must follow suit if they hold any card of the led suit.
    """
    mask = np.zeros(52, dtype=np.float32)
    if not hand:
        return mask
        
    matching_suit = [c for c in hand if c['suit'] == led_suit] if led_suit else []
    
    if matching_suit:
        for c in matching_suit:
            mask[card_to_idx(c)] = 1.0
    else:
        for c in hand:
            mask[card_to_idx(c)] = 1.0
            
    return mask

def encode_state(
    player_seat: str,
    player_hand: List[Dict[str, Any]],
    dummy_seat: Optional[str],
    dummy_hand: List[Dict[str, Any]],
    current_trick: List[Dict[str, Any]],  # Plays made so far in this trick
    past_cards: List[Dict[str, Any]],     # Cards played in completed prior tricks
    contract: Dict[str, Any],             # {'level': 3, 'suit': 'NT', 'doubled': 0, 'declarer': 'S'}
    vulnerability: str,                   # 'None', 'NS', 'EW', 'All'
    ns_tricks_won: int,
    ew_tricks_won: int,
    trick_index: int                      # 0 to 12
) -> np.ndarray:
    """
    Constructs a normalized float feature vector (size = 335).
    
    Components:
      - player_hand: 52
      - dummy_hand: 52 (zeroed if dummy is hidden before opening lead)
      - current_trick_play1: 52
      - current_trick_play2: 52
      - current_trick_play3: 52
      - past_cards_played: 52
      - context features: 23
        - our_tricks_won (1)
        - their_tricks_won (1)
        - trick_index (1)
        - position in trick: 4 one-hot
        - trump suit: 5 one-hot (C, D, H, S, NT)
        - contract level: 1 (level / 7.0)
        - doubled status: 3 one-hot (undoubled, doubled, redoubled)
        - vulnerability: 2 (our_vul, their_vul)
        - role relative to declarer: 4 one-hot (declarer, dummy, LHO, RHO)
    """
    features = []
    
    # 1. Player hand (52)
    p_hand_vec = np.zeros(52, dtype=np.float32)
    for c in player_hand:
        p_hand_vec[card_to_idx(c)] = 1.0
    features.append(p_hand_vec)
    
    # 2. Dummy hand (52)
    # Dummy is only revealed after the opening lead (trick_index > 0 or len(current_trick) > 0)
    d_hand_vec = np.zeros(52, dtype=np.float32)
    dummy_visible = (trick_index > 0 or len(current_trick) > 0) and dummy_seat is not None
    if dummy_visible:
        for c in dummy_hand:
            d_hand_vec[card_to_idx(c)] = 1.0
    features.append(d_hand_vec)
    
    # 3, 4, 5. Current trick plays (3 x 52 = 156)
    for i in range(3):
        t_vec = np.zeros(52, dtype=np.float32)
        if i < len(current_trick):
            t_vec[card_to_idx(current_trick[i]['card'])] = 1.0
        features.append(t_vec)
        
    # 6. Past completed trick cards (52)
    past_vec = np.zeros(52, dtype=np.float32)
    for c in past_cards:
        past_vec[card_to_idx(c)] = 1.0
    features.append(past_vec)
    
    # 7. Game context (23)
    ctx = []
    player_partner = get_partnership(player_seat)
    our_tricks = ns_tricks_won if player_partner == 'NS' else ew_tricks_won
    their_tricks = ew_tricks_won if player_partner == 'NS' else ns_tricks_won
    
    ctx.append(our_tricks / 13.0)
    ctx.append(their_tricks / 13.0)
    ctx.append(trick_index / 12.0)
    
    # Position in current trick (4 one-hot)
    pos_vec = [0.0, 0.0, 0.0, 0.0]
    pos = len(current_trick)  # 0 = leader, 1 = 2nd, 2 = 3rd, 3 = 4th
    pos_vec[min(pos, 3)] = 1.0
    ctx.extend(pos_vec)
    
    # Trump suit (5 one-hot: C, D, H, S, NT)
    trump = contract.get('suit', 'NT')
    trump_vec = [0.0] * 5
    trump_suits = ['C', 'D', 'H', 'S', 'NT']
    if trump in trump_suits:
        trump_vec[trump_suits.index(trump)] = 1.0
    else:
        trump_vec[4] = 1.0  # default NT
    ctx.extend(trump_vec)
    
    # Contract level (1 normalized float)
    level = contract.get('level', 1)
    ctx.append(float(level) / 7.0)
    
    # Doubled status (3 one-hot: normal, X, XX)
    doubled = contract.get('doubled', 0)
    d_vec = [0.0, 0.0, 0.0]
    d_vec[min(doubled, 2)] = 1.0
    ctx.extend(d_vec)
    
    # Vulnerability (2 floats: our_vul, their_vul)
    vul = vulnerability.upper()
    our_vul = 1.0 if vul in ['ALL', 'BOTH'] or vul == player_partner else 0.0
    opp_partner = 'EW' if player_partner == 'NS' else 'NS'
    their_vul = 1.0 if vul in ['ALL', 'BOTH'] or vul == opp_partner else 0.0
    ctx.extend([our_vul, their_vul])
    
    # Role relative to declarer (4 one-hot: Declarer, Dummy, LHO, RHO)
    dec = contract.get('declarer', 'S')
    dec_order = []
    curr = dec
    for _ in range(4):
        dec_order.append(curr)
        curr = SEATS[(SEATS.index(curr) + 1) % 4]
    # dec_order is: [Declarer, LHO, Dummy, RHO]
    role_vec = [0.0, 0.0, 0.0, 0.0]
    if player_seat == dec:
        role_vec[0] = 1.0  # Declarer
    elif player_seat == dec_order[2]:
        role_vec[1] = 1.0  # Dummy
    elif player_seat == dec_order[1]:
        role_vec[2] = 1.0  # LHO
    elif player_seat == dec_order[3]:
        role_vec[3] = 1.0  # RHO
    ctx.extend(role_vec)
    
    features.append(np.array(ctx, dtype=np.float32))
    
    return np.concatenate(features)
