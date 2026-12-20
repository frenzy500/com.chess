use crate::attacks::*;
use crate::board::Board;
use crate::eval::{evaluate, evaluate_lazy, PawnTable};
use crate::movegen::{generate_legal_moves, generate_pseudo_moves};
use crate::pst::SEE_VALUE;
use crate::tt::*;
use crate::types::*;

const MAX_HIST: i32 = 16384;
const CORR_SIZE: usize = 16384;
const CORR_MASK: usize = CORR_SIZE - 1;
const CORR_GRAIN: i32 = 256;
const CORR_MAX: i32 = CORR_GRAIN * 32;

const MVV_LVA: [[i32; 7]; 6] = [
    [105, 205, 305, 405, 505, 605, 0],
    [104, 204, 304, 404, 504, 604, 0],
    [103, 203, 303, 403, 503, 603, 0],
    [102, 202, 302, 402, 502, 602, 0],
    [101, 201, 301, 401, 501, 601, 0],
    [100, 200, 300, 400, 500, 600, 0],
];

#[derive(Copy, Clone, Default)]
struct StackEntry {
    static_eval: i32,
    mv: Move,
    moved_piece: usize,
    excluded: Move,
    killers: [Move; 2],
}

#[derive(Clone, Debug)]
pub struct CandidateMove {
    pub mv: Move,
    pub score: i32,
    pub pv: Vec<Move>,
}

#[derive(Clone, Debug)]
pub struct SearchResult {
    pub best_move: Move,
    pub eval_cp: i32,
    pub depth: u32,
    pub seldepth: u32,
    pub nodes: u64,
    pub elapsed_ms: f64,
    pub pv: Vec<Move>,
    pub candidates: Vec<CandidateMove>,
}

pub struct Searcher {
    pub tt: TranspositionTable,
    pub pawn_tt: PawnTable,
    butterfly: Box<[[[i16; 64]; 64]; 2]>,
    cap_hist: Box<[[[[i16; 6]; 64]; 6]; 2]>,
    cont_hist: Vec<i16>, // [384 * 384]
    corr_hist: Vec<i16>, // [2 * CORR_SIZE] Pawn-structure Correction History!
    countermoves: Box<[[[Move; 64]; 64]; 2]>,
    lmr_table: [[i32; 64]; 64],
    stack: [StackEntry; MAX_PLY + 4],
    pv_table: [[Move; MAX_PLY]; MAX_PLY],
    pv_len: [usize; MAX_PLY],
    nodes: u64,
    seldepth: u32,
    start_ms: f64,
    hard_deadline: f64,
    soft_deadline: f64,
    stopped: bool,
    now_fn: fn() -> f64,
    root_dice_mask: u8,
    root_dice_castle: bool,
    multi_pv_exclude: Vec<Move>,
}

impl Searcher {
    pub fn new(tt_mb: usize, now_fn: fn() -> f64) -> Self {
        let mut lmr_table = [[0i32; 64]; 64];
        for d in 1..64 {
            for m in 1..64 {
                let r = 0.75 + (d as f64).ln() * (m as f64).ln() / 2.28;
                lmr_table[d][m] = (r as i32).max(0);
            }
        }
        Self {
            tt: TranspositionTable::new(tt_mb),
            pawn_tt: PawnTable::new(),
            butterfly: Box::new([[[0i16; 64]; 64]; 2]),
            cap_hist: Box::new([[[[0i16; 6]; 64]; 6]; 2]),
            cont_hist: vec![0i16; 384 * 384],
            corr_hist: vec![0i16; 2 * CORR_SIZE],
            countermoves: Box::new([[[Move::NONE; 64]; 64]; 2]),
            lmr_table,
            stack: [StackEntry::default(); MAX_PLY + 4],
            pv_table: [[Move::NONE; MAX_PLY]; MAX_PLY],
            pv_len: [0; MAX_PLY],
            nodes: 0,
            seldepth: 0,
            start_ms: 0.0,
            hard_deadline: 0.0,
            soft_deadline: 0.0,
            stopped: false,
            now_fn,
            root_dice_mask: 0x3F,
            root_dice_castle: true,
            multi_pv_exclude: Vec::new(),
        }
    }

    pub fn clear_all(&mut self) {
        self.tt.clear();
        self.pawn_tt.clear();
        self.age_heuristics(true);
    }

    fn age_heuristics(&mut self, full_clear: bool) {
        for c in 0..2 {
            for f in 0..64 {
                for t in 0..64 {
                    if full_clear {
                        self.butterfly[c][f][t] = 0;
                        self.countermoves[c][f][t] = Move::NONE;
                    } else {
                        self.butterfly[c][f][t] /= 2;
                    }
                }
            }
            for p in 0..6 {
                for sq in 0..64 {
                    for cp in 0..6 {
                        if full_clear {
                            self.cap_hist[c][p][sq][cp] = 0;
                        } else {
                            self.cap_hist[c][p][sq][cp] /= 2;
                        }
                    }
                }
            }
        }
        if full_clear {
            self.cont_hist.fill(0);
            self.corr_hist.fill(0);
        } else {
            for v in self.cont_hist.iter_mut() {
                *v /= 2;
            }
            for v in self.corr_hist.iter_mut() {
                *v = ((*v as i32 * 3) / 4) as i16;
            }
        }
    }

    #[inline(always)]
    fn check_time(&mut self) -> bool {
        if self.stopped {
            return true;
        }
        if (self.nodes & 2047) == 0 && (self.now_fn)() >= self.hard_deadline {
            self.stopped = true;
        }
        self.stopped
    }

    #[inline(always)]
    fn update_i16_hist(slot: &mut i16, bonus: i32) {
        let cur = *slot as i32;
        let b = bonus.clamp(-MAX_HIST, MAX_HIST);
        let next = cur + b - (cur * b.abs()) / MAX_HIST;
        *slot = next.clamp(-MAX_HIST, MAX_HIST) as i16;
    }

    #[inline(always)]
    fn get_conthist(&self, prev_pc: usize, prev_to: usize, pc: usize, to: usize) -> i32 {
        if prev_pc >= 6 || prev_to >= 64 || pc >= 6 || to >= 64 {
            return 0;
        }
        let idx = (prev_pc * 64 + prev_to) * 384 + (pc * 64 + to);
        unsafe { *self.cont_hist.get_unchecked(idx) as i32 }
    }

    #[inline(always)]
    fn update_conthist(&mut self, prev_pc: usize, prev_to: usize, pc: usize, to: usize, bonus: i32) {
        if prev_pc >= 6 || prev_to >= 64 || pc >= 6 || to >= 64 {
            return;
        }
        let idx = (prev_pc * 64 + prev_to) * 384 + (pc * 64 + to);
        let slot = unsafe { self.cont_hist.get_unchecked_mut(idx) };
        Self::update_i16_hist(slot, bonus);
    }

    #[inline(always)]
    fn corr_index(board: &Board) -> usize {
        let mut h = board.pawn_hash as usize;
        if board.variant == VARIANT_SECRET_QUEEN {
            let s0 = if board.secret_rev[WHITE] { 64 } else { board.secret_sq[WHITE] as usize };
            let s1 = if board.secret_rev[BLACK] { 64 } else { board.secret_sq[BLACK] as usize };
            h ^= s0.wrapping_mul(1009) ^ s1.wrapping_mul(65537);
        } else if board.variant == VARIANT_TRAPDOOR {
            h ^= (board.trap_plies_left as usize).wrapping_mul(131071);
        }
        board.side * CORR_SIZE + (h & CORR_MASK)
    }

    #[inline(always)]
    fn correct_eval(&self, board: &Board, raw_eval: i32) -> i32 {
        let idx = Self::corr_index(board);
        let corr = unsafe { *self.corr_hist.get_unchecked(idx) as i32 };
        (raw_eval + corr / CORR_GRAIN).clamp(-MATE_THRESHOLD + 1, MATE_THRESHOLD - 1)
    }

