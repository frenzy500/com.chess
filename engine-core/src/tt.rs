use crate::types::*;

pub const BOUND_NONE: u8 = 0;
pub const BOUND_UPPER: u8 = 1;
pub const BOUND_LOWER: u8 = 2;
pub const BOUND_EXACT: u8 = 3;

#[derive(Copy, Clone, Default)]
#[repr(C)]
pub struct TTEntry {
    pub key32: u32,
    pub best_move: u16,
    pub score: i16,
    pub static_eval: i16,
    pub depth: i8,
    pub bound_gen: u8,
}

impl TTEntry {
    #[inline(always)]
    pub fn bound(self) -> u8 {
        self.bound_gen & 3
    }

    #[inline(always)]
    pub fn gen(self) -> u8 {
        self.bound_gen >> 2
    }
}

pub struct TranspositionTable {
    entries: Vec<TTEntry>,
    mask: usize,
    pub generation: u8,
}

impl TranspositionTable {
    pub fn new(mb: usize) -> Self {
        let bytes = mb.max(1) * 1024 * 1024;
        let entry_size = std::mem::size_of::<TTEntry>();
        let mut count = (bytes / entry_size).max(1024);
        count = count.next_power_of_two() >> 1;
        if count < 1024 {
            count = 1024;
        }
        Self {
            entries: vec![TTEntry::default(); count],
            mask: count - 1,
            generation: 0,
        }
    }

    pub fn clear(&mut self) {
        self.entries.fill(TTEntry::default());
        self.generation = 0;
    }

    #[inline(always)]
    pub fn next_gen(&mut self) {
        self.generation = (self.generation.wrapping_add(1)) & 63;
    }

    #[inline(always)]
    pub fn probe(&self, hash: u64) -> Option<TTEntry> {
        let idx = (hash as usize) & self.mask;
        let entry = unsafe { *self.entries.get_unchecked(idx) };
        let key32 = (hash >> 32) as u32;
        if entry.key32 == key32 && entry.bound() != BOUND_NONE {
            Some(entry)
        } else {
            None
        }
    }

    #[inline(always)]
    pub fn store(
        &mut self,
        hash: u64,
        best_move: Move,
        score: i32,
        static_eval: i32,
        depth: i32,
        bound: u8,
        ply: usize,
    ) {
        let idx = (hash as usize) & self.mask;
        let key32 = (hash >> 32) as u32;
        let slot = unsafe { self.entries.get_unchecked_mut(idx) };

        let same_key = slot.key32 == key32 && slot.bound() != BOUND_NONE;
        let replace = !same_key
            || bound == BOUND_EXACT
            || slot.gen() != self.generation
            || (depth as i8) + 3 >= slot.depth;

        if replace {
            let final_move = if !best_move.is_none() {
                best_move.0
            } else if same_key {
                slot.best_move
            } else {
                0
            };
            slot.key32 = key32;
            slot.best_move = final_move;
            slot.score = score_to_tt(score, ply) as i16;
            slot.static_eval = static_eval.clamp(-31000, 31000) as i16;
            slot.depth = depth.clamp(-127, 127) as i8;
            slot.bound_gen = (bound & 3) | ((self.generation & 63) << 2);
        }
    }
}

#[inline(always)]
pub fn score_to_tt(score: i32, ply: usize) -> i32 {
    if score >= MATE_THRESHOLD {
        score + ply as i32
    } else if score <= -MATE_THRESHOLD {
        score - ply as i32
    } else {
        score
    }
}

#[inline(always)]
pub fn score_from_tt(score: i32, ply: usize) -> i32 {
    if score >= MATE_THRESHOLD {
        score - ply as i32
    } else if score <= -MATE_THRESHOLD {
        score + ply as i32
    } else {
        score
    }
}
