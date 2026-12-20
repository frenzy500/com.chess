use crate::attacks::*;
use crate::board::Board;
use crate::schrodinger::*;
use crate::types::*;

#[inline(always)]
fn push_promo_moves(
    list: &mut MoveList,
    from: usize,
    to: usize,
    is_cap: bool,
    tactical_only: bool,
    is_schrodinger: bool,
) {
    if is_schrodinger {
        list.push(Move::new(from, to, if is_cap { FLAG_PROMO_CAP_Q } else { FLAG_PROMO_Q }));
        return;
    }
    if is_cap {
        list.push(Move::new(from, to, FLAG_PROMO_CAP_Q));
        list.push(Move::new(from, to, FLAG_PROMO_CAP_N));
        if !tactical_only {
            list.push(Move::new(from, to, FLAG_PROMO_CAP_R));
            list.push(Move::new(from, to, FLAG_PROMO_CAP_B));
        }
    } else {
        list.push(Move::new(from, to, FLAG_PROMO_Q));
        list.push(Move::new(from, to, FLAG_PROMO_N));
        if !tactical_only {
            list.push(Move::new(from, to, FLAG_PROMO_R));
            list.push(Move::new(from, to, FLAG_PROMO_B));
        }
    }
}

pub fn generate_pseudo_moves(
    board: &Board,
    list: &mut MoveList,
    tactical_only: bool,
    dice_mask: u8,
    dice_can_castle: bool,
) {
    let us = board.side;
    let them = us ^ 1;
    let own_occ = board.occ[us];
    let enemy_occ = board.occ[them];
    let all_occ = board.all_occ;
    let trap_collapsed = board.variant == VARIANT_TRAPDOOR && board.trap_plies_left == 0;
    let active_mask = if trap_collapsed { INNER_6X6_BB } else { !0u64 };
    let empty = (!all_occ) & active_mask;

    // Capturable targets: enemy pieces + (in Cannibal) friendly non-King pieces!
    let cannibal = is_self_capture_variant(board.variant);
    let is_sch = board.variant == VARIANT_SCHRODINGER;
    let sch_an = if is_sch {
        Some(analyze_side(&board.pieces[us], &board.sch[us]))
    } else {
        None
    };
    let cap_targets = (if cannibal {
        enemy_occ | (own_occ & !board.pieces[us][KING])
    } else {
        enemy_occ
    }) & active_mask;
    let quiet_targets = if tactical_only { 0u64 } else { empty };
    let move_targets = cap_targets | quiet_targets;

    let unrev_sq_bit = if board.variant == VARIANT_SECRET_QUEEN
        && !board.secret_rev[us]
        && board.secret_sq[us] < 64
    {
        1u64 << (board.secret_sq[us] as usize)
    } else {
        0u64
    };

    // 1. PAWNS (excluding unrevealed Secret Queen which moves like a Queen!)
    if (dice_mask & (1 << PAWN)) != 0 {
        let pawns = board.pieces[us][PAWN] & !unrev_sq_bit;
        if us == WHITE {
            let promo_rank = if trap_collapsed { RANK_6 } else { RANK_7 };
            let non_promo_pawns = pawns & !promo_rank;
            let promo_pawns = pawns & promo_rank;

            if !tactical_only {
                let push1 = (non_promo_pawns << 8) & empty;
                let mut b = push1;
                while b != 0 {
                    let to = b.trailing_zeros() as usize;
                    b &= b - 1;
                    list.push(Move::new(to - 8, to, FLAG_QUIET));
                }
                let push2 = ((push1 & RANK_3) << 8) & empty;
                let mut b2 = push2;
                while b2 != 0 {
                    let to = b2.trailing_zeros() as usize;
                    b2 &= b2 - 1;
                    list.push(Move::new(to - 16, to, FLAG_DOUBLE_PUSH));
                }
            }

            // Pawn promotions (push)
            let promo_push = (promo_pawns << 8) & empty;
            let mut bp = promo_push;
            while bp != 0 {
                let to = bp.trailing_zeros() as usize;
                bp &= bp - 1;
                push_promo_moves(list, to - 8, to, false, tactical_only, is_sch);
            }

            // Pawn captures (non-promo)
            let cap_l = ((non_promo_pawns & NOT_FILE_A) << 7) & cap_targets;
            let mut bl = cap_l;
            while bl != 0 {
                let to = bl.trailing_zeros() as usize;
                bl &= bl - 1;
                list.push(Move::new(to - 7, to, FLAG_CAPTURE));
            }
            let cap_r = ((non_promo_pawns & NOT_FILE_H) << 9) & cap_targets;
            let mut br = cap_r;
            while br != 0 {
                let to = br.trailing_zeros() as usize;
                br &= br - 1;
                list.push(Move::new(to - 9, to, FLAG_CAPTURE));
            }

            // Pawn capture promotions
            let pcap_l = ((promo_pawns & NOT_FILE_A) << 7) & cap_targets;
            let mut bpl = pcap_l;
            while bpl != 0 {
                let to = bpl.trailing_zeros() as usize;
                bpl &= bpl - 1;
                push_promo_moves(list, to - 7, to, true, tactical_only, is_sch);
            }
            let pcap_r = ((promo_pawns & NOT_FILE_H) << 9) & cap_targets;
            let mut bpr = pcap_r;
            while bpr != 0 {
                let to = bpr.trailing_zeros() as usize;
                bpr &= bpr - 1;
                push_promo_moves(list, to - 9, to, true, tactical_only, is_sch);
            }

            // En Passant (only captures enemy pawn on rank 5 -> ep_sq on rank 6)
            if board.ep_sq < 64 && (active_mask & (1u64 << (board.ep_sq as usize))) != 0 {
                let ep = board.ep_sq as usize;
                if ep >= 8 && (board.pieces[BLACK][PAWN] & (1u64 << (ep - 8))) != 0 {
                    let mut att = pawn_attacks(BLACK, ep) & pawns;
                    while att != 0 {
                        let from = att.trailing_zeros() as usize;
                        att &= att - 1;
                        list.push(Move::new(from, ep, FLAG_EN_PASSANT));
                    }
                }
            }
        } else {
            let promo_rank = if trap_collapsed { RANK_3 } else { RANK_2 };
            let non_promo_pawns = pawns & !promo_rank;
            let promo_pawns = pawns & promo_rank;

            if !tactical_only {
                let push1 = (non_promo_pawns >> 8) & empty;
                let mut b = push1;
                while b != 0 {
                    let to = b.trailing_zeros() as usize;
                    b &= b - 1;
                    list.push(Move::new(to + 8, to, FLAG_QUIET));
                }
                let push2 = ((push1 & RANK_6) >> 8) & empty;
                let mut b2 = push2;
                while b2 != 0 {
                    let to = b2.trailing_zeros() as usize;
                    b2 &= b2 - 1;
                    list.push(Move::new(to + 16, to, FLAG_DOUBLE_PUSH));
                }
            }

            let promo_push = (promo_pawns >> 8) & empty;
            let mut bp = promo_push;
            while bp != 0 {
                let to = bp.trailing_zeros() as usize;
                bp &= bp - 1;
                push_promo_moves(list, to + 8, to, false, tactical_only, is_sch);
            }

            let cap_l = ((non_promo_pawns & NOT_FILE_H) >> 7) & cap_targets;
            let mut bl = cap_l;
            while bl != 0 {
                let to = bl.trailing_zeros() as usize;
                bl &= bl - 1;
                list.push(Move::new(to + 7, to, FLAG_CAPTURE));
            }
            let cap_r = ((non_promo_pawns & NOT_FILE_A) >> 9) & cap_targets;
            let mut br = cap_r;
            while br != 0 {
                let to = br.trailing_zeros() as usize;
                br &= br - 1;
                list.push(Move::new(to + 9, to, FLAG_CAPTURE));
            }

            let pcap_l = ((promo_pawns & NOT_FILE_H) >> 7) & cap_targets;
            let mut bpl = pcap_l;
            while bpl != 0 {
                let to = bpl.trailing_zeros() as usize;
                bpl &= bpl - 1;
                push_promo_moves(list, to + 7, to, true, tactical_only, is_sch);
            }
            let pcap_r = ((promo_pawns & NOT_FILE_A) >> 9) & cap_targets;
            let mut bpr = pcap_r;
            while bpr != 0 {
                let to = bpr.trailing_zeros() as usize;
                bpr &= bpr - 1;
                push_promo_moves(list, to + 9, to, true, tactical_only, is_sch);
            }

            if board.ep_sq < 64 && (active_mask & (1u64 << (board.ep_sq as usize))) != 0 {
                let ep = board.ep_sq as usize;
                if ep + 8 < 64 && (board.pieces[WHITE][PAWN] & (1u64 << (ep + 8))) != 0 {
                    let mut att = pawn_attacks(WHITE, ep) & pawns;
                    while att != 0 {
                        let from = att.trailing_zeros() as usize;
                        att &= att - 1;
                        list.push(Move::new(from, ep, FLAG_EN_PASSANT));
                    }
                }
            }
        }
    }

    // 1b. UNREVEALED SECRET QUEEN (Queen movement + pawn double-step EP + EP capture!)
    if unrev_sq_bit != 0 {
        let from = board.secret_sq[us] as usize;
        let att = queen_attacks(from, all_occ) & move_targets;
        let start_rank = if us == WHITE { 1 } else { 6 };
        let fr = from >> 3;
        let ff = from & 7;
        let double_to = if fr == start_rank {
            if us == WHITE { from + 16 } else { from - 16 }
        } else {
            99
        };
        let mut caps = att & cap_targets;
        while caps != 0 {
            let to = caps.trailing_zeros() as usize;
            caps &= caps - 1;
            list.push(Move::new(from, to, FLAG_CAPTURE));
        }
        if !tactical_only {
            let mut quiets = att & empty;
            while quiets != 0 {
                let to = quiets.trailing_zeros() as usize;
                quiets &= quiets - 1;
                let flag = if to == double_to && (to & 7) == ff {
                    FLAG_DOUBLE_PUSH
                } else {
                    FLAG_QUIET
                };
                list.push(Move::new(from, to, flag));
            }
        }
        if board.ep_sq < 64 {
            let ep = board.ep_sq as usize;
            let ep_victim = if us == WHITE { ep.wrapping_sub(8) } else { ep + 8 };
            if ep_victim < 64
                && (board.pieces[them][PAWN] & (1u64 << ep_victim)) != 0
                && (pawn_attacks(them, ep) & unrev_sq_bit) != 0
            {
                list.push(Move::new(from, ep, FLAG_EN_PASSANT));
            }
        }
    }

    // 2. KNIGHTS
    if (dice_mask & (1 << KNIGHT)) != 0 {
        let mut bb = board.pieces[us][KNIGHT];
        while bb != 0 {
            let from = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            let att = knight_attacks(from) & move_targets;
            let mut caps = att & cap_targets;
            while caps != 0 {
                let to = caps.trailing_zeros() as usize;
                caps &= caps - 1;
                list.push(Move::new(from, to, FLAG_CAPTURE));
            }
            if !tactical_only {
                let mut quiets = att & empty;
                while quiets != 0 {
                    let to = quiets.trailing_zeros() as usize;
                    quiets &= quiets - 1;
                    list.push(Move::new(from, to, FLAG_QUIET));
                }
            }
        }
    }

    // 3. BISHOPS
    if (dice_mask & (1 << BISHOP)) != 0 {
        let mut bb = board.pieces[us][BISHOP];
        while bb != 0 {
            let from = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            let att = bishop_attacks(from, all_occ) & move_targets;
            let mut caps = att & cap_targets;
            while caps != 0 {
                let to = caps.trailing_zeros() as usize;
                caps &= caps - 1;
                list.push(Move::new(from, to, FLAG_CAPTURE));
            }
            if !tactical_only {
                let mut quiets = att & empty;
                while quiets != 0 {
                    let to = quiets.trailing_zeros() as usize;
                    quiets &= quiets - 1;
                    list.push(Move::new(from, to, FLAG_QUIET));
                }
            }
        }
    }

    // 4. ROOKS
    if (dice_mask & (1 << ROOK)) != 0 {
        let mut bb = board.pieces[us][ROOK];
        while bb != 0 {
            let from = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            let att = rook_attacks(from, all_occ) & move_targets;
            let mut caps = att & cap_targets;
            while caps != 0 {
                let to = caps.trailing_zeros() as usize;
                caps &= caps - 1;
                list.push(Move::new(from, to, FLAG_CAPTURE));
            }
            if !tactical_only {
                let mut quiets = att & empty;
                while quiets != 0 {
                    let to = quiets.trailing_zeros() as usize;
                    quiets &= quiets - 1;
                    list.push(Move::new(from, to, FLAG_QUIET));
                }
            }
        }
    }

    // 5. QUEENS
    if (dice_mask & (1 << QUEEN)) != 0 {
        let mut bb = board.pieces[us][QUEEN];
        while bb != 0 {
            let from = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            let att = queen_attacks(from, all_occ) & move_targets;
            let mut caps = att & cap_targets;
            while caps != 0 {
                let to = caps.trailing_zeros() as usize;
                caps &= caps - 1;
                list.push(Move::new(from, to, FLAG_CAPTURE));
            }
            if !tactical_only {
                let mut quiets = att & empty;
                while quiets != 0 {
                    let to = quiets.trailing_zeros() as usize;
                    quiets &= quiets - 1;
                    list.push(Move::new(from, to, FLAG_QUIET));
                }
            }
        }
    }

    // 6. KING + CASTLING
    let kbb = board.pieces[us][KING];
    if kbb != 0 {
        let from = kbb.trailing_zeros() as usize;
        if (dice_mask & (1 << KING)) != 0 {
            let att = king_attacks(from) & move_targets;
            let mut caps = att & cap_targets;
            while caps != 0 {
                let to = caps.trailing_zeros() as usize;
                caps &= caps - 1;
                list.push(Move::new(from, to, FLAG_CAPTURE));
            }
            if !tactical_only {
                let mut quiets = att & empty;
                while quiets != 0 {
                    let to = quiets.trailing_zeros() as usize;
                    quiets &= quiets - 1;
                    list.push(Move::new(from, to, FLAG_QUIET));
                }
            }
        }

        // Castling
        if !tactical_only && dice_can_castle && !trap_collapsed {
            let ignore_check = is_royal_capture_variant(board.variant);
            let corner_ok = |corner_sq: usize| -> bool {
                if (board.pieces[us][ROOK] & (1u64 << corner_sq)) != 0 {
                    return true;
                }
                if is_sch && (board.pieces[us][QM] & (1u64 << corner_sq)) != 0 {
                    if let Some(ref an) = sch_an {
                        return an.feasible && (valid_roles_for_sq(an, QM, corner_sq) & ROLE_R) != 0;
                    }
                }
                false
            };
            if us == WHITE && from == 4 {
                if (board.castling & CASTLE_WK) != 0
                    && corner_ok(7)
                    && (all_occ & ((1u64 << 5) | (1u64 << 6))) == 0
                    && (ignore_check
                        || (!board.is_sq_attacked_by(4, BLACK)
                            && !board.is_sq_attacked_by(5, BLACK)
                            && !board.is_sq_attacked_by(6, BLACK)))
                {
                    list.push(Move::new(4, 6, FLAG_CASTLE_K));
                }
                if (board.castling & CASTLE_WQ) != 0
                    && corner_ok(0)
                    && (all_occ & ((1u64 << 1) | (1u64 << 2) | (1u64 << 3))) == 0
                    && (ignore_check
                        || (!board.is_sq_attacked_by(4, BLACK)
                            && !board.is_sq_attacked_by(3, BLACK)
                            && !board.is_sq_attacked_by(2, BLACK)))
                {
                    list.push(Move::new(4, 2, FLAG_CASTLE_Q));
                }
            } else if us == BLACK && from == 60 {
                if (board.castling & CASTLE_BK) != 0
                    && corner_ok(63)
                    && (all_occ & ((1u64 << 61) | (1u64 << 62))) == 0
                    && (ignore_check
                        || (!board.is_sq_attacked_by(60, WHITE)
                            && !board.is_sq_attacked_by(61, WHITE)
                            && !board.is_sq_attacked_by(62, WHITE)))
                {
                    list.push(Move::new(60, 62, FLAG_CASTLE_K));
                }
                if (board.castling & CASTLE_BQ) != 0
                    && corner_ok(56)
                    && (all_occ & ((1u64 << 57) | (1u64 << 58) | (1u64 << 59))) == 0
                    && (ignore_check
                        || (!board.is_sq_attacked_by(60, WHITE)
                            && !board.is_sq_attacked_by(59, WHITE)
                            && !board.is_sq_attacked_by(58, WHITE)))
                {
                    list.push(Move::new(60, 58, FLAG_CASTLE_Q));
                }
            }
        }
    }

    // 6b. SCHRÖDINGER QUANTUM PIECES (QM=?, RQ=Q/R, BL=Q/B(L), BD=Q/B(D))
    if let Some(ref an) = sch_an {
        if an.feasible {
            // QM (?)
            let mut qm_bb = board.pieces[us][QM];
            while qm_bb != 0 {
                let from = qm_bb.trailing_zeros() as usize;
                qm_bb &= qm_bb - 1;
                let roles = valid_roles_for_sq(an, QM, from);
                let mut att = 0u64;
                if (roles & ROLE_N) != 0 {
                    att |= knight_attacks(from);
                }
                if (roles & (ROLE_R | ROLE_Q)) != 0 {
                    att |= rook_attacks(from, all_occ);
                }
                let brole = if is_light_sq(from) { ROLE_BL } else { ROLE_BD };
                if (roles & (brole | ROLE_Q)) != 0 {
                    att |= bishop_attacks(from, all_occ);
                }
                att &= move_targets;
                let mut caps = att & cap_targets;
                while caps != 0 {
                    let to = caps.trailing_zeros() as usize;
                    caps &= caps - 1;
                    list.push(Move::new(from, to, FLAG_CAPTURE));
                }
                if !tactical_only {
                    let mut quiets = att & empty;
                    while quiets != 0 {
                        let to = quiets.trailing_zeros() as usize;
                        quiets &= quiets - 1;
                        list.push(Move::new(from, to, FLAG_QUIET));
                    }
                }
            }

            // RQ (Q/R)
            let mut rq_bb = board.pieces[us][RQ];
            while rq_bb != 0 {
                let from = rq_bb.trailing_zeros() as usize;
                rq_bb &= rq_bb - 1;
                let mut att = 0u64;
                if (an.roles_rq & (ROLE_R | ROLE_Q)) != 0 {
                    att |= rook_attacks(from, all_occ);
                }
                if (an.roles_rq & ROLE_Q) != 0 {
                    att |= bishop_attacks(from, all_occ);
                }
                att &= move_targets;
                let mut caps = att & cap_targets;
                while caps != 0 {
                    let to = caps.trailing_zeros() as usize;
                    caps &= caps - 1;
                    list.push(Move::new(from, to, FLAG_CAPTURE));
                }
                if !tactical_only {
                    let mut quiets = att & empty;
                    while quiets != 0 {
                        let to = quiets.trailing_zeros() as usize;
                        quiets &= quiets - 1;
                        list.push(Move::new(from, to, FLAG_QUIET));
                    }
                }
            }

            // BL (Q/B Light) & BD (Q/B Dark)
            for (pt, roles, brole) in [
                (BL, an.roles_bl, ROLE_BL),
                (BD, an.roles_bd, ROLE_BD),
            ] {
                let mut bb = board.pieces[us][pt];
                while bb != 0 {
                    let from = bb.trailing_zeros() as usize;
                    bb &= bb - 1;
                    let mut att = 0u64;
                    if (roles & (brole | ROLE_Q)) != 0 {
                        att |= bishop_attacks(from, all_occ);
                    }
                    if (roles & ROLE_Q) != 0 {
                        att |= rook_attacks(from, all_occ);
                    }
                    att &= move_targets;
                    let mut caps = att & cap_targets;
                    while caps != 0 {
                        let to = caps.trailing_zeros() as usize;
                        caps &= caps - 1;
                        list.push(Move::new(from, to, FLAG_CAPTURE));
                    }
                    if !tactical_only {
                        let mut quiets = att & empty;
                        while quiets != 0 {
                            let to = quiets.trailing_zeros() as usize;
                            quiets &= quiets - 1;
                            list.push(Move::new(from, to, FLAG_QUIET));
                        }
                    }
                }
            }
        }
    }

    // 7. DICE WILD DOUBLES: may also move opponent's pieces (no castling, no EP, no capturing own King!)
    if board.variant == VARIANT_DICE && (dice_mask & 0x40) != 0 {
        let opp_cap_targets = own_occ & !board.pieces[us][KING];
        let opp_move_targets = opp_cap_targets | quiet_targets;
        // Opponent Pawns
        let op = board.pieces[them][PAWN];
        if them == WHITE {
            let non_p = op & !RANK_7;
            let pr_p = op & RANK_7;
            if !tactical_only {
                let p1 = (non_p << 8) & empty;
                let mut b = p1;
                while b != 0 {
                    let to = b.trailing_zeros() as usize;
                    b &= b - 1;
                    list.push(Move::new(to - 8, to, FLAG_QUIET));
                }
                let mut b2 = ((p1 & RANK_3) << 8) & empty;
                while b2 != 0 {
                    let to = b2.trailing_zeros() as usize;
                    b2 &= b2 - 1;
                    list.push(Move::new(to - 16, to, FLAG_DOUBLE_PUSH));
                }
            }
            let mut bp = (pr_p << 8) & empty;
            while bp != 0 {
                let to = bp.trailing_zeros() as usize;
                bp &= bp - 1;
                push_promo_moves(list, to - 8, to, false, tactical_only, false);
            }
            let mut bl = ((non_p & NOT_FILE_A) << 7) & opp_cap_targets;
            while bl != 0 {
                let to = bl.trailing_zeros() as usize;
                bl &= bl - 1;
                list.push(Move::new(to - 7, to, FLAG_CAPTURE));
            }
            let mut br = ((non_p & NOT_FILE_H) << 9) & opp_cap_targets;
            while br != 0 {
                let to = br.trailing_zeros() as usize;
                br &= br - 1;
                list.push(Move::new(to - 9, to, FLAG_CAPTURE));
            }
            let mut bpl = ((pr_p & NOT_FILE_A) << 7) & opp_cap_targets;
            while bpl != 0 {
                let to = bpl.trailing_zeros() as usize;
                bpl &= bpl - 1;
                push_promo_moves(list, to - 7, to, true, tactical_only, false);
            }
            let mut bpr = ((pr_p & NOT_FILE_H) << 9) & opp_cap_targets;
            while bpr != 0 {
                let to = bpr.trailing_zeros() as usize;
                bpr &= bpr - 1;
                push_promo_moves(list, to - 9, to, true, tactical_only, false);
            }
        } else {
            let non_p = op & !RANK_2;
            let pr_p = op & RANK_2;
            if !tactical_only {
                let p1 = (non_p >> 8) & empty;
                let mut b = p1;
                while b != 0 {
                    let to = b.trailing_zeros() as usize;
                    b &= b - 1;
                    list.push(Move::new(to + 8, to, FLAG_QUIET));
                }
                let mut b2 = ((p1 & RANK_6) >> 8) & empty;
                while b2 != 0 {
                    let to = b2.trailing_zeros() as usize;
                    b2 &= b2 - 1;
                    list.push(Move::new(to + 16, to, FLAG_DOUBLE_PUSH));
                }
            }
            let mut bp = (pr_p >> 8) & empty;
            while bp != 0 {
                let to = bp.trailing_zeros() as usize;
                bp &= bp - 1;
                push_promo_moves(list, to + 8, to, false, tactical_only, false);
            }
            let mut bl = ((non_p & NOT_FILE_H) >> 7) & opp_cap_targets;
            while bl != 0 {
                let to = bl.trailing_zeros() as usize;
                bl &= bl - 1;
                list.push(Move::new(to + 7, to, FLAG_CAPTURE));
            }
            let mut br = ((non_p & NOT_FILE_A) >> 9) & opp_cap_targets;
            while br != 0 {
                let to = br.trailing_zeros() as usize;
                br &= br - 1;
                list.push(Move::new(to + 9, to, FLAG_CAPTURE));
            }
            let mut bpl = ((pr_p & NOT_FILE_H) >> 7) & opp_cap_targets;
            while bpl != 0 {
                let to = bpl.trailing_zeros() as usize;
                bpl &= bpl - 1;
                push_promo_moves(list, to + 7, to, true, tactical_only, false);
            }
            let mut bpr = ((pr_p & NOT_FILE_A) >> 9) & opp_cap_targets;
            while bpr != 0 {
                let to = bpr.trailing_zeros() as usize;
                bpr &= bpr - 1;
                push_promo_moves(list, to + 9, to, true, tactical_only, false);
            }
        }
        // Opponent N, B, R, Q, K
        for pt in KNIGHT..=KING {
            let mut bb = board.pieces[them][pt];
            while bb != 0 {
                let from = bb.trailing_zeros() as usize;
                bb &= bb - 1;
                let att = match pt {
                    KNIGHT => knight_attacks(from),
                    BISHOP => bishop_attacks(from, all_occ),
                    ROOK => rook_attacks(from, all_occ),
                    QUEEN => queen_attacks(from, all_occ),
                    _ => king_attacks(from),
                } & opp_move_targets;
                let mut caps = att & opp_cap_targets;
                while caps != 0 {
                    let to = caps.trailing_zeros() as usize;
                    caps &= caps - 1;
                    list.push(Move::new(from, to, FLAG_CAPTURE));
                }
                if !tactical_only {
                    let mut quiets = att & empty;
                    while quiets != 0 {
                        let to = quiets.trailing_zeros() as usize;
                        quiets &= quiets - 1;
                        list.push(Move::new(from, to, FLAG_QUIET));
                    }
                }
            }
        }
    }
}

pub fn generate_legal_moves(
    board: &mut Board,
    list: &mut MoveList,
    dice_mask: u8,
    dice_can_castle: bool,
) {
    let mut pseudo = MoveList::new();
    generate_pseudo_moves(board, &mut pseudo, false, dice_mask, dice_can_castle);
    if is_royal_capture_variant(board.variant) {
        *list = pseudo;
        return;
    }
    let us = board.side;
    for i in 0..pseudo.len {
        let mv = pseudo.moves[i];
        let undo = board.make_move(mv);
        let td_dropped = board.variant == VARIANT_TRAPDOOR
            && undo.trap_plies_left == 1
            && board.trap_plies_left == 0;
        if td_dropped || !board.in_check(us) {
            list.push(mv);
        }
        board.unmake_move(mv, &undo);
    }
}
