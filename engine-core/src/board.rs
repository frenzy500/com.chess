use crate::attacks::*;
use crate::pst::*;
use crate::schrodinger::*;
use crate::types::*;
use crate::zobrist::ZOBRIST;

const CASTLE_MASK: [u8; 64] = {
    let mut m = [0x0Fu8; 64];
    m[0] &= !CASTLE_WQ;
    m[4] &= !(CASTLE_WK | CASTLE_WQ);
    m[7] &= !CASTLE_WK;
    m[56] &= !CASTLE_BQ;
    m[60] &= !(CASTLE_BK | CASTLE_BQ);
    m[63] &= !CASTLE_BK;
    m
};

#[derive(Copy, Clone, Default)]
pub struct Undo {
    pub castling: u8,
    pub ep_sq: u8,
    pub halfmove: u16,
    pub cap_piece: u8,
    pub cap_color: u8,
    pub hash: u64,
    pub pawn_hash: u64,
    pub secret_sq: [u8; 2],
    pub secret_rev: [bool; 2],
    pub moved_piece: u8,
    pub castle_corner_was_qm: bool,
    pub sch: [SchrodingerSide; 2],
    pub collapsed: [(u8, u8, u8, u8); 16], // (color, sq, old_pt, new_pt)
    pub collapsed_len: u8,
    pub trap_plies_left: u8,
    pub trap_dropped: [(u8, u8, u8); 28], // (color, pt, sq)
    pub trap_dropped_len: u8,
    pub trap_auto_promo: [(u8, u8); 12], // (color, sq)
    pub trap_auto_promo_len: u8,
}

#[derive(Clone)]
pub struct Board {
    pub pieces: [[u64; 10]; 2],
    pub occ: [u64; 2],
    pub all_occ: u64,
    pub mailbox: [u8; 64],
    pub side: usize,
    pub castling: u8,
    pub ep_sq: u8,
    pub halfmove: u16,
    pub variant: u8,
    pub hash: u64,
    pub pawn_hash: u64,
    pub mg_score: [i32; 2],
    pub eg_score: [i32; 2],
    pub phase: i32,
    pub secret_sq: [u8; 2],
    pub secret_rev: [bool; 2],
    pub sch: [SchrodingerSide; 2],
    pub trap_plies_left: u8,
    pub history_hashes: Vec<u64>,
}

impl Board {
    pub fn empty(variant: u8) -> Self {
        Self {
            pieces: [[0; 10]; 2],
            occ: [0; 2],
            all_occ: 0,
            mailbox: [NONE_PIECE; 64],
            side: WHITE,
            castling: 0,
            ep_sq: NO_SQ,
            halfmove: 0,
            variant,
            hash: 0,
            pawn_hash: 0,
            mg_score: [0; 2],
            eg_score: [0; 2],
            phase: 0,
            secret_sq: [NO_SQ; 2],
            secret_rev: [true; 2],
            sch: [SchrodingerSide::default(); 2],
            trap_plies_left: if variant == VARIANT_TRAPDOOR { TRAPDOOR_DROP_PLY } else { 0 },
            history_hashes: Vec::with_capacity(256),
        }
    }

    pub fn from_fen(fen: &str, variant: u8) -> Self {
        let mut b = Self::empty(variant);
        // Optional Schrödinger trailer after '|': "<fen>|w:pL,pD,cQ,cR,cBL,cBD,cN,cRQ,cQBL,cQBD,cQM|b:..."
        let mut main_fen = fen;
        let mut sch_trailer: Option<&str> = None;
        if let Some(bar_idx) = fen.find('|') {
            main_fen = &fen[..bar_idx];
            sch_trailer = Some(&fen[bar_idx + 1..]);
        }

        let parts: Vec<&str> = main_fen.split_whitespace().collect();
        if parts.is_empty() {
            return b;
        }
        let mut r = 7i32;
        let mut f = 0i32;
        for ch in parts[0].chars() {
            if ch == '/' {
                r -= 1;
                f = 0;
            } else if let Some(d) = ch.to_digit(10) {
                f += d as i32;
            } else {
                let color = if ch.is_ascii_uppercase() { WHITE } else { BLACK };
                let pt = match ch.to_ascii_lowercase() {
                    'p' => PAWN,
                    'n' => KNIGHT,
                    'b' => BISHOP,
                    'r' => ROOK,
                    'q' => QUEEN,
                    'k' => KING,
                    'm' => QM,
                    't' => RQ,
                    'l' => BL,
                    'd' => BD,
                    _ => continue,
                };
                if r >= 0 && r < 8 && f >= 0 && f < 8 {
                    let sq = (r * 8 + f) as usize;
                    b.put_piece(color, pt, sq);
                }
                f += 1;
            }
        }
        if parts.len() > 1 && parts[1] == "b" {
            b.side = BLACK;
        }
        if parts.len() > 2 {
            for ch in parts[2].chars() {
                match ch {
                    'K' => b.castling |= CASTLE_WK,
                    'Q' => b.castling |= CASTLE_WQ,
                    'k' => b.castling |= CASTLE_BK,
                    'q' => b.castling |= CASTLE_BQ,
                    _ => {}
                }
            }
        }
        if parts.len() > 3 && parts[3] != "-" && parts[3].len() >= 2 {
            let bytes = parts[3].as_bytes();
            if bytes[0] >= b'a' && bytes[0] <= b'h' && bytes[1] >= b'1' && bytes[1] <= b'8' {
                let ef = (bytes[0] - b'a') as usize;
                let er = (bytes[1] - b'1') as usize;
                b.ep_sq = (er * 8 + ef) as u8;
            }
        }
        if parts.len() > 4 {
            if let Ok(hm) = parts[4].parse::<u16>() {
                b.halfmove = hm;
            }
        }
        let mut saw_td_trailer = false;
        if let Some(tr) = sch_trailer {
            for seg in tr.split('|') {
                if let Some(td_str) = seg.strip_prefix("td:") {
                    if let Ok(p) = td_str.trim().parse::<u8>() {
                        b.trap_plies_left = p.min(TRAPDOOR_DROP_PLY);
                        saw_td_trailer = true;
                    }
                    continue;
                }
                let (col, rest) = if let Some(r_str) = seg.strip_prefix("w:") {
                    (WHITE, r_str)
                } else if let Some(r_str) = seg.strip_prefix("b:") {
                    (BLACK, r_str)
                } else {
                    continue;
                };
                let nums: Vec<u8> = rest
                    .split(',')
                    .map(|x| x.trim().parse::<u8>().unwrap_or(0))
                    .collect();
                if nums.len() >= 11 {
                    b.sch[col] = SchrodingerSide {
                        promo_l: nums[0],
                        promo_d: nums[1],
                        cap_q: nums[2],
                        cap_r: nums[3],
                        cap_bl: nums[4],
                        cap_bd: nums[5],
                        cap_n: nums[6],
                        cap_rq: nums[7],
                        cap_qbl: nums[8],
                        cap_qbd: nums[9],
                        cap_qm: nums[10],
                    };
                }
            }
        }
        if variant == VARIANT_TRAPDOOR {
            if !saw_td_trailer && parts.len() > 5 {
                if let Ok(fm) = parts[5].parse::<u32>() {
                    let elapsed = fm.saturating_sub(1) * 2 + if b.side == BLACK { 1 } else { 0 };
                    b.trap_plies_left = (TRAPDOOR_DROP_PLY as u32).saturating_sub(elapsed) as u8;
                }
            }
            if b.trap_plies_left == 0 {
                b.castling = 0;
                if b.ep_sq < 64 && (OUTER_RING_BB & (1u64 << (b.ep_sq as usize))) != 0 {
                    b.ep_sq = NO_SQ;
                }
            }
        }
        b.recompute_hashes();
        b.history_hashes.push(b.hash);
        b
    }

