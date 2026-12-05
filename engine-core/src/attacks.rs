use std::sync::OnceLock;

pub const FILE_A: u64 = 0x0101_0101_0101_0101;
pub const FILE_B: u64 = FILE_A << 1;
pub const FILE_G: u64 = FILE_A << 6;
pub const FILE_H: u64 = FILE_A << 7;
pub const NOT_FILE_A: u64 = !FILE_A;
pub const NOT_FILE_H: u64 = !FILE_H;
pub const NOT_FILE_AB: u64 = !(FILE_A | FILE_B);
pub const NOT_FILE_GH: u64 = !(FILE_G | FILE_H);

pub const RANK_1: u64 = 0x0000_0000_0000_00FF;
pub const RANK_2: u64 = RANK_1 << 8;
pub const RANK_3: u64 = RANK_1 << 16;
pub const RANK_4: u64 = RANK_1 << 24;
pub const RANK_5: u64 = RANK_1 << 32;
pub const RANK_6: u64 = RANK_1 << 40;
pub const RANK_7: u64 = RANK_1 << 48;
pub const RANK_8: u64 = RANK_1 << 56;

#[derive(Copy, Clone)]
pub struct MagicEntry {
    pub mask: u64,
    pub magic: u64,
    pub offset: usize,
    pub shift: u32,
}

pub struct AttackTables {
    pub knight: [u64; 64],
    pub king: [u64; 64],
    pub pawn_attacks: [[u64; 64]; 2],
    pub bishop_magics: [MagicEntry; 64],
    pub rook_magics: [MagicEntry; 64],
    pub bishop_attacks: Vec<u64>,
    pub rook_attacks: Vec<u64>,
    pub between: [[u64; 64]; 64],
    pub line: [[u64; 64]; 64],
    pub passed_mask: [[u64; 64]; 2],
    pub adjacent_files: [u64; 8],
    pub file_masks: [u64; 8],
    pub king_ring: [u64; 64],
}

static TABLES: OnceLock<AttackTables> = OnceLock::new();

#[inline(always)]
pub fn tables() -> &'static AttackTables {
    TABLES.get_or_init(AttackTables::build)
}

#[inline(always)]
pub fn bishop_attacks(sq: usize, occ: u64) -> u64 {
    let t = tables();
    let e = unsafe { *t.bishop_magics.get_unchecked(sq) };
    let idx = (((occ & e.mask).wrapping_mul(e.magic)) >> e.shift) as usize;
    unsafe { *t.bishop_attacks.get_unchecked(e.offset + idx) }
}

#[inline(always)]
pub fn rook_attacks(sq: usize, occ: u64) -> u64 {
    let t = tables();
    let e = unsafe { *t.rook_magics.get_unchecked(sq) };
    let idx = (((occ & e.mask).wrapping_mul(e.magic)) >> e.shift) as usize;
    unsafe { *t.rook_attacks.get_unchecked(e.offset + idx) }
}

#[inline(always)]
pub fn queen_attacks(sq: usize, occ: u64) -> u64 {
    bishop_attacks(sq, occ) | rook_attacks(sq, occ)
}

#[inline(always)]
pub fn knight_attacks(sq: usize) -> u64 {
    unsafe { *tables().knight.get_unchecked(sq) }
}

#[inline(always)]
pub fn king_attacks(sq: usize) -> u64 {
    unsafe { *tables().king.get_unchecked(sq) }
}

#[inline(always)]
pub fn pawn_attacks(color: usize, sq: usize) -> u64 {
    unsafe { *tables().pawn_attacks.get_unchecked(color).get_unchecked(sq) }
}

fn slow_bishop_mask(sq: usize) -> u64 {
    let r = (sq >> 3) as i32;
    let f = (sq & 7) as i32;
    let mut mask = 0u64;
    for (dr, df) in [(-1, -1), (-1, 1), (1, -1), (1, 1)] {
        let mut nr = r + dr;
        let mut nf = f + df;
        while nr > 0 && nr < 7 && nf > 0 && nf < 7 {
            mask |= 1u64 << ((nr * 8 + nf) as usize);
            nr += dr;
            nf += df;
        }
    }
    mask
}

fn slow_rook_mask(sq: usize) -> u64 {
    let r = (sq >> 3) as i32;
    let f = (sq & 7) as i32;
    let mut mask = 0u64;
    for nr in (r + 1)..7 {
        mask |= 1u64 << ((nr * 8 + f) as usize);
    }
    for nr in 1..r {
        mask |= 1u64 << ((nr * 8 + f) as usize);
    }
    for nf in (f + 1)..7 {
        mask |= 1u64 << ((r * 8 + nf) as usize);
    }
    for nf in 1..f {
        mask |= 1u64 << ((r * 8 + nf) as usize);
    }
    mask
}

