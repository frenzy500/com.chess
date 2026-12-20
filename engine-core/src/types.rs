#![allow(dead_code)]

pub const WHITE: usize = 0;
pub const BLACK: usize = 1;

pub const PAWN: usize = 0;
pub const KNIGHT: usize = 1;
pub const BISHOP: usize = 2;
pub const ROOK: usize = 3;
pub const QUEEN: usize = 4;
pub const KING: usize = 5;
pub const QM: usize = 6;
pub const RQ: usize = 7;
pub const BL: usize = 8;
pub const BD: usize = 9;
pub const NUM_PIECES: usize = 10;
pub const NONE_PIECE: u8 = 10;
pub const NO_SQ: u8 = 64;

pub const VARIANT_STANDARD: u8 = 0;
pub const VARIANT_CANNIBAL: u8 = 1;
pub const VARIANT_SECRET_QUEEN: u8 = 2;
pub const VARIANT_DICE: u8 = 3;
pub const VARIANT_FOG: u8 = 4;
pub const VARIANT_PREMOVE: u8 = 5;
pub const VARIANT_SCHRODINGER: u8 = 6;
pub const VARIANT_TRAPDOOR: u8 = 7;

pub const TRAPDOOR_DROP_PLY: u8 = 24;
pub const OUTER_RING_BB: u64 = 0xFF81_8181_8181_81FF;
pub const INNER_6X6_BB: u64 = !OUTER_RING_BB;
pub const INNER_CORE_4X4_BB: u64 = 0x0000_3C3C_3C3C_0000;
pub const INNER_CENTER_2X2_BB: u64 = 0x0000_0018_1800_0000;
pub const INNER_CORNERS_6X6_BB: u64 = (1u64 << 9) | (1u64 << 14) | (1u64 << 49) | (1u64 << 54);
pub const INNER_EDGE_6X6_BB: u64 = INNER_6X6_BB & !INNER_CORE_4X4_BB;

pub const CASTLE_WK: u8 = 1;
pub const CASTLE_WQ: u8 = 2;
pub const CASTLE_BK: u8 = 4;
pub const CASTLE_BQ: u8 = 8;

pub const MAX_PLY: usize = 128;
pub const MAX_MOVES: usize = 256;

pub const INF_SCORE: i32 = 32000;
pub const MATE_SCORE: i32 = 30000;
pub const MATE_THRESHOLD: i32 = 29000;

// Move flags (4 bits)
pub const FLAG_QUIET: u16 = 0;
pub const FLAG_DOUBLE_PUSH: u16 = 1;
pub const FLAG_CASTLE_K: u16 = 2;
pub const FLAG_CASTLE_Q: u16 = 3;
pub const FLAG_CAPTURE: u16 = 4;
pub const FLAG_EN_PASSANT: u16 = 5;
pub const FLAG_PROMO_N: u16 = 8;
pub const FLAG_PROMO_B: u16 = 9;
pub const FLAG_PROMO_R: u16 = 10;
pub const FLAG_PROMO_Q: u16 = 11;
pub const FLAG_PROMO_CAP_N: u16 = 12;
pub const FLAG_PROMO_CAP_B: u16 = 13;
pub const FLAG_PROMO_CAP_R: u16 = 14;
pub const FLAG_PROMO_CAP_Q: u16 = 15;

#[derive(Copy, Clone, Eq, PartialEq, Default, Debug)]
pub struct Move(pub u16);

impl Move {
    pub const NONE: Move = Move(0);

    #[inline(always)]
    pub const fn new(from: usize, to: usize, flag: u16) -> Self {
        Move((from as u16) | ((to as u16) << 6) | (flag << 12))
    }

    #[inline(always)]
    pub const fn is_none(self) -> bool {
        self.0 == 0
    }

    #[inline(always)]
    pub const fn from(self) -> usize {
        (self.0 & 63) as usize
    }

    #[inline(always)]
    pub const fn to(self) -> usize {
        ((self.0 >> 6) & 63) as usize
    }

    #[inline(always)]
    pub const fn flag(self) -> u16 {
        self.0 >> 12
    }

    #[inline(always)]
    pub const fn is_capture(self) -> bool {
        let f = self.flag();
        f == FLAG_CAPTURE || f == FLAG_EN_PASSANT || f >= FLAG_PROMO_CAP_N
    }

    #[inline(always)]
    pub const fn is_promo(self) -> bool {
        self.flag() >= FLAG_PROMO_N
    }

    #[inline(always)]
    pub const fn is_tactical(self) -> bool {
        self.is_capture() || self.is_promo()
    }

    #[inline(always)]
    pub const fn is_castle(self) -> bool {
        let f = self.flag();
        f == FLAG_CASTLE_K || f == FLAG_CASTLE_Q
    }

    #[inline(always)]
    pub const fn promo_piece(self) -> usize {
        match self.flag() & 3 {
            0 => KNIGHT,
            1 => BISHOP,
            2 => ROOK,
            _ => QUEEN,
        }
    }

    pub fn to_uci(self) -> String {
        if self.is_none() {
            return "0000".to_string();
        }
        let f = self.from();
        let t = self.to();
        let ff = (b'a' + (f & 7) as u8) as char;
        let fr = (b'1' + (f >> 3) as u8) as char;
        let tf = (b'a' + (t & 7) as u8) as char;
        let tr = (b'1' + (t >> 3) as u8) as char;
        let mut s = String::with_capacity(5);
        s.push(ff);
        s.push(fr);
        s.push(tf);
        s.push(tr);
        if self.is_promo() {
            let p = match self.promo_piece() {
                KNIGHT => 'n',
                BISHOP => 'b',
                ROOK => 'r',
                _ => 'q',
            };
            s.push(p);
        }
        s
    }
}

#[inline(always)]
pub const fn sq_from_rc(r: usize, c: usize) -> usize {
    (7 - r) * 8 + c
}

#[inline(always)]
pub const fn rc_from_sq(sq: usize) -> (usize, usize) {
    (7 - (sq >> 3), sq & 7)
}

#[inline(always)]
pub const fn sq_rank(sq: usize) -> usize {
    sq >> 3
}

#[inline(always)]
pub const fn sq_file(sq: usize) -> usize {
    sq & 7
}

#[inline(always)]
pub const fn flip_sq(sq: usize) -> usize {
    sq ^ 56
}

#[inline(always)]
pub const fn is_royal_capture_variant(variant: u8) -> bool {
    variant == VARIANT_DICE
        || variant == VARIANT_FOG
        || variant == VARIANT_PREMOVE
        || variant == VARIANT_SCHRODINGER
}

#[inline(always)]
pub const fn piece_to_hist_idx(pt: usize) -> usize {
    match pt {
        0..=5 => pt,
        QM => KNIGHT,
        RQ => ROOK,
        BL | BD => BISHOP,
        _ => 0,
    }
}

#[inline(always)]
pub const fn is_self_capture_variant(variant: u8) -> bool {
    variant == VARIANT_CANNIBAL
}

#[derive(Copy, Clone)]
pub struct MoveList {
    pub moves: [Move; MAX_MOVES],
    pub len: usize,
}

impl MoveList {
    #[inline(always)]
    pub const fn new() -> Self {
        Self {
            moves: [Move::NONE; MAX_MOVES],
            len: 0,
        }
    }

    #[inline(always)]
    pub fn push(&mut self, mv: Move) {
        if self.len < MAX_MOVES {
            self.moves[self.len] = mv;
            self.len += 1;
        }
    }

    #[inline(always)]
    pub fn as_slice(&self) -> &[Move] {
        &self.moves[..self.len]
    }
}