    #[inline(always)]
    fn update_corr_hist(&mut self, board: &Board, diff: i32, depth: i32) {
        let idx = Self::corr_index(board);
        let weight = (depth + 1).min(16);
        let scaled_diff = diff * CORR_GRAIN;
        let slot = unsafe { self.corr_hist.get_unchecked_mut(idx) };
        let cur = *slot as i32;
        let next = (cur * (256 - weight) + scaled_diff * weight) / 256;
        *slot = next.clamp(-CORR_MAX, CORR_MAX) as i16;
    }

    #[inline(always)]
    fn self_cap_gives_check(board: &Board, mv: Move) -> bool {
        let us = board.side;
        let them = us ^ 1;
        let ek = board.king_sq(them);
        if ek >= 64 {
            return false;
        }
        let from = mv.from();
        let to = mv.to();
        let pt = if mv.is_promo() {
            mv.promo_piece()
        } else {
            board.mailbox[from] as usize
        };
        let occ_after = board.all_occ ^ (1u64 << from);
        let to_bit = 1u64 << to;

        let direct = match pt {
            PAWN => (pawn_attacks(them, ek) & to_bit) != 0,
            KNIGHT => (knight_attacks(ek) & to_bit) != 0,
            BISHOP => (bishop_attacks(ek, occ_after) & to_bit) != 0,
            ROOK => (rook_attacks(ek, occ_after) & to_bit) != 0,
            QUEEN => (queen_attacks(ek, occ_after) & to_bit) != 0,
            _ => false,
        };
        if direct {
            return true;
        }

        let t = tables();
        if (t.line[from][ek] & (1u64 << from)) != 0 {
            let bq = (board.pieces[us][BISHOP] | board.pieces[us][QUEEN]) & !(1u64 << from);
            let rq = (board.pieces[us][ROOK] | board.pieces[us][QUEEN]) & !(1u64 << from);
            if (bishop_attacks(ek, occ_after) & bq) != 0 || (rook_attacks(ek, occ_after) & rq) != 0 {
                return true;
            }
        }
        false
    }

    fn score_moves(
        &self,
        board: &Board,
        list: &MoveList,
        scores: &mut [i32; MAX_MOVES],
        tt_move: Move,
        ply: usize,
    ) {
        let us = board.side;
        let killer0 = self.stack[ply].killers[0];
        let killer1 = self.stack[ply].killers[1];
        let (prev_mv, prev_pc) = if ply > 0 {
            (self.stack[ply - 1].mv, self.stack[ply - 1].moved_piece)
        } else {
            (Move::NONE, 6)
        };
        let (prev2_mv, prev2_pc) = if ply > 1 {
            (self.stack[ply - 2].mv, self.stack[ply - 2].moved_piece)
        } else {
            (Move::NONE, 6)
        };
        let counter = if !prev_mv.is_none() {
            self.countermoves[us][prev_mv.from()][prev_mv.to()]
        } else {
            Move::NONE
        };
        let cannibal = is_self_capture_variant(board.variant);
        let td_pre_drop = board.variant == VARIANT_TRAPDOOR && board.trap_plies_left > 0;
        let td_plies = board.trap_plies_left;
        let enemy_k = board.king_sq(us ^ 1);
        let enemy_rim_esc = if td_pre_drop && enemy_k < 64 && ((1u64 << enemy_k) & OUTER_RING_BB) != 0 {
            king_attacks(enemy_k) & INNER_6X6_BB
        } else {
            0u64
        };

        for i in 0..list.len {
            let mv = list.moves[i];
            if mv == tt_move {
                scores[i] = 2_000_000;
                continue;
            }

            let from = mv.from();
            let to = mv.to();
            let raw_att = board.eff_piece_at(from);
            let att_pc = piece_to_hist_idx(raw_att);

            if mv.is_capture() {
                let raw_cap = if mv.flag() == FLAG_EN_PASSANT {
                    let ep_cap_sq = if us == WHITE { to - 8 } else { to + 8 };
                    board.eff_piece_at(ep_cap_sq)
                } else {
                    board.eff_piece_at(to)
                };
                if raw_cap == KING {
                    scores[i] = 1_950_000;
                    continue;
                }
                let cap_pc = piece_to_hist_idx(raw_cap);
                let is_self = cannibal && mv.flag() != FLAG_EN_PASSANT && (board.occ[us] & (1u64 << to)) != 0;
                if is_self {
                    if mv.is_promo() && mv.promo_piece() == QUEEN {
                        scores[i] = 980_000;
                    } else if mv == killer0 {
                        scores[i] = 895_000;
                    } else if mv == killer1 {
                        scores[i] = 875_000;
                    } else if Self::self_cap_gives_check(board, mv) {
                        let bh = self.butterfly[us][from][to] as i32;
                        scores[i] = 420_000 + bh - SEE_VALUE[raw_cap];
                    } else {
                        let bh = self.butterfly[us][from][to] as i32;
                        scores[i] = -240_000 + bh - SEE_VALUE[raw_cap] * 2;
                    }
                } else {
                    let mvv = MVV_LVA[att_pc][cap_pc] * 64;
                    let ch = self.cap_hist[us][att_pc][to][cap_pc] as i32;
                    let promo_bonus = if mv.is_promo() && mv.promo_piece() == QUEEN { 150_000 } else { 0 };
                    let good_see = SEE_VALUE[raw_cap] >= SEE_VALUE[raw_att] || board.see_ge(mv, 0);
                    if good_see {
                        scores[i] = 1_000_000 + mvv + ch + promo_bonus;
                    } else {
                        scores[i] = -100_000 + mvv + ch + promo_bonus;
                    }
                }
            } else if mv.is_promo() {
                scores[i] = if mv.promo_piece() == QUEEN {
                    1_050_000
                } else if mv.promo_piece() == KNIGHT {
                    940_000
                } else {
                    -50_000
                };
            } else if mv == killer0 {
                scores[i] = 900_000;
            } else if mv == killer1 {
                scores[i] = 880_000;
            } else if mv == counter {
                scores[i] = 860_000;
            } else {
                let mut h = self.butterfly[us][from][to] as i32;
                if !prev_mv.is_none() {
                    h += self.get_conthist(prev_pc, prev_mv.to(), att_pc, to);
                }
                if !prev2_mv.is_none() {
                    h += self.get_conthist(prev2_pc, prev2_mv.to(), att_pc, to) / 2;
                }
                if td_pre_drop {
                    let from_rim = (OUTER_RING_BB & (1u64 << from)) != 0;
                    let to_inner = (INNER_6X6_BB & (1u64 << to)) != 0;
                    if raw_att == KING {
                        if from_rim && to_inner {
                            h += if td_plies <= 6 {
                                420_000
                            } else if td_plies <= 12 {
                                150_000
                            } else {
                                45_000
                            };
                        } else if !from_rim && !to_inner && td_plies <= 6 {
                            h -= 320_000;
                        }
                    } else if from_rim && to_inner && td_plies <= 10 {
                        let evac_boost = match raw_att {
                            QUEEN => 185_000,
                            ROOK => 130_000,
                            BISHOP | KNIGHT => 85_000,
                            _ => 12_000,
                        };
                        h += if td_plies <= 4 { evac_boost } else { evac_boost / 2 };
                    } else if !from_rim && !to_inner && td_plies <= 4 {
                        h -= 90_000;
                    }
                    if enemy_rim_esc != 0 && (enemy_rim_esc & (1u64 << to)) != 0 && td_plies <= 8 {
                        h += 55_000;
                    }
                }
                scores[i] = h;
            }
        }
    }

    #[inline(always)]
    fn pick_next(list: &mut MoveList, scores: &mut [i32; MAX_MOVES], start: usize) -> (Move, i32) {
        let mut best_i = start;
        let mut best_s = scores[start];
        for i in (start + 1)..list.len {
            if scores[i] > best_s {
                best_s = scores[i];
                best_i = i;
            }
        }
        if best_i != start {
            list.moves.swap(start, best_i);
            scores.swap(start, best_i);
        }
        (list.moves[start], best_s)
    }

