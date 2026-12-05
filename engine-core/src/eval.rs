use crate::attacks::*;
use crate::board::Board;
use crate::pst::*;
use crate::schrodinger::analyze_side;
use crate::types::*;

const PAWN_TT_SIZE: usize = 16384;
const PAWN_TT_MASK: usize = PAWN_TT_SIZE - 1;

#[derive(Copy, Clone, Default)]
pub struct PawnEntry {
    pub key: u64,
    pub mg: i16,
    pub eg: i16,
    pub passed: [u64; 2],
    pub pawn_attacks: [u64; 2],
}

pub struct PawnTable {
    entries: Vec<PawnEntry>,
}

impl PawnTable {
    pub fn new() -> Self {
        Self {
            entries: vec![PawnEntry::default(); PAWN_TT_SIZE],
        }
    }

    pub fn clear(&mut self) {
        self.entries.fill(PawnEntry::default());
    }
}

// Well-proportioned mobility tables (tuned to complement PeSTO PSTs without inflating eval)
const KNIGHT_MOB_MG: [i32; 9] = [-20, -11, -4, 0, 4, 8, 11, 14, 17];
const KNIGHT_MOB_EG: [i32; 9] = [-24, -14, -6, -1, 4, 8, 12, 15, 18];

const BISHOP_MOB_MG: [i32; 14] = [-18, -9, 1, 7, 12, 16, 20, 23, 25, 28, 30, 32, 34, 36];
const BISHOP_MOB_EG: [i32; 14] = [-22, -10, -1, 6, 12, 18, 22, 26, 29, 32, 34, 36, 38, 40];

const ROOK_MOB_MG: [i32; 15] = [-16, -8, -3, -1, 1, 4, 7, 10, 13, 15, 17, 19, 21, 23, 25];
const ROOK_MOB_EG: [i32; 15] = [-24, -8, 6, 14, 21, 28, 34, 40, 45, 49, 53, 56, 59, 61, 63];

const QUEEN_MOB_MG: [i32; 28] = [
    -14, -10, -6, -3, 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 31, 32, 33, 34,
    35, 36, 37, 38,
];
const QUEEN_MOB_EG: [i32; 28] = [
    -20, -14, -8, -4, 0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 32, 34, 36, 38, 40, 42, 44, 46, 47,
    48, 49, 50, 51,
];

const PASSED_MG: [i32; 8] = [0, 5, 11, 20, 42, 78, 132, 0];
const PASSED_EG: [i32; 8] = [0, 12, 22, 44, 82, 145, 240, 0];

const CONNECTED_MG: [i32; 8] = [0, 4, 6, 9, 14, 22, 34, 0];
const CONNECTED_EG: [i32; 8] = [0, 3, 5, 8, 13, 22, 38, 0];

const OUTPOST_RANKS: [u64; 2] = [
    RANK_4 | RANK_5 | RANK_6,
    RANK_5 | RANK_4 | RANK_3,
];

#[inline(always)]
fn chebyshev_dist(a: usize, b: usize) -> i32 {
    let dr = ((a >> 3) as i32 - (b >> 3) as i32).abs();
    let df = ((a & 7) as i32 - (b & 7) as i32).abs();
    dr.max(df)
}

#[inline(always)]
fn manhattan_dist(a: usize, b: usize) -> i32 {
    ((a >> 3) as i32 - (b >> 3) as i32).abs() + ((a & 7) as i32 - (b & 7) as i32).abs()
}

