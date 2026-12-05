pub mod attacks;
pub mod board;
pub mod eval;
pub mod movegen;
pub mod pst;
pub mod schrodinger;
pub mod search;
pub mod tt;
pub mod types;
pub mod zobrist;

use board::Board;
use movegen::generate_legal_moves;
use search::Searcher;
use std::cell::UnsafeCell;
use std::ptr::addr_of_mut;
use types::*;

const IO_BUF_SIZE: usize = 131072;

struct IoBuf(UnsafeCell<[u8; IO_BUF_SIZE]>);
unsafe impl Sync for IoBuf {}
static IO_BUF: IoBuf = IoBuf(UnsafeCell::new([0u8; IO_BUF_SIZE]));

static mut SEARCHER: Option<Searcher> = None;

#[cfg(target_arch = "wasm32")]
extern "C" {
    fn js_now_ms() -> f64;
}

#[cfg(target_arch = "wasm32")]
fn host_now_ms() -> f64 {
    unsafe { js_now_ms() }
}

#[cfg(not(target_arch = "wasm32"))]
fn host_now_ms() -> f64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

#[no_mangle]
pub extern "C" fn get_io_ptr() -> *mut u8 {
    unsafe { (*IO_BUF.0.get()).as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn init_engine(tt_mb: u32) -> u32 {
    let _ = attacks::tables();
    let mb = (tt_mb as usize).clamp(4, 128);
    unsafe {
        let ptr = addr_of_mut!(SEARCHER);
        *ptr = Some(Searcher::new(mb, host_now_ms));
    }
    1
}

#[no_mangle]
pub extern "C" fn clear_hash() {
    unsafe {
        let ptr = addr_of_mut!(SEARCHER);
        if let Some(ref mut s) = *ptr {
            s.clear_all();
        }
    }
}

#[no_mangle]
pub extern "C" fn verify_magics() -> u32 {
    let t = attacks::tables();
    for sq in 0..64 {
        let bmask = t.bishop_magics[sq].mask;
        let mut sub = 0u64;
        loop {
            if attacks::bishop_attacks(sq, sub) != attacks::slow_bishop_attacks(sq, sub) {
                return 0;
            }
            sub = sub.wrapping_sub(bmask) & bmask;
            if sub == 0 {
                break;
            }
        }
        let rmask = t.rook_magics[sq].mask;
        let mut rsub = 0u64;
        loop {
            if attacks::rook_attacks(sq, rsub) != attacks::slow_rook_attacks(sq, rsub) {
                return 0;
            }
            rsub = rsub.wrapping_sub(rmask) & rmask;
            if rsub == 0 {
                break;
            }
        }
    }
    1
}

pub fn perft(board: &mut Board, depth: u32) -> u64 {
    if depth == 0 {
        return 1;
    }
    let mut list = MoveList::new();
    generate_legal_moves(board, &mut list, 0x3F, true);
    if depth == 1 {
        return list.len as u64;
    }
    let mut nodes = 0u64;
    for i in 0..list.len {
        let mv = list.moves[i];
        let undo = board.make_move(mv);
        nodes += perft(board, depth - 1);
        board.unmake_move(mv, &undo);
    }
    nodes
}

fn read_io_str(len: usize) -> String {
    let n = len.min(IO_BUF_SIZE);
    let slice = unsafe { &(&*IO_BUF.0.get())[..n] };
    String::from_utf8_lossy(slice).into_owned()
}

fn write_io_str(s: &str) -> usize {
    let bytes = s.as_bytes();
    let n = bytes.len().min(IO_BUF_SIZE);
    unsafe {
        (&mut *IO_BUF.0.get())[..n].copy_from_slice(&bytes[..n]);
    }
    n
}

#[no_mangle]
pub extern "C" fn run_perft(variant: u8, fen_len: usize, depth: u32) -> u64 {
    let fen = read_io_str(fen_len);
    let mut board = Board::from_fen(&fen, variant);
    perft(&mut board, depth)
}

#[no_mangle]
pub extern "C" fn dump_legal_moves(
    variant: u8,
    fen_len: usize,
    w_sq: u8,
    b_sq: u8,
    dice_mask: u8,
    dice_castle: u8,
) -> usize {
    let fen = read_io_str(fen_len);
    let mut board = Board::from_fen(&fen, variant);
    if variant == VARIANT_SECRET_QUEEN {
        if w_sq < 64 {
            board.set_secret_queen(WHITE, w_sq, false);
        }
        if b_sq < 64 {
            board.set_secret_queen(BLACK, b_sq, false);
        }
    }
    let mut list = MoveList::new();
    generate_legal_moves(&mut board, &mut list, dice_mask, dice_castle != 0);
    let mut ucis: Vec<String> = list.as_slice().iter().map(|m| m.to_uci()).collect();
    ucis.sort();
    write_io_str(&ucis.join(" "))
}

// Payload in IO_BUF[0..payload_len]:
// Line 0: current position FEN
// Lines 1..N (optional): prior game FENs (oldest -> newest) for exact repetition detection!
#[no_mangle]
pub extern "C" fn search_position(
    variant: u8,
    payload_len: usize,
    max_depth: u32,
    time_ms: u32,
    multi_pv: u32,
    w_sq: u8,
    b_sq: u8,
    dice_mask: u8,
    dice_castle: u8,
) -> usize {
    let payload = read_io_str(payload_len);
    let mut lines = payload.lines();
    let cur_fen = lines.next().unwrap_or("");
    let mut board = Board::from_fen(cur_fen, variant);
    if variant == VARIANT_SECRET_QUEEN {
        if w_sq < 64 {
            board.set_secret_queen(WHITE, w_sq, false);
        }
        if b_sq < 64 {
            board.set_secret_queen(BLACK, b_sq, false);
        }
    }

    // Populate repetition history hashes from optional prior FEN lines
    let mut prior_hashes: Vec<u64> = Vec::new();
    for hist_fen in lines {
        let trimmed = hist_fen.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut hb = Board::from_fen(trimmed, variant);
        if variant == VARIANT_SECRET_QUEEN {
            if w_sq < 64 {
                hb.set_secret_queen(WHITE, w_sq, false);
            }
            if b_sq < 64 {
                hb.set_secret_queen(BLACK, b_sq, false);
            }
        }
        prior_hashes.push(hb.hash);
    }
    if !prior_hashes.is_empty() {
        prior_hashes.push(board.hash);
        board.history_hashes = prior_hashes;
    }

    unsafe {
        let ptr = addr_of_mut!(SEARCHER);
        if (*ptr).is_none() {
            let _ = attacks::tables();
            *ptr = Some(Searcher::new(32, host_now_ms));
        }
        let searcher = (*ptr).as_mut().unwrap();
        let res = searcher.search(
            &mut board,
            max_depth,
            time_ms,
            multi_pv,
            dice_mask,
            dice_castle != 0,
        );
        let nps = ((res.nodes as f64) / (res.elapsed_ms / 1000.0)) as u64;
        let pv_str: Vec<String> = res.pv.iter().map(|m| m.to_uci()).collect();
        let mut cands_json = String::from("[");
        for (idx, c) in res.candidates.iter().enumerate() {
            if idx > 0 {
                cands_json.push(',');
            }
            cands_json.push_str(&format!(
                "{{\"uci\":\"{}\",\"score\":{}}}",
                c.mv.to_uci(),
                c.score
            ));
        }
        cands_json.push(']');

        let json = format!(
            "{{\"best\":\"{}\",\"eval\":{},\"depth\":{},\"seldepth\":{},\"nodes\":{},\"nps\":{},\"ms\":{:.1},\"pv\":\"{}\",\"cands\":{}}}",
            res.best_move.to_uci(),
            res.eval_cp,
            res.depth,
            res.seldepth,
            res.nodes,
            nps,
            res.elapsed_ms,
            pv_str.join(" "),
            cands_json
        );
        write_io_str(&json)
    }
}

#[no_mangle]
pub extern "C" fn search_secret_belief(
    payload_len: usize,
    max_depth: u32,
    time_ms: u32,
    multi_pv: u32,
    w_sq: u8,
    b_sq: u8,
    w_hidden: u8,
    b_hidden: u8,
) -> usize {
    let payload = read_io_str(payload_len);
    let mut lines = payload.lines();
    let cur_fen = lines.next().unwrap_or("");
    let mut board = Board::from_fen(cur_fen, VARIANT_SECRET_QUEEN);
    if w_sq < 64 {
        board.set_secret_queen(WHITE, w_sq, false);
    }
    if b_sq < 64 {
        board.set_secret_queen(BLACK, b_sq, false);
    }

    let mut prior_hashes: Vec<u64> = Vec::new();
    for hist_fen in lines {
        let trimmed = hist_fen.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut hb = Board::from_fen(trimmed, VARIANT_SECRET_QUEEN);
        if w_sq < 64 {
            hb.set_secret_queen(WHITE, w_sq, false);
        }
        if b_sq < 64 {
            hb.set_secret_queen(BLACK, b_sq, false);
        }
        prior_hashes.push(hb.hash);
    }
    if !prior_hashes.is_empty() {
        prior_hashes.push(board.hash);
        board.history_hashes = prior_hashes;
    }

    unsafe {
        let ptr = addr_of_mut!(SEARCHER);
        if (*ptr).is_none() {
            let _ = attacks::tables();
            *ptr = Some(Searcher::new(32, host_now_ms));
        }
        let searcher = (*ptr).as_mut().unwrap();
        let res = searcher.search_secret_belief(
            &board,
            max_depth,
            time_ms,
            multi_pv,
            w_hidden != 0,
            b_hidden != 0,
        );
        let nps = ((res.nodes as f64) / (res.elapsed_ms / 1000.0)) as u64;
        let pv_str: Vec<String> = res.pv.iter().map(|m| m.to_uci()).collect();
        let mut cands_json = String::from("[");
        for (idx, c) in res.candidates.iter().enumerate() {
            if idx > 0 {
                cands_json.push(',');
            }
            cands_json.push_str(&format!(
                "{{\"uci\":\"{}\",\"score\":{}}}",
                c.mv.to_uci(),
                c.score
            ));
        }
        cands_json.push(']');

        let json = format!(
            "{{\"best\":\"{}\",\"eval\":{},\"depth\":{},\"seldepth\":{},\"nodes\":{},\"nps\":{},\"ms\":{:.1},\"pv\":\"{}\",\"cands\":{}}}",
            res.best_move.to_uci(),
            res.eval_cp,
            res.depth,
            res.seldepth,
            res.nodes,
            nps,
            res.elapsed_ms,
            pv_str.join(" "),
            cands_json
        );
        write_io_str(&json)
    }
}

#[no_mangle]
pub extern "C" fn static_eval_fen(variant: u8, fen_len: usize) -> i32 {
    let fen = read_io_str(fen_len);
    let board = Board::from_fen(&fen, variant);
    unsafe {
        let ptr = addr_of_mut!(SEARCHER);
        if (*ptr).is_none() {
            let _ = attacks::tables();
            *ptr = Some(Searcher::new(16, host_now_ms));
        }
        let searcher = (*ptr).as_mut().unwrap();
        eval::evaluate(&board, &mut searcher.pawn_tt)
    }
}
