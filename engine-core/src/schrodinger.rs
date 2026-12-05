use crate::types::*;

pub const ROLE_Q: u8 = 1;
pub const ROLE_R: u8 = 2;
pub const ROLE_BL: u8 = 4;
pub const ROLE_BD: u8 = 8;
pub const ROLE_N: u8 = 16;

pub const ALL_ROLES: [u8; 5] = [ROLE_Q, ROLE_R, ROLE_BL, ROLE_BD, ROLE_N];

#[inline(always)]
pub const fn is_light_sq(sq: usize) -> bool {
    (((sq >> 3) + (sq & 7)) & 1) == 1
}

#[inline(always)]
pub const fn is_quantum_piece(pt: usize) -> bool {
    pt >= QM && pt <= BD
}

#[derive(Copy, Clone, Default, Eq, PartialEq, Debug)]
pub struct SchrodingerSide {
    pub promo_l: u8,
    pub promo_d: u8,
    pub cap_q: u8,
    pub cap_r: u8,
    pub cap_bl: u8,
    pub cap_bd: u8,
    pub cap_n: u8,
    pub cap_rq: u8,
    pub cap_qbl: u8,
    pub cap_qbd: u8,
    pub cap_qm: u8,
}

#[derive(Copy, Clone, Default)]
pub struct SideAnalysis {
    pub feasible: bool,
    pub roles_rq: u8,
    pub roles_bl: u8,
    pub roles_bd: u8,
    pub roles_qml: u8,
    pub roles_qmd: u8,
    pub can_qm_take_q: bool,
    pub can_qm_take_r: bool,
}

#[derive(Copy, Clone)]
struct ItemCounts {
    b_q: u8,
    b_r: u8,
    b_bl: u8,
    b_bd: u8,
    b_n: u8,
    b_rq: u8,
    b_bl_q: u8,
    b_bd_q: u8,
    b_qml: u8,
    b_qmd: u8,
}

// Fast stack-only Kuhn's maximum bipartite matching on <= 32 items x <= 32 slots!
fn kuhn_match(
    item_masks: &[u8],
    slot_masks: &[u8],
    skip_item: usize,
    skip_slot: usize,
    match_left: &mut [i8; 32],
) -> usize {
    let n_items = item_masks.len();
    let n_slots = slot_masks.len();
    let mut match_right = [-1i8; 32];
    for x in match_left.iter_mut().take(n_items) {
        *x = -1;
    }

    fn dfs(
        u: usize,
        item_masks: &[u8],
        slot_masks: &[u8],
        skip_slot: usize,
        seen: &mut u32,
        match_left: &mut [i8; 32],
        match_right: &mut [i8; 32],
    ) -> bool {
        let im = item_masks[u];
        for v in 0..slot_masks.len() {
            if v == skip_slot || (*seen & (1u32 << v)) != 0 {
                continue;
            }
            if (im & slot_masks[v]) == 0 {
                continue;
            }
            *seen |= 1u32 << v;
            let cur = match_right[v];
            if cur < 0
                || dfs(
                    cur as usize,
                    item_masks,
                    slot_masks,
                    skip_slot,
                    seen,
                    match_left,
                    match_right,
                )
            {
                match_right[v] = u as i8;
                match_left[u] = v as i8;
                return true;
            }
        }
        false
    }

    let mut size = 0usize;
    for u in 0..n_items {
        if u == skip_item {
            continue;
        }
        let mut seen = 0u32;
        if dfs(
            u,
            item_masks,
            slot_masks,
            skip_slot,
            &mut seen,
            match_left,
            &mut match_right,
        ) {
            size += 1;
        }
    }
    let _ = n_slots;
    size
}

const LIGHT_SQUARES_BB: u64 = 0x55AA_55AA_55AA_55AA;
const DARK_SQUARES_BB: u64 = !LIGHT_SQUARES_BB;