    fn qsearch(&mut self, board: &mut Board, mut alpha: i32, beta: i32, ply: usize) -> i32 {
        self.nodes += 1;
        if (ply as u32) > self.seldepth {
            self.seldepth = ply as u32;
        }
        if self.check_time() {
            return 0;
        }

        let us = board.side;
        let them = us ^ 1;
        let has_us_k = board.has_king(us);
        let has_them_k = board.has_king(them);
        if !has_us_k && !has_them_k {
            return 0;
        }
        if !has_us_k {
            return -MATE_SCORE + ply as i32;
        }
        if !has_them_k {
            return MATE_SCORE - ply as i32;
        }
        if ply >= MAX_PLY - 2 {
            let raw = evaluate(board, &mut self.pawn_tt);
            return self.correct_eval(board, raw);
        }

        let royal_cap = is_royal_capture_variant(board.variant);
        let in_check = !royal_cap && board.in_check(us);

        let tt_hit = self.tt.probe(board.hash);
        let mut tt_move = Move::NONE;
        if let Some(entry) = tt_hit {
            tt_move = Move(entry.best_move);
            let tt_score = score_from_tt(entry.score as i32, ply);
            let b = entry.bound();
            if b == BOUND_EXACT
                || (b == BOUND_LOWER && tt_score >= beta)
                || (b == BOUND_UPPER && tt_score <= alpha)
            {
                return tt_score;
            }
        }

        let mut best_score;
        let stand_pat;
        if !in_check {
            let raw = evaluate_lazy(board, &mut self.pawn_tt, alpha, beta);
            stand_pat = self.correct_eval(board, raw);
            best_score = stand_pat;
            if stand_pat >= beta {
                return stand_pat;
            }
            if stand_pat > alpha {
                alpha = stand_pat;
            }
        } else {
            stand_pat = -INF_SCORE;
            best_score = -INF_SCORE;
        }

        let mut list = MoveList::new();
        generate_pseudo_moves(board, &mut list, !in_check, 0x3F, false);

        let mut scores = [0i32; MAX_MOVES];
        let cannibal = is_self_capture_variant(board.variant);

        for i in 0..list.len {
            let mv = list.moves[i];
            if mv == tt_move {
                scores[i] = 2_000_000;
                continue;
            }
            let att_pc = piece_to_hist_idx(board.eff_piece_at(mv.from()));
            if mv.is_capture() {
                let raw_cap = if mv.flag() == FLAG_EN_PASSANT {
                    let ep_cap_sq = if us == WHITE { mv.to() - 8 } else { mv.to() + 8 };
                    board.eff_piece_at(ep_cap_sq)
                } else {
                    board.eff_piece_at(mv.to())
                };
                if raw_cap == KING {
                    scores[i] = 1_950_000;
                } else if cannibal && mv.flag() != FLAG_EN_PASSANT && (board.occ[us] & (1u64 << mv.to())) != 0 {
                    scores[i] = 200_000 - SEE_VALUE[raw_cap];
                } else {
                    scores[i] = 1_000_000 + MVV_LVA[att_pc][piece_to_hist_idx(raw_cap)] * 64;
                }
            } else if mv.is_promo() {
                scores[i] = 1_050_000;
            } else {
                scores[i] = self.butterfly[us][mv.from()][mv.to()] as i32;
            }
        }

        let mut legal_moves = 0;
        let alpha_orig = alpha;
        let mut best_move = Move::NONE;

        for i in 0..list.len {
            let (mv, _) = Self::pick_next(&mut list, &mut scores, i);

            if !in_check {
                let is_self = cannibal && mv.is_capture() && mv.flag() != FLAG_EN_PASSANT && (board.occ[us] & (1u64 << mv.to())) != 0;
                if is_self {
                    if !mv.is_promo() && !Self::self_cap_gives_check(board, mv) {
                        continue;
                    }
                } else {
                    if !mv.is_promo() {
                        let raw_cap = if mv.flag() == FLAG_EN_PASSANT {
                            let ep_cap_sq = if us == WHITE { mv.to() - 8 } else { mv.to() + 8 };
                            board.eff_piece_at(ep_cap_sq)
                        } else {
                            board.eff_piece_at(mv.to())
                        };
                        if raw_cap != KING && stand_pat + SEE_VALUE[raw_cap] + 200 < alpha {
                            continue;
                        }
                        let raw_att = board.eff_piece_at(mv.from());
                        if SEE_VALUE[raw_cap] < SEE_VALUE[raw_att] && !board.see_ge(mv, 0) {
                            continue;
                        }
                    } else if !board.see_ge(mv, 0) {
                        continue;
                    }
                }
            }

            let undo = board.make_move(mv);
            let td_dropped = board.variant == VARIANT_TRAPDOOR
                && undo.trap_plies_left == 1
                && board.trap_plies_left == 0;
            if !royal_cap && !td_dropped && board.in_check(us) {
                board.unmake_move(mv, &undo);
                continue;
            }
            legal_moves += 1;

            let sc = -self.qsearch(board, -beta, -alpha, ply + 1);
            board.unmake_move(mv, &undo);

            if self.stopped {
                return 0;
            }

            if sc > best_score {
                best_score = sc;
                if sc > alpha {
                    alpha = sc;
                    best_move = mv;
                    if alpha >= beta {
                        break;
                    }
                }
            }
        }

        if in_check && legal_moves == 0 {
            return -MATE_SCORE + ply as i32;
        }

        let bound = if best_score >= beta {
            BOUND_LOWER
        } else if best_score > alpha_orig {
            BOUND_EXACT
        } else {
            BOUND_UPPER
        };
        let se = if in_check { 0 } else { stand_pat };
        self.tt.store(board.hash, best_move, best_score, se, 0, bound, ply);
        best_score
    }

