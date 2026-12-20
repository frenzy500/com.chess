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

    let has_wk = board.has_king(WHITE);
    let has_bk = board.has_king(BLACK);
    if !has_wk && !has_bk {
        return 0;
    }
    if !has_wk {
        return if us == WHITE { -MATE_SCORE } else { MATE_SCORE };
    }
    if !has_bk {
        return if us == BLACK { -MATE_SCORE } else { MATE_SCORE };
    }

    // Insufficient material quick draw check (skip in pre-drop Trapdoor if either King is on the rim!)
    let td_rim_king = board.variant == VARIANT_TRAPDOOR
        && board.trap_plies_left > 0
        && ((board.pieces[WHITE][KING] | board.pieces[BLACK][KING]) & OUTER_RING_BB) != 0;
    let all_pawns = board.pieces[WHITE][PAWN] | board.pieces[BLACK][PAWN];
    let all_majors = board.pieces[WHITE][ROOK]
        | board.pieces[BLACK][ROOK]
        | board.pieces[WHITE][QUEEN]
        | board.pieces[BLACK][QUEEN];
    if all_pawns == 0
        && all_majors == 0
        && !td_rim_king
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
    let td_no_lazy = board.variant == VARIANT_TRAPDOOR
        && (board.trap_plies_left == 0 || board.trap_plies_left <= 14);
    if !is_royal_capture_variant(board.variant)
        && !td_no_lazy
        && alpha > -MATE_THRESHOLD
        && beta < MATE_THRESHOLD
    {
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
            let skip_rim_shield = board.variant == VARIANT_TRAPDOOR
                && board.trap_plies_left > 0
                && ((def == WHITE && dk_rank == 0) || (def == BLACK && dk_rank == 7));
            if !skip_rim_shield && ((def == WHITE && dk_rank <= 1) || (def == BLACK && dk_rank >= 6)) {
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
            let bonus = if us == WHITE { 360 } else { 160 };
            mg += bonus;
            eg += bonus;
        }
        if board.is_sq_attacked_by(ksq[WHITE], BLACK) {
            let bonus = if us == BLACK { 360 } else { 160 };
            mg -= bonus;
            eg -= bonus;
        }
    }

    // 6b. Dual-Phase World-Class Trapdoor Chess Evaluation
    if board.variant == VARIANT_TRAPDOOR {
        let (td_mg, td_eg) = evaluate_trapdoor(board, &p_entry, &piece_attacks, ksq);
        mg += td_mg;
        eg += td_eg;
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

    let tempo = (5 * phase + 3 * (MAX_PHASE - phase)) / MAX_PHASE;
    let pov = if us == WHITE { score } else { -score };
    pov + tempo
}