pub fn analyze_side(pieces: &[u64; 10], side: &SchrodingerSide) -> SideAnalysis {
    let ic = ItemCounts {
        b_q: pieces[QUEEN].count_ones() as u8,
        b_r: pieces[ROOK].count_ones() as u8,
        b_bl: (pieces[BISHOP] & LIGHT_SQUARES_BB).count_ones() as u8,
        b_bd: (pieces[BISHOP] & DARK_SQUARES_BB).count_ones() as u8,
        b_n: pieces[KNIGHT].count_ones() as u8,
        b_rq: pieces[RQ].count_ones() as u8,
        b_bl_q: pieces[BL].count_ones() as u8,
        b_bd_q: pieces[BD].count_ones() as u8,
        b_qml: (pieces[QM] & LIGHT_SQUARES_BB).count_ones() as u8,
        b_qmd: (pieces[QM] & DARK_SQUARES_BB).count_ones() as u8,
    };

    let mut item_masks = [0u8; 32];
    let mut n_items = 0usize;

    let mut rep_rq: Option<usize> = None;
    let mut rep_bl: Option<usize> = None;
    let mut rep_bd: Option<usize> = None;
    let mut rep_qml: Option<usize> = None;
    let mut rep_qmd: Option<usize> = None;

    macro_rules! push_items {
        ($cnt:expr, $mask:expr, $rep:expr) => {{
            let c = $cnt as usize;
            for _ in 0..c {
                if n_items < 32 {
                    if $rep.is_none() {
                        $rep = Some(n_items);
                    }
                    item_masks[n_items] = $mask;
                    n_items += 1;
                }
            }
        }};
    }

    let mut dummy: Option<usize> = None;
    push_items!(ic.b_q + side.cap_q, ROLE_Q, dummy);
    push_items!(ic.b_r + side.cap_r, ROLE_R, dummy);
    push_items!(ic.b_bl + side.cap_bl, ROLE_BL, dummy);
    push_items!(ic.b_bd + side.cap_bd, ROLE_BD, dummy);
    push_items!(ic.b_n + side.cap_n, ROLE_N, dummy);
    push_items!(ic.b_rq + side.cap_rq, ROLE_R | ROLE_Q, rep_rq);
    push_items!(ic.b_bl_q + side.cap_qbl, ROLE_BL | ROLE_Q, rep_bl);
    push_items!(ic.b_bd_q + side.cap_qbd, ROLE_BD | ROLE_Q, rep_bd);
    push_items!(ic.b_qml, ROLE_Q | ROLE_R | ROLE_BL | ROLE_N, rep_qml);
    push_items!(ic.b_qmd, ROLE_Q | ROLE_R | ROLE_BD | ROLE_N, rep_qmd);
    push_items!(side.cap_qm, ROLE_Q | ROLE_R | ROLE_BL | ROLE_BD | ROLE_N, dummy);

    let mut slot_masks = [0u8; 32];
    let mut slot_kinds = [0u8; 32]; // 0=Q,1=R,2=BL,3=BD,4=N,5=promoL,6=promoD
    let mut n_slots = 0usize;

    let base_slots: [(u8, u8); 7] = [
        (ROLE_Q, 0),
        (ROLE_R, 1),
        (ROLE_R, 1),
        (ROLE_BL, 2),
        (ROLE_BD, 3),
        (ROLE_N, 4),
        (ROLE_N, 4),
    ];
    for (m, k) in base_slots {
        slot_masks[n_slots] = m;
        slot_kinds[n_slots] = k;
        n_slots += 1;
    }
    for _ in 0..(side.promo_l as usize) {
        if n_slots < 32 {
            slot_masks[n_slots] = ROLE_Q | ROLE_R | ROLE_BL | ROLE_N;
            slot_kinds[n_slots] = 5;
            n_slots += 1;
        }
    }
    for _ in 0..(side.promo_d as usize) {
        if n_slots < 32 {
            slot_masks[n_slots] = ROLE_Q | ROLE_R | ROLE_BD | ROLE_N;
            slot_kinds[n_slots] = 6;
            n_slots += 1;
        }
    }

    if n_items > n_slots {
        return SideAnalysis::default();
    }

    let items_slice = &item_masks[..n_items];
    let slots_slice = &slot_masks[..n_slots];
    let mut base_left = [-1i8; 32];
    let base_size = kuhn_match(items_slice, slots_slice, usize::MAX, usize::MAX, &mut base_left);
    if base_size != n_items {
        return SideAnalysis::default();
    }

    let compute_valid_roles = |rep_opt: Option<usize>| -> u8 {
        let Some(item_idx) = rep_opt else {
            return 0;
        };
        let allowed = items_slice[item_idx];
        let paired_slot = base_left[item_idx];
        let paired_mask = if paired_slot >= 0 {
            slots_slice[paired_slot as usize]
        } else {
            0
        };
        let mut valid = 0u8;
        let mut scratch = [-1i8; 32];

        for role in ALL_ROLES {
            if (allowed & role) == 0 {
                continue;
            }
            if (paired_mask & role) != 0 {
                valid |= role;
                continue;
            }
            let mut tested_kinds = 0u8;
            for s in 0..n_slots {
                if (slots_slice[s] & role) == 0 {
                    continue;
                }
                let kbit = 1u8 << slot_kinds[s];
                if (tested_kinds & kbit) != 0 {
                    continue;
                }
                tested_kinds |= kbit;
                let sub = kuhn_match(items_slice, slots_slice, item_idx, s, &mut scratch);
                if sub == n_items - 1 {
                    valid |= role;
                    break;
                }
            }
        }
        valid
    };

    let roles_rq = compute_valid_roles(rep_rq);
    let roles_bl = compute_valid_roles(rep_bl);
    let roles_bd = compute_valid_roles(rep_bd);
    let roles_qml = compute_valid_roles(rep_qml);
    let roles_qmd = compute_valid_roles(rep_qmd);

    let qm_union = roles_qml | roles_qmd;
    SideAnalysis {
        feasible: true,
        roles_rq,
        roles_bl,
        roles_bd,
        roles_qml,
        roles_qmd,
        can_qm_take_q: (qm_union & ROLE_Q) != 0,
        can_qm_take_r: (qm_union & ROLE_R) != 0,
    }
}