    #[inline(always)]
    pub fn eff_piece_at(&self, sq: usize) -> usize {
        let pt = (self.mailbox[sq] as usize).min(NUM_PIECES);
        if pt == PAWN && self.variant == VARIANT_SECRET_QUEEN {
            if (!self.secret_rev[WHITE] && self.secret_sq[WHITE] == sq as u8)
                || (!self.secret_rev[BLACK] && self.secret_sq[BLACK] == sq as u8)
            {
                return QUEEN;
            }
        }
        pt
    }

    pub fn set_secret_queen(&mut self, color: usize, sq: u8, revealed: bool) {
        self.secret_sq[color] = sq;
        self.secret_rev[color] = revealed;
        self.recompute_hashes();
    }

    #[inline(always)]
    pub fn put_piece(&mut self, color: usize, piece: usize, sq: usize) {
        let bit = 1u64 << sq;
        self.pieces[color][piece] |= bit;
        self.occ[color] |= bit;
        self.all_occ |= bit;
        self.mailbox[sq] = piece as u8;
        self.mg_score[color] += PSQT_MG[color][piece][sq];
        self.eg_score[color] += PSQT_EG[color][piece][sq];
        self.phase += PHASE_INC[piece];
        self.hash ^= ZOBRIST.piece[color][piece][sq];
        if piece == PAWN {
            self.pawn_hash ^= ZOBRIST.piece[color][PAWN][sq];
        }
    }

    #[inline(always)]
    pub fn remove_piece(&mut self, color: usize, piece: usize, sq: usize) {
        let bit = 1u64 << sq;
        self.pieces[color][piece] &= !bit;
        self.occ[color] &= !bit;
        self.all_occ &= !bit;
        self.mailbox[sq] = NONE_PIECE;
        self.mg_score[color] -= PSQT_MG[color][piece][sq];
        self.eg_score[color] -= PSQT_EG[color][piece][sq];
        self.phase -= PHASE_INC[piece];
        self.hash ^= ZOBRIST.piece[color][piece][sq];
        if piece == PAWN {
            self.pawn_hash ^= ZOBRIST.piece[color][PAWN][sq];
        }
    }

    #[inline(always)]
    pub fn move_piece(&mut self, color: usize, piece: usize, from: usize, to: usize) {
        let from_to = (1u64 << from) | (1u64 << to);
        self.pieces[color][piece] ^= from_to;
        self.occ[color] ^= from_to;
        self.all_occ ^= from_to;
        self.mailbox[from] = NONE_PIECE;
        self.mailbox[to] = piece as u8;
        self.mg_score[color] += PSQT_MG[color][piece][to] - PSQT_MG[color][piece][from];
        self.eg_score[color] += PSQT_EG[color][piece][to] - PSQT_EG[color][piece][from];
        self.hash ^= ZOBRIST.piece[color][piece][from] ^ ZOBRIST.piece[color][piece][to];
        if piece == PAWN {
            self.pawn_hash ^= ZOBRIST.piece[color][PAWN][from] ^ ZOBRIST.piece[color][PAWN][to];
        }
    }

    pub fn recompute_hashes(&mut self) {
        let mut h = 0u64;
        let mut ph = 0u64;
        for c in 0..2 {
            for p in 0..NUM_PIECES {
                let mut bb = self.pieces[c][p];
                while bb != 0 {
                    let sq = bb.trailing_zeros() as usize;
                    bb &= bb - 1;
                    h ^= ZOBRIST.piece[c][p][sq];
                    if p == PAWN {
                        ph ^= ZOBRIST.piece[c][PAWN][sq];
                    }
                }
            }
        }
        if self.side == BLACK {
            h ^= ZOBRIST.side;
        }
        h ^= ZOBRIST.castling[self.castling as usize];
        if self.ep_sq < 64 {
            h ^= ZOBRIST.ep_file[(self.ep_sq & 7) as usize];
        }
        if self.variant == VARIANT_SECRET_QUEEN {
            for c in 0..2 {
                if !self.secret_rev[c] && self.secret_sq[c] < 64 {
                    h ^= ZOBRIST.secret_sq[c][self.secret_sq[c] as usize];
                }
            }
        }
        if self.variant == VARIANT_SCHRODINGER {
            h ^= hash_schrodinger_side(WHITE, &self.sch[WHITE]);
            h ^= hash_schrodinger_side(BLACK, &self.sch[BLACK]);
        }
        if self.variant == VARIANT_TRAPDOOR {
            h ^= ZOBRIST.trap_plies[(self.trap_plies_left as usize).min(24)];
        }
        self.hash = h;
        self.pawn_hash = ph;
    }