// ============================================================================
// WORLD-CLASS DUAL-PHASE TRAPDOOR CHESS EVALUATOR
// ============================================================================
#[inline]
fn evaluate_trapdoor(
    board: &Board,
    p_entry: &PawnEntry,
    piece_attacks: &[u64; 2],
    ksq: [usize; 2],
) -> (i32, i32) {
    let mut mg = 0i32;
    let mut eg = 0i32;
    let us = board.side;
    let all_occ = board.all_occ;

    if board.trap_plies_left > 0 {
        // ---- PHASE A: PRE-DROP (plies_left = 1..=24) ----
        let plies = board.trap_plies_left as i32;
        let turns_left = [
            (plies + if us == WHITE { 1 } else { 0 }) / 2,
            (plies + if us == BLACK { 1 } else { 0 }) / 2,
        ];
        let rim_king = [
            ((1u64 << ksq[WHITE]) & OUTER_RING_BB) != 0,
            ((1u64 << ksq[BLACK]) & OUTER_RING_BB) != 0,
        ];
        let doomed_king = [
            rim_king[WHITE] && turns_left[WHITE] == 0,
            rim_king[BLACK] && turns_left[BLACK] == 0,
        ];

        // Exact King Rim Survival & Trap Solver
        for c in 0..2 {
            let opp = c ^ 1;
            let sign = if c == WHITE { 1 } else { -1 };
            let my_turns = turns_left[c];
            let k = ksq[c];

            if rim_king[c] {
                if doomed_king[c] {
                    if !doomed_king[opp] {
                        mg -= sign * 18000;
                        eg -= sign * 18000;
                    }
                    continue;
                }

                let enemy_ctrl =
                    piece_attacks[opp] | p_entry.pawn_attacks[opp] | king_attacks(ksq[opp]);
                let inner_esc = king_attacks(k) & INNER_6X6_BB;
                let safe_esc = (inner_esc & !board.occ[c] & !enemy_ctrl).count_ones() as i32;
                let own_block = (inner_esc & board.occ[c]).count_ones() as i32;
                let enemy_cut = (inner_esc & enemy_ctrl).count_ones() as i32;

                let base_pen = match my_turns {
                    1 => 460,
                    2 => 240,
                    3 => 135,
                    4 => 95,
                    5..=6 => 70,
                    7..=9 => 44,
                    _ => 24,
                };
                let mut k_pen = base_pen;

                if safe_esc == 0 {
                    k_pen += match my_turns {
                        1 => 4200,
                        2 => 1600,
                        3 => 720,
                        4..=6 => 280,
                        _ => 90,
                    };
                } else if safe_esc == 1 {
                    k_pen += match my_turns {
                        1 => 780,
                        2 => 380,
                        3 => 190,
                        4..=6 => 80,
                        _ => 25,
                    };
                }

                // Reward opponent cutting off our rim King's inner exits & penalize self-blocking
                k_pen += enemy_cut * if my_turns <= 3 { 88 } else if my_turns <= 6 { 40 } else { 14 };
                k_pen += own_block * if my_turns <= 3 { 52 } else if my_turns <= 6 { 22 } else { 8 };

                // Corner kings (a1/h1/a8/h8) only have ONE inner square (b2/g2/b7/g7) — huge trap risk!
                if k == 0 || k == 7 || k == 56 || k == 63 {
                    k_pen += if my_turns <= 4 { 260 } else { 75 };
                }

                mg -= sign * k_pen;
                eg -= sign * k_pen;
            } else {
                // King ALREADY safely inside the 6x6 inner board!
                let safe_bonus = if my_turns <= 4 { 75 } else if my_turns <= 8 { 48 } else { 26 };
                mg += sign * safe_bonus;
                eg += sign * (safe_bonus / 2);

                // Inner pawn shelter directly in front of safe inner King
                let kf = k & 7;
                let kr = k >> 3;
                let front_r = if c == WHITE { kr + 1 } else { kr.saturating_sub(1) };
                if front_r >= 1 && front_r <= 6 {
                    let f_lo = kf.saturating_sub(1).max(1);
                    let f_hi = (kf + 1).min(6);
                    let mut sh = 0i32;
                    for f in f_lo..=f_hi {
                        if (board.pieces[c][PAWN] & (1u64 << (front_r * 8 + f))) != 0 {
                            sh += 12;
                        }
                    }
                    mg += sign * sh;
                }
            }

            // Exact Rim-Piece Evacuation Budget Accounting!
            let mut rim_vals = [0i32; 16];
            let mut rim_len = 0usize;
            let mut trapped_rim_pen = 0i32;

            // a/h-file pawns CANNOT step off the outer ring without capturing diagonally onto b/g!
            let edge_pawns = board.pieces[c][PAWN] & (FILE_A | FILE_H);
            let mut ep = edge_pawns;
            while ep != 0 {
                let sq = ep.trailing_zeros() as usize;
                ep &= ep - 1;
                let can_cap_in = (pawn_attacks(c, sq) & INNER_6X6_BB & board.occ[opp]) != 0;
                let doom_pen = if can_cap_in {
                    if my_turns <= 3 { 45 } else { 20 }
                } else if my_turns <= 3 {
                    92
                } else if my_turns <= 6 {
                    78
                } else if my_turns <= 10 {
                    58
                } else {
                    36
                };
                mg -= sign * doom_pen;
                eg -= sign * doom_pen;
            }

            // Collect non-King, non-a/h-pawn pieces standing on OUTER_RING_BB
            for pt in [QUEEN, ROOK, BISHOP, KNIGHT] {
                let mut bb = board.pieces[c][pt] & OUTER_RING_BB;
                let base_v = match pt {
                    QUEEN => 940,
                    ROOK => 510,
                    BISHOP => 330,
                    _ => 345,
                };
                while bb != 0 {
                    let sq = bb.trailing_zeros() as usize;
                    bb &= bb - 1;
                    if rim_len < 16 {
                        rim_vals[rim_len] = base_v;
                        rim_len += 1;
                    }
                    // Extra penalty if piece has ZERO immediate inner squares to escape to (needs 2+ tempos!)
                    let att = match pt {
                        QUEEN => queen_attacks(sq, all_occ),
                        ROOK => rook_attacks(sq, all_occ),
                        BISHOP => bishop_attacks(sq, all_occ),
                        _ => knight_attacks(sq),
                    };
                    if (att & INNER_6X6_BB & !board.occ[c]) == 0 {
                        trapped_rim_pen += if my_turns <= 4 {
                            (base_v * 32) / 100
                        } else if my_turns <= 8 {
                            (base_v * 14) / 100
                        } else {
                            22
                        };
                    }
                    // Corner rooks (a1/h1/a8/h8) are notoriously hard to rescue
                    if pt == ROOK && (sq == 0 || sq == 7 || sq == 56 || sq == 63) {
                        trapped_rim_pen += if my_turns <= 5 { 68 } else { 24 };
                    }
                }
            }

            // Sort rim_vals descending (tiny insertion sort)
            for i in 1..rim_len {
                let key = rim_vals[i];
                let mut j = i;
                while j > 0 && rim_vals[j - 1] < key {
                    rim_vals[j] = rim_vals[j - 1];
                    j -= 1;
                }
                rim_vals[j] = key;
            }

            let king_need = if rim_king[c] { 1 } else { 0 };
            let spare_turns = (my_turns - king_need).max(0) as usize;
            let mut evac_pen = trapped_rim_pen;

            for i in 0..rim_len {
                let val = rim_vals[i];
                if i >= spare_turns {
                    // Mathematically CANNOT all evacuate before drop!
                    let pct = match my_turns {
                        0..=2 => 92,
                        3..=4 => 84,
                        5..=7 => 70,
                        8..=10 => 48,
                        _ => 26,
                    };
                    evac_pen += (val * pct) / 100;
                } else {
                    // Tempo tax for still needing to evacuate off the outer ring
                    let pct = match my_turns {
                        0..=1 => 34,
                        2 => 24,
                        3 => 16,
                        4..=6 => 10,
                        _ => 5,
                    };
                    evac_pen += (val * pct) / 100;
                }
            }

            mg -= sign * evac_pen;
            eg -= sign * ((evac_pen * 85) / 100);

            // Knights thrive in the impending 6x6 board + reward pieces already anchored in 4x4 core
            let kn_cnt = board.pieces[c][KNIGHT].count_ones() as i32;
            mg += sign * kn_cnt * 24;
            eg += sign * kn_cnt * 28;

            let inner_minors_majors =
                (board.occ[c] & !board.pieces[c][PAWN] & !board.pieces[c][KING] & INNER_CORE_4X4_BB)
                    .count_ones() as i32;
            mg += sign * inner_minors_majors * 12;
        }
    } else {
        // ---- PHASE B: POST-DROP 6x6 INNER BOARD (b2..g7, promo on ranks 7 & 2!) ----
        for c in 0..2 {
            let opp = c ^ 1;
            let sign = if c == WHITE { 1 } else { -1 };
            let enemy_ksq = ksq[opp];

            // 1. 6x6 Piece Value Rebalancing (Knights dominate cramped 6x6!)
            let kn_cnt = board.pieces[c][KNIGHT].count_ones() as i32;
            let bi_cnt = board.pieces[c][BISHOP].count_ones() as i32;
            let rk_cnt = board.pieces[c][ROOK].count_ones() as i32;
            mg += sign * (kn_cnt * 52 - bi_cnt * 14 - rk_cnt * 22);
            eg += sign * (kn_cnt * 42 - bi_cnt * 10);

            // 2. 6x6 Center Dominance & New-Corner Penalty (b2, g2, b7, g7)
            let non_pk = board.occ[c] & !board.pieces[c][PAWN] & !board.pieces[c][KING];
            let c2 = (non_pk & INNER_CENTER_2X2_BB).count_ones() as i32;
            let c4 = (non_pk & INNER_CORE_4X4_BB).count_ones() as i32;
            let corners = (non_pk & INNER_CORNERS_6X6_BB).count_ones() as i32;
            mg += sign * (c2 * 22 + c4 * 10 - corners * 30);
            eg += sign * (c2 * 14 + c4 * 6 - corners * 22);

            // 3. Accelerated 6x6 Pawn Promotion Race (White promotes on RANK_7, Black on RANK_2!)
            let pre_promo_rank = if c == WHITE { RANK_6 } else { RANK_3 };
            let two_step_rank = if c == WHITE { RANK_5 } else { RANK_4 };

            // Immediate promotion-rank pawns (even non-passed!) create huge tactical pressure on 6x6
            let near_pawns = (board.pieces[c][PAWN] & pre_promo_rank).count_ones() as i32;
            mg += sign * near_pawns * 55;
            eg += sign * near_pawns * 95;

            let mut pp = p_entry.passed[c] & INNER_6X6_BB;
            while pp != 0 {
                let sq = pp.trailing_zeros() as usize;
                pp &= pp - 1;
                let bit = 1u64 << sq;
                let f = sq & 7;
                let r = sq >> 3;
                let stop_sq = if c == WHITE { sq + 8 } else { sq - 8 };
                let blocked = (all_occ & (1u64 << stop_sq)) != 0;

                if (bit & pre_promo_rank) != 0 {
                    // 1 STEP FROM QUEENING ON 6x6!!
                    mg += sign * if blocked { 125 } else { 195 };
                    eg += sign * if blocked { 230 } else { 365 };
                } else if (bit & two_step_rank) != 0 {
                    // 2 STEPS FROM QUEENING ON 6x6!
                    mg += sign * if blocked { 45 } else { 78 };
                    eg += sign * if blocked { 95 } else { 145 };
                }

                // Exact 6x6 Unstoppable Pawn Rule when opponent has no non-pawn material
                if board.non_pawn_material(opp) == 0 {
                    let promo_sq = if c == WHITE { 48 + f } else { 8 + f };
                    let on_start = (c == WHITE && r == 1) || (c == BLACK && r == 6);
                    let steps = if c == WHITE {
                        (6 - r as i32) - if on_start { 1 } else { 0 }
                    } else {
                        (r as i32 - 1) - if on_start { 1 } else { 0 }
                    };
                    let opp_k_dist = chebyshev_dist(enemy_ksq, promo_sq) - if us == opp { 1 } else { 0 };
                    if steps < opp_k_dist {
                        eg += sign * 480;
                    }
                }
            }
        }

        // 4. 6x6 Endgame Mop-Up (drive lone losing King to b/g files, ranks 2/7 & 6x6 corners!)
        let w_npm = board.non_pawn_material(WHITE);
        let b_npm = board.non_pawn_material(BLACK);
        if b_npm == 0 && board.pieces[BLACK][PAWN] == 0 && w_npm != 0 {
            let bk = ksq[BLACK];
            let on_edge = ((1u64 << bk) & INNER_EDGE_6X6_BB) != 0;
            let on_corner = ((1u64 << bk) & INNER_CORNERS_6X6_BB) != 0;
            eg += (if on_edge { 34 } else { 0 })
                + (if on_corner { 44 } else { 0 })
                + (10 - manhattan_dist(ksq[WHITE], bk)).max(0) * 10;
        } else if w_npm == 0 && board.pieces[WHITE][PAWN] == 0 && b_npm != 0 {
            let wk = ksq[WHITE];
            let on_edge = ((1u64 << wk) & INNER_EDGE_6X6_BB) != 0;
            let on_corner = ((1u64 << wk) & INNER_CORNERS_6X6_BB) != 0;
            eg -= (if on_edge { 34 } else { 0 })
                + (if on_corner { 44 } else { 0 })
                + (10 - manhattan_dist(ksq[BLACK], wk)).max(0) * 10;
        }
    }

    (mg, eg)
}