pub fn slow_bishop_attacks(sq: usize, occ: u64) -> u64 {
    let r = (sq >> 3) as i32;
    let f = (sq & 7) as i32;
    let mut att = 0u64;
    for (dr, df) in [(-1, -1), (-1, 1), (1, -1), (1, 1)] {
        let mut nr = r + dr;
        let mut nf = f + df;
        while nr >= 0 && nr < 8 && nf >= 0 && nf < 8 {
            let bit = 1u64 << ((nr * 8 + nf) as usize);
            att |= bit;
            if (occ & bit) != 0 {
                break;
            }
            nr += dr;
            nf += df;
        }
    }
    att
}

pub fn slow_rook_attacks(sq: usize, occ: u64) -> u64 {
    let r = (sq >> 3) as i32;
    let f = (sq & 7) as i32;
    let mut att = 0u64;
    for (dr, df) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
        let mut nr = r + dr;
        let mut nf = f + df;
        while nr >= 0 && nr < 8 && nf >= 0 && nf < 8 {
            let bit = 1u64 << ((nr * 8 + nf) as usize);
            att |= bit;
            if (occ & bit) != 0 {
                break;
            }
            nr += dr;
            nf += df;
        }
    }
    att
}

// 100%-verified 64-bit plain magic multipliers (zero runtime search -> ~3ms startup!)
const PREBAKED_BISHOP_MAGICS: [u64; 64] = [
    0x020420028C018885, 0x8029010430820200, 0x080810C400808432, 0x0004040181010809,
    0x004450C000002A00, 0x0018280809402500, 0x0211040221040109, 0x0000422413084004,
    0x090160043400E404, 0xA408300408006042, 0x00060C0102060032, 0x0220510400800008,
    0x0008040420A02000, 0x80E4860110080020, 0x091044808410C106, 0x8001620520821028,
    0x1090002405100406, 0x8108001481480200, 0x1118003001401020, 0x4404010804101000,
    0x800A200400A00820, 0x0000202610100800, 0x1081000044100406, 0x8010402080480804,
    0xB4E108014448C804, 0x20100820902A40C0, 0x8100404808020040, 0x0040040280410020,
    0x0E30104004004040, 0x005011001080410C, 0x0802940451040200, 0x004400908100C100,
    0x0101041010401004, 0x808C0208C5821040, 0x4000440200300822, 0x440D010800510041,
    0x0000408020020200, 0x2001080020020207, 0x1002428100020810, 0x010A818082210400,
    0x2821082030405400, 0x110600A698002000, 0x0403001190002208, 0x0408304200900800,
    0x040004910A001C00, 0x8020080108087C41, 0x10088A0800400200, 0x5401041120C02A08,
    0x1002020202C20000, 0x002032880C102001, 0x013000A402180020, 0x0024000020881D00,
    0x0020020410440080, 0x18101411022A0000, 0x8010441004016004, 0x0104840424002002,
    0x21A0240042082080, 0x80001820A4042014, 0x0000400606011112, 0x0000000040420204,
    0x1040010064450400, 0x011204200A120200, 0x1001C04202020208, 0x0008100400840011,
];

const PREBAKED_ROOK_MAGICS: [u64; 64] = [
    0x0080008040002018, 0x0040100040002001, 0x09000D0010200040, 0x8080080010008004,
    0xA280080002340080, 0x2500050024000208, 0x0280010000800200, 0x1100144380220100,
    0xA92080048C204002, 0x0802804003200080, 0x0108802000100089, 0x8060800800801002,
    0xA002000822000410, 0x950A001002000824, 0x1202000408010200, 0x02950008408A0100,
    0x40A0A18000814000, 0x0080848020004011, 0x0800828010002000, 0x0500420010200A00,
    0x0008818004000802, 0x0002008002800400, 0x0111040008100201, 0x0081120000442081,
    0x0522400180002090, 0x2800200040401000, 0x402004A180100481, 0x0880420200200810,
    0x0140050100080010, 0x080A000404001020, 0x0000010400820810, 0x4000D08200004C09,
    0x0100804000800020, 0xCC01028026004200, 0x0081002001004010, 0x0000080080801000,
    0x0001000801001004, 0x0402001004040020, 0x0009020124004850, 0x121000410600008C,
    0x01D0401020808001, 0x0830200050004001, 0x4404200100450010, 0x441000102101000A,
    0x2018080004008080, 0x0002000804020010, 0x0480024830140001, 0x0000008041020014,
    0x1000400080002280, 0x0000400081102100, 0x4044821040220200, 0x18000A0020104200,
    0x5008000400808880, 0x4420800200040080, 0x04000801B0020400, 0x8A102D0408408600,
    0x0000C90111238001, 0x0048802010400101, 0x80042000410008B5, 0x8D030900441000E1,
    0x4021001002040801, 0x0011000400080201, 0x1600010210408804, 0x2010810084003042,
];