    #[inline(always)]
    pub fn color_at(&self, sq: usize) -> usize {
        if (self.occ[WHITE] & (1u64 << sq)) != 0 {
            WHITE
        } else {
            BLACK
        }
    }

    #[inline(always)]
    pub fn king_sq(&self, color: usize) -> usize {
        let kbb = self.pieces[color][KING];
        if kbb == 0 {
            NO_SQ as usize
        } else {
            kbb.trailing_zeros() as usize
        }
    }

    #[inline(always)]
    pub fn has_king(&self, color: usize) -> bool {
        self.pieces[color][KING] != 0
    }

    #[inline(always)]
    pub fn is_sq_attacked_by(&self, sq: usize, by_color: usize) -> bool {
        let occ = self.all_occ;
        let opp = by_color;
        if (pawn_attacks(opp ^ 1, sq) & self.pieces[opp][PAWN]) != 0 {
            return true;
        }
        if (knight_attacks(sq) & self.pieces[opp][KNIGHT]) != 0 {
            return true;
        }
        if (king_attacks(sq) & self.pieces[opp][KING]) != 0 {
            return true;
        }
        let mut queens = self.pieces[opp][QUEEN];
        if self.variant == VARIANT_SECRET_QUEEN
            && !self.secret_rev[opp]
            && self.secret_sq[opp] < 64
        {
            queens |= 1u64 << (self.secret_sq[opp] as usize);
        }
        if (bishop_attacks(sq, occ) & (self.pieces[opp][BISHOP] | queens)) != 0 {
            return true;
        }
        if (rook_attacks(sq, occ) & (self.pieces[opp][ROOK] | queens)) != 0 {
            return true;
        }
        if self.variant == VARIANT_SCHRODINGER {
            let an = analyze_side(&self.pieces[opp], &self.sch[opp]);
            if an.feasible {
                let mut qm = self.pieces[opp][QM];
                while qm != 0 {
                    let s = qm.trailing_zeros() as usize;
                    qm &= qm - 1;
                    let roles = valid_roles_for_sq(&an, QM, s);
                    let sb = 1u64 << s;
                    if (roles & ROLE_N) != 0 && (knight_attacks(sq) & sb) != 0 {
                        return true;
                    }
                    if (roles & (ROLE_R | ROLE_Q)) != 0 && (rook_attacks(sq, occ) & sb) != 0 {
                        return true;
                    }
                    let brole = if is_light_sq(s) { ROLE_BL } else { ROLE_BD };
                    if (roles & (brole | ROLE_Q)) != 0 && (bishop_attacks(sq, occ) & sb) != 0 {
                        return true;
                    }
                }
                let rqs = self.pieces[opp][RQ];
                if rqs != 0 {
                    if (an.roles_rq & (ROLE_R | ROLE_Q)) != 0 && (rook_attacks(sq, occ) & rqs) != 0 {
                        return true;
                    }
                    if (an.roles_rq & ROLE_Q) != 0 && (bishop_attacks(sq, occ) & rqs) != 0 {
                        return true;
                    }
                }
                let bls = self.pieces[opp][BL];
                if bls != 0 {
                    if (an.roles_bl & (ROLE_BL | ROLE_Q)) != 0 && (bishop_attacks(sq, occ) & bls) != 0 {
                        return true;
                    }
                    if (an.roles_bl & ROLE_Q) != 0 && (rook_attacks(sq, occ) & bls) != 0 {
                        return true;
                    }
                }
                let bds = self.pieces[opp][BD];
                if bds != 0 {
                    if (an.roles_bd & (ROLE_BD | ROLE_Q)) != 0 && (bishop_attacks(sq, occ) & bds) != 0 {
                        return true;
                    }
                    if (an.roles_bd & ROLE_Q) != 0 && (rook_attacks(sq, occ) & bds) != 0 {
                        return true;
                    }
                }
            }
        }
        false
    }

    #[inline(always)]
    pub fn in_check(&self, color: usize) -> bool {
        let ksq = self.king_sq(color);
        if ksq >= 64 {
            return false;
        }
        self.is_sq_attacked_by(ksq, color ^ 1)
    }

    #[inline(always)]
    pub fn non_pawn_material(&self, color: usize) -> u64 {
        self.pieces[color][KNIGHT]
            | self.pieces[color][BISHOP]
            | self.pieces[color][ROOK]
            | self.pieces[color][QUEEN]
    }

    #[inline(always)]
    pub fn is_self_capture(&self, mv: Move) -> bool {
        if !mv.is_capture() || mv.flag() == FLAG_EN_PASSANT {
            return false;
        }
        let to = mv.to();
        (self.occ[self.side] & (1u64 << to)) != 0
    }