    fn negamax<const PV: bool>(
        &mut self,
        board: &mut Board,
        mut depth: i32,
        mut alpha: i32,
        mut beta: i32,
        ply: usize,
        allow_null: bool,
        cut_node: bool,
    ) -> i32 {
        if PV {
            self.pv_len[ply] = 0;
        }

        if ply > 0 && self.check_time() {
            return 0;
        }

        let us = board.side;
        let them = us ^ 1;
        let has_us_k = board.has_king(us);
        let has_them_k = board.has_king(them);
        if !has_us_k && !has_them_k {
            return 0;
        }
        if !has_us_k {
            return -MATE_SCORE + ply as i32;
        }
        if !has_them_k {
            return MATE_SCORE - ply as i32;
        }

        if ply >= MAX_PLY - 2 {
            let raw = evaluate(board, &mut self.pawn_tt);
            return self.correct_eval(board, raw);
        }

        if ply > 0 {
            if board.halfmove >= 100 || board.is_repetition() {
                return 0;
            }
            alpha = alpha.max(-MATE_SCORE + ply as i32);
            beta = beta.min(MATE_SCORE - ply as i32 - 1);
            if alpha >= beta {
                return alpha;
            }
        }

        if depth <= 0 {
            return self.qsearch(board, alpha, beta, ply);
        }

        self.nodes += 1;
        if (ply as u32) > self.seldepth {
            self.seldepth = ply as u32;
        }

        let royal_cap = is_royal_capture_variant(board.variant);
        let in_check = !royal_cap && board.in_check(us);
        let excluded = self.stack[ply].excluded;

        // 1. Transposition Table Probe
        let mut tt_move = Move::NONE;
        let mut tt_score = 0;
        let mut tt_depth = -1i32;
        let mut tt_bound = BOUND_NONE;
        let mut tt_static_eval = INF_SCORE;

        if excluded.is_none() {
            if let Some(entry) = self.tt.probe(board.hash) {
                tt_move = Move(entry.best_move);
                tt_score = score_from_tt(entry.score as i32, ply);
                tt_depth = entry.depth as i32;
                tt_bound = entry.bound();
                tt_static_eval = entry.static_eval as i32;

                if !PV && ply > 0 && tt_depth >= depth {
                    if tt_bound == BOUND_EXACT
                        || (tt_bound == BOUND_LOWER && tt_score >= beta)
                        || (tt_bound == BOUND_UPPER && tt_score <= alpha)
                    {
                        return tt_score;
                    }
                }
            }
        }

        // 2. Static Eval + Correction History + TT Eval Refinement + Improving Flag
        let raw_eval = if in_check {
            -INF_SCORE
        } else if tt_static_eval != INF_SCORE && tt_static_eval.abs() < MATE_THRESHOLD {
            tt_static_eval
        } else {
            evaluate(board, &mut self.pawn_tt)
        };
        let corr_eval = if in_check {
            -INF_SCORE
        } else {
            self.correct_eval(board, raw_eval)
        };
        self.stack[ply].static_eval = corr_eval;

        let mut eval = corr_eval;
        if !in_check && excluded.is_none() && tt_bound != BOUND_NONE {
            if (tt_bound == BOUND_LOWER && tt_score > eval)
                || (tt_bound == BOUND_UPPER && tt_score < eval)
                || tt_bound == BOUND_EXACT
            {
                eval = tt_score;
            }
        }

        let improving = !in_check
            && ply >= 2
            && self.stack[ply - 2].static_eval != -INF_SCORE
            && corr_eval > self.stack[ply - 2].static_eval;

        if ply + 1 < MAX_PLY {
            self.stack[ply + 1].killers = [Move::NONE; 2];
        }

        // 3. Whole-Node Pruning
        let td_near_drop = board.variant == VARIANT_TRAPDOOR
            && board.trap_plies_left > 0
            && board.trap_plies_left <= 6;
        let td_imminent_drop = board.variant == VARIANT_TRAPDOOR
            && board.trap_plies_left > 0
            && board.trap_plies_left <= 2;
        if !PV && !in_check && excluded.is_none() && !td_near_drop {
            // 3a. Reverse Futility Pruning (RFP)
            if depth <= 8 && eval < MATE_THRESHOLD {
                let rfp_margin = 70 * depth - if improving { 24 } else { 0 };
                if eval - rfp_margin >= beta {
                    return eval;
                }
            }

            // 3b. Razoring
            if depth <= 3 && eval + 205 * depth <= alpha {
                let q = self.qsearch(board, alpha, alpha + 1, ply);
                if self.stopped {
                    return 0;
                }
                if q <= alpha {
                    return q;
                }
            }

            // 3c. Null-Move Pruning (NMP)
            if allow_null
                && !royal_cap
                && !(board.variant == VARIANT_TRAPDOOR && board.trap_plies_left > 0 && board.trap_plies_left <= 8)
                && depth >= 3
                && eval >= beta
                && board.non_pawn_material(us) != 0
            {
                let r = 3 + depth / 3 + ((eval - beta) / 200).min(3);
                let (prev_ep, prev_hash, prev_td) = board.make_null_move();
                self.stack[ply].mv = Move::NONE;
                self.stack[ply].moved_piece = 6;
                let nmp_score = -self.negamax::<false>(
                    board,
                    depth - 1 - r,
                    -beta,
                    -beta + 1,
                    ply + 1,
                    false,
                    !cut_node,
                );
                board.unmake_null_move(prev_ep, prev_hash, prev_td);

                if self.stopped {
                    return 0;
                }
                if nmp_score >= beta {
                    if nmp_score >= MATE_THRESHOLD {
                        return beta;
                    }
                    if depth <= 12 {
                        return nmp_score;
                    }
                    let verify = self.negamax::<false>(
                        board,
                        depth - r,
                        beta - 1,
                        beta,
                        ply,
                        false,
                        false,
                    );
                    if self.stopped {
                        return 0;
                    }
                    if verify >= beta {
                        return nmp_score;
                    }
                }
            }

            // 3d. ProbCut (only when eval is plausibly near beta)
            if depth >= 5 && beta.abs() < MATE_THRESHOLD && eval + 140 >= beta {
                let prob_beta = beta + 175;
                let mut cap_list = MoveList::new();
                generate_pseudo_moves(board, &mut cap_list, true, 0x3F, false);
                let cannibal = is_self_capture_variant(board.variant);
                for i in 0..cap_list.len {
                    let mv = cap_list.moves[i];
                    if cannibal && mv.flag() != FLAG_EN_PASSANT && (board.occ[us] & (1u64 << mv.to())) != 0 {
                        continue;
                    }
                    if !board.see_ge(mv, prob_beta - corr_eval) {
                        continue;
                    }
                    let moved_pc = (board.mailbox[mv.from()] as usize).min(5);
                    let undo = board.make_move(mv);
                    let td_dropped = board.variant == VARIANT_TRAPDOOR
                        && undo.trap_plies_left == 1
                        && board.trap_plies_left == 0;
                    if !royal_cap && !td_dropped && board.in_check(us) {
                        board.unmake_move(mv, &undo);
                        continue;
                    }
                    self.stack[ply].mv = mv;
                    self.stack[ply].moved_piece = moved_pc;
                    let mut sc = -self.qsearch(board, -prob_beta, -prob_beta + 1, ply + 1);
                    if !self.stopped && sc >= prob_beta {
                        sc = -self.negamax::<false>(
                            board,
                            depth - 4,
                            -prob_beta,
                            -prob_beta + 1,
                            ply + 1,
                            true,
                            !cut_node,
                        );
                    }
                    board.unmake_move(mv, &undo);
                    if self.stopped {
                        return 0;
                    }
                    if sc >= prob_beta {
                        self.tt.store(board.hash, mv, sc, raw_eval, depth - 3, BOUND_LOWER, ply);
                        return sc;
                    }
                }
            }
        }

        // 4. Internal Iterative Reductions (IIR)
        if depth >= 4 && tt_move.is_none() && excluded.is_none() {
            depth -= 1;
        }

        // 5. Staged Move Picker: Try TT Move FIRST (skip movegen & scoring on ~80% of cutoffs!)
        let mut list = MoveList::new();
        let mut scores = [0i32; MAX_MOVES];
        let (dmask, dcastle) = if ply == 0 {
            (self.root_dice_mask, self.root_dice_castle)
        } else {
            (0x3F, true)
        };

        let mut quiet_tried = [Move::NONE; 64];
        let mut quiet_tried_pcs = [0usize; 64];
        let mut quiet_tried_len = 0usize;

        let mut cap_tried = [Move::NONE; 32];
        let mut cap_tried_pcs = [0usize; 32];
        let mut cap_tried_caps = [0usize; 32];
        let mut cap_tried_len = 0usize;

        let alpha_orig = alpha;
        let mut best_score = -INF_SCORE;
        let mut best_move = Move::NONE;
        let mut legal_moves = 0usize;
        let cannibal = is_self_capture_variant(board.variant);

        let mut stage = 0u8;
        let mut list_idx = 0usize;
        let mut tried_tt = Move::NONE;

        loop {
            let (mv, move_score) = if stage == 0 {
                stage = 1;
                if ply > 0
                    && !tt_move.is_none()
                    && tt_move != excluded
                    && board.is_pseudo_legal(tt_move)
                {
                    tried_tt = tt_move;
                    (tt_move, 2_000_000)
                } else {
                    continue;
                }
            } else {
                if stage == 1 {
                    stage = 2;
                    generate_pseudo_moves(board, &mut list, false, dmask, dcastle);
                    self.score_moves(board, &list, &mut scores, tt_move, ply);
                }
                if list_idx >= list.len {
                    break;
                }
                let picked = Self::pick_next(&mut list, &mut scores, list_idx);
                list_idx += 1;
                if picked.0 == tried_tt {
                    continue;
                }
                picked
            };

            if mv == excluded {
                continue;
            }
            if ply == 0 && !self.multi_pv_exclude.is_empty() && self.multi_pv_exclude.contains(&mv) {
                continue;
            }

            let from = mv.from();
            let to = mv.to();
            let moved_pc = piece_to_hist_idx(board.mailbox[from] as usize);
            let is_cap = mv.is_capture();
            let is_self_cap = cannibal && is_cap && mv.flag() != FLAG_EN_PASSANT && (board.occ[us] & (1u64 << to)) != 0;
            let is_quiet_like = (!is_cap && !mv.is_promo()) || (is_self_cap && !mv.is_promo());
            let cap_pc = if is_cap {
                if mv.flag() == FLAG_EN_PASSANT {
                    PAWN
                } else {
                    piece_to_hist_idx(board.mailbox[to] as usize)
                }
            } else {
                0
            };
            let is_check_self = is_self_cap && (mv.is_promo() || Self::self_cap_gives_check(board, mv));

            // 6. Move-Loop Pruning (disabled during imminent Trapdoor drop so King/piece rescues are never pruned!)
            if ply > 0 && best_score > -MATE_THRESHOLD && !PV && !in_check && !td_imminent_drop {
                let lmp_limit = if improving {
                    3 + depth * depth
                } else {
                    (3 + depth * depth) / 2
                };
                if depth <= 5 && is_quiet_like && !is_check_self && legal_moves as i32 >= lmp_limit {
                    continue;
                }

                // History Leaf Pruning
                if depth <= 3 && is_quiet_like && !is_check_self && move_score < -2400 * depth {
                    continue;
                }

                if depth <= 6 && is_quiet_like && !is_check_self && corr_eval + 115 * depth <= alpha {
                    continue;
                }

                if depth <= 6 && move_score < 850_000 && !is_check_self {
                    let see_thresh = if is_cap && !is_self_cap {
                        -28 * depth * depth
                    } else {
                        -80 * depth
                    };
                    if !board.see_ge(mv, see_thresh) {
                        continue;
                    }
                }
            }

            // 7. Singular Extensions
            let mut extension = 0i32;
            if ply > 0
                && depth >= 8
                && mv == tt_move
                && excluded.is_none()
                && tt_depth >= depth - 3
                && (tt_bound == BOUND_LOWER || tt_bound == BOUND_EXACT)
                && tt_score.abs() < MATE_THRESHOLD
            {
                let s_beta = (tt_score - 2 * depth).max(-MATE_THRESHOLD + 1);
                let s_depth = (depth - 1) / 2;
                self.stack[ply].excluded = mv;
                let s_score = self.negamax::<false>(board, s_depth, s_beta - 1, s_beta, ply, true, cut_node);
                self.stack[ply].excluded = Move::NONE;

                if self.stopped {
                    return 0;
                }
                if s_score < s_beta {
                    extension = 1;
                    if !PV && s_score < s_beta - 38 && ply < 40 {
                        extension = 2;
                    }
                } else if s_beta >= beta {
                    return s_beta;
                } else if tt_score >= beta {
                    extension = -1;
                }
            }

            let td_evac_move = board.variant == VARIANT_TRAPDOOR
                && board.trap_plies_left > 0
                && board.trap_plies_left <= 8
                && (OUTER_RING_BB & (1u64 << from)) != 0
                && (INNER_6X6_BB & (1u64 << to)) != 0;

            let undo = board.make_move(mv);
            let td_dropped = board.variant == VARIANT_TRAPDOOR
                && undo.trap_plies_left == 1
                && board.trap_plies_left == 0;
            if !royal_cap && !td_dropped && board.in_check(us) {
                board.unmake_move(mv, &undo);
                continue;
            }
            legal_moves += 1;

            let gives_check = !royal_cap && board.has_king(them) && board.in_check(them);
            if extension == 0 && (gives_check || td_dropped) && ply < MAX_PLY - 6 {
                extension = 1;
            }

            self.stack[ply].mv = mv;
            self.stack[ply].moved_piece = moved_pc;

            let new_depth = (depth - 1 + extension).max(0);
            let mut score;

            // 8. Principal Variation Search (PVS) + Cut-Node LMR
            if legal_moves == 1 {
                score = -self.negamax::<PV>(board, new_depth, -beta, -alpha, ply + 1, true, false);
            } else {
                let mut r = 0i32;
                if depth >= 3 && legal_moves >= 2 && (is_quiet_like || move_score < 0) {
                    let d_idx = (depth as usize).min(63);
                    let m_idx = legal_moves.min(63);
                    r = self.lmr_table[d_idx][m_idx];

                    if PV {
                        r -= 1;
                    }
                    if cut_node {
                        r += 1;
                    }
                    if !improving {
                        r += 1;
                    }
                    if gives_check || is_check_self || td_evac_move || td_dropped {
                        r -= 2;
                    }
                    if move_score >= 860_000 {
                        r -= 1;
                    }
                    if is_self_cap && !is_check_self && !gives_check {
                        r += 1;
                    }
                    if is_quiet_like && move_score < 850_000 {
                        r -= (move_score / 8192).clamp(-2, 2);
                    }
                    r = r.clamp(0, (new_depth - 1).max(0));
                }

                score = -self.negamax::<false>(
                    board,
                    new_depth - r,
                    -alpha - 1,
                    -alpha,
                    ply + 1,
                    true,
                    true,
                );

                if !self.stopped && score > alpha && r > 0 {
                    score = -self.negamax::<false>(
                        board,
                        new_depth,
                        -alpha - 1,
                        -alpha,
                        ply + 1,
                        true,
                        !cut_node,
                    );
                }

                if !self.stopped && PV && score > alpha && score < beta {
                    score = -self.negamax::<true>(board, new_depth, -beta, -alpha, ply + 1, true, false);
                }
            }

            board.unmake_move(mv, &undo);

            if self.stopped {
                return 0;
            }

            if score > best_score {
                best_score = score;
                if score > alpha {
                    alpha = score;
                    best_move = mv;

                    if PV {
                        self.pv_table[ply][0] = mv;
                        let child_len = self.pv_len[ply + 1].min(MAX_PLY - ply - 2);
                        for k in 0..child_len {
                            self.pv_table[ply][k + 1] = self.pv_table[ply + 1][k];
                        }
                        self.pv_len[ply] = child_len + 1;
                    }

                    if alpha >= beta {
                        let bonus = (depth * depth * 16).min(2400);
                        if is_quiet_like {
                            if self.stack[ply].killers[0] != mv {
                                self.stack[ply].killers[1] = self.stack[ply].killers[0];
                                self.stack[ply].killers[0] = mv;
                            }
                            if ply > 0 && !self.stack[ply - 1].mv.is_none() {
                                let pm = self.stack[ply - 1].mv;
                                self.countermoves[us][pm.from()][pm.to()] = mv;
                            }
                            Self::update_i16_hist(&mut self.butterfly[us][from][to], bonus);
                            if ply > 0 && !self.stack[ply - 1].mv.is_none() {
                                let pm = self.stack[ply - 1].mv;
                                let ppc = self.stack[ply - 1].moved_piece;
                                self.update_conthist(ppc, pm.to(), moved_pc, to, bonus);
                            }
                            if ply > 1 && !self.stack[ply - 2].mv.is_none() {
                                let pm2 = self.stack[ply - 2].mv;
                                let ppc2 = self.stack[ply - 2].moved_piece;
                                self.update_conthist(ppc2, pm2.to(), moved_pc, to, bonus / 2);
                            }
                            for q in 0..quiet_tried_len {
                                let qm = quiet_tried[q];
                                let qpc = quiet_tried_pcs[q];
                                Self::update_i16_hist(
                                    &mut self.butterfly[us][qm.from()][qm.to()],
                                    -bonus,
                                );
                                if ply > 0 && !self.stack[ply - 1].mv.is_none() {
                                    let pm = self.stack[ply - 1].mv;
                                    let ppc = self.stack[ply - 1].moved_piece;
                                    self.update_conthist(ppc, pm.to(), qpc, qm.to(), -bonus);
                                }
                            }
                        } else if is_cap {
                            Self::update_i16_hist(
                                &mut self.cap_hist[us][moved_pc][to][cap_pc],
                                bonus,
                            );
                            for c in 0..cap_tried_len {
                                let cm = cap_tried[c];
                                Self::update_i16_hist(
                                    &mut self.cap_hist[us][cap_tried_pcs[c]][cm.to()][cap_tried_caps[c]],
                                    -bonus,
                                );
                            }
                        }
                        break;
                    }
                }
            }

            if is_quiet_like {
                if quiet_tried_len < 64 {
                    quiet_tried[quiet_tried_len] = mv;
                    quiet_tried_pcs[quiet_tried_len] = moved_pc;
                    quiet_tried_len += 1;
                }
            } else if is_cap && cap_tried_len < 32 {
                cap_tried[cap_tried_len] = mv;
                cap_tried_pcs[cap_tried_len] = moved_pc;
                cap_tried_caps[cap_tried_len] = cap_pc;
                cap_tried_len += 1;
            }
        }

        if legal_moves == 0 {
            if !excluded.is_none() {
                return alpha;
            }
            if in_check || board.variant == VARIANT_SCHRODINGER {
                return -MATE_SCORE + ply as i32;
            }
            return 0;
        }

        if excluded.is_none() {
            let bound = if best_score >= beta {
                BOUND_LOWER
            } else if best_score > alpha_orig {
                BOUND_EXACT
            } else {
                BOUND_UPPER
            };
            let se = if in_check { 0 } else { raw_eval };
            self.tt.store(board.hash, best_move, best_score, se, depth, bound, ply);

            // Update Pawn Correction History on quiet/non-tactical resolved bounds!
            if !in_check
                && (best_move.is_none() || (!best_move.is_capture() && !best_move.is_promo()))
                && best_score.abs() < MATE_THRESHOLD
                && ((bound == BOUND_EXACT)
                    || (bound == BOUND_LOWER && best_score > corr_eval)
                    || (bound == BOUND_UPPER && best_score < corr_eval))
            {
                self.update_corr_hist(board, best_score - corr_eval, depth);
            }
        }

        best_score
    }

