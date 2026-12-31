"""SAYC bidding system implementation."""

from typing import List, Optional, Tuple

from bidding_system import BiddingSystem
from bridge_types import Auction, Bid, Hand

SUITS = ["C", "D", "H", "S"]
SUIT_RANK = {"C": 1, "D": 2, "H": 3, "S": 4, "NT": 5}
TURN_ORDER = ["N", "E", "S", "W"]


class SAYCBiddingSystem(BiddingSystem):
    """SAYC bidding system with configurable conventions."""

    def _is_balanced(self, hand: Hand) -> bool:
        """Check if hand is balanced (4-3-3-3, 4-4-3-2, or 5-3-3-2)."""
        lengths = sorted(hand.lengths.values(), reverse=True)
        return lengths in ([4, 3, 3, 3], [4, 4, 3, 2], [5, 3, 3, 2])

    def _is_pass_token(self, token: Optional[str]) -> bool:
        """Normalize pass tokens: treat None or string 'PASS' (case-insensitive) as a pass."""
        return token is None or (isinstance(token, str) and token.upper() in ("PASS", "P"))

    def _is_contract_token(self, token: Optional[str]) -> bool:
        """Check whether token represents a contract bid like '1S', '2NT', '4C'."""
        if not token or not isinstance(token, str):
            return False
        if len(token) < 2 or not token[0].isdigit():
            return False
        level = int(token[0])
        suit = token[1:]
        return 1 <= level <= 7 and suit in SUIT_RANK

    def _bid_value(self, token: Optional[str]) -> int:
        """Numeric ordering for contract bids (higher = strictly stronger bid)."""
        if not self._is_contract_token(token):
            return 0
        level = int(token[0])
        suit = token[1:]
        return (level - 1) * 5 + SUIT_RANK[suit]

    def _is_legal_bid(self, bid: Optional[Bid], auction: Auction) -> bool:
        """Ensure a proposed bid is legal in the current auction."""
        if bid is None:
            return False
        if getattr(bid, "is_double", False) or getattr(bid, "is_redouble", False):
            return True
        if self._is_pass_token(bid.token):
            return True
        if not self._is_contract_token(bid.token):
            return False
        last = auction.last_contract()
        if not last:
            return True
        return self._bid_value(bid.token) > self._bid_value(last)

    def _safe_bid(self, bid: Optional[Bid], auction: Auction) -> Bid:
        """Return bid if legal, otherwise Pass."""
        if bid and self._is_legal_bid(bid, auction):
            return bid
        return Bid(None)

    def _bid_with_conv(self, token: Optional[str], convention: Optional[str] = None) -> Bid:
        bid = Bid(token)
        if convention:
            bid.convention_used = convention
        return bid

    def _has_seat_info(self, auction: Auction) -> bool:
        return bool(auction.our_seat and (auction.dealer or any(b.seat for b in auction.bids)))

    def _seat_side(self, seat: Optional[str], our_seat: Optional[str]) -> Optional[str]:
        if not seat or not our_seat:
            return None
        return "we" if (seat in ("N", "S")) == (our_seat in ("N", "S")) else "they"

    def _effective_bid_seat(self, auction: Auction, index: int) -> Optional[str]:
        b = auction.bids[index]
        if b.seat:
            return b.seat
        if auction.dealer and auction.dealer in TURN_ORDER:
            start = TURN_ORDER.index(auction.dealer)
            return TURN_ORDER[(start + index) % 4]
        return None

    def _partner_seat(self, auction: Auction) -> Optional[str]:
        if not auction.our_seat or auction.our_seat not in TURN_ORDER:
            return None
        return TURN_ORDER[(TURN_ORDER.index(auction.our_seat) + 2) % 4]

    def _count_aces(self, hand: Hand) -> int:
        return sum(
            1
            for suit in SUITS
            for card in hand.suit_buckets.get(suit, [])
            if card.rank == "A"
        )

    def _get_opening_bid(self, hand: Hand) -> Optional[Bid]:
        """Get appropriate opening bid according to SAYC guidelines."""
        if hand.hcp >= 22:
            return Bid("2C")

        # 2NT opening (20-21 HCP, balanced)
        if self._is_balanced(hand) and 20 <= hand.hcp <= 21:
            return Bid("2NT")

        # 1NT opening (15-17 HCP, balanced)
        if self._is_balanced(hand) and 15 <= hand.hcp <= 17:
            return Bid("1NT")

        # Find longest suits
        suits = sorted(SUITS, key=lambda s: (-hand.lengths[s], s))

        # One-level openings (Rule of 20 or 12+ balanced)
        two_longest = hand.lengths[suits[0]] + hand.lengths[suits[1]]
        total_points = hand.hcp + two_longest
        if total_points >= 20 or (hand.hcp >= 12 and self._is_balanced(hand)):
            # 5+ card major
            if any(hand.lengths[suit] >= 5 for suit in ["H", "S"]):
                return (
                    Bid("1S") if hand.lengths["S"] >= hand.lengths["H"] else Bid("1H")
                )

            # 4-card major preference
            if hand.lengths["S"] == 4:
                return Bid("1S")
            if hand.lengths["H"] == 4:
                return Bid("1H")

            # Better minor
            if hand.lengths["D"] > hand.lengths["C"]:
                return Bid("1D")
            return Bid("1C")

        # Preemptive weak two openings (2H / 2S)
        if self.conventions.is_enabled("weak_two", "preempts"):
            for suit in ["H", "S"]:
                if hand.lengths[suit] == 6:
                    hcp_adj, _ = self.conventions.adjust_for_vulnerability(
                        "weak_two", self.vulnerability
                    )
                    min_hcp = 6 + hcp_adj
                    max_hcp = 10 + hcp_adj
                    if min_hcp <= hand.hcp <= max_hcp:
                        return Bid(f"2{suit}")

        return None

    def _get_partner_and_my_bids(self, auction: Auction) -> Tuple[List[Bid], List[Bid], List[Bid]]:
        """Return (partner_bids, my_bids, opp_bids) using seat info when available, else parity."""
        partner_bids: List[Bid] = []
        my_bids: List[Bid] = []
        opp_bids: List[Bid] = []

        if self._has_seat_info(auction):
            partner = self._partner_seat(auction)
            for idx, b in enumerate(auction.bids):
                seat = self._effective_bid_seat(auction, idx)
                if seat == partner:
                    partner_bids.append(b)
                elif seat == auction.our_seat:
                    my_bids.append(b)
                else:
                    opp_bids.append(b)
            return partner_bids, my_bids, opp_bids

        # Fallback for unit tests without dealer/seat metadata:
        # Assume alternating turns ending right before our turn:
        # -bids[-1] = opp, -bids[-2] = partner, -bids[-3] = opp, -bids[-4] = me ...
        n = len(auction.bids)
        for idx, b in enumerate(auction.bids):
            offset = n - idx
            if offset % 4 == 2:
                partner_bids.append(b)
            elif offset % 4 == 0:
                my_bids.append(b)
            else:
                opp_bids.append(b)
        return partner_bids, my_bids, opp_bids

    def _last_contract_bid_from(self, bids: List[Bid]) -> Optional[Bid]:
        for b in reversed(bids):
            if b.token and not b.is_double and not b.is_redouble and self._is_contract_token(b.token):
                return b
        return None

    def _handle_ace_asking(self, auction: Auction, hand: Hand) -> Optional[Bid]:
        """Respond to partner's ace-asking bid (RKCB / Blackwood / Gerber)."""
        if not auction.bids:
            return None

        partner_bids, _, opp_bids = self._get_partner_and_my_bids(auction)
        last_partner_bid = partner_bids[-1] if partner_bids else None
        if not last_partner_bid or not last_partner_bid.token:
            return None

        # Only respond if partner's most recent bid IS the asking bid and opponents didn't overcall it
        ask_token = last_partner_bid.token
        if ask_token not in ("4NT", "4C"):
            return None

        # Confirm no higher contract bid was placed after partner's asking bid
        ask_idx = next(
            (i for i in range(len(auction.bids) - 1, -1, -1) if auction.bids[i] is last_partner_bid),
            None,
        )
        if ask_idx is not None:
            for after_bid in auction.bids[ask_idx + 1:]:
                if after_bid.token and not after_bid.is_double and not after_bid.is_redouble:
                    return None

        is_asking, convention = self.conventions.is_ace_asking_bid(auction, last_partner_bid)
        if not is_asking:
            return None

        response = self.conventions.get_ace_asking_response(convention, hand)
        if not response:
            return None

        label = (
            "Gerber Response"
            if convention == "gerber"
            else "RKCB 1430 Response"
            if convention == "blackwood_rkcb"
            else "Blackwood Response"
        )
        return self._bid_with_conv(response, label)

    def _handle_slam_followup(self, auction: Auction, hand: Hand) -> Optional[Bid]:
        """Place the contract (5x / 6x / 7x) after partner answers our 4NT or 4C ask."""
        partner_bids, my_bids, _ = self._get_partner_and_my_bids(auction)
        my_last = self._last_contract_bid_from(my_bids)
        partner_last = self._last_contract_bid_from(partner_bids)
        if not my_last or not partner_last:
            return None

        # Ensure my_last came immediately before partner_last in our partnership turn sequence
        my_idx = next((i for i in range(len(auction.bids) - 1, -1, -1) if auction.bids[i] is my_last), -1)
        p_idx = next((i for i in range(len(auction.bids) - 1, -1, -1) if auction.bids[i] is partner_last), -1)
        if p_idx <= my_idx:
            return None

        # 1) Follow-up to our 4NT Blackwood / RKCB
        if my_last.token == "4NT" and partner_last.token in ("5C", "5D", "5H", "5S", "5NT"):
            prior_auction = Auction(bids=auction.bids[:my_idx], dealer=auction.dealer, our_seat=auction.our_seat)
            trump_suit = self.conventions._find_trump_suit(prior_auction)
            if not trump_suit:
                # Fall back to the last suit bid by our side before 4NT
                for b in reversed(prior_auction.bids):
                    if b.token and b.token[-1] in SUITS:
                        trump_suit = b.token[-1]
                        break
            if not trump_suit:
                return None

            is_rkcb = self.conventions.get_convention_setting("blackwood", "variant", "ace_asking") == "rkcb"
            responses = self.conventions.get_convention_setting("blackwood", "responses", "ace_asking") or "1430"

            if is_rkcb:
                our_kc, our_q = self.conventions._count_rkcb_keycards(hand, trump_suit)
                ans = partner_last.token
                has_q = our_q

                if ans == "5NT":
                    partner_kc = 5
                elif ans == "5S":
                    partner_kc = 2
                    has_q = True
                elif ans == "5H":
                    partner_kc = 2
                elif (responses == "1430" and ans == "5C") or (responses != "1430" and ans == "5D"):
                    # 1 or 4 keycards
                    partner_kc = 1 if our_kc >= 2 else 1
                else:
                    # 0 or 3 keycards
                    partner_kc = 0 if our_kc >= 3 else 3

                total_kc = our_kc + partner_kc
                if total_kc >= 5 and has_q and hand.hcp >= 18:
                    return self._bid_with_conv(f"7{trump_suit}", "Grand Slam")
                if total_kc >= 4:
                    return self._bid_with_conv(f"6{trump_suit}", "Small Slam")
                signoff = Bid(f"5{trump_suit}")
                return signoff if self._is_legal_bid(signoff, auction) else Bid(None)
            else:
                our_aces = self._count_aces(hand)
                ace_map = {"5C": 0, "5D": 1, "5H": 2, "5S": 3}
                total_aces = our_aces + ace_map.get(partner_last.token, 0)
                if total_aces >= 4 and hand.hcp >= 20:
                    return self._bid_with_conv(f"7{trump_suit}", "Grand Slam")
                if total_aces >= 3:
                    return self._bid_with_conv(f"6{trump_suit}", "Small Slam")
                signoff = Bid(f"5{trump_suit}")
                return signoff if self._is_legal_bid(signoff, auction) else Bid(None)

        # 2) Follow-up to our 4C Gerber over NT
        if my_last.token == "4C" and partner_last.token in ("4D", "4H", "4S", "4NT"):
            our_aces = self._count_aces(hand)
            ace_map = {"4D": 0, "4H": 1, "4S": 2, "4NT": 3}
            total_aces = our_aces + ace_map.get(partner_last.token, 0)
            if total_aces >= 4 and hand.hcp >= 19:
                return self._bid_with_conv("7NT", "Grand Slam")
            if total_aces >= 3:
                return self._bid_with_conv("6NT", "Small Slam")
            signoff = Bid("4NT") if self._is_legal_bid(Bid("4NT"), auction) else Bid(None)
            return signoff

        return None

    def _handle_1nt_response(self, hand: Hand) -> Optional[Bid]:
        """Handle responses to partner's 1NT opening (15-17 HCP balanced)."""
        # Jacoby Transfers apply at any point count with a 5+ card major
        if self.conventions.is_enabled("jacoby_transfers", "notrump_responses"):
            if hand.lengths["H"] >= 5 and hand.lengths["H"] >= hand.lengths["S"]:
                return self._bid_with_conv("2D", "Jacoby Transfer (Hearts)")
            if hand.lengths["S"] >= 5:
                return self._bid_with_conv("2H", "Jacoby Transfer (Spades)")

        # Stayman with 8+ HCP and a 4-card major
        if (
            hand.hcp >= 8
            and self.conventions.is_enabled("stayman", "notrump_responses")
            and (hand.lengths["H"] == 4 or hand.lengths["S"] == 4)
        ):
            return self._bid_with_conv("2C", "Stayman")

        # Natural NT raises / slam probes
        if hand.hcp >= 18:
            return self._bid_with_conv("6NT", "Direct Slam")
        if hand.hcp >= 16:
            return self._bid_with_conv("4NT", "Quantitative 4NT")
        if hand.hcp >= 10:
            return Bid("3NT")
        if hand.hcp >= 8:
            return Bid("2NT")

        return None

    def _handle_2nt_response(self, hand: Hand) -> Optional[Bid]:
        """Handle responses to partner's 2NT opening (20-21 HCP balanced)."""
        if self.conventions.is_enabled("jacoby_transfers", "notrump_responses"):
            if hand.lengths["H"] >= 5 and hand.lengths["H"] >= hand.lengths["S"]:
                return self._bid_with_conv("3D", "Jacoby Transfer (Hearts)")
            if hand.lengths["S"] >= 5:
                return self._bid_with_conv("3H", "Jacoby Transfer (Spades)")

        if (
            hand.hcp >= 4
            and self.conventions.is_enabled("stayman", "notrump_responses")
            and (hand.lengths["H"] == 4 or hand.lengths["S"] == 4)
        ):
            return self._bid_with_conv("3C", "Stayman")

        if hand.hcp >= 13:
            return self._bid_with_conv("6NT", "Small Slam")
        if hand.hcp >= 11:
            return self._bid_with_conv("4NT", "Quantitative 4NT")
        if hand.hcp >= 4:
            return Bid("3NT")

        return None

    def _handle_2c_response(self, hand: Hand) -> Optional[Bid]:
        """Handle responses to partner's strong artificial 2C opening (22+ HCP)."""
        if hand.hcp >= 8:
            for suit in ["H", "S"]:
                if hand.lengths[suit] >= 5:
                    return Bid(f"2{suit}")
            if self._is_balanced(hand):
                return Bid("2NT")
            for suit in ["C", "D"]:
                if hand.lengths[suit] >= 5:
                    return Bid(f"3{suit}")
        return self._bid_with_conv("2D", "2C Waiting")

    def _handle_partnership_rebid(self, auction: Auction, hand: Hand) -> Optional[Bid]:
        """Handle opener rebids and responder continuations after partner's non-pass bid."""
        partner_bids, my_bids, _ = self._get_partner_and_my_bids(auction)
        my_contracts = [b for b in my_bids if b.token and self._is_contract_token(b.token)]
        partner_contracts = [b for b in partner_bids if b.token and self._is_contract_token(b.token)]
        if not partner_contracts:
            return None

        my_first = my_contracts[0].token if my_contracts else None
        p_last = partner_contracts[-1].token
        p_first = partner_contracts[0].token
        total_points = hand.hcp + hand.distribution_points

        # --- OPENER REBIDS (I opened, partner responded) ---
        if len(my_contracts) == 1 and len(partner_contracts) == 1:
            # After our 1NT opening
            if my_first == "1NT":
                if p_last == "2C" and self.conventions.is_enabled("stayman", "notrump_responses"):
                    if hand.lengths["H"] >= 4:
                        return Bid("2H")
                    if hand.lengths["S"] >= 4:
                        return Bid("2S")
                    return Bid("2D")
                if p_last == "2D" and self.conventions.is_enabled("jacoby_transfers", "notrump_responses"):
                    if hand.lengths["H"] >= 4 and hand.hcp >= 17:
                        return self._bid_with_conv("3H", "Super-accept (Hearts)")
                    return self._bid_with_conv("2H", "Transfer Complete")
                if p_last == "2H" and self.conventions.is_enabled("jacoby_transfers", "notrump_responses"):
                    if hand.lengths["S"] >= 4 and hand.hcp >= 17:
                        return self._bid_with_conv("3S", "Super-accept (Spades)")
                    return self._bid_with_conv("2S", "Transfer Complete")
                if p_last == "2NT":
                    return Bid("3NT") if hand.hcp >= 16 else Bid(None)
                if p_last == "4NT":
                    return self._bid_with_conv("6NT", "Accept Quantitative 4NT") if hand.hcp >= 16 else Bid(None)
                if p_last == "3NT":
                    return Bid(None)

            # After our 2NT opening
            if my_first == "2NT":
                if p_last == "3C" and self.conventions.is_enabled("stayman", "notrump_responses"):
                    if hand.lengths["H"] >= 4:
                        return Bid("3H")
                    if hand.lengths["S"] >= 4:
                        return Bid("3S")
                    return Bid("3D")
                if p_last == "3D" and self.conventions.is_enabled("jacoby_transfers", "notrump_responses"):
                    return self._bid_with_conv("3H", "Transfer Complete")
                if p_last == "3H" and self.conventions.is_enabled("jacoby_transfers", "notrump_responses"):
                    return self._bid_with_conv("3S", "Transfer Complete")
                if p_last == "4NT":
                    return self._bid_with_conv("6NT", "Accept Quantitative 4NT") if hand.hcp >= 21 else Bid(None)

            # After our strong 2C opening
            if my_first == "2C":
                if p_last == "2D":
                    if self._is_balanced(hand):
                        if hand.hcp >= 25:
                            return Bid("3NT")
                        return Bid("2NT")
                    for suit in ["S", "H"]:
                        if hand.lengths[suit] >= 5:
                            return Bid(f"2{suit}")
                    for suit in ["D", "C"]:
                        if hand.lengths[suit] >= 5:
                            return Bid(f"3{suit}")
                    return Bid("2NT")
                if p_last == "2NT":
                    return Bid("3NT") if hand.hcp < 25 else self._bid_with_conv("6NT", "Small Slam")
                if p_last[0] in ("2", "3") and p_last[1] in SUITS:
                    p_suit = p_last[1]
                    if hand.lengths[p_suit] >= 3:
                        return self._bid_with_conv("4NT", "RKCB 1430") if hand.hcp >= 24 else Bid(f"4{p_suit}")
                    return Bid("3NT") if self._is_balanced(hand) else Bid(None)

            # After our 1-level suit opening (1C / 1D / 1H / 1S)
            if my_first and my_first[0] == "1" and my_first[1] in SUITS:
                my_suit = my_first[1]

                # Partner bid Jacoby 2NT over our 1H / 1S (game-forcing, 4+ support, 13+ HCP)
                if (
                    p_last == "2NT"
                    and my_suit in ("H", "S")
                    and self.conventions.is_enabled("jacoby_2nt", "responses")
                ):
                    for side in SUITS:
                        if side != my_suit and hand.lengths[side] <= 1:
                            return self._bid_with_conv(f"3{side}", "Jacoby 2NT Shortness")
                    if hand.hcp >= 18:
                        return self._bid_with_conv("4NT", "RKCB 1430")
                    if hand.hcp >= 15:
                        return Bid(f"3{my_suit}")
                    return Bid(f"4{my_suit}")

                # Partner made a single raise (2X) or limit raise (3X) of our suit
                if len(p_last) == 2 and p_last[1] == my_suit:
                    p_level = int(p_last[0])
                    if p_level == 2:
                        if my_suit in ("H", "S"):
                            if total_points >= 20:
                                return self._bid_with_conv("4NT", "RKCB 1430")
                            if total_points >= 19:
                                return Bid(f"4{my_suit}")
                            if total_points >= 16:
                                return Bid(f"3{my_suit}")
                            return Bid(None)
                        else:
                            if total_points >= 20:
                                return self._bid_with_conv("4NT", "RKCB 1430")
                            if total_points >= 18:
                                return Bid("3NT")
                            if total_points >= 15:
                                return Bid(f"3{my_suit}")
                            return Bid(None)
                    if p_level == 3:
                        if my_suit in ("H", "S"):
                            if total_points >= 19:
                                return self._bid_with_conv("4NT", "RKCB 1430")
                            if total_points >= 14:
                                return Bid(f"4{my_suit}")
                            return Bid(None)
                        else:
                            if total_points >= 19:
                                return self._bid_with_conv("4NT", "RKCB 1430")
                            if total_points >= 14 and self._is_balanced(hand):
                                return Bid("3NT")
                            if total_points >= 15:
                                return Bid(f"5{my_suit}")
                            return Bid(None)

                # Partner responded 1NT
                if p_last == "1NT":
                    if hand.hcp >= 18:
                        return Bid("3NT") if self._is_balanced(hand) else Bid(f"3{my_suit}")
                    if hand.hcp >= 15:
                        return Bid("2NT") if self._is_balanced(hand) else Bid(f"2{my_suit}")
                    if hand.lengths[my_suit] >= 6:
                        return Bid(f"2{my_suit}")
                    return Bid(None)

                # Partner responded a new suit at 1-level or 2-level
                if len(p_last) == 2 and p_last[1] in SUITS and p_last[1] != my_suit:
                    p_suit = p_last[1]
                    p_level = int(p_last[0])
                    if hand.lengths[p_suit] >= 4:
                        if total_points >= 19:
                            return self._bid_with_conv("4NT", "RKCB 1430")
                        if total_points >= 16:
                            return Bid(f"{p_level + 2}{p_suit}")
                        return Bid(f"{p_level + 1}{p_suit}")
                    if self._is_balanced(hand):
                        if hand.hcp >= 18:
                            return Bid("2NT")
                        if p_level == 1 and hand.hcp <= 14:
                            return Bid("1NT")
                        if p_level == 2:
                            return Bid("2NT") if hand.hcp <= 14 else Bid("3NT")
                    if hand.lengths[my_suit] >= 6:
                        lvl = 3 if hand.hcp >= 16 else 2
                        return Bid(f"{lvl}{my_suit}")
                    if p_level == 2:
                        return Bid("2NT")
                    return Bid(f"2{my_suit}") if hand.lengths[my_suit] >= 5 else Bid("1NT")

        # --- RESPONDER CONTINUATIONS (Partner opened 1NT / 2NT / 1M, I responded, partner rebid) ---
        if len(my_contracts) == 1 and len(partner_contracts) == 2:
            # Partner opened 1NT and replied to our Stayman / Jacoby Transfer
            if p_first == "1NT":
                # Jacoby Transfer completion
                if (my_first == "2D" and p_last in ("2H", "3H")) or (my_first == "2H" and p_last in ("2S", "3S")):
                    target = "H" if my_first == "2D" else "S"
                    super_accepted = p_last.startswith("3")
                    if hand.hcp >= 16 or (super_accepted and hand.hcp >= 14):
                        return self._bid_with_conv("4NT", "RKCB 1430")
                    if hand.lengths[target] >= 6:
                        if hand.hcp >= 10 or super_accepted:
                            return Bid(f"4{target}")
                        if hand.hcp >= 8:
                            return Bid(f"3{target}")
                        return Bid(None)
                    if hand.hcp >= 10 or super_accepted:
                        return Bid(f"4{target}") if super_accepted else Bid("3NT")
                    if hand.hcp >= 8:
                        return Bid("2NT")
                    return Bid(None)

                # Stayman reply
                if my_first == "2C" and p_last in ("2D", "2H", "2S"):
                    if p_last in ("2H", "2S"):
                        major = p_last[1]
                        if hand.lengths[major] >= 4:
                            if hand.hcp >= 16:
                                return self._bid_with_conv("4NT", "RKCB 1430")
                            if hand.hcp >= 10:
                                return Bid(f"4{major}")
                            if hand.hcp >= 8:
                                return Bid(f"3{major}")
                            return Bid(None)
                    if hand.hcp >= 18:
                        return self._bid_with_conv("6NT", "Small Slam")
                    if hand.hcp >= 16:
                        return self._bid_with_conv("4NT", "Quantitative 4NT")
                    if hand.hcp >= 10:
                        return Bid("3NT")
                    if hand.hcp >= 8:
                        return Bid("2NT")
                    return Bid(None)

            # Partner opened 1H/1S, we bid Jacoby 2NT, partner showed shortness / 3M / 4M
            if p_first in ("1H", "1S") and my_first == "2NT":
                major = p_first[1]
                if p_last == f"4{major}":
                    if hand.hcp >= 17:
                        return self._bid_with_conv("4NT", "RKCB 1430")
                    return Bid(None)
                if p_last == f"3{major}" or (len(p_last) == 2 and p_last[0] == "3" and p_last[1] in SUITS):
                    if hand.hcp >= 14:
                        return self._bid_with_conv("4NT", "RKCB 1430")
                    return Bid(f"4{major}")

            # Partner opened 1H/1S, we raised to 2M, partner invited 3M
            if p_first in ("1H", "1S") and my_first == f"2{p_first[1]}" and p_last == f"3{p_first[1]}":
                if total_points >= 8:
                    return Bid(f"4{p_first[1]}")
                return Bid(None)

        return None

    def _get_response_to_suit(self, opening: str, hand: Hand) -> Optional[Bid]:
        """Generate response to partner's suit opening."""
        if not opening or len(opening) < 2:
            return None

        opener_suit = opening[1]
        if opener_suit not in SUITS:
            return None

        total_points = hand.hcp + hand.distribution_points

        # Not enough points to respond
        if total_points < 6:
            return None

        # Support partner's major (1H / 1S)
        if opener_suit in ["H", "S"] and opening[0] == "1":
            support_length = hand.lengths[opener_suit]

            # Passed-hand Drury convention
            if (
                len(self.current_auction.bids) >= 2
                and self._is_pass_token(self.current_auction.bids[0].token)
                and support_length >= 3
                and hand.hcp >= 10
                and self.conventions.config.get("general", {}).get("passed_hand_variations", True)
            ):
                return self._bid_with_conv("2C", "Drury")

            # 4+ card support for partner's major
            if support_length >= 4:
                if self.conventions.is_enabled("jacoby_2nt", "responses") and hand.hcp >= 13:
                    return self._bid_with_conv("2NT", "Jacoby 2NT")
                if total_points >= 10:
                    return Bid(f"3{opener_suit}")
                if total_points >= 6:
                    return Bid(f"2{opener_suit}")

            # 3-card support for partner's major
            if support_length == 3 and not self._is_balanced(hand):
                if total_points >= 10:
                    return Bid(f"3{opener_suit}")
                if total_points >= 6:
                    return Bid(f"2{opener_suit}")

            # New suit responses over 1H / 1S
            if opener_suit == "H" and hand.lengths["S"] >= 4 and hand.hcp >= 6:
                return Bid("1S")
            if hand.hcp >= 10:
                for suit in ["D", "C", "H"]:
                    if suit != opener_suit and hand.lengths[suit] >= 5:
                        if SUIT_RANK[suit] > SUIT_RANK[opener_suit]:
                            return Bid(f"1{suit}")
                        if hand.hcp >= 12:
                            return Bid(f"2{suit}")

            # 3-card support balanced or no better bid -> raise / NT
            if support_length == 3:
                if total_points >= 13:
                    return Bid("2NT") if self._is_balanced(hand) else Bid(f"3{opener_suit}")
                if total_points >= 10:
                    return Bid(f"3{opener_suit}")
                return Bid(f"2{opener_suit}")

            if self._is_balanced(hand):
                if hand.hcp >= 13:
                    return Bid("2NT")
                if hand.hcp >= 6:
                    return Bid("1NT")
            elif hand.hcp >= 6:
                return Bid("1NT")

        # Responding to partner's minor (1C / 1D)
        if opener_suit in ["C", "D"] and opening[0] == "1":
            # Prefer 4+ card major at the 1-level (6+ HCP)
            if hand.hcp >= 6:
                if hand.lengths["H"] >= 4 and hand.lengths["H"] >= hand.lengths["S"]:
                    return Bid("1H")
                if hand.lengths["S"] >= 4:
                    return Bid("1S")
                if opener_suit == "C" and hand.lengths["D"] >= 4:
                    return Bid("1D")

            # Balanced NT responses with no 4-card major
            if self._is_balanced(hand):
                if hand.hcp >= 16:
                    return self._bid_with_conv("4NT", "Quantitative 4NT")
                if hand.hcp >= 13:
                    return Bid("3NT")
                if hand.hcp >= 11:
                    return Bid("2NT")
                if hand.hcp >= 6:
                    return Bid("1NT")

            # Minor suit raises (4+ support, no major)
            if hand.lengths[opener_suit] >= 4:
                if total_points >= 13:
                    return Bid("3NT") if self._is_balanced(hand) else Bid(f"3{opener_suit}")
                if total_points >= 10:
                    return Bid(f"3{opener_suit}")
                return Bid(f"2{opener_suit}")

            if hand.hcp >= 6:
                return Bid("1NT")

        return None

    def _handle_support_double(self, auction: Auction, hand: Hand) -> Optional[Bid]:
        """Handle support doubles in competition."""
        if (
            len(auction.bids) == 3
            and auction.bids[0].token
            and auction.bids[0].token[0] == "1"
            and auction.bids[1].token
            and auction.bids[1].token[0] in ["1", "2"]
            and auction.bids[2].token
            and auction.bids[2].token[0] == "1"
            and (
                self.conventions.is_enabled("support_doubles", "competitive")
                or self.conventions.is_enabled("support_doubles", "competitive_bidding")
            )
            and hand.hcp >= 10
        ):
            their_suit = auction.bids[1].token[1:]
            partner_suit = auction.bids[2].token[1:]
            opener_suit = auction.bids[0].token[1:]

            if (
                partner_suit in SUITS
                and partner_suit != opener_suit
                and hand.lengths.get(partner_suit, 0) == 3
                and their_suit != partner_suit
            ):
                max_level = (
                    self.conventions.get_convention_setting(
                        "support_doubles", "thru", "competitive"
                    )
                    or "2S"
                )
                their_level = int(auction.bids[1].token[0])
                max_lvl = int(str(max_level)[0]) if str(max_level)[0].isdigit() else 2
                if their_level <= max_lvl:
                    bid = Bid(None, is_double=True)
                    bid.convention_used = "Support Double"
                    return bid
        return None

    def _handle_interference(self, auction: Auction, hand: Hand) -> Optional[Bid]:
        """Handle opponent's interference according to SAYC guidelines."""
        if not auction.bids:
            return None

        last_bid = auction.bids[-1]
        b0_token = auction.bids[0].token if len(auction.bids) >= 1 else None
        b1_token = auction.bids[1].token if len(auction.bids) >= 2 else None
        b2_token = auction.bids[2].token if len(auction.bids) >= 3 else None

        # Handle support doubles first for sequences with a response
        if len(auction.bids) == 3:
            support_bid = self._handle_support_double(auction, hand)
            if support_bid:
                return support_bid

        # Check for cue bid raises after our opening and opponent overcall
        if (
            len(auction.bids) == 2
            and b0_token
            and b0_token[0] == "1"
            and b0_token[1:] in SUITS
            and b1_token
            and b1_token[0] in ["1", "2"]
            and b1_token[1:] in SUITS
        ):
            our_suit = b0_token[1:]
            their_suit = b1_token[1:]
            if self.conventions.is_enabled("cue_bid_raises", "competitive"):
                if hand.lengths.get(our_suit, 0) >= 4 and hand.hcp >= 10:
                    their_level = int(b1_token[0])
                    bid = Bid(f"{their_level + 1}{their_suit}")
                    bid.convention_used = "Cue Bid Raise"
                    return bid

        # Handle reopening doubles in balancing seat
        if (
            len(auction.bids) >= 3
            and b0_token
            and b0_token[0] in ["1", "2", "3"]
            and b0_token[1:] in SUITS
            and all(self._is_pass_token(b.token) for b in auction.bids[-2:])
            and self.conventions.is_enabled("reopening_doubles", "competitive")
            and hand.hcp >= 8
        ):
            their_suit = b0_token[1:]
            unbid_suits = [
                s for s in SUITS
                if s != their_suit
                and hand.lengths[s] >= 3
                and not any(
                    (not self._is_pass_token(b.token)) and len(b.token) > 1 and b.token[-1] == s
                    for b in auction.bids[1:-2]
                )
            ]
            if len(unbid_suits) >= 2:
                bid = Bid(None, is_double=True)
                bid.convention_used = "Reopening Double"
                return bid

        # Handle passes
        if self._is_pass_token(last_bid.token):
            return None

        # Parse opponent's last bid safely
        if not self._is_contract_token(last_bid.token):
            return None
        level = int(last_bid.token[0])
        opp_suit = last_bid.token[1:]

        # Check for responsive doubles (they opened, we bid/doubled, they raised)
        if (
            len(auction.bids) >= 3
            and b0_token
            and b0_token[1:] in SUITS
            and b1_token is not None
            and last_bid.token[1:] == b0_token[1:]
            and self.conventions.is_enabled("responsive_doubles", "competitive")
            and hand.hcp >= 8
            and sum(
                1
                for suit in SUITS
                if hand.lengths[suit] >= 3
                and not any(bid.token and bid.token.endswith(suit) for bid in auction.bids)
            )
            >= 2
        ):
            max_level = self.conventions.get_convention_setting(
                "responsive_doubles", "thru_level", "competitive"
            ) or 3
            if level <= max_level:
                bid = Bid(None, is_double=True)
                bid.convention_used = "Responsive Double"
                return bid

        # Direct defense over opponent's 1NT opening (DONT / Meckwell)
        non_pass_before_last = [b for b in auction.bids[:-1] if not self._is_pass_token(b.token)]
        if len(non_pass_before_last) == 0 and last_bid.token == "1NT":
            dont_enabled = self.conventions.is_enabled("dont", "notrump_defenses")
            meckwell_enabled = self.conventions.is_enabled("meckwell", "notrump_defenses")

            use_dont = dont_enabled
            use_meckwell = meckwell_enabled and not dont_enabled

            if use_dont:
                for suit in ["S", "H", "D", "C"]:
                    if hand.lengths[suit] >= 6:
                        return self._bid_with_conv(f"2{suit}", "DONT")

                sorted_lengths = sorted(
                    [(s, hand.lengths[s]) for s in ["S", "H", "D", "C"]],
                    key=lambda x: (-x[1], x[0]),
                )
                if sorted_lengths[0][1] >= 5 and sorted_lengths[1][1] >= 4:
                    if sorted_lengths[0][0] == "C" or sorted_lengths[1][0] == "C":
                        return self._bid_with_conv("2C", "DONT (Two-suited)")
                    if sorted_lengths[0][0] == "D" or sorted_lengths[1][0] == "D":
                        if "H" in (sorted_lengths[0][0], sorted_lengths[1][0]) or "S" in (
                            sorted_lengths[0][0],
                            sorted_lengths[1][0],
                        ):
                            return self._bid_with_conv("2D", "DONT (Two-suited)")

            elif use_meckwell and hand.hcp >= 8:
                if any(length >= 6 for length in hand.lengths.values()):
                    return self._bid_with_conv("2C", "Meckwell")
                if hand.lengths["H"] >= 4 and hand.lengths["S"] >= 4:
                    return self._bid_with_conv("2D", "Meckwell (Both Majors)")
                for major in ["S", "H"]:
                    if hand.lengths[major] == 5:
                        for minor in ["C", "D"]:
                            if hand.lengths[minor] >= 4:
                                return self._bid_with_conv(f"2{major}", f"Meckwell ({major}+minor)")

            return None

        # Opponent opened a suit at the 1-level (first non-pass bid)
        if len(non_pass_before_last) == 0 and level == 1 and opp_suit in SUITS:
            # Michaels cue-bid
            try:
                is_two, _, _ = self.conventions.is_two_suited_overcall(
                    auction, Bid(f"2{opp_suit}"), hand
                )
            except Exception:
                is_two = False
            if is_two:
                return self._bid_with_conv(f"2{opp_suit}", "Michaels")

            # Simple 1-level overcall in a 5+ major (or minor with 6+ HCP and higher rank)
            for suit in ["S", "H"]:
                if suit != opp_suit and hand.lengths.get(suit, 0) >= 5 and hand.hcp >= 6:
                    if SUIT_RANK[suit] > SUIT_RANK[opp_suit]:
                        return Bid("1" + suit)

            # 1NT overcall (15-18 HCP balanced, stopper)
            if (
                self._is_balanced(hand)
                and 15 <= hand.hcp <= 18
                and hand.lengths.get(opp_suit, 0) >= 2
            ):
                return Bid("1NT")

            # Takeout double
            short_opp = hand.lengths.get(opp_suit, 0) <= 2
            three_card_suits = sum(
                1 for s in SUITS if s != opp_suit and hand.lengths[s] >= 3
            )
            if hand.hcp >= 12 and short_opp and three_card_suits >= 2:
                return Bid(None, is_double=True)
            if hand.hcp >= 11 and short_opp:
                other_suits_with_2 = sum(
                    1 for s in SUITS if s != opp_suit and hand.lengths[s] >= 2
                )
                if other_suits_with_2 >= 2:
                    return Bid(None, is_double=True)

            return None

        # Handle lebensohl after interference over our 1NT
        if (
            len(auction.bids) >= 3
            and b0_token == "1NT"
            and self.conventions.is_enabled("lebensohl", "notrump_defenses")
            and level == 2
            and opp_suit in SUITS
        ):
            suit_cards = [card.rank for card in hand.suit_buckets.get(opp_suit, [])]
            suit_len = hand.lengths.get(opp_suit, 0)
            has_stopper = (
                ("A" in suit_cards)
                or ("K" in suit_cards and suit_len >= 2)
                or ("Q" in suit_cards and suit_len >= 3)
            )
            if (
                hand.hcp >= 13
                and has_stopper
                and self.conventions.get_convention_setting(
                    "lebensohl", "fast_denies", "notrump_defenses"
                )
            ):
                return self._bid_with_conv("3NT", "Lebensohl (Fast Denial)")

            longest_suit = max(hand.lengths.items(), key=lambda x: (x[1], x[0]))[0]
            if hand.lengths[longest_suit] >= 6 and hand.hcp <= 10:
                return self._bid_with_conv("2NT", "Lebensohl (Slow)")

            if hand.hcp >= 13 and not has_stopper:
                return self._bid_with_conv(f"3{opp_suit}", "Lebensohl (Stopper Ask)")

        # Negative Doubles ONLY when partner opened a suit and RHO overcalled a suit (not NT!)
        partner_bids, my_bids, _ = self._get_partner_and_my_bids(auction)
        partner_first = self._last_contract_bid_from(partner_bids)
        my_first = self._last_contract_bid_from(my_bids)
        if (
            partner_first
            and not my_first
            and partner_first.token[0] == "1"
            and partner_first.token[1:] in SUITS
            and opp_suit in SUITS
            and opp_suit != partner_first.token[1:]
            and self.conventions.is_enabled("negative_doubles", "competitive")
            and hand.hcp >= 6
        ):
            thru_level = self.conventions.get_convention_setting(
                "negative_doubles", "thru_level", "competitive"
            ) or 3
            if level <= thru_level:
                bid_suits = {b.token[1:] for b in auction.bids if b.token and b.token[1:] in SUITS}
                unbid_majors = [s for s in ["H", "S"] if s not in bid_suits and hand.lengths[s] >= 4]
                if unbid_majors:
                    bid = Bid(None, is_double=True)
                    bid.convention_used = "Negative Double"
                    return bid

        # Competitive raise of partner's suit (only if partner actually bid a suit and raise is legal)
        if partner_first and partner_first.token[1:] in SUITS:
            our_suit = partner_first.token[1:]
            if hand.lengths[our_suit] >= 3:
                total_points = hand.hcp + hand.distribution_points
                target_level = level + (1 if SUIT_RANK[our_suit] <= SUIT_RANK.get(opp_suit, 5) else 0)
                if total_points >= 10 and target_level <= 3:
                    candidate = Bid(f"{max(target_level, 3)}{our_suit}")
                    if self._is_legal_bid(candidate, auction):
                        return candidate
                if total_points >= 6 and target_level <= 2:
                    candidate = Bid(f"{target_level}{our_suit}")
                    if self._is_legal_bid(candidate, auction):
                        return candidate

        return None

    def get_bid(self, hand: Hand) -> Bid:
        """Get the next bid for the given hand according to SAYC."""
        if not self.current_auction:
            raise ValueError("Auction not started")

        auction = self.current_auction

        # 1. Opening bid (1st, 2nd, 3rd, or 4th seat when everyone before us passed)
        if not auction.bids or all(self._is_pass_token(b.token) and not b.is_double and not b.is_redouble for b in auction.bids):
            bid = self._get_opening_bid(hand)
            return self._safe_bid(bid, auction)

        # 2. Ace-asking responses (RKCB / Blackwood / Gerber) MUST take highest priority
        ace_resp = self._handle_ace_asking(auction, hand)
        if ace_resp:
            return self._safe_bid(ace_resp, auction)

        # 3. Slam placement after partner answered our 4NT / 4C asking bid
        slam_bid = self._handle_slam_followup(auction, hand)
        if slam_bid:
            return self._safe_bid(slam_bid, auction)

        # 4. Single-bid auctions (common in unit tests without explicit seat/dealer info)
        if len(auction.bids) == 1:
            opening = auction.bids[0].token
            if not opening:
                return Bid(None)
            last_side = auction.last_side()

            # Explicit seat info says WE (partner) opened!
            if last_side == "we":
                if opening == "1NT":
                    return self._safe_bid(self._handle_1nt_response(hand), auction)
                if opening == "2NT":
                    return self._safe_bid(self._handle_2nt_response(hand), auction)
                if opening == "2C":
                    return self._safe_bid(self._handle_2c_response(hand), auction)
                return self._safe_bid(self._get_response_to_suit(opening, hand), auction)

            # Explicit seat info says OPPONENT opened -> NEVER treat as Jacoby 2NT!
            if last_side == "they":
                return self._safe_bid(self._handle_interference(auction, hand), auction)

            # Ambiguous single-bid sequence (last_side is None, used by standalone unit tests)
            if opening == "1NT":
                interference_bid = self._handle_interference(auction, hand)
                if interference_bid:
                    return self._safe_bid(interference_bid, auction)
                return self._safe_bid(self._handle_1nt_response(hand), auction)

            if opening == "2NT":
                return self._safe_bid(self._handle_2nt_response(hand), auction)

            if opening == "2C":
                return self._safe_bid(self._handle_2c_response(hand), auction)

            if len(opening) == 2 and opening[0] == "1" and opening[1] in SUITS:
                suit = opening[1]
                if (
                    suit in ["S", "H"]
                    and self.conventions.is_enabled("jacoby_2nt", "responses")
                    and hand.hcp >= 13
                    and hand.lengths.get(suit, 0) >= 4
                ):
                    return self._safe_bid(self._get_response_to_suit(opening, hand), auction)

                has_five_other = any(hand.lengths[s] >= 5 for s in SUITS if s != suit)
                short_opp = hand.lengths.get(suit, 0) <= 2
                other_suits_with_2 = sum(1 for s in SUITS if s != suit and hand.lengths[s] >= 2)
                can_double = hand.hcp >= 11 and short_opp and other_suits_with_2 >= 2
                if has_five_other or can_double:
                    interference_bid = self._handle_interference(auction, hand)
                    if interference_bid:
                        return self._safe_bid(interference_bid, auction)

                return self._safe_bid(self._get_response_to_suit(opening, hand), auction)

            return Bid(None)

        # 5. Multi-bid auctions: distinguish responding/rebidding with partner vs competing over opponents
        partner_bids, my_bids, _ = self._get_partner_and_my_bids(auction)
        last_non_pass = next((b for b in reversed(auction.bids) if not self._is_pass_token(b.token) or b.is_double or b.is_redouble), None)
        last_non_pass_idx = next((i for i in range(len(auction.bids) - 1, -1, -1) if auction.bids[i] is last_non_pass), -1) if last_non_pass else -1

        partner_made_last_contract = bool(
            last_non_pass
            and last_non_pass in partner_bids
            and last_non_pass.token
            and not last_non_pass.is_double
            and not last_non_pass.is_redouble
        )

        # If partner made the last contract bid (or RHO passed after partner's bid)
        if partner_made_last_contract:
            # First check if we have a rebid / continuation sequence
            rebid = self._handle_partnership_rebid(auction, hand)
            if rebid is not None:
                return self._safe_bid(rebid, auction)

            # Otherwise initial response to partner's opening bid
            my_contracts = [b for b in my_bids if b.token and self._is_contract_token(b.token)]
            if not my_contracts:
                p_tok = last_non_pass.token
                if p_tok == "1NT":
                    return self._safe_bid(self._handle_1nt_response(hand), auction)
                if p_tok == "2NT":
                    return self._safe_bid(self._handle_2nt_response(hand), auction)
                if p_tok == "2C":
                    return self._safe_bid(self._handle_2c_response(hand), auction)
                if self._is_contract_token(p_tok):
                    return self._safe_bid(self._get_response_to_suit(p_tok, hand), auction)

            # If we already bid and partner just bid, fallback conservatively
            return Bid(None)

        # Check competitive/interference actions when opponents acted last
        interference_bid = self._handle_interference(auction, hand)
        if interference_bid:
            return self._safe_bid(interference_bid, auction)

        # Special case: if partner bid Jacoby 2NT and opponents doubled, opener still answers Jacoby 2NT
        partner_contracts = [b for b in partner_bids if b.token and self._is_contract_token(b.token)]
        if partner_contracts and partner_contracts[-1].token == "2NT":
            rebid = self._handle_partnership_rebid(auction, hand)
            if rebid is not None:
                return self._safe_bid(rebid, auction)

        return Bid(None)