#[inline(always)]
fn compute_pawn_entry(board: &Board) -> PawnEntry {
    let t = tables();
    let wp = board.pieces[WHITE][PAWN];
    let bp = board.pieces[BLACK][PAWN];

    let wp_att = ((wp & NOT_FILE_A) << 7) | ((wp & NOT_FILE_H) << 9);
    let bp_att = ((bp & NOT_FILE_H) >> 7) | ((bp & NOT_FILE_A) >> 9);

    let mut mg = 0i32;
    let mut eg = 0i32;
    let mut passed = [0u64; 2];

    for color in 0..2 {
        let sign = if color == WHITE { 1 } else { -1 };
        let us_p = board.pieces[color][PAWN];
        let them_p = board.pieces[color ^ 1][PAWN];
        let us_att = if color == WHITE { wp_att } else { bp_att };
        let them_att = if color == WHITE { bp_att } else { wp_att };

        let mut bb = us_p;
        while bb != 0 {
            let sq = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            let f = sq & 7;
            let r = sq >> 3;
            let rel_r = if color == WHITE { r } else { 7 - r };
            let bit = 1u64 << sq;

            let file_mask = t.file_masks[f];
            let adj_mask = t.adjacent_files[f];

            // Doubled pawn
            let ahead_mask = if color == WHITE {
                file_mask & !((1u64 << (sq + 1)).wrapping_sub(1))
            } else {
                file_mask & ((1u64 << sq) - 1)
            };
            if (us_p & ahead_mask) != 0 {
                mg -= sign * 11;
                eg -= sign * 24;
            }

            // Isolated vs Connected / Backward
            let has_adj = (us_p & adj_mask) != 0;
            if !has_adj {
                mg -= sign * 12;
                eg -= sign * 16;
            } else {
                let phalanx = (us_p & (RANK_1 << (r * 8)) & adj_mask) != 0;
                let supported = (us_att & bit) != 0;
                if supported || phalanx {
                    let bonus_mg = CONNECTED_MG[rel_r] + if phalanx { 4 } else { 0 };
                    let bonus_eg = CONNECTED_EG[rel_r] + if phalanx { 4 } else { 0 };
                    mg += sign * bonus_mg;
                    eg += sign * bonus_eg;
                } else {
                    let stop_sq = if color == WHITE { sq + 8 } else { sq.wrapping_sub(8) };
                    if stop_sq < 64 && (them_att & (1u64 << stop_sq)) != 0 {
                        let behind_adj = if color == WHITE {
                            adj_mask & ((1u64 << ((r + 1) * 8)) - 1)
                        } else {
                            adj_mask & !((1u64 << (r * 8)).wrapping_sub(1))
                        };
                        if (us_p & behind_adj) == 0 {
                            mg -= sign * 10;
                            eg -= sign * 12;
                        }
                    }
                }
            }

            // Passed pawn detection
            if (t.passed_mask[color][sq] & them_p) == 0 && (us_p & ahead_mask) == 0 {
                passed[color] |= bit;
            }
        }
    }

    PawnEntry {
        key: board.pawn_hash,
        mg: mg.clamp(-30000, 30000) as i16,
        eg: eg.clamp(-30000, 30000) as i16,
        passed,
        pawn_attacks: [wp_att, bp_att],
    }
}

#[inline]
pub fn evaluate(board: &Board, pawn_tt: &mut PawnTable) -> i32 {
    evaluate_lazy(board, pawn_tt, -INF_SCORE, INF_SCORE)
}

