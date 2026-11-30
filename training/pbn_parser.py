"""
pbn_parser.py - Robust Parser for Portable Bridge Notation (PBN) files.

Parses PBN tags, deals, auctions, and trick-by-trick card plays.
Follows PBN 2.1 Table Play specification where columns correspond to fixed seats
and trick order is determined dynamically by the winner of each trick.
"""

import re
from typing import List, Dict, Optional, Any

SUITS = ['C', 'D', 'H', 'S']
SEATS = ['N', 'E', 'S', 'W']
RANK_CHARS = {'2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
              'T': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14}
CHAR_TO_RANK = RANK_CHARS
RANK_TO_CHAR = {v: k for k, v in RANK_CHARS.items()}

def next_seat(seat: str) -> str:
    idx = SEATS.index(seat)
    return SEATS[(idx + 1) % 4]

def partner_seat(seat: str) -> str:
    idx = SEATS.index(seat)
    return SEATS[(idx + 2) % 4]

def determine_trick_winner(trick_plays: List[Dict[str, Any]], trump_suit: Optional[str]) -> str:
    """
    Given plays in a trick ordered [leader, 2nd, 3rd, 4th],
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
                continue
                
        # Non-trump (or both following led suit)
        if card['suit'] == led_suit:
            if best_card['suit'] != led_suit or card['rank'] > best_card['rank']:
                best_play = play
                
    return best_play['seat']

def parse_deal(deal_str: str) -> Dict[str, List[Dict[str, Any]]]:
    """
    Parses PBN Deal tag.
    Format: 'N:Q64.K872.KJT.K42 973.T95.9863.A93 AJ82.J6.A54.QJ75 KT5.AQ43.Q72.T86'
    Suits in order: Spades, Hearts, Diamonds, Clubs
    """
    deal_str = deal_str.strip()
    if not deal_str or ':' not in deal_str:
        return {}
    
    first_seat, hands_part = deal_str.split(':', 1)
    first_seat = first_seat.strip().upper()
    if first_seat not in SEATS:
        return {}
    
    hand_tokens = hands_part.strip().split()
    if len(hand_tokens) != 4:
        return {}
    
    seat_order = []
    curr = first_seat
    for _ in range(4):
        seat_order.append(curr)
        curr = next_seat(curr)
        
    hands = {}
    pbn_suits = ['S', 'H', 'D', 'C']  # Standard PBN suit order in deal string
    
    for seat, token in zip(seat_order, hand_tokens):
        suits_split = token.split('.')
        if len(suits_split) != 4:
            continue
        card_list = []
        for suit, suit_str in zip(pbn_suits, suits_split):
            for ch in suit_str.upper():
                if ch in RANK_CHARS:
                    card_list.append({
                        'suit': suit,
                        'rank': RANK_CHARS[ch],
                        'name': ch,
                        'code': f"{suit}{ch}"
                    })
        hands[seat] = card_list
        
    return hands

def parse_contract(contract_str: str) -> Dict[str, Any]:
    """
    Parses contract string like '3NT', '4S', '4SX', '2DXX', 'Pass'
    """
    contract_str = contract_str.strip().upper()
    if not contract_str or contract_str in ['PASS', 'P']:
        return {'passed_out': True, 'level': 0, 'suit': None, 'doubled': 0}
        
    doubled = 0
    if contract_str.endswith('XX'):
        doubled = 2
        contract_str = contract_str[:-2]
    elif contract_str.endswith('X'):
        doubled = 1
        contract_str = contract_str[:-1]
        
    if not contract_str or not contract_str[0].isdigit():
        return {'passed_out': True, 'level': 0, 'suit': None, 'doubled': 0}
        
    level = int(contract_str[0])
    suit_part = contract_str[1:]
    if suit_part in ['NT', 'N']:
        suit = 'NT'
    elif suit_part in ['C', 'D', 'H', 'S']:
        suit = suit_part
    else:
        suit = None
        
    return {
        'passed_out': False,
        'level': level,
        'suit': suit,
        'doubled': doubled,
        'raw': contract_str
    }

class PBNGame:
    def __init__(self, tags: Dict[str, str], play_lines: List[str], auction_lines: List[str]):
        self.tags = tags
        self.play_lines = play_lines
        self.auction_lines = auction_lines
        
    @property
    def declarer(self) -> Optional[str]:
        d = self.tags.get('Declarer', '').strip().upper()
        return d if d in SEATS else None
        
    @property
    def dummy(self) -> Optional[str]:
        dec = self.declarer
        return partner_seat(dec) if dec else None
        
    @property
    def contract(self) -> Dict[str, Any]:
        return parse_contract(self.tags.get('Contract', ''))
        
    @property
    def dealer(self) -> Optional[str]:
        d = self.tags.get('Dealer', '').strip().upper()
        return d if d in SEATS else None
        
    @property
    def vulnerable(self) -> str:
        vul = self.tags.get('Vulnerable', 'None').strip().upper()
        if vul in ['LOVE', '-', 'NONE', 'NO']:
            return 'None'
        if vul in ['BOTH', 'ALL']:
            return 'All'
        if vul in ['NS', 'EW']:
            return vul
        return 'None'
        
    def get_deal(self) -> Dict[str, List[Dict[str, Any]]]:
        deal_tag = self.tags.get('Deal', '')
        return parse_deal(deal_tag)
        
    def get_play_sequence(self) -> Optional[Dict[str, Any]]:
        """
        Parses the play lines into tricks in chronological play order.
        Handles standard PBN fixed-column play format where Column 1 corresponds
        to the seat in [Play "<seat>"], and trick order is determined dynamically
        by following each trick's winner.
        """
        play_tag = self.tags.get('Play', '').strip().upper()
        if not play_tag or play_tag not in SEATS:
            if self.declarer:
                play_tag = next_seat(self.declarer)
            else:
                return None
                
        opening_leader = play_tag
        trump_suit = self.contract.get('suit', 'NT')
        
        # Columns correspond to: play_tag, next_seat(play_tag), etc.
        col_seats = []
        curr = play_tag
        for _ in range(4):
            col_seats.append(curr)
            curr = next_seat(curr)
            
        tokens = []
        for line in self.play_lines:
            line = re.sub(r'\{.*?\}', '', line)  # remove comments
            line = line.strip()
            if not line or line.startswith('['):
                continue
            for tok in line.split():
                if tok in ['*', '+']:
                    break
                tokens.append(tok.upper())
                
        if len(tokens) < 4:
            return None
            
        tricks = []
        current_leader = opening_leader
        
        i = 0
        while i < len(tokens):
            chunk = tokens[i:i+4]
            i += 4
            if len(chunk) < 4:
                break
                
            # Map tokens to column seats
            col_card_map = {}
            valid_chunk = True
            for col_idx, tok in enumerate(chunk):
                if len(tok) < 2 or tok[0] not in SUITS or tok[1] not in RANK_CHARS:
                    valid_chunk = False
                    break
                col_card_map[col_seats[col_idx]] = {
                    'suit': tok[0],
                    'rank': RANK_CHARS[tok[1]],
                    'name': tok[1],
                    'code': f"{tok[0]}{tok[1]}"
                }
            if not valid_chunk:
                break
                
            # Reorder plays in true chronological order starting from current_leader
            trick_plays = []
            seat_ptr = current_leader
            for _ in range(4):
                if seat_ptr in col_card_map:
                    trick_plays.append({
                        'seat': seat_ptr,
                        'card': col_card_map[seat_ptr]
                    })
                seat_ptr = next_seat(seat_ptr)
                
            if len(trick_plays) != 4:
                break
                
            tricks.append(trick_plays)
            # Winner of this trick becomes leader of next trick
            current_leader = determine_trick_winner(trick_plays, trump_suit)
            
        if not tricks:
            return None
            
        return {
            'opening_leader': opening_leader,
            'col_seats': col_seats,
            'tricks': tricks
        }

def read_pbn_games(file_content: str) -> List[PBNGame]:
    games = []
    current_tags = {}
    current_play_lines = []
    current_auction_lines = []
    in_section = None
    
    tag_regex = re.compile(r'^\[(\w+)\s+"(.*)"\]\s*$')
    
    for line in file_content.splitlines():
        line_stripped = line.strip()
        match = tag_regex.match(line_stripped)
        
        if match:
            tag_name, tag_val = match.groups()
            
            if tag_name in ['Event', 'Board', 'Deal'] and ('Deal' in current_tags and 'Contract' in current_tags):
                games.append(PBNGame(current_tags, current_play_lines, current_auction_lines))
                current_tags = {}
                current_play_lines = []
                current_auction_lines = []
                in_section = None
                
            current_tags[tag_name] = tag_val
            if tag_name == 'Play':
                in_section = 'PLAY'
            elif tag_name == 'Auction':
                in_section = 'AUCTION'
            else:
                in_section = None
        else:
            if in_section == 'PLAY':
                if line_stripped:
                    current_play_lines.append(line_stripped)
            elif in_section == 'AUCTION':
                if line_stripped:
                    current_auction_lines.append(line_stripped)
                    
    if current_tags and ('Deal' in current_tags or 'Contract' in current_tags):
        games.append(PBNGame(current_tags, current_play_lines, current_auction_lines))
        
    return games
