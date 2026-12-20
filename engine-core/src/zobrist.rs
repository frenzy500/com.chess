pub struct ZobristKeys {
    pub piece: [[[u64; 64]; 10]; 2],
    pub side: u64,
    pub castling: [u64; 16],
    pub ep_file: [u64; 9],
    pub secret_sq: [[u64; 65]; 2],
    pub trap_plies: [u64; 25],
}

const fn splitmix64(mut x: u64) -> (u64, u64) {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = x;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    (x, z ^ (z >> 31))
}

const fn generate_keys() -> ZobristKeys {
    let mut seed: u64 = 0x51A2_F3C9_8E7D_4B61;
    let mut piece = [[[0u64; 64]; 10]; 2];
    let mut c = 0;
    while c < 2 {
        let mut p = 0;
        while p < 10 {
            let mut s = 0;
            while s < 64 {
                let (ns, val) = splitmix64(seed);
                seed = ns;
                piece[c][p][s] = val;
                s += 1;
            }
            p += 1;
        }
        c += 1;
    }

    let (ns, side) = splitmix64(seed);
    seed = ns;

    let mut castling = [0u64; 16];
    let mut i = 0;
    while i < 16 {
        let (ns2, val) = splitmix64(seed);
        seed = ns2;
        castling[i] = val;
        i += 1;
    }

    let mut ep_file = [0u64; 9];
    let mut f = 0;
    while f < 8 {
        let (ns2, val) = splitmix64(seed);
        seed = ns2;
        ep_file[f] = val;
        f += 1;
    }

    let mut secret_sq = [[0u64; 65]; 2];
    let mut sc = 0;
    while sc < 2 {
        let mut sq = 0;
        while sq < 64 {
            let (ns2, val) = splitmix64(seed);
            seed = ns2;
            secret_sq[sc][sq] = val;
            sq += 1;
        }
        sc += 1;
    }

    let mut trap_plies = [0u64; 25];
    let mut tp = 0;
    while tp < 25 {
        let (ns2, val) = splitmix64(seed);
        seed = ns2;
        trap_plies[tp] = val;
        tp += 1;
    }

    ZobristKeys {
        piece,
        side,
        castling,
        ep_file,
        secret_sq,
        trap_plies,
    }
}

pub static ZOBRIST: ZobristKeys = generate_keys();