#[inline]
pub fn evaluate_lazy(board: &Board, pawn_tt: &mut PawnTable, alpha: i32, beta: i32) -> i32 {
    let us = board.side;

    if !board.has_king(WHITE) {
        return if us == WHITE { -MATE_SCORE } else { MATE_SCORE };
    }
    if !board.has_king(BLACK) {
        return if us == BLACK { -MATE_SCORE } else { MATE_SCORE };
    }

    // Insufficient material quick draw check
    let all_pawns = board.pieces[WHITE][PAWN] | board.pieces[BLACK][PAWN];
    let all_majors = board.pieces[WHITE][ROOK]
        | board.pieces[BLACK][ROOK]
        | board.pieces[WHITE][QUEEN]
        | board.pieces[BLACK][QUEEN];
    if all_pawns == 0
        && all_majors == 0
        && board.variant != VARIANT_SECRET_QUEEN
        && board.variant != VARIANT_SCHRODINGER
    {
        let w_minors = (board.pieces[WHITE][KNIGHT] | board.pieces[WHITE][BISHOP]).count_ones();
        let b_minors = (board.pieces[BLACK][KNIGHT] | board.pieces[BLACK][BISHOP]).count_ones();
        if w_minors <= 1 && b_minors <= 1 {
            return 0;
        }
    }

    let t = tables();
    let cannibal = is_self_capture_variant(board.variant);
    let mut raw_phase = board.phase;
    if board.variant == VARIANT_SECRET_QUEEN {
        if !board.secret_rev[WHITE] && board.secret_sq[WHITE] < 64 {
            raw_phase += 4;
        }
        if !board.secret_rev[BLACK] && board.secret_sq[BLACK] < 64 {
            raw_phase += 4;
        }
    }
    let phase = raw_phase.clamp(0, MAX_PHASE);
    let compute_king_safety = phase >= 5;

    // 1. Incremental PeSTO Material + PST baseline
    let mut mg = board.mg_score[WHITE] - board.mg_score[BLACK];
    let mut eg = board.eg_score[WHITE] - board.eg_score[BLACK];

    if cannibal {
        let pawn_diff = board.pieces[WHITE][PAWN].count_ones() as i32
            - board.pieces[BLACK][PAWN].count_ones() as i32;
        mg += pawn_diff * 16;
        eg += pawn_diff * 10;
    }

    // Secret Queen: value unrevealed Secret Queen at full Queen strength (+ subtle stealth bonus)
    if board.variant == VARIANT_SECRET_QUEEN {
        if !board.secret_rev[WHITE] && board.secret_sq[WHITE] < 64 {
            let sq = board.secret_sq[WHITE] as usize;
            mg += (PSQT_MG[WHITE][QUEEN][sq] - PSQT_MG[WHITE][PAWN][sq]) + 18;
            eg += (PSQT_EG[WHITE][QUEEN][sq] - PSQT_EG[WHITE][PAWN][sq]) + 10;
        }
        if !board.secret_rev[BLACK] && board.secret_sq[BLACK] < 64 {
            let sq = board.secret_sq[BLACK] as usize;
            mg -= (PSQT_MG[BLACK][QUEEN][sq] - PSQT_MG[BLACK][PAWN][sq]) + 18;
            eg -= (PSQT_EG[BLACK][QUEEN][sq] - PSQT_EG[BLACK][PAWN][sq]) + 10;
        }
    }

    // Fast Lazy Eval exit when material+PST is already far outside [alpha, beta]!
    if !is_royal_capture_variant(board.variant) && alpha > -MATE_THRESHOLD && beta < MATE_THRESHOLD {
        let approx = (mg * phase + eg * (MAX_PHASE - phase)) / MAX_PHASE;
        let approx_pov = if us == WHITE { approx } else { -approx };
        const LAZY_MARGIN: i32 = 420;
        if approx_pov + LAZY_MARGIN <= alpha || approx_pov - LAZY_MARGIN >= beta {
            return approx_pov;
        }
    }

    // 2. Pawn Hash Probe
    let p_idx = (board.pawn_hash as usize) & PAWN_TT_MASK;
    let p_entry = unsafe {
        let slot = pawn_tt.entries.get_unchecked_mut(p_idx);
        if slot.key != board.pawn_hash {
            *slot = compute_pawn_entry(board);
        }
        *slot
    };
    mg += p_entry.mg as i32;
    eg += p_entry.eg as i32;

    let all_occ = board.all_occ;
    let ksq = [board.king_sq(WHITE), board.king_sq(BLACK)];
    let king_zone = [
        t.king_ring[ksq[WHITE]] | (t.king_ring[ksq[WHITE]] << 8),
        t.king_ring[ksq[BLACK]] | (t.king_ring[ksq[BLACK]] >> 8),
    ];

    let mut attack_weight = [0i32; 2];
    let mut attack_count = [0i32; 2];
    let mut piece_attacks = [0u64; 2];
    let mut minor_attacks = [0u64; 2];
    let mut rook_att_all = [0u64; 2];

    for color in 0..2 {
        let opp = color ^ 1;
        let sign = if color == WHITE { 1 } else { -1 };
        let own_pawns = board.pieces[color][PAWN];
        let enemy_pawns = board.pieces[opp][PAWN];
        let enemy_pawn_att = p_entry.pawn_attacks[opp];
        let own_pawn_att = p_entry.pawn_attacks[color];
        let enemy_kz = king_zone[opp];
        let enemy_ksq = ksq[opp];
        let enemy_k_bit = 1u64 << enemy_ksq;

        let mob_mask = !(own_pawns | board.pieces[color][KING] | enemy_pawn_att);

        // Bishop pair
        if board.pieces[color][BISHOP].count_ones() >= 2 {
            mg += sign * 30;
            eg += sign * 50;
        }

        // Knights
        let mut knights = board.pieces[color][KNIGHT];
        while knights != 0 {
            let sq = knights.trailing_zeros() as usize;
            knights &= knights - 1;
            let att = knight_attacks(sq);
            piece_attacks[color] |= att;
            minor_attacks[color] |= att;

            let mob = (att & mob_mask).count_ones() as usize;
            mg += sign * KNIGHT_MOB_MG[mob.min(8)];
            eg += sign * KNIGHT_MOB_EG[mob.min(8)];

            if compute_king_safety && (att & enemy_kz) != 0 {
                attack_count[color] += 1;
                attack_weight[color] += 2 * (att & enemy_kz).count_ones().min(2) as i32;
            }
            let bit = 1u64 << sq;
            if (bit & OUTPOST_RANKS[color] & own_pawn_att) != 0 {
                let adj = t.adjacent_files[sq & 7];
                let front = t.passed_mask[color][sq] & adj;
                if (front & enemy_pawns) == 0 {
                    mg += sign * 22;
                    eg += sign * 12;
                }
            }
        }

        // Bishops
        let mut bishops = board.pieces[color][BISHOP];
        let occ_no_q = all_occ ^ board.pieces[color][QUEEN];
        while bishops != 0 {
            let sq = bishops.trailing_zeros() as usize;
            bishops &= bishops - 1;
            let att = bishop_attacks(sq, occ_no_q);
            piece_attacks[color] |= att;
            minor_attacks[color] |= att;

            let mob = (att & mob_mask).count_ones() as usize;
            mg += sign * BISHOP_MOB_MG[mob.min(13)];
            eg += sign * BISHOP_MOB_EG[mob.min(13)];

            if compute_king_safety {
                if (att & enemy_kz) != 0 {
                    attack_count[color] += 1;
                    attack_weight[color] += 2 * (att & enemy_kz).count_ones().min(2) as i32;
                }
                if cannibal && (t.line[sq][enemy_ksq] & enemy_k_bit) != 0 {
                    let between = t.between[sq][enemy_ksq];
                    if between != 0
                        && (between & all_occ) == (between & own_pawns)
                        && (between & own_pawns).count_ones() == 1
                    {
                        attack_weight[color] += 2;
                    }
                }
            }
        }

        // Rooks
        let mut rooks = board.pieces[color][ROOK];
        let occ_no_rq = all_occ ^ board.pieces[color][ROOK] ^ board.pieces[color][QUEEN];
        let rank_7 = if color == WHITE { 6 } else { 1 };
        let rank_8 = if color == WHITE { 7 } else { 0 };
        while rooks != 0 {
            let sq = rooks.trailing_zeros() as usize;
            rooks &= rooks - 1;
            let att = rook_attacks(sq, occ_no_rq);
            piece_attacks[color] |= att;
            rook_att_all[color] |= att;

            let mob = (att & mob_mask).count_ones() as usize;
            mg += sign * ROOK_MOB_MG[mob.min(14)];
            eg += sign * ROOK_MOB_EG[mob.min(14)];

            // Connected rooks
            if (att & board.pieces[color][ROOK]) != 0 {
                mg += sign * 7;
                eg += sign * 4;
            }

            // Open / semi-open file
            let f_mask = t.file_masks[sq & 7];
            if (f_mask & own_pawns) == 0 {
                if (f_mask & enemy_pawns) == 0 {
                    mg += sign * 22;
                    eg += sign * 12;
                } else {
                    mg += sign * 11;
                    eg += sign * 6;
                }
            } else if cannibal
                && compute_king_safety
                && (f_mask & enemy_pawns) == 0
                && ((sq & 7) as i32 - (enemy_ksq & 7) as i32).abs() <= 1
            {
                mg += sign * 10;
                attack_weight[color] += 2;
            }

            if (sq >> 3) == rank_7
                && ((enemy_ksq >> 3) == rank_8 || (enemy_pawns & (RANK_1 << (rank_7 * 8))) != 0)
            {
                mg += sign * 16;
                eg += sign * 28;
            }

            if compute_king_safety && (att & enemy_kz) != 0 {
                attack_count[color] += 1;
                attack_weight[color] += 3 * (att & enemy_kz).count_ones().min(2) as i32;
            }
        }

        // Queens (+ unrevealed Secret Queen)
        let mut queens = board.pieces[color][QUEEN];
        if board.variant == VARIANT_SECRET_QUEEN
            && !board.secret_rev[color]
            && board.secret_sq[color] < 64
        {
            queens |= 1u64 << (board.secret_sq[color] as usize);
        }
        while queens != 0 {
            let sq = queens.trailing_zeros() as usize;
            queens &= queens - 1;
            let att = queen_attacks(sq, all_occ);
            piece_attacks[color] |= att;

            let mob = (att & mob_mask).count_ones() as usize;
            mg += sign * QUEEN_MOB_MG[mob.min(27)];
            eg += sign * QUEEN_MOB_EG[mob.min(27)];

            if compute_king_safety {
                if (att & enemy_kz) != 0 {
                    attack_count[color] += 1;
                    attack_weight[color] += 4 * (att & enemy_kz).count_ones().min(3) as i32;
                }
                if cannibal && (t.line[sq][enemy_ksq] & enemy_k_bit) != 0 {
                    let between = t.between[sq][enemy_ksq];
                    if between != 0
                        && (between & all_occ) == (between & own_pawns)
                        && (between & own_pawns).count_ones() == 1
                    {
                        attack_weight[color] += 3;
                    }
                }
            }
        }

        // 3. Passed Pawns
        let mut pp = p_entry.passed[color];
        while pp != 0 {
            let sq = pp.trailing_zeros() as usize;
            pp &= pp - 1;
            let r = sq >> 3;
            let rel_r = if color == WHITE { r } else { 7 - r };
            let mut p_mg = PASSED_MG[rel_r];
            let mut p_eg = PASSED_EG[rel_r];

            let stop_sq = if color == WHITE { sq + 8 } else { sq - 8 };
            let blocked = (all_occ & (1u64 << stop_sq)) != 0;
            if !blocked && rel_r >= 3 {
                p_mg += (rel_r as i32 - 2) * 5;
                p_eg += (rel_r as i32 - 2) * 12;
            }

            if rel_r >= 3 {
                let factor = (rel_r as i32 - 2) * (rel_r as i32 - 2);
                let my_kd = chebyshev_dist(ksq[color], stop_sq);
                let opp_kd = chebyshev_dist(enemy_ksq, stop_sq);
                p_eg += (opp_kd * 5 - my_kd * 2) * factor / 2;
            }

            if (own_pawn_att & (1u64 << sq)) != 0 {
                p_mg += 11;
                p_eg += 20;
            }

            let f_mask = t.file_masks[sq & 7];
            let behind = if color == WHITE {
                f_mask & ((1u64 << sq) - 1)
            } else {
                f_mask & !((1u64 << (sq + 1)).wrapping_sub(1))
            };
            if (board.pieces[color][ROOK] & behind) != 0 {
                p_mg += 10;
                p_eg += 24;
            } else if (board.pieces[opp][ROOK] & behind) != 0 {
                p_eg -= 18;
            }

            if board.non_pawn_material(opp) == 0 {
                let promo_sq = if color == WHITE { 56 + (sq & 7) } else { sq & 7 };
                let dist_to_promo = (7 - rel_r) as i32 - if rel_r == 1 { 1 } else { 0 };
                let opp_k_dist = chebyshev_dist(enemy_ksq, promo_sq) - if us == opp { 1 } else { 0 };
                if dist_to_promo < opp_k_dist {
                    p_eg += 380;
                }
            }

            mg += sign * p_mg;
            eg += sign * p_eg;
        }
    }

    // 4. King Safety (only active in middlegame; calibrated so we don't hallucinate fake sacrifices!)
    if compute_king_safety {
        for def in 0..2 {
            let att = def ^ 1;
            let def_sign = if def == WHITE { 1 } else { -1 };
            let dk = ksq[def];
            let dk_file = dk & 7;
            let dk_rank = dk >> 3;
            let def_pawns = board.pieces[def][PAWN];
            let att_pawns = board.pieces[att][PAWN];

            let mut shield_mg = 0i32;
            if (def == WHITE && dk_rank <= 1) || (def == BLACK && dk_rank >= 6) {
                let f_start = dk_file.saturating_sub(1);
                let f_end = (dk_file + 1).min(7);
                for f in f_start..=f_end {
                    let fm = t.file_masks[f];
                    let r1 = if def == WHITE { RANK_2 } else { RANK_7 };
                    let r2 = if def == WHITE { RANK_3 } else { RANK_6 };
                    if (def_pawns & fm & r1) != 0 {
                        shield_mg += 14;
                    } else if (def_pawns & fm & r2) != 0 {
                        shield_mg += 6;
                    } else {
                        shield_mg -= 16;
                        if (att_pawns & fm) == 0 {
                            attack_weight[att] += 2;
                        } else {
                            attack_weight[att] += 1;
                        }
                    }
                }
            }
            mg += def_sign * shield_mg;

            // Only apply quadratic King Danger when >= 2 attacking pieces genuinely participate!
            let has_att_queen = board.pieces[att][QUEEN] != 0;
            if attack_count[att] >= 2 {
                let def_ctrl = piece_attacks[def] | p_entry.pawn_attacks[def] | king_attacks(dk);
                let safe_sq = !(board.occ[att] | def_ctrl);
                let knight_chk = knight_attacks(dk) & safe_sq & minor_attacks[att];
                let rook_chk = rook_attacks(dk, all_occ) & safe_sq & rook_att_all[att];
                let bishop_chk = bishop_attacks(dk, all_occ) & safe_sq & minor_attacks[att];

                let mut w = attack_weight[att];
                if knight_chk != 0 { w += 2; }
                if bishop_chk != 0 { w += 2; }
                if rook_chk != 0 { w += 3; }
                if !has_att_queen {
                    w = (w * 3) / 5;
                }
                let clamped = w.clamp(0, 28);
                let danger = (clamped * clamped * 45) / 100;
                mg -= def_sign * danger.min(380);
            }
        }
    }

    // 5. Threats (cleanly scaled)
    for color in 0..2 {
        let opp = color ^ 1;
        let sign = if color == WHITE { 1 } else { -1 };
        let opp_non_pawns = board.occ[opp] & !board.pieces[opp][PAWN] & !board.pieces[opp][KING];
        let pawn_threats = p_entry.pawn_attacks[color] & opp_non_pawns;
        if pawn_threats != 0 {
            let cnt = pawn_threats.count_ones() as i32;
            mg += sign * cnt * 28;
            eg += sign * cnt * 18;
        }
        let minor_on_heavy = minor_attacks[color] & (board.pieces[opp][ROOK] | board.pieces[opp][QUEEN]);
        if minor_on_heavy != 0 {
            let cnt = minor_on_heavy.count_ones() as i32;
            mg += sign * cnt * 20;
            eg += sign * cnt * 16;
        }
        let all_att_us = piece_attacks[color] | p_entry.pawn_attacks[color] | king_attacks(ksq[color]);
        let all_def_opp = piece_attacks[opp] | p_entry.pawn_attacks[opp] | king_attacks(ksq[opp]);
        let hanging = (board.occ[opp] & !board.pieces[opp][KING]) & all_att_us & !all_def_opp;
        if hanging != 0 {
            let cnt = hanging.count_ones() as i32;
            mg += sign * cnt * 14;
            eg += sign * cnt * 12;
        }
    }

    // 6. Royal-capture variants & Schrödinger Quantum Pool Evaluation
    if board.variant == VARIANT_SCHRODINGER {
        let wa = analyze_side(&board.pieces[WHITE], &board.sch[WHITE]);
        let ba = analyze_side(&board.pieces[BLACK], &board.sch[BLACK]);
        let q_bonus = (if wa.can_qm_take_q { 210 } else { 0 }) - (if ba.can_qm_take_q { 210 } else { 0 });
        let r_bonus = (if wa.can_qm_take_r { 45 } else { 0 }) - (if ba.can_qm_take_r { 45 } else { 0 });
        mg += q_bonus + r_bonus;
        eg += q_bonus + r_bonus;
    }

    if is_royal_capture_variant(board.variant) {
        if board.is_sq_attacked_by(ksq[BLACK], WHITE) {
            let bonus = if us == WHITE { 6000 } else { 180 };
            mg += bonus;
            eg += bonus;
        }
        if board.is_sq_attacked_by(ksq[WHITE], BLACK) {
            let bonus = if us == BLACK { 6000 } else { 180 };
            mg -= bonus;
            eg -= bonus;
        }
    }

    // 7. Endgame Mop-Up
    let w_npm = board.non_pawn_material(WHITE);
    let b_npm = board.non_pawn_material(BLACK);
    if b_npm == 0 && board.pieces[BLACK][PAWN] == 0 && w_npm != 0 {
        let bk = ksq[BLACK];
        let edge_r = ((bk >> 3) as i32 - 3).abs().max(((bk >> 3) as i32 - 4).abs());
        let edge_f = ((bk & 7) as i32 - 3).abs().max(((bk & 7) as i32 - 4).abs());
        eg += (edge_r + edge_f) * 14 + (14 - manhattan_dist(ksq[WHITE], bk)) * 6;
    } else if w_npm == 0 && board.pieces[WHITE][PAWN] == 0 && b_npm != 0 {
        let wk = ksq[WHITE];
        let edge_r = ((wk >> 3) as i32 - 3).abs().max(((wk >> 3) as i32 - 4).abs());
        let edge_f = ((wk & 7) as i32 - 3).abs().max(((wk & 7) as i32 - 4).abs());
        eg -= (edge_r + edge_f) * 14 + (14 - manhattan_dist(ksq[BLACK], wk)) * 6;
    }

    // 8. Tapered MG/EG Interpolation
    let mut score = (mg * phase + eg * (MAX_PHASE - phase)) / MAX_PHASE;

    // Opposite-colored bishops endgame scaling
    if phase == 2
        && board.pieces[WHITE][BISHOP].count_ones() == 1
        && board.pieces[BLACK][BISHOP].count_ones() == 1
    {
        let wb_sq = board.pieces[WHITE][BISHOP].trailing_zeros() as usize;
        let bb_sq = board.pieces[BLACK][BISHOP].trailing_zeros() as usize;
        let wb_light = ((wb_sq >> 3) + (wb_sq & 7)) & 1;
        let bb_light = ((bb_sq >> 3) + (bb_sq & 7)) & 1;
        if wb_light != bb_light {
            score = (score * 56) / 100;
        }
    }

    // Drawishness when winning side has 0 pawns and small material edge
    if score > 0 && board.pieces[WHITE][PAWN] == 0 && phase <= 6 {
        let w_mat = (board.pieces[WHITE][KNIGHT].count_ones() * 3
            + board.pieces[WHITE][BISHOP].count_ones() * 3
            + board.pieces[WHITE][ROOK].count_ones() * 5
            + board.pieces[WHITE][QUEEN].count_ones() * 9) as i32;
        let b_mat = (board.pieces[BLACK][KNIGHT].count_ones() * 3
            + board.pieces[BLACK][BISHOP].count_ones() * 3
            + board.pieces[BLACK][ROOK].count_ones() * 5
            + board.pieces[BLACK][QUEEN].count_ones() * 9) as i32;
        if w_mat - b_mat <= 3 {
            score /= 4;
        }
    } else if score < 0 && board.pieces[BLACK][PAWN] == 0 && phase <= 6 {
        let w_mat = (board.pieces[WHITE][KNIGHT].count_ones() * 3
            + board.pieces[WHITE][BISHOP].count_ones() * 3
            + board.pieces[WHITE][ROOK].count_ones() * 5
            + board.pieces[WHITE][QUEEN].count_ones() * 9) as i32;
        let b_mat = (board.pieces[BLACK][KNIGHT].count_ones() * 3
            + board.pieces[BLACK][BISHOP].count_ones() * 3
            + board.pieces[BLACK][ROOK].count_ones() * 5
            + board.pieces[BLACK][QUEEN].count_ones() * 9) as i32;
        if b_mat - w_mat <= 3 {
            score /= 4;
        }
    }

    let tempo = (14 * phase + 8 * (MAX_PHASE - phase)) / MAX_PHASE;
    let pov = if us == WHITE { score } else { -score };
    pov + tempo
}