    // Fast O(1) pseudo-legality check so TT move can be tried BEFORE generating all 50-70 moves!
    #[inline]
    pub fn is_pseudo_legal(&self, mv: Move) -> bool {
        if mv.is_none() || self.variant == VARIANT_SCHRODINGER {
            return false;
        }
        let from = mv.from();
        let to = mv.to();
        if from == to {
            return false;
        }
        let us = self.side;
        let them = us ^ 1;
        let from_bit = 1u64 << from;
        let to_bit = 1u64 << to;

        let trap_collapsed = self.variant == VARIANT_TRAPDOOR && self.trap_plies_left == 0;
        if trap_collapsed && ((INNER_6X6_BB & from_bit) == 0 || (INNER_6X6_BB & to_bit) == 0) {
            return false;
        }

        // Only fast-path own-piece moves (Dice wild enemy-piece root moves go through full movegen)
        if (self.occ[us] & from_bit) == 0 {
            return false;
        }
        let pt = self.mailbox[from] as usize;
        if pt >= 6 {
            return false;
        }
        // Unrevealed Secret Queen uses special slide+ep logic; let full movegen handle it
        if self.variant == VARIANT_SECRET_QUEEN && !self.secret_rev[us] && self.secret_sq[us] == from as u8 {
            return false;
        }

        let flag = mv.flag();
        let cannibal = is_self_capture_variant(self.variant);
        let target_occ = (self.all_occ & to_bit) != 0;

        if flag == FLAG_CASTLE_K || flag == FLAG_CASTLE_Q {
            if pt != KING || trap_collapsed {
                return false;
            }
            let ignore_check = is_royal_capture_variant(self.variant);
            if flag == FLAG_CASTLE_K {
                if us == WHITE {
                    return from == 4
                        && to == 6
                        && (self.castling & CASTLE_WK) != 0
                        && (self.pieces[WHITE][ROOK] & (1u64 << 7)) != 0
                        && (self.all_occ & ((1u64 << 5) | (1u64 << 6))) == 0
                        && (ignore_check
                            || (!self.is_sq_attacked_by(4, BLACK)
                                && !self.is_sq_attacked_by(5, BLACK)
                                && !self.is_sq_attacked_by(6, BLACK)));
                } else {
                    return from == 60
                        && to == 62
                        && (self.castling & CASTLE_BK) != 0
                        && (self.pieces[BLACK][ROOK] & (1u64 << 63)) != 0
                        && (self.all_occ & ((1u64 << 61) | (1u64 << 62))) == 0
                        && (ignore_check
                            || (!self.is_sq_attacked_by(60, WHITE)
                                && !self.is_sq_attacked_by(61, WHITE)
                                && !self.is_sq_attacked_by(62, WHITE)));
                }
            } else if us == WHITE {
                return from == 4
                    && to == 2
                    && (self.castling & CASTLE_WQ) != 0
                    && (self.pieces[WHITE][ROOK] & (1u64 << 0)) != 0
                    && (self.all_occ & ((1u64 << 1) | (1u64 << 2) | (1u64 << 3))) == 0
                    && (ignore_check
                        || (!self.is_sq_attacked_by(4, BLACK)
                            && !self.is_sq_attacked_by(3, BLACK)
                            && !self.is_sq_attacked_by(2, BLACK)));
            } else {
                return from == 60
                    && to == 58
                    && (self.castling & CASTLE_BQ) != 0
                    && (self.pieces[BLACK][ROOK] & (1u64 << 56)) != 0
                    && (self.all_occ & ((1u64 << 57) | (1u64 << 58) | (1u64 << 59))) == 0
                    && (ignore_check
                        || (!self.is_sq_attacked_by(60, WHITE)
                            && !self.is_sq_attacked_by(59, WHITE)
                            && !self.is_sq_attacked_by(58, WHITE)));
            }
        }

        if flag == FLAG_EN_PASSANT {
            if pt != PAWN || self.ep_sq != to as u8 || target_occ {
                return false;
            }
            let cap_sq = if us == WHITE { to.wrapping_sub(8) } else { to + 8 };
            return cap_sq < 64
                && (self.pieces[them][PAWN] & (1u64 << cap_sq)) != 0
                && (pawn_attacks(us, from) & to_bit) != 0;
        }

        // Check capture vs quiet occupancy consistency
        if mv.is_capture() {
            if !target_occ {
                return false;
            }
            if (self.occ[us] & to_bit) != 0 {
                if !cannibal || self.mailbox[to] == KING as u8 {
                    return false;
                }
            }
        } else if target_occ {
            return false;
        }

        if pt == PAWN {
            let promo_rank = if trap_collapsed {
                if us == WHITE { 6 } else { 1 }
            } else if us == WHITE {
                7
            } else {
                0
            };
            let to_rank = to >> 3;
            if mv.is_promo() != (to_rank == promo_rank) {
                return false;
            }
            if mv.is_capture() {
                return (pawn_attacks(us, from) & to_bit) != 0;
            }
            if flag == FLAG_DOUBLE_PUSH {
                let start_rank = if us == WHITE { 1 } else { 6 };
                let mid = if us == WHITE { from + 8 } else { from.wrapping_sub(8) };
                let dst = if us == WHITE { from + 16 } else { from.wrapping_sub(16) };
                return (from >> 3) == start_rank && to == dst && (self.all_occ & (1u64 << mid)) == 0;
            }
            let step = if us == WHITE { from + 8 } else { from.wrapping_sub(8) };
            return to == step;
        }

        if mv.is_promo() || flag == FLAG_DOUBLE_PUSH {
            return false;
        }

        let att = match pt {
            KNIGHT => knight_attacks(from),
            BISHOP => bishop_attacks(from, self.all_occ),
            ROOK => rook_attacks(from, self.all_occ),
            QUEEN => queen_attacks(from, self.all_occ),
            KING => king_attacks(from),
            _ => 0,
        };
        (att & to_bit) != 0
    }

    #[inline(always)]
    pub fn is_repetition(&self) -> bool {
        let len = self.history_hashes.len();
        if len < 5 {
            return false;
        }
        let max_back = (self.halfmove as usize).min(len - 1);
        let cur = self.hash;
        let mut i = 2usize;
        while i <= max_back {
            if self.history_hashes[len - 1 - i] == cur {
                return true;
            }
            i += 2;
        }
        false
    }

    fn resolve_schrodinger_side(&mut self, color: usize, undo: &mut Undo) {
        let an = analyze_side(&self.pieces[color], &self.sch[color]);
        if !an.feasible {
            return;
        }
        for pt in [QM, RQ, BL, BD] {
            let mut bb = self.pieces[color][pt];
            while bb != 0 {
                let sq = bb.trailing_zeros() as usize;
                bb &= bb - 1;
                let roles = valid_roles_for_sq(&an, pt, sq);
                if let Some(concrete) = single_role_to_piece(roles) {
                    if (undo.collapsed_len as usize) < 16 {
                        undo.collapsed[undo.collapsed_len as usize] =
                            (color as u8, sq as u8, pt as u8, concrete as u8);
                        undo.collapsed_len += 1;
                    }
                    self.remove_piece(color, pt, sq);
                    self.put_piece(color, concrete, sq);
                }
            }
        }
        // Collapse captured quantum pieces in pool counters if forced
        if self.sch[color].cap_rq > 0 {
            if let Some(c) = single_role_to_piece(an.roles_rq) {
                let n = self.sch[color].cap_rq;
                self.sch[color].cap_rq = 0;
                if c == ROOK { self.sch[color].cap_r += n; }
                else if c == QUEEN { self.sch[color].cap_q += n; }
            }
        }
        if self.sch[color].cap_qbl > 0 {
            if let Some(c) = single_role_to_piece(an.roles_bl) {
                let n = self.sch[color].cap_qbl;
                self.sch[color].cap_qbl = 0;
                if c == BISHOP { self.sch[color].cap_bl += n; }
                else if c == QUEEN { self.sch[color].cap_q += n; }
            }
        }
        if self.sch[color].cap_qbd > 0 {
            if let Some(c) = single_role_to_piece(an.roles_bd) {
                let n = self.sch[color].cap_qbd;
                self.sch[color].cap_qbd = 0;
                if c == BISHOP { self.sch[color].cap_bd += n; }
                else if c == QUEEN { self.sch[color].cap_q += n; }
            }
        }
    }