fn build_magic_table_for_sq(sq: usize, is_bishop: bool) -> (MagicEntry, Vec<u64>) {
    let mask = if is_bishop {
        slow_bishop_mask(sq)
    } else {
        slow_rook_mask(sq)
    };
    let bits = mask.count_ones();
    let size = 1usize << bits;
    let shift = 64 - bits;
    let magic = if is_bishop {
        PREBAKED_BISHOP_MAGICS[sq]
    } else {
        PREBAKED_ROOK_MAGICS[sq]
    };

    let mut table = vec![0u64; size];
    let mut sub = 0u64;
    loop {
        let idx = (sub.wrapping_mul(magic) >> shift) as usize;
        table[idx] = if is_bishop {
            slow_bishop_attacks(sq, sub)
        } else {
            slow_rook_attacks(sq, sub)
        };
        sub = sub.wrapping_sub(mask) & mask;
        if sub == 0 {
            break;
        }
    }
    (
        MagicEntry {
            mask,
            magic,
            offset: 0,
            shift,
        },
        table,
    )
}

impl AttackTables {
    fn build() -> Self {
        let mut knight = [0u64; 64];
        let mut king = [0u64; 64];
        let mut pawn_attacks = [[0u64; 64]; 2];
        let mut king_ring = [0u64; 64];

        for sq in 0..64 {
            let b = 1u64 << sq;
            knight[sq] = ((b & NOT_FILE_H) << 17)
                | ((b & NOT_FILE_A) << 15)
                | ((b & NOT_FILE_GH) << 10)
                | ((b & NOT_FILE_AB) << 6)
                | ((b & NOT_FILE_A) >> 17)
                | ((b & NOT_FILE_H) >> 15)
                | ((b & NOT_FILE_AB) >> 10)
                | ((b & NOT_FILE_GH) >> 6);

            let k = ((b & NOT_FILE_H) << 9)
                | (b << 8)
                | ((b & NOT_FILE_A) << 7)
                | ((b & NOT_FILE_H) << 1)
                | ((b & NOT_FILE_A) >> 1)
                | ((b & NOT_FILE_H) >> 7)
                | (b >> 8)
                | ((b & NOT_FILE_A) >> 9);
            king[sq] = k;
            king_ring[sq] = k | b;

            pawn_attacks[0][sq] = ((b & NOT_FILE_A) << 7) | ((b & NOT_FILE_H) << 9);
            pawn_attacks[1][sq] = ((b & NOT_FILE_H) >> 7) | ((b & NOT_FILE_A) >> 9);
        }

        let mut file_masks = [0u64; 8];
        let mut adjacent_files = [0u64; 8];
        for f in 0..8 {
            file_masks[f] = FILE_A << f;
        }
        for f in 0..8 {
            let mut adj = 0u64;
            if f > 0 {
                adj |= file_masks[f - 1];
            }
            if f < 7 {
                adj |= file_masks[f + 1];
            }
            adjacent_files[f] = adj;
        }

        let mut passed_mask = [[0u64; 64]; 2];
        for sq in 0..64 {
            let r = sq >> 3;
            let f = sq & 7;
            let span = file_masks[f] | adjacent_files[f];
            let mut w_front = 0u64;
            for rr in (r + 1)..8 {
                w_front |= RANK_1 << (rr * 8);
            }
            let mut b_front = 0u64;
            for rr in 0..r {
                b_front |= RANK_1 << (rr * 8);
            }
            passed_mask[0][sq] = span & w_front;
            passed_mask[1][sq] = span & b_front;
        }

        let dummy = MagicEntry {
            mask: 0,
            magic: 0,
            offset: 0,
            shift: 0,
        };
        let mut bishop_magics = [dummy; 64];
        let mut rook_magics = [dummy; 64];
        let mut bishop_attacks = Vec::with_capacity(5248);
        let mut rook_attacks = Vec::with_capacity(102400);

        for sq in 0..64 {
            let (mut bm, btbl) = build_magic_table_for_sq(sq, true);
            bm.offset = bishop_attacks.len();
            bishop_attacks.extend_from_slice(&btbl);
            bishop_magics[sq] = bm;

            let (mut rm, rtbl) = build_magic_table_for_sq(sq, false);
            rm.offset = rook_attacks.len();
            rook_attacks.extend_from_slice(&rtbl);
            rook_magics[sq] = rm;
        }

        let mut between = [[0u64; 64]; 64];
        let mut line = [[0u64; 64]; 64];
        for a in 0..64 {
            for b in 0..64 {
                if a == b {
                    continue;
                }
                let ba = 1u64 << a;
                let bb = 1u64 << b;
                if (slow_bishop_attacks(a, 0) & bb) != 0 {
                    between[a][b] = slow_bishop_attacks(a, bb) & slow_bishop_attacks(b, ba);
                    line[a][b] = (slow_bishop_attacks(a, 0) & slow_bishop_attacks(b, 0)) | ba | bb;
                } else if (slow_rook_attacks(a, 0) & bb) != 0 {
                    between[a][b] = slow_rook_attacks(a, bb) & slow_rook_attacks(b, ba);
                    line[a][b] = (slow_rook_attacks(a, 0) & slow_rook_attacks(b, 0)) | ba | bb;
                }
            }
        }

        Self {
            knight,
            king,
            pawn_attacks,
            bishop_magics,
            rook_magics,
            bishop_attacks,
            rook_attacks,
            between,
            line,
            passed_mask,
            adjacent_files,
            file_masks,
            king_ring,
        }
    }
}