    pub fn search(
        &mut self,
        board: &mut Board,
        max_depth: u32,
        time_ms: u32,
        multi_pv: u32,
        dice_mask: u8,
        dice_can_castle: bool,
    ) -> SearchResult {
        self.tt.next_gen();
        self.age_heuristics(false);
        self.nodes = 0;
        self.seldepth = 0;
        self.stopped = false;
        self.root_dice_mask = dice_mask;
        self.root_dice_castle = dice_can_castle;
        self.multi_pv_exclude.clear();
        for s in self.stack.iter_mut() {
            *s = StackEntry::default();
        }

        self.start_ms = (self.now_fn)();
        let budget = (time_ms.max(20)) as f64;
        self.hard_deadline = self.start_ms + budget;
        self.soft_deadline = self.start_ms + budget * 0.62;

        let mut root_legal = MoveList::new();
        generate_legal_moves(board, &mut root_legal, dice_mask, dice_can_castle);
        if root_legal.len == 0 {
            return SearchResult {
                best_move: Move::NONE,
                eval_cp: 0,
                depth: 0,
                seldepth: 0,
                nodes: 0,
                elapsed_ms: 0.0,
                pv: Vec::new(),
                candidates: Vec::new(),
            };
        }
        if root_legal.len == 1 {
            let only = root_legal.moves[0];
            let undo = board.make_move(only);
            let sc = -self.negamax::<false>(board, 4.min(max_depth as i32), -INF_SCORE, INF_SCORE, 1, true, false);
            board.unmake_move(only, &undo);
            return SearchResult {
                best_move: only,
                eval_cp: sc,
                depth: 4.min(max_depth),
                seldepth: self.seldepth.max(1),
                nodes: self.nodes.max(1),
                elapsed_ms: ((self.now_fn)() - self.start_ms).max(0.1),
                pv: vec![only],
                candidates: vec![CandidateMove {
                    mv: only,
                    score: sc,
                    pv: vec![only],
                }],
            };
        }

        let num_pv = (multi_pv.max(1) as usize).min(root_legal.len).min(8);
        let depth_cap = max_depth.clamp(1, 64);

        let mut best_move = root_legal.moves[0];
        let mut best_score = 0i32;
        let mut best_pv = vec![best_move];
        let mut completed_depth = 0u32;
        let mut final_cands: Vec<CandidateMove> = Vec::new();
        let mut prev_best_move = Move::NONE;
        let mut stable_count = 0u32;
        let mut prev_score = 0i32;

        for d in 1..=depth_cap {
            self.multi_pv_exclude.clear();
            let mut iter_cands: Vec<CandidateMove> = Vec::with_capacity(num_pv);

            for _pv_idx in 0..num_pv {
                let sc;
                if num_pv == 1 && d >= 5 && best_score.abs() < MATE_THRESHOLD - 100 {
                    let mut delta = 16i32;
                    let mut a = (best_score - delta).max(-INF_SCORE);
                    let mut b = (best_score + delta).min(INF_SCORE);
                    loop {
                        let s = self.negamax::<true>(board, d as i32, a, b, 0, true, false);
                        if self.stopped {
                            sc = s;
                            break;
                        }
                        if s <= a {
                            b = (a + b) / 2;
                            a = (s - delta).max(-INF_SCORE);
                            delta = delta + delta / 2 + 8;
                            if delta > 600 {
                                a = -INF_SCORE;
                            }
                        } else if s >= b {
                            b = (s + delta).min(INF_SCORE);
                            delta = delta + delta / 2 + 8;
                            if delta > 600 {
                                b = INF_SCORE;
                            }
                        } else {
                            sc = s;
                            break;
                        }
                    }
                } else {
                    sc = self.negamax::<true>(board, d as i32, -INF_SCORE, INF_SCORE, 0, true, false);
                }

                if self.stopped && d > 1 {
                    break;
                }

                let len = self.pv_len[0];
                let pv: Vec<Move> = self.pv_table[0][..len].to_vec();
                let mv = if !pv.is_empty() {
                    pv[0]
                } else {
                    root_legal.moves[0]
                };
                iter_cands.push(CandidateMove { mv, score: sc, pv });
                self.multi_pv_exclude.push(mv);
            }

            if !self.stopped || d == 1 {
                if !iter_cands.is_empty() {
                    iter_cands.sort_by(|a, b| b.score.cmp(&a.score));
                    best_move = iter_cands[0].mv;
                    best_score = iter_cands[0].score;
                    best_pv = iter_cands[0].pv.clone();
                    final_cands = iter_cands;
                    completed_depth = d;

                    if best_move == prev_best_move {
                        stable_count += 1;
                    } else {
                        prev_best_move = best_move;
                        stable_count = 0;
                    }

                    if best_score.abs() >= MATE_THRESHOLD - 200 && num_pv == 1 && d >= 6 {
                        break;
                    }

                    let now = (self.now_fn)();
                    let score_dropped = d >= 4 && best_score < prev_score - 35;
                    if !score_dropped && stable_count >= 3 && now >= self.soft_deadline {
                        break;
                    }
                    prev_score = best_score;
                }
            }

            if self.stopped || (self.now_fn)() >= self.hard_deadline {
                break;
            }
        }

        SearchResult {
            best_move,
            eval_cp: best_score,
            depth: completed_depth,
            seldepth: self.seldepth,
            nodes: self.nodes,
            elapsed_ms: ((self.now_fn)() - self.start_ms).max(0.1),
            pv: best_pv,
            candidates: final_cands,
        }
    }