    // Fast check whether `self.side` has any legal 8x8 move (used ONLY when Move 12 gives check!)
    fn has_any_legal_move_pre_drop(&mut self) -> bool {
        let mut list = MoveList::new();
        // Temporarily keep trap_plies_left >= 2 so make_move won't recurse into drop
        let saved_td = self.trap_plies_left;
        self.trap_plies_left = 2;
        crate::movegen::generate_pseudo_moves(self, &mut list, false, 0x3F, true);
        let defender = self.side;
        let mut found = false;
        for i in 0..list.len {
            let mv = list.moves[i];
            let u = self.make_move(mv);
            if !self.in_check(defender) {
                found = true;
            }
            self.unmake_move(mv, &u);
            if found {
                break;
            }
        }
        self.trap_plies_left = saved_td;
        found
    }

    #[inline]
    pub fn make_move(&mut self, mv: Move) -> Undo {
        let turn_color = self.side;
        let them = turn_color ^ 1;
        let from = mv.from();
        let to = mv.to();
        let flag = mv.flag();
        let us = self.color_at(from);
        let moved = self.mailbox[from] as usize;
        let is_sch = self.variant == VARIANT_SCHRODINGER;
        let is_td = self.variant == VARIANT_TRAPDOOR;

        let mut undo = Undo {
            castling: self.castling,
            ep_sq: self.ep_sq,
            halfmove: self.halfmove,
            cap_piece: NONE_PIECE,
            cap_color: 0,
            hash: self.hash,
            pawn_hash: self.pawn_hash,
            secret_sq: self.secret_sq,
            secret_rev: self.secret_rev,
            moved_piece: moved as u8,
            castle_corner_was_qm: false,
            sch: self.sch,
            collapsed: [(0, 0, 0, 0); 16],
            collapsed_len: 0,
            trap_plies_left: self.trap_plies_left,
            trap_dropped: [(0, 0, 0); 28],
            trap_dropped_len: 0,
            trap_auto_promo: [(0, 0); 12],
            trap_auto_promo_len: 0,
        };

        if is_sch {
            self.hash ^= hash_schrodinger_side(WHITE, &self.sch[WHITE]);
            self.hash ^= hash_schrodinger_side(BLACK, &self.sch[BLACK]);
        }

        // Clear old ep hash
        if self.ep_sq < 64 {
            self.hash ^= ZOBRIST.ep_file[(self.ep_sq & 7) as usize];
            self.ep_sq = NO_SQ;
        }

        // Remove old castling hash
        self.hash ^= ZOBRIST.castling[self.castling as usize];

        let mut reset_hm = moved == PAWN;

        // Handle capture first
        if flag == FLAG_EN_PASSANT {
            let cap_sq = if us == WHITE { to - 8 } else { to + 8 };
            undo.cap_piece = PAWN as u8;
            undo.cap_color = them as u8;
            self.remove_piece(them, PAWN, cap_sq);
            if self.variant == VARIANT_SECRET_QUEEN && self.secret_sq[them] == cap_sq as u8 {
                if !self.secret_rev[them] {
                    self.hash ^= ZOBRIST.secret_sq[them][cap_sq];
                }
                self.secret_sq[them] = NO_SQ;
                self.secret_rev[them] = true;
            }
            reset_hm = true;
        } else if mv.is_capture() {
            let cap_piece = self.mailbox[to];
            if cap_piece != NONE_PIECE {
                let cap_color = self.color_at(to);
                undo.cap_piece = cap_piece;
                undo.cap_color = cap_color as u8;
                self.remove_piece(cap_color, cap_piece as usize, to);
                if self.variant == VARIANT_SECRET_QUEEN && self.secret_sq[cap_color] == to as u8 {
                    if !self.secret_rev[cap_color] {
                        self.hash ^= ZOBRIST.secret_sq[cap_color][to];
                    }
                    self.secret_sq[cap_color] = NO_SQ;
                    self.secret_rev[cap_color] = true;
                }
                if is_sch {
                    match cap_piece as usize {
                        QUEEN => self.sch[cap_color].cap_q += 1,
                        ROOK => self.sch[cap_color].cap_r += 1,
                        BISHOP => {
                            if is_light_sq(to) {
                                self.sch[cap_color].cap_bl += 1;
                            } else {
                                self.sch[cap_color].cap_bd += 1;
                            }
                        }
                        KNIGHT => self.sch[cap_color].cap_n += 1,
                        RQ => self.sch[cap_color].cap_rq += 1,
                        BL => self.sch[cap_color].cap_qbl += 1,
                        BD => self.sch[cap_color].cap_qbd += 1,
                        QM => self.sch[cap_color].cap_qm += 1,
                        _ => {}
                    }
                }
                reset_hm = true;
            }
        }

        // Handle move / promotion / castle / secret queen / schrodinger
        if mv.is_promo() {
            let promo = if is_sch {
                if is_light_sq(to) {
                    self.sch[us].promo_l += 1;
                } else {
                    self.sch[us].promo_d += 1;
                }
                QM
            } else {
                mv.promo_piece()
            };
            self.remove_piece(us, moved, from);
            self.put_piece(us, promo, to);
        } else if flag == FLAG_CASTLE_K {
            self.move_piece(us, KING, from, to);
            let (rf, rt) = if us == WHITE { (7, 5) } else { (63, 61) };
            if is_sch && self.mailbox[rf] as usize == QM {
                undo.castle_corner_was_qm = true;
                self.remove_piece(us, QM, rf);
                self.put_piece(us, ROOK, rt);
            } else {
                self.move_piece(us, ROOK, rf, rt);
            }
        } else if flag == FLAG_CASTLE_Q {
            self.move_piece(us, KING, from, to);
            let (rf, rt) = if us == WHITE { (0, 3) } else { (56, 59) };
            if is_sch && self.mailbox[rf] as usize == QM {
                undo.castle_corner_was_qm = true;
                self.remove_piece(us, QM, rf);
                self.put_piece(us, ROOK, rt);
            } else {
                self.move_piece(us, ROOK, rf, rt);
            }
        } else if is_sch && is_quantum_piece(moved) {
            let dr = ((to >> 3) as i32 - (from >> 3) as i32).abs();
            let df = ((to & 7) as i32 - (from & 7) as i32).abs();
            let is_knight = (dr == 2 && df == 1) || (dr == 1 && df == 2);
            let is_straight = (dr == 0 || df == 0) && (dr + df > 0);
            let is_diag = dr == df && dr > 0;
            let new_pt = match moved {
                QM => {
                    if is_knight {
                        KNIGHT
                    } else if is_straight {
                        RQ
                    } else if is_light_sq(from) {
                        BL
                    } else {
                        BD
                    }
                }
                RQ => {
                    if is_diag { QUEEN } else { RQ }
                }
                BL | BD => {
                    if is_straight { QUEEN } else { moved }
                }
                _ => moved,
            };
            self.remove_piece(us, moved, from);
            self.put_piece(us, new_pt, to);
        } else {
            // Check Secret Queen unrevealed mover
            let is_unrev_sq = self.variant == VARIANT_SECRET_QUEEN
                && !self.secret_rev[us]
                && self.secret_sq[us] == from as u8;

            if is_unrev_sq {
                self.hash ^= ZOBRIST.secret_sq[us][from];
                let fr = (from >> 3) as i32;
                let ff = (from & 7) as i32;
                let tr = (to >> 3) as i32;
                let tf = (to & 7) as i32;
                let dir = if us == WHITE { 1 } else { -1 };
                let start_rank = if us == WHITE { 1 } else { 6 };
                let end_rank = if us == WHITE { 7 } else { 0 };
                let dr = tr - fr;
                let df = (tf - ff).abs();
                let is_std_pawn = if !mv.is_capture() {
                    (dr == dir && df == 0) || (fr == start_rank && dr == 2 * dir && df == 0)
                } else {
                    dr == dir && df == 1
                };
                if !is_std_pawn || tr == end_rank {
                    self.remove_piece(us, moved, from);
                    self.put_piece(us, QUEEN, to);
                    self.secret_sq[us] = to as u8;
                    self.secret_rev[us] = true;
                } else {
                    self.move_piece(us, moved, from, to);
                    self.secret_sq[us] = to as u8;
                    self.hash ^= ZOBRIST.secret_sq[us][to];
                }
            } else {
                self.move_piece(us, moved, from, to);
                if self.variant == VARIANT_SECRET_QUEEN && self.secret_sq[us] == from as u8 {
                    self.secret_sq[us] = to as u8;
                }
            }
        }

        if is_sch {
            self.resolve_schrodinger_side(WHITE, &mut undo);
            self.resolve_schrodinger_side(BLACK, &mut undo);
            self.hash ^= hash_schrodinger_side(WHITE, &self.sch[WHITE]);
            self.hash ^= hash_schrodinger_side(BLACK, &self.sch[BLACK]);
        } else if self.variant == VARIANT_SECRET_QUEEN
            && !self.secret_rev[us]
            && self.secret_sq[us] < 64
        {
            // Moving any piece that uncovers a clear Queen line of sight from our unrevealed
            // Secret Queen to the enemy King automatically reveals our Secret Queen!
            let sq = self.secret_sq[us] as usize;
            let ek_bb = self.pieces[them][KING];
            if ek_bb != 0 && (queen_attacks(sq, self.all_occ) & ek_bb) != 0 {
                self.hash ^= ZOBRIST.secret_sq[us][sq];
                self.remove_piece(us, PAWN, sq);
                self.put_piece(us, QUEEN, sq);
                self.secret_rev[us] = true;
                undo.collapsed[0] = (us as u8, sq as u8, PAWN as u8, QUEEN as u8);
                undo.collapsed_len = 1;
            }
        }

        // Set en passant square on double push (only when moving own piece)
        if flag == FLAG_DOUBLE_PUSH && us == turn_color {
            let ep = if us == WHITE { from + 8 } else { from - 8 };
            self.ep_sq = ep as u8;
            self.hash ^= ZOBRIST.ep_file[(ep & 7) as usize];
        }

        // Update castling rights
        self.castling &= CASTLE_MASK[from] & CASTLE_MASK[to];
        self.hash ^= ZOBRIST.castling[self.castling as usize];

        self.halfmove = if reset_hm { 0 } else { self.halfmove + 1 };
        self.side = them;
        self.hash ^= ZOBRIST.side;

        // Trapdoor Chess: decrement countdown and execute exact Move-12 Outer-Ring Drop!
        if is_td && self.trap_plies_left > 0 {
            if self.trap_plies_left == 1 {
                // Only drop if the move is legal on 8x8 AND did not already deliver checkmate on 8x8!
                if !self.in_check(us) {
                    let pre_drop_mate = self.in_check(them) && !self.has_any_legal_move_pre_drop();
                    if !pre_drop_mate {
                        self.hash ^= ZOBRIST.trap_plies[1] ^ ZOBRIST.trap_plies[0];
                        self.trap_plies_left = 0;

                        // Remove all outer-ring pieces (recording for O(1) zero-heap unmake!)
                        let mut rim = self.all_occ & OUTER_RING_BB;
                        while rim != 0 {
                            let sq = rim.trailing_zeros() as usize;
                            rim &= rim - 1;
                            let col = self.color_at(sq);
                            let pt = self.mailbox[sq] as usize;
                            if (undo.trap_dropped_len as usize) < 28 {
                                undo.trap_dropped[undo.trap_dropped_len as usize] =
                                    (col as u8, pt as u8, sq as u8);
                                undo.trap_dropped_len += 1;
                            }
                            self.remove_piece(col, pt, sq);
                        }

                        // Permanently clear castling rights & any outer-ring en passant square
                        if self.castling != 0 {
                            self.hash ^= ZOBRIST.castling[self.castling as usize];
                            self.castling = 0;
                            self.hash ^= ZOBRIST.castling[0];
                        }
                        if self.ep_sq < 64 && (OUTER_RING_BB & (1u64 << (self.ep_sq as usize))) != 0 {
                            self.hash ^= ZOBRIST.ep_file[(self.ep_sq & 7) as usize];
                            self.ep_sq = NO_SQ;
                        }

                        // Auto-promote surviving pawns already standing on the new 6x6 back ranks (rank 7 for W, rank 2 for B)
                        let mut wp_auto = self.pieces[WHITE][PAWN] & RANK_7 & INNER_6X6_BB;
                        while wp_auto != 0 {
                            let sq = wp_auto.trailing_zeros() as usize;
                            wp_auto &= wp_auto - 1;
                            if (undo.trap_auto_promo_len as usize) < 12 {
                                undo.trap_auto_promo[undo.trap_auto_promo_len as usize] = (WHITE as u8, sq as u8);
                                undo.trap_auto_promo_len += 1;
                            }
                            self.remove_piece(WHITE, PAWN, sq);
                            self.put_piece(WHITE, QUEEN, sq);
                        }
                        let mut bp_auto = self.pieces[BLACK][PAWN] & RANK_2 & INNER_6X6_BB;
                        while bp_auto != 0 {
                            let sq = bp_auto.trailing_zeros() as usize;
                            bp_auto &= bp_auto - 1;
                            if (undo.trap_auto_promo_len as usize) < 12 {
                                undo.trap_auto_promo[undo.trap_auto_promo_len as usize] = (BLACK as u8, sq as u8);
                                undo.trap_auto_promo_len += 1;
                            }
                            self.remove_piece(BLACK, PAWN, sq);
                            self.put_piece(BLACK, QUEEN, sq);
                        }

                        if undo.trap_dropped_len > 0 {
                            self.halfmove = 0;
                        }
                    }
                }
            } else {
                let prev = self.trap_plies_left as usize;
                self.trap_plies_left -= 1;
                self.hash ^= ZOBRIST.trap_plies[prev] ^ ZOBRIST.trap_plies[prev - 1];
            }
        }

        self.history_hashes.push(self.hash);

        undo
    }

