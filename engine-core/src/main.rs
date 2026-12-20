use apex_engine::attacks;
use apex_engine::board::Board;
use apex_engine::movegen::generate_legal_moves;
use apex_engine::perft;
use apex_engine::search::Searcher;
use apex_engine::types::*;
use std::env;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

fn bench_now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

fn verify_magic_tables() {
    let t = attacks::tables();
    for sq in 0..64 {
        let bmask = t.bishop_magics[sq].mask;
        let mut sub = 0u64;
        loop {
            assert_eq!(
                attacks::bishop_attacks(sq, sub),
                attacks::slow_bishop_attacks(sq, sub),
                "Bishop magic mismatch sq={sq}"
            );
            sub = sub.wrapping_sub(bmask) & bmask;
            if sub == 0 {
                break;
            }
        }
        let rmask = t.rook_magics[sq].mask;
        let mut rsub = 0u64;
        loop {
            assert_eq!(
                attacks::rook_attacks(sq, rsub),
                attacks::slow_rook_attacks(sq, rsub),
                "Rook magic mismatch sq={sq}"
            );
            rsub = rsub.wrapping_sub(rmask) & rmask;
            if rsub == 0 {
                break;
            }
        }
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() > 1 && args[1] == "moves" {
        let variant: u8 = args[2].parse().unwrap_or(0);
        let fen = &args[3];
        let mut board = Board::from_fen(fen, variant);
        if args.len() > 5 {
            let wsq: u8 = args[4].parse().unwrap_or(NO_SQ);
            let bsq: u8 = args[5].parse().unwrap_or(NO_SQ);
            if wsq < 64 {
                board.set_secret_queen(WHITE, wsq, false);
            }
            if bsq < 64 {
                board.set_secret_queen(BLACK, bsq, false);
            }
        }
        let mut list = MoveList::new();
        generate_legal_moves(&mut board, &mut list, 0x3F, true);
        let mut ucis: Vec<String> = list.as_slice().iter().map(|m| m.to_uci()).collect();
        ucis.sort();
        println!("{}", ucis.join(" "));
        return;
    }

    if args.len() > 1 && args[1] == "trapdoor-bench" {
        let _ = attacks::tables();
        let mut s = Searcher::new(32, bench_now_ms);
        let positions = [
            ("Startpos (Move 1, 24 plies to drop)", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1|td:24"),
            ("Mid-PreDrop (Move 9, 8 plies to drop)", "r1bqk2r/1pppbpp1/2n2n1p/p3p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 9|td:8"),
            ("Move 11 Crunch (4 plies to drop)", "r2q1rk1/1pp1bppp/2n2n2/3pp3/3PP3/2N2N2/PPPBQPPP/R3K2R w KQ - 0 11|td:4"),
            ("Post-Drop 6x6 Battle", "8/1ppk1pp1/2n2n2/2bqp3/2BPP3/2N2N2/1PPK1PP1/8 w - - 0 13|td:0"),
        ];
        for (name, fen) in positions {
            let mut b = Board::from_fen(fen, VARIANT_TRAPDOOR);
            let res = s.search(&mut b, 24, 1500, 3, 0x3F, true);
            let nps = ((res.nodes as f64) / (res.elapsed_ms / 1000.0)) as u64;
            let pv: Vec<String> = res.pv.iter().map(|m| m.to_uci()).collect();
            println!(
                "[Trapdoor Bench] {} => best={} eval={}cp depth={}/{} nodes={} nps={} ({:.0}ms) pv={}",
                name,
                res.best_move.to_uci(),
                res.eval_cp,
                res.depth,
                res.seldepth,
                res.nodes,
                nps,
                res.elapsed_ms,
                pv.join(" ")
            );
        }
        return;
    }

    let t0 = Instant::now();
    verify_magic_tables();
    println!("Magic tables 100% verified in {:.2?}", t0.elapsed());

    // 1. Standard Startpos Perft(5) = 4,865,609
    let mut b1 = Board::from_fen(
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        VARIANT_STANDARD,
    );
    let ts = Instant::now();
    let n5 = perft(&mut b1, 5);
    let dt = ts.elapsed().as_secs_f64();
    println!("Startpos perft(5) = {n5} (expected 4865609) in {:.3}s ({:.1}M nps)", dt, (n5 as f64 / dt) / 1e6);
    assert_eq!(n5, 4865609);

    // 2. Kiwipete Perft(4) = 4,085,603
    let mut b2 = Board::from_fen(
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        VARIANT_STANDARD,
    );
    let tk = Instant::now();
    let k4 = perft(&mut b2, 4);
    let dtk = tk.elapsed().as_secs_f64();
    println!("Kiwipete perft(4) = {k4} (expected 4085603) in {:.3}s ({:.1}M nps)", dtk, (k4 as f64 / dtk) / 1e6);
    assert_eq!(k4, 4085603);

    // 3. Position 3 (En Passant + Pins) Perft(5) = 674,624
    let mut b3 = Board::from_fen("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", VARIANT_STANDARD);
    let p3 = perft(&mut b3, 5);
    println!("Pos3 EP/Pin perft(5) = {p3} (expected 674624)");
    assert_eq!(p3, 674624);

    // 4. Position 5 (Promotions + Castling) Perft(4) = 2,103,487
    let mut b5 = Board::from_fen(
        "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
        VARIANT_STANDARD,
    );
    let p5 = perft(&mut b5, 4);
    println!("Pos5 Promo perft(4) = {p5} (expected 2103487)");
    assert_eq!(p5, 2103487);

    // 5. Cannibal Startpos Perft(4) benchmark
    let mut bc = Board::from_fen(
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        VARIANT_CANNIBAL,
    );
    let tc = Instant::now();
    let c4 = perft(&mut bc, 4);
    let dtc = tc.elapsed().as_secs_f64();
    println!("Cannibal Startpos perft(4) = {c4} in {:.3}s ({:.1}M nps)", dtc, (c4 as f64 / dtc) / 1e6);
}