    #[inline]
    fn cp_to_win_prob(cp: i32) -> f64 {
        let c = (cp.clamp(-4000, 4000) as f64) / 320.0;
        1.0 / (1.0 + (-c).exp())
    }

    #[inline]
    fn win_prob_to_cp(p: f64) -> i32 {
        let q = p.clamp(0.0005, 0.9995);
        (320.0 * (q / (1.0 - q)).ln()).round() as i32
    }

    fn secret_pawn_prior(sq: usize) -> f64 {
        match sq & 7 {
            3 | 4 => 1.30, // d, e central files
            2 | 5 => 1.15, // c, f semi-central files
            1 | 6 => 0.90, // b, g knight files
            _ => 0.65,     // a, h rim files
        }
    }

    fn secret_pawn_danger(board: &Board, pawn_color: usize, sq: usize) -> i32 {
        let victim_color = pawn_color ^ 1;
        let att = queen_attacks(sq, board.all_occ);
        let mut danger = (att.count_ones() as i32) * 5;
        let hits = att & board.occ[victim_color];
        let mut bb = hits;
        while bb != 0 {
            let tsq = bb.trailing_zeros() as usize;
            bb &= bb - 1;
            let pt = board.eff_piece_at(tsq);
            danger += match pt {
                KING => 2400,
                QUEEN => 1100,
                ROOK => 550,
                BISHOP | KNIGHT => 260,
                PAWN => 40,
                _ => 0,
            };
        }
        danger
    }