    #[inline]
    pub fn unmake_move(&mut self, mv: Move, undo: &Undo) {
        self.history_hashes.pop();
        let next_side = self.side;
        let prev_side = next_side ^ 1;
        self.side = prev_side;

        // First reverse Trapdoor Move-12 auto-promotions & dropped rim pieces (exact reverse order of make_move!)
        if undo.trap_auto_promo_len > 0 {
            for k in (0..(undo.trap_auto_promo_len as usize)).rev() {
                let (col, sq) = undo.trap_auto_promo[k];
                self.remove_piece(col as usize, QUEEN, sq as usize);
                self.put_piece(col as usize, PAWN, sq as usize);
            }
        }
        if undo.trap_dropped_len > 0 {
            for k in (0..(undo.trap_dropped_len as usize)).rev() {
                let (col, pt, sq) = undo.trap_dropped[k];
                self.put_piece(col as usize, pt as usize, sq as usize);
            }
        }
        self.trap_plies_left = undo.trap_plies_left;

        // Next reverse any Schrödinger automatic collapses
        if undo.collapsed_len > 0 {
            for k in (0..(undo.collapsed_len as usize)).rev() {
                let (col, sq, old_pt, new_pt) = undo.collapsed[k];
                self.remove_piece(col as usize, new_pt as usize, sq as usize);
                self.put_piece(col as usize, old_pt as usize, sq as usize);
            }
        }

        let from = mv.from();
        let to = mv.to();
        let flag = mv.flag();
        let us = self.color_at(to);
        let moved = undo.moved_piece as usize;

        if mv.is_promo() {
            let cur_at_to = self.mailbox[to] as usize;
            self.remove_piece(us, cur_at_to, to);
            self.put_piece(us, moved, from);
        } else if flag == FLAG_CASTLE_K {
            self.move_piece(us, KING, to, from);
            let (rf, rt) = if us == WHITE { (7, 5) } else { (63, 61) };
            if undo.castle_corner_was_qm {
                self.remove_piece(us, ROOK, rt);
                self.put_piece(us, QM, rf);
            } else {
                self.move_piece(us, ROOK, rt, rf);
            }
        } else if flag == FLAG_CASTLE_Q {
            self.move_piece(us, KING, to, from);
            let (rf, rt) = if us == WHITE { (0, 3) } else { (56, 59) };
            if undo.castle_corner_was_qm {
                self.remove_piece(us, ROOK, rt);
                self.put_piece(us, QM, rf);
            } else {
                self.move_piece(us, ROOK, rt, rf);
            }
        } else {
            let cur_at_to = self.mailbox[to] as usize;
            if cur_at_to != moved {
                self.remove_piece(us, cur_at_to, to);
                self.put_piece(us, moved, from);
            } else {
                self.move_piece(us, moved, to, from);
            }
        }

        if undo.cap_piece != NONE_PIECE {
            let cap_sq = if flag == FLAG_EN_PASSANT {
                if us == WHITE { to - 8 } else { to + 8 }
            } else {
                to
            };
            self.put_piece(undo.cap_color as usize, undo.cap_piece as usize, cap_sq);
        }

        self.castling = undo.castling;
        self.ep_sq = undo.ep_sq;
        self.halfmove = undo.halfmove;
        self.secret_sq = undo.secret_sq;
        self.secret_rev = undo.secret_rev;
        self.sch = undo.sch;
        self.hash = undo.hash;
        self.pawn_hash = undo.pawn_hash;
    }