#[inline(always)]
pub fn single_role_to_piece(role_mask: u8) -> Option<usize> {
    if role_mask.count_ones() != 1 {
        return None;
    }
    match role_mask {
        ROLE_Q => Some(QUEEN),
        ROLE_R => Some(ROOK),
        ROLE_BL | ROLE_BD => Some(BISHOP),
        ROLE_N => Some(KNIGHT),
        _ => None,
    }
}

#[inline(always)]
pub fn valid_roles_for_sq(analysis: &SideAnalysis, pt: usize, sq: usize) -> u8 {
    match pt {
        RQ => analysis.roles_rq,
        BL => analysis.roles_bl,
        BD => analysis.roles_bd,
        QM => {
            if is_light_sq(sq) {
                analysis.roles_qml
            } else {
                analysis.roles_qmd
            }
        }
        _ => 0,
    }
}

#[inline(always)]
pub fn hash_schrodinger_side(color: usize, s: &SchrodingerSide) -> u64 {
    let mut h: u64 = if color == WHITE {
        0xA51F_9C37_E2B4_6801
    } else {
        0x5E3A_19D4_8B7C_24F3
    };
    let bytes = [
        s.promo_l, s.promo_d, s.cap_q, s.cap_r, s.cap_bl, s.cap_bd, s.cap_n, s.cap_rq, s.cap_qbl,
        s.cap_qbd, s.cap_qm,
    ];
    for (i, &b) in bytes.iter().enumerate() {
        h ^= (b as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15).rotate_left((i * 5) as u32);
    }
    h
}
