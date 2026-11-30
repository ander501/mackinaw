"""
dataset_generator.py - Preprocesses PBN Bridge Files into Neural Network Training Tensors.

Usage:
    python dataset_generator.py --input sample_data.pbn --output dataset.npz
    python dataset_generator.py --input_dir ./pbn_archive --output dataset.npz
"""

import os
import sys
import argparse
import glob
from typing import List, Dict, Tuple, Optional, Any
import numpy as np

from pbn_parser import read_pbn_games, PBNGame, SEATS, next_seat, partner_seat
from state_encoder import (
    card_to_idx,
    compute_legal_mask,
    determine_trick_winner,
    encode_state,
    get_partnership
)

def process_game(game: PBNGame) -> Optional[Tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """
    Simulates the play of a single PBN game and extracts (states, masks, actions).
    Returns (states, masks, actions) or None if incomplete/invalid.
    """
    deal = game.get_deal()
    if not deal or len(deal) != 4:
        return None
        
    for s in SEATS:
        if s not in deal or len(deal[s]) != 13:
            return None
            
    contract = game.contract
    if contract.get('passed_out') or not contract.get('suit') or not game.declarer:
        return None
        
    contract['declarer'] = game.declarer
    trump_suit = contract['suit']
    declarer = game.declarer
    dummy_seat = game.dummy
    vulnerability = game.vulnerable
    
    play_seq = game.get_play_sequence()
    if not play_seq or not play_seq.get('tricks'):
        return None
        
    tricks = play_seq['tricks']
    if len(tricks) < 1:
        return None
        
    # Copy hands so we can simulate card removal
    current_hands = {s: [dict(c) for c in deal[s]] for s in SEATS}
    
    game_states = []
    game_masks = []
    game_actions = []
    
    past_cards = []
    ns_tricks_won = 0
    ew_tricks_won = 0
    
    for trick_idx, trick in enumerate(tricks):
        if len(trick) != 4:
            break
            
        current_trick_plays = []
        led_suit = None
        
        for play_idx, play in enumerate(trick):
            seat = play['seat']
            target_card = play['card']
            
            # Find the card in the seat's current hand
            hand = current_hands[seat]
            card_match_idx = None
            for idx, c in enumerate(hand):
                if c['suit'] == target_card['suit'] and c['rank'] == target_card['rank']:
                    card_match_idx = idx
                    break
                    
            if card_match_idx is None:
                # Discrepancy between deal and played card
                return None
                
            actual_card = hand[card_match_idx]
            card_action = card_to_idx(actual_card)
            
            # 1. Compute legal mask
            mask = compute_legal_mask(hand, led_suit)
            if mask[card_action] < 0.5:
                # Illegal play detected in source data (e.g. revoke)
                return None
                
            # 2. Encode state representation
            dummy_cards = current_hands[dummy_seat] if dummy_seat else []
            state_vec = encode_state(
                player_seat=seat,
                player_hand=hand,
                dummy_seat=dummy_seat,
                dummy_hand=dummy_cards,
                current_trick=current_trick_plays,
                past_cards=past_cards,
                contract=contract,
                vulnerability=vulnerability,
                ns_tricks_won=ns_tricks_won,
                ew_tricks_won=ew_tricks_won,
                trick_index=trick_idx
            )
            
            game_states.append(state_vec)
            game_masks.append(mask)
            game_actions.append(card_action)
            
            # Update state for next play
            if play_idx == 0:
                led_suit = actual_card['suit']
                
            current_trick_plays.append({'seat': seat, 'card': actual_card})
            del hand[card_match_idx]
            
        # Determine trick winner
        winner = determine_trick_winner(current_trick_plays, trump_suit)
        if get_partnership(winner) == 'NS':
            ns_tricks_won += 1
        else:
            ew_tricks_won += 1
            
        for p in current_trick_plays:
            past_cards.append(p['card'])
            
    if not game_states:
        return None
        
    return (
        np.array(game_states, dtype=np.float32),
        np.array(game_masks, dtype=np.float32),
        np.array(game_actions, dtype=np.int64)
    )

def extract_from_pbn_files(file_paths: List[str], max_games: Optional[int] = None) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    all_states = []
    all_masks = []
    all_actions = []
    
    total_games_seen = 0
    valid_games_count = 0
    
    for path in file_paths:
        if not os.path.exists(path):
            print(f"[Warn] File not found: {path}")
            continue
            
        try:
            with open(path, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read()
        except Exception as e:
            print(f"[Error] Failed to read {path}: {e}")
            continue
            
        games = read_pbn_games(content)
        for g in games:
            total_games_seen += 1
            res = process_game(g)
            if res is not None:
                states, masks, actions = res
                all_states.append(states)
                all_masks.append(masks)
                all_actions.append(actions)
                valid_games_count += 1
                
            if max_games and valid_games_count >= max_games:
                break
                
        if max_games and valid_games_count >= max_games:
            break
            
    print(f"Processed {total_games_seen} games across {len(file_paths)} files.")
    print(f"Successfully extracted {valid_games_count} games.")
    
    if not all_states:
        return np.empty((0, 335), dtype=np.float32), np.empty((0, 52), dtype=np.float32), np.empty((0,), dtype=np.int64)
        
    merged_states = np.concatenate(all_states, axis=0)
    merged_masks = np.concatenate(all_masks, axis=0)
    merged_actions = np.concatenate(all_actions, axis=0)
    
    print(f"Total decision steps extracted: {len(merged_actions)}")
    return merged_states, merged_masks, merged_actions

def main():
    parser = argparse.ArgumentParser(description="Generate training tensors from PBN files")
    parser.add_argument("--input", "-i", type=str, help="Path to single PBN file")
    parser.add_argument("--input_dir", "-d", type=str, help="Directory containing PBN files")
    parser.add_argument("--output", "-o", type=str, default="bridge_dataset.npz", help="Output .npz file path")
    parser.add_argument("--max_games", "-m", type=int, default=None, help="Maximum number of games to extract")
    args = parser.parse_args()
    
    file_list = []
    if args.input:
        file_list.append(args.input)
    if args.input_dir:
        pattern = os.path.join(args.input_dir, "**", "*.pbn")
        file_list.extend(glob.glob(pattern, recursive=True))
        
    if not file_list:
        print("Please provide an --input file or --input_dir containing .pbn files.")
        sys.exit(1)
        
    states, masks, actions = extract_from_pbn_files(file_list, max_games=args.max_games)
    
    if len(actions) == 0:
        print("No valid training samples extracted.")
        sys.exit(1)
        
    print(f"Saving dataset to {args.output}...")
    np.savez_compressed(args.output, states=states, masks=masks, actions=actions)
    file_size_mb = os.path.getsize(args.output) / (1024 * 1024)
    print(f"Done! Dataset saved successfully ({file_size_mb:.2f} MB).")

if __name__ == "__main__":
    main()
