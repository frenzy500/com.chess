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
            let cpv: Vec<String> = c.pv.iter().map(|m| m.to_uci()).collect();
            cands_json.push_str(&format!(
                "{{\"uci\":\"{}\",\"score\":{},\"pv\":\"{}\"}}",
                c.mv.to_uci(),
                c.score,
                cpv.join(" ")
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
            let cpv: Vec<String> = c.pv.iter().map(|m| m.to_uci()).collect();
            cands_json.push_str(&format!(
                "{{\"uci\":\"{}\",\"score\":{},\"pv\":\"{}\"}}",
                c.mv.to_uci(),
                c.score,
                cpv.join(" ")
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

fn check_reversibility_rec(board: &mut Board, depth: u32) -> u32 {
    if depth == 0 {
        return 1;
    }
    let orig_pieces = board.pieces;
    let orig_occ = board.occ;
    let orig_all = board.all_occ;
    let orig_mb = board.mailbox;
    let orig_mg = board.mg_score;
    let orig_eg = board.eg_score;
    let orig_phase = board.phase;
    let orig_hash = board.hash;
    let orig_phash = board.pawn_hash;
    let orig_td = board.trap_plies_left;
    let orig_castle = board.castling;
    let orig_ep = board.ep_sq;
    let orig_hm = board.halfmove;

    let mut list = MoveList::new();
    generate_legal_moves(board, &mut list, 0x3F, true);
    let mut nodes = 0u32;
    for i in 0..list.len {
        let mv = list.moves[i];
        let undo = board.make_move(mv);
        let inc_hash = board.hash;
        let inc_phash = board.pawn_hash;
        let mut copy = board.clone();
        copy.recompute_hashes();
        if inc_hash != copy.hash || inc_phash != copy.pawn_hash {
            return 0;
        }
        if board.has_king(WHITE) && board.has_king(BLACK) {
            let sub = check_reversibility_rec(board, depth - 1);
            if sub == 0 {
                return 0;
            }
            nodes = nodes.saturating_add(sub);
        } else {
            nodes = nodes.saturating_add(1);
        }
        board.unmake_move(mv, &undo);
        if board.pieces != orig_pieces
            || board.occ != orig_occ
            || board.all_occ != orig_all
            || board.mailbox != orig_mb
            || board.mg_score != orig_mg
            || board.eg_score != orig_eg
            || board.phase != orig_phase
            || board.hash != orig_hash
            || board.pawn_hash != orig_phash
            || board.trap_plies_left != orig_td
            || board.castling != orig_castle
            || board.ep_sq != orig_ep
            || board.halfmove != orig_hm
        {
            return 0;
        }
    }
    nodes.max(1)
}

#[no_mangle]
pub extern "C" fn verify_trapdoor_reversibility(fen_len: usize, depth: u32) -> u32 {
    let fen = read_io_str(fen_len);
    let mut board = Board::from_fen(&fen, VARIANT_TRAPDOOR);
    check_reversibility_rec(&mut board, depth)
}

#[cfg(test)]
mod trapdoor_tests {
    use super::*;

    fn assert_board_reversibility(board: &mut Board, depth: u32) {
        if depth == 0 {
            return;
        }
        let orig_pieces = board.pieces;
        let orig_occ = board.occ;
        let orig_all = board.all_occ;
        let orig_mb = board.mailbox;
        let orig_mg = board.mg_score;
        let orig_eg = board.eg_score;
        let orig_phase = board.phase;
        let orig_hash = board.hash;
        let orig_phash = board.pawn_hash;
        let orig_td = board.trap_plies_left;
        let orig_castle = board.castling;
        let orig_ep = board.ep_sq;
        let orig_hm = board.halfmove;

        let mut list = MoveList::new();
        generate_legal_moves(board, &mut list, 0x3F, true);
        for i in 0..list.len {
            let mv = list.moves[i];
            let undo = board.make_move(mv);
            // Verify Zobrist hash matches full recomputation after every move (including drop!)
            let inc_hash = board.hash;
            let inc_phash = board.pawn_hash;
            let mut copy = board.clone();
            copy.recompute_hashes();
            assert_eq!(inc_hash, copy.hash, "Zobrist mismatch after mv={} td={}", mv.to_uci(), board.trap_plies_left);
            assert_eq!(inc_phash, copy.pawn_hash, "Pawn hash mismatch after mv={}", mv.to_uci());
            if board.has_king(WHITE) && board.has_king(BLACK) {
                assert_board_reversibility(board, depth - 1);
            }
            board.unmake_move(mv, &undo);

            assert_eq!(board.pieces, orig_pieces, "pieces mismatch after unmake {}", mv.to_uci());
            assert_eq!(board.occ, orig_occ);
            assert_eq!(board.all_occ, orig_all);
            assert_eq!(board.mailbox, orig_mb);
            assert_eq!(board.mg_score, orig_mg, "mg_score mismatch after unmake {}", mv.to_uci());
            assert_eq!(board.eg_score, orig_eg, "eg_score mismatch after unmake {}", mv.to_uci());
            assert_eq!(board.phase, orig_phase);
            assert_eq!(board.hash, orig_hash);
            assert_eq!(board.pawn_hash, orig_phash);
            assert_eq!(board.trap_plies_left, orig_td);
            assert_eq!(board.castling, orig_castle);
            assert_eq!(board.ep_sq, orig_ep);
            assert_eq!(board.halfmove, orig_hm);
        }
    }

    #[test]
    fn trapdoor_make_unmake_across_drop_boundary_is_exact() {
        // 2 plies before drop (White to move, then Black's Move 12 triggers drop + auto-promo + castling drop!)
        let mut b = Board::from_fen(
            "r3k2r/1Ppp1ppp/8/8/8/8/1pPP1PPP/R3K2R w KQkq - 0 12|td:2",
            VARIANT_TRAPDOOR,
        );
        assert_eq!(b.trap_plies_left, 2);
        assert_board_reversibility(&mut b, 3);
    }

    #[test]
    fn trapdoor_6x6_promotion_and_bounds() {
        let mut b = Board::from_fen("8/4k3/2P5/8/8/2p5/4K3/8 w - - 0 13|td:0", VARIANT_TRAPDOOR);
        let mut list = MoveList::new();
        generate_legal_moves(&mut b, &mut list, 0x3F, true);
        let ucis: Vec<String> = list.as_slice().iter().map(|m| m.to_uci()).collect();
        // White pawn on c6 promotes on c7!
        assert!(ucis.contains(&"c6c7q".to_string()), "Expected c6c7q in {:?}", ucis);
        // White King on e2 cannot step onto rank 1 (d1, e1, f1)!
        assert!(!ucis.iter().any(|u| u.ends_with('1')), "Outer rank 1 illegal on 6x6: {:?}", ucis);
    }

    #[test]
    fn trapdoor_solver_evacuates_rim_king_and_traps_enemy_king() {
        let mut searcher = Searcher::new(16, host_now_ms);

        // Tactical Puzzle 1: White King on e1 with 2 plies left (White's LAST turn before drop!).
        // Even though White can capture a free Black Queen on d5, White MUST evacuate King off rank 1!
        let mut b1 = Board::from_fen(
            "8/4k3/8/3q4/8/2N5/4PP2/4K3 w - - 0 12|td:2",
            VARIANT_TRAPDOOR,
        );
        let r1 = searcher.search(&mut b1, 10, 500, 3, 0x3F, true);
        let mv1 = r1.best_move.to_uci();
        assert!(
            mv1.starts_with("e1") && (mv1.ends_with("d2") || mv1.ends_with("f2") || mv1.ends_with("e2")),
            "Engine MUST evacuate rim King instead of taking free queen! Got {} (eval={}, pv={:?})",
            mv1,
            r1.eval_cp,
            r1.pv.iter().map(|m| m.to_uci()).collect::<Vec<_>>()
        );
        // Verify MultiPV candidates all have non-empty PVs!
        assert!(r1.candidates.len() >= 2);
        for c in &r1.candidates {
            assert!(!c.pv.is_empty(), "Candidate {} missing PV!", c.mv.to_uci());
        }

        // Tactical Puzzle 2: Forced Rim-King Trap!
        // Black King on h8 (only inner escape square is g7). White King already safe on d4.
        // 2 plies left (White to move, then Black's Move 12 drops outer ring).
        // White Rook on d1 can play Rd7! Cutting off g7 (Wait: Rd7 attacks g7 directly! Black has no safe inner square and drops into abyss!)
        let mut b2 = Board::from_fen(
            "7k/8/8/8/3K4/8/8/3R4 w - - 0 12|td:2",
            VARIANT_TRAPDOOR,
        );
        let r2 = searcher.search(&mut b2, 10, 500, 1, 0x3F, true);
        let mv2 = r2.best_move.to_uci();
        assert_eq!(
            mv2, "d1d7",
            "Engine MUST find Rd7 trapping Black's h8 King on the rim! Got {} (eval={})",
            mv2, r2.eval_cp
        );
        assert!(r2.eval_cp > MATE_THRESHOLD - 100, "Expected forced win score, got {}", r2.eval_cp);

        // Tactical Puzzle 3: Double King Drop = Exact Draw (0)!
        let mut b3 = Board::from_fen("4k3/8/8/8/8/8/8/4K3 b - - 0 12|td:1", VARIANT_TRAPDOOR);
        let r3 = searcher.search(&mut b3, 8, 300, 1, 0x3F, true);
        // Black King steps into e7 -> White King on e1 falls -> Black wins immediately!
        assert!(
            r3.best_move.to_uci().starts_with("e8") && r3.eval_cp > MATE_THRESHOLD - 100,
            "Black must step inside to win while White's e1 King falls! Got {} eval={}",
            r3.best_move.to_uci(),
            r3.eval_cp
        );
    }

    #[test]
    fn trapdoor_pre_drop_checkmate_wins_before_drop() {
        // Black King on h8 (would fall on drop!), White King on g1 (would ALSO fall on drop!),
        // Black Rook on a1 delivers checkmate Ra1-f1#? Better: White King h1 trapped by g2/h2 pawns, Black Ra8->a1# on Move 12!
        let mut b = Board::from_fen("r6k/8/8/8/8/8/6PP/7K b - - 0 12|td:1", VARIANT_TRAPDOOR);
        let mut searcher = Searcher::new(16, host_now_ms);
        let r = searcher.search(&mut b, 8, 300, 1, 0x3F, true);
        // Black can play Ra1# (pre-drop checkmate!) OR Kg7 (winning on drop!). Either is a forced mate-in-1!
        assert!(r.eval_cp > MATE_THRESHOLD - 100, "Expected forced win, got {} ({})", r.best_move.to_uci(), r.eval_cp);
        // Specifically verify Ra1 does NOT execute the drop because it's checkmate before drop!
        let ra1 = Move::new(56, 0, FLAG_QUIET);
        let u = b.make_move(ra1);
        assert_eq!(b.trap_plies_left, 1, "Pre-drop checkmate must NOT trigger drop!");
        assert!(b.in_check(WHITE));
        b.unmake_move(ra1, &u);
    }
}