    #[inline]
    pub fn make_null_move(&mut self) -> (u8, u64, u8) {
        let prev_ep = self.ep_sq;
        let prev_hash = self.hash;
        let prev_td = self.trap_plies_left;
        if self.ep_sq < 64 {
            self.hash ^= ZOBRIST.ep_file[(self.ep_sq & 7) as usize];
            self.ep_sq = NO_SQ;
        }
        if self.variant == VARIANT_TRAPDOOR && self.trap_plies_left > 1 {
            let p = self.trap_plies_left as usize;
            self.trap_plies_left -= 1;
            self.hash ^= ZOBRIST.trap_plies[p] ^ ZOBRIST.trap_plies[p - 1];
        }
        self.side ^= 1;
        self.hash ^= ZOBRIST.side;
        self.history_hashes.push(self.hash);
        (prev_ep, prev_hash, prev_td)
    }

    #[inline]
    pub fn unmake_null_move(&mut self, prev_ep: u8, prev_hash: u64, prev_td: u8) {
        self.history_hashes.pop();
        self.side ^= 1;
        self.ep_sq = prev_ep;
        self.trap_plies_left = prev_td;
        self.hash = prev_hash;
    }

    // All attackers of `sq` across both colors given custom occupancy `occ`
    #[inline(always)]
    pub fn attackers_to(&self, sq: usize, occ: u64) -> u64 {
        let mut wq = self.pieces[WHITE][QUEEN];
        let mut bq = self.pieces[BLACK][QUEEN];
        if self.variant == VARIANT_SECRET_QUEEN {
            if !self.secret_rev[WHITE] && self.secret_sq[WHITE] < 64 {
                wq |= 1u64 << (self.secret_sq[WHITE] as usize);
            }
            if !self.secret_rev[BLACK] && self.secret_sq[BLACK] < 64 {
                bq |= 1u64 << (self.secret_sq[BLACK] as usize);
            }
        }
        let bishops_queens = self.pieces[WHITE][BISHOP] | self.pieces[BLACK][BISHOP] | wq | bq;
        let rooks_queens = self.pieces[WHITE][ROOK] | self.pieces[BLACK][ROOK] | wq | bq;

        (pawn_attacks(BLACK, sq) & self.pieces[WHITE][PAWN])
            | (pawn_attacks(WHITE, sq) & self.pieces[BLACK][PAWN])
            | (knight_attacks(sq) & (self.pieces[WHITE][KNIGHT] | self.pieces[BLACK][KNIGHT]))
            | (king_attacks(sq) & (self.pieces[WHITE][KING] | self.pieces[BLACK][KING]))
            | (bishop_attacks(sq, occ) & bishops_queens)
            | (rook_attacks(sq, occ) & rooks_queens)
    }