    // Deterministic Multi-World Bayesian Belief Search for Secret Queen Chess when
    // one (or both) sides have an unrevealed hidden Secret Queen!
    // Zero cheating: evaluates strictly over remaining enemy pawns with risk-aware CVaR
    // safety and unbiased expected evaluation so the Eval Bar stays rock-solid!
    pub fn search_secret_belief(
        &mut self,
        base_board: &Board,
        max_depth: u32,
        time_ms: u32,
        multi_pv: u32,
        w_hidden: bool,
        b_hidden: bool,
    ) -> SearchResult {
        let t0 = (self.now_fn)();
        let total_budget = (time_ms.max(40)) as f64;
        let overall_deadline = t0 + total_budget;

        let mut work_base = base_board.clone();
        let us = work_base.side;
        let them = us ^ 1;

        let mut hidden_us = if us == WHITE { w_hidden } else { b_hidden };
        let mut hidden_them = if them == WHITE { w_hidden } else { b_hidden };

        // Helper to gather remaining pawns for a side
        let collect_pawns = |b: &Board, col: usize| -> Vec<usize> {
            let mut v = Vec::with_capacity(8);
            let mut bb = b.pieces[col][PAWN];
            while bb != 0 {
                let sq = bb.trailing_zeros() as usize;
                bb &= bb - 1;
                v.push(sq);
            }
            v
        };

        // If a hidden side has 0 pawns, their Secret Queen is already captured; if 1 pawn, it's 100% deduced!
        if hidden_us {
            let up = collect_pawns(&work_base, us);
            if up.is_empty() {
                hidden_us = false;
            } else if up.len() == 1 {
                work_base.set_secret_queen(us, up[0] as u8, false);
                hidden_us = false;
            }
        }
        if hidden_them {
            let tp = collect_pawns(&work_base, them);
            if tp.is_empty() {
                hidden_them = false;
            } else if tp.len() == 1 {
                work_base.set_secret_queen(them, tp[0] as u8, false);
                hidden_them = false;
            }
        }

        // Neither side hidden -> standard full-depth exact Secret Queen search!
        if !hidden_us && !hidden_them {
            return self.search(&mut work_base, max_depth, time_ms, multi_pv, 0x3F, true);
        }

        // Both sides hidden (e.g., unpicked custom FEN): anchor side-to-move's SQ to its highest-prior pawn
        // so both sides have symmetric Queen strength while averaging across all opponent pawn worlds!
        if hidden_us && hidden_them {
            let mut up = collect_pawns(&work_base, us);
            up.sort_by(|&a, &b| {
                Self::secret_pawn_prior(b)
                    .partial_cmp(&Self::secret_pawn_prior(a))
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
            if let Some(&sq) = up.first() {
                work_base.set_secret_queen(us, sq as u8, false);
            }
            hidden_us = false;
        }

        // Subcase A: Side-to-move's Secret Queen is hidden (e.g., live Eval Bar on opponent's turn!)
        if hidden_us {
            let pawns = collect_pawns(&work_base, us);
            let k = pawns.len();
            let raw_w: Vec<f64> = pawns.iter().map(|&sq| Self::secret_pawn_prior(sq)).collect();
            let sum_w: f64 = raw_w.iter().sum::<f64>().max(1e-6);
            let weights: Vec<f64> = raw_w.iter().map(|&w| w / sum_w).collect();

            let per_ms = ((total_budget * 0.92) / (k as f64)).max(25.0) as u32;
            let mut acc_win = 0.0f64;
            let mut used_w = 0.0f64;
            let mut all_mate_for = true;
            let mut all_mate_against = true;
            let mut sum_raw = 0.0f64;
            let mut total_nodes = 0u64;
            let mut min_depth = 64u32;
            let mut max_seldepth = 0u32;
            let mut best_mv = Move::NONE;
            let mut best_pv = Vec::new();
            let mut best_w = -1.0f64;

            for (i, &sq) in pawns.iter().enumerate() {
                let mut wb = work_base.clone();
                wb.set_secret_queen(us, sq as u8, false);
                let r = self.search(&mut wb, max_depth.min(9), per_ms, 1, 0x3F, true);
                total_nodes += r.nodes;
                if r.depth > 0 && r.depth < min_depth {
                    min_depth = r.depth;
                }
                if r.seldepth > max_seldepth {
                    max_seldepth = r.seldepth;
                }
                if r.eval_cp < MATE_THRESHOLD {
                    all_mate_for = false;
                }
                if r.eval_cp > -MATE_THRESHOLD {
                    all_mate_against = false;
                }
                sum_raw += weights[i] * (r.eval_cp.clamp(-25_000, 25_000) as f64);
                acc_win += weights[i] * Self::cp_to_win_prob(r.eval_cp);
                used_w += weights[i];
                if weights[i] > best_w && !r.best_move.is_none() {
                    best_w = weights[i];
                    best_mv = r.best_move;
                    best_pv = r.pv;
                }
            }
            let avg_eval = if all_mate_for || all_mate_against {
                sum_raw.round() as i32
            } else if used_w > 0.0 {
                Self::win_prob_to_cp(acc_win / used_w)
            } else {
                0
            };
            return SearchResult {
                best_move: best_mv,
                eval_cp: avg_eval,
                depth: if min_depth == 64 { 1 } else { min_depth },
                seldepth: max_seldepth,
                nodes: total_nodes,
                elapsed_ms: ((self.now_fn)() - t0).max(0.1),
                pv: best_pv.clone(),
                candidates: if !best_mv.is_none() {
                    vec![CandidateMove {
                        mv: best_mv,
                        score: avg_eval,
                        pv: best_pv,
                    }]
                } else {
                    Vec::new()
                },
            };
        }

        // Subcase B: Opponent's Secret Queen is hidden among opponent's K pawns (2 <= K <= 8)!
        let opp_pawns = collect_pawns(&work_base, them);
        let k = opp_pawns.len();
        let raw_w: Vec<f64> = opp_pawns.iter().map(|&sq| Self::secret_pawn_prior(sq)).collect();
        let sum_w: f64 = raw_w.iter().sum::<f64>().max(1e-6);
        let weights: Vec<f64> = raw_w.iter().map(|&w| w / sum_w).collect();

        // All legal moves visible to side-to-move (without peeking at opponent's hidden Secret Queen)
        let mut root_legal = MoveList::new();
        generate_legal_moves(&mut work_base, &mut root_legal, 0x3F, true);
        if root_legal.len == 0 {
            let terminal = if work_base.in_check(us) { -MATE_SCORE } else { 0 };
            return SearchResult {
                best_move: Move::NONE,
                eval_cp: terminal,
                depth: 0,
                seldepth: 0,
                nodes: 1,
                elapsed_ms: ((self.now_fn)() - t0).max(0.1),
                pv: Vec::new(),
                candidates: Vec::new(),
            };
        }

        let mut total_nodes = 0u64;
        let mut max_seldepth = 0u32;

        // Stage 1: Build high-quality candidate move pool across the most tactically dangerous + central worlds (~28% budget)
        let mut cands: Vec<Move> = Vec::with_capacity(12);
        let mut world_order: Vec<usize> = (0..k).collect();
        world_order.sort_by(|&a, &b| {
            let da = Self::secret_pawn_danger(&work_base, them, opp_pawns[a]) * 100
                + (raw_w[a] * 100.0) as i32;
            let db = Self::secret_pawn_danger(&work_base, them, opp_pawns[b]) * 100
                + (raw_w[b] * 100.0) as i32;
            db.cmp(&da)
        });

        if root_legal.len <= 10 {
            for i in 0..root_legal.len {
                cands.push(root_legal.moves[i]);
            }
        } else {
            let num_rep = k.min(4);
            let stage1_ms = (total_budget * 0.28).max(40.0);
            let per_rep_ms = (stage1_ms / (num_rep as f64)).max(20.0) as u32;
            for &wi in world_order.iter().take(num_rep) {
                let mut wb = work_base.clone();
                wb.set_secret_queen(them, opp_pawns[wi] as u8, false);
                let r = self.search(&mut wb, max_depth.min(8), per_rep_ms, 6, 0x3F, true);
                total_nodes += r.nodes;
                if r.seldepth > max_seldepth {
                    max_seldepth = r.seldepth;
                }
                for cm in r.candidates.iter() {
                    if root_legal.as_slice().contains(&cm.mv) && !cands.contains(&cm.mv) {
                        cands.push(cm.mv);
                        if cands.len() >= 9 {
                            break;
                        }
                    }
                }
                if cands.len() >= 9 {
                    break;
                }
            }

            // Always include up to 2 direct captures of opponent pawns (since capturing a hidden SQ wins +9.0!)
            let mut pawn_caps: Vec<(i32, Move)> = Vec::new();
            for &mv in root_legal.as_slice() {
                if mv.is_capture() && !cands.contains(&mv) {
                    let cap_sq = if mv.flag() == FLAG_EN_PASSANT {
                        if us == WHITE { mv.to() - 8 } else { mv.to() + 8 }
                    } else {
                        mv.to()
                    };
                    if (work_base.pieces[them][PAWN] & (1u64 << cap_sq)) != 0 {
                        let prio = Self::secret_pawn_danger(&work_base, them, cap_sq)
                            + (Self::secret_pawn_prior(cap_sq) * 100.0) as i32;
                        pawn_caps.push((prio, mv));
                    }
                }
            }
            pawn_caps.sort_by(|a, b| b.0.cmp(&a.0));
            for (_, mv) in pawn_caps.into_iter().take(2) {
                if cands.len() < 11 && !cands.contains(&mv) {
                    cands.push(mv);
                }
            }

            if cands.is_empty() {
                cands.push(root_legal.moves[0]);
            }
        }

        let nc = cands.len();

        // Stage 2: Synchronized Multi-World Iterative Deepening across ALL K enemy pawn worlds!
        // Outer loop = world (keeps 32MB TT blazing hot for each distinct secret_sq Zobrist key!).
        // Only commit a depth iteration `d` when ALL K x C scores complete -> ZERO depth-skew eval jumps!
        self.tt.next_gen();
        self.age_heuristics(false);
        self.multi_pv_exclude.clear();
        self.root_dice_mask = 0x3F;
        self.root_dice_castle = true;
        self.hard_deadline = overall_deadline;
        self.soft_deadline = t0 + total_budget * 0.85;

        let mut committed_scores: Vec<Vec<i32>> = vec![vec![0; k]; nc];
        let mut committed_expected: Vec<i32> = vec![0; nc];
        let mut committed_rank: Vec<i32> = vec![0; nc];
        let mut committed_depth = 0u32;
        let depth_cap = max_depth.clamp(2, 14);

        // Pre-clone world boards once
        let mut world_boards: Vec<Board> = Vec::with_capacity(k);
        for &sq in &opp_pawns {
            let mut wb = work_base.clone();
            wb.set_secret_queen(them, sq as u8, false);
            world_boards.push(wb);
        }

        for d in 2..=depth_cap {
            if d > 2 && (self.now_fn)() >= self.soft_deadline {
                break;
            }
            self.stopped = false;
            let mut iter_scores: Vec<Vec<i32>> = vec![vec![0; k]; nc];
            let mut aborted = false;

            for wi in 0..k {
                let wb = &mut world_boards[wi];
                for ci in 0..nc {
                    if d > 2 && (self.now_fn)() >= overall_deadline {
                        aborted = true;
                        break;
                    }
                    self.nodes = 0;
                    self.stopped = false;
                    for s in self.stack.iter_mut() {
                        *s = StackEntry::default();
                    }

                    let mv = cands[ci];
                    let undo = wb.make_move(mv);
                    let raw_sc = if wb.in_check(us) {
                        // Moving triggered hidden pin-reveal: opponent's Secret Queen reveals, our turn continues!
                        wb.unmake_move(mv, &undo);
                        let mut rev_b = wb.clone();
                        let sq = opp_pawns[wi];
                        rev_b.remove_piece(them, PAWN, sq);
                        rev_b.put_piece(them, QUEEN, sq);
                        rev_b.secret_rev[them] = true;
                        rev_b.recompute_hashes();
                        let s = self.negamax::<false>(
                            &mut rev_b,
                            (d as i32 - 1).max(1),
                            -INF_SCORE,
                            INF_SCORE,
                            1,
                            true,
                            false,
                        );
                        s - 25
                    } else {
                        let s = -self.negamax::<false>(
                            wb,
                            (d as i32 - 1).max(1),
                            -INF_SCORE,
                            INF_SCORE,
                            1,
                            true,
                            false,
                        );
                        wb.unmake_move(mv, &undo);
                        s
                    };

                    total_nodes += self.nodes;
                    if self.seldepth > max_seldepth {
                        max_seldepth = self.seldepth;
                    }
                    if self.stopped && d > 2 {
                        aborted = true;
                        break;
                    }
                    iter_scores[ci][wi] = raw_sc.clamp(-25_000, 25_000);
                }
                if aborted {
                    break;
                }
            }

            if !aborted {
                for ci in 0..nc {
                    let mut exp_win = 0.0f64;
                    let mut sum_raw = 0.0f64;
                    let mut all_mate_for = true;
                    let mut all_mate_against = true;
                    let mut worst1 = i32::MAX;
                    let mut worst2 = i32::MAX;
                    for wi in 0..k {
                        let sc = iter_scores[ci][wi];
                        if sc < MATE_THRESHOLD {
                            all_mate_for = false;
                        }
                        if sc > -MATE_THRESHOLD {
                            all_mate_against = false;
                        }
                        sum_raw += weights[wi] * (sc as f64);
                        exp_win += weights[wi] * Self::cp_to_win_prob(sc);
                        if sc < worst1 {
                            worst2 = worst1;
                            worst1 = sc;
                        } else if sc < worst2 {
                            worst2 = sc;
                        }
                    }
                    if worst2 == i32::MAX {
                        worst2 = worst1;
                    }
                    // Logistic win-probability expectation: smooth eval, zero 1-in-8 lottery-ticket inflation!
                    let exp_i = if all_mate_for || all_mate_against {
                        sum_raw.round() as i32
                    } else {
                        Self::win_prob_to_cp(exp_win)
                    };
                    let tail_win = if k <= 2 {
                        Self::cp_to_win_prob(worst1)
                    } else {
                        0.65 * Self::cp_to_win_prob(worst1) + 0.35 * Self::cp_to_win_prob(worst2)
                    };
                    let risk_win = (exp_win + 0.35 * (tail_win - exp_win).min(0.0)).clamp(0.0005, 0.9995);
                    let mate_veto = if worst1 <= -20_000 && !all_mate_against { -4_000 } else { 0 };
                    let rank = if all_mate_for || all_mate_against {
                        sum_raw.round() as i32
                    } else {
                        Self::win_prob_to_cp(risk_win) + mate_veto
                    };

                    committed_scores[ci] = iter_scores[ci].clone();
                    committed_expected[ci] = exp_i;
                    committed_rank[ci] = rank;
                }
                committed_depth = d;
            } else {
                break;
            }
        }

        // Order candidates by risk-adjusted belief rank score!
        let mut order: Vec<usize> = (0..nc).collect();
        order.sort_by(|&a, &b| {
            committed_rank[b]
                .cmp(&committed_rank[a])
                .then_with(|| committed_expected[b].cmp(&committed_expected[a]))
        });

        let best_idx = order[0];
        let best_move = cands[best_idx];
        // Unbiased Bayesian expected eval for the chosen move -> smooth, continuous, zero jumps!
        let reported_eval = committed_expected[best_idx];

        let num_pv = (multi_pv.max(1) as usize).min(nc).min(8);
        let mut final_cands: Vec<CandidateMove> = Vec::with_capacity(num_pv);
        for &idx in order.iter().take(num_pv) {
            final_cands.push(CandidateMove {
                mv: cands[idx],
                score: committed_expected[idx],
                pv: vec![cands[idx]],
            });
        }

        let _ = committed_scores;
        SearchResult {
            best_move,
            eval_cp: reported_eval,
            depth: committed_depth.max(1),
            seldepth: max_seldepth,
            nodes: total_nodes,
            elapsed_ms: ((self.now_fn)() - t0).max(0.1),
            pv: vec![best_move],
            candidates: final_cands,
        }
    }
}