    // Bitboard X-ray Static Exchange Evaluation (accurate for enemy, Cannibal & Secret Queen!)
    #[inline]
    pub fn see_ge(&self, mv: Move, threshold: i32) -> bool {
        let from = mv.from();
        let to = mv.to();
        let flag = mv.flag();

        let next_victim = if mv.is_promo() {
            if self.variant == VARIANT_SCHRODINGER { QM } else { mv.promo_piece() }
        } else {
            self.eff_piece_at(from)
        };

        let mut balance = if flag == FLAG_EN_PASSANT {
            let ep_cap_sq = if self.side == WHITE { to - 8 } else { to + 8 };
            SEE_VALUE[self.eff_piece_at(ep_cap_sq)]
        } else if mv.is_capture() {
            let cap = self.eff_piece_at(to);
            if cap >= NUM_PIECES {
                0
            } else if self.color_at(to) == self.side {
                -SEE_VALUE[cap]
            } else {
                SEE_VALUE[cap]
            }
        } else {
            0
        };

        if mv.is_promo() {
            balance += SEE_VALUE[next_victim] - SEE_VALUE[PAWN];
        }

        balance -= threshold;
        if balance < 0 {
            return false;
        }

        balance -= SEE_VALUE[next_victim];
        if balance >= 0 {
            return true;
        }

        let mut occ = (self.all_occ ^ (1u64 << from)) | (1u64 << to);
        if flag == FLAG_EN_PASSANT {
            let cap_sq = if self.side == WHITE { to - 8 } else { to + 8 };
            occ ^= 1u64 << cap_sq;
        }

        let mut attackers = self.attackers_to(to, occ) & occ;
        let mut stm = self.side ^ 1;

        let mut sq_bits = [0u64; 2];
        if self.variant == VARIANT_SECRET_QUEEN {
            if !self.secret_rev[WHITE] && self.secret_sq[WHITE] < 64 {
                sq_bits[WHITE] = 1u64 << (self.secret_sq[WHITE] as usize);
            }
            if !self.secret_rev[BLACK] && self.secret_sq[BLACK] < 64 {
                sq_bits[BLACK] = 1u64 << (self.secret_sq[BLACK] as usize);
            }
        }

        let diag = self.pieces[WHITE][BISHOP]
            | self.pieces[BLACK][BISHOP]
            | self.pieces[WHITE][QUEEN]
            | self.pieces[BLACK][QUEEN]
            | sq_bits[WHITE]
            | sq_bits[BLACK];
        let orth = self.pieces[WHITE][ROOK]
            | self.pieces[BLACK][ROOK]
            | self.pieces[WHITE][QUEEN]
            | self.pieces[BLACK][QUEEN]
            | sq_bits[WHITE]
            | sq_bits[BLACK];

        loop {
            let my_attackers = attackers & self.occ[stm];
            if my_attackers == 0 {
                break;
            }

            // Pick least valuable attacker (treating unrevealed Secret Queen as QUEEN, not PAWN!)
            let mut lva_pt = KING;
            let mut lva_sq = 0usize;
            for pt in 0..6 {
                let mut bb = my_attackers & self.pieces[stm][pt];
                if pt == PAWN {
                    bb &= !sq_bits[stm];
                } else if pt == QUEEN {
                    bb |= my_attackers & sq_bits[stm];
                }
                if bb != 0 {
                    lva_pt = pt;
                    lva_sq = bb.trailing_zeros() as usize;
                    break;
                }
            }

            occ ^= 1u64 << lva_sq;
            if lva_pt == PAWN || lva_pt == BISHOP || lva_pt == QUEEN {
                attackers |= bishop_attacks(to, occ) & diag;
            }
            if lva_pt == ROOK || lva_pt == QUEEN {
                attackers |= rook_attacks(to, occ) & orth;
            }
            attackers &= occ;

            stm ^= 1;
            balance = -balance - 1 - SEE_VALUE[lva_pt];
            if balance >= 0 {
                // If last attacker was king and opponent still has attackers, king can't capture
                if lva_pt == KING && (attackers & self.occ[stm]) != 0 {
                    stm ^= 1;
                }
                break;
            }
        }

        stm != self.side
    }
}
